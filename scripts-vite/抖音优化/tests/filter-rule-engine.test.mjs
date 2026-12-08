import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime;
let FilterRuleEngine;
let FilterDiagnosticsStore;
let AwemeInfoTransformer;
let validateImportRules;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ FilterRuleEngine } = await runtime.load("/src/main/video/filter/FilterRuleEngine.ts"));
  ({ FilterDiagnosticsStore } = await runtime.load("/src/main/video/filter/FilterDiagnosticsStore.ts"));
  ({ AwemeInfoTransformer } = await runtime.load("/src/main/video/filter/AwemeInfoTransformer.ts"));
  ({ validateImportRules } = await runtime.load("/src/main/video/filter/FilterRuleRepository.ts"));
});

after(async () => {
  await runtime?.close();
});

const makeAweme = (overrides = {}) => ({
  aweme_id: "aweme-100",
  desc: "普通视频标题",
  author: {
    nickname: "作者小王",
    uid: "u123",
    follow_status: 0,
    custom_verify: "",
    enterprise_verify_reason: "",
  },
  statistics: {
    digg_count: 150,
    comment_count: 12,
    collect_count: 5,
    share_count: 3,
    play_count: 1000,
  },
  video: {
    width: 1080,
    height: 1920,
    duration: 25000,
  },
  video_tag: [{ level: 1, tag_id: 1, tag_name: "游戏" }],
  ...overrides,
});

