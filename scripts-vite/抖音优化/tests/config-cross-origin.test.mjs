import assert from "node:assert/strict";
import { after, before, beforeEach, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

// 两个 Vite 实例没有共同的 Web Lock。只通过油猴标签快照和 GM 存储通信。
let www, live, tabs, intercept, failRelease;
async function openTab(id) {
  const runtime = await createViteTestRuntime();
  globalThis.__TEST_GM_TABS__ = {
    GM_getTab: (cb) => cb(structuredClone(tabs[id])),
    GM_saveTab: (value) => {
      if (failRelease && !value.configWriter) throw new Error("release");
      tabs[id] = structuredClone(value);
    },
    GM_getTabs: (cb) => {
      const snapshot = structuredClone(tabs);
      if (intercept) intercept(id, snapshot, cb);
      else cb(snapshot);
    },
  };
  try {
    const gm = await runtime.load("ViteGM");
    await runtime.silenceLogs();
    const { withConfigWriteLock: write } = await runtime.load("@components/setting/config-write-lock");
    const { Panel } = await runtime.load("@components/setting/panel");
    const { DouYinLiveMessageFilter: filter } = await runtime.load("/src/main/live/DouYinLiveMessageFilter.ts");
    const { ShortCut } = await runtime.load("@components/utils/ShortCut");
    const { prepareConfigImport, readScriptConfig: read } = await runtime.load(
      "@components/setting/panel-config-import"
    );
    return {
      runtime,
      gm,
      write,
      Panel,
      filter,
      cut: new ShortCut("live-short-cut"),
      read,
      prepare: (data) => prepareConfigImport(JSON.stringify(data), read()),
    };
  } finally {
    delete globalThis.__TEST_GM_TABS__;
  }
}
const localLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
before(async () => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  www = await openTab(1);
  live = await openTab(2);
});
after(async () => {
  if (localLocks) Object.defineProperty(navigator, "locks", localLocks);
  else delete navigator.locks;
  await www?.runtime.close();
  await live?.runtime.close();
});
beforeEach(() => {
  failRelease = false;
  tabs = { 1: { keep: "one" }, 2: { keep: "two" } };
  intercept = undefined;
  for (const key of www.gm.GM_listValues()) www.gm.GM_deleteValue(key);
  www.gm.GM_setValue("GM_Panel", { a: 0, b: 0 });
});
const clean = () => assert.deepEqual(tabs, { 1: { keep: "one" }, 2: { keep: "two" } });
function pauseFirst() {
  const pending = Promise.withResolvers();
  intercept = (id, snapshot, receive) => {
    intercept = undefined;
    pending.resolve(() => receive(snapshot));
  };
  return pending.promise;
}

it("主站持有唯一申请时直播写入被拒绝，普通修改稍后合并，不向配置写入锁记录", async () => {
  const paused = pauseFirst();
  const plan = www.prepare({ GM_Panel: { a: 1 } });
  const saved = www.write(() => plan.commit(false));
  const resume = await paused;
  assert.ok(tabs[1].configWriter);
  assert.equal(await live.filter.set("old", ""), false);
  const pending = live.Panel.setValue("b", 2);
  resume();
  assert.ok(await saved);
  assert.ok(await pending);
  assert.deepEqual(www.read(), { GM_Panel: { a: 1, b: 2 } });
  clean();
});

it("两页同时公布意向不能同时提交，锁忙的确认不会延后重放", async () => {
  const invoked = [];
  const submit = (u, id) =>
    u.write(() => {
      invoked.push(id);
      return true;
    });
  // 先让第一份快照看见唯一申请，第二页不得同时提交。
  assert.deepEqual(await Promise.all([submit(www, 1), submit(live, 2)]), [true, null]);
  assert.deepEqual(invoked, [1]);
  clean();
  invoked.length = 0;
  // 两边均已发布后再取快照，双方均不能提交。
  intercept = (_, __, cb) => queueMicrotask(() => cb(structuredClone(tabs)));
  const results = await Promise.all([submit(www, 1), submit(live, 2)]);
  assert.deepEqual(results, [null, null]);
  assert.deepEqual(invoked, []);
  clean();
  assert.ok(await submit(live, 2));
  assert.deepEqual(invoked, [2]);
  clean();
});

it("直播先保存弹幕和快捷键，主站旧的清空确认失效，合并保留新增键", async () => {
  const plan = www.prepare({ GM_Panel: { a: 1 } });
  assert.ok(await live.filter.set("next", ""));
  assert.ok(await live.cut.initConfig("switch", { keyName: "F8", keyValue: 119, ohterCodeList: [] }));
  const changed = www.read();
  assert.equal(await www.write(() => plan.commit(true)), false);
  assert.deepEqual(www.read(), changed);
  assert.ok(await www.write(() => plan.commit(false)));
  assert.deepEqual(live.read(), { ...changed, GM_Panel: { a: 1, b: 0 } });
  clean();
});

