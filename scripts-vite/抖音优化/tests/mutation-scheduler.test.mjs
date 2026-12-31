import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals } from "./helpers/testRuntime.mjs";

ensureBrowserGlobals();

let runtime;
let DouYinMutationScheduler;
let DouYinPerformance;

const createdObservers = [];

class CapturingMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.disconnected = false;
    this.observed = null;
    createdObservers.push(this);
  }
  observe(target, config) {
    this.observed = { target, config };
  }
  disconnect() {
    this.disconnected = true;
  }
  takeRecords() {
    return [];
  }
  emit(records) {
    if (!this.disconnected) {
      this.callback(records, this);
    }
  }
}

class FakeElement extends globalThis.Element {
  constructor(classes = [], onMatch = null) {
    super();
    this.tagName = "DIV";
    this.nodeName = "DIV";
    this.classes = new Set(classes);
    this.isConnected = true;
    this.parentElement = null;
    this.children = [];
    this.onMatch = onMatch;
  }
  matches(selector) {
    this.onMatch?.(selector);
    const trimmed = selector.trim();
    if (trimmed.startsWith(".")) {
      return this.classes.has(trimmed.slice(1));
    }
    return false;
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    for (const child of this.children) {
      if (child.matches(selector)) out.push(child);
      out.push(...child.querySelectorAll(selector));
    }
    return out;
  }
  contains(node) {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
}

const waitMacro = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
  runtime = await createViteTestRuntime();
  globalThis.MutationObserver = CapturingMutationObserver;
  await runtime.silenceLogs();
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ DouYinPerformance } = await runtime.load("/src/performance/DouYinPerformance.ts"));
});

after(async () => {
  DouYinPerformance?.disable();
  await runtime?.close();
});

