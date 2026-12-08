import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime;
let registerVideoFilterNetworkHook;
let registerNetworkAwemeConsumer;
let DouYinVideoFilterBase;
let FilterRuleEngine;
let FilterDiagnosticsStore;
let AwemeInfoTransformer;
let AwemeStore;
let createAwemeStoreLegacyAdapter;
let DouYinPerformance;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ registerVideoFilterNetworkHook, registerNetworkAwemeConsumer } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterNetwork.ts"
  ));
  ({ DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts"));
  ({ FilterRuleEngine } = await runtime.load("/src/main/video/filter/FilterRuleEngine.ts"));
  ({ FilterDiagnosticsStore } = await runtime.load("/src/main/video/filter/FilterDiagnosticsStore.ts"));
  ({ AwemeInfoTransformer } = await runtime.load("/src/main/video/filter/AwemeInfoTransformer.ts"));
  ({ AwemeStore, createAwemeStoreLegacyAdapter } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ DouYinPerformance } = await runtime.load("/src/performance/DouYinPerformance.ts"));
});

after(async () => {
  DouYinPerformance?.disable();
  await runtime?.close();
});

const createMockState = (rules, awemeStore) => {
  const filterBase = new DouYinVideoFilterBase();
  return {
    filterBase,
    enable: { value: true },
    onlyShowFilteredVideo: { value: false },
    isFilterAwemeInfoListWithOnlyShowFilteredVideo: new Map(),
    networkAwemeInfoMap: createAwemeStoreLegacyAdapter(awemeStore),
    getFilterRules: () => rules,
    setNetworkAwemeInfo(awemeId, info) {
      awemeStore.recordNetworkAweme(info.awemeInfo, { awemeId });
    },
    trimNetworkAwemeInfoMap() {
      return 0;
    },
  };
};

const runHookedResponse = async ({ url, rules, payload, originResponse }) => {
  let hookCallback;
  const mockAjaxHooker = {
    hook(cb) {
      hookCallback = cb;
      return { remove() {} };
    },
  };
  const awemeStore = new AwemeStore();
  const state = createMockState(rules, awemeStore);
  const cleanup = registerVideoFilterNetworkHook(state, mockAjaxHooker, awemeStore);
  try {
    const request = {
      url,
      response: originResponse,
    };
    hookCallback(request);
    assert.equal(typeof request.response, "function");
    const initialText = JSON.stringify(payload);
    const response = {
      finalUrl: url,
      responseText: initialText,
    };
    await request.response(response);
    return {
      initialText,
      responseText: response.responseText,
      parsed: JSON.parse(response.responseText),
      state,
      awemeStore,
    };
  } finally {
    cleanup();
  }
};

