import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals } from "./helpers/testRuntime.mjs";

ensureBrowserGlobals("https://www.douyin.com/?recommend=1");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRootDir = path.resolve(__dirname, "../src");

let runtime;
let createFeatureRuntime;
let defineActionFeature;
let defineMenuFeature;
let getDouYinVideoSubRouteVariant;
let isDouYinActiveLiveRoute;
let isDouYinNonLiveIndexRoute;
let DouYinRouter;

const createMockSettingsAdapter = (initialValues = {}, disabledKeys = []) => {
  const values = new Map(Object.entries(initialValues));
  const disabled = new Set(disabledKeys);
  const listeners = new Map();
  let nextId = 1;
  let addCount = 0;
  let removeCount = 0;

  return {
    adapter: {
      getValue(key, defaultValue) {
        return values.has(key) ? values.get(key) : defaultValue;
      },
      getDefaultValue() {
        return undefined;
      },
      isDisabled(key) {
        return disabled.has(key);
      },
      addValueChangeListener(key, callback) {
        const id = nextId++;
        addCount++;
        listeners.set(id, { key, callback });
        return id;
      },
      removeValueChangeListener(id) {
        if (listeners.delete(id)) {
          removeCount++;
        }
      },
    },
    setValue(key, nextValue) {
      const oldValue = values.get(key);
      values.set(key, nextValue);
      for (const entry of Array.from(listeners.values())) {
        if (entry.key === key) {
          entry.callback(key, nextValue, oldValue);
        }
      }
    },
    getStats() {
      return {
        activeListeners: listeners.size,
        addCount,
        removeCount,
      };
    },
  };
};

const walkTsFiles = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
};

const stripComments = (source) => {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
};

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({
    createFeatureRuntime,
    defineActionFeature,
    defineMenuFeature,
    getDouYinVideoSubRouteVariant,
    isDouYinActiveLiveRoute,
    isDouYinNonLiveIndexRoute,
  } = await runtime.load("/src/runtime/FeatureRuntime.ts"));
  ({ DouYinRouter } = await runtime.load("/src/router/DouYinRouter.ts"));
});

after(async () => {
  await runtime?.close();
});

