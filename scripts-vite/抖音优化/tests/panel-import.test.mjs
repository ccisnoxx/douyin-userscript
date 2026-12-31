import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime, gm, panel;
const key = "GM_Panel";
const rules = "dy-video-filter-rule";
before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  gm = await runtime.load("ViteGM");
  ({ Panel: panel } = await runtime.load("@components/setting/panel"));
});
after(async () => runtime.close());

it("读取缺失面板不回写空对象，整包覆盖与远程通知刷新动态值并恢复默认值", async (t) => {
  gm.GM_deleteValue(key);
  panel.setDefaultValue("flag", true);
  const value = panel.getDynamicValue("flag");
  t.after(() => value.destory());
  assert.equal(value.value, true);
  assert.equal(gm.GM_listValues().includes(key), false);
  const changes = [];
  const id = panel.addValueChangeListener("flag", (_, next, old) => changes.push([next, old]));
  t.after(() => panel.removeValueChangeListener(id));
  gm.GM_setValues({ [key]: { flag: false } });
  assert.equal(value.value, false);
  gm.simulateRemoteChange(key, { flag: true, remain: 1 });
  gm.simulateRemoteChange(key, { flag: true, remain: 2 });
  assert.equal(value.value, true);
  panel.setValue("flag", false);
  assert.deepEqual(gm.GM_getValue(key), { flag: false, remain: 2 });
  gm.GM_deleteValue(key);
  assert.equal(value.value, true);
  assert.deepEqual(changes, [
    [false, undefined],
    [true, false],
    [false, true],
    [undefined, false],
  ]);
  assert.equal(gm.GM_listValues().includes(key), false);
});

const initial = { [key]: { flag: true, untouched: 42 }, [rules]: [{ uuid: "A" }] };
async function fixture() {
  const { prepareConfigImport, readScriptConfig } = await runtime.load("@components/setting/panel-config-import");
  gm.GM_setValues(structuredClone(initial));
  return {
    read: readScriptConfig,
    prepare: (data) => prepareConfigImport(JSON.stringify(data), readScriptConfig()),
  };
}

it("已打开的开关跟随跨站覆盖和删除，等待写入期间不回跳，失败后恢复实际值", async (t) => {
  const { pops } = await runtime.load("@components/env.base");
  const { UISwitch } = await runtime.load("@components/setting/panel-components");
  const { default: Qmsg } = await import("qmsg");
  t.mock.method(Qmsg, "error", () => {});
  const field = "live-danmu-shield-rule-enable";
  gm.GM_setValue(key, { [field]: true });
  let checked = true;
  let dispose;
  const li = {
    setAttribute() {},
    "data-switch": {
      setStatus(value) {
        checked = value;
      },
    },
  };
  const saved = t.mock.fn();
  const control = UISwitch("启用", field, false, undefined, undefined, undefined, false, saved);
  t.mock.method(pops, "panel", () => ({
    $shadowRoot: { querySelectorAll: () => [li] },
    emitter: {
      on(_, fn) {
        dispose = fn;
      },
    },
  }));
  panel.showPanel([], "test", true, true);
  t.after(() => {
    dispose?.();
    panel.$data.$panel = null;
  });
  assert.equal(control.getValue(), true);
  control.afterAddToUListCallBack(control, { target: li });
  gm.simulateRemoteChange(key, { [field]: false });
  await Promise.resolve();
  assert.equal(checked, false);
  gm.simulateRemoteChange(key, { [field]: true });
  await Promise.resolve();
  assert.equal(checked, true);
  gm.GM_deleteValue(key);
  await Promise.resolve();
  assert.equal(checked, false);
  const { release } = pausePanelWrites(t);
  checked = true;
  const saving = control.callback({}, true);
  gm.simulateRemoteChange(key, { other: 1 });
  await Promise.resolve();
  assert.equal(checked, true);
  const failWrite = t.mock.method(globalThis.__TEST_GM_STORE__, "set", () => {
    throw new Error("write failed");
  });
  release();
  await saving;
  assert.equal(checked, false);
  assert.equal(saved.mock.callCount(), 0);
  assert.equal(failWrite.mock.callCount(), 1);
  failWrite.mock.restore();
  dispose();
  gm.simulateRemoteChange(key, { [field]: true });
  await Promise.resolve();
  assert.equal(checked, false);
});

