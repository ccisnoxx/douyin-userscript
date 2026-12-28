import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime, FilterRuleRepository, state;
const rule = (uuid, name = uuid, scope = "all") => ({
  uuid,
  name,
  enable: true,
  data: { scope: [scope], ruleName: "nickname", ruleValue: "demo", remarks: "" },
});

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ FilterRuleRepository } = await runtime.load("/src/main/video/filter/FilterRuleRepository.ts"));
  ({ DouYinVideoFilterState: state } = await runtime.load("/src/main/video/filter/DouYinVideoFilterState.ts"));
});
after(async () => runtime.close());

it("导入确认期间按 UUID 合并最新规则，关闭、冲突和相同内容不空写", async (t) => {
  const { DOMUtils, pops, utils } = await runtime.load("/src/env.ts");
  const { default: Qmsg } = await import("qmsg");
  const repo = new FilterRuleRepository();
  const other = new FilterRuleRepository();
  const writes = t.mock.method(repo, "setAllRule");
  let prompt, importText, click, beforeDestroy;
  t.mock.method(Qmsg, "success", () => {});
  t.mock.method(Qmsg, "info", () => {});
  const warnings = t.mock.method(Qmsg, "warning", () => {});
  t.mock.method(utils, "getClipboardInfo", async () => ({ content: importText }));
  t.mock.method(DOMUtils, "on", (node, evt, fn) => {
    if (node === "fixture") click = fn;
    return { off() {} };
  });
  t.mock.method(pops, "alert", (cfg) => {
    if (cfg.title.text === "覆盖规则") {
      prompt.resolve(cfg);
      return {
        emitter: {
          on(event, fn) {
            if (event === "pops:before-destory") beforeDestroy = fn;
          },
        },
      };
    }
    return { close() {}, $shadowRoot: { querySelector: (q) => (q.includes("clipboard") ? "fixture" : null) } };
  });
  const A = rule("A"),
    B = rule("B"),
    B2 = rule("B", "changed"),
    C = rule("C"),
    A2 = rule("A", "replacement");
  async function run(action, incoming, latest, expected, writeCount, original = [A, B]) {
    other.setAllRule(original);
    writes.mock.resetCalls();
    prompt = Promise.withResolvers();
    importText = JSON.stringify(incoming);
    const callback = t.mock.fn();
    repo.importRules(callback);
    const task = click(new Event("click", { cancelable: true }));
    const dialog = await Promise.race([prompt.promise, task.then(() => assert.fail("未等待确认"))]);
    other.setAllRule(latest);
    dialog.btn[action].callback({
      close() {
        beforeDestroy();
      },
    });
    await task;
    assert.deepEqual(
      repo.getAllRule().map(({ provenance, trustLevel, ...data }) => data),
      expected
    );
    assert.equal(writes.mock.callCount(), writeCount);
    assert.equal(callback.mock.callCount(), writeCount);
  }
  await run("close", [A2], [A, B2, C], [A, B2, C], 0);
  await run("ok", [A2], [C, A, B2], [C, A2, B2], 1);
  await run("close", [A2, C], [A], [A, C], 1);
  await run("ok", [A], [A, B], [A, B], 0);
  await run("ok", [{ name: A.name, uuid: A.uuid, data: { remarks: "", ...A.data }, enable: true }], [A, B], [A, B], 0);
  await run("ok", [A2], [B], [B], 0);
  const updated = rule("A", "external"),
    external = rule("C", "external");
  await run("ok", [A2, C], [updated, B, external], [updated, B, external], 0);
  await run("ok", [A2, C], [A], [A, C], 1, [updated, A]);
  await run("ok", [A2, C], [updated, A], [updated, A, C], 1);
  assert.ok(warnings.mock.callCount() > 0);
});

