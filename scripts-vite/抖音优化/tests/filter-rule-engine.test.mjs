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
  it("覆盖规则后，三个旧求值的迟到超时不能熔断同 UUID 新规则", async () => {
    for (const mode of ["single", "all"]) {
      const diagnostics = new FilterDiagnosticsStore();
      const engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics, {
        customFunctionTimeoutMs: { network: 20 },
      });
      const evaluate = (ruleValue) =>
        engine.checkAwemeInfoIsFilter(
          [
            {
              uuid: "replaced",
              name: "rule",
              enable: true,
              data: {
                scope: ["all"],
                ruleName: "desc",
                isFunctionHandler: true,
                ruleValue,
                remarks: "",
              },
            },
          ],
          makeAweme(),
          "network",
          false,
          "xhr-tab"
        );
      const pending = Array.from({ length: 3 }, () => evaluate("return new Promise(()=>{});"));
      await new Promise((resolve) => setImmediate(resolve));
      if (mode === "single") engine.invalidateRule("replaced");
      else engine.invalidateAll();
      await Promise.all(pending);
      assert.equal(engine.isRuleDisabled("replaced"), false);
      assert.equal((await evaluate("return true;")).isFilter, true);
    }
  });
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

  it("hybrid plan (49 declarative + 1 function rule) runs declarative rules synchronously without per-condition awaits and materializes full projection lazily", async () => {
    let fullParseCount = 0;
    let sparseParseCount = 0;
    const baseTransformer = new AwemeInfoTransformer();
    const spyingTransformer = {
      parseAwemeInfoDictData(...args) {
        fullParseCount++;
        return baseTransformer.parseAwemeInfoDictData(...args);
      },
      parseFilterProjection(...args) {
        sparseParseCount++;
        return baseTransformer.parseFilterProjection(...args);
      },
    };
    const engine = new FilterRuleEngine(spyingTransformer, new FilterDiagnosticsStore());

    const declarativeRules = Array.from({ length: 49 }, (_, index) => ({
      enable: true,
      uuid: `decl-${index}`,
      name: `声明式规则-${index}`,
      data: {
        scope: ["all"],
        ruleName: "desc",
        ruleValue: index === 10 ? "提前命中" : `绝不匹配-${index}`,
        remarks: "",
      },
    }));
    let fnCalls = 0;
    const functionRule = {
      enable: true,
      uuid: "fn-50",
      name: "第50条函数规则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        ruleValue:
          "return Array.isArray(data.transformAwemeInfo.videoBitRateList) && data.transformAwemeInfo.desc.includes('触发函数');",
        remarks: "",
      },
    };
    const mixedRules = [...declarativeRules, functionRule];

    // Case 1: matches declarative rule #10 -> ZERO full projections and ZERO custom function awaits.
    const metricsHitSync = {
      scopeName: "xhr-tab",
      ruleCount: mixedRules.length,
      awemeCount: 1,
      evaluatedAwemeCount: 0,
      ruleAttemptCount: 0,
      dynamicConditionAttemptCount: 0,
      customFunctionAttemptCount: 0,
      itemAwaitCount: 0,
      customFunctionAwaitCount: 0,
      awaitCount: 0,
      ruleCpuMs: 0,
      maxRuleSliceMs: 0,
      sliceCount: 0,
      slowRuleSliceCount: 0,
    };
    const res1 = await engine.checkAwemeInfoIsFilter(
      mixedRules,
      makeAweme({ desc: "提前命中测试" }),
      "network",
      false,
      "xhr-tab",
      metricsHitSync
    );
    assert.equal(res1.isFilter, true);
    assert.equal(res1.matchedFilterRule?.uuid, "decl-10");
    assert.equal(res1.isFullProjection, false);
    assert.equal(sparseParseCount, 1);
    assert.equal(fullParseCount, 0);
    assert.equal(metricsHitSync.customFunctionAwaitCount, 0);
    assert.equal(metricsHitSync.awaitCount, 0);

    // Case 2: misses all 49 declarative rules -> runs 49 sync checks without await, then lazily materializes full projection ONCE for rule #50.
    const metricsReachFn = { ...metricsHitSync, evaluatedAwemeCount: 0, ruleAttemptCount: 0, sliceCount: 0 };
    const res2 = await engine.checkAwemeInfoIsFilter(
      mixedRules,
      makeAweme({ desc: "需要触发函数" }),
      "network",
      false,
      "xhr-tab",
      metricsReachFn
    );
    assert.equal(res2.isFilter, true);
    assert.equal(res2.matchedFilterRule?.uuid, "fn-50");
    assert.equal(res2.isFullProjection, true);
    assert.equal(fullParseCount, 1);
    // Only the 1 function rule awaited (not the 49 declarative rules!).
    assert.equal(metricsReachFn.customFunctionAwaitCount, 1);
    assert.equal(metricsReachFn.awaitCount, 1);
    assert.equal(metricsReachFn.ruleAttemptCount, 50);

    // Case 3: custom function rule with explicit requiredFields skips full projection completely.
    const scopedFnRule = {
      enable: true,
      uuid: "fn-scoped",
      name: "显式字段函数规则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        requiredFields: ["desc", "nickname"],
        ruleValue:
          "return data.transformAwemeInfo.nickname === '作者小王' && data.transformAwemeInfo.desc === '显式字段';",
        remarks: "",
      },
    };
    const scopedMeta = engine.inspectRulePlan([scopedFnRule]);
    assert.equal(scopedMeta.requiresFullProjection, false);
    const fullBefore = fullParseCount;
    const res3 = await engine.checkAwemeInfoIsFilter(
      [scopedFnRule],
      makeAweme({ desc: "显式字段" }),
      "network",
      false,
      "xhr-tab"
    );
    assert.equal(res3.isFilter, true);
    assert.equal(res3.isFullProjection, false);
    assert.equal(fullParseCount, fullBefore);
    void fnCalls;
  });

  it("passes AbortSignal to custom function, separates timeout vs abort diagnostics, and circuit-breaks after consecutive timeouts", async () => {
    const diagnostics = new FilterDiagnosticsStore();
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics, {
      customFunctionTimeoutMs: { network: 25, dom: 80 },
      maxConsecutiveTimeouts: 2,
    });
    const abortAwareHangingRule = {
      enable: true,
      uuid: "abortable-timeout-rule",
      name: "可取消超时规则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        ruleValue: `
          return new Promise((resolve, reject) => {
            data.signal.addEventListener("abort", () => {
              const err = new Error("aborted by signal");
              err.name = "AbortError";
              reject(err);
            }, { once: true });
          });
        `,
        remarks: "",
      },
    };

    const r1 = await engine.checkAwemeInfoIsFilter([abortAwareHangingRule], makeAweme(), "network", false, "xhr-tab");
    assert.equal(r1.isFilter, false);
    assert.equal(engine.isRuleDisabled("abortable-timeout-rule"), false);

    const r2 = await engine.checkAwemeInfoIsFilter([abortAwareHangingRule], makeAweme(), "network", false, "xhr-tab");
    assert.equal(r2.isFilter, false);
    assert.equal(engine.isRuleDisabled("abortable-timeout-rule"), true);

    // Wait one tick for late abort acknowledgment observer.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const diag = diagnostics.getRuleDiagnostic("abortable-timeout-rule");
    assert.equal(diag?.timeoutCount, 2);
    assert.equal(diag?.abortedCount, 2);
    assert.match(diag?.disabledReason ?? "", /连续超时/);

    // Subsequent evaluation skips the disabled rule immediately (< 15ms instead of another 25ms timeout).
    const startedAt = performance.now();
    const r3 = await engine.checkAwemeInfoIsFilter([abortAwareHangingRule], makeAweme(), "network", false, "xhr-tab");
    assert.equal(r3.isFilter, false);
    assert.ok(performance.now() - startedAt < 20);
    assert.equal(diagnostics.getRuleDiagnostic("abortable-timeout-rule")?.timeoutCount, 2);
  });

  it("resets RegExp g/y lastIndex, supports explicit includes/equals matchModes, and invalidates plan on in-place rule mutation", () => {
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());

    // 1. Stateful RegExp with /g flag must not alternate true/false across repeated matches.
    const globalRegexRule = {
      enable: true,
      uuid: "global-regex-rule",
      name: "带g标志正则",
      data: {
        scope: ["all"],
        ruleName: "desc",
        ruleValue: /广告/g,
        remarks: "",
      },
    };
    const adAweme = makeAweme({ desc: "这是一个广告视频" });
    assert.equal(engine.checkAwemeInfoIsFilterSync([globalRegexRule], adAweme, "network").isFilter, true);
    assert.equal(engine.checkAwemeInfoIsFilterSync([globalRegexRule], adAweme, "network").isFilter, true);
    assert.equal(engine.checkAwemeInfoIsFilterSync([globalRegexRule], adAweme, "network").isFilter, true);

    // 2. Explicit includes & equals match modes treat regex metacharacters as literal strings.
    const includesRule = {
      enable: true,
      uuid: "includes-literal",
      name: "包含字面量",
      data: { scope: ["all"], ruleName: "desc", matchMode: "includes", ruleValue: "[促销]", remarks: "" },
    };
    const equalsRule = {
      enable: true,
      uuid: "equals-literal",
      name: "完全等于",
      data: { scope: ["all"], ruleName: "nickname", matchMode: "equals", ruleValue: "作者小王", remarks: "" },
    };
    assert.equal(
      engine.checkAwemeInfoIsFilterSync([includesRule], makeAweme({ desc: "限时[促销]活动" }), "network").isFilter,
      true
    );
    assert.equal(
      engine.checkAwemeInfoIsFilterSync([includesRule], makeAweme({ desc: "普通促销活动" }), "network").isFilter,
      false
    );
    assert.equal(
      engine.checkAwemeInfoIsFilterSync([equalsRule], makeAweme({ author: { nickname: "作者小王" } }), "network")
        .isFilter,
      true
    );
    assert.equal(
      engine.checkAwemeInfoIsFilterSync([equalsRule], makeAweme({ author: { nickname: "作者小王2" } }), "network")
        .isFilter,
      false
    );
    const { validRules } = validateImportRules([includesRule, equalsRule]);
    assert.equal(validRules.length, 2);

    // 3. In-place mutation of ruleValue without calling invalidateRule must NOT reuse stale compiled plan.
    const mutableRules = [
      {
        enable: true,
        uuid: "mutable-rule",
        name: "原地修改测试",
        data: { scope: ["all"], ruleName: "desc", ruleValue: "旧词", remarks: "" },
      },
    ];
    assert.equal(
      engine.checkAwemeInfoIsFilterSync(mutableRules, makeAweme({ desc: "包含旧词" }), "network").isFilter,
      true
    );
    mutableRules[0].data.ruleValue = "新词";
    assert.equal(
      engine.checkAwemeInfoIsFilterSync(mutableRules, makeAweme({ desc: "包含旧词" }), "network").isFilter,
      false
    );
    assert.equal(
      engine.checkAwemeInfoIsFilterSync(mutableRules, makeAweme({ desc: "包含新词" }), "network").isFilter,
      true
    );
  });
});

describe("规则执行隔离", () => {
  const rule = (id, src, scope = "all") => ({
    enable: true,
    name: "test",
    uuid: id,
    data: { scope: [scope], ruleName: "desc", ruleValue: src, isFunctionHandler: true, remarks: "" },
  });
  const get = (e, rules, scope = "xhr-tab", execOptions) =>
    e.checkAwemeInfoIsFilter(rules, makeAweme(), "network", true, scope, undefined, execOptions);
  it("AO P2-07 重复 UUID 的会话暂停不能跨记录", async () => {
    for (const same of [true, false]) {
      const e = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
        customFunctionTimeoutMs: { network: 12 },
      });
      const a = rule("one", "return new Promise(()=>{});", "xhr-tab");
      const b = rule(same ? "one" : "two", "return true;", "xhr-video");
      for (let i = 0; i < 3; i++) await get(e, [a]);
      const r = await get(e, [b], "xhr-video");
      assert.deepEqual(r.matchedFilterRule, [b]);
      assert.equal(e.getDiagnostics().length, 2);
    }
  });
  it("AO P3-01 不可变执行参数与当前记录", async () => {
    const e = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());
    const a = rule("one", "return true;", "xhr-tab");
    const b = rule("one", "return true;", "xhr-video");
    const ran = [];
    ran.push((await get(e, [a])).matchedFilterRule.length);
    a.data.ruleValue = "return false;";
    ran.push((await get(e, [a])).matchedFilterRule.length);
    ran.push((await get(e, [b], "xhr-video")).matchedFilterRule.length);
    e.invalidateAll();
    ran.push((await get(e, [b], "xhr-video")).matchedFilterRule.length);
    assert.deepEqual(ran, [1, 0, 1, 1]);
  });
  it("AL P2-01 三次剩余预算耗尽不熔断正常规则", async (t) => {
    const r = rule("one", "return new Promise(resolve=>setTimeout(()=>resolve(true),35));");
    const e = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());
    t.mock.method(performance, "now", () => 235);
    const real = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (cb, ms, ...args) => real(cb, ms === 15 ? 0 : ms, ...args));
    for (let i = 0; i < 3; i++) await get(e, [r], "xhr-tab", { deadlineMs: 250 });
    assert.equal(e.isRuleDisabled(r.uuid), false);
    assert.deepEqual((await get(e, [r], "xhr-tab", { deadlineMs: 485 })).matchedFilterRule, [r]);
  });
});

for (const mode of ["timeout", "ack", "hit"])
  it("AO P2-07 旧执行结算按调用时的行归属 " + mode, async (t) => {
    const e = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
      customFunctionTimeoutMs: { network: 25 },
      disableBrowserWorker: true,
    });
    const run = () => e.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab");
    const rule = {
      enable: true,
      uuid: "change",
      name: "old",
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        ruleValue:
          mode === "hit"
            ? "return new Promise(resolve=>setTimeout(resolve,1,true));"
            : mode === "ack"
              ? "return new Promise((resolve,reject)=>data.signal.addEventListener('abort',()=>reject(data.signal.reason)));"
              : "return new Promise(()=>{});",
        remarks: "",
      },
    };
    const original = structuredClone(rule);
    const pending = [run(), run(), run()];
    await Promise.resolve();
    rule.data.ruleValue = "return true;";
    rule.name = "new";
    await Promise.all(pending);
    assert.equal(e.getDiagnostics(rule), undefined);
    const diag = e.getDiagnostics(original);
    if (mode === "hit") assert.equal(diag.hitCount, 3);
    else {
      assert.equal(diag.timeoutCount, 3);
      if (mode === "ack") assert.equal(diag.abortedCount, 3);
    }
    assert.equal((await run()).isFilter, true);
  });

it("AO P2-07 单条件直调期间修改源行不污染新规则", async () => {
  const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
    customFunctionTimeoutMs: { network: 20 },
    disableBrowserWorker: true,
  });
  const rule = {
    uuid: "single",
    name: "original",
    enable: true,
    data: {
      scope: ["all"],
      isFunctionHandler: true,
      ruleName: "desc",
      ruleValue: "return new Promise(()=>{});",
      remarks: "",
    },
  };
  const original = structuredClone(rule);
  const pending = engine.checkFilterWithRule(
    {
      rule,
      ruleKey: "desc",
      ruleValue: rule.data.ruleValue,
      videoInfoValue: "hello",
      awemeInfo: makeAweme(),
      transformAwemeInfo: { awemeId: "1", desc: "hello" },
    },
    rule.data
  );
  await new Promise((resolve) => setImmediate(resolve));
  rule.data.ruleValue = "return false;";
  await pending;
  assert.equal(engine.getDiagnostics(rule), undefined);
  assert.equal(engine.getDiagnostics(original).timeoutCount, 1);
});

for (const asyncRule of [false, true])
  it("AO P3-01 无版本计划编译后原位改动不会改写命中记录 " + asyncRule, async () => {
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore());
    const rule = {
      uuid: "stable",
      name: "original",
      enable: true,
      data: {
        scope: ["all"],
        isFunctionHandler: asyncRule,
        ruleName: "desc",
        ruleValue: asyncRule ? "return true;" : "普通",
        remarks: "",
      },
    };
    const original = structuredClone(rule);
    const plan = engine.compileRulePlan([rule]);
    rule.data.ruleValue = asyncRule ? "return false;" : "不存在";
    const result = await engine.evaluateAwemeWithPlan(plan, makeAweme(), "network");
    assert.deepEqual(result.matchedFilterRule, original);
    assert.equal(engine.getDiagnostics(original).hitCount, 1);
    assert.equal(engine.getDiagnostics(rule), undefined);
  });

it("AM P2-02 规则启动期间外部中止原因无法读取栈时仍接收迟到拒绝", async () => {
  const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
    disableBrowserWorker: true,
  });
  const rule = {
    uuid: "aborting",
    name: "aborting",
    enable: true,
    data: {
      scope: ["all"],
      isFunctionHandler: true,
      ruleName: "desc",
      ruleValue: "throw new Error('late failure');",
      remarks: "",
    },
  };
  const ctrl = new AbortController();
  const error = Object.defineProperty(new Error("cancel"), "stack", {
    get() {
      throw new Error("stack unavailable");
    },
  });
  const pending = engine.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab", undefined, {
    signal: ctrl.signal,
  });
  ctrl.abort(error);
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(engine.getDiagnostics(rule).abortedCount, 1);
  assert.equal(engine.getDiagnostics(rule).lastError, undefined);
});

for (const mode of [
  "clear",
  "invalidate",
  "external",
  "external-plain",
  "external-early",
  "timeout",
  "budget",
  "late-reset",
])
  it(
    (["clear", "invalidate", "late-reset"].includes(mode) ? "AV P3-01 诊断重置 " : "AV P3-02 单次中止 ") + mode,
    async () => {
      const diagnostics = new FilterDiagnosticsStore(),
        engine = new FilterRuleEngine(new AwemeInfoTransformer(), diagnostics, {
          disableBrowserWorker: true,
          customFunctionTimeoutMs: { network: 45 },
        });
      const rule = {
        uuid: mode,
        name: mode,
        enable: true,
        data: {
          scope: ["all"],
          ruleName: "desc",
          isFunctionHandler: true,
          remarks: "",
          ruleValue:
            mode === "external-plain"
              ? "return new Promise(()=>{});"
              : "return new Promise((resolve,reject)=>{data.signal.addEventListener('abort',()=>{ const e=new Error('stop'); e.name='AbortError'; reject(e); });});",
        },
      };
      const ctrl = new AbortController(),
        budget = { expired: false };
      const evalRule = () =>
        engine.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab", undefined, {
          signal: ctrl.signal,
          ...(mode === "budget" ? { deadlineMs: performance.now() + 20, budget } : {}),
        });
      const p = Promise.all(Array.from({ length: ["clear", "invalidate"].includes(mode) ? 3 : 1 }, evalRule));
      if (mode === "external-early") ctrl.abort();
      await new Promise((r) => setImmediate(r));
      if (mode === "clear") engine.clearDiagnostics();
      if (mode === "invalidate") engine.invalidateAll();
      if (mode.startsWith("external") || mode === "late-reset") ctrl.abort();
      if (mode === "late-reset") engine.clearDiagnostics();
      await p;
      await new Promise((r) => setImmediate(r));
      const d = engine.getDiagnostics(rule);
      if (["clear", "invalidate", "late-reset"].includes(mode)) {
        assert.equal(d, undefined);
        assert.equal(engine.isRuleDisabled(rule), false);
        return;
      }
      assert.equal(d?.abortedCount, 1);
      assert.equal(d?.timeoutCount, mode === "timeout" ? 1 : undefined);
      assert.equal(budget.expired, mode === "budget");
    }
  );
for (const mode of ["cancel", "deadline", "queued-cancel", "queued-invalidate", "normal"])
  it("AT P2-09 调用前失效不再启动 " + mode, async (t) => {
    const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
      disableBrowserWorker: true,
    });
    const rule = {
      uuid: mode,
      name: mode,
      enable: true,
      data: {
        scope: ["all"],
        ruleName: "desc",
        isFunctionHandler: true,
        remarks: "",
        ruleValue: "setTimeout(()=>{},6363,data.signal.aborted);return true;",
      },
    };
    const ctrl = new AbortController(),
      budget = { expired: false },
      events = [];
    const real = globalThis.setTimeout;
    let time = 0;
    t.mock.method(performance, "now", () => time);
    t.mock.method(globalThis, "setTimeout", (fn, n, ...args) => {
      if (n === 6363) {
        events.push(args[0]);
        return 0;
      }
      return real(fn, n, ...args);
    });
    const p = engine.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab", undefined, {
      signal: ctrl.signal,
      budget,
      deadlineMs: 250,
    });
    if (mode === "cancel") ctrl.abort();
    if (mode === "deadline") time = 251;
    if (mode === "queued-cancel") queueMicrotask(() => ctrl.abort());
    if (mode === "queued-invalidate") queueMicrotask(() => engine.invalidateRule(mode));
    const r = await p;
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(events, mode === "normal" ? [false] : []);
    assert.equal(r.isFilter, mode === "normal");
    assert.equal(budget.expired, mode === "deadline");
  });

it("AV P3-02 函数超时清理时同步取消外层只确认一次", async (t) => {
  const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
    disableBrowserWorker: true,
    customFunctionTimeoutMs: { network: 35 },
  });
  const rule = {
    uuid: "reentrant",
    name: "reentrant",
    enable: true,
    data: {
      scope: ["all"],
      ruleName: "desc",
      isFunctionHandler: true,
      remarks: "",
      ruleValue: "return new Promise((resolve,reject)=>{setTimeout(()=>{},6655,data.signal,reject);});",
    },
  };
  const ctrl = new AbortController(),
    real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, n, ...args) => {
    if (n !== 6655) return real(fn, n, ...args);
    const [signal, reject] = args;
    signal.addEventListener(
      "abort",
      () => {
        ctrl.abort();
        reject(signal.reason);
      },
      { once: true }
    );
    return 0;
  });
  await engine.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab", undefined, {
    signal: ctrl.signal,
  });
  assert.equal(ctrl.signal.aborted, true);
  const d = engine.getDiagnostics(rule);
  assert.equal(d?.abortedCount, 1);
  assert.equal(d?.timeoutCount, 1);
});

for (const lag of [0, 9, 11])
  for (const spawn of [true, false])
    it("BD P3-01 初始化开销 " + lag + " " + spawn, async (t) => {
      let now = 0,
        delivered = 0,
        closed = 0;
      const timeouts = [];
      t.mock.method(performance, "now", () => now);
      const orig = globalThis.setTimeout;
      t.mock.method(globalThis, "setTimeout", (cb, n, ...a) => {
        timeouts.push(n);
        return orig(cb, n, ...a);
      });
      const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
        sandboxWorkerFactory() {
          now += lag;
          if (!spawn) return null;
          return {
            postMessage() {
              delivered++;
            },
            terminate() {
              closed++;
            },
          };
        },
      });
      const rule = {
        uuid: "r",
        name: "r",
        enable: true,
        data: {
          scope: ["all"],
          ruleName: "desc",
          isFunctionHandler: true,
          remarks: "",
          ruleValue: "return new Promise(()=>{});",
        },
      };
      const budget = { expired: false };
      await engine.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab", undefined, {
        deadlineMs: 10,
        budget,
      });
      assert.deepEqual(
        { delivered, closed, timeouts, expired: budget.expired },
        {
          delivered: spawn && lag < 10 ? 1 : 0,
          closed: spawn ? 1 : 0,
          timeouts: lag < 10 ? [10 - lag] : [],
          expired: true,
        }
      );
    });

for (const lag of [1, 11])
  for (const cancel of [true, false])
    it("BK P3-02 外部取消与预算 " + lag + " " + cancel, async (t) => {
      let now = 0;
      const timers = [];
      const orig = globalThis.setTimeout;
      t.mock.method(performance, "now", () => now);
      t.mock.method(globalThis, "setTimeout", (fn, ms, ...a) => {
        timers.push(ms);
        return orig(fn, ms, ...a);
      });
      const engine = new FilterRuleEngine(new AwemeInfoTransformer(), new FilterDiagnosticsStore(), {
        disableBrowserWorker: true,
      });
      const rule = {
        uuid: "r",
        name: "r",
        enable: true,
        data: { scope: ["all"], ruleName: "desc", isFunctionHandler: true, remarks: "", ruleValue: "return true;" },
      };
      const ctrl = new AbortController(),
        budget = { expired: false };
      const res = engine.checkAwemeInfoIsFilter([rule], makeAweme(), "network", false, "xhr-tab", undefined, {
        signal: ctrl.signal,
        deadlineMs: 10,
        budget,
      });
      now = 1;
      if (cancel) ctrl.abort();
      now = lag;
      const result = await res;
      assert.equal(result.isFilter, !cancel && lag === 1);
      assert.equal(engine.getDiagnostics(rule)?.abortedCount ?? 0, cancel ? 1 : 0);
      assert.equal(engine.getDiagnostics(rule)?.timeoutCount ?? 0, 0);
      if (cancel || lag > 10) assert.deepEqual(timers, []);
      if (!cancel) assert.equal(budget.expired, lag > 10);
    });
