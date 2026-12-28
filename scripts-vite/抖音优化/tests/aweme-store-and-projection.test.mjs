import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime;
let AwemeStore;
let createAwemeStoreLegacyAdapter;
let AwemeInfoTransformer;
let isFilterProjection;
let FilterRuleEngine;
let FilterDiagnosticsStore;
let registerNetworkAwemeConsumer;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ AwemeStore, createAwemeStoreLegacyAdapter } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ AwemeInfoTransformer, isFilterProjection } = await runtime.load("/src/main/video/filter/AwemeInfoTransformer.ts"));
  ({ FilterRuleEngine } = await runtime.load("/src/main/video/filter/FilterRuleEngine.ts"));
  ({ FilterDiagnosticsStore } = await runtime.load("/src/main/video/filter/FilterDiagnosticsStore.ts"));
  ({ registerNetworkAwemeConsumer } = await runtime.load("/src/main/video/filter/DouYinVideoFilterNetwork.ts"));
});

after(async () => {
  await runtime?.close();
});

const makeRichAweme = (id, desc = "测试视频") => ({
  aweme_id: id,
  aweme_type: 0,
  desc,
  author: { nickname: `作者${id}`, uid: `uid-${id}`, follow_status: 0 },
  statistics: {
    digg_count: 1000 + Number(id),
    comment_count: 50,
    collect_count: 20,
    share_count: 10,
    play_count: 9999,
  },
  video: {
    width: 1920,
    height: 1080,
    duration: 15000,
    cover: { url_list: ["https://cdn.example.com/cover.jpg"] },
    bit_rate: [
      {
        bit_rate: 4000,
        FPS: 60,
        format: "mp4",
        gear_name: "normal_1080_0",
        is_h265: 1,
        quality_type: 1,
        play_addr: {
          width: 1920,
          height: 1080,
          data_size: 9000000,
          url_list: ["https://cdn.example.com/v1080.mp4", "https://cdn-b.example.com/v1080.mp4"],
        },
      },
    ],
  },
  music: {
    title: "BGM",
    author: "歌手",
    album: "",
    duration: 30,
    play_url: {
      uri: "https://cdn.example.com/bgm.mp3",
      url_list: ["https://cdn.example.com/bgm.mp3", "https://cdn-b.example.com/bgm.mp3"],
    },
  },
});