it("未指定范围与显式 all 不共用规则或编译计划，跨页写入及重入后不使用旧命中", async () => {
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { DOUYIN_VIDEO_FILTER_ENABLE_KEY: key } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterState.ts"
  );
  Panel.setDefaultValue(key, true);
  const replace = (rules) => simulateRemoteChange("dy-video-filter-rule", rules);
  const repo = state.videoFilterRuleStorage;
  const hits = state.isFilterAwemeInfoListWithOnlyShowFilteredVideo;
  const ids = (scope) => state.getFilterRules(scope).map((r) => r.uuid);
  state.ensureDynamicValues();
  state.ensureDynamicValues();
  try {
    for (const order of [
      [undefined, "all"],
      ["all", undefined],
    ]) {
      repo.setAllRule([rule("base"), rule("search", "search", "xhr-search")]);
      const plans = order.map((scope) => {
        assert.deepEqual(ids(scope), scope ? ["base"] : ["base", "search"]);
        const plan = state.getCompiledPlan(scope);
        assert.ok(plan);
        assert.equal(state.getCompiledPlan(scope), plan);
        return plan;
      });
      assert.notEqual(...plans);
    }
    state.recordOnlyShowFilteredRule("video", rule("base"));
    const version = state.ruleVersion;
    replace([rule("remote")]);
    assert.equal(state.ruleVersion, version + 1);
    assert.deepEqual(ids(), ["remote"]);
    assert.equal(hits.has("video"), false);
    assert.deepEqual(state.getFilterRules(), repo.getAllRule());
    for (const change of [
      () => repo.setRule(rule("remote", "modified")),
      () => repo.deleteRule("remote"),
      () => repo.clearAllRule(),
    ]) {
      repo.setAllRule([rule("remote")]);
      state.recordOnlyShowFilteredRule("video", rule("remote"));
      change();
      assert.equal(hits.has("video"), false);
      assert.deepEqual(state.getFilterRules(), repo.getAllRule());
    }
    state.destroyDynamicValues();
    const stopped = state.ruleVersion;
    replace([rule("while-away")]);
    assert.equal(state.ruleVersion, stopped);
    state.ensureDynamicValues();
    assert.deepEqual(ids(), ["while-away"]);
  } finally {
    state.destroyDynamicValues();
  }
});

const storageKey = "dy-video-filter-rule";
async function mountRules(t, rules) {
  const { Panel } = await runtime.load("@components/setting/panel");
  const { DOUYIN_VIDEO_FILTER_ENABLE_KEY: key } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterState.ts"
  );
  Panel.setDefaultValue(key, true);
  state.ensureDynamicValues();
  t.after(() => state.destroyDynamicValues());
  const repo = state.videoFilterRuleStorage;
  repo.setAllRule(rules);
  return repo;
}
for (const operation of ["switch", "edit", "delete", "removed"]) {
  it("R-02 旧管理器不覆盖其他页面的新规则 · " + operation, async (t) => {
    const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
    const { simulateRemoteChange } = await runtime.load("ViteGM");
    const { default: Qmsg } = await import("qmsg");
    const warning = t.mock.method(Qmsg, "warning", () => {});
    const repo = await mountRules(t, [rule("X", "old")]);
    const { option } = createVideoFilterRuleView(state, () => rule("X", "draft"));
    const [row] = await option.data();
    const remote = rule("X", "latest"),
      extra = rule("Y");
    remote.data.ruleValue = "updated";
    simulateRemoteChange(storageKey, operation === "removed" ? [extra] : [remote, extra]);
    const controls = option.itemControls;
    if (operation === "edit") {
      const form = { querySelectorAll: () => [] };
      assert.equal((await controls.edit.onsubmit(form, true, row)).success, false);
    } else if (operation === "delete") {
      assert.equal(await controls.delete.deleteCallBack(row), false);
    } else {
      await controls.enable.callback(row, false);
    }
    if (operation !== "switch") assert.ok(warning.mock.callCount() > 0);
    assert.deepEqual(
      repo.getAllRule(),
      operation === "removed" ? [extra] : [{ ...remote, enable: operation !== "switch" }, extra]
    );
  });
}

