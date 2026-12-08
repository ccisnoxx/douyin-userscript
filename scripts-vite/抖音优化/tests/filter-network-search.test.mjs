import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime;
let registerVideoFilterNetworkHook;
let DouYinVideoFilterBase;
let AwemeStore;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ registerVideoFilterNetworkHook } = await runtime.load("/src/main/video/filter/DouYinVideoFilterNetwork.ts"));
  ({ DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts"));
  ({ AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
});

after(async () => {
  await runtime?.close();
});

const createMockFilterState = (rules) => {
  const filterBase = new DouYinVideoFilterBase();
  const networkMap = new Map();
  return {
    filterBase,
    enable: { value: true },
    onlyShowFilteredVideo: { value: false },
    isFilterAwemeInfoListWithOnlyShowFilteredVideo: new Map(),
    networkAwemeInfoMap: {
      get length() {
        return networkMap.size;
      },
      getItems: () => networkMap,
      has: (k) => networkMap.has(k),
      get: (k) => networkMap.get(k),
    },
    getFilterRules: () => rules,
    setNetworkAwemeInfo(awemeId, info) {
      networkMap.set(awemeId, info);
    },
    trimNetworkAwemeInfoMap() {
      return 0;
    },
  };
};

const invokeSearchResponse = async (rules, payload) => {
  let hookCallback;
  const mockAjaxHooker = {
    hook(cb) {
      hookCallback = cb;
      return { remove() {} };
    },
  };
  const state = createMockFilterState(rules);
  const cleanup = registerVideoFilterNetworkHook(state, mockAjaxHooker, new AwemeStore());
  try {
    const request = {
      url: "https://www.douyin.com/aweme/v1/web/general/search/single/?keyword=test",
      response: undefined,
    };
    hookCallback(request);
    assert.equal(typeof request.response, "function");
    const response = {
      finalUrl: request.url,
      responseText: JSON.stringify(payload),
    };
    await request.response(response);
    return {
      parsed: JSON.parse(response.responseText),
      rawText: response.responseText,
      state,
    };
  } finally {
    cleanup();
  }
};

const syncDescRule = {
  enable: true,
  uuid: "search-sync-rule",
  name: "屏蔽广告文案",
  data: {
    scope: ["all"],
    ruleName: "desc",
    ruleValue: "屏蔽词",
    remarks: "",
  },
};

const asyncDescRule = {
  enable: true,
  uuid: "search-async-rule",
  name: "异步屏蔽广告文案",
  data: {
    scope: ["all"],
    ruleName: "desc",
    isFunctionHandler: true,
    ruleValue: "return String(data.transformAwemeInfo.desc || '').includes('屏蔽词');",
    remarks: "",
  },
};

describe("DouYinVideoFilterNetwork search fixtures & sendDislikeVideo", () => {
  it("sendDislikeVideo is synchronous no-op (does not allocate Promise)", () => {
    const base = new DouYinVideoFilterBase();
    const ret = base.sendDislikeVideo(syncDescRule, { aweme_id: "1" });
    assert.equal(ret, undefined);
  });

  for (const [label, rule] of [
    ["sync path", syncDescRule],
    ["async path", asyncDescRule],
  ]) {
    it(`Fixture 1 (${label}): only aweme_info exists`, async () => {
      const { parsed, state } = await invokeSearchResponse([rule], {
        data: [
          { aweme_info: { aweme_id: "a1", desc: "包含屏蔽词的视频" } },
          { aweme_info: { aweme_id: "a2", desc: "正常视频" } },
        ],
      });
      assert.equal(parsed.data.length, 1);
      assert.equal(parsed.data[0].aweme_info.aweme_id, "a2");
      assert.equal(state.networkAwemeInfoMap.has("a1"), true);
      assert.equal(state.networkAwemeInfoMap.has("a2"), true);
    });

    it(`Fixture 2 (${label}): only aweme_mix_info.mix_items exists`, async () => {
      const { parsed, state } = await invokeSearchResponse([rule], {
        data: [
          {
            aweme_mix_info: {
              mix_items: [
                { aweme_id: "m1", desc: "包含屏蔽词的合集项" },
                { aweme_id: "m2", desc: "保留的合集项" },
              ],
            },
          },
          {
            aweme_mix_info: {
              mix_items: [{ aweme_id: "m3", desc: "全被屏蔽词过滤的合集" }],
            },
          },
          {
            aweme_mix_info: {
              mix_items: [],
            },
          },
        ],
      });

      // Entry 1 retains m2; Entry 2 had all items filtered so outer entry is removed; Entry 3 was originally empty so preserved.
      assert.equal(parsed.data.length, 2);
      assert.deepEqual(
        parsed.data[0].aweme_mix_info.mix_items.map((it) => it.aweme_id),
        ["m2"]
      );
      assert.deepEqual(parsed.data[1].aweme_mix_info.mix_items, []);
      assert.equal(state.networkAwemeInfoMap.has("m1"), true);
      assert.equal(state.networkAwemeInfoMap.has("m2"), true);
      assert.equal(state.networkAwemeInfoMap.has("m3"), true);
    });

    it(`Fixture 3 (${label}): neither aweme_info nor aweme_mix_info.mix_items exists`, async () => {
      const emptyCardRule = {
        enable: true,
        uuid: "match-empty-desc",
        name: "匹配空描述",
        data: {
          scope: ["all"],
          ruleName: "desc",
          isFunctionHandler: rule.data.isFunctionHandler,
          ruleValue: rule.data.isFunctionHandler ? "return data.transformAwemeInfo.desc === '';" : "^$",
          remarks: "",
        },
      };
      const originalPayload = {
        data: [{ card_type: "user_banner", title: "无关卡片" }],
      };
      const { parsed, state } = await invokeSearchResponse([emptyCardRule], originalPayload);
      assert.equal(parsed.data.length, 1);
      assert.equal(parsed.data[0].card_type, "user_banner");
      assert.equal(state.networkAwemeInfoMap.length, 0);
    });
  }
});
