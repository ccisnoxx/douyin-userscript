import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals, MemoryStorage } from "./helpers/testRuntime.mjs";

ensureBrowserGlobals();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const playerSrcDir = path.resolve(__dirname, "../src/main/video/player");

let runtime;
let DouYinPlayerRuntime;
let douYinPlayerRuntime;
let extractAwemeInfoFromElement;
let AwemeStore;
let PlayerControlExtensionRegistry;
let DouYinMutationScheduler;
let chooseQuality;
let findPlayerVideoForElement;
let DouYinNetWorkHook;
let registerVideoPlayerSettingBindings;
let transformDownloadFileName;
let doubleClickAction;
let showCompleteLikeCommentCollectShareCount;
let Panel;
let DouYinLifecycle;
let douYinFeatureRuntime;

let MockDomElementClass;
const getMockDomElementClass = () => {
  if (MockDomElementClass) {
    return MockDomElementClass;
  }
  MockDomElementClass = class MockDomElement extends globalThis.HTMLElement {
    #tagName;
    #attrs;
    #classSet;
    #children = [];
    #parent = null;
    #connected = true;
    #classList;

    constructor(tagName, attrs = {}, classes = []) {
      super();
      this.#tagName = tagName.toUpperCase();
      this.#attrs = { ...attrs };
      this.#classSet = new Set(classes);
      this.textContent = "";
      this.innerText = "";
      this.#classList = {
        contains: (name) => this.#classSet.has(name),
        add: (name) => this.#classSet.add(name),
        remove: (name) => this.#classSet.delete(name),
      };
    }

    get tagName() {
      return this.#tagName;
    }

    get nodeName() {
      return this.#tagName;
    }

    get nodeType() {
      return 1;
    }

    get isConnected() {
      return this.#connected;
    }

    set isConnected(value) {
      this.#connected = Boolean(value);
    }

    get parentElement() {
      return this.#parent;
    }

    set parentElement(value) {
      this.#parent = value;
    }

    get parentNode() {
      return this.#parent;
    }

    set parentNode(value) {
      this.#parent = value;
    }

    get children() {
      return this.#children;
    }

    get childNodes() {
      return this.#children;
    }

    get classList() {
      return this.#classList;
    }

    get firstElementChild() {
      return this.#children[0] ?? null;
    }

    get nextElementSibling() {
      if (!this.#parent) return null;
      const siblings = this.#parent.children;
      const idx = siblings.indexOf(this);
      return idx >= 0 ? (siblings[idx + 1] ?? null) : null;
    }

    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.#attrs, name) ? this.#attrs[name] : null;
    }

    setAttribute(name, value) {
      this.#attrs[name] = String(value);
    }

    appendChild(child) {
      if (child.parentElement) {
        const oldIdx = child.parentElement.children.indexOf(child);
        if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1);
      }
      child.parentElement = this;
      child.parentNode = this;
      this.#children.push(child);
      return child;
    }

    insertBefore(child, ref) {
      if (child.parentElement) {
        const oldIdx = child.parentElement.children.indexOf(child);
        if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1);
      }
      child.parentElement = this;
      child.parentNode = this;
      const refIdx = ref ? this.#children.indexOf(ref) : -1;
      if (refIdx >= 0) {
        this.#children.splice(refIdx, 0, child);
      } else {
        this.#children.push(child);
      }
      return child;
    }

    prepend(child) {
      this.insertBefore(child, this.#children[0] ?? null);
    }

    after(sibling) {
      if (!this.#parent) return;
      const siblings = this.#parent.children;
      const existingIdx = siblings.indexOf(sibling);
      if (existingIdx >= 0) siblings.splice(existingIdx, 1);
      const myIdx = siblings.indexOf(this);
      sibling.parentElement = this.#parent;
      sibling.parentNode = this.#parent;
      siblings.splice(myIdx + 1, 0, sibling);
    }

    remove() {
      if (this.#parent) {
        const idx = this.#parent.children.indexOf(this);
        if (idx >= 0) this.#parent.children.splice(idx, 1);
        this.#parent = null;
      }
      this.#connected = false;
    }

    matches(selector) {
      return selector
        .split(",")
        .map((part) => part.trim())
        .some((part) => {
          if (part.includes(" ")) {
            const [anc, leaf] = part.split(/\s+/);
            return this.matches(leaf) && this.#parent?.closest(anc) != null;
          }
          if (part.startsWith(".")) {
            return this.#classSet.has(part.slice(1));
          }
          const attrMatch = /^\[([^=\]]+)="([^"]+)"\]$/.exec(part);
          if (attrMatch) {
            return this.#attrs[attrMatch[1]] === attrMatch[2];
          }
          return this.#tagName.toLowerCase() === part.toLowerCase();
        });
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
      return this.querySelectorAll(selector)[0] ?? null;
    }

    querySelectorAll(selector) {
      const out = [];
      for (const child of this.#children) {
        if (child.matches(selector)) out.push(child);
        out.push(...child.querySelectorAll(selector));
      }
      return out;
    }

    contains(node) {
      return node === this || this.#children.some((c) => c.contains(node));
    }
  };
  return MockDomElementClass;
};