it("仅规则备份没有清空权，空列表只清规则，非法结构不会写入", async () => {
  const { read, prepare } = await fixture();
  for (const bad of [null, 1, "oops", [], [{ uuid: "B" }], {}, { [key]: null }, { [key]: [] }])
    assert.equal(prepare(bad), undefined);
  const legacy = prepare({ [key]: {}, [rules]: [] });
  assert.equal(legacy.canReplace, false);
  assert.equal(legacy.commit(true), false);
  const plan = prepare({ [rules]: [] });
  assert.equal(plan.canReplace, false);
  assert.equal(plan.commit(true), false);
  assert.deepEqual(read(), initial);
  assert.equal(plan.commit(false), true);
  assert.deepEqual(read(), { ...initial, [rules]: [] });
});

it("面板按字段合并，保留并发改动，目标冲突时拒绝整次导入", async () => {
  const { read, prepare } = await fixture();
  const plan = prepare({ [key]: { flag: false } });
  gm.simulateRemoteChange(key, { flag: true, untouched: 43 });
  assert.ok(plan.commit(false));
  assert.deepEqual(read(), { ...initial, [key]: { flag: false, untouched: 43 } });
  const stale = prepare({ [key]: { flag: true }, [rules]: [] });
  gm.simulateRemoteChange(rules, [{ uuid: "remote" }]);
  const latest = read();
  assert.equal(stale.commit(false), false);
  assert.deepEqual(read(), latest);
});

it("明确清空先校验全量快照，成功时不先删除再回写已有键", async (t) => {
  const { read, prepare } = await fixture();
  const next = { [key]: { flag: false } };
  const plan = prepare(next);
  assert.equal(plan.canReplace, true);
  gm.simulateRemoteChange("late", 1);
  assert.equal(plan.commit(true), false);
  assert.deepEqual(read(), { ...initial, late: 1 });
  const events = [];
  const id = gm.GM_addValueChangeListener(key, (_, old, value) => events.push(value));
  t.after(() => gm.GM_removeValueChangeListener(id));
  assert.ok(prepare(next).commit(true));
  assert.deepEqual(read(), next);
  assert.deepEqual(events, [next[key]]);
  assert.ok(prepare(next).commit(false));
  assert.equal(events.length, 1);
});

it("前一个监听同步改回同一项时，迟到的旧值不能覆盖动态值", async (t) => {
  gm.GM_setValue(key, { flag: false });
  const id = panel.addValueChangeListener("flag", (_, value) => {
    if (value) panel.setValue("flag", false);
  });
  const dynamic = panel.getDynamicValue("flag");
  t.after(() => {
    panel.removeValueChangeListener(id);
    dynamic.destory();
  });
  assert.equal(dynamic.value, false);
  gm.simulateRemoteChange(key, { flag: true });
  assert.equal(dynamic.value, false);
  assert.equal(panel.getValue("flag"), false);
});