describe("AwemeStore two-tier cache, lazy resources, and decoupled collector", () => {
  it("retains lightweight cold stats after hot cache eviction and materializes resources lazily", () => {
    let parseCount = 0;
    const baseTransformer = new AwemeInfoTransformer();
    const spyingTransformer = {
      parseAwemeInfoDictData(...args) {
        parseCount++;
        return baseTransformer.parseAwemeInfoDictData(...args);
      },
    };
    const store = new AwemeStore(spyingTransformer);

    for (let index = 1; index <= 80; index++) {
      store.recordNetworkAweme(makeRichAweme(String(index)));
    }
    // Recording raw awemes must NOT eagerly run full bitrate/music transformation.
    assert.equal(parseCount, 0);

    const trimResult = store.trim(500, 64);
    assert.equal(trimResult.hotRemoved, 16);
    assert.equal(trimResult.coldRemoved, 0);
    assert.equal(store.hotSize, 64);
    assert.equal(store.coldSize, 80);

    // Oldest entry ("1") evicted from hot cache, but lightweight cold stats stay available.
    assert.equal(store.hasHot("1"), false);
    assert.equal(store.getRawAweme("1"), undefined);
    assert.deepEqual(store.getStatsProjection("1"), {
      diggCount: 1001,
      commentCount: 50,
      collectCount: 20,
      shareCount: 10,
    });

    // Latest entry ("80") is hot; resources materialize once on demand and cache thereafter.
    assert.equal(store.hasHot("80"), true);
    const res1 = store.getResourceProjection("80");
    assert.equal(parseCount, 1);
    assert.equal(res1?.videoBitRateList.length, 1);
    assert.equal(res1?.musicUrl, "https://cdn.example.com/bgm.mp3");
    const res2 = store.getResourceProjection("80");
    assert.equal(parseCount, 1);
    assert.equal(res2?.videoBitRateList.length, 1);
  });

  it("collects network awemes for downloader/counts even when filter is disabled and shares a single hook", () => {
    let activeHooks = 0;
    let hookCallback;
    const mockAjaxHooker = {
      hook(cb) {
        activeHooks++;
        hookCallback = cb;
        return {
          remove() {
            activeHooks--;
          },
        };
      },
    };
    const store = new AwemeStore();

    const stopDownloader = registerNetworkAwemeConsumer("downloader", {
      awemeStore: store,
      ajaxHooker: mockAjaxHooker,
    });
    const stopCounts = registerNetworkAwemeConsumer("counts", {
      awemeStore: store,
      ajaxHooker: mockAjaxHooker,
    });

    // Two independent consumers must share ONE single ajaxHooker hook.
    assert.equal(activeHooks, 1);

    const payload = { aweme_list: [makeRichAweme("501", "未开过滤也能采集")] };
    const originalText = JSON.stringify(payload);
    const request = {
      url: "https://www.douyin.com/aweme/v1/web/tab/feed/?count=1",
      response: undefined,
    };
    hookCallback(request);
    const response = { finalUrl: request.url, responseText: originalText };
    request.response(response);

    // Response body stays untouched; AwemeStore has hot raw data & lazy bitrates ready.
    assert.equal(response.responseText, originalText);
    assert.equal(store.hasHot("501"), true);
    assert.equal(store.getStatsProjection("501")?.diggCount, 1501);
    assert.equal(store.getResourceProjection("501")?.videoBitRateList.length, 1);

    stopDownloader();
    assert.equal(activeHooks, 1);
    stopCounts();
    assert.equal(activeHooks, 0);
  });

  it("supports true LRU touch promotion and active-video pin protection across >64 items", () => {
    const store = new AwemeStore();
    for (let index = 1; index <= 64; index++) {
      store.recordNetworkAweme(makeRichAweme(String(index)));
    }
    // Promote "1" via touch and pin "2" (e.g. active player); push 20 newer items and trim to 64.
    assert.ok(store.getHotEntry("1", { touch: true }));
    store.pin("2");

    for (let index = 65; index <= 84; index++) {
      store.recordNetworkAweme(makeRichAweme(String(index)));
    }
    store.trim(500, 64);

    assert.equal(store.hotSize, 64);
    // Both touched "1" and pinned "2" survive hot eviction; untouched "3" is evicted.
    assert.equal(store.hasHot("1"), true);
    assert.equal(store.hasHot("2"), true);
    assert.equal(store.hasHot("3"), false);
    assert.equal(store.getResourceProjection("2")?.videoBitRateList.length, 1);

    // Unpinning "2" and pushing 64 fresh entries lets "2" evict normally from hot while keeping cold stats.
    store.unpin("2");
    for (let index = 85; index <= 148; index++) {
      store.recordNetworkAweme(makeRichAweme(String(index)));
    }
    store.trim(500, 64);
    assert.equal(store.hasHot("2"), false);
    assert.equal(store.getStatsProjection("2")?.diggCount, 1002);

    // Cold-mode update for an already-hot aweme must refresh getStatsProjection without serving stale hot stats.
    store.recordNetworkAweme(makeRichAweme("100"), { recordMode: "hot" });
    assert.equal(store.getStatsProjection("100")?.diggCount, 1100);
    store.recordNetworkAweme(
      {
        ...makeRichAweme("100"),
        statistics: { digg_count: 9999, comment_count: 88, collect_count: 77, share_count: 66, play_count: 1 },
      },
      { recordMode: "cold" }
    );
    assert.equal(store.getStatsProjection("100")?.diggCount, 9999);
  });

  it("legacy networkAwemeInfoMap adapter delegates to AwemeStore with full lazy conversion and no duplicate storage", () => {
    const store = new AwemeStore();
    const adapter = createAwemeStoreLegacyAdapter(store);
    const rich = {
      ...makeRichAweme("901", "带广告的视频"),
      is_ads: true,
    };
    store.recordNetworkAweme(rich);

    assert.equal(adapter.length, 1);
    assert.equal(adapter.has("901"), true);
    const view = adapter.get("901");
    assert.deepEqual(view?.awemeInfo, rich);
    assert.notEqual(view?.awemeInfo, rich);
    // Legacy view always returns full materialized conversion (never sparse false/empty defaults).
    assert.equal(view?.transformAwemeInfo.isAds, true);
    assert.equal(view?.transformAwemeInfo.videoBitRateList.length, 1);
    assert.equal(isFilterProjection(view?.transformAwemeInfo), false);

    adapter.delete("901");
    assert.equal(store.has("901"), false);
    assert.equal(adapter.length, 0);
  });
});

