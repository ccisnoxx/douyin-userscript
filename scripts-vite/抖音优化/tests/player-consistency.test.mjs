import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";
let runtime, AwemeStore, DouYinPlayerRuntime;
before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ DouYinPlayerRuntime } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts"));
});
after(async () => runtime.close());
function slide(awemeId, index) {
  const root = {
    index,
    isConnected: true,
    parentElement: null,
    contains(n) {
      return this === n || this.video === n;
    },
    closest(q) {
      return q.includes("basePlayerContainer") ? this : null;
    },
    querySelector(q) {
      return q === "video" ? this.video : null;
    },
    querySelectorAll(q) {
      return q === "video" ? [this.video] : [];
    },
    compareDocumentPosition(other) {
      return this.index < other.index ? 4 : 2;
    },
    __reactFiber$test: { memoizedProps: { awemeInfo: { awemeId } } },
  };
  root.video = { isConnected: true, parentElement: root, closest: (q) => root.closest(q) };
  return root;
}

it("活动项先出现时固定后挂载的前后项，复用、淘汰和移除均立即更新", () => {
  const store = new AwemeStore();
  const p = new DouYinPlayerRuntime({ awemeStore: store });
  const a = slide("A", 0),
    b = slide("B", 1),
    c = slide("C", 2);
  const pins = () => Array.from(store.getPinnedIds()).sort();
  p.setActiveFromVideo(b.video);
  p.getOrCreateContext(a);
  p.getOrCreateContext(c);
  assert.deepEqual(pins(), ["A", "B", "C"]);
  c.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "D" } };
  assert.equal(p.getOrCreateContext(c).awemeId, "D");
  assert.deepEqual(pins(), ["A", "B", "D"]);
  for (const id of ["D", "C", "B", "A", ...Array.from({ length: 64 }, (_, i) => "Z" + i)])
    store.recordNetworkAweme({ aweme_id: id });
  store.trim();
  assert.ok(["A", "B", "D"].every((id) => store.hasHot(id)));
  assert.ok(!store.hasHot("C"));
  p.setActiveFromVideo(a.video);
  p.setActiveFromVideo(b.video);
  p.disposeContext(a);
  assert.deepEqual(pins(), ["B", "D"]);
  c.isConnected = false;
  assert.equal(p.pruneDisconnectedContexts(), 1);
  assert.deepEqual(pins(), ["B"]);
  p.disposeContext(b);
  assert.deepEqual(pins(), []);
  p.reset();
});
it("按 DOM 顺序选邻居和批量卸载不读布局，最后一个使用者释放时逐项通知并解除固定", (t) => {
  const store = new AwemeStore();
  const p = new DouYinPlayerRuntime({ awemeStore: store });
  const updates = t.mock.method(store, "setPinnedIds");
  const disposed = [];
  p.addEventListener("player:disposed", (e) => disposed.push(e.detail.context));
  for (const n of [8, 16, 32, 64]) {
    let reads = 0;
    const nodes = Array.from({ length: n }, (_, i) => slide("v" + i, i));
    const contexts = nodes.map((root) => {
      root.getBoundingClientRect = () => {
        reads++;
        return { left: 0, top: 10, width: 10, height: 10 };
      };
      return p.getOrCreateContext(root);
    });
    const end = p.acquire(),
      second = p.acquire();
    p.setActiveFromVideo(nodes.at(-1).video);
    assert.equal(reads, 0);
    second();
    assert.equal(p.getTrackedRootCount(), n);
    updates.mock.resetCalls();
    disposed.length = 0;
    end();
    assert.equal(reads, 0);
    assert.equal(updates.mock.callCount(), 1);
    assert.deepEqual(disposed, contexts);
    assert.ok(contexts.every((ctx) => ctx.abortController.signal.aborted));
    assert.equal(p.getTrackedRootCount(), 0);
    assert.equal(p.current, null);
    assert.deepEqual(Array.from(store.getPinnedIds()), []);
  }
});