it("脚本配置网络导入拒绝重复请求，关闭和取消都不写入，成功后预览与远程同步", async (t) => {
  const { PanelContent } = await runtime.load("@components/setting/panel-content");
  const { DouYinLiveMessageFilter } = await runtime.load("/src/main/live/DouYinLiveMessageFilter.ts");
  const { DouYinLiveShortCut } = await runtime.load("/src/main/live/DouYinLiveShortCut.ts");
  const { AnyTouch, DOMUtils, pops, httpx } = await runtime.load("@components/env.base");
  const { default: Qmsg } = await import("qmsg");
  const { read } = await fixture();
  let tap, open, prompt, request;
  const preview = {};
  const dialogs = [];
  const abort = t.mock.fn();
  t.mock.method(Qmsg, "loading", () => ({ close() {} }));
  const success = t.mock.method(Qmsg, "success", () => {});
  const warning = t.mock.method(Qmsg, "warning", () => {});
  const failure = t.mock.method(Qmsg, "error", () => {});
  const lockApi = Object.getOwnPropertyDescriptor(navigator, "locks");
  const lock = t.mock.fn(async (_, options, run) => {
    assert.equal(options.ifAvailable, true);
    return run({});
  });
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: lock } });
  t.after(() => {
    if (lockApi) Object.defineProperty(navigator, "locks", lockApi);
    else delete navigator.locks;
  });
  t.mock.method(AnyTouch.prototype, "on", function (event, fn) {
    if (event === "tap") tap = fn;
    return this;
  });
  t.mock.method(pops, "confirm", (cfg) => {
    const state = {
      btn: cfg.btn,
      close() {
        state.destroy?.();
      },
      emitter: {
        on(_, fn) {
          state.destroy = fn;
        },
      },
      $shadowRoot: { querySelector: () => preview },
    };
    dialogs.push(state);
    return state;
  });
  t.mock.method(pops, "alert", () => ({
    close() {},
    $shadowRoot: { querySelector: (q) => (q.includes("network") ? "network" : null) },
  }));
  t.mock.method(DOMUtils, "on", (el, ev, fn) => {
    if (el === "network") open = fn;
    return { off() {} };
  });
  t.mock.method(DOMUtils, "onKeyboard", () => {});
  t.mock.method(pops, "prompt", (cfg) => {
    prompt = {
      btn: cfg.btn,
      close() {
        prompt.destroy();
      },
      emitter: {
        on(_, fn) {
          prompt.destroy = fn;
        },
      },
      $shadowRoot: { querySelector: () => ({ value: "url" }) },
    };
    return prompt;
  });
  const get = t.mock.method(httpx, "get", () => Object.assign(request.promise, { abort }));
  const [version] = PanelContent.getDefaultBottomContentConfig();
  const addEventListener = window.addEventListener;
  window.addEventListener = () => {};
  try {
    version.afterRender({ $asideLiElement: document.createElement("li") });
  } finally {
    if (addEventListener) window.addEventListener = addEventListener;
    else delete window.addEventListener;
  }
  tap();
  tap();
  const main = dialogs[0];
  for (const [name, value] of [
    [DouYinLiveMessageFilter.key, "draft"],
    [DouYinLiveShortCut.shortCut.getStorageKey(), []],
  ]) {
    assert.equal(Object.hasOwn(JSON.parse(preview.value), name), false);
    gm.simulateRemoteChange(name, value);
    assert.deepEqual(JSON.parse(preview.value)[name], value);
    gm.GM_deleteValue(name);
    assert.equal(Object.hasOwn(JSON.parse(preview.value), name), false);
  }
  const run = async (action) => {
    main.btn.ok.callback();
    open(new Event("click", { cancelable: true }));
    request = Promise.withResolvers();
    const submit = () => prompt.btn.ok.callback({ text: "url", close: prompt.close });
    const pending = submit();
    await submit();
    if (action === "close") prompt.btn.close.callback({ close: prompt.close });
    const payload = action === "partial" ? { [key]: { flag: false }, [rules]: [] } : { [rules]: [] };
    request.resolve({ status: true, data: { responseText: JSON.stringify(payload) } });
    await pending;
    if (action === "close") return;
    const actionDialog = dialogs.at(-1);
    assert.equal(actionDialog.btn.other.enable, action === "partial");
    if (action === "cancel") actionDialog.btn.cancel.callback();
    if (action === "destroy") actionDialog.destroy();
    if (action === "busy") lock.mock.mockImplementationOnce(async (_, options, run) => run(null));
    if (action === "interrupt") {
      const granted = Promise.withResolvers();
      lock.mock.mockImplementationOnce(async (_, options, run) => run(await granted.promise));
      const applying = actionDialog.btn.ok.callback();
      await actionDialog.btn.ok.callback();
      actionDialog.btn.close.callback();
      granted.resolve({});
      await applying;
    } else await actionDialog.btn.ok.callback();
  };
  await run("close");
  assert.equal(dialogs.length, 1);
  assert.equal(abort.mock.callCount(), 1);
  await run("cancel");
  await run("destroy");
  await run("busy");
  await run("interrupt");
  assert.equal(lock.mock.callCount(), 2);
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(success.mock.callCount(), 0);
  assert.deepEqual(read(), initial);
  const store = globalThis.__TEST_GM_STORE__;
  const write = t.mock.method(store, "set", (k, v) => (k === rules ? store : Map.prototype.set.call(store, k, v)));
  await run("partial");
  write.mock.restore();
  assert.equal(success.mock.callCount(), 0);
  assert.equal(failure.mock.callCount(), 1);
  assert.match(failure.mock.calls[0].arguments[0], /1\/2/);
  assert.deepEqual(JSON.parse(preview.value), { ...initial, [key]: { flag: false, untouched: 42 } });
  gm.GM_setValue(key, initial[key]);
  await run("apply");
  assert.equal(get.mock.callCount(), 7);
  assert.equal(success.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(preview.value), { ...initial, [rules]: [] });
  gm.simulateRemoteChange(key, { flag: false });
  assert.deepEqual(JSON.parse(preview.value), { [key]: { flag: false }, [rules]: [] });
  main.close();
  gm.simulateRemoteChange(key, { flag: true });
  assert.equal(JSON.parse(preview.value)[key].flag, false);
});

