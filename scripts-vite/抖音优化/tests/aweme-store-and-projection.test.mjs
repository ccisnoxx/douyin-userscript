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