describe("Unified 5 FilterResponseAdapters & write-pointer compaction", () => {
  it("Type 1 (aweme_list): compacts high hit-rate list cleanly and chains async originResponse", async () => {
    const rule = {
      enable: true,
      uuid: "type1-rule",
      name: "屏蔽偶数",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "^drop-", remarks: "" },
    };
    const items = Array.from({ length: 200 }, (_, i) => ({
      aweme_id: `id-${i}`,
      desc: i % 4 === 0 ? `keep-${i}` : `drop-${i}`,
    }));
    let originCalled = false;
    const { parsed } = await runHookedResponse({
      url: "https://www.douyin.com/aweme/v1/web/tab/feed/?count=200",
      rules: [rule],
      payload: { aweme_list: items },
      originResponse: async () => {
        await Promise.resolve();
        originCalled = true;
      },
    });
    assert.equal(originCalled, true);
    assert.equal(parsed.aweme_list.length, 50);
    assert.equal(parsed.aweme_list[0].aweme_id, "id-0");
    assert.equal(parsed.aweme_list[49].aweme_id, "id-196");
  });

  it("Type 2 (follow/familiar): filters live cards via merged cell_room without mutating original entry.aweme", async () => {
    const dropLiveRule = {
      enable: true,
      uuid: "type2-drop-live",
      name: "屏蔽特定直播间",
      data: {
        scope: ["all"],
        ruleName: "isLive",
        ruleValue: "true",
        remarks: "",
      },
      dynamicData: [
        {
          ruleName: "liveStreamRoomTitle",
          ruleValue: "需要屏蔽的直播",
          remarks: "",
        },
      ],
    };
    const payload = {
      data: [
        {
          aweme: { aweme_id: "f1", desc: "直播卡1" },
          cell_room: { rawdata: JSON.stringify({ title: "需要屏蔽的直播" }) },
        },
        {
          aweme: { aweme_id: "f2", desc: "保留但带cell_room" },
          cell_room: { rawdata: JSON.stringify({ title: "保留直播间" }) },
        },
      ],
    };
    const { parsed } = await runHookedResponse({
      url: "https://www.douyin.com/aweme/v1/web/follow/feed/",
      rules: [dropLiveRule],
      payload,
    });

    assert.equal(parsed.data.length, 1);
    assert.equal(parsed.data[0].aweme.aweme_id, "f2");
    // Original nested aweme object must NOT have synthetic cell_room injected into response JSON!
    assert.equal("cell_room" in parsed.data[0].aweme, false);
    assert.ok(parsed.data[0].cell_room);
  });

  it("Type 3 (v1 module cards): parses JSON-encoded card.aweme, skips missing/empty/null cards, and compacts", async () => {
    const rule = {
      enable: true,
      uuid: "type3-rule",
      name: "屏蔽词或空文案",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "过滤|^$", remarks: "" },
    };
    const { parsed } = await runHookedResponse({
      url: "https://www.douyin.com/aweme/v1/web/module/feed/",
      rules: [rule],
      payload: {
        cards: [
          { aweme: JSON.stringify({ aweme_id: "c1", desc: "需要过滤" }) },
          { aweme: "" },
          { aweme: "null" },
          { card_type: "banner" },
          { aweme: JSON.stringify({ aweme_id: "c2", desc: "正常卡片" }) },
        ],
      },
    });
    // Only c1 is filtered; non-video cards (empty, "null", banner) are skipped untouched and never throw.
    assert.equal(parsed.cards.length, 4);
    assert.equal(parsed.cards[0].aweme, "");
    assert.equal(parsed.cards[1].aweme, "null");
    assert.equal(parsed.cards[2].card_type, "banner");
    assert.equal(JSON.parse(parsed.cards[3].aweme).aweme_id, "c2");
  });

  it("registerNetworkAwemeConsumer tracks per-registration tokens and ignores invalid/blob URLs safely", () => {
    let activeHooks = 0;
    let hookCb;
    const mockAjaxHooker = {
      hook(cb) {
        activeHooks++;
        hookCb = cb;
        return {
          remove() {
            activeHooks--;
          },
        };
      },
    };
    const store = new AwemeStore();
    const stopFirst = registerNetworkAwemeConsumer("downloader", { awemeStore: store, ajaxHooker: mockAjaxHooker });
    const stopSecond = registerNetworkAwemeConsumer("downloader", { awemeStore: store, ajaxHooker: mockAjaxHooker });
    assert.equal(activeHooks, 1);

    // Cleaning up the first overlapping registration must NOT drop the active second consumer or hook.
    stopFirst();
    assert.equal(activeHooks, 1);

    // Non-standard / blob URLs must not throw inside the ajaxHooker request handler.
    assert.doesNotThrow(() => {
      hookCb({ url: "blob:https://www.douyin.com/1234-5678" });
      hookCb({ url: "://bad-url" });
    });

    stopSecond();
    assert.equal(activeHooks, 0);
  });

  it("Type 5 (aweme_detail): caches detail without mutating or re-serializing responseText", async () => {
    const rule = {
      enable: true,
      uuid: "type5-rule",
      name: "命中单视频",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "命中", remarks: "" },
    };
    const { initialText, responseText, state } = await runHookedResponse({
      url: "https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=d1",
      rules: [rule],
      payload: {
        aweme_detail: { aweme_id: "d1", desc: "命中但不删除" },
      },
    });
    assert.equal(responseText, initialText);
    assert.equal(state.networkAwemeInfoMap.has("d1"), true);
  });

  it("rejects arrays in isObjectRecord across adapters, locks host AwemeStore, and avoids hot raw retention for stats-only consumers", async () => {
    const emptyDescRule = {
      enable: true,
      uuid: "array-guard-rule",
      name: "匹配空描述",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "^$", remarks: "" },
    };

    // Malformed array elements in aweme_list and aweme_detail must be skipped safely, not treated as records.
    const { parsed, awemeStore } = await runHookedResponse({
      url: "https://www.douyin.com/aweme/v1/web/tab/feed/",
      rules: [emptyDescRule],
      payload: {
        aweme_list: [["unexpected-array"], { aweme_id: "valid-1", desc: "正常视频" }],
      },
    });
    assert.equal(parsed.aweme_list.length, 2);
    assert.equal(awemeStore.has("valid-1"), true);
    assert.equal(awemeStore.coldSize, 1);

    // Host locks its AwemeStore: registering another consumer with a different store must throw.
    let hookCb;
    const mockAjaxHooker = {
      hook(cb) {
        hookCb = cb;
        return { remove() {} };
      },
    };
    const storeA = new AwemeStore();
    const storeB = new AwemeStore();
    const stopCounts = registerNetworkAwemeConsumer("counts", { awemeStore: storeA, ajaxHooker: mockAjaxHooker });
    try {
      assert.throws(
        () => registerNetworkAwemeConsumer("downloader", { awemeStore: storeB, ajaxHooker: mockAjaxHooker }),
        /different AwemeStore/
      );

      // When only the stats-only `counts` consumer is active, entries go to coldCache without retaining hot raw payloads.
      const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/", response: undefined };
      hookCb(req);
      req.response({
        finalUrl: req.url,
        responseText: JSON.stringify({
          aweme_list: [{ aweme_id: "cold-only-1", statistics: { digg_count: 321, comment_count: 4 } }],
        }),
      });
      assert.equal(storeA.hasHot("cold-only-1"), false);
      assert.equal(storeA.getStatsProjection("cold-only-1")?.diggCount, 321);
    } finally {
      stopCounts();
    }
  });
});