it("清空时面板写入触发规则同步更新，停止删除且不报告完整成功", async (t) => {
  const { read, prepare } = await fixture();
  const id = gm.GM_addValueChangeListener(key, () => gm.GM_setValue(rules, [{ uuid: "changed" }]));
  t.after(() => gm.GM_removeValueChangeListener(id));
  assert.throws(() => prepare({ [key]: { flag: false } }).commit(true), /已停止/);
  assert.deepEqual(read(), { [key]: { flag: false }, [rules]: [{ uuid: "changed" }] });
});

it("导入第一项同步改变后续目标时，不覆盖已更新的规则", async (t) => {
  const { read, prepare } = await fixture();
  const id = gm.GM_addValueChangeListener(key, () => gm.GM_setValue(rules, [{ uuid: "changed" }]));
  t.after(() => gm.GM_removeValueChangeListener(id));
  assert.throws(() => prepare({ [key]: { flag: false }, [rules]: [] }).commit(false), /已停止/);
  assert.deepEqual(read(), { [key]: { flag: false, untouched: 42 }, [rules]: [{ uuid: "changed" }] });
});

for (const action of ["silent-set", "silent-delete", "throw", "cancel", "overwrite"]) {
  it("配置写入异常不会误报成功，保留并发修改并停止后续操作 " + action, async (t) => {
    const { read, prepare } = await fixture();
    const store = globalThis.__TEST_GM_STORE__;
    const extra = "pending-cleanup";
    gm.GM_setValue(extra, 42);
    t.after(() => gm.GM_deleteValue(extra));
    const controller = new AbortController();
    const next = { [key]: { flag: false } };
    if (action !== "silent-delete") next[rules] = [];
    const plan = prepare(next);
    const id = gm.GM_addValueChangeListener(key, () => {
      if (action === "cancel") controller.abort();
      if (action === "overwrite") gm.simulateRemoteChange(rules, [{ uuid: "remote" }]);
    });
    t.after(() => gm.GM_removeValueChangeListener(id));
    if (action === "silent-delete") {
      t.mock.method(store, "delete", (k) => (k === rules ? false : Map.prototype.delete.call(store, k)));
    }
    if (action === "silent-set" || action === "throw") {
      t.mock.method(store, "set", (k, v) => {
        if (k !== rules) return Map.prototype.set.call(store, k, v);
        if (action === "throw") throw new Error("failed write");
        return store;
      });
    }
    assert.throws(
      () => plan.commit(true, controller.signal),
      (error) => {
        assert.equal(error.verified, 1);
        assert.equal(error.total, 3);
        return true;
      }
    );
    assert.deepEqual(read(), {
      [key]: next[key],
      [rules]: action === "overwrite" ? [{ uuid: "remote" }] : initial[rules],
      [extra]: 42,
    });
  });
}

it("最后一项写入同步改回前一项时，最终核对不能报告成功", async (t) => {
  const { prepare, read } = await fixture();
  const plan = prepare({ [key]: { flag: false }, [rules]: [] });
  const id = gm.GM_addValueChangeListener(rules, () => gm.simulateRemoteChange(key, { flag: true, untouched: 42 }));
  t.after(() => gm.GM_removeValueChangeListener(id));
  assert.throws(() => plan.commit(false), /已停止/);
  assert.deepEqual(read(), { ...initial, [rules]: [] });
});