it("R-08 同页直接覆盖、清空、恢复配置立即更新规则，仓库与 GM 通知仅生效一次", async (t) => {
  const { GM_setValue, GM_deleteValue } = await runtime.load("ViteGM");
  const repo = await mountRules(t, [rule("old")]);
  const plan = state.getCompiledPlan();
  GM_setValue(storageKey, [rule("new")]);
  assert.equal(state.getFilterRules()[0].uuid, "new");
  assert.notEqual(state.getCompiledPlan(), plan);
  GM_deleteValue(storageKey);
  assert.equal(state.getCompiledPlan(), null);
  GM_setValue(storageKey, [rule("restore")]);
  assert.equal(state.getFilterRules()[0].uuid, "restore");
  const before = state.ruleVersion;
  repo.setRule(rule("restore", "changed"));
  assert.equal(state.ruleVersion, before + 1);
  assert.equal(state.getFilterRules()[0].name, "changed");
});

function accelerateRuleTimeout(t) {
  // 缩短规则自身的 1500ms 计时，响应预算耗尽不计入连续超时。
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => real(fn, ms === 1500 ? 5 : ms, ...args));
}

it("R-04 连续超时的规则跨无关更新和重挂载仍暂停，修改自身后恢复", async (t) => {
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const slow = rule("slow");
  slow.data.isFunctionHandler = true;
  slow.data.ruleValue = "return new Promise(()=>{});";
  const repo = await mountRules(t, [slow, rule("B")]);
  const base = state.filterBase;
  accelerateRuleTimeout(t);
  for (let i = 0; i < 3; i++) {
    await base.evaluateAwemeWithPlan(state.getCompiledPlan(), { aweme_id: "X" }, "network", false, "xhr-video");
  }
  const paused = () => base.ruleEngine.isRuleDisabled("slow");
  assert.ok(paused(), "三次超时后应暂停");
  simulateRemoteChange(storageKey, [structuredClone(slow), rule("B", "changed")]);
  assert.ok(paused(), "修改 B 不应恢复 A");
  state.destroyDynamicValues();
  state.ensureDynamicValues();
  assert.ok(paused(), "重挂载不应恢复 A");
  assert.equal(base.getRuleDiagnostics("slow").timeoutCount, 3);
  repo.setRule(rule("slow", "replaced"));
  assert.equal(paused(), false);
});

it("R-02/R-08 全局批量导入重复 UUID 能刷新缓存，单行操作不猜测目标", async (t) => {
  const { GM_setValues } = await runtime.load("ViteGM");
  const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
  const { default: Qmsg } = await import("qmsg");
  t.mock.method(Qmsg, "warning", () => {});
  const repo = await mountRules(t, [rule("X", "old")]);
  assert.equal(state.getFilterRules().length, 1);
  const original = [rule("X", "other"), rule("X", "old")];
  GM_setValues({ [storageKey]: structuredClone(original) });
  assert.deepEqual(state.getFilterRules(), original);
  const { option } = createVideoFilterRuleView(state, () => rule("X", "draft"));
  const rows = await option.data();
  await option.itemControls.enable.callback(rows[1], false);
  assert.equal(await option.itemControls.delete.deleteCallBack(rows[0]), false);
  assert.equal((await option.itemControls.edit.onsubmit({ querySelectorAll: () => [] }, true, rows[0])).success, false);
  assert.deepEqual(repo.getAllRule(), original);
});