describe("PreparedRulePlan field projection", () => {
  it("returns explicit sparse FilterProjection for declarative rules (unprojected fields are absent/undefined, not fake defaults) and full conversion for custom functions", async () => {
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());
    const declarativeRule = {
      enable: true,
      uuid: "proj-desc-only",
      name: "仅查文案",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "目标关键字", remarks: "" },
    };
    const functionRule = {
      enable: true,
      uuid: "proj-custom-fn",
      name: "自定义函数查码率",
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        ruleValue: "return data.transformAwemeInfo.videoBitRateList.length === 1;",
        remarks: "",
      },
    };

    const declMeta = engine.inspectRulePlan([declarativeRule]);
    assert.equal(declMeta.requiresFullProjection, false);
    assert.deepEqual(Array.from(declMeta.requiredFields), ["desc"]);

    const aweme = makeRichAweme("700", "包含目标关键字");
    const syncRes = engine.checkAwemeInfoIsFilterSync([declarativeRule], aweme, "network", false, "xhr-tab");
    assert.equal(syncRes.isFilter, true);
    assert.equal(syncRes.isFullProjection, false);
    assert.equal(isFilterProjection(syncRes.transformAwemeInfo), true);
    assert.equal(syncRes.transformAwemeInfo.projectedFields.has("desc"), true);
    assert.equal(syncRes.transformAwemeInfo.projectedFields.has("awemeId"), true);
    assert.equal(syncRes.transformAwemeInfo.projectedFields.has("isAds"), false);
    assert.equal(syncRes.transformAwemeInfo.projectedFields.has("collectCount"), false);
    assert.equal(syncRes.transformAwemeInfo.projectedFields.has("videoBitRateList"), false);
    // Unprojected fields must be genuinely absent (undefined), never masquerading as false / 0 / [].
    assert.equal(syncRes.transformAwemeInfo.isAds, undefined);
    assert.equal(syncRes.transformAwemeInfo.collectCount, undefined);
    assert.equal(syncRes.transformAwemeInfo.videoBitRateList, undefined);
    assert.equal(syncRes.transformAwemeInfo.musicBackUrlList, undefined);
    assert.equal("isAds" in syncRes.transformAwemeInfo, false);

    const fnMeta = engine.inspectRulePlan([functionRule]);
    assert.equal(fnMeta.requiresFullProjection, true);

    const asyncRes = await engine.checkAwemeInfoIsFilter([functionRule], aweme, "network", false, "xhr-tab");
    assert.equal(asyncRes.isFilter, true);
    assert.equal(asyncRes.isFullProjection, true);
    assert.equal(asyncRes.transformAwemeInfo.videoBitRateList.length, 1);
  });

  it("supports sparse field projection on the DOM transformer path as well", () => {
    const transformer = new AwemeInfoTransformer();
    const domAweme = {
      awemeId: "dom-proj-1",
      awemeType: 0,
      desc: "DOM文案测试",
      isAds: true,
      authorInfo: { nickname: "DOM作者", uid: "u-dom", followStatus: 1 },
      stats: { collectCount: 99, commentCount: 10, diggCount: 500, shareCount: 3, playCount: 1000 },
      video: {
        width: 1080,
        height: 1920,
        duration: 12000,
        bitRateList: [
          {
            width: 1080,
            height: 1920,
            fps: 60,
            bitRate: 3000,
            dataSize: 5000000,
            format: "mp4",
            isH265: 1,
            gearName: "normal",
            qualityType: 1,
            playApi: "https://cdn.example.com/dom.mp4",
            playAddr: [],
          },
        ],
        coverUrlList: [],
      },
    };

    const projection = transformer.parseFilterProjection(domAweme, "dom", new Set(["desc"]));
    assert.equal(projection.awemeId, "dom-proj-1");
    assert.equal(projection.desc, "DOM文案测试");
    assert.equal(projection.projectedFields.has("desc"), true);
    assert.equal(projection.projectedFields.has("isAds"), false);
    assert.equal(projection.isAds, undefined);
    assert.equal(projection.collectCount, undefined);
    assert.equal(projection.videoBitRateList, undefined);
    assert.equal("collectCount" in projection, false);
  });

  it("partial declarative sync projection leaves unprojected flags absent and does NOT poison AwemeStore cold-record booleans", () => {
    const store = new AwemeStore();
    const transformer = new AwemeInfoTransformer();
    const engine = new FilterRuleEngine(transformer, new FilterDiagnosticsStore());
    const descOnlyRule = {
      enable: true,
      uuid: "proj-desc-cold-check",
      name: "仅查文案",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "不会命中", remarks: "" },
    };
    const richLiveAdAweme = {
      ...makeRichAweme("888", "正常文案"),
      cell_room: { rawdata: JSON.stringify({ title: "直播中" }) },
      web_raw_data: JSON.stringify({ brand_ad: JSON.stringify({ is_ad: 1 }) }),
      mix_info: { mix_name: "精选合集" },
      series_info: { series_name: "短剧A", series_content_types: [{ name: "甜宠" }] },
      entertainment_product_info: { buy_schema: "sslocal://buy" },
    };
    const syncRes = engine.checkAwemeInfoIsFilterSync([descOnlyRule], richLiveAdAweme, "network", false, "xhr-tab");
    assert.equal(syncRes.isFullProjection, false);
    assert.equal(syncRes.transformAwemeInfo.isLive, undefined);
    assert.equal(syncRes.transformAwemeInfo.isAds, undefined);

    store.recordNetworkAweme(richLiveAdAweme, {
      awemeId: "888",
      projection: syncRes.transformAwemeInfo,
      isFullProjection: false,
    });
    const cold = store.getColdRecord("888");
    assert.equal(cold?.isLive, true);
    assert.equal(cold?.isAds, true);
    assert.equal(cold?.isMixInfo, true);
    assert.equal(cold?.isSeriesInfo, true);
    assert.equal(cold?.isProduct, true);
  });
});