it("固定倍速同时更新有、无控件的视频，复用与卸载不触碰直播", async (t) => {
  const { playbackrate } = await runtime.load("/src/main/video/player/DouYinVideoPlayerPlayback.ts");
  const { utils } = await runtime.load("/src/env.ts");
  const { DouYinMutationScheduler: scheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts");
  const { createFeatureRuntime, defineActionFeature } = await runtime.load("/src/runtime/FeatureRuntime.ts");
  const callbacks = {};
  let scan;
  const original = globalThis.HTMLVideoElement;
  globalThis.HTMLVideoElement = class {
    playbackRate = 1;
    closest() {
      return null;
    }
  };
  t.after(() => {
    globalThis.HTMLVideoElement = original;
  });
  t.mock.method(document, "addEventListener", (type, f) => (callbacks[type] = f));
  t.mock.method(document, "removeEventListener", (type, f) => {
    if (f === callbacks[type]) delete callbacks[type];
  });
  const a = new HTMLVideoElement(),
    b = new HTMLVideoElement(),
    preview = new HTMLVideoElement(),
    live = new HTMLVideoElement();
  preview.closest = (selector) => (selector.includes("xg-right-grid") ? {} : null);
  preview.playbackRate = 0.75;
  live.closest = () => ({});
  live.playbackRate = 1.5;
  const control = (video) => ({
    closest: (q) => (q.includes("feed-live") ? video.closest(q) : { querySelector: () => video }),
  });
  const ctl = control(a),
    liveCtl = control(live);
  t.mock.method(document, "querySelectorAll", (q) =>
    q === "video" ? [a, b, live, preview] : q === ".douyin-player-playback-setting" ? [ctl, liveCtl] : []
  );
  let updates = 0;
  t.mock.method(utils, "getReactInstance", (el) => {
    assert.equal(el, ctl);
    return {
      reactContainer: {
        memoizedState: {
          element: {
            props: {
              xgCase: {
                updatePlayBackRatio() {
                  updates++;
                },
              },
            },
          },
        },
      },
    };
  });
  t.mock.method(scheduler, "register", (task) => {
    scan = task.run;
    return () => {
      scan = undefined;
    };
  });
  const f = createFeatureRuntime();
  const cleanup = f.register(defineActionFeature({ id: "rate", mount: () => playbackrate("2") }));
  const rates = () => [a.playbackRate, b.playbackRate, live.playbackRate];
  try {
    scan({ isFullScan: true });
    assert.deepEqual(rates(), [2, 2, 1.5]);
    for (const name of ["play", "loadedmetadata"]) {
      b.playbackRate = 1;
      callbacks[name]({ target: b });
      callbacks[name]({ target: live });
      callbacks[name]({ target: preview });
      assert.equal(preview.playbackRate, 0.75);
      assert.deepEqual(rates(), [2, 2, 1.5]);
    }
    cleanup();
    assert.deepEqual(rates(), [1, 1, 1.5]);
    assert.equal(preview.playbackRate, 0.75);
    assert.equal(updates, 2);
    assert.deepEqual(Object.keys(callbacks), []);
    assert.equal(scan, undefined);
  } finally {
    f.dispose();
  }
});

it("搜索和用户搜索双向切换与直达样式相同，同类切换不重挂载，直播卸载", async (t) => {
  const { DouYinVideoBlock: block } = await runtime.load("/src/main/video/block/DouYinVideoBlock.ts");
  const { douYinFeatureRuntime: fr } = await runtime.load("/src/runtime/FeatureRuntime.ts");
  const { DouYinRouter: router } = await runtime.load("/src/router/DouYinRouter.ts");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { setTestLocation } = await import("./helpers/testRuntime.mjs");
  Panel.setValue("shieldCloseFullScreenButton", true);
  const search = "https://www.douyin.com/search/demo",
    user = "https://www.douyin.com/user/123/search/demo";
  const active = new Set();
  const original = block.blockCloseFullScreenButton.bind(block);
  t.mock.method(block, "blockCloseFullScreenButton", (route) =>
    original(route).map(() => {
      const style = new HTMLElement();
      style.remove = () => active.delete(style);
      active.add(style);
      return style;
    })
  );
  const check = (mounts, count) => {
    const d = fr.getDiagnostics().find((x) => x.id === "dy-video-block:shieldCloseFullScreenButton");
    assert.equal(d.lastError?.message, undefined);
    assert.equal(d.mountCount, mounts);
    assert.equal(active.size, count);
    assert.equal(d.active, count > 0);
    if (count) assert.equal(original().length, count);
  };
  const go = (to) => {
    const from = location.href;
    setTestLocation(to);
    fr.reconcileRoute(router.refreshSnapshot(), from);
  };
  try {
    setTestLocation(search);
    router.refreshSnapshot();
    block.init();
    check(1, 2);
    go(user);
    check(2, 3);
    go(user + "2");
    check(2, 3);
    go(search);
    check(3, 2);
    go("https://live.douyin.com/123");
    check(3, 0);
    go(user);
    check(4, 3);
  } finally {
    fr.dispose();
  }
  assert.equal(active.size, 0);
});
it("卸载和重新挂载后忽略前一观察器已排队的回调", (t) => {
  const original = globalThis.IntersectionObserver;
  const observers = [];
  globalThis.IntersectionObserver = class {
    constructor(cb) {
      this.notify = cb;
      observers.push(this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  t.after(() => {
    globalThis.IntersectionObserver = original;
  });
  const store = new AwemeStore();
  const p = new DouYinPlayerRuntime({ awemeStore: store });
  const root = slide("old", 0);
  const end = p.acquire();
  p.getOrCreateContext(root);
  const notify = (obs) => obs.notify([{ target: root, isIntersecting: true, intersectionRatio: 1 }], obs);
  end();
  notify(observers[0]);
  assert.equal(p.getTrackedRootCount(), 0);
  assert.deepEqual(store.getPinnedIds(), []);
  const stop = p.acquire();
  try {
    p.getOrCreateContext(root);
    notify(observers[0]);
    assert.equal(p.current, null);
    assert.deepEqual(store.getPinnedIds(), []);
    notify(observers[1]);
    assert.deepEqual(store.getPinnedIds(), ["old"]);
  } finally {
    stop();
  }
});

it("R-07 原节点重排后邻居随 DOM 顺序更新，淘汰保护新邻居", () => {
  const store = new AwemeStore();
  const p = new DouYinPlayerRuntime({ awemeStore: store });
  const [a, b, c, d] = ["A", "B", "C", "D"].map(slide);
  for (const root of [a, b, c, d]) p.getOrCreateContext(root);
  p.setActiveFromVideo(b.video);
  assert.deepEqual(store.getPinnedIds().sort(), ["A", "B", "C"]);
  c.index = 3;
  d.index = 2;
  for (const root of [a, b, d, c]) p.getOrCreateContext(root);
  p.setActiveFromVideo(b.video);
  for (const id of ["D", "C", "A", "B", ...Array.from({ length: 64 }, (_, i) => "extra" + i)])
    store.recordNetworkAweme({ aweme_id: id });
  store.trim();
  assert.ok(store.hasHot("D"));
  assert.ok(!store.hasHot("C"));
  assert.deepEqual(store.getPinnedIds().sort(), ["A", "B", "D"]);
  p.reset();
});

it("R-09 先激活后连续挂载按线性比较次数确定邻居", () => {
  for (const n of [8, 16, 32, 64]) {
    let comparisons = 0;
    const store = new AwemeStore(),
      p = new DouYinPlayerRuntime({ awemeStore: store });
    const nodes = Array.from({ length: n }, (_, i) => slide(String(i), i));
    for (const node of nodes) {
      const compare = node.compareDocumentPosition;
      node.compareDocumentPosition = function (other) {
        comparisons++;
        return compare.call(this, other);
      };
    }
    p.setActiveFromVideo(nodes[0].video);
    for (const node of nodes.slice(1)) p.getOrCreateContext(node);
    assert.deepEqual(store.getPinnedIds().sort(), ["0", "1"]);
    assert.ok(comparisons <= 2 * n, "每个有序节点只需与活动项及最近候选比较，实际 " + comparisons + " / " + n);
    p.reset();
  }
});

for (const check of ["LRU", "trace", "clear"])
  it("S P3-01 动态固定 " + check, async () => {
    const store = new AwemeStore(),
      p = new DouYinPlayerRuntime({ awemeStore: store });
    const nodes = Array.from({ length: 7 }, (_, i) => slide(String(i), i));
    for (const node of nodes) p.getOrCreateContext(node);
    for (let i = 0; i < 64; i++) store.recordNetworkAweme({ aweme_id: String(i) });
    p.setActiveFromVideo(nodes[0].video);
    p.setActiveFromVideo(nodes[5].video);
    store.recordNetworkAweme({ aweme_id: "64" });
    const { DouYinPerformance: perf } = await runtime.load("/src/performance/DouYinPerformance.ts");
    perf.enable("trace");
    try {
      store.trim();
      assert.deepEqual(store.getPinnedIds().sort(), ["4", "5", "6"]);
      if (check === "LRU") assert.ok(store.hasHot("0"));
      if (check === "trace")
        assert.equal(perf.snapshot().durations.find((e) => e.key === "aweme.store.trim").lastMeta.pinnedCount, 3);
      if (check === "clear") {
        store.clearAll();
        assert.deepEqual(store.getPinnedIds(), []);
      }
    } finally {
      perf.disable();
      p.reset();
    }
  });

function observedPlayer(t) {
  const original = globalThis.IntersectionObserver;
  const observers = [];
  globalThis.IntersectionObserver = class {
    constructor(cb) {
      this.notify = cb;
      observers.push(this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  t.after(() => {
    globalThis.IntersectionObserver = original;
  });
  const store = new AwemeStore();
  const p = new DouYinPlayerRuntime({ awemeStore: store });

  t.after(p.acquire());
  return { p, observer: observers[0] };
}
it("Z P2-06 移除最近播放项后，同一节点复用为暂停视频不得抢占活动项", (t) => {
  const { p, observer } = observedPlayer(t);
  const a = slide("A", 0),
    c = slide("C", 1);
  Object.assign(a.video, { src: "blob:fixture", paused: true });

  p.setActiveFromVideo(a.video);
  a.isConnected = a.video.isConnected = false;
  assert.equal(p.pruneDisconnectedContexts(), 1);
  p.getOrCreateContext(c);
  observer.notify([{ target: c, isIntersecting: true, intersectionRatio: 1 }]);
  assert.equal(p.current.awemeId, "C");
  a.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "B" } };
  a.isConnected = a.video.isConnected = true;
  p.getOrCreateContext(a);
  observer.notify([{ target: a, isIntersecting: true, intersectionRatio: 0.1 }]);
  assert.equal(p.resolveCurrent().awemeId, "C");
  assert.notEqual(p.recentPlayedVideo, a.video);
});

for (const replay of [false, true])
  it("Z P2-06 视频迁移后按所属代次清理最近播放 " + replay, (t) => {
    const { p, observer } = observedPlayer(t);
    const a = slide("A", 0),
      b = slide("B", 1),
      c = slide("C", 2);
    const video = a.video;
    Object.assign(video, { src: "blob:fixture", paused: false });
    p.setActiveFromVideo(video);
    a.video = undefined;
    b.video = video;
    video.closest = (q) => b.closest(q);
    video.parentElement = b;
    if (replay) p.setActiveFromVideo(video);
    else p.getOrCreateContext(a);
    a.isConnected = false;
    p.pruneDisconnectedContexts();
    p.getOrCreateContext(b);
    p.getOrCreateContext(c);
    observer.notify([
      { target: b, isIntersecting: true, intersectionRatio: 0.1 },
      { target: c, isIntersecting: true, intersectionRatio: 1 },
    ]);
    assert.equal(p.resolveCurrent().awemeId, replay ? "B" : "C");
  });

for (const refresh of [false, true])
  for (const paused of [false, true])
    it("Z P2-06 同根切换作品后连续解析按真实播放决定优先级 " + refresh + " " + paused, (t) => {
      const { p, observer } = observedPlayer(t);
      const a = slide("A", 0),
        c = slide("C", 1);
      Object.assign(a.video, { src: "blob:fixture", paused: false });
      p.setActiveFromVideo(a.video);
      p.getOrCreateContext(c);
      observer.notify([
        { target: a, isIntersecting: true, intersectionRatio: 0.1 },
        { target: c, isIntersecting: true, intersectionRatio: 1 },
      ]);
      a.video.paused = paused;
      a.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "B" } };
      if (refresh) p.getOrCreateContext(a);
      const expected = paused ? "C" : "B";
      assert.deepEqual([p.resolveCurrent()?.awemeId, p.resolveCurrent()?.awemeId], [expected, expected]);
    });

it("AH P3-02 无活动项后销毁原播放器也要释放派发引用", (t) => {
  const { p, observer } = observedPlayer(t);
  const a = slide("A", 0);
  Object.assign(a.video, { src: "blob:fixture", paused: true });
  p.setActiveFromVideo(a.video);
  observer.notify([{ target: a, isIntersecting: true, intersectionRatio: 1 }]);
  a.getBoundingClientRect = () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 });
  observer.notify([{ target: a, isIntersecting: false, intersectionRatio: 0 }]);
  assert.equal(p.current, null);
  a.isConnected = a.video.isConnected = false;
  assert.equal(p.pruneDisconnectedContexts(), 1);
  assert.equal(p.lastDispatch, null);
});
for (const mode of ["paused", "play", "marked", "alone"])
  it("AH ARCH-02 元数据与真实播放优先级 " + mode, (t) => {
    const listeners = new Map();
    t.mock.method(document, "addEventListener", (key, fn) => listeners.set(key, fn));
    const { p, observer } = observedPlayer(t);
    const a = slide("A", 0),
      c = slide("C", 1);
    Object.assign(a.video, { tagName: "VIDEO", src: "blob:fixture", paused: true });
    p.setActiveFromVideo(a.video);
    a.isConnected = a.video.isConnected = false;
    p.pruneDisconnectedContexts();
    if (mode !== "alone") {
      p.getOrCreateContext(c);
      observer.notify([{ target: c, isIntersecting: true, intersectionRatio: 1 }]);
    }
    a.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "B" } };
    a.isConnected = a.video.isConnected = true;
    p.getOrCreateContext(a);
    observer.notify([{ target: a, isIntersecting: true, intersectionRatio: 0.1 }]);
    if (mode === "marked") a.video.closest = (q) => (q.includes("feed-active-video") ? a : a.closest(q));
    a.video.paused = mode !== "play";
    listeners.get(mode === "play" ? "play" : "loadedmetadata")({ target: a.video });
    const expected = mode === "paused" ? "C" : "B";
    assert.equal(p.current.awemeId, expected);
    assert.equal(p.resolveCurrent().awemeId, expected);
    if (mode === "marked") {
      a.video.closest = (q) => a.closest(q);
      assert.equal(p.resolveCurrent().awemeId, "C");
    }
  });

