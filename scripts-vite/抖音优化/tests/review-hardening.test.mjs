import assert from "node:assert/strict";
import { Worker as NodeWorker } from "node:worker_threads";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals, setTestLocation } from "./helpers/testRuntime.mjs";

ensureBrowserGlobals("https://www.douyin.com/?recommend=1");

let runtime;
let createFeatureRuntime;
let waitNodeWithSignal;
let DouYinRouter;
let createRouteTransitionCoordinator;
let AwemeStore;
let createAwemeStoreLegacyAdapter;
let AwemeInfoTransformer;
let FilterRuleEngine;
let detectUnsafeRegexPattern;
let getFilterRuleCostRank;
let computeRuleContentHash;
let resolveRuleTrustLevel;
let applyImportedFunctionRulePolicy;
let validateImportRules;
let DouYinVideoFilterBase;
let DouYinVideoFilterState;
let registerNetworkAwemeConsumer;
let registerVideoFilterNetworkHook;
let DouYinPlayerRuntime;
let douYinPlayerRuntime;
let PlayerControlExtensionRegistry;
let PLAYER_EXTENSION_SLOT_ATTR;
let ViewportMetaManager;
let MANAGED_VIEWPORT_META_ATTR;
let MANAGED_VIEWPORT_CONTENT;
let DouYinMutationScheduler;
let PatchManager;
let PatchScope;
let ReactUtils;
let DOMUtils;
let utils;

const createMockSettingsAdapter = (initialValues = {}) => {
  const values = new Map(Object.entries(initialValues));
  const listeners = new Map();
  let nextId = 1;
  return {
    adapter: {
      getValue(key, defaultValue) {
        return values.has(key) ? values.get(key) : defaultValue;
      },
      getDefaultValue() {
        return undefined;
      },
      isDisabled() {
        return false;
      },
      addValueChangeListener(key, callback) {
        const id = nextId++;
        listeners.set(id, { key, callback });
        return id;
      },
      removeValueChangeListener(id) {
        listeners.delete(id);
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
  };
};

class MiniCommentNode {
  constructor(data = "") {
    this.nodeType = 8;
    this.nodeName = "#comment";
    this.data = data;
    this.parentNode = null;
    this.parentElement = null;
    this.isConnected = false;
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }
}

class MiniDomNode {
  compareDocumentPosition(other) {
    if (this === other) return 0;
    if (!this.parentElement || this.parentElement !== other.parentElement) return 1;
    const siblings = this.parentElement.children;
    return siblings.indexOf(this) < siblings.indexOf(other) ? 4 : 2;
  }

  constructor(tagName = "div", attrs = {}, classes = []) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
    this.classSet = new Set(classes);
    if (attrs.class) {
      for (const cls of String(attrs.class).split(/\s+/).filter(Boolean)) {
        this.classSet.add(cls);
      }
    }
    this.childNodes = [];
    this.parentNode = null;
    this.parentElement = null;
    this.isConnected = true;
    this.style = {};
    this.ownerDocument = null;
    this.classList = {
      add: (...list) => list.forEach((c) => this.classSet.add(c)),
      remove: (...list) => list.forEach((c) => this.classSet.delete(c)),
      contains: (c) => this.classSet.has(c),
    };
  }

  get children() {
    return this.childNodes.filter((child) => child.nodeType === 1);
  }

  get className() {
    return Array.from(this.classSet).join(" ");
  }

  set className(val) {
    this.classSet = new Set(String(val).split(/\s+/).filter(Boolean));
  }

  get id() {
    return this.attrs.get("id") ?? "";
  }

  set id(val) {
    this.attrs.set("id", String(val));
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === "class") {
      this.className = value;
    }
  }

  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  hasAttribute(name) {
    return this.attrs.has(name);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  appendChild(child) {
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    } else if (child.parentNode === this) {
      this.removeChild(child);
    }
    this.childNodes.push(child);
    child.parentNode = this;
    child.parentElement = this;
    child.isConnected = this.isConnected;
    return child;
  }

  insertBefore(newNode, refNode) {
    if (newNode.parentNode) {
      newNode.parentNode.removeChild(newNode);
    }
    if (refNode == null) {
      return this.appendChild(newNode);
    }
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) {
      return this.appendChild(newNode);
    }
    this.childNodes.splice(idx, 0, newNode);
    newNode.parentNode = this;
    newNode.parentElement = this;
    newNode.isConnected = this.isConnected;
    return newNode;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
      child.parentElement = null;
      child.isConnected = false;
    }
    return child;
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    } else {
      this.isConnected = false;
    }
  }

  contains(target) {
    if (!target) return false;
    if (target === this) return true;
    for (const child of this.childNodes) {
      if (child === target) return true;
      if (child.nodeType === 1 && child.contains(target)) return true;
    }
    return false;
  }

  matches(selector) {
    return selector
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        if (!part) return false;
        const tagMatch = part.match(/^[a-zA-Z0-9_-]+/);
        if (tagMatch && this.tagName !== tagMatch[0].toUpperCase()) {
          return false;
        }
        const classMatches = Array.from(part.matchAll(/\.([a-zA-Z0-9_-]+)/g));
        for (const m of classMatches) {
          if (!this.classSet.has(m[1])) return false;
        }
        const attrMatches = Array.from(part.matchAll(/\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]+)["']?)?\]/g));
        for (const m of attrMatches) {
          if (!this.hasAttribute(m[1])) return false;
          if (m[2] !== undefined && this.getAttribute(m[1]) !== m[2]) return false;
        }
        return true;
      });
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.nodeType === 1 && cur.matches(selector)) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (child.matches(selector)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getBoundingClientRect() {
    return { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 };
  }
}

const createMockAjaxHooker = () => {
  const callbacks = new Set();
  return {
    hook(callback) {
      callbacks.add(callback);
      return {
        remove() {
          callbacks.delete(callback);
        },
      };
    },
    async dispatch(url, responseText) {
      const request = { url, response: undefined };
      for (const callback of Array.from(callbacks)) {
        callback(request);
      }
      const response = { finalUrl: url, responseText };
      if (typeof request.response === "function") {
        await request.response(response);
      }
      return response;
    },
  };
};

const createRule = (overrides = {}) => ({
  uuid: overrides.uuid ?? `rule-${Math.random().toString(36).slice(2, 8)}`,
  enable: overrides.enable ?? true,
  name: overrides.name ?? "test-rule",
  trustLevel: overrides.trustLevel,
  provenance: overrides.provenance,
  data: {
    scope: ["all"],
    autoSendDislikeRequest: false,
    ruleName: "nickname",
    ruleValue: "blocked",
    isFunctionHandler: false,
    matchMode: "regexp",
    remarks: "",
    ...(overrides.data ?? {}),
  },
  dynamicData: overrides.dynamicData ?? [],
});

