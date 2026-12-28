import assert from "node:assert/strict";
import { createViteTestRuntime } from "./testRuntime.mjs";
import { setImmediate } from "node:timers/promises";
const runtime = await createViteTestRuntime();
await runtime.silenceLogs();
const { FilterRuleEngine } = await runtime.load("/src/main/video/filter/FilterRuleEngine.ts");
const { AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
const { registerNetworkAwemeConsumer } = await runtime.load("/src/main/video/filter/DouYinVideoFilterNetwork.ts");
const retained = async (refs) => {
  for (let i = 0; i < 6; i++) {
    await setImmediate();
    globalThis.gc();
  }
  return refs.map((x) => x.filter((r) => r.deref()).length);
};
const refs = [[], [], [], []],
  held = [],
  real = globalThis.setTimeout;
globalThis.setTimeout = function (cb, ms, ...args) {
  if (ms === 61000) {
    held.push(() => cb(...args));
    return 42;
  }
  return real(cb, ms, ...args);
};
// Base 使用静态引擎，另建短寿命引擎才能检测迟到回调是否强持有执行者。
async function runStandalone(mode) {
  const engine = new FilterRuleEngine(undefined, undefined, {
    customFunctionTimeoutMs: { network: mode === "timeout" ? 15 : 500 },
    disableBrowserWorker: true,
  });
  const input = { aweme_id: "direct", desc: "test" };
  const refs = [[new WeakRef(engine)], [new WeakRef(input)]];
  const controller = new AbortController();
  const rule = {
    uuid: "direct" + mode,
    name: "direct",
    enable: true,
    data: {
      scope: ["all"],
      isFunctionHandler: true,
      ruleName: "desc",
      ruleValue: "return new Promise(resolve=>setTimeout(()=>resolve(!data.signal.aborted),61000));",
      remarks: "",
    },
  };
  const pending = engine.checkAwemeInfoIsFilter([rule], input, "network", false, "xhr-tab", undefined, {
    signal: controller.signal,
    deadlineMs: mode === "budget" ? performance.now() + 50 : undefined,
    budget: { expired: false },
  });
  await setImmediate();
  if (mode === "abort") controller.abort();
  await pending;
  return refs;
}

async function run(mode) {
  const store = new AwemeStore(),
    filterBase = new DouYinVideoFilterBase();
  refs[3].push(new WeakRef(filterBase));
  const get = store.getRuleInput.bind(store);
  store.getRuleInput = (item, ...args) => {
    refs[0].push(new WeakRef(item));
    return get(item, ...args);
  };
  const rule = {
    uuid: "demo" + mode,
    enable: true,
    name: "test",
    data: {
      scope: ["all"],
      isFunctionHandler: true,
      ruleName: "desc",
      ruleValue:
        mode === "fast"
          ? "return true;"
          : "return new Promise(resolve=>setTimeout(()=>resolve(!data.signal.aborted),61000));",
      remarks: "",
    },
  };
  const state = {
    filterBase,
    getCompiledPlan: () => filterBase.compileRulePlan([rule]),
    onlyShowFilteredVideo: { value: false },
  };
  let hook;
  const remove = registerNetworkAwemeConsumer("filter", {
    filterState: state,
    awemeStore: store,
    ajaxHooker: {
      hook(fn) {
        hook = fn;
        return {
          remove() {
            hook = null;
          },
        };
      },
    },
  });
  refs[2].push(new WeakRef(store));
  const tasks = [];
  for (let i = 0; i < 8; i++) {
    const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/" };
    hook(req);
    const r = {
      responseText: JSON.stringify({ aweme_list: [{ aweme_id: "X" + i, desc: "apple", video: { width: 720 } }] }),
    };
    refs[1].push(new WeakRef(r));
    tasks.push(req.response(r));
  }
  await setImmediate();
  if (mode === "abort") remove();
  await Promise.all(tasks);
  remove();
  if (store.pending.size) throw Error("pending");
}
try {
  for (const mode of ["abort", "timeout", "budget"]) {
    const pending = await runStandalone(mode);
    assert.equal(held.length, 1);
    assert.deepEqual(await retained(pending), [0, 0], mode);
    held.splice(0).forEach((cb) => cb());
  }
  const samples = {};
  for (const m of ["fast", "abort", "budget"]) {
    refs.forEach((s) => (s.length = 0));
    await run(m);
    assert.equal(held.length, m === "fast" ? 0 : 8);
    samples[m] = await retained(refs);
    held.splice(0).forEach((cb) => cb());
    assert.deepEqual(await retained(refs), [0, 0, 0, 0]);
  }
  assert.deepEqual(samples, { fast: [0, 0, 0, 0], abort: [0, 0, 0, 0], budget: [0, 0, 0, 0] });
} finally {
  globalThis.setTimeout = real;
  await runtime.close();
}
