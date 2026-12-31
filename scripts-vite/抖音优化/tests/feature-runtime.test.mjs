import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals, setTestLocation } from "./helpers/testRuntime.mjs";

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
  it("keeps only the latest portal room and skips duplicate URL events even during a transition", async (t) => {
    const { DouYin } = await runtime.load("/src/main/DouYin.ts");
    const { DOMUtils } = await runtime.load("/src/env.ts");
    const { Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts");
    const { douYinFeatureRuntime: fr } = await runtime.load("/src/runtime/FeatureRuntime.ts");
    const { DouYinRouterChangeData: history } = await runtime.load("/src/main/DouYinRouterChangeData.ts");
    const original = { ...history };
    const initial = location.href;
    const profile = "https://www.douyin.com/user/self";
    const room = profile + "?live_web_rid=1";
    const other = profile + "?live_web_rid=2";
    setTestLocation(profile);
    history.currentURL = profile;
    const events = new EventTarget();
    t.mock.method(DOMUtils, "on", (target, name, callback) => {
      events.addEventListener(name, callback);
      return { off: () => events.removeEventListener(name, callback) };
    });
    const navigation = new EventTarget();
    const originalNavigation = window.navigation;
    window.navigation = navigation;
    const owner = { ...DouYin, __featuresRegistered: true };
    const visit = (href) => {
      setTestLocation(href);
      events.dispatchEvent(new Event("wb_url_change"));
    };
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    const mounts = [];
    const stop = fr.registerMany(
      [
        ["live", isDouYinActiveLiveRoute],
        ["video", isDouYinNonLiveIndexRoute],
      ].map(([id, matchRoute]) =>
        defineActionFeature({
          id,
          scope: "route-instance",
          matchRoute,
          mount: ({ signal }) => {
            mounts.push({ id, signal });
          },
        })
      )
    );
    fr.start();
    const pending = Promise.withResolvers();
    const changes = [];
    const listener = Panel.addUrlChangeWithExecMenuOnceListener("portal-test", (change) => {
      changes.push(change);
      if (changes.length === 1) return pending.promise;
    });
    const [off] = owner.listenRouterChange();
    off();
    let [release] = owner.listenRouterChange();
    try {
      visit(profile);
      await flush();
      assert.equal(changes.length, 0);
      assert.deepEqual(
        mounts.map((x) => x.id),
        ["video"]
      );
      visit(room);
      await flush();
      visit(room);
      await flush();
      assert.equal(changes.length, 1);
      assert.equal(changes[0].signal.aborted, false);
      assert.equal(history.beforeURL, profile);
      assert.equal(mounts[0].signal.aborted, true);
      visit(other);
      await flush();
      pending.resolve();
      await flush();
      assert.deepEqual(
        changes.map((x) => x.generation),
        [1, 2]
      );
      assert.equal(changes[0].signal.aborted, true);
      assert.deepEqual(
        mounts.map((x) => x.id),
        ["video", "live"]
      );
      for (const href of [room, profile, other, profile, profile + "#posts"]) {
        visit(href);
        await flush();
        assert.equal(mounts.at(-2).signal.aborted, true);
        assert.equal(mounts.at(-1).signal.aborted, false);
      }
      assert.deepEqual(
        mounts.map((x) => x.id),
        ["video", "live", "live", "video", "live", "video", "video"]
      );
      assert.equal(changes.length, 7);

      // 停用监听时 B 仍在等待回调，重启后必须补齐未提交的当前页。
      visit(room);
      release();
      [release] = owner.listenRouterChange();
      visit(room);
      await flush();
      assert.deepEqual(
        mounts.slice(7).map((x) => x.id),
        ["live"]
      );
      assert.equal(history.beforeURL, profile + "#posts");
      release();
      [release] = owner.listenRouterChange();
      visit(room);
      await flush();
      assert.equal(mounts.length, 8);

      // 历史前进重开直播后，站点返回按钮可能只触发 popstate。
      setTestLocation(profile);
      events.dispatchEvent(new Event("popstate"));
      await flush();
      assert.equal(mounts.at(-1).id, "video");
      assert.equal(mounts.at(-2).signal.aborted, true);
      visit(profile);
      await flush();
      assert.equal(mounts.length, 9);

      // 页面刚加载时，首次打开及换房可能只有浏览器 Navigation API 的通知。
      for (const href of [room, other]) {
        setTestLocation(href);
        navigation.dispatchEvent(new Event("currententrychange"));
        await flush();
        assert.equal(mounts.at(-1).id, "live");
        assert.equal(history.currentURL, href);
        assert.equal(mounts.at(-2).signal.aborted, true);
        visit(href);
        events.dispatchEvent(new Event("popstate"));
        await flush();
      }
      assert.equal(mounts.length, 11);
      release();
      setTestLocation(profile);
      events.dispatchEvent(new Event("popstate"));
      navigation.dispatchEvent(new Event("currententrychange"));
      await flush();
      assert.equal(mounts.length, 11);

      // 监听关闭期间跨页，重新启用时应直接追上当前地址，不能依赖下一次导航。
      for (const [from, to, id] of [
        [other, profile, "video"],
        [profile, room, "live"],
      ]) {
        const previous = mounts.at(-1);
        const count = changes.length;
        visit(to);
        assert.equal(previous.signal.aborted, false);
        [release] = owner.listenRouterChange();
        await flush();
        assert.equal(mounts.at(-1).id, id);
        assert.equal(previous.signal.aborted, true);
        assert.equal(history.beforeURL, from);
        assert.equal(history.currentURL, to);
        visit(to);
        await flush();
        assert.equal(changes.length, count + 1);
        release();
      }
      assert.equal(mounts.length, 13);

      [release] = owner.listenRouterChange();
      visit("https://live.douyin.com/ucenter/123");
      await flush();
      const completed = changes.length;
      release();
      [release] = owner.listenRouterChange();
      await flush();
      assert.equal(changes.length, completed, "已跳过的路由同址重启不得再次派发");
      assert.equal(fr.isRoutePending(), false);
      visit(profile);
      await flush();
      assert.equal(mounts.at(-1).id, "video");
      assert.equal(mounts.at(-1).signal.aborted, false);
    } finally {
      pending.resolve();
      release();
      listener.off();
      stop();
      if (originalNavigation === undefined) delete window.navigation;
      else window.navigation = originalNavigation;
      Object.assign(history, original);
      setTestLocation(initial);
      DouYinRouter.refreshSnapshot();
    }
  });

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

it("keeps optional collection and navigation controls off and respects route and shield overrides", async (t) => {
  const { BlockLeftNavigator } = await runtime.load("/src/main/block-frame/blockLeftNavigator.ts");
  const { DouYinUser } = await runtime.load("/src/main/user/DouYinUser.ts");
  const { douYinFeatureRuntime } = await runtime.load("/src/runtime/FeatureRuntime.ts");
  const { PanelUserConfig } = await runtime.load("/src/setting/view/user.ts");
  const { PanelGeneralConfig } = await runtime.load("/src/setting/view/general.ts");
  const { ATTRIBUTE_DEFAULT_VALUE, ATTRIBUTE_KEY } = await runtime.load("@components/setting/panel-config");
  const collapse = "dy-left-navigator-collapse",
    music = "dy-user-music-download",
    hide = "dy-block-left-navigator";
  const defs = [];
  t.mock.method(douYinFeatureRuntime, "registerMany", (list) => defs.push(...list));
  BlockLeftNavigator.init();
  DouYinUser.init();
  const find = (node, key) =>
    node.attributes?.[ATTRIBUTE_KEY] === key ? node : node.views?.map((child) => find(child, key)).find(Boolean);
  for (const [panel, key] of [
    [PanelGeneralConfig, collapse],
    [PanelUserConfig, music],
  ]) {
    assert.equal(find(panel, key).attributes[ATTRIBUTE_DEFAULT_VALUE], false);
  }
  const page = "https://www.douyin.com/user/self?showTab=favorite_collection&showSubTab=music";
  let route = DouYinRouter.getSnapshot(page);
  const mock = createMockSettingsAdapter({ shieldLeftNavigator: false, "search-shieldLeftNavigator": -1 });
  const fr = createFeatureRuntime({
    settingsAdapter: mock.adapter,
    getRouteSnapshot: () => route,
    waitDomReady: (_, ready) => {
      ready();
      return () => {};
    },
  });
  const active = new Set();
  const check = (...ids) => assert.deepEqual([...active].sort(), ids.sort());
  const visit = (href) => {
    const last = route.href;
    route = DouYinRouter.getSnapshot(href);
    fr.reconcileRoute(route, last);
  };
  const features = defs.filter((d) => [collapse, music, hide].includes(d.id));
  assert.equal(features.length, 3);
  fr.registerMany(
    features.map((d) => ({
      ...d,
      mount: () => {
        assert.equal(active.has(d.id), false);
        active.add(d.id);
        return () => active.delete(d.id);
      },
    }))
  );
  check();
  mock.setValue(music, true);
  check(music);
  mock.setValue(collapse, true);
  check(music, collapse);
  visit(page.replace("music", "video"));
  check(collapse);
  visit("https://www.douyin.com/?recommend=1");
  check(collapse);
  mock.setValue("shieldLeftNavigator", true);
  check(hide);
  mock.setValue(collapse, false);
  check(hide);
  mock.setValue(collapse, true);
  check(hide);
  visit("https://www.douyin.com/search/test");
  check(hide);
  mock.setValue("search-shieldLeftNavigator", 0);
  check(collapse);
  mock.setValue("search-shieldLeftNavigator", 1);
  check(hide);
  mock.setValue("shieldLeftNavigator", false);
  check(hide);
  mock.setValue("search-shieldLeftNavigator", -1);
  check(collapse);
  mock.setValue("mobileMode", true);
  check();
  mock.setValue("mobileMode", false);
  check(collapse);
  visit("https://live.douyin.com/1");
  check();
  visit(page + "&live_web_rid=1");
  check();
  visit(page);
  check(collapse, music);
  mock.setValue(music, false);
  check(collapse);
  fr.dispose();
  check();
  assert.equal(mock.getStats().activeListeners, 0);
});

describe("FeatureRuntime 交接与重入", () => {
  it("末次释放中重新注册同名功能，保留新租期及其设置订阅", () => {
    const mock = createMockSettingsAdapter({ enabled: true });
    const fr = createFeatureRuntime({ settingsAdapter: mock.adapter });
    const active = [];
    const replacement = defineMenuFeature({
      id: "same",
      keys: "enabled",
      mount: ({ signal }) => {
        active.push(signal);
      },
    });
    const release = fr.register({
      ...replacement,
      mount: () => () => fr.register(replacement),
    });
    release();
    release();
    assert.deepEqual(fr.getActiveIds(), ["same"]);
    assert.equal(mock.getStats().activeListeners, 1);
    mock.setValue("enabled", false);
    assert.equal(active[0].aborted, true);
    fr.dispose();
    assert.equal(mock.getStats().activeListeners, 0);
  });

  it("清理阶段直接替换定义时，禁止用旧的启用条件挂载新功能", () => {
    const mock = createMockSettingsAdapter({ swap: "a", enabled: false });
    const fr = createFeatureRuntime({ settingsAdapter: mock.adapter });
    const events = [];
    fr.registerMany([
      defineMenuFeature({
        id: "replace",
        order: 1,
        keys: "swap",
        mount: () => () =>
          fr.register(
            defineMenuFeature({
              id: "target",
              keys: "enabled",
              mount: () => events.push("new"),
            }),
            { replace: true }
          ),
      }),
      defineMenuFeature({ id: "target", keys: "swap", mount: () => events.push("old") }),
    ]);
    mock.setValue("swap", "b");
    assert.deepEqual(events, ["old"]);
    mock.setValue("enabled", true);
    assert.deepEqual(events, ["old", "new"]);
    fr.dispose();
    assert.equal(mock.getStats().activeListeners, 0);
  });

  it("清理时写回设置不提前重挂路由实例，批量提交仅通知仍存活的原实例", () => {
    const mock = createMockSettingsAdapter({ mode: "a" });
    const fr = createFeatureRuntime({ settingsAdapter: mock.adapter });
    const events = [];
    const next = DouYinRouter.getSnapshot("https://www.douyin.com/video/1");
    fr.registerMany([
      defineMenuFeature({
        id: "once",
        keys: "mode",
        scope: "route-instance",
        mount: ({ value, route }) => {
          events.push(["mount", value, route.href]);
          return () => mock.setValue("mode", "b");
        },
      }),
      defineMenuFeature({
        id: "changed",
        keys: "mode",
        mount: ({ onRouteChange, value }) => onRouteChange(() => events.push(["changed", value])),
      }),
      defineActionFeature({
        id: "survivor",
        mount: ({ onRouteChange }) => onRouteChange((route) => events.push(["survivor", route.href])),
      }),
    ]);
    events.length = 0;
    fr.prepareRouteTransition(next);
    assert.deepEqual(events, []);
    fr.batch(() => {
      fr.commitRouteTransition(next);
      assert.deepEqual(events, []);
    });
    assert.deepEqual(events, [
      ["mount", "b", next.href],
      ["survivor", next.href],
    ]);
    fr.dispose();
  });

  it("嵌套导航中止上一轮通知，已取消订阅的回调不再派发", () => {
    const fr = createFeatureRuntime();
    const a = DouYinRouter.getSnapshot("https://www.douyin.com/search/a");
    const b = DouYinRouter.getSnapshot("https://www.douyin.com/user/b");
    const seen = [];
    fr.register(
      defineActionFeature({
        id: "survivor",
        mount: ({ onRouteChange }) => {
          onRouteChange((route) => {
            off();
            if (route === a) fr.reconcileRoute(b);
          });
          const off = onRouteChange(() => seen.push("removed"));
          onRouteChange((route) => seen.push(route.href));
        },
      })
    );
    fr.reconcileRoute(a);
    assert.deepEqual(seen, [b.href]);
    fr.dispose();
  });

  it("DOM 就绪钩子重复触发只挂一次，过期同步异常不撤销新实例", () => {
    let ready;
    const fr = createFeatureRuntime({
      waitDomReady: (_, cb) => {
        ready = cb;
      },
    });
    let mounts = 0;
    let signal;
    fr.register(
      defineActionFeature({
        id: "late",
        waitDomReady: true,
        mount() {
          mounts++;
          fr.register(
            defineActionFeature({
              id: "late",
              mount(ctx) {
                signal = ctx.signal;
              },
            }),
            { replace: true }
          );
          throw new Error("旧挂载失败");
        },
      })
    );
    ready();
    ready();
    assert.equal(mounts, 1);
    assert.deepEqual(fr.getActiveIds(), ["late"]);
    assert.equal(fr.getDiagnostics()[0].lastError, undefined);
    fr.dispose();
    assert.equal(signal.aborted, true);
  });

  it("全量释放中写回设置不能复活已清理的功能", () => {
    const mock = createMockSettingsAdapter({ mode: "a" });
    const fr = createFeatureRuntime({ settingsAdapter: mock.adapter });
    const signals = [];
    fr.register(
      defineMenuFeature({
        id: "disposing",
        keys: "mode",
        mount: ({ signal }) => {
          signals.push(signal);
          return () => mock.setValue("mode", "b");
        },
      })
    );
    fr.dispose();
    assert.equal(signals.length, 1);
    assert.equal(signals[0].aborted, true);
    assert.equal(mock.getStats().activeListeners, 0);
  });
});

it("作用域清理只抑制旧注册的设置写回，清理期间同名接管立即生效", () => {
  const mock = createMockSettingsAdapter({ mode: "old" });
  const fr = createFeatureRuntime({ settingsAdapter: mock.adapter });
  const events = [];
  const next = defineActionFeature({
    id: "owner",
    scope: "global",
    mount() {
      events.push("global");
      return () => events.push("release-global");
    },
  });
  const old = fr.register(
    defineMenuFeature({
      id: "owner",
      keys: "mode",
      mount: () => () => fr.register(next, { replace: true }),
    })
  );
  fr.register(
    defineMenuFeature({
      id: "writer",
      keys: "mode",
      mount: () => () => mock.setValue("mode", "changed"),
    })
  );
  fr.cleanupScope("route");
  old();
  assert.deepEqual(fr.getActiveIds(), ["owner"]);
  assert.deepEqual(events, ["global"]);
  fr.dispose();
  assert.deepEqual(events, ["global", "release-global"]);
});