const createNetworkAweme = (id, overrides = {}) => ({
  aweme_id: id,
  desc: overrides.desc ?? `desc-${id}`,
  author: {
    uid: `uid-${id}`,
    sec_uid: `sec-${id}`,
    nickname: overrides.nickname ?? `author-${id}`,
    signature: "bio",
    ...(overrides.author ?? {}),
  },
  statistics: {
    digg_count: overrides.diggCount ?? 100,
    comment_count: 10,
    collect_count: 5,
    share_count: 2,
    ...(overrides.statistics ?? {}),
  },
  video: {
    duration: 15000,
    bit_rate: [
      {
        gear_name: "normal_720",
        bit_rate: 1200000,
        play_addr: {
          url_list: [`https://cdn.example.com/${id}.mp4`],
        },
      },
    ],
    ...(overrides.video ?? {}),
  },
  ...overrides,
});

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ createFeatureRuntime, waitNodeWithSignal } = await runtime.load("/src/runtime/FeatureRuntime.ts"));
  ({ DouYinRouter } = await runtime.load("/src/router/DouYinRouter.ts"));
  ({ createRouteTransitionCoordinator } = await runtime.load("/src/router/DouYinRouteCoordinator.ts"));
  ({ AwemeStore, createAwemeStoreLegacyAdapter } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ AwemeInfoTransformer } = await runtime.load("/src/main/video/filter/AwemeInfoTransformer.ts"));
  ({ FilterRuleEngine, detectUnsafeRegexPattern, getFilterRuleCostRank } = await runtime.load(
    "/src/main/video/filter/FilterRuleEngine.ts"
  ));
  ({ computeRuleContentHash, resolveRuleTrustLevel } = await runtime.load(
    "/src/main/video/filter/FilterRuleSandbox.ts"
  ));
  ({ applyImportedFunctionRulePolicy, validateImportRules } = await runtime.load(
    "/src/main/video/filter/FilterRuleRepository.ts"
  ));
  ({ DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts"));
  ({ DouYinVideoFilterState } = await runtime.load("/src/main/video/filter/DouYinVideoFilterState.ts"));
  ({ registerNetworkAwemeConsumer, registerVideoFilterNetworkHook } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterNetwork.ts"
  ));
  ({ DouYinPlayerRuntime, douYinPlayerRuntime } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts"));
  ({ PlayerControlExtensionRegistry, PLAYER_EXTENSION_SLOT_ATTR } = await runtime.load(
    "/src/main/video/player/PlayerControlExtensionRegistry.ts"
  ));
  ({ ViewportMetaManager, MANAGED_VIEWPORT_META_ATTR, MANAGED_VIEWPORT_CONTENT } = await runtime.load(
    "/src/utils/ViewportMetaManager.ts"
  ));
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ PatchManager, PatchScope } = await runtime.load("/src/utils/PatchScope.ts"));
  ({ ReactUtils } = await runtime.load("@components/utils/ReactUtils"));
  ({ DOMUtils, utils } = await runtime.load("/src/env.ts"));
});

after(async () => {
  await runtime?.close();
});