it("迟到快照和未回显的申请不能写入或移除新所有者，过期占用可恢复", async (t) => {
  const now = Date.now();
  const run = t.mock.fn(() => true);
  const paused = pauseFirst();
  const pending = www.write(run);
  const resume = await paused;
  const latest = { id: "new", expires: now + 40000 };
  tabs[1].configWriter = latest;
  const clock = t.mock.method(Date, "now", () => now + 15000);
  resume();
  assert.equal(await pending, null);
  assert.deepEqual(tabs[1].configWriter, latest);
  clock.mock.mockImplementation(() => now + 45000);
  intercept = (_, snapshot, cb) => cb({});
  assert.equal(await live.write(run), null);
  assert.equal(run.mock.callCount(), 0);
  intercept = undefined;
  assert.ok(await www.write(run));
  clean();
});

it("提交异常、快照读取失败和迟到回调均释放申请，下一页能写入", async (t) => {
  await assert.rejects(
    www.write(() => {
      throw new Error("write");
    }),
    /write/
  );
  clean();
  intercept = () => {
    throw new Error("snapshot");
  };
  await assert.rejects(
    live.write(() => true),
    /snapshot/
  );
  clean();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const paused = pauseFirst(),
    write = t.mock.fn(() => true);
  const work = live.write(write);
  const resume = await paused;
  t.mock.timers.tick(3100);
  await assert.rejects(work, /超时/);
  resume();
  assert.equal(write.mock.callCount(), 0);
  clean();
  assert.ok(await www.write(write));
  clean();
});

for (const partial of [false, true])
  it("清理标签失败保留实际提交结果，部分写入 " + partial, async () => {
    const plan = www.prepare({ GM_Panel: { a: 1 }, "live-short-cut": [] });
    failRelease = true;
    const id = www.gm.GM_addValueChangeListener("GM_Panel", () => {
      if (partial) www.gm.GM_setValue("live-short-cut", [{ key: "remote" }]);
    });
    try {
      const result = www.write((check) => plan.commit(false, undefined, check));
      if (partial) await assert.rejects(result, (error) => error.verified === 1 && error.total === 2);
      else assert.ok(await result);
      assert.ok(tabs[1].configWriter);
      assert.equal(www.read().GM_Panel.a, 1);
      assert.deepEqual(www.read()["live-short-cut"], partial ? [{ key: "remote" }] : []);
    } finally {
      www.gm.GM_removeValueChangeListener(id);
    }
  });

it("直播读取目标后租期耗尽，不能把旧值写回", async (t) => {
  const now = Date.now();
  let time = now;
  t.mock.method(Date, "now", () => time);
  t.mock.method(live.filter, "get", () => {
    time += 15000;
    live.gm.GM_setValue(live.filter.key, "external");
    return "old";
  });
  assert.equal(await live.filter.set("draft", "old"), false);
  assert.equal(live.read()[live.filter.key], "external");
  clean();
});

it("弹幕保存已在途，用户改回原文时保留最后一次编辑，导入只刷新未修改的控件", async (t) => {
  const { bindLiveRuleInput } = await live.runtime.load("/src/setting/view/live.ts");
  const { refreshConfigControls } = await live.runtime.load("@components/setting/panel-config");
  const { DOMUtils, utils } = await live.runtime.load("/src/env.ts");
  let input, save;
  t.mock.method(DOMUtils, "on", (_, __, cb) => {
    input = cb;
  });
  t.mock.method(utils, "debounce", (cb) => {
    save = cb;
    return () => {};
  });
  live.gm.GM_setValue(live.filter.key, "A");
  const textarea = { setAttribute() {} };
  const root = { querySelectorAll: () => [textarea] };
  bindLiveRuleInput(textarea);
  const id = live.gm.GM_addValueChangeListener(live.filter.key, () => refreshConfigControls(root, live.filter.key));
  t.after(() => live.gm.GM_removeValueChangeListener(id));
  const paused = pauseFirst();
  textarea.value = "B";
  input();
  const work = save();
  const resume = await paused;
  textarea.value = "A";
  input();
  resume();
  await work;
  assert.equal(textarea.value, "A");
  await save();
  assert.equal(live.filter.get(), "A");
  live.gm.simulateRemoteChange(live.filter.key, "remote");
  assert.equal(textarea.value, "remote");
});