for (const run of ["none", "metadata", "play", "pausedmeta"])
  it("AP P2-08 迁移节点 " + run, (t) => {
    const handlers = new Map();
    t.mock.method(document, "addEventListener", (k, fn) => handlers.set(k, fn));
    const { p, observer } = observedPlayer(t),
      a = slide("A", 0),
      b = slide("B", 1),
      c = slide("C", 2);
    const video = a.video;
    Object.assign(video, { tagName: "VIDEO", src: "blob:old", paused: false });
    handlers.get("play")({ target: video });
    a.video = undefined;
    b.video = video;
    video.closest = (q) => b.closest(q);
    video.parentElement = b;
    p.getOrCreateContext(a);
    a.isConnected = false;
    p.pruneDisconnectedContexts();
    p.getOrCreateContext(b);
    p.getOrCreateContext(c);
    observer.notify([
      { target: b, isIntersecting: true, intersectionRatio: 0.1 },
      { target: c, isIntersecting: true, intersectionRatio: 1 },
    ]);
    const before = p.resolveCurrent().awemeId;
    if (run === "pausedmeta") video.paused = true;
    if (run !== "none") handlers.get(run === "play" ? "play" : "loadedmetadata")({ target: video });
    const after = p.resolveCurrent().awemeId;
    video.paused = true;
    assert.equal(before, "C");
    assert.equal(after, run === "play" ? "B" : "C");
    assert.equal(p.resolveCurrent().awemeId, after);
  });