describe("Custom function timeout & split filter perf metrics", () => {
  it("times out hanging custom function without stalling batch and records diagnostic error", async () => {
    const diagnostics = new FilterDiagnosticsStore();
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics, {
      customFunctionTimeoutMs: { network: 30, dom: 80 },
    });
    const hangingRule = {
      enable: true,
      uuid: "hanging-custom-fn",
      name: "永不返回规则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        ruleValue: "return new Promise(() => {});",
        remarks: "",
      },
    };
    const fallbackRule = {
      enable: true,
      uuid: "after-timeout-rule",
      name: "超时后继续匹配",
      data: {
        scope: ["all"],
        ruleName: "desc",
        ruleValue: "正常命中",
        remarks: "",
      },
    };

    const startedAt = performance.now();
    const result = await engine.checkAwemeInfoIsFilter(
      [hangingRule, fallbackRule],
      { aweme_id: "t1", desc: "正常命中" },
      "network",
      false,
      "xhr-tab"
    );
    const elapsedMs = performance.now() - startedAt;

    assert.equal(result.isFilter, true);
    assert.equal(result.matchedFilterRule?.uuid, "after-timeout-rule");
    assert.ok(elapsedMs < 500, `Expected fast timeout, took ${elapsedMs}ms`);

    const diag = diagnostics.getRuleDiagnostic("hanging-custom-fn");
    assert.ok(diag);
    assert.match(diag.lastError ?? "", /超时/);
  });

  it("reports filter.rule.cpuSlice (count=slices), filter.rule.attempts, and split await counts", async () => {
    DouYinPerformance.reset();
    DouYinPerformance.enable("trace");
    try {
      const asyncRule = {
        enable: true,
        uuid: "perf-async-rule",
        name: "异步指标测试",
        data: {
          scope: ["all"],
          ruleName: ["nickname", "desc"],
          isFunctionHandler: true,
          ruleValue: "return data.ruleKey === 'desc' && String(data.transformAwemeInfo.desc).includes('drop');",
          remarks: "",
        },
      };

      await runHookedResponse({
        url: "https://www.douyin.com/aweme/v1/web/tab/feed/",
        rules: [asyncRule],
        payload: {
          aweme_list: [
            { aweme_id: "p1", desc: "drop-1", author: { nickname: "n1" } },
            { aweme_id: "p2", desc: "keep-2", author: { nickname: "n2" } },
          ],
        },
      });

      const snap = DouYinPerformance.snapshot();
      const cpuSlice = snap.durations.find((d) => d.key === "filter.rule.cpuSlice");
      const attempts = snap.counters.find((c) => c.key === "filter.rule.attempts");
      const itemAwaits = snap.counters.find((c) => c.key === "filter.response.xhr-tab.itemAwaitCount");
      const customFnAwaits = snap.counters.find((c) => c.key === "filter.response.xhr-tab.customFunctionAwaitCount");

      assert.ok(cpuSlice, "filter.rule.cpuSlice should exist");
      assert.ok(attempts, "filter.rule.attempts should exist");
      assert.equal(attempts.total, 4); // 2 items x 2 fields
      // sliceCount counts actual CPU slices (not rule attempts)
      assert.ok(cpuSlice.count > 0);
      assert.equal(cpuSlice.lastMeta.ruleAttemptCount, 4);
      assert.equal(itemAwaits?.total, 2);
      assert.equal(customFnAwaits?.total, 4);
    } finally {
      DouYinPerformance.disable();
    }
  });
});