it("清空开始前复核已经覆盖的值，后续写入回改前项时不再删除其他键", async (t) => {
  const { read, prepare } = await fixture();
  gm.GM_setValue("keep", 123);
  t.after(() => gm.GM_deleteValue("keep"));
  const plan = prepare({ [key]: { flag: false }, [rules]: [] });
  const id = gm.GM_addValueChangeListener(rules, () => gm.simulateRemoteChange(key, { flag: true }));
  t.after(() => gm.GM_removeValueChangeListener(id));
  assert.throws(() => plan.commit(true), /已停止/);
  assert.equal(read().keep, 123);
});

for (const replace of [false, true])
  it("第二项回改第一项时不再写入第三项，清空模式 " + replace, async (t) => {
    const { read, prepare } = await fixture();
    gm.GM_setValue("third", "initial");
    t.after(() => gm.GM_deleteValue("third"));
    const plan = prepare({ [key]: { flag: false }, [rules]: [], third: "incoming" });
    const id = gm.GM_addValueChangeListener(rules, () => gm.simulateRemoteChange(key, { flag: true }));
    t.after(() => gm.GM_removeValueChangeListener(id));
    assert.throws(() => plan.commit(replace), /已停止/);
    assert.equal(read().third, "initial");
  });

function pausePanelWrites(t) {
  const previous = Object.getOwnPropertyDescriptor(navigator, "locks");
  const gate = Promise.withResolvers();
  const queue = [];
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request(name, options, run) {
        queue.push([name, options.ifAvailable]);
        return gate.promise.then(() => run({}));
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(navigator, "locks", previous);
    else delete navigator.locks;
  });
  return { queue, release: gate.resolve };
}

it("面板等待配置导入，保留无关字段，连续输入只提交最新值，快捷键逐次切换", async (t) => {
  const { read, prepare } = await fixture();
  const { SCRIPT_NAME } = await runtime.load("@components/env.base");
  const { queue, release } = pausePanelWrites(t);
  const writes = [
    panel.setValue("field", 1),
    panel.setValue("field", 2),
    panel.toggleValue("flag"),
    panel.toggleValue("flag"),
  ];
  assert.deepEqual(read(), initial);
  assert.deepEqual(queue, Array(4).fill([`userscript:${SCRIPT_NAME}:config-import`, false]));
  assert.ok(prepare({ [key]: { untouched: 43, flag: false } }).commit(false));
  const changes = [];
  const id = gm.GM_addValueChangeListener(key, (_, old, value) => changes.push([value.field, value.flag]));
  t.after(() => gm.GM_removeValueChangeListener(id));
  release();
  assert.deepEqual(await Promise.all(writes), [false, true, true, true]);
  assert.deepEqual(changes, [
    [2, false],
    [2, true],
    [2, false],
  ]);
  assert.deepEqual(read()[key], { flag: false, untouched: 43, field: 2 });
});

it("导入先改目标时，排队的删除和控件旧值不能覆盖，保存回调只在写后执行", async (t) => {
  const { read, prepare } = await fixture();
  const { default: Qmsg } = await import("qmsg");
  const warning = t.mock.method(Qmsg, "warning", () => {});
  const { PanelComponents, UISwitch } = await runtime.load("@components/setting/panel-components");
  const { PROPS_STORAGE_API } = await runtime.load("@components/setting/panel-config");
  const { release } = pausePanelWrites(t);
  const saved = t.mock.fn();
  const control = UISwitch("flag", "flag", true);
  const store = control.props[PROPS_STORAGE_API];
  const edit = PanelComponents.save(store, "untouched", 99, saved);
  const deletion = panel.deleteValue("flag");
  assert.equal(saved.mock.callCount(), 0);
  assert.ok(prepare({ [key]: { flag: false, untouched: 44 } }).commit(false));
  release();
  assert.equal(await deletion, false);
  await edit;
  assert.equal(saved.mock.callCount(), 0);
  assert.equal(warning.mock.callCount(), 2);
  assert.deepEqual(read()[key], { flag: false, untouched: 44 });
  await PanelComponents.save(store, "untouched", 45, () => assert.equal(panel.getValue("untouched"), 45));
  assert.equal(read()[key].untouched, 45);
  assert.ok(await panel.deleteValue("flag"));
  assert.deepEqual(read()[key], { untouched: 45 });
});