const makeMockDomElement = (tagName, attrs = {}, classes = []) => {
  const Cls = getMockDomElementClass();
  const el = new Cls(tagName, attrs, classes);
  el.ownerDocument = {
    createElement: (tag) => makeMockDomElement(tag),
  };
  return el;
};

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ DouYinPlayerRuntime, douYinPlayerRuntime, extractAwemeInfoFromElement } = await runtime.load(
    "/src/main/video/player/DouYinPlayerRuntime.ts"
  ));
  ({ AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ PlayerControlExtensionRegistry } = await runtime.load("/src/main/video/player/PlayerControlExtensionRegistry.ts"));
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ chooseQuality, findPlayerVideoForElement } = await runtime.load(
    "/src/main/video/player/DouYinVideoPlayerPlayback.ts"
  ));
  ({ DouYinNetWorkHook } = await runtime.load("/src/hook/DouYinNetWorkHook.ts"));
  ({ registerVideoPlayerSettingBindings } = await runtime.load("/src/main/video/player/DouYinVideoPlayerSettings.ts"));
  ({ transformDownloadFileName } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts"));
  ({ doubleClickAction } = await runtime.load("/src/main/video/player/DouYinVideoPlayerFullscreen.ts"));
  ({ showCompleteLikeCommentCollectShareCount } = await runtime.load(
    "/src/main/video/player/DouYinVideoPlayerCounts.ts"
  ));
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
  ({ DouYinLifecycle } = await runtime.load("/src/lifecycle/DouYinLifecycle.ts"));
  ({ douYinFeatureRuntime } = await runtime.load("/src/runtime/FeatureRuntime.ts"));
});

after(async () => {
  PlayerControlExtensionRegistry?.clearAll();
  douYinPlayerRuntime?.reset();
  await runtime?.close();
});