for (const sync of [true, false])
  for (const same of [false, true])
    it("AP ARCH-02 末次释放中重新获取 " + sync + " " + same, async (t) => {
      const store = new AwemeStore(),
        p = new DouYinPlayerRuntime({ awemeStore: store });
      const stop = p.acquire();
      const a = slide("A", 0),
        b = same ? a : slide("B", 1);
      const old = p.setActiveFromVideo(a.video);
      let next, stop2;
      const start = () => {
        stop2 = p.acquire();
        next = p.setActiveFromVideo(b.video);
      };
      old.signal.addEventListener("abort", () => (sync ? start() : queueMicrotask(start)), { once: true });
      try {
        stop();
        await Promise.resolve();
        assert.equal(next.signal.aborted, false);
        assert.equal(p.current?.awemeId, same ? "A" : "B");
        assert.deepEqual(store.getPinnedIds(), [next.awemeId]);
        assert.deepEqual(
          p.getTrackedContexts().map((x) => x.awemeId),
          [next.awemeId]
        );
        assert.equal(p.lastDispatch?.awemeId, next.awemeId);
      } finally {
        stop2?.();
      }
      assert.equal(p.getTrackedRootCount(), 0);
      assert.equal(p.lastDispatch, null);
      assert.deepEqual(store.getPinnedIds(), []);
    });