it("实际倍速快捷键等待期间连续触发两次，按锁内最新设置开启再关闭", async (t) => {
  const { DouYinVideoPlayerShortCut } = await runtime.load("/src/main/video/player/DouYinVideoPlayerShortCut.ts");
  const { default: Qmsg } = await import("qmsg");
  const success = t.mock.method(Qmsg, "success", () => {});
  const info = t.mock.method(Qmsg, "info", () => {});
  const { release } = pausePanelWrites(t);
  const run = DouYinVideoPlayerShortCut.shorCutMapOption()["dy-video-shortcut-playbackRate"].callback;
  gm.GM_setValue(key, { "dy-video-playbackrate": false });
  const work = [run(), run()];
  gm.simulateRemoteChange(key, { "dy-video-playbackrate": false, "dy-video-playbackrate-select-value": 2 });
  release();
  await Promise.all(work);
  assert.equal(success.mock.callCount(), 1);
  assert.equal(info.mock.callCount(), 1);
  assert.equal(gm.GM_getValue(key)["dy-video-playbackrate"], false);
});

it("快捷键初始化、清空、删除按键复核导入结果，取消待录入不会写回", async (t) => {
  const { ShortCut } = await runtime.load("@components/utils/ShortCut");
  const { DOMUtils } = await runtime.load("@components/env.base");
  const shortcutKey = "test-shortcuts";
  const cut = new ShortCut(shortcutKey);
  const binding = (key, name = key) => ({ key, value: { keyName: name, keyValue: name, ohterCodeList: [] } });
  gm.GM_setValue(shortcutKey, [binding("a"), binding("b")]);
  t.after(() => gm.GM_deleteValue(shortcutKey));
  let keyup;
  t.mock.method(DOMUtils, "onKeyboard", (_, event, fn) => {
    keyup = fn;
    return { off() {} };
  });
  const { queue, release } = pausePanelWrites(t);
  const changes = [cut.emptyOption("a"), cut.deleteOption("b"), cut.initConfig("c", binding("c").value)];
  const session = cut.enterShortcutKeys("d");
  const work = keyup("d", "d", []);
  cut.cancelEnterShortcutKeys();
  const latest = [binding("a", "new"), binding("b"), binding("c", "new"), binding("other")];
  gm.simulateRemoteChange(shortcutKey, latest);
  assert.equal(queue.length, 4);
  release();
  assert.deepEqual(await Promise.all(changes), [false, true, false]);
  await work;
  assert.ok((await session).canceled);
  assert.deepEqual(cut.getLocalAllOptions(), [latest[0], latest[2], latest[3]]);
  assert.equal(await cut.emptyOption("a"), true);
  assert.equal(cut.getOption("a").value, null);
  const recording = cut.enterShortcutKeys("d");
  await keyup("d", "d", []);
  assert.ok((await recording).status);
  assert.deepEqual(cut.getOption("d"), binding("d"));
});

it("直播过滤文本等待期间被导入替换时拒绝旧输入，运行中同步新规则并在释放后停止", async (t) => {
  const { DouYinLiveMessageFilter: filter } = await runtime.load("/src/main/live/DouYinLiveMessageFilter.ts");
  gm.GM_setValue(filter.key, "old");
  const stop = filter.init();
  t.after(() => {
    stop();
    gm.GM_deleteValue(filter.key);
  });
  const { queue, release } = pausePanelWrites(t);
  const work = filter.set("draft", "old");
  gm.simulateRemoteChange(filter.key, "new");
  assert.equal(queue.length, 1);
  release();
  assert.equal(await work, false);
  assert.equal(filter.get(), "new");
  assert.equal(filter.$data.rule[0].source, "new");
  assert.ok(await filter.set("next", "new"));
  assert.equal(filter.$data.rule[0].source, "next");
  stop();
  gm.simulateRemoteChange(filter.key, "after");
  assert.equal(filter.$data.rule[0].source, "next");
});