describe("DouYinPlayerRuntime & acyclic player module architecture", () => {
  it("resolves active player by priority: active data-e2e marker > recent play video", () => {
    const rt = new DouYinPlayerRuntime();
    let activeChangeEvents = 0;
    rt.addEventListener("activechange", () => {
      activeChangeEvents++;
    });

    const video1 = makeMockDomElement("video");
    video1.src = "https://cdn.example.com/v1.mp4";
    const player1 = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    player1.__reactFiber$1 = { memoizedProps: { awemeInfo: { awemeId: "aweme-1" } } };
    player1.appendChild(video1);

    const video2 = makeMockDomElement("video");
    video2.src = "https://cdn.example.com/v2.mp4";
    const player2 = makeMockDomElement("div", { "data-e2e": "feed-active-video" }, ["basePlayerContainer"]);
    player2.__reactFiber$2 = { memoizedProps: { awemeInfo: { awemeId: "aweme-2" } } };
    player2.appendChild(video2);

    // Without active marker in document, recent played video1 wins.
    const originalQuerySelector = document.querySelector;
    document.querySelector = () => null;
    try {
      const ctx1 = rt.setActiveFromVideo(video1);
      assert.equal(ctx1?.root, player1);
      assert.equal(ctx1?.awemeId, "aweme-1");
      assert.equal(rt.resolveCurrent()?.root, player1);
      assert.equal(activeChangeEvents, 1);

      // Once Douyin marks player2 as [data-e2e="feed-active-video"], priority 1 overrides video1.
      document.querySelector = (sel) => (sel.includes("feed-active-video") ? player2 : null);
      const ctx2 = rt.resolveCurrent();
      assert.equal(ctx2?.root, player2);
      assert.equal(ctx2?.awemeId, "aweme-2");
      assert.equal(activeChangeEvents, 2);
      assert.equal(extractAwemeInfoFromElement(video2)?.awemeId, "aweme-2");
    } finally {
      document.querySelector = originalQuerySelector;
      rt.reset();
    }
  });

  it("emits activechange on same-root awemeId reuse, ignores paused offscreen preload, and falls through sub-root fibers", () => {
    const rt = new DouYinPlayerRuntime();
    let activeChanges = 0;
    rt.addEventListener("activechange", () => {
      activeChanges++;
    });

    const container = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const video = makeMockDomElement("video");
    video.src = "https://cdn.example.com/a1.mp4";
    video.paused = false;
    video.ended = false;
    container.__reactFiber$root = { memoizedProps: { awemeInfo: { awemeId: "reuse-1" } } };
    container.appendChild(video);

    // Sub-root child whose own fiber only has an unrelated `originData` must still resolve container's `awemeInfo`.
    const nestedChild = makeMockDomElement("div");
    nestedChild.__reactFiber$sub = { memoizedProps: { originData: { awemeId: "wrong-origin" } } };
    container.appendChild(nestedChild);
    assert.equal(extractAwemeInfoFromElement(nestedChild)?.awemeId, "reuse-1");

    const origQuerySelector = document.querySelector;
    const origQuerySelectorAll = document.querySelectorAll;
    const origAddEventListener = document.addEventListener;
    const origRemoveEventListener = document.removeEventListener;
    const docListeners = new Map();
    document.addEventListener = (type, fn) => {
      docListeners.set(type, fn);
    };
    document.removeEventListener = (type) => {
      docListeners.delete(type);
    };
    document.querySelector = () => null;
    document.querySelectorAll = () => [];
    const stopRuntime = rt.start();
    try {
      rt.setActiveFromVideo(video);
      assert.equal(rt.current?.awemeId, "reuse-1");
      assert.equal(activeChanges, 1);

      // Reusing the exact same container DOM for a new awemeId must emit activechange.
      container.__reactFiber$root = { memoizedProps: { awemeInfo: { awemeId: "reuse-2" } } };
      rt.resolveCurrent();
      assert.equal(rt.current?.awemeId, "reuse-2");
      assert.equal(activeChanges, 2);

      // An offscreen paused preloaded video firing `loadedmetadata` must NOT hijack the playing video.
      const preloadContainer = makeMockDomElement("div", {}, ["basePlayerContainer"]);
      const preloadVideo = makeMockDomElement("video");
      preloadVideo.src = "https://cdn.example.com/preload.mp4";
      preloadVideo.paused = true;
      preloadVideo.ended = false;
      preloadContainer.__reactFiber$pre = { memoizedProps: { awemeInfo: { awemeId: "preload-99" } } };
      preloadContainer.appendChild(preloadVideo);
      docListeners.get("loadedmetadata")?.({ target: preloadVideo });
      assert.equal(rt.current?.awemeId, "reuse-2");
      assert.equal(activeChanges, 2);

      // findPlayerVideoForElement must return null outside any player root rather than grabbing page videos.
      const detachedBtn = makeMockDomElement("div");
      const wrapper = makeMockDomElement("div");
      wrapper.appendChild(detachedBtn);
      wrapper.appendChild(container);
      assert.equal(findPlayerVideoForElement(detachedBtn), null);
    } finally {
      stopRuntime();
      document.addEventListener = origAddEventListener;
      document.removeEventListener = origRemoveEventListener;
      document.querySelector = origQuerySelector;
      document.querySelectorAll = origQuerySelectorAll;
      rt.reset();
    }
  });

  it("has zero runtime circular dependencies across the entire src/main/video module graph", () => {
    const videoRoot = path.resolve(playerSrcDir, "..");
    const tsFiles = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (full.endsWith(".ts")) tsFiles.push(full);
      }
    };
    walk(videoRoot);

    const graph = new Map();
    for (const file of tsFiles) {
      const source = fs.readFileSync(file, "utf8");
      const deps = [];
      for (const match of source.matchAll(/^import\s+(?!type\b)[\s\S]*?from\s+["'](\.[^"']+)["']/gm)) {
        const targetFile = path.resolve(path.dirname(file), `${match[1]}.ts`);
        if (fs.existsSync(targetFile)) {
          deps.push(targetFile);
        }
      }
      graph.set(file, deps);
    }

    const visiting = new Set();
    const visited = new Set();
    const cycles = [];
    const dfs = (node, stack) => {
      visiting.add(node);
      stack.push(node);
      for (const dep of graph.get(node) ?? []) {
        if (visiting.has(dep)) {
          cycles.push(
            stack
              .slice(stack.indexOf(dep))
              .concat(dep)
              .map((p) => path.relative(videoRoot, p))
          );
        } else if (!visited.has(dep)) {
          dfs(dep, stack);
        }
      }
      stack.pop();
      visiting.delete(node);
      visited.add(node);
    };
    for (const file of tsFiles) {
      if (!visited.has(file)) {
        dfs(file, []);
      }
    }
    assert.deepEqual(cycles, []);
  });

  it("invalidates old PlayerContext immediately when a virtual-list root is reused before new awemeId mounts, and disposes detached roots deterministically", () => {
    const store = new AwemeStore();
    for (let index = 1; index <= 70; index++) {
      store.recordNetworkAweme({ aweme_id: `vid-${index}`, desc: `视频${index}` });
    }
    const rt = new DouYinPlayerRuntime({ awemeStore: store });
    const events = [];
    for (const type of ["player:mounted", "player:identitychange", "player:activechange", "player:disposed"]) {
      rt.addEventListener(type, (evt) => {
        events.push({ type, detail: evt.detail });
      });
    }

    const root = makeMockDomElement("div", { "data-e2e": "feed-active-video" }, ["basePlayerContainer"]);
    const video = makeMockDomElement("video");
    video.src = "https://cdn.example.com/vid-1.mp4";
    video.paused = false;
    video.ended = false;
    root.__reactFiber$a = { memoizedProps: { awemeInfo: { awemeId: "vid-1" } } };
    root.appendChild(video);

    try {
      // Mount Video A ("vid-1") and activate it -> pinned in AwemeStore even when trimmed to 64.
      const ctxA = rt.setActiveFromVideo(video);
      assert.equal(ctxA?.generation, 1);
      assert.equal(ctxA?.awemeId, "vid-1");
      assert.equal(ctxA?.identityKey, "aweme:vid-1");
      const signalA = ctxA.abortController.signal;
      assert.equal(signalA.aborted, false);
      store.trim(500, 64);
      assert.equal(store.hasHot("vid-1"), true);

      // Virtual list reuses the exact same root for Video B: video.src changes, Fiber temporarily cleared (awemeId delayed 1 batch).
      delete root.__reactFiber$a;
      video.src = "https://cdn.example.com/vid-70.mp4";
      const ctxTransitional = rt.getOrCreateContext(root, video);
      // Old context AbortController MUST abort immediately and stale awemeId "vid-1" MUST NOT remain!
      assert.equal(signalA.aborted, true);
      assert.equal(ctxTransitional.generation, 2);
      assert.equal(ctxTransitional.awemeId, undefined);
      assert.equal(ctxTransitional.identityKey, "src:https://cdn.example.com/vid-70.mp4");
      assert.equal(ctxTransitional.abortController.signal.aborted, false);
      const signalTransitional = ctxTransitional.abortController.signal;

      // One mutation batch later, React mounts Video B's Fiber ("vid-70").
      root.__reactFiber$b = { memoizedProps: { awemeInfo: { awemeId: "vid-70" } } };
      const resolved = rt.resolveAwemeIdentity(video);
      assert.equal(signalTransitional.aborted, true);
      assert.equal(resolved.awemeId, "vid-70");
      assert.equal(resolved.context?.generation, 3);
      assert.equal(resolved.context?.identityKey, "aweme:vid-70");
      const signalB = resolved.context.abortController.signal;

      // Repeated identity lookups on unchanged (root, generation) return the cached object cleanly.
      const resolvedAgain = rt.resolveAwemeIdentity(video);
      assert.equal(resolvedAgain.awemeInfo, resolved.awemeInfo);
      assert.equal(resolvedAgain.context?.generation, 3);

      // Replacing an ancestor `.return` fiber while keeping the same host fiber must invalidate cache immediately!
      const newOwnerFiber = { memoizedProps: { awemeInfo: { awemeId: "vid-71" } } };
      root.__reactFiber$b.memoizedProps = {};
      root.__reactFiber$b.return = newOwnerFiber;
      const promotedNext = rt.setActiveFromVideo(video);
      assert.equal(signalB.aborted, true);
      assert.equal(promotedNext?.awemeId, "vid-71");
      assert.equal(promotedNext?.generation, 4);
      const lastActiveEvt = events.filter((e) => e.type === "player:activechange").at(-1);
      assert.equal(lastActiveEvt?.detail.previousIdentityKey, "aweme:vid-1");
      const signalC = promotedNext.abortController.signal;

      // Disconnecting the root and pruning disposes the context deterministically and aborts signalC.
      assert.equal(rt.getTrackedRootCount(), 1);
      root.isConnected = false;
      const pruned = rt.pruneDisconnectedContexts();
      assert.equal(pruned, 1);
      assert.equal(signalC.aborted, true);
      assert.equal(rt.getTrackedRootCount(), 0);
      assert.equal(rt.current, null);

      assert.deepEqual(
        events.map((e) => e.type),
        [
          "player:mounted",
          "player:activechange",
          "player:identitychange",
          "player:identitychange",
          "player:identitychange",
          "player:activechange",
          "player:disposed",
        ]
      );
    } finally {
      rt.reset();
    }
  });

  it("replaces ALL repeated placeholders in download filename templates, isolates doubleClickAction paused state per video, and hoists detail count selectors", async () => {
    const fileName = transformDownloadFileName(
      {
        nickname: "作者A",
        awemeId: "12345",
        desc: "测试",
      },
      "{nickname}-{awemeId}-{nickname}-{awemeId}-{desc}"
    );
    assert.equal(fileName, "作者A-12345-作者A-12345-测试");

    // Verify doubleClickAction tracks paused state per <video> via WeakMap rather than sharing one variable.
    const origAddEventListener = document.addEventListener;
    const origRemoveEventListener = document.removeEventListener;
    const clickHandlers = [];
    document.addEventListener = (type, fn) => {
      if (type === "click") clickHandlers.push(fn);
    };
    document.removeEventListener = () => {};

    let playCallsB = 0;
    let pauseCallsB = 0;
    let pauseCallsA = 0;
    const videoA = makeMockDomElement("video");
    videoA.paused = true;
    videoA.play = () => {};
    videoA.pause = () => {
      pauseCallsA++;
    };
    const slideA = makeMockDomElement("div", {}, ["slider-video"]);
    slideA.appendChild(videoA);

    const videoB = makeMockDomElement("video");
    videoB.paused = false;
    videoB.play = () => {
      playCallsB++;
    };
    videoB.pause = () => {
      pauseCallsB++;
    };
    const slideB = makeMockDomElement("div", {}, ["slider-video"]);
    slideB.appendChild(videoB);

    const origDispatchEvent = document.dispatchEvent;
    document.dispatchEvent = () => true;
    const origBodyDispatch = document.body.dispatchEvent;
    document.body.dispatchEvent = () => true;
    try {
      const stop = doubleClickAction("website-fullscreen");
      assert.ok(clickHandlers.length >= 1);
      const clickHandler = clickHandlers[clickHandlers.length - 1];
      const makeClickEvt = (target) => {
        const evt = new Event("click", { bubbles: true, cancelable: true });
        Object.defineProperty(evt, "target", { value: target, configurable: true });
        Object.defineProperty(evt, "currentTarget", { value: document, configurable: true });
        evt.composedPath = () => [target, target.parentElement].filter(Boolean);
        return evt;
      };

      // 1. Single click on paused videoA settles after 288ms checkClickTime and records videoA -> paused=true.
      clickHandler(makeClickEvt(slideA));
      await new Promise((resolve) => setTimeout(resolve, 320));

      // 2. Double click on playing videoB (isDouble fires without single-click on videoB)
      //    must NOT inherit videoA's paused=true state!
      clickHandler(makeClickEvt(slideB));
      clickHandler(makeClickEvt(slideB));
      assert.equal(pauseCallsB, 0);
      assert.equal(playCallsB, 1);

      // 3. Double click on videoA itself still restores videoA's recorded paused=true state.
      clickHandler(makeClickEvt(slideA));
      clickHandler(makeClickEvt(slideA));
      assert.equal(pauseCallsA, 1);
      stop();
    } finally {
      document.addEventListener = origAddEventListener;
      document.removeEventListener = origRemoveEventListener;
      document.dispatchEvent = origDispatchEvent;
      document.body.dispatchEvent = origBodyDispatch;
    }

    // Verify showCompleteLikeCommentCollectShareCount hoists detail-page global selectors outside container loop.
    const origLocationHref = globalThis.location.href;
    const origLocationPathname = globalThis.location.pathname;
    const origDocQuerySelector = document.querySelector;
    const origDocQuerySelectorAll = document.querySelectorAll;
    const origSchedRegister = DouYinMutationScheduler.register;
    const origAjaxHooker = DouYinNetWorkHook.__ajaxHooker;
    DouYinNetWorkHook.__ajaxHooker = { hook: () => ({ remove() {} }) };

    globalThis.location.href = "https://www.douyin.com/video/777777";
    globalThis.location.pathname = "/video/777777";
    let detailQueryCalls = 0;
    const spanDigg = makeMockDomElement("span");
    const spanComment = makeMockDomElement("span");
    const spanCollect = makeMockDomElement("span");
    const spanShare = makeMockDomElement("span");
    const c1 = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    c1.__reactFiber$1 = {
      memoizedProps: {
        awemeInfo: {
          awemeId: "detail-1",
          stats: { diggCount: 11, commentCount: 22, collectCount: 33, shareCount: 44 },
        },
      },
    };
    const c2 = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    c2.__reactFiber$2 = {
      memoizedProps: {
        awemeInfo: {
          awemeId: "detail-2",
          stats: { diggCount: 101, commentCount: 202, collectCount: 303, shareCount: 404 },
        },
      },
    };
    let capturedRun;
    DouYinMutationScheduler.register = (task) => {
      capturedRun = task.run;
      return () => {};
    };
    document.querySelectorAll = (sel) => {
      if (sel === ".basePlayerContainer") return [c1, c2];
      if (sel.includes("detail-video-info")) {
        detailQueryCalls++;
        if (sel.includes("nth-child(1)")) return [spanDigg];
        if (sel.includes("nth-child(2)")) return [spanComment];
        if (sel.includes("nth-child(3)")) return [spanCollect];
        if (sel.includes("nth-child(4)")) return [spanShare];
      }
      return [];
    };
    try {
      const stopCounts = showCompleteLikeCommentCollectShareCount();
      capturedRun({
        isFullScan: true,
        reason: "immediate",
        recordCount: 0,
        records: [],
        addedElements: [],
        mutationTargets: [],
        attributeTargets: [],
      });
      // 2 containers on detail page -> only 4 global detail queries total (hoisted outside container loop, NOT 8!),
      // and the first/primary container's detail counts are preserved instead of overwritten by secondary containers.
      assert.equal(detailQueryCalls, 4);
      assert.equal(spanDigg.textContent, "11");
      assert.equal(spanShare.textContent, "44");
      stopCounts();
    } finally {
      globalThis.location.href = origLocationHref;
      globalThis.location.pathname = origLocationPathname;
      document.querySelector = origDocQuerySelector;
      document.querySelectorAll = origDocQuerySelectorAll;
      DouYinMutationScheduler.register = origSchedRegister;
      DouYinNetWorkHook.__ajaxHooker = origAjaxHooker;
    }
  });
});