for (const mode of ["abort", "disposed", "reset"])
  it("AP ARCH-02 复用尚待清理的旧根 " + mode, () => {
    const store = new AwemeStore(),
      p = new DouYinPlayerRuntime({ awemeStore: store });
    const stop = p.acquire();
    const a = slide("A", 0),
      b = slide("B", 1);
    const old = p.setActiveFromVideo(a.video),
      other = p.getOrCreateContext(b);
    let current, end;
    const restart = () => {
      end = p.acquire();
      current = p.setActiveFromVideo(b.video);
    };
    if (mode === "disposed") p.addEventListener("player:disposed", restart, { once: true });
    else old.signal.addEventListener("abort", restart, { once: true });
    try {
      if (mode === "reset") p.reset();
      stop();
      assert.equal(other.signal.aborted, true);
      assert.notEqual(current.signal, other.signal);
      assert.equal(current.signal.aborted, false);
      assert.equal(p.current, current);
      assert.deepEqual(store.getPinnedIds(), ["B"]);
    } finally {
      end?.();
    }
    assert.equal(p.getTrackedRootCount(), 0);
    assert.equal(p.current, null);
  });
it("AP ARCH-02 同根换代的 abort 回调读取到新代且不会分裂上下文", () => {
  const p = new DouYinPlayerRuntime({ awemeStore: null });
  const a = slide("A", 0);
  Object.assign(a.video, { paused: true, src: "blob:fixture" });
  const old = p.setActiveFromVideo(a.video);
  let nested;
  old.signal.addEventListener(
    "abort",
    () => {
      nested = p.getOrCreateContext(a);
    },
    { once: true }
  );
  a.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "B" } };
  try {
    const changed = p.getOrCreateContext(a);
    assert.equal(nested.generation, 2);
    assert.equal(changed, p.getOrCreateContext(a));
    assert.equal(changed, nested);
    assert.equal(changed, p.instances.get(a));
  } finally {
    p.reset();
  }
  assert.equal(nested.signal.aborted, true);
});