describe("Review Hardening Regression Suite (12 Core Scenarios)", () => {
  it("1. FeatureRuntime duplicate registration uses lease tokens, enforces strict mode, and exposes live route contract + abortable waitNodeWithSignal", async () => {
    setTestLocation("https://www.douyin.com/?recommend=1");
    const mockSettings = createMockSettingsAdapter({});
    const rt = createFeatureRuntime({
      settingsAdapter: mockSettings.adapter,
      getRouteSnapshot: () => DouYinRouter.getSnapshot(),
      autoStart: true,
    });

    let mountCount = 0;
    let unmountCount = 0;
    const defA = {
      id: "dup-x",
      scope: "global",
      resolveStateKey: () => "enabled",
      mount: () => {
        mountCount++;
        return () => {
          unmountCount++;
        };
      },
    };
    const defB = {
      id: "dup-x",
      scope: "global",
      resolveStateKey: () => "enabled",
      mount: () => {
        mountCount += 100;
      },
    };

    const releaseA = rt.register(defA);
    const releaseB = rt.register(defB);
    assert.equal(mountCount, 1);
    assert.equal(rt.getDiagnostics().find((d) => d.id === "dup-x")?.leaseCount, 2);

    // Releasing B's non-owning lease must NOT unmount A's running feature.
    releaseB();
    assert.equal(unmountCount, 0);
    assert.equal(rt.has("dup-x"), true);
    assert.equal(rt.getDiagnostics().find((d) => d.id === "dup-x")?.leaseCount, 1);

    // Releasing A's lease drops the last token and unmounts cleanly.
    releaseA();
    assert.equal(unmountCount, 1);
    assert.equal(rt.has("dup-x"), false);

    // strictDuplicateCheck throws on conflicting definition for the same active ID.
    const strictRt = createFeatureRuntime({
      settingsAdapter: mockSettings.adapter,
      getRouteSnapshot: () => DouYinRouter.getSnapshot(),
      strictDuplicateCheck: true,
    });
    const relStrict = strictRt.register(defA);
    assert.throws(() => strictRt.register(defB), /duplicate|Duplicate|different definition/i);
    relStrict();
    strictRt.dispose();

    // Scope split: route-family survives Recommend -> Video with live getRoute()/onRouteChange(),
    // while route-instance remounts on every URL transition.
    const seenRouteUrls = [];
    let familyMounts = 0;
    let instanceMounts = 0;
    let capturedGetRoute;
    rt.register({
      id: "family-live-route",
      scope: "route-family",
      matchRoute: (r) => r.isRecommend || r.isVideo,
      resolveStateKey: () => "enabled",
      mount: (ctx) => {
        familyMounts++;
        capturedGetRoute = ctx.getRoute;
        const off = ctx.onRouteChange((next) => {
          seenRouteUrls.push(next.href);
        });
        return off;
      },
    });
    rt.register({
      id: "instance-remount",
      scope: "route-instance",
      matchRoute: (r) => r.isRecommend || r.isVideo,
      resolveStateKey: () => "enabled",
      mount: () => {
        instanceMounts++;
      },
    });
    assert.equal(familyMounts, 1);
    assert.equal(instanceMounts, 1);

    setTestLocation("https://www.douyin.com/video/7400000001");
    const nextRoute = DouYinRouter.getSnapshot();
    rt.prepareRouteTransition(nextRoute, "https://www.douyin.com/?recommend=1");
    rt.commitRouteTransition(nextRoute, "https://www.douyin.com/?recommend=1");
    assert.equal(familyMounts, 1);
    assert.equal(instanceMounts, 2);
    assert.equal(capturedGetRoute().href, "https://www.douyin.com/video/7400000001");
    assert.deepEqual(seenRouteUrls, ["https://www.douyin.com/video/7400000001"]);

    // Coordinator supports single-invocation abortOldRoute without double cleanup.
    let abortCalls = 0;
    let finalizeCalls = 0;
    let initCalls = 0;
    const coordinator = createRouteTransitionCoordinator({
      abortOldRoute: () => {
        abortCalls++;
      },
      finalizeOldRoute: () => {
        finalizeCalls++;
      },
      emitUrlChange: () => {},
      initRoute: () => {
        initCalls++;
      },
    });
    const completed = await coordinator.transition(
      "https://www.douyin.com/video/7400000001",
      "https://www.douyin.com/video/7400000002"
    );
    assert.equal(completed, true);
    assert.equal(abortCalls, 1);
    assert.equal(finalizeCalls, 1);
    assert.equal(initCalls, 1);
    coordinator.dispose();

    // waitNodeWithSignal disconnects observer immediately when aborted.
    const ac = new AbortController();
    const waitPromise = waitNodeWithSignal(() => null, { timeoutMs: 5000, signal: ac.signal });
    ac.abort();
    const nodeResult = await waitPromise;
    assert.equal(nodeResult, null);

    rt.dispose();
  });

  it("2. FeatureRuntime { replace: true } invalidates old release handles so stale caller cannot delete replacement", () => {
    setTestLocation("https://www.douyin.com/?recommend=1");
    const mockSettings = createMockSettingsAdapter({});
    const rt = createFeatureRuntime({
      settingsAdapter: mockSettings.adapter,
      getRouteSnapshot: () => DouYinRouter.getSnapshot(),
    });

    let unmountA = 0;
    let mountB = 0;
    let unmountB = 0;

    const releaseA = rt.register({
      id: "rep-x",
      scope: "global",
      resolveStateKey: () => "enabled",
      mount: () => () => {
        unmountA++;
      },
    });
    const releaseB = rt.register(
      {
        id: "rep-x",
        scope: "global",
        resolveStateKey: () => "enabled",
        mount: () => {
          mountB++;
          return () => {
            unmountB++;
          };
        },
      },
      { replace: true }
    );

    assert.equal(unmountA, 1);
    assert.equal(mountB, 1);
    assert.equal(unmountB, 0);

    // Stale handle from A must be a no-op against B.
    releaseA();
    assert.equal(unmountB, 0);
    assert.equal(rt.has("rep-x"), true);

    releaseB();
    assert.equal(unmountB, 1);
    assert.equal(rt.has("rep-x"), false);
    rt.dispose();
  });

  it("3. Network filter cancels stale in-flight async responses on consumer disable and fails open when response budget is exceeded", async () => {
    // Part A: Mid-await consumer disable cancels mutation, store writes, and dislike requests.
    const ajaxHooker = createMockAjaxHooker();
    const store = new AwemeStore();
    const transformer = new AwemeInfoTransformer();
    const engine = new FilterRuleEngine(transformer, undefined, {
      customFunctionTimeoutMs: { network: 2000 },
      disableBrowserWorker: true,
    });

    let resolvePendingRule;
    const pendingRulePromise = new Promise((resolve) => {
      resolvePendingRule = resolve;
    });
    let dislikeCalls = 0;

    const asyncRule = createRule({
      uuid: "async-cancel-rule",
      trustLevel: "privileged-local-function",
      data: {
        scope: ["all"],
        autoSendDislikeRequest: true,
        ruleName: "nickname",
        ruleValue: "await data.__wait(); return true;",
        isFunctionHandler: true,
      },
    });

    const mockFilterState = {
      enable: { value: true },
      onlyShowFilteredVideo: { value: false },
      getFilterRules: () => [asyncRule],
      getCompiledPlan: () => engine.compileRulePlan([asyncRule], "test:async-cancel"),
      recordOnlyShowFilteredRule: () => {},
      filterBase: {
        compileRulePlan: (rules, key) => engine.compileRulePlan(rules, key),
        evaluateAwemeWithPlan: async (plan, aweme, from, queryAll, scopeName, metrics, execOptions) => {
          // Wait until test triggers consumer cleanup before returning match.
          await pendingRulePromise;
          if (execOptions?.signal?.aborted) {
            return {
              isFilter: false,
              matchedFilterRule: null,
              notMatchedFilterRule: null,
              transformAwemeInfo: {},
              isFullProjection: false,
              awemeInfo: aweme,
            };
          }
          return {
            isFilter: true,
            matchedFilterRule: asyncRule,
            notMatchedFilterRule: null,
            transformAwemeInfo: { awemeId: aweme.aweme_id },
            isFullProjection: true,
            awemeInfo: aweme,
          };
        },
        sendDislikeVideo: () => {
          dislikeCalls++;
        },
      },
    };

    const cleanupFilter = registerNetworkAwemeConsumer("filter", {
      filterState: mockFilterState,
      ajaxHooker,
      awemeStore: store,
    });

    const payload = JSON.stringify({
      status_code: 0,
      aweme_list: [createNetworkAweme("cancel-1"), createNetworkAweme("cancel-2")],
    });
    const dispatchPromise = ajaxHooker.dispatch("https://www.douyin.com/aweme/v1/web/tab/feed/", payload);

    // Disable consumer while async evaluation is in flight.
    await Promise.resolve();
    cleanupFilter();
    resolvePendingRule();

    const responseA = await dispatchPromise;
    assert.equal(responseA.responseText, payload);
    assert.equal(store.getColdRecord("cancel-1"), undefined);
    assert.equal(store.getColdRecord("cancel-2"), undefined);
    assert.equal(dislikeCalls, 0);

    // Part B: Response-level time budget exceeded -> fail-open (responseText untouched).
    const ajaxHookerB = createMockAjaxHooker();
    const storeB = new AwemeStore();
    const slowRule = createRule({
      uuid: "slow-budget-rule",
      data: {
        scope: ["all"],
        ruleName: "nickname",
        ruleValue: "return true;",
        isFunctionHandler: true,
      },
    });
    const budgetState = {
      enable: { value: true },
      onlyShowFilteredVideo: { value: false },
      getFilterRules: () => [slowRule],
      getCompiledPlan: () => engine.compileRulePlan([slowRule], "test:budget"),
      recordOnlyShowFilteredRule: () => {},
      filterBase: {
        compileRulePlan: (rules, key) => engine.compileRulePlan(rules, key),
        evaluateAwemeWithPlan: async (_plan, aweme) => {
          await new Promise((r) => setTimeout(r, 40));
          return {
            isFilter: true,
            matchedFilterRule: slowRule,
            notMatchedFilterRule: null,
            transformAwemeInfo: { awemeId: aweme.aweme_id },
            isFullProjection: true,
            awemeInfo: aweme,
          };
        },
        sendDislikeVideo: () => {},
      },
    };

    const cleanupBudget = registerNetworkAwemeConsumer("filter", {
      filterState: budgetState,
      ajaxHooker: ajaxHookerB,
      awemeStore: storeB,
      responseBudgetMs: 15,
    });
    const payloadB = JSON.stringify({
      status_code: 0,
      aweme_list: [createNetworkAweme("budget-1"), createNetworkAweme("budget-2"), createNetworkAweme("budget-3")],
    });
    const responseB = await ajaxHookerB.dispatch("https://www.douyin.com/aweme/v1/web/tab/feed/", payloadB);
    assert.equal(responseB.responseText, payloadB);
    cleanupBudget();
  });

  it("4. PlayerRuntime verifies video ownership on reparenting, pins immediate DOM neighbors, re-observes pre-existing roots on acquire, and freezes PlayerContextView", () => {
    const store = new AwemeStore();
    const rt = new DouYinPlayerRuntime({ awemeStore: store });

    const feed = new MiniDomNode("div", {}, ["feed-container"]);
    const makePlayer = (awemeId) => {
      const root = new MiniDomNode("div", {}, ["basePlayerContainer"]);
      root.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId } } };
      const video = new MiniDomNode("video");
      video.src = `https://cdn.example.com/${awemeId}.mp4`;
      root.appendChild(video);
      feed.appendChild(root);
      return { root, video };
    };

    const p0 = makePlayer("pin-a0");
    const p1 = makePlayer("pin-a1");
    const p2 = makePlayer("pin-a2");
    const p3 = makePlayer("pin-a3");

    // Initial context for root1 is frozen and points to p1.video.
    const ctx1 = rt.getOrCreateContext(p1.root);
    assert.equal(ctx1.video, p1.video);
    assert.equal(ctx1.generation, 1);
    assert.equal(Object.isFrozen(ctx1), true);
    assert.equal(Object.isFrozen(ctx1.abortController), true);
    assert.throws(() => {
      ctx1.awemeId = "tampered";
    });
    const oldSignal = ctx1.signal;

    // Reparent p1.video into p2.root while keeping it connected (`isConnected === true`),
    // and place a fresh video into p1.root.
    p2.root.appendChild(p1.video);
    assert.equal(p1.video.isConnected, true);
    const freshVideo = new MiniDomNode("video");
    freshVideo.src = "https://cdn.example.com/pin-a1-new.mp4";
    p1.root.appendChild(freshVideo);

    const ctx2 = rt.getOrCreateContext(p1.root);
    assert.equal(ctx2.video, freshVideo);
    assert.equal(ctx2.generation, 2);
    assert.equal(oldSignal.aborted, true);

    // Scramble root tracking order [p3, p0, p2, p1] and verify syncPinnedAwemes pins DOM neighbors (a0, a2) around a1.
    rt.reset();
    rt.getOrCreateContext(p3.root);
    rt.getOrCreateContext(p0.root);
    rt.getOrCreateContext(p2.root);
    rt.getOrCreateContext(p1.root);

    // Capture IntersectionObserver.observe calls when acquire() runs AFTER roots are already tracked.
    const prevIO = globalThis.IntersectionObserver;
    const observedRoots = new Set();
    globalThis.IntersectionObserver = class SpyIO {
      observe(el) {
        observedRoots.add(el);
      }
      unobserve() {}
      disconnect() {}
    };
    const prevDocAdd = document.addEventListener;
    const prevDocRemove = document.removeEventListener;
    document.addEventListener = () => {};
    document.removeEventListener = () => {};

    let releaseRuntime;
    try {
      releaseRuntime = rt.acquire();
      assert.equal(observedRoots.has(p0.root), true);
      assert.equal(observedRoots.has(p1.root), true);
      assert.equal(observedRoots.has(p2.root), true);
      assert.equal(observedRoots.has(p3.root), true);

      rt.setActiveFromVideo(freshVideo);
      const pinnedIds = Array.from(store.getPinnedIds());
      assert.equal(pinnedIds.includes("pin-a1"), true);
      assert.equal(pinnedIds.includes("pin-a0"), true);
      assert.equal(pinnedIds.includes("pin-a2"), true);
      assert.equal(pinnedIds.includes("pin-a3"), false);
    } finally {
      releaseRuntime?.();
      globalThis.IntersectionObserver = prevIO;
      document.addEventListener = prevDocAdd;
      document.removeEventListener = prevDocRemove;
      rt.reset();
    }
  });

  it("5. AwemeStore read views are immutable/detached so external mutation cannot corrupt store state", () => {
    const store = new AwemeStore();
    const raw = createNetworkAweme("imm-1", {
      nickname: "OriginalAuthor",
      diggCount: 42,
    });
    store.recordNetworkAweme(raw);

    const rawView = store.getRawAweme("imm-1");
    const statsView = store.getStatsProjection("imm-1");
    const coldView = store.getColdRecord("imm-1");
    const fullView = store.getFullConversionInfo("imm-1");
    const resourcesView = store.getResourceProjection("imm-1");
    const hotView = store.getHotEntry("imm-1");

    assert.throws(() => {
      rawView.desc = "corrupted";
    });
    assert.throws(() => {
      rawView.statistics.digg_count = 999999;
    });
    assert.throws(() => {
      statsView.diggCount = 999999;
    });
    assert.throws(() => {
      coldView.diggCount = 999999;
    });
    assert.throws(() => {
      fullView.nickname = "corrupted";
    });
    assert.throws(() => {
      resourcesView.videoBitRateList.push({ bitRate: 0, url: "evil" });
    });
    assert.throws(() => {
      hotView.awemeId = "other";
    });

    // Subsequent reads still reflect exact untouched state.
    assert.equal(store.getRawAweme("imm-1").desc, "desc-imm-1");
    assert.equal(store.getStatsProjection("imm-1").diggCount, 42);
    assert.equal(store.getFullConversionInfo("imm-1").nickname, "OriginalAuthor");
    assert.equal(store.getResourceProjection("imm-1").videoBitRateList.length, 1);
  });

  it("6. createAwemeStoreLegacyAdapter omits global clear() and enumerates lightweight summaries without eager full materialization", () => {
    const store = new AwemeStore();
    store.recordNetworkAweme(createNetworkAweme("lazy-1"));
    store.recordNetworkAweme(createNetworkAweme("lazy-2"));
    store.recordNetworkAweme(createNetworkAweme("lazy-3"));

    const adapter = createAwemeStoreLegacyAdapter(store);
    assert.equal("clear" in adapter, false);
    assert.equal(typeof adapter.clear, "undefined");

    const origParse = AwemeInfoTransformer.prototype.parseAwemeInfoDictData;
    let parseCount = 0;
    AwemeInfoTransformer.prototype.parseAwemeInfoDictData = function (...args) {
      parseCount++;
      return origParse.apply(this, args);
    };

    try {
      const vals = adapter.values();
      const entries = adapter.entries();
      const items = adapter.getItems();
      const seen = [];
      adapter.forEach((v, k) => seen.push([k, v.awemeId]));

      assert.equal(vals.length, 3);
      assert.equal(entries.length, 3);
      assert.equal(items.size, 3);
      assert.equal(seen.length, 3);
      assert.equal(vals[0].awemeId, "lazy-1");
      assert.equal("transformAwemeInfo" in vals[0], false);
      assert.equal(parseCount, 0);

      // Explicit materializeFull performs lazy conversion on demand.
      const full = adapter.materializeFull("lazy-2");
      assert.equal(full?.awemeId, "lazy-2");
      assert.equal(parseCount, 1);
    } finally {
      AwemeInfoTransformer.prototype.parseAwemeInfoDictData = origParse;
    }
  });

  it("7. CompiledRulePlan compiles once per response for 100 videos x 50 rules with zero per-video fingerprinting, and sorts dynamic function rules after declarative rules", async () => {
    const ajaxHooker = createMockAjaxHooker();
    const store = new AwemeStore();
    const declarativeRules = Array.from({ length: 50 }, (_, idx) =>
      createRule({
        uuid: `perf-rule-${idx}`,
        name: `perf-rule-${idx}`,
        data: {
          scope: ["all"],
          ruleName: idx % 2 === 0 ? "nickname" : "desc",
          ruleValue: `never-match-${idx}`,
          matchMode: idx % 3 === 0 ? "equals" : "includes",
          isFunctionHandler: false,
        },
      })
    );
    const awemes = Array.from({ length: 100 }, (_, idx) => createNetworkAweme(`batch-${idx}`));

    const prevEnable = DouYinVideoFilterState.enable;
    const prevOnlyShow = DouYinVideoFilterState.onlyShowFilteredVideo;
    const prevStorage = DouYinVideoFilterState.__videoFilterRuleStorage;
    const prevCache = DouYinVideoFilterState.__filterRuleCache;
    const prevVersion = DouYinVideoFilterState.__filterRuleVersion;

    DouYinVideoFilterState.enable = { value: true };
    DouYinVideoFilterState.onlyShowFilteredVideo = { value: false };
    DouYinVideoFilterState.__videoFilterRuleStorage = {
      getAllRule: () => declarativeRules,
    };
    DouYinVideoFilterState.__filterRuleVersion = prevVersion + 1;
    DouYinVideoFilterState.__filterRuleCache = null;

    const cleanup = registerVideoFilterNetworkHook(DouYinVideoFilterState, ajaxHooker, store);
    try {
      const beforeCompile = DouYinVideoFilterState.filterBase.getPlanCompileCount();
      const beforeFingerprint = DouYinVideoFilterState.filterBase.getPlanFingerprintCount();

      const payload = JSON.stringify({ status_code: 0, aweme_list: awemes });
      await ajaxHooker.dispatch("https://www.douyin.com/aweme/v1/web/tab/feed/", payload);

      const afterCompile = DouYinVideoFilterState.filterBase.getPlanCompileCount();
      const afterFingerprint = DouYinVideoFilterState.filterBase.getPlanFingerprintCount();

      assert.equal(afterCompile - beforeCompile, 1);
      assert.equal(afterFingerprint - beforeFingerprint, 0);

      // Verify cost ranking puts dynamic-condition function rules AFTER all declarative rules.
      const boolRule = createRule({
        uuid: "r-bool",
        data: { ruleName: "isLive", ruleValue: "true", matchMode: "equals", isFunctionHandler: false },
      });
      const numRule = createRule({
        uuid: "r-num",
        data: { ruleName: "diggCount", ruleValue: ">100", matchMode: "equals", isFunctionHandler: false },
      });
      const eqRule = createRule({
        uuid: "r-eq",
        data: { ruleName: "nickname", ruleValue: "foo", matchMode: "equals", isFunctionHandler: false },
      });
      const regexRule = createRule({
        uuid: "r-re",
        data: { ruleName: "desc", ruleValue: "foo.*bar", matchMode: "regexp", isFunctionHandler: false },
      });
      const dynamicFnRule = createRule({
        uuid: "r-dyn-fn",
        data: { ruleName: "isLive", ruleValue: "false", matchMode: "equals", isFunctionHandler: false },
        dynamicData: [
          {
            ruleName: "nickname",
            ruleValue: "return false;",
            isFunctionHandler: true,
            remarks: "",
          },
        ],
      });

      assert.ok(getFilterRuleCostRank(boolRule) < getFilterRuleCostRank(numRule));
      assert.ok(getFilterRuleCostRank(numRule) < getFilterRuleCostRank(eqRule));
      assert.ok(getFilterRuleCostRank(eqRule) < getFilterRuleCostRank(regexRule));
      assert.ok(getFilterRuleCostRank(regexRule) < getFilterRuleCostRank(dynamicFnRule));

      DouYinVideoFilterState.__videoFilterRuleStorage = {
        getAllRule: () => [dynamicFnRule, regexRule, eqRule, numRule, boolRule],
      };
      DouYinVideoFilterState.__filterRuleVersion++;
      DouYinVideoFilterState.__filterRuleCache = null;
      const sortedIds = DouYinVideoFilterState.getFilterRules("recommend").map((r) => r.uuid);
      assert.deepEqual(sortedIds, ["r-bool", "r-num", "r-eq", "r-re", "r-dyn-fn"]);
    } finally {
      cleanup();
      DouYinVideoFilterState.enable = prevEnable;
      DouYinVideoFilterState.onlyShowFilteredVideo = prevOnlyShow;
      DouYinVideoFilterState.__videoFilterRuleStorage = prevStorage;
      DouYinVideoFilterState.__filterRuleCache = prevCache;
      DouYinVideoFilterState.__filterRuleVersion = prevVersion;
    }
  });

  it("8. Sandboxed custom function terminates synchronous while(true){} in real Worker, blocks privileged globals, freezes snapshots, tracks provenance, and rejects ReDoS patterns", async () => {
    let terminatedCount = 0;
    const nodeWorkerFactory = (bootstrapSource) => {
      const wrappedSource = `
        const { parentPort } = require("node:worker_threads");
        globalThis.self = {
          postMessage: (msg) => parentPort.postMessage(msg),
          onmessage: null,
        };
        parentPort.on("message", (data) => {
          if (typeof globalThis.self.onmessage === "function") {
            globalThis.self.onmessage({ data });
          }
        });
        ${bootstrapSource}
      `;
      const worker = new NodeWorker(wrappedSource, { eval: true });
      const handle = {
        onmessage: null,
        onerror: null,
        postMessage: (msg) => worker.postMessage(msg),
        terminate: () => {
          terminatedCount++;
          return worker.terminate();
        },
      };
      worker.on("message", (data) => handle.onmessage?.({ data }));
      worker.on("error", (err) => handle.onerror?.({ error: err, message: err.message }));
      return handle;
    };

    const transformer = new AwemeInfoTransformer();
    const workerEngine = new FilterRuleEngine(transformer, undefined, {
      customFunctionTimeoutMs: { network: 100 },
      maxConsecutiveTimeouts: 2,
      sandboxWorkerFactory: nodeWorkerFactory,
    });
    // Use a generous timeout for functional Worker probes so cold worker_threads startup
    // on busy 2-core CI runners never causes a spurious timeout failure.
    const probeWorkerEngine = new FilterRuleEngine(transformer, undefined, {
      customFunctionTimeoutMs: { network: 3000 },
      sandboxWorkerFactory: nodeWorkerFactory,
    });

    const infiniteLoopRule = createRule({
      uuid: "infinite-loop-rule",
      trustLevel: "sandboxed-function",
      data: {
        scope: ["all"],
        ruleName: "nickname",
        ruleValue: "while (true) {}",
        isFunctionHandler: true,
      },
    });
    const sampleAweme = createNetworkAweme("sandbox-1", { nickname: "SafeUser", desc: "SafeDesc" });

    const start = Date.now();
    const res1 = await workerEngine.checkAwemeInfoIsFilter(
      [infiniteLoopRule],
      sampleAweme,
      "network",
      false,
      "recommend"
    );
    const elapsed = Date.now() - start;
    assert.equal(res1.isFilter, false);
    assert.ok(elapsed < 2000, `Worker timeout took too long: ${elapsed}ms`);
    assert.ok(terminatedCount >= 1);
    const diag1 = workerEngine.getDiagnostics("infinite-loop-rule");
    assert.equal(diag1?.timeoutCount, 1);

    // Second consecutive timeout auto-pauses the rule.
    await workerEngine.checkAwemeInfoIsFilter([infiniteLoopRule], sampleAweme, "network", false, "recommend");
    const diag2 = workerEngine.getDiagnostics("infinite-loop-rule");
    assert.equal(diag2?.consecutiveTimeoutCount, 2);
    assert.equal(typeof diag2?.disabledReason, "string");
    assert.ok(diag2.disabledReason.length > 0);
    // Third call skips execution immediately (circuit-broken: no extra worker termination).
    const terminatedBeforeThird = terminatedCount;
    await workerEngine.checkAwemeInfoIsFilter([infiniteLoopRule], sampleAweme, "network", false, "recommend");
    assert.equal(terminatedCount, terminatedBeforeThird);

    // Sandboxed function must NOT see window, unsafeWindow, httpx, DOMUtils, fetch, globalThis.
    const privilegeProbeRule = createRule({
      uuid: "priv-probe",
      trustLevel: "sandboxed-function",
      data: {
        scope: ["all"],
        ruleName: "nickname",
        ruleValue:
          'return typeof window === "undefined" && typeof unsafeWindow === "undefined" && typeof httpx === "undefined" && typeof DOMUtils === "undefined" && typeof fetch === "undefined" && typeof globalThis === "undefined";',
        isFunctionHandler: true,
      },
    });
    const probeRes = await probeWorkerEngine.checkAwemeInfoIsFilter(
      [privilegeProbeRule],
      sampleAweme,
      "network",
      false,
      "recommend"
    );
    assert.equal(probeRes.isFilter, true);

    // Frozen snapshot prevents rule 1 from polluting input seen by rule 2 (in-process fallback too).
    const inProcessEngine = new FilterRuleEngine(transformer, undefined, { disableBrowserWorker: true });
    const mutatorRule = createRule({
      uuid: "mutator-rule",
      trustLevel: "sandboxed-function",
      data: {
        scope: ["all"],
        ruleName: "nickname",
        ruleValue: `
          let threw = false;
          try { data.transformAwemeInfo.nickname = "POISONED"; } catch { threw = true; }
          try { data.awemeInfo.desc = "POISONED"; } catch {}
          return !threw;
        `,
        isFunctionHandler: true,
      },
    });
    const observerRule = createRule({
      uuid: "observer-rule",
      trustLevel: "sandboxed-function",
      data: {
        scope: ["all"],
        ruleName: "nickname",
        ruleValue: 'return data.transformAwemeInfo.nickname === "SafeUser" && data.awemeInfo.desc === "SafeDesc";',
        isFunctionHandler: true,
      },
    });
    const chainRes = await inProcessEngine.checkAwemeInfoIsFilter(
      [mutatorRule, observerRule],
      sampleAweme,
      "network",
      false,
      "recommend"
    );
    assert.equal(chainRes.isFilter, true);
    assert.equal(chainRes.matchedFilterRule?.uuid, "observer-rule");
    assert.equal(sampleAweme.desc, "SafeDesc");

    // Provenance & tampering downgrade check.
    const importedFnRule = createRule({
      uuid: "imported-fn",
      enable: true,
      trustLevel: "privileged-local-function",
      data: {
        scope: ["all"],
        ruleName: "nickname",
        ruleValue: "return false;",
        isFunctionHandler: true,
      },
    });
    const [normalized] = applyImportedFunctionRulePolicy([importedFnRule], "disable", {
      source: "network",
      sourceUrl: "https://rules.example.com/list.json",
    });
    assert.equal(normalized.enable, false);
    assert.equal(normalized.trustLevel, "sandboxed-function");
    assert.equal(normalized.provenance?.source, "network");
    assert.equal(normalized.provenance?.sourceUrl, "https://rules.example.com/list.json");
    assert.equal(normalized.provenance?.contentHash, computeRuleContentHash(normalized));

    // Tampering with an authorized privileged local rule's code downgrades it to sandboxed-function.
    const localPrivileged = {
      ...normalized,
      trustLevel: "privileged-local-function",
      data: { ...normalized.data, ruleValue: "return true; // tampered" },
    };
    assert.equal(resolveRuleTrustLevel(localPrivileged), "sandboxed-function");

    // ReDoS protection rejects catastrophic nested quantifiers in engine and import validation.
    assert.notEqual(detectUnsafeRegexPattern("(a+)+$"), null);
    const badRegexRule = createRule({
      uuid: "redos-rule",
      data: {
        scope: ["all"],
        ruleName: "desc",
        ruleValue: "(a+)+$",
        matchMode: "regexp",
        isFunctionHandler: false,
      },
    });
    const validation = validateImportRules([badRegexRule]);
    assert.equal(validation.validRules.length, 0);
    assert.equal(validation.skippedRules.length, 1);

    const redosRes = await inProcessEngine.checkAwemeInfoIsFilter(
      [badRegexRule],
      createNetworkAweme("redos-1", { desc: "aaaaaaaaaaaaaaaaaaaaaaaaaaaa!" }),
      "network",
      false,
      "recommend"
    );
    assert.equal(redosRes.isFilter, false);
  });

  it("9. PlayerControlExtensionRegistry isolates throwing cleanup / forgotten remove(), recovers from throwing onIdentityChange, and uses dedicated extension slot", () => {
    const prevDocAdd = document.addEventListener;
    const prevDocRemove = document.removeEventListener;
    const prevDocQuery = document.querySelector;
    const prevDocQueryAll = document.querySelectorAll;
    document.addEventListener = () => {};
    document.removeEventListener = () => {};
    document.querySelector = () => null;
    document.querySelectorAll = () => [];

    const mockDoc = {
      createElement: (tag) => {
        const node = new MiniDomNode(tag);
        node.ownerDocument = mockDoc;
        return node;
      },
    };

    PlayerControlExtensionRegistry.clearAll();
    douYinPlayerRuntime.reset();

    const root = new MiniDomNode("div", {}, ["basePlayerContainer"]);
    root.ownerDocument = mockDoc;
    root.__reactFiber$ext = { memoizedProps: { awemeInfo: { awemeId: "ext-1" } } };
    const video = new MiniDomNode("video");
    video.ownerDocument = mockDoc;
    const controls = new MiniDomNode("xg-right-grid");
    controls.ownerDocument = mockDoc;
    const hostBtn1 = new MiniDomNode("div", { id: "host-btn-1" });
    const hostBtn2 = new MiniDomNode("div", { id: "host-btn-2" });
    controls.appendChild(hostBtn1);
    controls.appendChild(hostBtn2);
    root.appendChild(video);
    root.appendChild(controls);

    let extAElement = null;
    let extBMountCount = 0;
    let extBThrowOnce = true;

    try {
      const unregisterA = PlayerControlExtensionRegistry.register({
        id: "ext-throwing-cleanup",
        kind: "video",
        order: 10,
        mount: (ctx) => {
          extAElement = new MiniDomNode("div", { id: "ext-a-el" });
          extAElement.ownerDocument = mockDoc;
          return {
            element: extAElement,
            cleanup: () => {
              // Deliberately throw WITHOUT calling extAElement.remove()!
              throw new Error("boom in cleanup");
            },
          };
        },
      });
      const unregisterB = PlayerControlExtensionRegistry.register({
        id: "ext-throwing-identity",
        kind: "video",
        order: 20,
        mount: (ctx) => {
          extBMountCount++;
          const el = new MiniDomNode("div", { id: `ext-b-${extBMountCount}` });
          el.ownerDocument = mockDoc;
          return {
            element: el,
            onIdentityChange: () => {
              if (extBThrowOnce) {
                extBThrowOnce = false;
                throw new Error("identity update failed");
              }
            },
          };
        },
      });

      const playerCtx = douYinPlayerRuntime.getOrCreateContext(root);
      document.querySelectorAll = (sel) => (sel.includes("xg-right-grid") ? [controls] : []);
      PlayerControlExtensionRegistry.reconcileNow();

      // Host buttons keep exact order; extensions live inside dedicated [data-dy-extension-slot].
      assert.equal(controls.children[0], hostBtn1);
      assert.equal(controls.children[1], hostBtn2);
      const slot = controls.children[2];
      assert.equal(slot.getAttribute(PLAYER_EXTENSION_SLOT_ATTR), "true");
      assert.equal(slot.children.length, 2);
      assert.equal(extBMountCount, 1);

      // Identity change where B throws must clean up and remount B cleanly (extBMountCount -> 2).
      root.__reactFiber$ext = { memoizedProps: { awemeInfo: { awemeId: "ext-2" } } };
      douYinPlayerRuntime.getOrCreateContext(root);
      assert.equal(extBMountCount, 2);
      assert.equal(playerCtx.awemeId, "ext-1");

      // Disposing player tears down A even though cleanup() throws and omits remove(), and removes empty slot.
      douYinPlayerRuntime.disposeContext(root);
      assert.equal(extAElement.parentNode, null);
      assert.equal(controls.querySelectorAll(`[${PLAYER_EXTENSION_SLOT_ATTR}]`).length, 0);
      assert.deepEqual(controls.children, [hostBtn1, hostBtn2]);

      unregisterA();
      unregisterB();
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      douYinPlayerRuntime.reset();
      document.addEventListener = prevDocAdd;
      document.removeEventListener = prevDocRemove;
      document.querySelector = prevDocQuery;
      document.querySelectorAll = prevDocQueryAll;
    }
  });

  it("10. ViewportMetaManager preserves exact host meta DOM node identity & sibling position and recovers from head mutations", () => {
    const prevHead = document.head;
    const prevReadyState = document.readyState;
    const prevQSA = document.querySelectorAll;
    const prevCreateElement = document.createElement;
    const prevCreateComment = document.createComment;
    const prevMO = globalThis.MutationObserver;

    const head = new MiniDomNode("head");
    const titleNode = new MiniDomNode("title");
    const hostVp = new MiniDomNode("meta", {
      name: "viewport",
      id: "host-vp",
      "data-custom": "keep-me",
      content: "width=device-width,initial-scale=1.5",
    });
    const linkNode = new MiniDomNode("link", { rel: "stylesheet" });
    head.appendChild(titleNode);
    head.appendChild(hostVp);
    head.appendChild(linkNode);

    let headObserverCallback = null;
    globalThis.MutationObserver = class HeadSpyMO {
      constructor(cb) {
        this.cb = cb;
      }
      observe(target) {
        if (target === head) {
          headObserverCallback = this.cb;
        }
      }
      disconnect() {
        if (headObserverCallback === this.cb) {
          headObserverCallback = null;
        }
      }
      takeRecords() {
        return [];
      }
    };

    document.head = head;
    document.readyState = "complete";
    document.querySelectorAll = (sel) => head.querySelectorAll(sel);
    document.createElement = (tag) => new MiniDomNode(tag);
    document.createComment = (text) => new MiniCommentNode(text);

    ViewportMetaManager.resetForTest();
    try {
      const release = ViewportMetaManager.acquire("exact-node-test");
      assert.equal(head.querySelectorAll('meta[name="viewport"]').length, 1);
      const managed = head.querySelector(`meta[${MANAGED_VIEWPORT_META_ATTR}]`);
      assert.ok(managed);
      assert.equal(managed.getAttribute("content"), MANAGED_VIEWPORT_CONTENT);
      assert.equal(hostVp.parentNode, null);
      // Comment placeholder stays between titleNode and linkNode.
      assert.equal(head.childNodes[0], titleNode);
      assert.equal(head.childNodes[1].nodeType, 8);
      assert.equal(head.childNodes[2], linkNode);

      // Simulate host removing managed meta and inserting a second host viewport meta.
      managed.remove();
      const dynamicHostVp = new MiniDomNode("meta", {
        name: "viewport",
        id: "host-vp-2",
        content: "width=device-width,initial-scale=2",
      });
      head.appendChild(dynamicHostVp);
      assert.equal(typeof headObserverCallback, "function");
      headObserverCallback([]);

      // Managed meta is recovered and second host meta is detached.
      assert.equal(head.querySelectorAll(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).length, 1);
      assert.equal(dynamicHostVp.parentNode, null);

      // Release restores the EXACT original hostVp node object at its original position between title and link.
      release();
      assert.equal(head.querySelectorAll(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).length, 0);
      assert.equal(head.childNodes[0], titleNode);
      assert.equal(head.childNodes[1], hostVp);
      assert.equal(head.childNodes[2], linkNode);
      assert.equal(hostVp.getAttribute("data-custom"), "keep-me");
      assert.equal(head.contains(dynamicHostVp), true);
    } finally {
      ViewportMetaManager.resetForTest();
      document.head = prevHead;
      document.readyState = prevReadyState;
      document.querySelectorAll = prevQSA;
      document.createElement = prevCreateElement;
      document.createComment = prevCreateComment;
      globalThis.MutationObserver = prevMO;
    }
  });

  it("11. DouYinMutationScheduler circuit-breaks failing tasks without uncaught exceptions and protects task tokens; PatchManager runs factories once and isolates errors", async () => {
    // Part A: DouYinMutationScheduler circuit breaker + token ownership + no global throw.
    const prevMO = globalThis.MutationObserver;
    const prevRAF = globalThis.requestAnimationFrame;
    const prevCancelRAF = globalThis.cancelAnimationFrame;

    const observers = [];
    const rafQueue = [];
    let rafIdSeq = 1;
    let uncaughtSeen = 0;
    const onUncaught = () => {
      uncaughtSeen++;
    };
    process.on("uncaughtException", onUncaught);

    globalThis.MutationObserver = class TestSchedulerMO {
      constructor(cb) {
        this.cb = cb;
        observers.push(this);
      }
      observe() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    };
    globalThis.requestAnimationFrame = (cb) => {
      const id = rafIdSeq++;
      rafQueue.push({ id, cb });
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx !== -1) rafQueue.splice(idx, 1);
    };

    const flushRaf = () => {
      while (rafQueue.length > 0) {
        const next = rafQueue.shift();
        next.cb(16);
      }
    };

    const target = new MiniDomNode("div");
    let badRuns = 0;
    let goodRuns = 0;
    let reportedErrors = 0;
    let cleanBad;
    let cleanGood;
    let newClean;

    try {
      cleanBad = DouYinMutationScheduler.register({
        id: "cb-bad-task",
        scope: "common",
        target,
        config: { childList: true },
        immediate: false,
        minIntervalMs: 0,
        errorPolicy: "disable-task",
        maxConsecutiveErrors: 3,
        onError: () => {
          reportedErrors++;
        },
        run: () => {
          badRuns++;
          throw new Error(`fail #${badRuns}`);
        },
      });
      cleanGood = DouYinMutationScheduler.register({
        id: "cb-good-task",
        scope: "common",
        target,
        config: { childList: true },
        immediate: false,
        minIntervalMs: 0,
        run: () => {
          goodRuns++;
        },
      });

      const triggerMutation = () => {
        observers[observers.length - 1].cb([{ type: "childList", target, addedNodes: [], removedNodes: [] }]);
        flushRaf();
      };

      triggerMutation();
      triggerMutation();
      triggerMutation();
      triggerMutation();
      await new Promise((r) => setTimeout(r, 10));

      assert.equal(uncaughtSeen, 0);
      assert.equal(badRuns, 3);
      assert.equal(goodRuns, 4);
      assert.equal(reportedErrors, 3);

      const diag = DouYinMutationScheduler.getTaskDiagnostics("cb-bad-task")[0];
      assert.equal(diag?.disabled, true);
      assert.equal(diag?.consecutiveErrorCount, 3);
      assert.equal(diag?.totalErrorCount, 3);
      assert.ok(diag?.lastError instanceof Error);

      // Token guard: stale cleanup from replaced task ID must NOT delete replacement task.
      let replacedRuns = 0;
      const oldClean = DouYinMutationScheduler.register({
        id: "token-task",
        scope: "common",
        target,
        config: { childList: true },
        immediate: false,
        minIntervalMs: 0,
        run: () => {},
      });
      newClean = DouYinMutationScheduler.register({
        id: "token-task",
        scope: "common",
        target,
        config: { childList: true },
        immediate: false,
        minIntervalMs: 0,
        run: () => {
          replacedRuns++;
        },
      });
      oldClean();
      triggerMutation();
      assert.equal(replacedRuns, 1);

      newClean();
      cleanBad();
      cleanGood();
    } finally {
      newClean?.();
      cleanBad?.();
      cleanGood?.();
      process.off("uncaughtException", onUncaught);
      globalThis.MutationObserver = prevMO;
      globalThis.requestAnimationFrame = prevRAF;
      globalThis.cancelAnimationFrame = prevCancelRAF;
    }

    // Part B: PatchManager executes each factory strictly once & preserves closure state when middle patch is removed.
    const obj = {
      compute(x) {
        return `orig(${x})`;
      },
    };
    let factoryCallsA = 0;
    let factoryCallsB = 0;
    let factoryCallsC = 0;

    const unpatchA = PatchManager.patchMethod({
      target: obj,
      key: "compute",
      owner: "A",
      factory: (prev) => {
        factoryCallsA++;
        let stateA = 0;
        return function (x) {
          stateA++;
          return `A#${stateA}(${prev.call(this, x)})`;
        };
      },
    });
    const unpatchB = PatchManager.patchMethod({
      target: obj,
      key: "compute",
      owner: "B",
      factory: (prev) => {
        factoryCallsB++;
        return function (x) {
          return `B(${prev.call(this, x)})`;
        };
      },
    });
    const unpatchC = PatchManager.patchMethod({
      target: obj,
      key: "compute",
      owner: "C",
      factory: (prev) => {
        factoryCallsC++;
        let stateC = 0;
        return function (x) {
          stateC++;
          return `C#${stateC}(${prev.call(this, x)})`;
        };
      },
    });

    assert.equal(obj.compute(1), "C#1(B(A#1(orig(1))))");
    unpatchB();
    assert.equal(obj.compute(2), "C#2(A#2(orig(2)))");
    assert.equal(factoryCallsA, 1);
    assert.equal(factoryCallsB, 1);
    assert.equal(factoryCallsC, 1);
    unpatchA();
    unpatchC();
    assert.equal(obj.compute(3), "orig(3)");

    // Unified error boundaries on non-configurable descriptor and throwing Storage.
    const scopeErrors = [];
    const scope = new PatchScope({
      onError: (err) => scopeErrors.push(err),
    });
    const locked = {};
    Object.defineProperty(locked, "prop", { value: 1, configurable: false, writable: false });
    assert.equal(scope.patchDescriptor(locked, "prop", { value: 2 }), false);
    const brokenStorage = {
      getItem() {
        throw new Error("storage blocked");
      },
      setItem() {
        throw new Error("storage blocked");
      },
      removeItem() {
        throw new Error("storage blocked");
      },
    };
    assert.equal(scope.patchStorage(brokenStorage, "k", "v"), false);
    assert.equal(scope.patchJsonStorageFields(brokenStorage, "k", [], { a: 1 }), false);
    assert.equal(scopeErrors.length, 3);
    scope.restore();
  });

  it("12. ReactUtils checks all selector candidates, shares one sampling/Fiber read across multiple options, awaits async set, and observes attributes conditionally", async () => {
    const prevSelector = DOMUtils.selector;
    const prevSelectorAll = DOMUtils.selectorAll;
    const prevGetReact = utils.getReactInstance;
    const prevMO = globalThis.MutationObserver;

    const elWithoutFiber = new MiniDomNode("div", { class: "multi-target" });
    const elWithFiber = new MiniDomNode("div", { class: "multi-target" });
    let reactReadCount = 0;
    const asyncEvents = [];
    const observedConfigs = [];

    DOMUtils.selectorAll = (sel) => (sel === ".multi-target" ? [elWithoutFiber, elWithFiber] : []);
    DOMUtils.selector = () => null;
    utils.getReactInstance = (el) => {
      reactReadCount++;
      if (el === elWithFiber) {
        return {
          reactFiber: {
            memoizedProps: { alpha: 1, beta: 2 },
          },
        };
      }
      return {
        reactFiber: {
          memoizedProps: {},
        },
      };
    };
    globalThis.MutationObserver = class AttrSpyMO {
      constructor(cb) {
        this.cb = cb;
      }
      observe(_root, config) {
        observedConfigs.push(config);
      }
      disconnect() {}
      takeRecords() {
        return [];
      }
    };

    try {
      const results = await ReactUtils.waitReactPropsToSet(
        ".multi-target",
        "reactFiber",
        [
          {
            check: (inst) => inst?.memoizedProps?.alpha === 1,
            set: async (_inst, $el) => {
              await new Promise((r) => setTimeout(r, 15));
              asyncEvents.push({ key: "alpha", el: $el });
            },
          },
          {
            check: (inst) => inst?.memoizedProps?.beta === 2,
            set: (_inst, $el) => {
              asyncEvents.push({ key: "beta", el: $el });
            },
          },
        ],
        { timeoutMs: 1500, intervalMs: 20 }
      );

      assert.equal(results.length, 2);
      assert.equal(results[0].status, "matched");
      assert.equal(results[0].$el, elWithFiber);
      assert.equal(results[1].status, "matched");
      assert.equal(results[1].$el, elWithFiber);
      // Async `set` completed before waitReactPropsToSet resolved.
      assert.equal(asyncEvents.length, 2);
      assert.equal(asyncEvents[0].key, "alpha");
      // Shared loop read getReactInstance only ONCE per candidate element (2 candidates total, NOT 2x2=4).
      assert.equal(reactReadCount, 2);

      // Conditional attributes observation on string selectors.
      const acPlain = new AbortController();
      const pPlain = ReactUtils.waitReactPropsToSet(
        ".wait-plain",
        "reactFiber",
        { check: () => true, set: () => {} },
        { signal: acPlain.signal, timeoutMs: 500 }
      );
      acPlain.abort();
      await pPlain;

      const acAttr = new AbortController();
      const pAttr = ReactUtils.waitReactPropsToSet(
        '[data-ready="1"]',
        "reactFiber",
        { check: () => true, set: () => {} },
        { signal: acAttr.signal, timeoutMs: 500 }
      );
      acAttr.abort();
      await pAttr;

      const acExplicit = new AbortController();
      const pExplicit = ReactUtils.waitReactPropsToSet(
        ".wait-plain",
        "reactFiber",
        { check: () => true, set: () => {} },
        { signal: acExplicit.signal, timeoutMs: 500, observeAttributes: true }
      );
      acExplicit.abort();
      await pExplicit;

      assert.equal(observedConfigs.length, 3);
      assert.equal(Boolean(observedConfigs[0].attributes), false);
      assert.equal(observedConfigs[1].attributes, true);
      assert.equal(observedConfigs[2].attributes, true);
    } finally {
      DOMUtils.selector = prevSelector;
      DOMUtils.selectorAll = prevSelectorAll;
      utils.getReactInstance = prevGetReact;
      globalThis.MutationObserver = prevMO;
    }
  });
});