describe("PlayerControlExtensionRegistry", () => {
  it("does NOT call stale unmount on a re-registered extension of the same id", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalQuerySelectorAll = document.querySelectorAll;
    DouYinMutationScheduler.register = () => () => {};
    document.querySelectorAll = () => [];

    let firstUnmounts = 0;
    let secondUnmounts = 0;
    try {
      const stopFirst = PlayerControlExtensionRegistry.register({
        id: "download",
        order: 10,
        mount: () => null,
        unmount: () => {
          firstUnmounts++;
        },
      });
      const stopSecond = PlayerControlExtensionRegistry.register({
        id: "download",
        order: 10,
        mount: () => null,
        unmount: () => {
          secondUnmounts++;
        },
      });
      // Re-registering already unmounted the first instance once.
      assert.equal(firstUnmounts, 1);

      // Calling the stale handle from the first registration must NOT unmount again or touch the new registration.
      stopFirst();
      assert.equal(firstUnmounts, 1);
      assert.equal(secondUnmounts, 0);
      assert.deepEqual(PlayerControlExtensionRegistry.getRegisteredIds(), ["download"]);

      stopSecond();
      assert.equal(secondUnmounts, 1);
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      DouYinMutationScheduler.register = originalRegister;
      document.querySelectorAll = originalQuerySelectorAll;
    }
  });
  it("shares a single MutationScheduler observer and orders extensions deterministically by order", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalQuerySelectorAll = document.querySelectorAll;

    const playerRoot = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const controlsRoot = makeMockDomElement("xg-right-grid");
    const existingControl = makeMockDomElement("xg-icon", {}, ["native-btn"]);
    controlsRoot.appendChild(existingControl);
    playerRoot.appendChild(controlsRoot);

    let schedulerRegisterCount = 0;
    let schedulerStopCount = 0;
    DouYinMutationScheduler.register = () => {
      schedulerRegisterCount++;
      return () => {
        schedulerStopCount++;
      };
    };
    document.querySelectorAll = (sel) => (sel.includes("xg-right-grid") ? [controlsRoot] : []);

    let unmountDownload = 0;
    let unmountParse = 0;
    try {
      // Register higher order (20) FIRST, then lower order (10) SECOND.
      const stopParse = PlayerControlExtensionRegistry.register({
        id: "filter-info",
        order: 20,
        targetKinds: ["video"],
        mount({ controlsRoot: root }) {
          return root.querySelector(".ext-parse") ?? makeMockDomElement("xg-icon", {}, ["ext-parse"]);
        },
        unmount() {
          unmountParse++;
        },
      });
      const stopDownload = PlayerControlExtensionRegistry.register({
        id: "download",
        order: 10,
        targetKinds: ["video"],
        mount({ controlsRoot: root }) {
          return root.querySelector(".ext-download") ?? makeMockDomElement("xg-icon", {}, ["ext-download"]);
        },
        unmount() {
          unmountDownload++;
        },
      });

      PlayerControlExtensionRegistry.reconcileNow();

      assert.equal(schedulerRegisterCount, 1);
      assert.equal(controlsRoot.children.length, 2);
      const slot = controlsRoot.children[0];
      assert.equal(slot.getAttribute("data-dy-extension-slot"), "true");
      assert.equal(slot.children.length, 2);
      assert.equal(slot.children[0].matches(".ext-download"), true);
      assert.equal(slot.children[1].matches(".ext-parse"), true);
      assert.equal(controlsRoot.children[1], existingControl);

      stopParse();
      assert.equal(unmountParse, 1);
      assert.equal(schedulerStopCount, 0);

      stopDownload();
      assert.equal(unmountDownload, 1);
      assert.equal(schedulerStopCount, 1);
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      DouYinMutationScheduler.register = originalRegister;
      document.querySelectorAll = originalQuerySelectorAll;
    }
  });

  it("isolates a throwing extension mount so sibling extensions still mount cleanly", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalQuerySelectorAll = document.querySelectorAll;
    const playerRoot = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const controlsRoot = makeMockDomElement("xg-right-grid");
    playerRoot.appendChild(controlsRoot);

    DouYinMutationScheduler.register = () => () => {};
    document.querySelectorAll = (sel) => (sel.includes("xg-right-grid") ? [controlsRoot] : []);

    try {
      PlayerControlExtensionRegistry.register({
        id: "broken-ext",
        order: 10,
        targetKinds: ["video"],
        mount() {
          throw new Error("extension exploded");
        },
      });
      PlayerControlExtensionRegistry.register({
        id: "healthy-ext",
        order: 20,
        targetKinds: ["video"],
        mount({ controlsRoot: root }) {
          return root.querySelector(".healthy-btn") ?? makeMockDomElement("xg-icon", {}, ["healthy-btn"]);
        },
      });

      assert.doesNotThrow(() => {
        PlayerControlExtensionRegistry.reconcileNow();
      });
      assert.equal(controlsRoot.children.length, 1);
      const slot = controlsRoot.children[0];
      assert.equal(slot.getAttribute("data-dy-extension-slot"), "true");
      assert.equal(slot.children.length, 1);
      assert.equal(slot.children[0].matches(".healthy-btn"), true);
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      DouYinMutationScheduler.register = originalRegister;
      document.querySelectorAll = originalQuerySelectorAll;
    }
  });

  it("tracks per-PlayerContext extension instances, cleans up on player:disposed, and reacts to player:identitychange", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalQuerySelectorAll = document.querySelectorAll;

    const playerRoot1 = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const controlsRoot1 = makeMockDomElement("xg-right-grid");
    const video1 = makeMockDomElement("video");
    video1.src = "https://cdn.example.com/a.mp4";
    playerRoot1.appendChild(video1);
    playerRoot1.appendChild(controlsRoot1);

    const playerRoot2 = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const controlsRoot2 = makeMockDomElement("xg-right-grid");
    const video2 = makeMockDomElement("video");
    video2.src = "https://cdn.example.com/b.mp4";
    playerRoot2.appendChild(video2);
    playerRoot2.appendChild(controlsRoot2);

    DouYinMutationScheduler.register = () => () => {};
    document.querySelectorAll = (sel) => (sel.includes("xg-right-grid") ? [controlsRoot1, controlsRoot2] : []);

    const identityUpdates = [];
    const cleanedRoots = [];
    let remountCount = 0;

    try {
      douYinPlayerRuntime.reset();
      douYinPlayerRuntime.getOrCreateContext(playerRoot1, video1);
      douYinPlayerRuntime.getOrCreateContext(playerRoot2, video2);

      PlayerControlExtensionRegistry.register({
        id: "in-place-ext",
        order: 10,
        targetKinds: ["video"],
        mount({ playerRoot }) {
          const $el = makeMockDomElement("xg-icon", {}, ["ext-in-place"]);
          return {
            element: $el,
            onIdentityChange(nextCtx) {
              identityUpdates.push({
                root: nextCtx.root,
                generation: nextCtx.generation,
                identity: nextCtx.identityKey,
              });
            },
            cleanup() {
              cleanedRoots.push(playerRoot);
              $el.remove();
            },
          };
        },
      });

      PlayerControlExtensionRegistry.register({
        id: "remount-ext",
        order: 20,
        targetKinds: ["video"],
        remountOnIdentityChange: true,
        mount({ playerContext }) {
          remountCount++;
          const $el = makeMockDomElement("xg-icon", { "data-gen": String(playerContext?.generation ?? 0) }, [
            "ext-remount",
          ]);
          return {
            element: $el,
            cleanup() {
              $el.remove();
            },
          };
        },
      });

      PlayerControlExtensionRegistry.reconcileNow();
      assert.equal(PlayerControlExtensionRegistry.getMountedInstanceCount(), 4);
      const slot1 = controlsRoot1.querySelector('[data-dy-extension-slot="true"]');
      const slot2 = controlsRoot2.querySelector('[data-dy-extension-slot="true"]');
      assert.ok(slot1);
      assert.ok(slot2);
      assert.equal(slot1.children.length, 2);
      assert.equal(slot2.children.length, 2);
      assert.equal(remountCount, 2);

      // Virtual list reuse on playerRoot1 -> triggers player:identitychange
      video1.src = "https://cdn.example.com/a-next.mp4";
      douYinPlayerRuntime.getOrCreateContext(playerRoot1, video1);
      assert.equal(identityUpdates.length, 1);
      assert.equal(identityUpdates[0].root, playerRoot1);
      assert.equal(identityUpdates[0].generation, 2);
      assert.equal(remountCount, 3, "remountOnIdentityChange extension must remount for playerRoot1 only");
      assert.equal(slot1.children[0].matches(".ext-in-place"), true);
      assert.equal(slot1.children[1].matches(".ext-remount"), true);
      assert.equal(slot1.children[1].getAttribute("data-gen"), "2");

      // Disposing playerRoot1 cleans up ONLY playerRoot1 instances and removes its empty slot, leaving playerRoot2 untouched
      douYinPlayerRuntime.disposeContext(playerRoot1);
      assert.deepEqual(cleanedRoots, [playerRoot1]);
      assert.equal(controlsRoot1.children.length, 0);
      assert.equal(slot2.children.length, 2);
      assert.equal(PlayerControlExtensionRegistry.getMountedInstanceCount(), 2);
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      douYinPlayerRuntime.reset();
      DouYinMutationScheduler.register = originalRegister;
      document.querySelectorAll = originalQuerySelectorAll;
    }
  });

  it("does not misclassify a feed-live controlsRoot nested under .basePlayerContainer as video", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalQuerySelectorAll = document.querySelectorAll;
    const originalGetComputedStyle = globalThis.window.getComputedStyle;

    const baseContainer = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const feedLive = makeMockDomElement("div", { "data-e2e": "feed-live" });
    const liveControlsRoot = makeMockDomElement("div", {}, ["douyin-player-controls-right"]);
    liveControlsRoot.getBoundingClientRect = () => ({
      width: 120,
      height: 32,
      top: 10,
      left: 10,
      right: 130,
      bottom: 42,
    });
    liveControlsRoot.getClientRects = () => [{ width: 120, height: 32 }];
    liveControlsRoot.offsetWidth = 120;
    liveControlsRoot.offsetHeight = 32;
    baseContainer.appendChild(feedLive);
    feedLive.appendChild(liveControlsRoot);

    globalThis.window.getComputedStyle = () => ({ display: "flex", visibility: "visible", opacity: "1" });
    DouYinMutationScheduler.register = () => () => {};
    document.querySelectorAll = (sel) => {
      if (sel.includes(".basePlayerContainer") || sel.includes('[data-e2e="feed-live"]')) {
        return [liveControlsRoot];
      }
      return [];
    };

    const mountedKinds = [];
    try {
      PlayerControlExtensionRegistry.register({
        id: "video-only-download",
        order: 10,
        targetKinds: ["video"],
        mount({ targetKind }) {
          mountedKinds.push(`download:${targetKind}`);
          return makeMockDomElement("xg-icon", {}, ["ext-dl"]);
        },
      });
      PlayerControlExtensionRegistry.register({
        id: "live-and-video-parse",
        order: 20,
        targetKinds: ["video", "live"],
        mount({ targetKind }) {
          mountedKinds.push(`parse:${targetKind}`);
          return makeMockDomElement("xg-icon", {}, ["ext-parse"]);
        },
      });

      PlayerControlExtensionRegistry.reconcileNow();
      assert.deepEqual(mountedKinds, ["parse:live"]);
      assert.equal(liveControlsRoot.children.length, 1);
      const liveSlot = liveControlsRoot.children[0];
      assert.equal(liveSlot.getAttribute("data-dy-extension-slot"), "true");
      assert.equal(liveSlot.children.length, 1);
      assert.equal(liveSlot.children[0].matches(".ext-parse"), true);
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      DouYinMutationScheduler.register = originalRegister;
      document.querySelectorAll = originalQuerySelectorAll;
      globalThis.window.getComputedStyle = originalGetComputedStyle;
    }
  });
});