it("AP ARCH-02 观察器回调中末次释放后不重建活动标记", (t) => {
  const { p, observer } = observedPlayer(t);
  const a = slide("A", 0),
    b = slide("B", 1);
  Object.assign(b.video, { src: "blob:b", paused: true });
  t.mock.method(document, "querySelectorAll", (q) => (q.includes("feed-active-video") ? [b] : []));
  p.setActiveFromVideo(a.video).signal.addEventListener("abort", () => p.reset(), { once: true });
  a.isConnected = false;
  observer.notify([{ target: a, isIntersecting: false, intersectionRatio: 0 }]);
  assert.equal(p.getTrackedRootCount(), 0);
  assert.equal(p.current, null);
});

it("AP ARCH-02 旧批次剩余可见性记录不传入新租期", (t) => {
  const { p, observer } = observedPlayer(t);
  const a = slide("A", 0),
    b = slide("B", 1);
  let end;
  p.setActiveFromVideo(a.video).signal.addEventListener(
    "abort",
    () => {
      p.reset();
      end = p.acquire();
      p.getOrCreateContext(b);
    },
    { once: true }
  );
  a.isConnected = false;
  try {
    observer.notify([
      { target: a, isIntersecting: false, intersectionRatio: 0 },
      { target: b, isIntersecting: true, intersectionRatio: 1 },
    ]);
    assert.equal(p.getTrackedRootCount(), 1);
    assert.equal(p.resolveCurrent(), null);
  } finally {
    end?.();
  }
  assert.equal(p.getTrackedRootCount(), 0);
});

for (const next of [false, true])
  for (const phase of ["prune", "change", "mount"])
    it("AS P2-01 媒体回调释放后停止旧事件 " + phase + "-" + next, (t) => {
      const handlers = new Map();
      t.mock.method(document, "addEventListener", (k, fn) => handlers.set(k, fn));
      const store = new AwemeStore(),
        p = new DouYinPlayerRuntime({ awemeStore: store }),
        stop = p.acquire(),
        a = slide("A", 0),
        b = slide("B", 1),
        c = slide("C", 2);
      let end;
      const old = p.setActiveFromVideo(a.video);
      const actives = [];
      p.addEventListener("player:activechange", (e) =>
        actives.push([e.detail.context.awemeId, e.detail.context.signal.aborted])
      );
      const takeover = () => {
        stop();
        if (next) {
          end = p.acquire();
          p.setActiveFromVideo(b.video);
        }
      };
      if (phase === "mount") p.addEventListener("player:mounted", takeover, { once: true });
      else old.signal.addEventListener("abort", takeover, { once: true });
      if (phase === "prune") a.isConnected = a.video.isConnected = false;
      if (phase === "change") a.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "D" } };
      const target = phase === "change" ? a.video : c.video;
      Object.assign(target, { tagName: "VIDEO", paused: false, src: "blob:c" });
      handlers.get("play")({ target });
      t.after(() => p.reset());
      assert.deepEqual(actives, next ? [["B", false]] : []);
      assert.equal(p.getTrackedRootCount(), next ? 1 : 0);
      assert.equal(p.current?.awemeId, next ? "B" : undefined);
      assert.deepEqual(store.getPinnedIds(), next ? ["B"] : []);
      end?.();
      assert.equal(p.getTrackedRootCount(), 0);
    });