it("R P2-05 非法历史配置使旧计划失效，保留原值并可恢复", async (t) => {
  const repo = await mountRules(t, [rule("old")]);
  const { GM_setValues, GM_getValue } = await runtime.load("ViteGM");
  assert.ok(state.getCompiledPlan());
  for (const value of [[null], {}, [rule("X"), null]]) {
    GM_setValues({ [storageKey]: value });
    assert.equal(state.getCompiledPlan(), null);
    assert.deepEqual(GM_getValue(storageKey), value);
  }
  GM_setValues({ [storageKey]: [rule("restored")] });
  assert.equal(state.getFilterRules()[0].uuid, "restored");
});
it("R P2-05 校准抛错时不得残留 GM 监听", async (t) => {
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const repo = state.videoFilterRuleStorage;
  const get = t.mock.method(repo.storage, "getAllRule", () => {
    throw new Error("read failed");
  });
  for (let i = 0; i < 3; i++) {
    assert.throws(() => state.ensureDynamicValues(), /read failed/);
    state.destroyDynamicValues();
  }
  get.mock.restore();
  const before = state.ruleVersion;
  simulateRemoteChange(storageKey, [rule("late")]);
  assert.equal(state.ruleVersion, before);
});
it("R 边界1 确认清空时不能删除期间变化的规则", async (t) => {
  const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const { default: Qmsg } = await import("qmsg");
  t.mock.method(Qmsg, "warning", () => {});
  const repo = await mountRules(t, [rule("X")]);
  const { option } = createVideoFilterRuleView(state, () => rule("draft"));
  for (const latest of [[rule("X"), rule("Y")], [rule("X", "new")], []]) {
    repo.setAllRule([rule("X")]);
    const before = await option.data();
    simulateRemoteChange(storageKey, latest);
    const cleared = option.bottomControls.clear.callback(before);
    assert.deepEqual(repo.getAllRule(), latest);
    assert.equal(cleared, false);
  }
  repo.setAllRule([rule("X")]);
  assert.equal(option.bottomControls.clear.callback(await option.data()), true);
  assert.deepEqual(repo.getAllRule(), []);
});
it("R P2-05 非法存储不可被添加或确认清空覆盖", async (t) => {
  const repo = await mountRules(t, [rule("X")]);
  const { GM_setValue, GM_getValue } = await runtime.load("ViteGM");
  const { default: Qmsg } = await import("qmsg");
  t.mock.method(Qmsg, "warning", () => {});
  const broken = [null, rule("X")];
  GM_setValue(storageKey, broken);
  try {
    assert.equal(repo.addRule(rule("Y")), false);
    assert.equal(repo.clearAllRule([]), false);
    assert.deepEqual(GM_getValue(storageKey), broken);
  } finally {
    GM_setValue(storageKey, []);
  }
});

async function clearFixture(t) {
  const root = {};
  const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const { DOMUtils, pops } = await runtime.load("/src/env.ts");
  const { default: Qmsg } = await import("qmsg");
  t.mock.method(Qmsg, "warning", () => {});
  t.mock.method(Qmsg, "success", () => {});
  const repo = await mountRules(t, [rule("X"), rule("Y")]);
  const view = createVideoFilterRuleView(state, () => rule("draft"));
  const dialogs = [],
    select = () => ({ selectedIndex: 0 });
  let shown;
  t.mock.method(pops, "confirm", (config) => {
    dialogs.push(config);
    return { $shadowRoot: dialogs.length === 1 ? root : {}, close() {} };
  });
  t.mock.method(view, "parseViewElement", () => ({
    $externalSelect: select(),
    $ruleValueSelect: select(),
    $searchInput: {},
  }));
  t.mock.method(view, "appendRuleItemElement", (_, rows) => {
    shown = rows.map((r) => r.uuid);
  });
  t.mock.method(view, "clearContent", () => {
    shown = [];
  });
  t.mock.method(view, "setDeleteBtnText", () => {});
  t.mock.method(DOMUtils, "createElement", () => ({}));
  t.mock.method(DOMUtils, "append", (sel, items) => Object.assign(sel, items));
  t.mock.method(DOMUtils, "on", () => {});
  t.mock.method(DOMUtils, "onInput", () => {});
  t.mock.method(DOMUtils, "val", () => "");
  await view.showView((r) => r.uuid === "X");
  assert.deepEqual(shown, ["X"]);
  return { root, view, dialogs, repo, simulateRemoteChange, rows: () => shown };
}
it("R 边界1 管理器清空冲突刷新时保留当前列表筛选", async (t) => {
  const { dialogs, repo, simulateRemoteChange, rows } = await clearFixture(t);
  await dialogs[0].btn.other.callback();
  const latest = [rule("X"), rule("Y"), rule("Z")];
  simulateRemoteChange(storageKey, latest);
  await dialogs[1].btn.ok.callback();
  assert.deepEqual(repo.getAllRule(), latest);
  assert.deepEqual(rows(), ["X"]);
});
for (const mode of ["add", "delete", "edit", "replace"])
  it("W P1-02 渲染后点击清空前发生并发修改 " + mode, async (t) => {
    const { dialogs, repo, simulateRemoteChange, rows } = await clearFixture(t);
    const latest =
      mode === "add"
        ? [rule("X"), rule("Y"), rule("Z")]
        : mode === "delete"
          ? [rule("X")]
          : [rule("X"), mode === "edit" ? rule("Y", "new") : rule("Z")];
    simulateRemoteChange(storageKey, latest);
    const clear = async () => {
      const count = dialogs.length;
      await dialogs[0].btn.other.callback();
      if (dialogs.length > count) await dialogs.at(-1).btn.ok.callback();
    };
    await clear();
    assert.deepEqual(repo.getAllRule(), latest);
    assert.deepEqual(rows(), ["X"]);
    await clear();
    assert.deepEqual(repo.getAllRule(), []);
  });

