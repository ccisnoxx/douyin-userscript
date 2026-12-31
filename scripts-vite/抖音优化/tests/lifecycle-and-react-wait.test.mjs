import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, setTestLocation } from "./helpers/testRuntime.mjs";

let runtime;
let Panel;
let DouYinLifecycle;
let ReactUtils;
let autoEnterElementFullScreen;
let DouYinVideoPlayerState;
let createRouteTransitionCoordinator;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
  ({ DouYinLifecycle } = await runtime.load("/src/lifecycle/DouYinLifecycle.ts"));
  ({ ReactUtils } = await runtime.load("/../../script-components/components/src/utils/ReactUtils.ts"));
  ({ autoEnterElementFullScreen } = await runtime.load("/src/main/video/player/DouYinVideoPlayerFullscreen.ts"));
  ({ DouYinVideoPlayerState } = await runtime.load("/src/main/video/player/DouYinVideoPlayerState.ts"));
  ({ createRouteTransitionCoordinator } = await runtime.load("/src/router/DouYinRouteCoordinator.ts"));
});

after(async () => {
  DouYinLifecycle?.cleanupScope("route");
  await runtime?.close();
});

describe("Panel.reload(), DouYinLifecycle AbortSignal, ReactUtils & auto-fullscreen", () => {
  it("Panel.emitUrlChangeWithExecMenuOnceEvent genuinely awaits async reload callbacks", async () => {
    const key = "test-async-url-reload-key";
    Panel.setDefaultValue(key, true);
    Panel.setValue(key, true);

    let reloadCompleted = false;
    let runCount = 0;

    try {
      await Panel.execMenuOnce(
        key,
        async () => {
          runCount++;
          if (runCount > 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
            reloadCompleted = true;
          }
        },
        false,
        true
      );
      assert.equal(runCount, 1);
      assert.equal(reloadCompleted, false);

      await Panel.emitUrlChangeWithExecMenuOnceEvent({
        url: "https://www.douyin.com/search/test",
        beforeUrl: "https://www.douyin.com/?recommend=1",
      });

      assert.equal(runCount, 2);
      assert.equal(reloadCompleted, true);
    } finally {
      Panel.deleteExecMenuOnce(key);
    }
  });

  it("DouYinLifecycle aborts active signal on route cleanup and tears down late-resolving async mounts", async () => {
    let capturedSignal = null;
    let resolveAsyncMount;
    let lateCleanupCalled = false;

    DouYinLifecycle.register("test-async-route-mount", "route", ({ signal }) => {
      capturedSignal = signal;
      return new Promise((resolve) => {
        resolveAsyncMount = resolve;
      });
    });

    assert.ok(capturedSignal);
    assert.equal(capturedSignal.aborted, false);

    // Route switches before async mount resolves -> signal aborts immediately.
    DouYinLifecycle.cleanupScope("route");
    assert.equal(capturedSignal.aborted, true);

    // Late-resolving mount returns a cleanup callback -> must be invoked immediately instead of leaking.
    resolveAsyncMount(() => {
      lateCleanupCalled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(lateCleanupCalled, true);
  });

  it("ReactUtils.waitReactPropsToSet genuinely awaits matching props and stops cleanly on AbortSignal", async () => {
    const fakeEl = new globalThis.HTMLElement();
    let setCalls = 0;

    // 1. Delayed React prop attaches after 30ms -> await must wait until set() has executed.
    setTimeout(() => {
      fakeEl.__reactProps$test = { onClick: () => {} };
    }, 30);

    const results = await ReactUtils.waitReactPropsToSet(
      () => fakeEl,
      "reactProps",
      {
        check: (inst) => typeof inst?.onClick === "function",
        set: () => {
          setCalls++;
        },
      },
      { intervalMs: 15, timeoutMs: 500 }
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].status, "matched");
    assert.equal(setCalls, 1);

    // 2. Abort mid-wait -> resolves immediately with aborted status and never calls set() or failWait().
    const fakeEl2 = new globalThis.HTMLElement();
    const controller = new AbortController();
    let abortedSetCalled = false;
    let abortedFailCalled = false;

    const waitPromise = ReactUtils.waitReactPropsToSet(
      () => fakeEl2,
      "reactProps",
      {
        check: (inst) => typeof inst?.onClick === "function",
        set: () => {
          abortedSetCalled = true;
        },
        failWait: () => {
          abortedFailCalled = true;
        },
      },
      { signal: controller.signal, intervalMs: 20, timeoutMs: 1000 }
    );

    setTimeout(() => {
      controller.abort();
      fakeEl2.__reactProps$late = { onClick: () => {} };
    }, 25);

    const abortResults = await waitPromise;
    assert.equal(abortResults[0].status, "aborted");
    assert.equal(abortedSetCalled, false);
    assert.equal(abortedFailCalled, false);
  });

  it("Panel.deleteExecMenuOnce clears single/multi keys, transformKey does not mutate keyList, and urlChange isolates errors", async () => {
    const singleKey = "test-delete-single-key";
    Panel.setDefaultValue(singleKey, true);
    Panel.setValue(singleKey, true);
    let teardownCalls = 0;
    let execCount = 0;

    await Panel.execMenuOnce(singleKey, () => {
      execCount++;
      return () => {
        teardownCalls++;
      };
    });
    assert.equal(execCount, 1);
    assert.equal(Panel.deleteExecMenuOnce(singleKey), true);
    assert.equal(teardownCalls, 1);

    // Re-executing after deleteExecMenuOnce must run callback again (not hit stale cache).
    await Panel.execMenuOnce(singleKey, () => {
      execCount++;
    });
    assert.equal(execCount, 2);
    Panel.deleteExecMenuOnce(singleKey);

    // transformKey must NOT mutate caller keyList array in place.
    const multiKeys = ["z-main-key", "a-child-key"];
    const transformed = Panel.transformKey(multiKeys);
    assert.equal(transformed, JSON.stringify(["a-child-key", "z-main-key"]));
    assert.deepEqual(multiKeys, ["z-main-key", "a-child-key"]);

    // emitUrlChangeWithExecMenuOnceEvent must isolate a throwing listener so subsequent listeners still run.
    let secondRan = false;
    const off1 = Panel.addUrlChangeWithExecMenuOnceListener("test-err-listener-1", () => {
      throw new Error("boom");
    });
    const off2 = Panel.addUrlChangeWithExecMenuOnceListener("test-err-listener-2", async () => {
      secondRan = true;
    });
    try {
      await Panel.emitUrlChangeWithExecMenuOnceEvent({ url: "https://www.douyin.com/?recommend=1" });
      assert.equal(secondRan, true);
    } finally {
      off1.off();
      off2.off();
    }
  });

  it("ReactUtils handles timeoutMs: 0 string selector without hanging and cleans timers on callback throw", async () => {
    let failWaitArg = null;
    const origQuerySelector = document.querySelector;
    document.querySelector = () => null;
    try {
      const timeoutRes = await ReactUtils.waitReactPropsToSet(
        ".non-existent-selector",
        "reactProps",
        {
          check: () => true,
          set: () => {},
          failWait: (isTimeout) => {
            failWaitArg = isTimeout;
          },
        },
        { timeoutMs: 0 }
      );
      assert.equal(timeoutRes[0].status, "timeout");
      assert.equal(failWaitArg, true);
    } finally {
      document.querySelector = origQuerySelector;
    }

    // Throwing inside check() during async polling must reject and clear its interval immediately.
    let pollCount = 0;
    const fakeEl = new globalThis.HTMLElement();
    fakeEl.__reactProps$err = {};
    await assert.rejects(
      () =>
        ReactUtils.waitReactPropsToSet(
          () => fakeEl,
          "reactProps",
          {
            check: () => {
              pollCount++;
              if (pollCount >= 2) {
                throw new Error("check-exploded");
              }
              return false;
            },
            set: () => {},
          },
          { intervalMs: 15, timeoutMs: 500 }
        ),
      /check-exploded/
    );
    const pollsAtReject = pollCount;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(pollCount, pollsAtReject);
  });

  it("autoEnterElementFullScreen clicks real ready button even if unrelated old video disconnects, and skips click on abort", async () => {
    setTestLocation("https://www.douyin.com/?recommend=1");
    DouYinVideoPlayerState.cancelFullscreenWait();

    const origQuerySelector = document.querySelector;
    const origQuerySelectorAll = document.querySelectorAll;
    const oldVideo = new globalThis.HTMLElement();
    oldVideo.isConnected = true;

    let clickCount = 0;
    const fsBtn = new globalThis.HTMLElement();
    fsBtn.isConnected = true;
    fsBtn.closest = () => null;
    fsBtn.click = () => {
      clickCount++;
    };

    try {
      // 1. Aborting before button becomes ready must skip click and release wait flag.
      document.querySelector = () => null;
      document.querySelectorAll = () => [];
      const abortController = new AbortController();
      const cancel1 = autoEnterElementFullScreen(false, true, { signal: abortController.signal });
      assert.equal(DouYinVideoPlayerState.isWaitEnterFullScreen, true);
      abortController.abort();
      assert.equal(DouYinVideoPlayerState.isWaitEnterFullScreen, false);
      fsBtn.__reactProps$fs = { onClick: () => {} };
      document.querySelector = () => fsBtn;
      document.querySelectorAll = () => [fsBtn];
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(clickCount, 0);
      cancel1();

      // 2. Old route video disconnecting must NOT prevent clicking the valid active fullscreen button.
      let buttonReady = false;
      document.querySelector = (sel) => {
        if (sel.endsWith("video")) return oldVideo;
        return buttonReady ? fsBtn : null;
      };
      document.querySelectorAll = (sel) => {
        if (sel.endsWith("video")) return [oldVideo];
        return buttonReady ? [fsBtn] : [];
      };
      const cancel2 = autoEnterElementFullScreen(false, true);
      assert.equal(DouYinVideoPlayerState.isWaitEnterFullScreen, true);

      // Simulate old route video unmounting before new button mounts.
      oldVideo.isConnected = false;
      buttonReady = true;

      await new Promise((resolve) => setTimeout(resolve, 350));
      assert.equal(clickCount, 1);
      assert.equal(DouYinVideoPlayerState.isWaitEnterFullScreen, false);
      cancel2();
    } finally {
      document.querySelector = origQuerySelector;
      document.querySelectorAll = origQuerySelectorAll;
      DouYinVideoPlayerState.cancelFullscreenWait();
    }
  });

  it("RouteCoordinator & Panel.emitUrlChangeWithExecMenuOnceEvent never stall when a URL-change callback never resolves", async () => {
    let fastCallbackCount = 0;
    const seenSignals = [];
    const offHanging = Panel.addUrlChangeWithExecMenuOnceListener("test-hanging-route-cb", (cfg) => {
      seenSignals.push(cfg?.signal);
      // Intentionally never resolves.
      return new Promise(() => {});
    });
    const offFast = Panel.addUrlChangeWithExecMenuOnceListener("test-fast-route-cb", async () => {
      fastCallbackCount++;
    });

    const initializedUrls = [];
    const coordinator = createRouteTransitionCoordinator({
      callbackTimeoutMs: 40,
      cleanupRoute: () => {},
      emitUrlChange: ({ beforeUrl, url, generation, signal, callbackTimeoutMs }) => {
        return Panel.emitUrlChangeWithExecMenuOnceEvent({
          beforeUrl,
          url,
          generation,
          signal,
          callbackTimeoutMs,
        });
      },
      initRoute: ({ url }) => {
        initializedUrls.push(url);
      },
    });

    try {
      // 1. Start Route 1 (contains a hanging callback), then immediately navigate to Route 2 before timeout.
      const startedAt = performance.now();
      const t1 = coordinator.transition("https://www.douyin.com/", "https://www.douyin.com/search/first");
      await new Promise((resolve) => setTimeout(resolve, 10));
      const t2 = coordinator.transition("https://www.douyin.com/search/first", "https://www.douyin.com/user/second");

      const [r1, r2] = await Promise.all([t1, t2]);
      const elapsedMs = performance.now() - startedAt;

      // Route 1 was aborted immediately and discarded; Route 2 completed initialization cleanly within bounded time.
      assert.equal(r1, false);
      assert.equal(r2, true);
      assert.equal(seenSignals[0]?.aborted, true);
      assert.deepEqual(initializedUrls, ["https://www.douyin.com/user/second"]);
      assert.ok(fastCallbackCount >= 2);
      assert.ok(elapsedMs < 400, `Route coordinator should not stall, took ${elapsedMs}ms`);
      // 2. Synchronous back-to-back transitions skip aborted microtask callbacks, and single-callback timeout aborts its local signal.
      const syncStartedUrls = [];
      const timeoutSignals = [];
      const offSync = Panel.addUrlChangeWithExecMenuOnceListener("test-sync-back-to-back", (cfg) => {
        syncStartedUrls.push(cfg?.url);
        timeoutSignals.push(cfg?.signal);
        return new Promise(() => {});
      });
      try {
        const s1 = coordinator.transition("https://www.douyin.com/a", "https://www.douyin.com/sync-1");
        const s2 = coordinator.transition("https://www.douyin.com/sync-1", "https://www.douyin.com/sync-2");
        const [sr1, sr2] = await Promise.all([s1, s2]);
        assert.equal(sr1, false);
        assert.equal(sr2, true);
        // Aborted sync-1 microtask never invoked the listener; sync-2 timed out and aborted its local signal.
        assert.deepEqual(syncStartedUrls, ["https://www.douyin.com/sync-2"]);
        assert.equal(timeoutSignals[0]?.aborted, true);
      } finally {
        offSync.off();
      }
    } finally {
      coordinator.dispose();
      offHanging.off();
      offFast.off();
    }
  });
});

it("取消回调同步发起新导航时，外层不能再准备旧路由或丢失最新控制器", async () => {
  const prepared = [];
  const initialized = [];
  let nested;
  let latestSignal;
  const coordinator = createRouteTransitionCoordinator({
    abortOldRoute({ url, signal }) {
      prepared.push(url);
      if (url === "a")
        signal.addEventListener("abort", () => {
          nested = coordinator.transition("b", "c");
        });
      if (url === "c") latestSignal = signal;
    },
    emitUrlChange() {},
    initRoute({ url }) {
      initialized.push(url);
    },
  });
  const first = coordinator.transition("start", "a");
  const second = coordinator.transition("a", "b");
  assert.deepEqual(await Promise.all([first, second, nested]), [false, false, true]);
  coordinator.dispose();
  assert.deepEqual(prepared, ["a", "c"]);
  assert.deepEqual(initialized, ["c"]);
  assert.equal(latestSignal.aborted, true);
});

it("旧生命周期的清理回调重入注册时保留最新实例和释放句柄", () => {
  const id = "legacy-reentrant";
  let currentSignal;
  const events = [];
  DouYinLifecycle.register(id, "route", () => () => {
    DouYinLifecycle.register(id, "route", ({ signal }) => {
      currentSignal = signal;
      return () => events.push("cleanup");
    });
  });
  DouYinLifecycle.register(id, "route", () => {
    events.push("stale");
  });
  assert.equal(DouYinLifecycle.getActiveSignal(id, "route"), currentSignal);
  DouYinLifecycle.cleanup(id);
  assert.deepEqual(events, ["cleanup"]);
  assert.equal(currentSignal.aborted, true);
});

it("按键替换路由回调后，旧 off 不能删除新回调", async () => {
  const calls = [];
  const old = Panel.addUrlChangeWithExecMenuOnceListener("owner", () => calls.push("old"));
  const current = Panel.addUrlChangeWithExecMenuOnceListener("owner", () => calls.push("current"));
  try {
    old.off();
    await Panel.emitUrlChangeWithExecMenuOnceEvent();
    assert.deepEqual(calls, ["current"]);
  } finally {
    current.off();
  }
});

it("旧作用域清理按原挂载快照释放，结果与注册顺序无关", () => {
  for (const reverse of [false, true]) {
    const a = "trigger-" + reverse;
    const b = "target-" + reverse;
    const register = (id, run) => DouYinLifecycle.register(id, "feature", run);
    let current;
    const trigger = () =>
      register(
        a,
        () => () =>
          register(b, ({ signal }) => {
            current = signal;
          })
      );
    const target = () => register(b, () => {});
    for (const install of reverse ? [target, trigger] : [trigger, target]) install();
    DouYinLifecycle.cleanupScope("feature");
    assert.equal(DouYinLifecycle.getActiveSignal(b, "feature"), current);
    assert.equal(current.aborted, false);
    DouYinLifecycle.cleanup(b);
    assert.equal(current.aborted, true);
  }
});

it("手动全屏接管自动等待，旧等待的回调与清理不能影响新等待", async (t) => {
  setTestLocation("https://www.douyin.com/?recommend=1");
  const { DOMUtils } = await runtime.load("/src/env.ts");
  const keys = [];
  t.mock.method(DOMUtils, "emit", (_, event) => keys.push(event.code));
  const waits = [];
  t.mock.method(ReactUtils, "waitReactPropsToSet", (_, __, actions, { signal }) => {
    const gate = Promise.withResolvers();
    waits.push({ actions, signal, gate });
    return gate.promise;
  });
  let clicks = 0;
  const button = { isConnected: true, closest: () => null, click: () => clicks++ };
  const first = autoEnterElementFullScreen();
  t.after(first);
  autoEnterElementFullScreen(true);
  assert.deepEqual(keys, ["KeyY"]);
  assert.equal(waits[0].signal.aborted, true);
  t.after(autoEnterElementFullScreen());
  waits[0].actions.set(null, button);
  waits[0].gate.resolve();
  first();
  await new Promise((r) => setImmediate(r));
  assert.equal(clicks, 0);
  assert.equal(DouYinVideoPlayerState.isWaitEnterFullScreen, true);
  autoEnterElementFullScreen();
  assert.equal(waits.length, 2);
  waits[1].actions.set(null, button);
  waits[1].gate.resolve();
  await new Promise((r) => setImmediate(r));
  assert.equal(clicks, 1);
  assert.equal(DouYinVideoPlayerState.isWaitEnterFullScreen, false);
});

it("网页全屏跳过更早挂载的非活动按钮，等待活动页的控件", async (t) => {
  setTestLocation("https://www.douyin.com/?recommend=1");
  let ready = false;
  const old = new HTMLElement();
  const current = new HTMLElement();
  const slide = new HTMLElement();
  const active = '[data-e2e="feed-active-video"]';
  t.mock.method(document, "querySelector", (selector) => {
    if (selector === active) return slide;
    if (!selector.includes("xgplayer-page-full-screen")) return null;
    if (selector.includes(active)) return ready ? current : null;
    return old;
  });
  t.mock.method(document, "querySelectorAll", (selector) => {
    const button = document.querySelector(selector);
    return button ? [button] : [];
  });
  let find, check;
  t.mock.method(ReactUtils, "waitReactPropsToSet", async (resolve, _, actions) => {
    find = resolve;
    check = actions.check;
  });
  t.after(autoEnterElementFullScreen());
  assert.equal(find(), null);
  ready = true;
  assert.equal(find(), current);
  let moving = true;
  const track = {
    getAnimations: () => [{ transitionProperty: moving ? "transform" : "opacity", playState: "running" }],
  };
  current.closest = (selector) => (selector.includes("feed-item") ? { parentElement: track } : null);
  const props = { onClick() {} };
  assert.equal(check(props, current), false, "活动标志早于轨道归位，暂不能点击");
  moving = false;
  assert.equal(check(props, current), true, "其它动画不能阻塞进入全屏");
});

it("推荐流处于直播或过渡态时不能点击非活动视频的按钮，独立播放器仍可进入全屏", async (t) => {
  setTestLocation("https://www.douyin.com/?recommend=1");
  let preloaded = true;
  const button = new HTMLElement();
  button.closest = (selector) => (preloaded && selector.includes("feed-video") ? {} : null);
  t.mock.method(document, "querySelector", (selector) => (selector.startsWith("xg-icon") ? button : null));
  t.mock.method(document, "querySelectorAll", (selector) => (document.querySelector(selector) ? [button] : []));
  let find;
  t.mock.method(ReactUtils, "waitReactPropsToSet", async (resolve) => {
    find = resolve;
  });
  t.after(autoEnterElementFullScreen());
  assert.equal(find(), null);
  preloaded = false;
  assert.equal(find(), button);
});

it("等待期间站点已进入网页全屏时不再次切换，旧播放器的全屏标志不干扰当前按钮", async (t) => {
  setTestLocation("https://www.douyin.com/?recommend=1");
  let actions;
  const ready = Promise.withResolvers();
  t.mock.method(ReactUtils, "waitReactPropsToSet", (_, __, handler) => {
    actions = handler;
    return ready.promise;
  });
  let fullscreen = true;
  const button = {
    isConnected: true,
    closest: (q) => (fullscreen && q.includes("isCssFullScreen") ? {} : null),
    click: t.mock.fn(),
  };
  t.after(autoEnterElementFullScreen());
  actions.set(null, button);
  ready.resolve();
  await new Promise((r) => setImmediate(r));
  assert.equal(button.click.mock.callCount(), 0);
  fullscreen = false;
  t.mock.method(document, "querySelector", () => ({ className: "isCssFullScreen" }));
  t.after(autoEnterElementFullScreen());
  actions.set(null, button);
  assert.equal(button.click.mock.callCount(), 1);
});