for (const mode of ["untouched", "observed", "fresh", "one-way"])
  it("AS P2-04 视频接管时移除旧根优先级 " + mode, (t) => {
    const handlers = new Map();
    t.mock.method(document, "addEventListener", (k, fn) => handlers.set(k, fn));
    const { p, observer } = observedPlayer(t),
      a = slide("A", 0),
      b = slide("B", 1),
      c = slide("C", 2);
    const video = a.video;
    Object.assign(video, { tagName: "VIDEO", src: "blob:old", paused: false });
    handlers.get("play")({ target: video });
    const attach = (src, dst) => {
      src.video = undefined;
      dst.video = video;
      video.parentElement = dst;
      video.closest = (q) => dst.closest(q);
    };
    const seen = (target, intersectionRatio) => ({ target, intersectionRatio, isIntersecting: true });
    attach(a, b);
    if (mode === "observed") p.getOrCreateContext(a);
    p.getOrCreateContext(b);
    p.getOrCreateContext(c);
    observer.notify([seen(a, 0.1), seen(b, 0.1), seen(c, 1)]);
    handlers.get("loadedmetadata")({ target: video });
    const first = p.resolveCurrent()?.awemeId;
    if (mode !== "one-way") {
      attach(b, a);
      video.paused = true;
      video.src = "blob:new";
      p.getOrCreateContext(b);
      p.getOrCreateContext(a);
      handlers.get(mode === "fresh" ? "play" : "loadedmetadata")({ target: video });
    }
    assert.equal(first, "C");
    assert.equal(p.resolveCurrent()?.awemeId, mode === "fresh" ? "A" : "C");
  });

it("AS ARCH-02 元数据挂载时末次释放不恢复活动项", (t) => {
  const handlers = new Map();
  t.mock.method(document, "addEventListener", (k, fn) => handlers.set(k, fn));
  const p = new DouYinPlayerRuntime({ awemeStore: null }),
    stop = p.acquire(),
    a = slide("A", 0),
    b = slide("B", 1);
  let end;
  t.after(() => p.reset());
  Object.assign(a.video, {
    tagName: "VIDEO",
    paused: true,
    src: "blob:a",
    closest: (q) => (q.includes("feed-active-video") ? a : a.closest(q)),
  });
  p.addEventListener(
    "player:mounted",
    () => {
      stop();
      end = p.acquire();
      p.setActiveFromVideo(b.video);
    },
    { once: true }
  );
  handlers.get("loadedmetadata")({ target: a.video });
  assert.equal(p.current?.awemeId, "B");
  end();
  assert.equal(p.getTrackedRootCount(), 0);
});

it("AV P3-01 完整清空后同一播放器再次活动恢复固定且不重复通知", () => {
  const store = new AwemeStore(),
    p = new DouYinPlayerRuntime({ awemeStore: store });
  const a = slide("A", 0),
    b = slide("B", 1),
    c = slide("C", 2);
  let changes = 0;
  p.addEventListener("player:activechange", () => changes++);
  const stop = p.acquire();
  try {
    p.getOrCreateContext(a);
    p.getOrCreateContext(c);
    p.setActiveFromVideo(b.video);
    assert.deepEqual(store.getPinnedIds().sort(), ["A", "B", "C"]);
    store.clearAll();
    assert.deepEqual(store.getPinnedIds(), []);
    store.pin("independent");
    p.setActiveFromVideo(b.video);
    assert.deepEqual(store.getPinnedIds().sort(), ["A", "B", "C", "independent"]);
    assert.equal(changes, 1);
    store.unpin("independent");
    for (const id of ["A", "B", "C", "D", "E"]) store.recordNetworkAweme({ aweme_id: id });
    store.trim(5, 3);
    assert.deepEqual(store.getHotIds().sort(), ["A", "B", "C"]);
  } finally {
    stop();
  }
  assert.deepEqual(store.getPinnedIds(), []);
});