describe("DouYinMutationScheduler gate caching, shared chunks, fairness, and overflow", () => {
  it("probes each unique selector only once across tasks and shares cached record arrays", async (t) => {
    DouYinPerformance.reset();
    DouYinPerformance.enable("trace");
    const target = new FakeElement(["root"]);
    const probeCounts = new Map();
    const recordMatch = (selector) => {
      probeCounts.set(selector, (probeCounts.get(selector) ?? 0) + 1);
    };

    const batchesA = [];
    const batchesB = [];
    const batchesC = [];

    const stopA = DouYinMutationScheduler.register({
      id: "test.cache.a",
      scope: "player",
      target,
      config: { subtree: true, childList: true },
      wakeSelectors: [".shared-sel"],
      minIntervalMs: 0,
      run: (batch) => {
        batchesA.push(batch);
      },
    });
    const stopB = DouYinMutationScheduler.register({
      id: "test.cache.b",
      scope: "player",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".shared-sel"],
      minIntervalMs: 0,
      run: (batch) => {
        batchesB.push(batch);
      },
    });
    const stopC = DouYinMutationScheduler.register({
      id: "test.cache.c",
      scope: "player",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".other-sel"],
      minIntervalMs: 0,
      run: (batch) => {
        batchesC.push(batch);
      },
    });

    try {
      const observer = createdObservers[createdObservers.length - 1];
      const matchedTarget = new FakeElement(["shared-sel"], recordMatch);
      const otherTarget = new FakeElement(["other-sel"], recordMatch);
      const rec1 = { type: "childList", target: matchedTarget, addedNodes: [] };
      const rec2 = { type: "childList", target: otherTarget, addedNodes: [] };

      // 只测预算内的缓存共享，避免并行测试的抢占触发下方单独覆盖的超时旁路。
      const clock = t.mock.method(performance, "now", () => 1000);
      observer.emit([rec1, rec2]);
      clock.mock.restore();
      await waitMacro(40);

      assert.equal(batchesA.length, 1);
      assert.equal(batchesB.length, 1);
      assert.equal(batchesC.length, 1);
      // Task A and Task B share the exact cached records array reference.
      assert.equal(batchesA[0].records.length, 1);
      assert.equal(batchesA[0].records[0], rec1);
      assert.equal(batchesB[0].records, batchesA[0].records);
      assert.equal(batchesC[0].records.length, 1);
      assert.equal(batchesC[0].records[0], rec2);

      // Performance snapshot records cache hit + separate selectorProbe/enqueue metrics.
      const snap = DouYinPerformance.snapshot();
      const cbEntry = snap.durations.find((d) => d.key === "observer.scheduler.player.callback");
      assert.ok(cbEntry);
      assert.equal(cbEntry.lastMeta.uniqueSelectorProbeCount, 2);
      assert.equal(cbEntry.lastMeta.selectorCacheHitCount, 1);
      assert.ok(snap.durations.some((d) => d.key === "observer.scheduler.player.selectorProbe"));
      assert.ok(snap.durations.some((d) => d.key === "observer.scheduler.player.enqueue"));
    } finally {
      stopA();
      stopB();
      stopC();
      DouYinPerformance.disable();
    }
  });

  it("rotates gate start cursor fairly when the 2ms selector gate budget is exceeded", async () => {
    const target = new FakeElement(["root-fair"]);
    const originalNow = performance.now.bind(performance);
    let fakeNow = 1000;
    const probedOrder = [];

    performance.now = () => fakeNow;
    const stop1 = DouYinMutationScheduler.register({
      id: "test.fair.1",
      scope: "search",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".sel-1"],
      minIntervalMs: 0,
      run: () => {},
    });
    const stop2 = DouYinMutationScheduler.register({
      id: "test.fair.2",
      scope: "search",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".sel-2"],
      minIntervalMs: 0,
      run: () => {},
    });
    const stop3 = DouYinMutationScheduler.register({
      id: "test.fair.3",
      scope: "search",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".sel-3"],
      minIntervalMs: 0,
      run: () => {},
    });

    try {
      const observer = createdObservers[createdObservers.length - 1];
      const node = new FakeElement(["none"], (selector) => {
        probedOrder.push(selector);
        // Simulate each selector probe taking 3ms (exceeds 2ms budget after first task).
        fakeNow += 3;
      });
      const rec = { type: "childList", target: node, addedNodes: [] };

      // Burst 1: starts at index 0 (.sel-1), exceeds 2ms -> bypasses task 2 & 3 -> cursor moves to index 1.
      observer.emit([rec]);
      // Burst 2: must start at index 1 (.sel-2), not index 0!
      observer.emit([rec]);
      // Burst 3: must start at index 2 (.sel-3)!
      observer.emit([rec]);

      // Each probe calls matches + closest (2 calls for non-matching node), check first distinct selector per burst.
      const uniqueBursts = probedOrder.filter((sel, idx) => idx === 0 || probedOrder[idx - 1] !== sel);
      assert.deepEqual(uniqueBursts, [".sel-1", ".sel-2", ".sel-3"]);
    } finally {
      performance.now = originalNow;
      stop1();
      stop2();
      stop3();
    }
  });

  it("advances gateCursor past a heavy multi-selector task that exhausts 2ms budget on its own", () => {
    const target = new FakeElement(["root-heavy-start"]);
    const originalNow = performance.now.bind(performance);
    let fakeNow = 5000;
    const probedOrder = [];

    performance.now = () => fakeNow;
    const stopHeavy = DouYinMutationScheduler.register({
      id: "test.heavy.1",
      scope: "search",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".heavy-a", ".heavy-b"],
      minIntervalMs: 0,
      run: () => {},
    });
    const stopLight = DouYinMutationScheduler.register({
      id: "test.light.2",
      scope: "search",
      target,
      config: { subtree: true, childList: true },
      mutationSelectors: [".light-c"],
      minIntervalMs: 0,
      run: () => {},
    });

    try {
      const observer = createdObservers[createdObservers.length - 1];
      const node = new FakeElement(["none"], (selector) => {
        probedOrder.push(selector);
        // .heavy-a alone burns 3ms so task 0 itself hits budget before .heavy-b!
        if (selector === ".heavy-a") {
          fakeNow += 3;
        }
      });
      const rec = { type: "childList", target: node, addedNodes: [] };

      // Burst 1: task 0 starts at .heavy-a and exceeds budget -> cursor MUST advance to task 1!
      observer.emit([rec]);
      // Burst 2: task 1 (.light-c) must get exact gating first rather than being starved by task 0.
      observer.emit([rec]);

      const firstSelectorPerBurst = probedOrder.filter((sel, idx) => idx === 0 || probedOrder[idx - 1] !== sel);
      assert.equal(firstSelectorPerBurst[0], ".heavy-a");
      assert.equal(firstSelectorPerBurst[1], ".light-c");
    } finally {
      performance.now = originalNow;
      stopHeavy();
      stopLight();
    }
  });

  it("downgrades to overflow full scan when pending records exceed 300", async () => {
    const target = new FakeElement(["root-overflow"]);
    const batches = [];
    const stop = DouYinMutationScheduler.register({
      id: "test.overflow",
      scope: "common",
      target,
      config: { subtree: true, childList: true },
      minIntervalMs: 0,
      run: (batch) => {
        batches.push(batch);
      },
    });

    try {
      const observer = createdObservers[createdObservers.length - 1];
      const recTarget = new FakeElement(["item"]);
      const batch1 = Array.from({ length: 160 }, () => ({ type: "childList", target: recTarget, addedNodes: [] }));
      const batch2 = Array.from({ length: 160 }, () => ({ type: "childList", target: recTarget, addedNodes: [] }));

      observer.emit(batch1);
      observer.emit(batch2);
      await waitMacro(40);

      assert.equal(batches.length, 1);
      assert.equal(batches[0].isFullScan, true);
      assert.equal(batches[0].reason, "overflow");
      assert.equal(batches[0].recordCount, 320);
      assert.equal(batches[0].records.length, 0);
    } finally {
      stop();
    }
  });

  it("rotates execution queue frameCursor so a continuously dirty first task cannot starve later tasks", async () => {
    const target = new FakeElement(["root-queue-fair"]);
    const originalNow = performance.now.bind(performance);
    let fakeNow = 10000;
    performance.now = () => fakeNow;

    const runOrder = [];
    let observer;
    const stopFirst = DouYinMutationScheduler.register({
      id: "test.exec.fair.1",
      scope: "common",
      target,
      config: { subtree: true, childList: true },
      minIntervalMs: 0,
      priority: "frame",
      run: () => {
        runOrder.push("first");
        // Simulate first task burning the entire 8ms frame slice budget and re-dirtying immediately.
        fakeNow += 10;
        if (runOrder.filter((id) => id === "first").length < 2) {
          observer.emit([{ type: "childList", target, addedNodes: [] }]);
        }
      },
    });
    const stopSecond = DouYinMutationScheduler.register({
      id: "test.exec.fair.2",
      scope: "common",
      target,
      config: { subtree: true, childList: true },
      minIntervalMs: 0,
      priority: "frame",
      run: () => {
        runOrder.push("second");
        fakeNow += 1;
      },
    });

    try {
      observer = createdObservers[createdObservers.length - 1];
      observer.emit([{ type: "childList", target, addedNodes: [] }]);
      await waitMacro(90);

      // Slice 1 runs "first" and yields before "second"; Slice 2 starts at frameCursor=1 and runs "second" immediately!
      assert.equal(runOrder[0], "first");
      assert.equal(runOrder[1], "second");
    } finally {
      performance.now = originalNow;
      stopFirst();
      stopSecond();
    }
  });

  it("matches observer root consistently across full scan and incremental scan according to includeRoot", () => {
    const root = new FakeElement(["target-item"]);
    const child = new FakeElement(["target-item"]);
    child.parentElement = root;
    root.children.push(child);

    const fullBatch = {
      isFullScan: true,
      reason: "immediate",
      recordCount: 0,
      records: [],
      addedElements: [],
      mutationTargets: [],
      attributeTargets: [],
    };
    const incrementalBatch = {
      isFullScan: false,
      reason: "mutation",
      recordCount: 1,
      records: [],
      addedElements: [child],
      mutationTargets: [root],
      attributeTargets: [],
    };

    // Default includeRoot=true: both full scan and incremental scan include root + child.
    const fullIncluded = DouYinMutationScheduler.collectElements(fullBatch, ".target-item", { root });
    const incIncluded = DouYinMutationScheduler.collectElements(incrementalBatch, ".target-item", { root });
    assert.deepEqual(new Set(fullIncluded), new Set([root, child]));
    assert.deepEqual(new Set(incIncluded), new Set([root, child]));

    // Explicit includeRoot=false: both full scan and incremental scan exclude root and return only child,
    // even when `root` itself is the top-level node in `batch.addedElements`.
    const rootAddedBatch = {
      isFullScan: false,
      reason: "mutation",
      recordCount: 1,
      records: [],
      addedElements: [root],
      mutationTargets: [],
      attributeTargets: [],
    };
    const fullExcluded = DouYinMutationScheduler.collectElements(fullBatch, ".target-item", {
      root,
      includeRoot: false,
    });
    const incExcluded = DouYinMutationScheduler.collectElements(incrementalBatch, ".target-item", {
      root,
      includeRoot: false,
    });
    const rootAddedExcluded = DouYinMutationScheduler.collectElements(rootAddedBatch, ".target-item", {
      root,
      includeRoot: false,
    });
    assert.deepEqual(fullExcluded, [child]);
    assert.deepEqual(incExcluded, [child]);
    assert.deepEqual(rootAddedExcluded, [child]);
  });
});