describe("FeatureRuntime core contracts", () => {
  it("supports multiple features subscribing to the same setting key with single ref-counted Panel listener", () => {
    const mock = createMockSettingsAdapter({ mobileMode: false });
    const routeRef = { current: DouYinRouter.getSnapshot("https://www.douyin.com/search/test") };
    const fr = createFeatureRuntime({
      name: "test-shared-key",
      settingsAdapter: mock.adapter,
      getRouteSnapshot: () => routeRef.current,
    });

    const events = [];
    const unregVideo = fr.register(
      defineMenuFeature({
        id: "video-mobile",
        scope: "route",
        keys: "mobileMode",
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => {
          events.push("mount:video-mobile");
          return () => events.push("unmount:video-mobile");
        },
      })
    );
    const unregSearch = fr.register(
      defineMenuFeature({
        id: "search-mobile",
        scope: "route",
        keys: "mobileMode",
        matchRoute: (route) => route.isSearch,
        trackValues: false,
        mount: () => {
          events.push("mount:search-mobile");
          return () => events.push("unmount:search-mobile");
        },
      })
    );

    assert.equal(mock.getStats().activeListeners, 1, "shared setting key must only attach one Panel listener");
    assert.deepEqual(events, []);

    mock.setValue("mobileMode", true);
    assert.deepEqual(events, ["mount:video-mobile", "mount:search-mobile"]);

    // Navigate from Search -> Recommend: search-mobile unmounts immediately, video-mobile survives without flicker.
    const recommendRoute = DouYinRouter.getSnapshot("https://www.douyin.com/?recommend=1");
    routeRef.current = recommendRoute;
    fr.reconcileRoute(recommendRoute, "https://www.douyin.com/search/test");
    assert.deepEqual(events, ["mount:video-mobile", "mount:search-mobile", "unmount:search-mobile"]);

    unregSearch();
    assert.equal(mock.getStats().activeListeners, 1, "listener stays active while video-mobile still subscribes");
    unregVideo();
    assert.equal(mock.getStats().activeListeners, 0, "listener removed once last subscriber unregisters");
    assert.deepEqual(events, [
      "mount:video-mobile",
      "mount:search-mobile",
      "unmount:search-mobile",
      "unmount:video-mobile",
    ]);
    fr.dispose();
  });

  it("unmounts old instance before mounting new stateKey and remounts only route-action features on same-family switch", () => {
    const mock = createMockSettingsAdapter({
      fullScreen: "mouseEnterShow",
      chooseVideoDefinition: -2,
    });
    const recommendRoute = DouYinRouter.getSnapshot("https://www.douyin.com/?recommend=1");
    const videoRoute = DouYinRouter.getSnapshot("https://www.douyin.com/video/7123456");
    const liveRoute = DouYinRouter.getSnapshot("https://live.douyin.com/998877");
    const routeRef = { current: recommendRoute };

    const fr = createFeatureRuntime({
      name: "test-diff",
      settingsAdapter: mock.adapter,
      getRouteSnapshot: () => routeRef.current,
    });

    const log = [];
    fr.batch(() => {
      fr.register(
        defineMenuFeature({
          id: "full-screen",
          scope: "route",
          keys: "fullScreen",
          matchRoute: isDouYinNonLiveIndexRoute,
          mount: ({ value }) => {
            log.push(`mount:fs:${value}`);
            return () => log.push(`unmount:fs:${value}`);
          },
        })
      );
      fr.register({
        id: "choose-quality",
        scope: "route",
        settings: ["chooseVideoDefinition"],
        matchRoute: isDouYinNonLiveIndexRoute,
        remountOnRouteChange: true,
        resolveStateKey: ({ settings }) => String(settings.get("chooseVideoDefinition", -2)),
        mount: ({ settings, signal }) => {
          const mode = settings.get("chooseVideoDefinition", -2);
          log.push(`mount:q:${mode}`);
          signal.addEventListener("abort", () => log.push(`abort:q:${mode}`), { once: true });
          return () => log.push(`unmount:q:${mode}`);
        },
      });
      fr.register(
        defineActionFeature({
          id: "live-only",
          scope: "route",
          matchRoute: isDouYinActiveLiveRoute,
          mount: () => {
            log.push("mount:live");
            return () => log.push("unmount:live");
          },
        })
      );
    });

    assert.deepEqual(log, ["mount:fs:mouseEnterShow", "mount:q:-2"]);

    // Change setting value -> strict unmount-old then mount-new ordering
    log.length = 0;
    mock.setValue("fullScreen", "bottomInfoWrap-rightToolBar");
    assert.deepEqual(log, ["unmount:fs:mouseEnterShow", "mount:fs:bottomInfoWrap-rightToolBar"]);

    // Recommend -> Video: full-screen survives (zero flicker), choose-quality aborts & remounts
    log.length = 0;
    routeRef.current = videoRoute;
    fr.prepareRouteTransition(videoRoute, recommendRoute.href);
    assert.deepEqual(log, ["abort:q:-2", "unmount:q:-2"]);
    fr.commitRouteTransition(videoRoute, recommendRoute.href);
    assert.deepEqual(log, ["abort:q:-2", "unmount:q:-2", "mount:q:-2"]);

    // Video -> Live: all non-live features unmount in prepare, live mounts in commit
    log.length = 0;
    routeRef.current = liveRoute;
    fr.prepareRouteTransition(liveRoute, videoRoute.href);
    assert.deepEqual(log, ["abort:q:-2", "unmount:q:-2", "unmount:fs:bottomInfoWrap-rightToolBar"]);
    fr.commitRouteTransition(liveRoute, videoRoute.href);
    assert.deepEqual(log, ["abort:q:-2", "unmount:q:-2", "unmount:fs:bottomInfoWrap-rightToolBar", "mount:live"]);
    fr.dispose();
  });

  it("handles 3-state search override cleanly across route transitions and setting updates", () => {
    const mock = createMockSettingsAdapter({
      autoEnterElementFullScreen: true,
      "search-autoEnterElementFullScreen": 0, // force off on search
    });
    const recommendRoute = DouYinRouter.getSnapshot("https://www.douyin.com/?recommend=1");
    const searchRoute = DouYinRouter.getSnapshot("https://www.douyin.com/search/test");
    const routeRef = { current: recommendRoute };
    const fr = createFeatureRuntime({
      name: "test-3state",
      settingsAdapter: mock.adapter,
      getRouteSnapshot: () => routeRef.current,
    });

    let activeCount = 0;
    fr.register(
      defineMenuFeature({
        id: "auto-fullscreen",
        scope: "route",
        keys: ["autoEnterElementFullScreen", "search-autoEnterElementFullScreen"],
        matchRoute: isDouYinNonLiveIndexRoute,
        remountOnRouteChange: true,
        trackValues: false,
        isEnabled: ({ route, settings }) => {
          const mainValue = settings.isEnabled("autoEnterElementFullScreen");
          const childValue = settings.get("search-autoEnterElementFullScreen");
          if (route.isSearch && mainValue) {
            if (childValue == 1) return true;
            if (childValue == 0) return false;
          }
          return mainValue;
        },
        mount: () => {
          activeCount++;
          return () => {
            activeCount--;
          };
        },
      })
    );

    assert.equal(activeCount, 1);

    // Entering Search with childValue === 0 disables it
    routeRef.current = searchRoute;
    fr.reconcileRoute(searchRoute, recommendRoute.href);
    assert.equal(activeCount, 0);

    // Switching childValue to 1 on Search immediately enables it
    mock.setValue("search-autoEnterElementFullScreen", 1);
    assert.equal(activeCount, 1);

    // Disabling main toggle turns it off even when childValue === 1
    mock.setValue("autoEnterElementFullScreen", false);
    assert.equal(activeCount, 0);
    fr.dispose();
  });

  it("cancels pending waitDomReady mounts on route change or toggle-off and never mounts late", () => {
    const mock = createMockSettingsAdapter({ enableLate: true });
    let pendingReadyCallback = null;
    let cancelReadyCount = 0;
    const recommendRoute = DouYinRouter.getSnapshot("https://www.douyin.com/?recommend=1");
    const liveRoute = DouYinRouter.getSnapshot("https://live.douyin.com/123");
    const routeRef = { current: recommendRoute };

    const fr = createFeatureRuntime({
      name: "test-dom-ready",
      settingsAdapter: mock.adapter,
      getRouteSnapshot: () => routeRef.current,
      waitDomReady: (_signal, onReady) => {
        pendingReadyCallback = onReady;
        return () => {
          cancelReadyCount++;
        };
      },
    });

    let mountCount = 0;
    fr.register(
      defineMenuFeature({
        id: "late-feature",
        scope: "route",
        keys: "enableLate",
        matchRoute: isDouYinNonLiveIndexRoute,
        waitDomReady: true,
        trackValues: false,
        mount: () => {
          mountCount++;
        },
      })
    );

    assert.equal(mountCount, 0);
    assert.equal(fr.getDiagnostics()[0].waitingDomReady, true);

    // Leave route before DOM ready fires -> cancel hook runs and late DOM ready does nothing
    routeRef.current = liveRoute;
    fr.reconcileRoute(liveRoute, recommendRoute.href);
    assert.equal(cancelReadyCount, 1);
    assert.equal(fr.getDiagnostics()[0].waitingDomReady, false);

    pendingReadyCallback?.();
    assert.equal(mountCount, 0, "stale DOMContentLoaded callback must not mount after route change");

    // Return to recommend route -> waits again, then DOM ready fires while active -> mounts once
    routeRef.current = recommendRoute;
    fr.reconcileRoute(recommendRoute, liveRoute.href);
    assert.equal(mountCount, 0);
    pendingReadyCallback?.();
    assert.equal(mountCount, 1);
    fr.dispose();
  });

  it("tears down late-resolving async mount resources after unmount", async () => {
    const mock = createMockSettingsAdapter({ asyncFeat: true });
    const fr = createFeatureRuntime({
      name: "test-async-mount",
      settingsAdapter: mock.adapter,
    });

    let resolveMount;
    let leakedCleanupCalls = 0;
    let signalAborted = false;

    fr.register(
      defineMenuFeature({
        id: "async-feat",
        scope: "global",
        keys: "asyncFeat",
        trackValues: false,
        mount: ({ signal }) => {
          signal.addEventListener("abort", () => {
            signalAborted = true;
          });
          return new Promise((resolve) => {
            resolveMount = resolve;
          });
        },
      })
    );

    // Turn off setting before async mount resolves
    mock.setValue("asyncFeat", false);
    assert.equal(signalAborted, true);

    resolveMount(() => {
      leakedCleanupCalls++;
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(leakedCleanupCalls, 1, "stale async mount result must be cleaned up immediately");
    fr.dispose();
  });

  it("isolates throwing features, enforces mount/unmount order, and rolls back adopted cleanups", () => {
    const mock = createMockSettingsAdapter({});
    const fr = createFeatureRuntime({
      name: "test-order-and-errors",
      settingsAdapter: mock.adapter,
    });

    const orderLog = [];
    let rolledBack = 0;

    fr.batch(() => {
      fr.register(
        defineActionFeature({
          id: "late-hook",
          scope: "global",
          order: 1000,
          mount: () => {
            orderLog.push("mount:1000");
            return () => orderLog.push("unmount:1000");
          },
        })
      );
      fr.register(
        defineActionFeature({
          id: "broken-mid",
          scope: "global",
          order: 0,
          mount: (ctx) => {
            ctx.onCleanup(() => {
              rolledBack++;
            });
            throw new Error("boom in mount");
          },
        })
      );
      fr.register(
        defineActionFeature({
          id: "early-css",
          scope: "global",
          order: -100,
          mount: () => {
            orderLog.push("mount:-100");
            return () => orderLog.push("unmount:-100");
          },
        })
      );
    });

    assert.deepEqual(orderLog, ["mount:-100", "mount:1000"]);
    assert.equal(rolledBack, 1, "already-registered cleanups on a throwing mount must roll back");
    const brokenDiag = fr.getDiagnostics().find((d) => d.id === "broken-mid");
    assert.equal(brokenDiag.active, false);
    assert.ok(brokenDiag.lastError instanceof Error);

    // Dispose runs unmounts in reverse LIFO order
    orderLog.length = 0;
    fr.dispose();
    assert.deepEqual(orderLog, ["unmount:1000", "unmount:-100"]);
  });

  it("does not double-reconcile on batch+start, does not permanently pin start route, and skips Phase-1 replaced entries", () => {
    const mock = createMockSettingsAdapter({ toggle: true, swap: "a" });
    const originalHref = globalThis.location.href;
    const initialHref = "https://www.douyin.com/?recommend=1";
    const searchHref = "https://www.douyin.com/search/test";
    const ucenterHref = "https://live.douyin.com/ucenter/123";
    globalThis.location.href = initialHref;
    DouYinRouter.refreshSnapshot(initialHref);

    const fr = createFeatureRuntime({
      name: "test-route-override-and-replace",
      settingsAdapter: mock.adapter,
    });

    let startMountCount = 0;
    let replacedOldMounted = 0;
    let replacedNewMounted = 0;

    fr.batch(() => {
      fr.start({ route: DouYinRouter.getSnapshot(initialHref), beforeUrl: null });
      fr.register(
        defineMenuFeature({
          id: "search-only",
          scope: "route",
          keys: "toggle",
          matchRoute: (route) => route.isSearch,
          trackValues: false,
          mount: () => {
            startMountCount++;
          },
        })
      );
      fr.register(
        defineMenuFeature({
          id: "phase1-replacer",
          scope: "global",
          order: 10,
          keys: "swap",
          mount: () => {
            return () => {
              fr.unregister("phase2-target");
              fr.register(
                defineActionFeature({
                  id: "phase2-target",
                  scope: "global",
                  order: 20,
                  mount: () => {
                    replacedNewMounted++;
                  },
                })
              );
            };
          },
        })
      );
      fr.register(
        defineMenuFeature({
          id: "phase2-target",
          scope: "global",
          order: 20,
          keys: "swap",
          mount: () => {
            replacedOldMounted++;
          },
        })
      );
    });

    assert.equal(startMountCount, 0);
    assert.equal(replacedOldMounted, 1);

    // Updating browser location after start() must NOT read a stale pinnedRoute
    globalThis.location.href = searchHref;
    DouYinRouter.refreshSnapshot(searchHref);
    mock.setValue("toggle", false);
    mock.setValue("toggle", true);
    assert.equal(startMountCount, 1, "start({ route }) must release route override once started");

    // prepareRouteTransition without commitRouteTransition (e.g. unsupported route) must not stick route override
    fr.prepareRouteTransition(DouYinRouter.getSnapshot(ucenterHref), searchHref);
    assert.equal(fr.getCurrentRoute().href, searchHref);

    // Phase 1 cleanup replacing another entry must prevent Phase 2 from mounting the stale replaced entry
    mock.setValue("swap", "b");
    assert.equal(replacedOldMounted, 1, "stale replaced entry must not remount in Phase 2");
    assert.equal(replacedNewMounted, 1, "replacement entry mounts cleanly");

    // Verify sub-route variant key and mutually exclusive route flags
    assert.equal(
      getDouYinVideoSubRouteVariant(DouYinRouter.getSnapshot("https://www.douyin.com/?recommend=1")),
      "default"
    );
    assert.equal(
      getDouYinVideoSubRouteVariant(DouYinRouter.getSnapshot("https://www.douyin.com/search/abc")),
      "search-discover"
    );
    assert.equal(getDouYinVideoSubRouteVariant(DouYinRouter.getSnapshot("https://www.douyin.com/video/123")), "video");
    assert.equal(getDouYinVideoSubRouteVariant(DouYinRouter.getSnapshot("https://www.douyin.com/note/456")), "note");
    assert.equal(getDouYinVideoSubRouteVariant(DouYinRouter.getSnapshot("https://www.douyin.com/hot")), "jingxuan-hot");

    const userSearch = DouYinRouter.getSnapshot("https://www.douyin.com/user/123/search/hello");
    assert.equal(userSearch.isSearch, true);
    assert.equal(userSearch.isUser && !userSearch.isSearch, false);

    const followLive = DouYinRouter.getSnapshot("https://www.douyin.com/follow/live/999");
    assert.equal(followLive.isLive, true);
    assert.equal(followLive.isFollow && !followLive.isLive, false);

    globalThis.location.href = originalHref;
    DouYinRouter.refreshSnapshot(originalHref);
    fr.dispose();
  });
});

describe("Static architecture guards after FeatureRuntime migration", () => {
  it("has zero Panel.exec* / onceExec / deleteExecMenuOnce / DOMUtils.onReady calls left in src/", () => {
    const tsFiles = walkTsFiles(srcRootDir);
    const forbiddenPanelCall =
      /\bPanel\.(execMenuOnce|execMenu|exec|execMoreMenuOnce|onceExec|deleteExecMenuOnce|deleteOnceExec|addUrlChangeWithExecMenuOnceListener)\s*\(/;
    const forbiddenOnReadyCall = /\bDOMUtils\.onReady\s*\(/;

    const violations = [];
    for (const file of tsFiles) {
      const code = stripComments(fs.readFileSync(file, "utf8"));
      const rel = path.relative(srcRootDir, file);
      if (forbiddenPanelCall.test(code)) {
        violations.push(`${rel}: forbidden Panel exec/once call`);
      }
      if (forbiddenOnReadyCall.test(code)) {
        violations.push(`${rel}: forbidden DOMUtils.onReady call`);
      }
    }
    assert.deepEqual(violations, [], `Found unmigrated Panel/onReady calls:\n${violations.join("\n")}`);
  });

  it("keeps src/runtime/ free of runtime circular dependencies", () => {
    const runtimeDir = path.join(srcRootDir, "runtime");
    const files = walkTsFiles(runtimeDir);
    for (const file of files) {
      const code = stripComments(fs.readFileSync(file, "utf8"));
      assert.equal(
        /from\s+["']@\/(main|hook|account|m-main)\//.test(code),
        false,
        `${path.relative(srcRootDir, file)} must not import feature modules`
      );
    }
  });
});

for (const list of [false, true])
  it("精简 B4 DOM 等待取消、成功和空列表超时 " + list, async (t) => {
    const { waitNodeWithSignal, waitNodeListWithSignal } = await runtime.load("/src/runtime/FeatureRuntime.ts");
    const wait = list ? waitNodeListWithSignal : waitNodeWithSignal;
    const old = globalThis.MutationObserver;
    t.after(() => {
      globalThis.MutationObserver = old;
    });
    let cb,
      closed = 0,
      items = [];
    const root = { querySelector: () => items[0] ?? null, querySelectorAll: () => items };
    globalThis.MutationObserver = class {
      constructor(fn) {
        cb = fn;
      }
      observe(r) {
        assert.equal(r, root);
      }
      disconnect() {
        closed++;
      }
    };
    const ctrl = new AbortController();
    const first = wait(".item", { root, signal: ctrl.signal });
    ctrl.abort();
    assert.equal(await first, null);
    assert.equal(await wait(".item", { root, timeoutMs: 1 }), null);
    const last = wait(".item", { root });
    items = [{ id: "x" }, { id: "y" }];
    cb();
    assert.deepEqual(await last, list ? items : items[0]);
    assert.equal(closed, 3);
  });