describe("Quality setting cleanup & menu-only hook mode", () => {
  it("chooseQuality writes sessionStorage immediately without setInterval and resyncs on activechange", () => {
    const originalSetInterval = globalThis.setInterval;
    let intervalCalls = 0;
    globalThis.setInterval = (...args) => {
      intervalCalls++;
      return originalSetInterval(...args);
    };
    globalThis.sessionStorage.clear();

    let stopQuality;
    try {
      stopQuality = chooseQuality(-2);
      assert.equal(intervalCalls, 0);
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "超清 4K");

      // Simulate Douyin overwriting MANUAL_SWITCH -> next active player change restores 4K without polling.
      globalThis.sessionStorage.setItem("MANUAL_SWITCH", JSON.stringify({ gearName: "标清 540P" }));
      douYinPlayerRuntime.dispatchEvent(new Event("activechange"));
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "超清 4K");
    } finally {
      stopQuality?.();
      globalThis.setInterval = originalSetInterval;
    }
  });

  it("chooseVideoDefinition reacts to Panel value changes in current route and detaches listener when set to -999", () => {
    const key = "chooseVideoDefinition";
    Panel.setDefaultValue(key, -2);
    Panel.setValue(key, -2);
    globalThis.sessionStorage.clear();

    const noop = () => {};
    const target = {
      fullScreen: noop,
      autoEnterElementFullScreen: () => noop,
      doubleClickAction: noop,
      chooseQuality,
      chooseVideoRate: noop,
      supportVideoDownloader: noop,
      hookCopyLinkButton: noop,
      changeBackgroundColor: noop,
      autoHideBottomControls: noop,
      rightToolBarAutoHide: noop,
      waitToRemovePauseDialog: noop,
      removeStyleBottom: noop,
      disableRightToolbarTransform: noop,
      objectFit: noop,
      playbackrate: noop,
      allowSelectTitleText: noop,
      playerCollectShowScroll: noop,
      commentTimeJump: noop,
      showCompleteLikeCommentCollectShareCount: noop,
    };

    try {
      registerVideoPlayerSettingBindings(target);
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "超清 4K");

      // Switch to 1080P (1) without changing route -> updates immediately and resyncs on activechange.
      Panel.setValue(key, 1);
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "高清 1080P");
      globalThis.sessionStorage.setItem("MANUAL_SWITCH", JSON.stringify({ gearName: "标清 540P" }));
      douYinPlayerRuntime.dispatchEvent(new Event("activechange"));
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "高清 1080P");

      // Switch to None (-999) -> old activechange listener must be removed so MANUAL_SWITCH is not overwritten.
      Panel.setValue(key, -999);
      globalThis.sessionStorage.setItem("MANUAL_SWITCH", JSON.stringify({ gearName: "标清 540P" }));
      douYinPlayerRuntime.dispatchEvent(new Event("activechange"));
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "标清 540P");
    } finally {
      douYinFeatureRuntime.cleanupScope("route");
      DouYinLifecycle.cleanupScope("route");
      Panel.setValue(key, -2);
    }
  });

  it("hookVideoQuality menu-only mode unlocks AB config & ajaxHooker response without spoofing capabilities", () => {
    const origDecodingInfo = async () => ({ supported: false, smooth: false, powerEfficient: false });
    const origGetParameter = (pname) => `real:${pname}`;
    const origCanPlayType = () => "";
    const origIsTypeSupported = () => false;

    class MockMC {}
    MockMC.prototype.decodingInfo = origDecodingInfo;
    class MockGL {}
    MockGL.prototype.getParameter = origGetParameter;
    class MockMedia {}
    MockMedia.prototype.canPlayType = origCanPlayType;
    const MockMS = { isTypeSupported: origIsTypeSupported };
    const navProto = {};
    Object.defineProperty(navProto, "hardwareConcurrency", { configurable: true, get: () => 4 });
    const mockNav = Object.create(navProto);

    const storage = new MemoryStorage();
    storage.setItem("__tea_sdk_ab_version_1", JSON.stringify({ data: { has_2k: { val: 0, vid: "" } } }));

    let hooked = false;
    let hookCb = null;
    const mockAjaxHooker = {
      hook(cb) {
        hooked = true;
        hookCb = cb;
        return {
          remove() {
            hooked = false;
          },
        };
      },
    };

    const win = {
      MediaCapabilities: MockMC,
      WebGLRenderingContext: MockGL,
      HTMLMediaElement: MockMedia,
      MediaSource: MockMS,
      navigator: mockNav,
      localStorage: storage,
    };

    const cleanup = DouYinNetWorkHook.hookVideoQuality({
      mode: "menu-only",
      targetWindow: win,
      ajaxHooker: mockAjaxHooker,
    });

    assert.equal(hooked, true);
    assert.equal(JSON.parse(storage.getItem("__tea_sdk_ab_version_1")).data.has_2k.val, 1);
    assert.equal(JSON.parse(storage.getItem("__tea_sdk_ab_version_1")).data.has_hdr.val, 1);

    // Verify `/service/2/abtest_config/` ajax response rewriting works in menu-only mode.
    const abReq = { url: "https://www.douyin.com/service/2/abtest_config/?aid=6383", response: undefined };
    hookCb(abReq);
    assert.equal(typeof abReq.response, "function");
    const abResp = { responseText: JSON.stringify({ data: { has_2k: { val: 0 }, has_hdr: { val: 0 } } }) };
    abReq.response(abResp);
    const rewrittenAb = JSON.parse(abResp.responseText);
    assert.equal(rewrittenAb.data.has_2k.val, 1);
    assert.equal(rewrittenAb.data.has_hdr.val, 1);

    // Capabilities must stay completely untouched in menu-only mode.
    assert.equal(win.MediaCapabilities.prototype.decodingInfo, origDecodingInfo);
    assert.equal(win.WebGLRenderingContext.prototype.getParameter, origGetParameter);
    assert.equal(win.HTMLMediaElement.prototype.canPlayType, origCanPlayType);
    assert.equal(win.MediaSource.isTypeSupported, origIsTypeSupported);
    assert.equal(win.navigator.hardwareConcurrency, 4);

    cleanup();
    assert.equal(hooked, false);
    assert.equal(JSON.parse(storage.getItem("__tea_sdk_ab_version_1")).data.has_2k.val, 0);
  });
});