it("写入后修改原始对象、完整转换和深层读取均不破坏摘要、资源及惰性转换", () => {
  const store = new AwemeStore();
  const raw = makeRichAweme("2");
  function leaf(value) {
    for (let i = 0; i < 15; i++) value = value.child ??= {};
    return value;
  }
  leaf(raw).a = 42;
  store.recordNetworkAweme(raw);
  raw.author.nickname = "edited";
  raw.statistics.digg_count = 123;
  leaf(raw).a = 0;
  Reflect.set(leaf(store.getRawSnapshot("2")), "a", -1);
  assert.equal(leaf(store.getRawSnapshot("2")).a, 42);
  assert.equal(store.getSummary("2").nickname, "作者2");
  assert.equal(store.getRawSnapshot("2").author.nickname, "作者2");
  assert.equal(store.getStats("2").diggCount, 1002);
  assert.equal(store.materializeFull("2").diggCount, 1002);
  const conversion = structuredClone(store.materializeFull("2"));
  store.recordNetworkAweme(makeRichAweme("2"), { fullConversion: conversion });
  conversion.videoBitRateList[0].url = "edited";
  assert.match(store.getResources("2").videoBitRateList[0].url, /v1080/);
  store.recordNetworkAweme({ aweme_id: "2", statistics: { digg_count: 0 } });
  assert.equal(store.materializeFull("2").commentCount, 50);
  assert.equal(store.materializeFull("2").diggCount, 0);
  assert.equal(store.getStats("2").collectCount, 20);
  store.recordNetworkAweme({ aweme_id: "missing" }, { fullConversion: { diggCount: 0 } });
  assert.equal(store.getStats("missing").diggCount, undefined);
});