it("Y P2-02 异常配置暂停计划并保留未变规则的超时诊断，真正删除才清理", async (t) => {
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const slow = rule("paused");
  slow.data.isFunctionHandler = true;
  slow.data.ruleValue = "return new Promise(()=>{});";
  const repo = await mountRules(t, [slow, rule("B")]);
  const base = state.filterBase;
  accelerateRuleTimeout(t);
  for (let i = 0; i < 3; i++)
    await base.evaluateAwemeWithPlan(state.getCompiledPlan(), { aweme_id: "X" }, "network", false, "xhr-video");
  assert.ok(base.ruleEngine.isRuleDisabled(slow.uuid));
  simulateRemoteChange(storageKey, [structuredClone(slow), null]);
  assert.equal(state.getCompiledPlan(), null);
  simulateRemoteChange(storageKey, [structuredClone(slow), rule("B")]);
  assert.ok(state.getCompiledPlan());
  assert.equal(base.ruleEngine.isRuleDisabled(slow.uuid), true);
  assert.equal(base.getRuleDiagnostics(slow.uuid).timeoutCount, 3);
  simulateRemoteChange(storageKey, [null]);
  repo.setAllRule([]);
  assert.equal(base.ruleEngine.isRuleDisabled(slow.uuid), false);
  assert.equal(base.getRuleDiagnostics(slow.uuid), undefined);
});

it("W P1-02 局部更新后远端恢复旧列表也不能清空", async (t) => {
  const { view, root, dialogs, repo, simulateRemoteChange } = await clearFixture(t);
  const edited = rule("X", "local");
  repo.setRule(edited);
  t.mock.method(view, "createRuleItemElement", () => ({}));
  await view.updateRuleItemElement(edited, { after() {}, remove() {} }, root);
  simulateRemoteChange(storageKey, [rule("X"), rule("Y")]);
  await dialogs[0].btn.other.callback();
  if (dialogs.length > 1) await dialogs[1].btn.ok.callback();
  assert.deepEqual(repo.getAllRule(), [rule("X"), rule("Y")]);
});

it("W P1-02 确认期间窗口已展示另一版本，即使远端又恢复原列表也不能沿用旧确认", async (t) => {
  const { view, root, dialogs, repo, simulateRemoteChange } = await clearFixture(t);
  await dialogs[0].btn.other.callback();
  const edited = rule("X", "local");
  repo.setRule(edited);
  t.mock.method(view, "createRuleItemElement", () => ({}));
  await view.updateRuleItemElement(edited, { after() {}, remove() {} }, root);
  simulateRemoteChange(storageKey, [rule("X"), rule("Y")]);
  await dialogs[1].btn.ok.callback();
  assert.deepEqual(repo.getAllRule(), [rule("X"), rule("Y")]);
});

it("AE P1-02 窗口原有两条同 UUID 时拒绝切换另一条幸存记录", async (t) => {
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
  const { default: Qmsg } = await import("qmsg");
  const warning = t.mock.method(Qmsg, "warning", () => {});
  const a = rule("X", "A"),
    b = rule("X", "B");
  b.data.ruleValue = "different";
  const repo = await mountRules(t, [a, b]);
  const { option } = createVideoFilterRuleView(state, () => rule("draft"));
  const rows = await option.data();
  simulateRemoteChange(storageKey, [structuredClone(b)]);
  await option.itemControls.enable.callback(rows[0], false);
  assert.deepEqual(repo.getAllRule(), [b]);
  assert.equal(warning.mock.callCount(), 1);
});