it("同名替换后忽略旧异步失败，在途变更只给当前实例补跑一次", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const old = Promise.withResolvers();
  const current = Promise.withResolvers();
  const batches = [];
  const errors = [];
  const options = {
    id: "replaced",
    target: new FakeElement(),
    scope: "common",
    config: { childList: true },
    minIntervalMs: 0,
    immediate: true,
    onError: (error) => errors.push(error),
  };
  const stopOld = DouYinMutationScheduler.register({ ...options, run: () => old.promise });
  t.mock.timers.tick(16);
  const stop = DouYinMutationScheduler.register({
    ...options,
    run: (batch) => {
      batches.push([batch.reason, batch.recordCount]);
      if (batches.length === 1) return current.promise;
    },
  });
  try {
    stopOld();
    t.mock.timers.tick(16);
    const observer = createdObservers.at(-1);
    const record = { type: "childList", target: options.target, addedNodes: [] };
    observer.emit([record]);
    observer.emit([record]);
    old.reject(new Error("stale"));
    await Promise.resolve();
    t.mock.timers.tick(16);
    assert.deepEqual(batches, [["immediate", 0]]);
    current.resolve();
    await Promise.resolve();
    t.mock.timers.tick(16);
    assert.deepEqual(batches, [
      ["immediate", 0],
      ["dirty", 2],
    ]);
    assert.deepEqual(errors, []);
  } finally {
    stop();
  }
});

it("缺少原生帧与空闲回调时，持续变更不能推迟已排队的首次扫描", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = new FakeElement();
  const runs = [];
  const stops = ["frame", "idle"].map((priority) =>
    DouYinMutationScheduler.register({
      id: "fallback-" + priority,
      scope: "common",
      target,
      priority,
      immediate: true,
      config: { childList: true },
      run: () => {
        runs.push(priority);
      },
    })
  );
  try {
    for (let i = 0; i < 4; i++) {
      createdObservers.at(-1).emit([{ type: "childList", target, addedNodes: [] }]);
      t.mock.timers.tick(8);
    }
    assert.deepEqual(runs, ["frame", "idle"]);
  } finally {
    stops.forEach((stop) => stop());
  }
});