it("R-10 下载使用资源和文件名字段，缺省作者与文案不回写快照，保留视频、图文与音乐", async (t) => {
  const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  const { supportVideoDownloader } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts");
  const { douYinPlayerRuntime: player } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { pops, DOMUtils } = await runtime.load("/src/env.ts");
  const { default: Qmsg } = await import("qmsg");
  const errors = t.mock.method(Qmsg, "error", () => {});
  const hot = t.mock.method(store, "getHotEntry");
  const dialog = t.mock.method(pops, "alert", () => ({ $pops: {} }));
  t.mock.method(DOMUtils, "on", () => ({ off() {} }));
  t.mock.method(player, "resolveAwemeIdentity", () => ({ awemeInfo: { awemeId: "3" } }));
  Panel.setDefaultValue("dy-video-parseVideo-downloadFileName", "{uid}-{nickname}-{desc}-{awemeId}");
  Panel.setDefaultValue("dy-video-parseVideoMusic-downloadFileName", "{author}-{title}");
  const raw = makeRichAweme("3");
  store.recordNetworkAweme(raw);
  const info = {
    ...store.materializeFull("3"),
    nickname: undefined,
    desc: undefined,
    pictureList: [{ url: "https://cdn.example.com/pic.png", width: 88, height: 66 }],
  };
  store.recordNetworkAweme(raw, { fullConversion: info });
  try {
    supportVideoDownloader({ closest: () => null });
    assert.deepEqual(
      errors.mock.calls.map((c) => c.arguments[0]),
      []
    );
    assert.equal(hot.mock.callCount(), 0);
    const html = dialog.mock.calls[0].arguments[0].content.text;
    for (const part of ["uid-3-未知作者-未知视频文案-3", "v1080.mp4", "pic.png", "bgm.mp3", "歌手-BGM"])
      assert.ok(html.includes(part), part);
    assert.equal(store.materializeFull("3").nickname, undefined);
    assert.equal(store.materializeFull("3").desc, undefined);
    for (const missing of [undefined, "  "]) {
      const original = makeRichAweme("3");
      original.author.nickname = missing;
      original.desc = missing;
      store.recordNetworkAweme(original);
      supportVideoDownloader({ closest: () => null });
      assert.ok(dialog.mock.calls.at(-1).arguments[0].content.text.includes("uid-3-未知作者-未知视频文案-3"));
      assert.equal(store.getResources("3").desc, missing ?? "");
      assert.equal(store.getResources("3").nickname, missing ?? "");
    }
  } finally {
    store.delete("3");
  }
});