it("更新控件时同步卸载固定倍速，剩余视频和迟到的回调不能恢复旧倍速", async (t) => {
  const { playbackrate } = await runtime.load("/src/main/video/player/DouYinVideoPlayerPlayback.ts");
  const { utils } = await runtime.load("/src/env.ts");
  const { DouYinMutationScheduler: scheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts");
  const first = { playbackRate: 1, closest: () => null };
  const second = { playbackRate: 1, closest: () => null };
  const setting = { closest: (q) => (q.includes("feed-live") ? null : { querySelector: () => first }) };
  t.mock.method(document, "querySelectorAll", (q) =>
    q === "video" ? [first, second] : q === ".douyin-player-playback-setting" ? [setting] : []
  );
  const { createFeatureRuntime, defineActionFeature } = await runtime.load("/src/runtime/FeatureRuntime.ts");
  const features = createFeatureRuntime();
  t.after(() => features.dispose());
  let scan, cleanup;
  t.mock.method(scheduler, "register", (task) => {
    scan = task.run;
    return () => {};
  });
  const xgCase = {
    updatePlayBackRatio() {
      const release = cleanup;
      cleanup = undefined;
      release?.();
    },
  };
  t.mock.method(utils, "getReactInstance", () => ({
    reactContainer: { memoizedState: { element: { props: { xgCase } } } },
  }));
  cleanup = features.register(defineActionFeature({ id: "rate", mount: () => playbackrate("2") }));
  scan({ isFullScan: true });
  assert.deepEqual([first.playbackRate, second.playbackRate], [1, 1]);
  scan({ isFullScan: true });
  assert.deepEqual([first.playbackRate, second.playbackRate], [1, 1]);
});

it("并行下载独立取消，失败、超时与成功只结算一次，进度完成不等于下载成功", async (t) => {
  const { startVideoDownload } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts");
  const { default: Qmsg } = await import("qmsg");
  const messages = new Map();
  t.mock.method(Qmsg, "loading", (text, options) => {
    const key = JSON.stringify([text, options]);
    if (!messages.has(key)) messages.set(key, { close: t.mock.fn(options.onClose), setText: t.mock.fn() });
    return messages.get(key);
  });
  const success = t.mock.method(Qmsg, "success", () => {});
  const errors = t.mock.method(Qmsg, "error", () => {});
  const requests = [];
  const download = (options) => {
    const request = {
      options,
      aborted: 0,
      abort() {
        this.aborted++;
        options.onerror({ error: "not_succeeded" });
      },
    };
    requests.push(request);
    return request;
  };
  const start = (fn = download) => startVideoDownload("https://cdn.example.com/a.mp4", "同名.mp4", fn);
  for (let i = 0; i < 4; i++) start();
  assert.equal(messages.size, 4);
  const [cancel, failed, timedOut, complete] = Array.from(messages.values());
  cancel.close();
  requests[1].options.onerror(null);
  requests[2].options.ontimeout();
  requests[3].options.onprogress({ loaded: 2, total: 2 });
  assert.equal(complete.setText.mock.calls[0].arguments[0], "下载中...100.00%");
  assert.equal(success.mock.callCount(), 0);
  requests[3].options.onload();
  for (const { options } of requests) {
    options.onload();
    options.onerror({ error: "not_enabled" });
    options.ontimeout();
    options.onprogress({ loaded: 1, total: 2 });
  }
  assert.deepEqual(
    requests.map((r) => r.aborted),
    [1, 0, 0, 0]
  );
  assert.deepEqual(
    [cancel, failed, timedOut, complete].map((m) => m.close.mock.callCount()),
    [1, 1, 1, 1]
  );
  assert.deepEqual(
    [cancel, failed, timedOut, complete].map((m) => m.setText.mock.callCount()),
    [0, 0, 0, 1]
  );
  assert.equal(success.mock.callCount(), 1);
  assert.equal(errors.mock.callCount(), 2);
  start(() => {
    throw new Error("manager unavailable");
  });
  assert.equal(Array.from(messages.values()).at(-1).close.mock.callCount(), 1);
  assert.equal(errors.mock.callCount(), 3);
  start((options) => {
    Array.from(messages.values()).at(-1).close();
    return download(options);
  });
  assert.equal(requests.at(-1).aborted, 1);
  assert.equal(errors.mock.callCount(), 3);
});

it("手机进度条换片、取消触摸和卸载均保留页面高度并撤销拖动", async (t) => {
  const { DouYinVideoMobileMode: mobile } = await runtime.load("/src/main/video/player/DouYinVideoMobileMode.ts");
  const { DOMUtils } = await runtime.load("/src/env.ts");
  const listeners = new Map();
  t.mock.method(DOMUtils, "on", (target, type, selector, listener, options) => {
    assert.equal(options.passive, true);
    listeners.set(type, listener);
    return { off: () => listeners.delete(type) };
  });
  function bar() {
    const attrs = new Map();
    const outer = { style: { height: "3px" } };
    return {
      attrs,
      outer,
      querySelector: () => outer,
      setAttribute: (key, value) => attrs.set(key, value),
      removeAttribute: (key) => attrs.delete(key),
    };
  }
  const first = bar(),
    next = bar();
  const resources = mobile.repairVideoProgressBar();
  try {
    const touch = (type, el) => listeners.get(type)(new Event(type), el);
    touch("touchstart", first);
    assert.equal(first.attrs.size, 1);
    touch("touchstart", next);
    assert.equal(first.attrs.size, 0);
    touch("touchcancel", first);
    assert.equal(next.attrs.size, 1);
    listeners.get("touchend")({ targetTouches: [{}] }, next);
    assert.equal(next.attrs.size, 1);
    touch("touchcancel", next);
    assert.equal(next.attrs.size, 0);
    touch("touchstart", next);
    touch("touchend", next);
    assert.equal(next.attrs.size, 0);
    touch("touchstart", first);
  } finally {
    for (const resource of resources) typeof resource === "function" ? resource() : resource?.remove?.();
  }
  assert.equal(first.attrs.size, 0);
  assert.equal(first.outer.style.height, "3px");
  assert.equal(next.outer.style.height, "3px");
  assert.equal(listeners.size, 0);
});