for (const action of ["edit", "delete"])
  for (const duplicate of [true, false])
    it("AE P1-02 展示重复记录后不能改写远端幸存项 " + action + " " + duplicate, async (t) => {
      const { simulateRemoteChange } = await runtime.load("ViteGM");
      const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
      const { default: Qmsg } = await import("qmsg");
      const warning = t.mock.method(Qmsg, "warning", () => {});
      const a = rule("X", "original");
      const repo = await mountRules(t, duplicate ? [a, structuredClone(a)] : [a]);
      const { option } = createVideoFilterRuleView(state, () => rule("X", "edited"));
      const [row] = await option.data();
      if (duplicate) simulateRemoteChange(storageKey, [structuredClone(a)]);
      const controls = option.itemControls;
      const ok =
        action === "edit"
          ? (await controls.edit.onsubmit({ querySelectorAll: () => [] }, true, row)).success
          : await controls.delete.deleteCallBack(row);
      assert.equal(ok, !duplicate);
      assert.deepEqual(repo.getAllRule(), duplicate ? [a] : action === "edit" ? [rule("X", "edited")] : []);
      assert.equal(warning.mock.callCount(), duplicate ? 1 : 0);
    });

it("AO P2-07 重复 UUID 重排和修改仅影响对应行的诊断与暂停", async (t) => {
  const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const a = rule("shared", "A", "xhr-tab"),
    b = rule("shared", "B", "xhr-video");
  Object.assign(a.data, { isFunctionHandler: true, ruleValue: "return new Promise(()=>{});" });
  Object.assign(b.data, { isFunctionHandler: true, ruleValue: "return true;" });
  const repo = await mountRules(t, [a, b]);
  const base = state.filterBase;
  accelerateRuleTimeout(t);
  const evaluate = (scope) =>
    base.evaluateAwemeWithPlan(state.getCompiledPlan(scope), { aweme_id: "X" }, "network", false, scope);
  for (let i = 0; i < 3; i++) await evaluate("xhr-tab");
  simulateRemoteChange(storageKey, structuredClone([b, a]));
  assert.equal(base.getRuleDiagnostics("shared")?.timeoutCount, 3);
  assert.equal((await evaluate("xhr-video")).matchedFilterRule?.name, "B");
  const { option } = createVideoFilterRuleView(state, () => a);
  assert.deepEqual(
    (await option.data()).map((row) => option.getDataItemName(row)),
    ["B（命中1次）", "A（命中0次，最近错误）"]
  );
  repo.setAllRule([{ ...b, name: "B2" }, a]);
  assert.equal(base.getRuleDiagnostics("shared")?.timeoutCount, 3);
  assert.equal(base.getRuleDiagnostics().filter((d) => d.uuid === "shared").length, 1);
  assert.equal((await evaluate("xhr-video")).matchedFilterRule?.name, "B2");
  repo.setAllRule([{ ...b, name: "B2" }]);
  assert.equal(base.getRuleDiagnostics("shared")?.hitCount, 1);
  assert.equal(base.ruleEngine.isRuleDisabled("shared"), false);
});

it("精简 A8 基准重置只清一次共享仓库并终止旧解析，诊断重置保留仓库", async (t) => {
  const { DouYinPerformance: perf } = await runtime.load("/src/performance/DouYinPerformance.ts");
  const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  const clear = t.mock.method(store, "clearAll");
  const signal = state.resetSignal;
  store.recordNetworkAweme({ aweme_id: "X", desc: "test" });
  state.resetDiagnosticsAndCaches();
  assert.equal(store.has("X"), true);
  assert.equal(signal.aborted, false);
  perf.resetBenchmarkState();
  assert.equal(signal.aborted, true);
  assert.equal(state.resetSignal.aborted, false);
  assert.equal(store.has("X"), false);
  assert.equal(clear.mock.callCount(), 1);
});