describe("FilterRuleEngine", () => {
  it("supports array ruleName on both main and dynamic options identically across sync and async paths", async () => {
    const diagnostics = new FilterDiagnosticsStore();
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics);

    const syncRule = {
      enable: true,
      uuid: "rule-dynamic-array-sync",
      name: "主条件+动态条件多字段",
      data: {
        scope: ["all"],
        ruleName: ["nickname", "desc"],
        ruleValue: "普通视频",
        remarks: "",
      },
      dynamicData: [
        {
          ruleName: ["musicTitle", "videoTag"],
          ruleValue: "游戏",
          remarks: "",
        },
        {
          ruleName: ["uid", "nickname"],
          ruleValue: "小王",
          remarks: "",
        },
      ],
    };

    const asyncRule = {
      ...syncRule,
      uuid: "rule-dynamic-array-async",
      dynamicData: [
        syncRule.dynamicData[0],
        {
          ruleName: ["uid", "nickname"],
          isFunctionHandler: true,
          ruleValue: "return data.ruleKey === 'nickname' && String(data.transformAwemeInfo.nickname).includes('小王');",
          remarks: "",
        },
      ],
    };

    const aweme = makeAweme();
    const syncHit = engine.checkAwemeInfoIsFilterSync([syncRule], aweme, "network", false, "xhr-tab");
    const asyncHit = await engine.checkAwemeInfoIsFilter([asyncRule], aweme, "network", false, "xhr-tab");
    assert.equal(syncHit.isFilter, true);
    assert.equal(syncHit.matchedFilterRule?.uuid, syncRule.uuid);
    assert.equal(asyncHit.isFilter, true);
    assert.equal(asyncHit.matchedFilterRule?.uuid, asyncRule.uuid);

    // When one dynamic condition misses all fields in its array, the rule must not match.
    const missAweme = makeAweme({ video_tag: [{ level: 1, tag_id: 2, tag_name: "美食" }] });
    const syncMiss = engine.checkAwemeInfoIsFilterSync([syncRule], missAweme, "network", false, "xhr-tab");
    const asyncMiss = await engine.checkAwemeInfoIsFilter([asyncRule], missAweme, "network", false, "xhr-tab");
    assert.equal(syncMiss.isFilter, false);
    assert.equal(asyncMiss.isFilter, false);
  });

  it("classifies each multi-field rule once without duplicates or overlap in query-all mode", async () => {
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());
    const multiFieldHitRule = {
      enable: true,
      uuid: "multi-hit",
      name: "多字段命中规则",
      data: {
        scope: ["all"],
        // First field misses, second and third fields both match
        ruleName: ["uid", "desc", "nickname"],
        ruleValue: "视频|小王",
        remarks: "",
      },
    };
    const multiFieldMissRule = {
      enable: true,
      uuid: "multi-miss",
      name: "多字段未命中规则",
      data: {
        scope: ["all"],
        ruleName: ["desc", "nickname", "uid"],
        ruleValue: "绝不匹配关键字",
        remarks: "",
      },
    };
    const asyncHitRule = {
      enable: true,
      uuid: "async-multi-hit",
      name: "异步多字段命中规则",
      data: {
        scope: ["all"],
        ruleName: ["uid", "desc", "nickname"],
        isFunctionHandler: true,
        ruleValue: "return data.ruleKey === 'desc' || data.ruleKey === 'nickname';",
        remarks: "",
      },
    };

    const aweme = makeAweme();

    const syncRes = engine.checkAwemeInfoIsFilterSync(
      [multiFieldHitRule, multiFieldMissRule],
      aweme,
      "network",
      true,
      "dom"
    );
    assert.deepEqual(
      syncRes.matchedFilterRule.map((r) => r.uuid),
      ["multi-hit"]
    );
    assert.deepEqual(
      syncRes.notMatchedFilterRule.map((r) => r.uuid),
      ["multi-miss"]
    );

    const asyncRes = await engine.checkAwemeInfoIsFilter(
      [multiFieldHitRule, multiFieldMissRule, asyncHitRule],
      aweme,
      "network",
      true,
      "dom"
    );
    assert.deepEqual(
      asyncRes.matchedFilterRule.map((r) => r.uuid),
      ["multi-hit", "async-multi-hit"]
    );
    assert.deepEqual(
      asyncRes.notMatchedFilterRule.map((r) => r.uuid),
      ["multi-miss"]
    );
  });

  it("isolates invalid regex rules, records diagnostics, and continues evaluating remaining rules", async () => {
    const diagnostics = new FilterDiagnosticsStore();
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics);

    const brokenRule = {
      enable: true,
      uuid: "broken-regex-rule",
      name: "非法正则规则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        ruleValue: "[",
        remarks: "",
      },
    };
    const validRule = {
      enable: true,
      uuid: "valid-after-broken",
      name: "后续正常规则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        ruleValue: "普通视频",
        remarks: "",
      },
    };

    const aweme = makeAweme();
    const result = engine.checkAwemeInfoIsFilterSync([brokenRule, validRule], aweme, "network", false, "xhr-tab");
    assert.equal(result.isFilter, true);
    assert.equal(result.matchedFilterRule?.uuid, "valid-after-broken");

    const brokenDiag = diagnostics.getRuleDiagnostic("broken-regex-rule");
    assert.ok(brokenDiag);
    assert.equal(brokenDiag.hitCount, 0);
    assert.match(brokenDiag.lastError ?? "", /SyntaxError/);
    assert.equal(brokenDiag.lastSampleAwemeId, "aweme-100");
  });

  it("validates strict number comparator including negatives and decimals while rejecting malformed syntax", () => {
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());
    const runNumberRule = (ruleValue, diggCount) => {
      const rule = {
        enable: true,
        uuid: `num-${ruleValue}`,
        name: "数字比较",
        data: {
          scope: ["all"],
          ruleName: "diggCount",
          ruleValue,
          remarks: "",
        },
      };
      return engine.checkAwemeInfoIsFilterSync(
        [rule],
        makeAweme({ statistics: { digg_count: diggCount, comment_count: 0, collect_count: 0, share_count: 0 } }),
        "network",
        false,
        "xhr-tab"
      ).isFilter;
    };

    assert.equal(runNumberRule(">= 150", 150), true);
    assert.equal(runNumberRule("> 150", 150), false);
    assert.equal(runNumberRule("<= -1.5", -2), true);
    assert.equal(runNumberRule("= -0.5", -0.5), true);
    assert.equal(runNumberRule("< 10.25", 10.2), true);
    assert.equal(runNumberRule(">= abc 10", 100), false);
    assert.equal(runNumberRule("100", 100), false);
  });

  it("rejects invalid declarative regex rules during import validation while allowing custom function rules", () => {
    const { validRules, skippedRules } = validateImportRules([
      {
        uuid: "ok-1",
        enable: true,
        name: "正常正则",
        data: { scope: ["all"], ruleName: ["desc", "nickname"], ruleValue: "广告|推广", remarks: "" },
      },
      {
        uuid: "bad-regex-main",
        enable: true,
        name: "主条件非法正则",
        data: { scope: ["all"], ruleName: "desc", ruleValue: "[", remarks: "" },
      },
      {
        uuid: "bad-regex-dynamic",
        enable: true,
        name: "动态条件非法正则",
        data: { scope: ["all"], ruleName: "desc", ruleValue: "正常", remarks: "" },
        dynamicData: [{ ruleName: ["nickname"], ruleValue: "(未闭合", remarks: "" }],
      },
      {
        uuid: "ok-func",
        enable: true,
        name: "自定义函数",
        data: {
          scope: ["all"],
          ruleName: "desc",
          isFunctionHandler: true,
          ruleValue: "return [1, 2].includes(1);",
          remarks: "",
        },
      },
    ]);

    assert.deepEqual(
      validRules.map((r) => r.uuid),
      ["ok-1", "ok-func"]
    );
    assert.equal(skippedRules.length, 2);
    assert.match(skippedRules[0].reason, /非法正则表达式/);
    assert.match(skippedRules[1].reason, /非法正则表达式/);
  });

  it("tolerates dirty legacy rule with non-string ruleValue and clears rule diagnostics on invalidateRule", () => {
    const diagnostics = new FilterDiagnosticsStore();
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics);
    const dirtyRule = {
      enable: true,
      uuid: "dirty-legacy-rule",
      name: "脏规则",
      data: { scope: ["all"], ruleName: "desc", ruleValue: undefined, remarks: "" },
    };
    const brokenRule = {
      enable: true,
      uuid: "broken-to-clear",
      name: "待清理错误规则",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "[", remarks: "" },
    };
    const okRule = {
      enable: true,
      uuid: "ok-after-dirty",
      name: "正常规则",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "匹配", remarks: "" },
    };

    const res = engine.checkAwemeInfoIsFilterSync(
      [dirtyRule, brokenRule, okRule],
      makeAweme({ desc: "能够匹配" }),
      "network",
      false,
      "xhr-tab"
    );
    assert.equal(res.isFilter, true);
    assert.equal(res.matchedFilterRule?.uuid, "ok-after-dirty");
    assert.ok(diagnostics.getRuleDiagnostic("broken-to-clear")?.lastError);

    engine.invalidateRule("broken-to-clear");
    assert.equal(diagnostics.getRuleDiagnostic("broken-to-clear"), undefined);
  });
});