it("计数按字段区分缺失和明确零，先前已知值与 DOM 补足部分更新", async (t) => {
  const { showCompleteLikeCommentCollectShareCount: show } = await runtime.load(
    "/src/main/video/player/DouYinVideoPlayerCounts.ts"
  );
  const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  const { DouYinNetWorkHook: hooker } = await runtime.load("/src/hook/DouYinNetWorkHook.ts");
  const { DouYinMutationScheduler: scheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts");
  const { douYinPlayerRuntime: pr } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts");
  const { DOMUtils } = await runtime.load("/src/env.ts");
  let cb, scan;
  const original = hooker.__ajaxHooker;
  hooker.__ajaxHooker = {
    hook(f) {
      cb = f;
      return {
        remove() {
          cb = null;
        },
      };
    },
  };
  t.mock.method(scheduler, "register", (task) => {
    scan = task.run;
    return () => {};
  });
  const slots = new Map();
  const container = {
    getAttribute() {
      return null;
    },
    setAttribute() {},
    querySelector(q) {
      if (!slots.has(q)) slots.set(q, {});
      return slots.get(q);
    },
  };
  t.mock.method(pr, "resolveAwemeIdentity", () => ({
    awemeInfo: { awemeId: "vid", stats: { diggCount: 50, commentCount: 30, collectCount: 10, shareCount: 20 } },
  }));
  t.mock.method(document, "querySelectorAll", (q) => (q === ".basePlayerContainer" ? [container] : []));
  t.mock.method(DOMUtils, "text", (el, v) => (v == null ? el.textContent : (el.textContent = v)));
  const stop = show();
  const read = () => {
    scan({ isFullScan: true });
    return [...slots.values()].map((el) => el.textContent);
  };
  try {
    assert.deepEqual(read(), ["50", "30", "10", "20"]);
    const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/" };
    cb(req);
    await req.response({
      finalUrl: req.url,
      responseText: JSON.stringify({
        aweme_list: [{ aweme_id: "vid", statistics: { digg_count: 56, collect_count: 0 } }],
      }),
    });
    assert.deepEqual(read(), ["56", "30", "0", "20"]);
    assert.equal(store.hasHot("vid"), false);
    store.recordNetworkAweme(
      { aweme_id: "vid", statistics: { share_count: 0, comment_count: 9 } },
      { recordMode: "cold" }
    );
    assert.deepEqual(read(), ["56", "9", "0", "0"]);
  } finally {
    stop();
    store.delete("vid");
    hooker.__ajaxHooker = original;
  }
});
it("同 ID 纯统计更新保留已有媒体与摘要，完整载荷仍能清除媒体", () => {
  for (const recordMode of ["hot", "cold"]) {
    const store = new AwemeStore();
    const raw = makeRichAweme("7");
    store.recordNetworkAweme(raw);
    const first = store.getResources("7");
    const patch = { aweme_id: "7", statistics: { digg_count: 0, extra: { value: 1 } } };
    store.recordNetworkAweme(patch, { recordMode });
    patch.statistics.digg_count = 99;
    patch.statistics.extra.value = 2;
    assert.equal(store.getRawSnapshot("7").statistics.extra.value, 1);
    assert.deepEqual(store.getResources("7"), first);
    assert.equal(store.getSummary("7").nickname, "作者7");
    assert.equal(store.getRawSnapshot("7").statistics.comment_count, 50);
    assert.equal(store.getRawSnapshot("7").statistics.digg_count, 0);
    assert.equal(store.materializeFull("7").diggCount, 0);
    store.recordNetworkAweme({ ...raw, video: null, music: null }, { recordMode });
    assert.equal(store.getResources("7").videoBitRateList.length, 0);
    assert.equal(store.getResources("7").musicUrl, undefined);
    store.trim(20, 0);
    store.recordNetworkAweme({ aweme_id: "7", statistics: { share_count: 0 } }, { recordMode: "cold" });
    assert.equal(store.getSummary("7").nickname, "作者7");
    assert.equal(store.getStats("7").shareCount, 0);
  }
});

it("R-03 部分统计携带文案时，解析显示和规则判断一致且明确零覆盖旧值", async () => {
  const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
  const base = new DouYinVideoFilterBase(),
    store = new AwemeStore();
  const rule = {
    uuid: "r",
    enable: true,
    name: "评论",
    data: { scope: ["all"], ruleName: "commentCount", ruleValue: ">10", remarks: "" },
  };
  store.recordNetworkAweme({ aweme_id: "x", statistics: { comment_count: 30 } });
  for (const [statistics, expected] of [
    [{ digg_count: 57 }, 30],
    [{ comment_count: 0 }, 0],
  ]) {
    const raw = { aweme_id: "x", desc: "abc", statistics };
    const before = structuredClone(raw);
    store.recordNetworkAweme(raw);
    const entry = store.getHotEntry("x");
    const result = await base.checkAwemeInfoIsFilter([rule], entry.awemeInfo, "network", true, "network");
    assert.equal(entry.transformAwemeInfo.commentCount, expected);
    assert.equal(result.transformAwemeInfo.commentCount, expected);
    assert.equal(result.matchedFilterRule.length, expected ? 1 : 0);
    assert.deepEqual(raw, before);
  }
});
