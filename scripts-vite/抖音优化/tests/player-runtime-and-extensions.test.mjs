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
      if (selector === "*") return true;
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

  it("文件名按字面保留视频与音乐字段中的替换符和占位符", () => {
    const literal = "$&-$$-$`-$'-{author}";
    assert.equal(
      transformDownloadFileName({ title: literal, author: "歌手", duration: 0 }, "{title}-{author}-{duration}-{title}"),
      literal + "-歌手-0-" + literal
    );
    assert.equal(
      transformDownloadFileName({ desc: "A/$&:$$", nickname: "$`-$'" }, "{nickname}-{desc}-{desc}-{quality-t}"),
      "$`-$'-A_$&_$$-A_$&_$$-{quality-t}"
    );
    assert.equal(transformDownloadFileName({ "quality-t": 1080 }, "{quality-t}P"), "1080P");
    assert.equal(transformDownloadFileName({ title: "CON" }, "{title}"), "_");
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

    // 双击必须使用这对点击开始时的状态。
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
    videoB.play = async () => {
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

      clickHandler(makeClickEvt(slideA));
      clickHandler(makeClickEvt(slideB));
      videoB.paused = true;
      clickHandler(makeClickEvt(slideB));
      assert.equal(pauseCallsB, 0);
      assert.equal(playCallsB, 1);

      clickHandler(makeClickEvt(slideA));
      videoA.paused = false;
      clickHandler(makeClickEvt(slideA));
      assert.equal(pauseCallsA, 1);
      // 即使更早的单击留下暂停状态，这对点击也应保持播放。
      videoB.paused = false;
      clickHandler(makeClickEvt(slideB));
      videoB.paused = true;
      clickHandler(makeClickEvt(slideB));
      assert.equal(playCallsB, 2);
      videoA.src = "old.mp4";
      videoA.currentSrc = "old.mp4";
      clickHandler(makeClickEvt(slideA));
      videoA.src = "new.mp4";
      videoA.paused = true;
      const changed = makeClickEvt(slideA);
      clickHandler(changed);
      assert.equal(changed.defaultPrevented, false);
      assert.equal(pauseCallsA, 1);
      videoA.paused = false;
      clickHandler(makeClickEvt(slideA));
      assert.equal(pauseCallsA, 2);
      clickHandler(makeClickEvt(slideA));
      videoA.currentSrc = "new.mp4";
      const decoded = makeClickEvt(slideA);
      clickHandler(decoded);
      assert.equal(decoded.defaultPrevented, false);
      const preview = slideA.appendChild(makeMockDomElement("xg-right-grid")).appendChild(makeMockDomElement("video"));
      for (let i = 0; i < 2; i++) {
        const controlClick = makeClickEvt(preview);
        controlClick.composedPath = () => [preview, preview.parentElement, slideA];
        clickHandler(controlClick);
        assert.equal(controlClick.defaultPrevented, false);
      }
      videoA.paused = true;
      clickHandler(makeClickEvt(slideA));
      videoA.paused = false;
      document.body.dispatchEvent = () => {
        videoA.src = "replaced-by-shortcut.mp4";
        return true;
      };
      const replaced = makeClickEvt(slideA);
      clickHandler(replaced);
      assert.equal(replaced.defaultPrevented, true);
      assert.equal(pauseCallsA, 2);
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
  it("shares a single MutationScheduler observer and orders extensions deterministically by order", async (t) => {
    const page = makeMockDomElement("main");
    const { documentObservers } = await playerObservers(t, page);
    const playerRoot = page.appendChild(makeMockDomElement("div", {}, ["basePlayerContainer"]));
    const controlsRoot = playerRoot.appendChild(makeMockDomElement("xg-right-grid"));
    const existingControl = controlsRoot.appendChild(makeMockDomElement("xg-icon", {}, ["native-btn"]));
    const register = t.mock.method(DouYinMutationScheduler, "register");
    let unmountDownload = 0;
    let unmountParse = 0;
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

    assert.equal(
      register.mock.calls.filter(({ arguments: [task] }) => task.id === "player.controlExtensions").length,
      1
    );
    assert.equal(documentObservers(), 1);
    assert.equal(controlsRoot.children.length, 2);
    const slot = controlsRoot.children[0];
    assert.equal(slot.getAttribute("data-dy-extension-slot"), "true");
    assert.equal(slot.children.length, 2);
    assert.equal(slot.children[0].matches(".ext-download"), true);
    assert.equal(slot.children[1].matches(".ext-parse"), true);
    assert.equal(controlsRoot.children[1], existingControl);

    stopParse();
    assert.equal(unmountParse, 1);
    assert.equal(documentObservers(), 1);

    stopDownload();
    assert.equal(unmountDownload, 1);
    assert.equal(documentObservers(), 0);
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
  function qualityFixture(t) {
    const root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const video = root.appendChild(makeMockDomElement("video"));
    video.src = "https://cdn.example.com/clip";
    video.paused = false;
    video.getBoundingClientRect = () => ({ width: 640, height: 360, top: 0, left: 0, right: 640, bottom: 360 });
    const hitTest = document.elementsFromPoint;
    document.elementsFromPoint = () => [video];
    t.after(() => {
      if (hitTest) document.elementsFromPoint = hitTest;
      else delete document.elementsFromPoint;
    });
    const clicks = [];
    const handlers = new Map();
    t.mock.method(document, "addEventListener", (type, fn) => handlers.set(type, fn));
    t.mock.method(document, "removeEventListener", (type, fn) => {
      if (handlers.get(type) === fn) handlers.delete(type);
    });
    const menu = (labels, modern = false) => {
      const icon = root.appendChild(
        makeMockDomElement(modern ? "dy-icon" : "xg-icon", {}, [
          modern ? "douyin-player-playclarity-setting" : "xgplayer-playclarity-setting",
        ])
      );
      const gear = icon.appendChild(makeMockDomElement("div", {}, ["gear"]));
      const list = gear.appendChild(makeMockDomElement("div", {}, ["virtual"]));
      const items = labels.map((label) => {
        const item = list.appendChild(makeMockDomElement("div", {}, ["item"]));
        item.textContent = label;
        item.click = () => clicks.push(label);
        return item;
      });
      return { icon, items };
    };
    return { root, video, handlers, clicks, menu };
  }

  it("按当前作品实际解码的码流清单选档，保留偏好并尊重手选", (t) => {
    const { root, video, handlers, clicks, menu } = qualityFixture(t);
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    const {
      icon,
      items: [high, low],
    } = menu(["高清 1080P", "高清 720P", "标清 540P", "智能"]);
    const selectLow = low.click;
    low.click = () => {
      selectLow();
      sessionStorage.setItem("MANUAL_SWITCH", JSON.stringify({ gearName: "高清 720P", gearType: 2 }));
    };
    const current = { definition: 2, width: 1280, height: 720 };
    const streams = [
      { ...current, definition: "2" },
      { definition: 3, width: 960, height: 540 },
      { definition: "自动" },
    ];
    const player = { video, curDefinition: current, config: { definition: { list: streams } } };
    const awemeInfo = { awemeId: "101" };
    root.__reactFiber$root = { memoizedProps: { awemeInfo } };
    const props = { awemeInfo: { awemeId: "old" }, player };
    icon.__reactContainer$menu = { stateNode: { current: { memoizedState: { element: { props } } } } };
    douYinPlayerRuntime.reset();
    const stop = chooseQuality(-2);
    try {
      douYinPlayerRuntime.setActiveFromVideo(video);
      const playing = () => handlers.get("playing")({ target: video });
      video.videoWidth = 1280;
      video.videoHeight = 720;
      playing();
      props.awemeInfo = awemeInfo;
      player.video = makeMockDomElement("video");
      playing();
      player.video = video;
      video.videoHeight = 1080;
      playing();
      assert.deepEqual(clicks, [], "忽略旧作品、其他视频和切换中的码流");
      high.classList.add("selected");
      video.videoHeight = 720;
      const resize = () => handlers.get("resize")({ target: video });
      resize();
      assert.deepEqual(clicks, ["高清 720P"]);
      assert.equal(JSON.parse(sessionStorage.getItem("MANUAL_SWITCH")).gearType, -2, "单片降档不能污染下一条预加载");
      high.classList.remove("selected");
      low.classList.add("selected");
      playing();
      video.videoHeight = 1080;
      resize();
      video.videoHeight = 720;
      current.definition = "2";
      props.awemeInfo = { awemeId: "old" };
      resize();
      props.awemeInfo = awemeInfo;
      resize();
      assert.deepEqual(clicks, ["高清 720P"], "换源中的不一致不能撤回已经确认的降档");
      streams.push({ definition: 1, width: 1920, height: 1080 });
      playing();
      assert.deepEqual(clicks, ["高清 720P", "高清 1080P"]);
      assert.equal(JSON.parse(sessionStorage.getItem("MANUAL_SWITCH")).gearType, -2);
      low.classList.remove("selected");
      high.classList.add("selected");
      video.readyState = 4;
      playing();
      resize();
      douYinPlayerRuntime.dispatchEvent(new Event("activechange"));
      playing();
      assert.deepEqual(clicks, ["高清 720P", "高清 1080P", "高清 1080P"], "初选只更新菜单时，同作品重挂载也仅补选一次");
      handlers.get("click")({ target: low, isTrusted: true });
      assert.equal(handlers.has("resize"), false);
    } finally {
      stop();
      douYinPlayerRuntime.reset();
    }
  });

  it("有高档码流但实际停在低档时只纠正一次，缓冲中的旧帧不触发重选", (t) => {
    const { root, video, handlers, clicks, menu } = qualityFixture(t);
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    const { icon, items } = menu(["高清 1080P", "高清 720P", "标清 540P", "智能"]);
    items[0].classList.add("selected");
    const awemeInfo = { awemeId: "102" };
    root.__reactFiber$root = { memoizedProps: { awemeInfo } };
    const high = { definition: 1, width: 1922, height: 1080 };
    const low = { definition: 3, width: 1026, height: 576 };
    const alternate = { definition: "3", width: 962, height: 540 };
    const player = { video, curDefinition: high, config: { definition: { list: [high, low, alternate] } } };
    const props = { awemeInfo, player };
    icon.__reactContainer$menu = { stateNode: { current: { memoizedState: { element: { props } } } } };
    video.videoWidth = alternate.width;
    video.videoHeight = alternate.height;
    video.readyState = 4;
    const resize = () => handlers.get("resize")({ target: video });
    douYinPlayerRuntime.reset();
    const stop = chooseQuality(-2);
    try {
      douYinPlayerRuntime.setActiveFromVideo(video);
      resize();
      assert.deepEqual(clicks, [], "播放器已开始切至高档，等待旧帧播完");
      player.curDefinition = low;
      video.paused = true;
      resize();
      assert.deepEqual(clicks, []);
      video.paused = false;
      handlers.get("playing")({ target: video });
      resize();
      player.curDefinition = high;
      video.videoWidth = high.width;
      video.videoHeight = high.height;
      resize();
      video.videoWidth = low.width;
      video.videoHeight = low.height;
      player.curDefinition = low;
      resize();
      assert.deepEqual(clicks, ["高清 1080P"]);
    } finally {
      stop();
      douYinPlayerRuntime.reset();
    }
  });

  it("chooses only available gears at or below the preference and keeps manual overrides per clip", (t) => {
    const { root, video: firstVideo, handlers, clicks, menu } = qualityFixture(t);
    let video = firstVideo;
    let layers = [video];
    document.elementsFromPoint = () => layers;
    let task;
    t.mock.method(DouYinMutationScheduler, "register", (next) => {
      task = next;
      return () => {
        if (task === next) task = undefined;
      };
    });
    const play = (id) => {
      root.__reactFiber$root = { memoizedProps: { awemeInfo: { awemeId: id } } };
      douYinPlayerRuntime.setActiveFromVideo(video);
    };
    let stop;
    try {
      douYinPlayerRuntime.reset();
      for (const [labels, expected] of [
        [["720P", "1080PHDR", "2KHDR", "登录 4KHDR"], "2KHDR"],
        [["720P", "高清 1080PHDR", "会员专享 2K HDR"], "高清 1080PHDR"],
        [["2KHDR", "超清 2K", "付费 4K"], "超清 2K"],
        [["1080P HDR", "1080P", "2KHDRAW"], "1080P"],
      ]) {
        const hdr = menu(labels);
        stop = chooseQuality(-2);
        douYinPlayerRuntime.setActiveFromVideo(video);
        assert.deepEqual(clicks, [expected]);
        stop();
        douYinPlayerRuntime.reset();
        hdr.icon.remove();
        clicks.length = 0;
      }
      stop = chooseQuality(-2);
      let clip = menu(["智能", "720P", "超清 2K HDR", "超清 2K", "登录 4K", "4K", "付费 4K", "未知"]);
      clip.items[5].setAttribute("aria-disabled", "true");
      douYinPlayerRuntime.setActiveFromVideo(video);
      assert.deepEqual(clicks, ["超清 2K"]);
      task.run();
      assert.equal(clicks.length, 1);
      const stale = task;
      handlers.get("click")({ target: clip.items[1], isTrusted: true });
      sessionStorage.setItem("MANUAL_SWITCH", "user-choice");
      clip.icon.className = "xgplayer-playclarity-setting-unique-101-1";
      play("101");
      assert.equal(clicks.length, 1, "同一视频补齐作品 ID 后不得覆盖手选");
      assert.equal(sessionStorage.getItem("MANUAL_SWITCH"), "user-choice");
      assert.equal(task, undefined);
      const previous = clip;
      clip = menu(["4K", "高清"], true);
      clip.icon.className = "douyin-player-playclarity-setting-unique-102-1";
      task?.run();
      assert.equal(clicks.length, 1);
      play("102");
      assert.deepEqual(clicks, ["超清 2K", "4K"]);
      handlers.get("click")({ target: previous.items[1], isTrusted: true });
      assert.ok(task, "旧作品上的点击不得停用新作品的选档");
      const background = makeMockDomElement("div", {}, ["basePlayerContainer"]);
      background.appendChild(makeMockDomElement("video"));
      background.appendChild(previous.icon);
      previous.icon.className = "xgplayer-playclarity-setting-unique-102-1";
      douYinPlayerRuntime.resolveAwemeIdentity(background);
      handlers.get("click")({ target: previous.items[1], isTrusted: true });
      assert.ok(task, "非活动播放器即使菜单 ID 相同也不能接管手选");
      previous.icon.remove();
      assert.equal(JSON.parse(sessionStorage.getItem("MANUAL_SWITCH")).gearType, -2);
      clip.icon.remove();
      stale.run();
      stop();
      assert.equal(task, undefined);
      assert.equal(handlers.size, 0);

      // 菜单先给出作品 ID，手选导致媒体换源，随后播放器才得到相同作品 ID。
      douYinPlayerRuntime.reset();
      delete root.__reactFiber$root;
      clip = menu(["4K", "720P"]);
      clip.icon.className = "xgplayer-playclarity-setting-unique-102-1";
      clip.items[0].classList.add("selected");
      douYinPlayerRuntime.setActiveFromVideo(video);
      stop = chooseQuality(-2);
      handlers.get("click")({ target: clip.items[1], isTrusted: true });
      clip.items[0].classList.remove("selected");
      sessionStorage.setItem("MANUAL_SWITCH", "site-manual");
      video.src = "https://cdn.example.com/manual";
      douYinPlayerRuntime.setActiveFromVideo(video);
      assert.equal(sessionStorage.getItem("MANUAL_SWITCH"), "site-manual");
      assert.equal(task, undefined);
      play("102");
      assert.equal(task, undefined);
      assert.equal(clicks.length, 2);
      delete root.__reactFiber$root;
      video.src = "https://cdn.example.com/transition";
      douYinPlayerRuntime.setActiveFromVideo(video);
      clip.icon.className = "xgplayer-playclarity-setting-unique-109-1";
      play("109");
      assert.equal(clicks.pop(), "4K", "同一节点实际换片须恢复选档");
      assert.equal(clicks.length, 2);
      stop();
      clip.icon.remove();
      play("102");

      stop = chooseQuality(1);
      clip = menu(["4K", "720P", "自动"]);
      clip.icon.className = "xgplayer-playclarity-setting-unique-102-2";
      const panel = makeMockDomElement("div", {}, ["pops-shadow-container"]);
      layers = [makeMockDomElement("div"), video];
      task.run();
      assert.equal(clicks.length, 2);
      layers.unshift(panel);
      task.run();
      assert.equal(clicks.length, 2);
      layers = [panel, video];
      task.run();
      assert.equal(clicks.at(-1), "720P", "脚本设置面板不应阻止当前作品即时选档");
      layers = [video];
      clip.items[1].classList.add("disabled");
      task.run();
      assert.equal(clicks.at(-1), "自动");
      clip.icon.remove();
      clip = menu(["高清 1080P", "智能"], true);
      clip.icon.className = "douyin-player-playclarity-setting-unique-102-3";
      clip.items[0].classList.add("selected");
      task.run();
      assert.equal(clicks.length, 4);
      stop();
      stop = chooseQuality(0);
      assert.equal(clicks.at(-1), "智能");
      clip.icon.remove();
      clip = menu(["4K", "未知"]);
      task.run();
      assert.equal(clicks.length, 5);
      clip.icon.remove();
      stop();
      const track = makeMockDomElement("div");
      track.appendChild(makeMockDomElement("div", { "data-e2e": "feed-item" })).appendChild(root);
      const motionListeners = new Map();
      track.addEventListener = (type, fn) => motionListeners.set(type, fn);
      track.removeEventListener = (type, fn) => {
        if (motionListeners.get(type) === fn) motionListeners.delete(type);
      };
      let moving = false;
      track.getAnimations = () => (moving ? [{ transitionProperty: "transform", playState: "running" }] : []);
      const settle = (name) => {
        moving = false;
        motionListeners.get(name)?.({ target: track, propertyName: "transform" });
      };
      stop = chooseQuality(-2);
      for (const [id, label] of [
        ["103", "高清 1080P"],
        ["104", "清晰 720P"],
        ["105", "4K"],
      ]) {
        moving = true;
        play(id);
        const old = menu(["4K"]);
        if (id !== "104") old.icon.className = "xgplayer-playclarity-setting-unique-102-1";
        task.run();
        handlers.get("click")({ target: old.items[0], isTrusted: true });
        assert.ok(task, "归属不明的迟到菜单不应接管本代选档");
        clip = menu(["智能", label]);
        clip.icon.className = "douyin-player-playclarity-setting-unique-" + id + "-2";
        const count = clicks.length;
        task.run();
        handlers.get("playing")({ target: video });
        assert.equal(clicks.length, count, "播放已开始，但滑动尚未结束时不能提前选档");
        settle(id === "104" ? "transitioncancel" : "transitionend");
        assert.equal(clicks.length, count + 1);
        task.run();
        assert.equal(clicks.length, count + 1);
        old.icon.remove();
        clip.icon.remove();
      }
      assert.deepEqual(clicks.slice(5), ["高清 1080P", "清晰 720P", "4K"]);
      t.mock.timers.enable({ apis: ["setTimeout"] });
      let clock = 5000;
      t.mock.method(performance, "now", () => clock);
      clip = menu(["高清 1080P", "4K", "高清 720P"]);
      clip.icon.className = "xgplayer-playclarity-setting-unique-105-3";
      handlers.get("click")({ target: clip.items[2], isTrusted: true });
      assert.equal(task, undefined);
      clock += 1500;
      handlers.get("click")?.({ target: clip.items[0], isTrusted: true });
      assert.equal(task, undefined);
      // 同作品替换 video 后，旧的保护窗口已过，第三次手选必须重新计时。
      clock += 1500;
      const oldVideo = video;
      oldVideo.remove();
      video = root.appendChild(makeMockDomElement("video"));
      video.src = "https://cdn.example.com/rebuilt";
      video.paused = false;
      video.getBoundingClientRect = oldVideo.getBoundingClientRect;
      layers = [video];
      // 计数模块可先刷新身份，此时还没有触发下一次 play/activechange。
      const refreshed = douYinPlayerRuntime.resolveAwemeIdentity(root);
      assert.equal(refreshed.context.video, video);
      assert.equal(task, undefined);
      assert.equal(motionListeners.size, 0);
      assert.deepEqual([...handlers.keys()], ["click"]);
      handlers.get("click")({ target: clip.items[2], isTrusted: true });
      play("105");
      assert.equal(task, undefined);
      assert.equal(clicks.length, 8);
      clock += 80;
      clip.icon.remove();
      play("106");
      clip = menu(["高清 1080P", "4K"]);
      clip.icon.className = "xgplayer-playclarity-setting-unique-106-1";
      task.run();
      t.mock.timers.tick(1000);
      handlers.get("playing")({ target: video });
      assert.equal(clicks.length, 8, "手选后立即换片，应等站点对相邻作品的延迟换源完成");
      t.mock.timers.tick(200);
      assert.equal(clicks.length, 9);
      assert.equal(clicks.at(-1), "4K");
      handlers.get("click")({ target: clip.items[0], isTrusted: true });
      clip.icon.remove();
      moving = true;
      play("107");
      clip = menu(["高清 1080P"]);
      clip.icon.className = "xgplayer-playclarity-setting-unique-107-3";
      task.run();
      const live = makeMockDomElement("div", { "data-e2e": "feed-live" });
      live.appendChild(root);
      play("108");
      t.mock.timers.tick(1500);
      assert.equal(motionListeners.size, 0);
      settle("transitionend");
      assert.equal(clicks.length, 9, "换代后旧动画不能补点菜单");
      assert.equal(task, undefined);
      sessionStorage.setItem("MANUAL_SWITCH", "site-update");
      stop();
      assert.equal(handlers.size, 0);
      assert.equal(sessionStorage.getItem("MANUAL_SWITCH"), "site-update");
      stop = undefined;
    } finally {
      stop?.();
      douYinPlayerRuntime.reset();
      sessionStorage.clear();
    }
  });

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

  it("chooseVideoDefinition reacts to Panel value changes in current route and detaches listener when set to -999", async () => {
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

    let unregister;
    try {
      unregister = registerVideoPlayerSettingBindings(target);
      assert.equal(JSON.parse(globalThis.sessionStorage.getItem("MANUAL_SWITCH")).gearName, "超清 4K");

      const { DouYinRouter } = await runtime.load("/src/router/DouYinRouter.ts");
      sessionStorage.setItem("MANUAL_SWITCH", JSON.stringify({ gearName: "高清 720P" }));
      douYinFeatureRuntime.reconcileRoute(DouYinRouter.getSnapshot(location.href + "#details"), location.href);
      assert.equal(JSON.parse(sessionStorage.getItem("MANUAL_SWITCH")).gearName, "高清 720P");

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
      unregister?.();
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

it("AP ARCH-02 旧销毁事件不能移除同步接管同根的新扩展和属性观察", async (t) => {
  const { startPlayerInactiveStateSync, PLAYER_INACTIVE_ATTR } = await runtime.load(
    "/src/main/video/player/PlayerStateAttributeSync.ts"
  );
  const root = makeMockDomElement("div", {}, ["basePlayerContainer", "playerContainer"]);
  root.hasAttribute = (key) => root.getAttribute(key) != null;
  root.removeAttribute = (key) => root.setAttribute(key, "released");
  const controls = makeMockDomElement("xg-right-grid");
  root.appendChild(controls);
  root.appendChild(makeMockDomElement("div", {}, ["xgplayer", "xgplayer-inactive"]));
  t.mock.method(DouYinMutationScheduler, "register", () => () => {});
  t.mock.method(document, "querySelectorAll", (sel) => (sel.includes("xg-right-grid") ? [controls] : []));
  const p = douYinPlayerRuntime;
  const stopAttr = startPlayerInactiveStateSync({ runtime: p, root, useMutationScheduler: false });
  const mounted = [],
    removed = [];
  const install = (id) =>
    PlayerControlExtensionRegistry.register({
      id,
      order: 1,
      targetKinds: ["video"],
      mount({ playerContext }) {
        mounted.push([id, playerContext.signal]);
        return {
          element: makeMockDomElement("xg-icon"),
          cleanup() {
            removed.push(id);
          },
        };
      },
    });
  try {
    install("first");
    PlayerControlExtensionRegistry.reconcileNow();
    const old = p.instances.get(root);
    assert.equal(root.getAttribute(PLAYER_INACTIVE_ATTR), "true");
    old.signal.addEventListener(
      "abort",
      () => {
        install("second");
        PlayerControlExtensionRegistry.reconcileNow();
      },
      { once: true }
    );
    p.disposeContext(root);
    const next = p.instances.get(root);
    assert.ok(next && !next.signal.aborted);
    assert.ok(mounted.some(([id, signal]) => id === "second" && signal === next.signal));
    assert.deepEqual(
      [
        root.getAttribute(PLAYER_INACTIVE_ATTR),
        removed.includes("second"),
        PlayerControlExtensionRegistry.getMountedInstanceCount(),
      ],
      ["true", false, 2]
    );
  } finally {
    stopAttr();
    PlayerControlExtensionRegistry.clearAll();
    p.reset();
  }
});

for (const clear of [false, true])
  it("AP ARCH-02 末个扩展撤销后同步注册的新扩展保留独立租期 " + clear, (t) => {
    const root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const controls = makeMockDomElement("xg-right-grid");
    root.appendChild(controls);
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (sel.includes("xg-right-grid") ? [controls] : []));
    const p = douYinPlayerRuntime;
    const install = (id) =>
      PlayerControlExtensionRegistry.register({
        id,
        order: 1,
        targetKinds: ["video"],
        mount() {
          return makeMockDomElement("xg-icon");
        },
      });
    try {
      const stop = install("first");
      PlayerControlExtensionRegistry.reconcileNow();
      const old = p.instances.get(root);
      let end;
      old.signal.addEventListener(
        "abort",
        () => {
          end = install("second");
          PlayerControlExtensionRegistry.reconcileNow();
        },
        { once: true }
      );
      if (clear) PlayerControlExtensionRegistry.clearAll();
      else stop();
      const next = p.instances.get(root);
      assert.ok(next && !next.signal.aborted);
      assert.equal(PlayerControlExtensionRegistry.getMountedInstanceCount(), 1);
      end();
      assert.equal(next.signal.aborted, true);
      assert.equal(p.getTrackedRootCount(), 0);
    } finally {
      PlayerControlExtensionRegistry.clearAll();
      p.reset();
    }
  });

for (const method of ["clear", "stop", "same"])
  it("AS P2-02 两个控件根在清理时接管 " + method, (t) => {
    const reg = PlayerControlExtensionRegistry,
      roots = [0, 1].map(() => makeMockDomElement("div", {}, ["basePlayerContainer"])),
      grids = roots.map((r) => {
        const g = makeMockDomElement("xg-right-grid");
        r.appendChild(g);
        return g;
      });
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (sel.includes("xg-right-grid") ? grids : []));
    const events = [];
    let once = false,
      dispose;
    const install = (name, id) =>
      reg.register({
        id,
        order: 1,
        targetKinds: ["video"],
        mount({ controlsRoot }) {
          let label = name + grids.indexOf(controlsRoot);
          events.push("create" + label);
          return {
            element: makeMockDomElement("xg-icon"),
            cleanup() {
              events.push("drop" + label);
              if (!once && name === "O") {
                once = true;
                dispose = install("N", method === "same" ? "old" : "new");
              }
            },
          };
        },
      });
    const stop = install("O", "old");
    reg.reconcileNow();
    if (method === "clear") reg.clearAll();
    else stop();
    t.after(() => {
      reg.clearAll();
      douYinPlayerRuntime.reset();
    });
    const mounted = reg.getMountedInstanceCount();
    dispose();
    assert.equal(mounted, 2);
    assert.deepEqual(events.filter((s) => s.startsWith("drop")).sort(), ["dropN0", "dropN1", "dropO0", "dropO1"]);
    assert.equal(reg.getMountedInstanceCount(), 0);
    assert.equal(douYinPlayerRuntime.getTrackedRootCount(), 0);
  });
for (const move of [false, true])
  it("AS P2-03 控件重挂后仅当前根可清理 " + move, (t) => {
    const reg = PlayerControlExtensionRegistry,
      p = douYinPlayerRuntime,
      roots = [0, 1].map((i) => {
        const root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
        root.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId: "" + i } } };
        return root;
      }),
      g = makeMockDomElement("xg-right-grid");
    roots[0].appendChild(g);
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (sel.includes("xg-right-grid") ? [g] : []));
    const events = [];
    const stop = reg.register({
      id: "parse",
      order: 1,
      targetKinds: ["video"],
      mount({ playerContext }) {
        events.push("mount" + playerContext.awemeId);
        return {
          element: makeMockDomElement("xg-icon"),
          onIdentityChange(ctx) {
            events.push("change" + ctx.awemeId);
          },
          cleanup() {
            events.push("drop");
          },
        };
      },
    });
    reg.reconcileNow();
    if (move) roots[1].appendChild(g);
    reg.reconcileNow();
    const before = reg.getMountedInstanceCount();
    p.disposeContext(roots[0]);
    t.after(() => {
      stop();
      reg.clearAll();
      p.reset();
    });
    assert.equal(before, 1);
    assert.equal(reg.getMountedInstanceCount(), move ? 1 : 0);
    if (move) {
      assert.equal(p.instances.get(roots[1]).signal.aborted, false);
      p.disposeContext(roots[1]);
    }
    assert.deepEqual(events, move ? ["mount0", "change1", "drop"] : ["mount0", "drop"]);
  });

for (const scenario of ["disposed", "prune", "parse", "download"])
  it("AS ARCH-02 协调期间交接 " + scenario, async (t) => {
    const reg = PlayerControlExtensionRegistry,
      p = douYinPlayerRuntime,
      root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const grids = [0, 1].map(() => {
      const g = makeMockDomElement("xg-right-grid");
      root.appendChild(g);
      return g;
    });
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (sel.includes(".basePlayerContainer") ? grids : []));
    const cleanups = [];
    t.after(() => {
      reg.clearAll();
      for (const fn of cleanups) fn();
      p.reset();
    });
    const { DOMUtils } = await runtime.load("/src/env.ts");
    const buttons = [];
    t.mock.method(DOMUtils, "createElement", (tag, opts) => makeMockDomElement(tag, {}, [opts?.className]));
    t.mock.method(DOMUtils, "on", () => ({ off() {} }));
    t.mock.method(DOMUtils, "remove", (selector) => root.querySelectorAll(selector).forEach((el) => el.remove()));
    const hook = DouYinNetWorkHook.__ajaxHooker;
    DouYinNetWorkHook.__ajaxHooker = {
      hook() {
        return { remove() {} };
      },
    };
    t.after(() => {
      DouYinNetWorkHook.__ajaxHooker = hook;
    });
    const install = () =>
      reg.register({
        id: "new",
        order: 2,
        mount() {
          const element = makeMockDomElement("xg-icon", {}, [
            scenario === "download" ? "gm-video-download-btn" : "gm-video-filter-parse-btn",
          ]);
          buttons.push(element);
          return element;
        },
      });
    let next;
    const stop = reg.register({
      id: "old",
      order: 1,
      mount() {
        return {
          element: makeMockDomElement("xg-icon"),
          cleanup() {
            if (!next && scenario !== "prune") next = install();
          },
        };
      },
    });
    if (scenario === "prune") {
      const a = makeMockDomElement("div", {}, ["basePlayerContainer"]);
      const seen = [];
      const onMount = (e) => seen.push(e.detail.context.root);
      p.addEventListener("player:mounted", onMount);
      t.after(() => p.removeEventListener("player:mounted", onMount));
      p.getOrCreateContext(a).signal.addEventListener("abort", stop, { once: true });
      a.isConnected = false;
      reg.reconcileNow();
      assert.equal(p.getTrackedRootCount(), 0);
      assert.deepEqual(seen, [a]);
      return;
    }
    if (scenario === "parse") {
      const { DouYinVideoFilter } = await runtime.load("/src/main/video/filter/DouYinVideoFilter.ts");
      cleanups.push(DouYinVideoFilter.addParseButton()[1]);
    }
    if (scenario === "download") {
      const { supportVideoDownloader } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts");
      t.mock.method(douYinFeatureRuntime, "register", (feature) => {
        const [stop] = feature.mount({ settings: { get: () => true } });
        return stop;
      });
      cleanups.push(...supportVideoDownloader());
    }
    reg.reconcileNow();
    if (scenario === "disposed") p.disposeContext(root);
    else reg.clearAll();
    assert.equal(reg.getMountedInstanceCount("new"), 2);
    assert.equal(buttons.filter((btn) => btn.parentElement && btn.isConnected).length, 2);
    next();
    stop();
  });

for (const scenario of ["stop", "live", "live+parse", "replace"])
  it(
    (scenario === "stop" ? "BC P3-02" : scenario === "replace" ? "BC P3-03" : "BB P2-05") + " 控件 " + scenario,
    async (t) => {
      const reg = PlayerControlExtensionRegistry,
        p = douYinPlayerRuntime,
        A = makeMockDomElement("div", {}, ["basePlayerContainer"]),
        B = makeMockDomElement("div", { "data-e2e": "feed-live" }),
        g = makeMockDomElement("xg-right-grid");
      A.appendChild(g);
      t.mock.method(DouYinMutationScheduler, "register", () => () => {});
      t.mock.method(document, "querySelectorAll", (sel) => (g.matches(sel) ? [g] : []));
      const { DOMUtils, utils } = await runtime.load("/src/env.ts");
      t.mock.method(utils, "isVisible", () => true);
      let off = 0,
        clean = 0;
      t.mock.method(DOMUtils, "createElement", (tag, opts) => makeMockDomElement(tag, {}, [opts?.className]));
      t.mock.method(DOMUtils, "on", () => ({
        off() {
          off++;
        },
      }));
      const hook = DouYinNetWorkHook.__ajaxHooker;
      DouYinNetWorkHook.__ajaxHooker = {
        hook() {
          return { remove() {} };
        },
      };
      t.after(() => {
        reg.clearAll();
        p.reset();
        DouYinNetWorkHook.__ajaxHooker = hook;
      });
      if (scenario === "stop") {
        let stop;
        const el = makeMockDomElement("xg-icon");
        stop = reg.register({
          id: "x",
          order: 1,
          mount() {
            stop();
            return {
              element: el,
              cleanup() {
                clean++;
              },
            };
          },
        });
        reg.reconcileNow();
        assert.deepEqual(
          {
            mounted: reg.getMountedInstanceCount(),
            registered: reg.getRegisteredIds(),
            owned: p.getTrackedRootCount(),
            inGrid: g.contains(el),
            clean,
            slots: g.children.length,
          },
          { mounted: 0, registered: [], owned: 0, inGrid: false, clean: 1, slots: 0 }
        );
        return;
      }
      if (scenario === "replace") {
        const events = [];
        let once = false;
        const add = (name) =>
          reg.register({
            id: "same",
            order: 1,
            mount() {
              events.push("m" + name);
              return {
                element: makeMockDomElement("xg-icon"),
                cleanup() {
                  events.push("c" + name);
                  if (!once) {
                    once = true;
                    add("C");
                  }
                },
              };
            },
            unmount() {
              events.push("u" + name);
            },
          });
        const stopA = add("A");
        reg.reconcileNow();
        const stopB = add("B");
        reg.reconcileNow();
        stopA();
        stopB();
        assert.deepEqual(reg.getRegisteredIds(), ["same"]);
        assert.equal(reg.getMountedInstanceCount("same"), 1);
        reg.clearAll();
        assert.deepEqual(events.sort(), ["mA", "cA", "uA", "uB", "mC", "cC", "uC"].sort());
        return;
      }
      const { supportVideoDownloader } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts");
      t.mock.method(douYinFeatureRuntime, "register", (feature) => {
        const [stop] = feature.mount({ settings: { get: () => true } });
        return stop;
      });
      const cleanups = supportVideoDownloader();
      t.after(() => cleanups.forEach((fn) => fn()));
      if (scenario === "live+parse")
        reg.register({
          id: "parse",
          order: 2,
          targetKinds: ["video", "live"],
          mount() {
            return makeMockDomElement("xg-icon");
          },
        });
      reg.reconcileNow();
      const download = g.querySelector(".gm-video-download-btn");
      assert.ok(download);
      B.appendChild(g);
      reg.reconcileNow();
      assert.deepEqual(
        {
          isInLive: B.contains(download),
          off,
          downloadRecords: reg.getMountedInstanceCount("download"),
          parseRecords: reg.getMountedInstanceCount("parse"),
        },
        { isInLive: false, off: 1, downloadRecords: 0, parseRecords: scenario === "live+parse" ? 1 : 0 }
      );
    }
  );

for (const replacement of [false, true])
  it("BB P2-06 旧直播可见回调 " + replacement, async (t) => {
    const oldIO = globalThis.IntersectionObserver,
      obs = [];
    globalThis.IntersectionObserver = class {
      constructor(fn) {
        this.notify = fn;
        this.elems = [];
        obs.push(this);
      }
      observe(el) {
        this.elems.push(el);
      }
      unobserve(el) {
        this.elems = this.elems.filter((item) => item !== el);
      }
      disconnect() {
        this.elems = [];
      }
    };
    const reg = PlayerControlExtensionRegistry,
      p = douYinPlayerRuntime,
      root = makeMockDomElement("div", {}, ["basePlayerContainer"]),
      live = makeMockDomElement("div", { "data-e2e": "feed-live" }),
      g = makeMockDomElement("xg-right-grid");
    live.appendChild(g);
    let visible = false;
    const { utils } = await runtime.load("/src/env.ts");
    t.mock.method(utils, "isVisible", () => visible);
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (g.matches(sel) ? [g] : []));
    t.after(() => {
      reg.clearAll();
      p.reset();
      globalThis.IntersectionObserver = oldIO;
    });
    let events = [];
    const add = () =>
      reg.register({
        id: "parse",
        targetKinds: ["video", "live"],
        order: 1,
        mount({ targetKind, playerRoot }) {
          events.push(["mount", targetKind, !!playerRoot]);
          return {
            element: makeMockDomElement("xg-icon"),
            cleanup() {
              events.push(["clean", targetKind]);
            },
          };
        },
      });
    let stop = add();
    reg.reconcileNow();
    const prev = obs.find((o) => o.elems.includes(g));
    assert.ok(prev);
    if (replacement) stop();
    root.appendChild(g);
    visible = true;
    if (replacement) stop = add();
    reg.reconcileNow();
    prev.notify([{ target: g, isIntersecting: true }]);
    assert.deepEqual(events, [["mount", "video", true]]);
    assert.deepEqual(prev.elems, []);
    // 复用同一个节点重新等待直播可见时，只有本轮观察器可以交付。
    visible = false;
    live.appendChild(g);
    reg.reconcileNow();
    const current = obs.find((o) => o.elems.includes(g));
    assert.ok(current && current !== prev);
    visible = true;
    prev.notify([{ target: g, isIntersecting: true }]);
    assert.deepEqual(events.at(-1), ["clean", "video"]);
    current.notify([{ target: g, isIntersecting: true }]);
    assert.deepEqual(events.at(-1), ["mount", "live", true]);
    assert.deepEqual(current.elems, []);
    stop();
    assert.deepEqual(events.at(-1), ["clean", "live"]);
    assert.equal(reg.getMountedInstanceCount(), 0);
  });

it("BC ARCH-02 同一扩展对象重复注册，旧句柄不能释放新注册", (t) => {
  const reg = PlayerControlExtensionRegistry;
  t.mock.method(DouYinMutationScheduler, "register", () => () => {});
  t.mock.method(document, "querySelectorAll", () => []);
  t.after(() => reg.clearAll());
  let exits = 0;
  const ext = {
    id: "reuse",
    order: 1,
    mount: () => null,
    unmount() {
      exits++;
    },
  };
  const first = reg.register(ext),
    second = reg.register(ext);
  first();
  assert.deepEqual(reg.getRegisteredIds(), ["reuse"]);
  assert.equal(exits, 1);
  second();
  assert.equal(exits, 2);
});
it("BC ARCH-02 mount 内同 ID 接管只保留新实例并清理旧返回值", (t) => {
  const reg = PlayerControlExtensionRegistry,
    root = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    g = makeMockDomElement("xg-right-grid");
  root.appendChild(g);
  t.mock.method(DouYinMutationScheduler, "register", () => () => {});
  t.mock.method(document, "querySelectorAll", (sel) => (g.matches(sel) ? [g] : []));
  t.after(() => {
    reg.clearAll();
    douYinPlayerRuntime.reset();
  });
  const old = makeMockDomElement("xg-icon"),
    next = makeMockDomElement("xg-icon");
  let clean = 0;
  const release = reg.register({
    id: "x",
    order: 1,
    mount() {
      reg.register({
        id: "x",
        order: 1,
        mount() {
          return next;
        },
      });
      return {
        element: old,
        cleanup() {
          clean++;
        },
      };
    },
  });
  reg.reconcileNow();
  release();
  assert.deepEqual([clean, g.contains(old), g.contains(next), reg.getMountedInstanceCount("x")], [1, false, true, 1]);
  reg.clearAll();
  assert.equal(g.children.length, 0);
});

for (const mode of ["stop-first", "add-during-mount", "replace-on-cleanup", "stop-and-throw"])
  it("BC ARCH-02 同根协调 " + mode, (t) => {
    const reg = PlayerControlExtensionRegistry,
      p = douYinPlayerRuntime,
      r = makeMockDomElement("div", {}, ["basePlayerContainer"]),
      g = makeMockDomElement("xg-right-grid"),
      v = makeMockDomElement("video");
    v.src = "a.mp4";
    r.appendChild(v);
    r.appendChild(g);
    let ready = false;
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (ready && g.matches(sel) ? [g] : []));
    t.after(() => {
      reg.clearAll();
      p.reset();
    });
    p.getOrCreateContext(r, v);
    const events = [];
    const add = (id) =>
      reg.register({
        id,
        order: 2,
        mount() {
          events.push("mountB");
          return {
            element: makeMockDomElement("xg-icon"),
            cleanup() {
              events.push("cleanB");
            },
          };
        },
      });
    const stop = reg.register({
      id: "a",
      order: 1,
      remountOnIdentityChange: true,
      mount() {
        events.push("mountA");
        if (mode === "stop-first") stop();
        if (mode === "add-during-mount" && events.length === 1) add("b");
        return {
          element: makeMockDomElement("xg-icon"),
          cleanup() {
            events.push("cleanA");
            if (mode === "replace-on-cleanup") add("a");
          },
          onIdentityChange:
            mode === "stop-and-throw"
              ? () => {
                  stop();
                  throw Error("released");
                }
              : undefined,
        };
      },
    });
    if (mode === "stop-first") add("b");
    ready = true;
    reg.reconcileNow();
    if (mode === "replace-on-cleanup" || mode === "stop-and-throw") {
      v.src = "b.mp4";
      p.getOrCreateContext(r, v);
    }
    assert.equal(reg.getMountedInstanceCount(), mode === "stop-and-throw" ? 0 : mode === "add-during-mount" ? 2 : 1);
    reg.clearAll();
    assert.deepEqual(
      events.sort(),
      (mode === "stop-and-throw" ? ["mountA", "cleanA"] : ["mountA", "cleanA", "mountB", "cleanB"]).sort()
    );
    assert.equal(g.children.length, 0);
  });
it("BB P2-06 扫描首个直播控件时卸载，无人消费的后续隐藏控件不能新增观察", async (t) => {
  const reg = PlayerControlExtensionRegistry,
    old = globalThis.IntersectionObserver,
    observed = new Set();
  globalThis.IntersectionObserver = class {
    observe(el) {
      observed.add(el);
    }
    unobserve(el) {
      observed.delete(el);
    }
    disconnect() {
      observed.clear();
    }
  };
  t.after(() => {
    reg.clearAll();
    douYinPlayerRuntime.reset();
    globalThis.IntersectionObserver = old;
  });
  const r = makeMockDomElement("div", { "data-e2e": "feed-live" }),
    grids = [makeMockDomElement("xg-right-grid"), makeMockDomElement("xg-right-grid")];
  grids.forEach((g) => r.appendChild(g));
  const { utils } = await runtime.load("/src/env.ts");
  t.mock.method(utils, "isVisible", (el) => el === grids[0]);
  t.mock.method(DouYinMutationScheduler, "register", () => () => {});
  t.mock.method(document, "querySelectorAll", (sel) => grids.filter((g) => g.matches(sel)));
  const stop = reg.register({
    id: "live",
    targetKinds: ["live"],
    order: 1,
    mount() {
      stop();
      return null;
    },
  });
  reg.reconcileNow();
  assert.equal(observed.size, 0);
});

for (const mode of ["live-only", "second-adds-third", "null"])
  it("BC ARCH-02 嵌套协调不拆除尚未插入的实例 " + mode, (t) => {
    const reg = PlayerControlExtensionRegistry,
      root = makeMockDomElement("div", {}, ["basePlayerContainer"]),
      g = makeMockDomElement("xg-right-grid");
    root.appendChild(g);
    let ready = false;
    t.mock.method(DouYinMutationScheduler, "register", () => () => {});
    t.mock.method(document, "querySelectorAll", (sel) => (ready && g.matches(sel) ? [g] : []));
    t.after(() => {
      reg.clearAll();
      douYinPlayerRuntime.reset();
    });
    const mounted = [],
      cleaned = [];
    const add = (id, order) =>
      reg.register({
        id,
        order,
        targetKinds: id === "c" && mode === "live-only" ? ["live"] : ["video"],
        mount() {
          if (id === "c" && mode === "null") return null;
          mounted.push(id);
          if (id === (mode === "second-adds-third" ? "b" : "a") && !reg.getRegisteredIds().includes("c")) add("c", 3);
          return {
            element: makeMockDomElement("xg-icon", {}, [id]),
            cleanup() {
              cleaned.push(id);
            },
          };
        },
      });
    add("a", 1);
    if (mode === "second-adds-third") add("b", 2);
    ready = true;
    reg.reconcileNow();
    const ids = mode === "second-adds-third" ? ["a", "b", "c"] : ["a"];
    assert.deepEqual({ mounted, cleaned }, { mounted: ids, cleaned: [] });
    assert.deepEqual(
      ids.map((id) => g.querySelectorAll("." + id).length),
      ids.map(() => 1)
    );
    reg.clearAll();
    assert.deepEqual(cleaned.sort(), ids);
    assert.equal(g.children.length, 0);
  });

async function playerObservers(t, page, live = false) {
  const reg = PlayerControlExtensionRegistry;
  const callbacks = new Map(),
    observed = new Set(),
    idle = new Map();
  let now = 0,
    seq = 0;
  const { utils } = await runtime.load("/src/env.ts");
  t.mock.method(utils, "isVisible", () => !live);
  t.mock.method(document, "querySelectorAll", (sel) => page.querySelectorAll(sel));
  t.mock.method(performance, "now", () => now);
  const originals = Object.fromEntries(
    ["MutationObserver", "IntersectionObserver", "requestIdleCallback", "cancelIdleCallback"].map((k) => [
      k,
      globalThis[k],
    ])
  );
  t.after(() => {
    reg.clearAll();
    douYinPlayerRuntime.reset();
    Object.assign(globalThis, originals);
  });
  globalThis.MutationObserver = class {
    constructor(fn) {
      this.fn = fn;
    }
    observe(node, options) {
      if (!callbacks.has(this.fn)) callbacks.set(this.fn, new Map());
      callbacks.get(this.fn).set(node, options);
    }
    disconnect() {
      callbacks.delete(this.fn);
    }
    takeRecords() {
      return [];
    }
  };
  globalThis.IntersectionObserver = class {
    observe(el) {
      observed.add(el);
    }
    unobserve(el) {
      observed.delete(el);
    }
    disconnect() {
      observed.clear();
    }
  };
  globalThis.requestIdleCallback = (fn) => {
    idle.set(++seq, fn);
    return seq;
  };
  globalThis.cancelIdleCallback = (id) => idle.delete(id);
  const flush = () => {
    for (const [id, fn] of [...idle]) {
      idle.delete(id);
      fn({ didTimeout: false, timeRemaining: () => 50 });
    }
  };

  function notify(records, beforeFlush) {
    now += 300;
    for (const [cb, targets] of [...callbacks]) {
      const matches = records.filter((r) =>
        [...targets].some(([el, opts]) => {
          if (el !== document && el !== r.target && !(opts.subtree && el.contains(r.target))) return false;
          if (r.type === "childList") return opts.childList;
          return (
            (opts.attributes || opts.attributeFilter) &&
            (!opts.attributeFilter || opts.attributeFilter.includes(r.attributeName))
          );
        })
      );
      if (matches.length) cb(matches);
    }
    if (beforeFlush?.() !== false) flush();
  }
  return {
    observed,
    documentObservers: () => [...callbacks.values()].filter((targets) => targets.has(document)).length,
    flush,
    notify,
    change: (target, addedNodes, removedNodes = []) =>
      notify([{ type: "childList", target, addedNodes, removedNodes }]),
  };
}

for (const live of [false, true])
  for (const modern of [false, true])
    it("BI P2-05 移除控件触发调度回收 " + live + " " + modern, async (t) => {
      const reg = PlayerControlExtensionRegistry,
        root = live
          ? makeMockDomElement("div", { "data-e2e": "feed-live" })
          : makeMockDomElement("div", {}, ["basePlayerContainer"]);
      const grid = modern
        ? makeMockDomElement("div", {}, ["douyin-player-controls-right"])
        : makeMockDomElement("xg-right-grid");
      root.appendChild(grid);
      const page = makeMockDomElement("main");
      page.appendChild(root);
      const { observed, flush, change } = await playerObservers(t, page, live);
      let cleaned = 0;
      reg.register({
        id: "scan",
        order: 1,
        targetKinds: ["video", "live"],
        mount() {
          return {
            element: makeMockDomElement("button"),
            cleanup() {
              cleaned++;
            },
          };
        },
      });
      flush();
      const result = () => [reg.getMountedInstanceCount(), observed.has(grid), cleaned];
      assert.deepEqual(result(), live ? [0, true, 0] : [1, false, 0]);
      const originalSignal = douYinPlayerRuntime.instances.get(root)?.signal;
      grid.remove();
      change(root, [], [grid]);
      assert.deepEqual(result(), [0, false, live ? 0 : 1]);
      if (!live) {
        const current = douYinPlayerRuntime.instances.get(root);
        assert.equal(current.controls, null);
        assert.equal(current.signal, originalSignal);
        assert.equal(originalSignal.aborted, false);
        root.remove();
        change(page, [], [root]);
        assert.equal(originalSignal.aborted, true);
        assert.equal(douYinPlayerRuntime.instances.has(root), false);
      }
    });

function makeControlCase(t) {
  const reg = PlayerControlExtensionRegistry,
    p = douYinPlayerRuntime,
    a = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    b = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    grid = makeMockDomElement("xg-right-grid"),
    v = makeMockDomElement("video");
  v.src = "a.mp4";
  a.appendChild(v);
  a.appendChild(grid);
  t.mock.method(DouYinMutationScheduler, "register", () => () => {});
  t.mock.method(document, "querySelectorAll", (sel) => (grid.matches(sel) ? [grid] : []));
  t.after(() => {
    reg.clearAll();
    p.reset();
  });
  p.getOrCreateContext(a, v);
  return { reg, p, a, b, grid, v };
}

for (const skip of ["null", "live-only"])
  it("BI P3-06 空挂载不产生插槽变更 " + skip, (t) => {
    const { reg, grid } = makeControlCase(t);
    const insert = t.mock.method(grid, "prepend");
    let ready = false;
    reg.register({
      id: "optional",
      order: 1,
      targetKinds: [skip === "null" ? "video" : "live"],
      mount: () => (ready ? makeMockDomElement("button") : null),
    });
    reg.reconcileNow();
    assert.equal(insert.mock.callCount(), 0);
    ready = true;
    reg.reconcileNow();
    assert.equal(reg.getMountedInstanceCount(), skip === "null" ? 1 : 0);
  });

it("BJ P3-03 清理内接管原元素只交给最新实例", (t) => {
  const { reg, grid } = makeControlCase(t);
  const button = makeMockDomElement("button", {}, ["shared"]);
  let clean = 0;
  const stop = reg.register({
    id: "same",
    order: 1,
    mount() {
      return {
        element: button,
        cleanup() {
          reg.register({
            id: "same",
            order: 1,
            mount({ controlsRoot }) {
              return {
                element: controlsRoot.querySelector(".shared") ?? makeMockDomElement("button"),
                cleanup() {
                  clean++;
                },
              };
            },
          });
        },
      };
    },
  });
  reg.reconcileNow();
  stop();
  assert.equal(grid.querySelector("button"), button);
  reg.reconcileNow();
  assert.deepEqual([reg.getMountedInstanceCount(), clean], [1, 0]);
  reg.clearAll();
  assert.deepEqual([grid.children.length, clean], [0, 1]);
});

it("BJ P3-04 换代回调中同步注册不重复通知", (t) => {
  const { reg, p, a, v } = makeControlCase(t);
  const ids = [];
  reg.register({
    id: "a",
    order: 1,
    mount() {
      return {
        element: makeMockDomElement("button"),
        onIdentityChange(ctx) {
          ids.push(ctx.generation);
          if (ids.length === 1) reg.register({ id: "b", order: 2, mount: () => makeMockDomElement("button") });
        },
      };
    },
  });
  reg.reconcileNow();
  v.src = "b.mp4";
  p.getOrCreateContext(a, v);
  assert.deepEqual(ids, [2]);
  assert.equal(reg.getMountedInstanceCount(), 2);
});

for (const move of [true, false])
  it("BJ P3-05 挂载中切换实际归属 move=" + move, (t) => {
    const { reg, p, a, b, grid, v } = makeControlCase(t);
    const owners = [],
      cleaned = [];
    reg.register({
      id: "a",
      order: 1,
      mount({ playerContext }) {
        owners.push(playerContext.signal);
        if (owners.length === 1) {
          if (move) {
            b.appendChild(grid);
            reg.reconcileNow();
          } else {
            v.src = "b.mp4";
            p.getOrCreateContext(a, v);
          }
        }
        return {
          element: makeMockDomElement("button"),
          cleanup() {
            cleaned.push(playerContext.signal);
          },
        };
      },
    });
    reg.reconcileNow();
    const latest = p.getContextForElement(grid).signal;
    assert.deepEqual(
      [owners.length, cleaned.length, grid.querySelectorAll("button").length, reg.getMountedInstanceCount()],
      [2, 1, 1, 1]
    );
    assert.equal(owners[1], latest);
    assert.equal(cleaned[0], owners[0]);
    reg.clearAll();
    assert.equal(cleaned.length, 2);
  });

it("BJ ARCH-02 嵌套换代不能把第 2 代重新交给其他实例", (t) => {
  const { reg, p, a, v } = makeControlCase(t);
  const ids = [];
  reg.register({
    id: "a",
    order: 1,
    mount: () => ({
      element: makeMockDomElement("button"),
      onIdentityChange(ctx) {
        if (ctx.generation === 2) {
          v.src = "c.mp4";
          p.getOrCreateContext(a, v);
        }
      },
    }),
  });
  reg.register({
    id: "b",
    order: 2,
    mount: () => ({
      element: makeMockDomElement("button"),
      onIdentityChange(ctx) {
        ids.push(ctx.generation);
      },
    }),
  });
  reg.reconcileNow();
  v.src = "b.mp4";
  p.getOrCreateContext(a, v);
  reg.reconcileNow();
  assert.deepEqual(ids, [3]);
});

it("BJ P3-05 直播容器随控件整体迁往另一外层播放器", async (t) => {
  const { reg, a, b, grid } = makeControlCase(t);
  const live = makeMockDomElement("div", { "data-e2e": "feed-live" });
  a.appendChild(live);
  live.appendChild(grid);
  const { utils } = await runtime.load("/src/env.ts");
  t.mock.method(utils, "isVisible", () => true);
  const owners = [],
    cleaned = [];
  reg.register({
    id: "live",
    order: 1,
    targetKinds: ["live"],
    mount({ playerContext }) {
      owners.push(playerContext.root);
      if (owners.length === 1) {
        b.appendChild(live);
        reg.reconcileNow();
      }
      return {
        element: makeMockDomElement("button"),
        cleanup() {
          cleaned.push(playerContext.root);
        },
      };
    },
  });
  reg.reconcileNow();
  assert.equal(owners.length, 2);
  assert.equal(owners[1], b);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0], a);
  assert.equal(grid.querySelectorAll("button").length, 1);
});

for (const fail of [false, true])
  it("精简 C1 跨播放器通知清理后不得继续回调或重复释放 " + fail, (t) => {
    const { reg, p, a, b, grid, v } = makeControlCase(t);
    const vb = makeMockDomElement("video");
    vb.src = "b1";
    b.appendChild(vb);
    p.getOrCreateContext(b, vb);
    const events = [];
    for (const id of ["first", "second"])
      reg.register({
        id,
        order: id === "first" ? 1 : 2,
        mount: () => ({
          element: makeMockDomElement("button"),
          onIdentityChange() {
            events.push(id);
            if (id === "first") {
              grid.remove();
              vb.src = "b2";
              p.getOrCreateContext(b, vb);
              if (fail) throw new Error("交接后异常");
            }
          },
          cleanup() {
            events.push("release " + id);
          },
        }),
      });
    reg.reconcileNow();
    v.src = "a2";
    p.getOrCreateContext(a, v);
    assert.deepEqual(events, ["first", "release first", "release second"]);
    assert.equal(reg.getMountedInstanceCount(), 0);
  });

for (const hidden of [false, true])
  it("精简 C1 换代中止重挂后清空插槽 hidden=" + hidden, async (t) => {
    const { reg, p, a, grid, v } = makeControlCase(t);
    let visible = true;
    if (hidden) {
      const live = makeMockDomElement("div", { "data-e2e": "feed-live" });
      a.appendChild(live);
      live.appendChild(grid);
      const { utils } = await runtime.load("/src/env.ts");
      t.mock.method(utils, "isVisible", () => visible);
    }
    let released = 0;
    const stop = reg.register({
      id: "x",
      order: 1,
      targetKinds: ["video", "live"],
      remountOnIdentityChange: true,
      mount: () => ({
        element: makeMockDomElement("button"),
        cleanup() {
          released++;
          if (!hidden) stop();
        },
      }),
    });
    reg.reconcileNow();
    assert.equal(grid.querySelectorAll("button").length, 1);
    visible = false;
    v.src = "a2";
    p.getOrCreateContext(a, v);
    stop();
    reg.clearAll();
    assert.equal(released, 1);
    assert.equal(grid.children.length, 0);
  });

function mockCountCollector(t) {
  const original = DouYinNetWorkHook.__ajaxHooker;
  DouYinNetWorkHook.__ajaxHooker = { hook: () => ({ remove() {} }) };
  t.after(() => {
    DouYinNetWorkHook.__ajaxHooker = original;
  });
}

async function parseControls(t, video = false) {
  const { DouYinVideoFilter: f } = await runtime.load("/src/main/video/filter/DouYinVideoFilter.ts");
  const state = f.$data;
  const { DouYinVideoFilterSettingRegistry: keys } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterSettingsRegistry.ts"
  );
  const { DOMUtils, pops } = await runtime.load("/src/env.ts");
  for (const setting of Object.values(keys)) Panel.setDefaultValue(setting.key, setting.defaultValue);
  Panel.setValue(keys.networkEnable.key, true);
  Panel.setValue(keys.onlyShowFilteredVideo.key, true);
  state.ensureDynamicValues();
  state.videoFilterRuleStorage.setAllRule([
    {
      uuid: "r",
      name: "r",
      enable: true,
      data: { scope: ["all"], ruleName: "awemeId", ruleValue: "X", remarks: "" },
    },
  ]);
  const reg = PlayerControlExtensionRegistry,
    p = douYinPlayerRuntime,
    a = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    b = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    live = makeMockDomElement("div", video ? {} : { "data-e2e": "feed-live" }),
    g = makeMockDomElement("div", {}, ["douyin-player-controls-right"]);
  live.appendChild(a);
  live.appendChild(b);
  a.appendChild(g);
  for (const [n, id] of [
    [a, "X"],
    [b, "Y"],
    [live, "Z"],
  ])
    n.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId: id, desc: id } } };
  const dialogs = [],
    clicks = new Map();
  const page = makeMockDomElement("main");
  page.appendChild(live);
  const observers = await playerObservers(t, page);
  t.mock.method(DOMUtils, "createElement", (tag, opts) =>
    Object.assign(makeMockDomElement(tag, {}, [opts?.className]), { style: {} })
  );
  t.mock.method(DOMUtils, "preventEvent", () => {});
  t.mock.method(DOMUtils, "on", (el, name, fn) => {
    if (name === "click") clicks.set(el, fn);
    return { off() {} };
  });
  t.mock.method(pops, "confirm", (d) => {
    dialogs.push(d);
    return {};
  });

  DouYinNetWorkHook.__ajaxHooker = {
    hook() {
      return { remove() {} };
    },
  };
  const [, stop] = f.addParseButton();
  t.after(() => {
    stop();
    reg.clearAll();
    p.reset();
    state.destroyDynamicValues();
    DouYinNetWorkHook.__ajaxHooker = null;
  });
  observers.flush();
  const click = (grid = g) => {
    const button = grid.querySelector(".gm-video-filter-parse-btn");
    assert.ok(button, "当前控件有解析按钮");
    return clicks.get(button)(new Event("click"));
  };
  return { reg, a, b, live, g, page, click, dialogs, ...observers };
}

it("V1 P1-01 已缓存的父作品随包装移入直播后不能越过外部播放器", async (t) => {
  const { a, live, page } = await parseControls(t);
  const outer = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    wrapper = makeMockDomElement("section");
  page.appendChild(outer);
  outer.appendChild(wrapper);
  wrapper.appendChild(a);
  const external = { memoizedProps: { awemeInfo: { awemeId: "outside" } } };
  outer.__reactFiber$test = external;
  a.__reactFiber$test = { memoizedProps: {}, return: external };
  const p = douYinPlayerRuntime;
  const old = p.resolveAwemeIdentity(a);
  assert.equal(old.awemeId, "outside");
  outer.appendChild(live);
  live.appendChild(wrapper);
  const next = p.resolveAwemeIdentity(a);
  assert.equal(next.awemeInfo, null);
  assert.equal(old.context.signal.aborted, true);
});

for (const source of ["none", "external", "component"])
  it("V1 P1-01 外部播放器包住直播，直属按钮的作品来源 " + source, async (t) => {
    const { live, page, g, click, dialogs, reg } = await parseControls(t);
    const outer = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    page.appendChild(outer);
    outer.appendChild(live);
    live.appendChild(g);
    const other = (outer.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId: "outside" } } });
    const owner = source === "component" ? { memoizedProps: { awemeInfo: { awemeId: "Z" } }, return: other } : other;
    live.__reactFiber$test = { memoizedProps: {}, return: source === "none" ? null : owner };
    const errors = [];
    t.mock.method((await import("qmsg")).default, "error", (msg) => errors.push(msg));
    reg.reconcileNow();
    await click();
    assert.deepEqual(
      dialogs.map((d) => JSON.parse(d.content.text).awemeId),
      source === "component" ? ["Z"] : []
    );
    assert.equal(errors.length, source === "component" ? 0 : 1);
  });

for (const [scenario, title] of [
  ["single", "精简 C2 单播放器隔层保留直播容器作品回退"],
  ["move", "精简 C2 同一直播容器内改换播放器，旧点击失效且新点击读取实际作品"],
  ["missingInner", "V1 P1-01 单根回退只读直播作品，不取外部 base"],
  ["wrappedDirect", "V1 P1-01 直播直属控件优先于外部 base"],
  ["xgplayer", "V1 P1-01 外层 base 不覆盖直播内 xgplayer"],
  ["douyin-player", "V1 P1-01 外层 base 不覆盖直播内新版播放器"],
  ["innerSibling", "V1 P1-01 已有同级播放器不遮住控件祖先的作品"],
  ["innerPending", "V1 P1-01 异步期间加入同级播放器仍交付祖先作品"],
  ["inner", "V1 P1-01 内层控件跨普通包装优先读同链作品"],
  ["innerNoFeed", "V1 P1-01 直播无数据时内层控件仍能读同链作品"],
  ["outer", "U1 P1-01 直播外层播放器不覆盖内部实际归属"],
  ["wrapper", "U1 P1-01 单播放器包装节点不阻断直播回退"],
  ["reverse", "U1 P1-01 直属控件回退到单链外层的作品"],
  ["chain", "U1 P1-01 直属控件保留单播放器同链包装层回退"],
  ["nestedParallel", "V1 P1-01 直属控件不得自动选择控件内部的第一个并列播放器"],
  ["ambiguous", "U1 P1-01 直属控件没有数据时不使用并列播放器的作品"],
  ["direct", "U1 P1-01 直属控件不选择首个无关播放器"],
  ["sibling", "U1 P2-01 异步解析不受其他播放器移除影响"],
])
  it(title, async (t) => {
    const { reg, a, b, live, g, page, click, dialogs } = await parseControls(t);

    if (scenario.startsWith("inner")) {
      if (scenario === "innerPending") page.appendChild(b);
      else if (scenario !== "innerSibling") b.remove();
      a.classList.remove("basePlayerContainer");
      a.classList.add("xgplayer");
      const wrapper = makeMockDomElement("section"),
        inner = makeMockDomElement("div", {}, ["basePlayerContainer"]);
      a.appendChild(wrapper);
      wrapper.appendChild(inner);
      inner.appendChild(g);
      if (scenario === "innerNoFeed") {
        delete live.__reactFiber$test;
        t.mock.method((await import("qmsg")).default, "error", () => {});
      }
    }
    if (["outer", "xgplayer", "douyin-player", "missingInner", "wrappedDirect"].includes(scenario)) {
      if (scenario !== "outer") {
        a.classList.remove("basePlayerContainer");
        a.classList.add(scenario === "missingInner" ? "xgplayer" : scenario);
        if (scenario === "missingInner") {
          const wrap = makeMockDomElement("section");
          live.appendChild(wrap);
          wrap.appendChild(a);
          delete a.__reactFiber$test;
        }
        if (scenario === "wrappedDirect") live.appendChild(g);
      }
      const outer = makeMockDomElement("div", {}, ["basePlayerContainer"]);
      outer.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId: "outside" } } };
      page.appendChild(outer);
      outer.appendChild(live);
      b.remove();
    }
    if (scenario === "direct") live.appendChild(g);
    if (["chain", "reverse", "ambiguous", "nestedParallel"].includes(scenario)) {
      const ambiguous = scenario === "ambiguous" || scenario === "nestedParallel";
      live.appendChild(g);
      delete live.__reactFiber$test;
      if (scenario === "reverse") {
        a.classList.remove("basePlayerContainer");
        a.classList.add("xgplayer");
        const spacer = makeMockDomElement("section");
        a.appendChild(spacer);
        spacer.appendChild(makeMockDomElement("div", {}, ["basePlayerContainer"]));
      } else a.appendChild(makeMockDomElement("div", {}, ["xgplayer"]));
      if (scenario === "nestedParallel") {
        g.appendChild(a);
        g.appendChild(b);
      }
      if (!ambiguous) b.remove();
      const errors = [];
      t.mock.method((await import("qmsg")).default, "error", (message) => errors.push(message));
      reg.reconcileNow();
      await click();
      assert.deepEqual(
        dialogs.map((d) => JSON.parse(d.content.text).awemeId),
        ambiguous ? [] : ["X"]
      );
      assert.equal(errors.length, ambiguous ? 1 : 0);
      return;
    }
    if (scenario === "single" || scenario === "wrapper") {
      const errors = [];
      t.mock.method((await import("qmsg")).default, "error", (message) => errors.push(message));
      const wrapper = makeMockDomElement("section", {}, scenario === "wrapper" ? ["xgplayer"] : []);
      live.appendChild(wrapper);
      wrapper.appendChild(a);
      b.remove();
      delete a.__reactFiber$test;
      reg.reconcileNow();
      await click();
      assert.deepEqual(errors, []);
      assert.equal(dialogs.length, 1);
      assert.equal(JSON.parse(dialogs[0].content.text).awemeId, "Z");
      return;
    }
    reg.reconcileNow();
    const pending = click();
    if (scenario !== "move") {
      if (scenario === "sibling") b.remove();
      if (scenario === "innerPending") live.appendChild(b);
      await pending;
      assert.deepEqual(
        dialogs.map((d) => JSON.parse(d.content.text).awemeId),
        [["direct", "missingInner", "wrappedDirect"].includes(scenario) ? "Z" : "X"]
      );
      return;
    }
    b.appendChild(g);
    reg.reconcileNow();
    await pending;
    assert.equal(dialogs.length, 0);
    await click();
    assert.equal(JSON.parse(dialogs[0].content.text).awemeId, "Y");
  });

for (const controls of [false, true])
  it("U3 P2-03 ARCH-01 计数释放断连的隐藏播放器 controls=" + controls, async (t) => {
    const page = makeMockDomElement("main"),
      p = douYinPlayerRuntime;
    const { observed, change, flush } = await playerObservers(t, page);
    mockCountCollector(t);
    t.after(p.start());
    if (controls)
      PlayerControlExtensionRegistry.register({
        id: "counts-control",
        order: 1,
        mount: () => makeMockDomElement("button"),
      });
    t.after(showCompleteLikeCommentCollectShareCount());
    flush();
    const retained = [];
    for (let i = 0; i < 4; i++) {
      const el = makeMockDomElement("div", {}, ["basePlayerContainer"]),
        label = makeMockDomElement("div");
      el.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId: "x" + i, stats: { diggCount: 12 } } } };
      const matches = el.matches.bind(el),
        find = el.querySelector.bind(el);
      el.matches = (sel) =>
        sel === ".basePlayerContainer:not([data-show-full-count])"
          ? !el.getAttribute("data-show-full-count")
          : matches(sel);
      el.querySelector = (sel) => (sel.startsWith('[data-e2e="video-player-digg"] >') ? label : find(sel));
      page.appendChild(el);
      // 已经由播放或控件登记的根仍需在计数观察期间正确回收。
      p.getOrCreateContext(el);
      change(page, [el]);
      assert.equal(el.getAttribute("data-show-full-count"), "x" + i);
      const { signal } = p.instances.get(el);
      el.remove();
      change(page, [], [el]);
      retained.push([p.getTrackedRootCount(), observed.has(el), signal.aborted]);
    }
    assert.deepEqual(retained, Array(4).fill([0, false, true]));
  });

for (const controls of [false, true])
  it("U3 ARCH-01 被移除的包装层在空闲回调前清空 controls=" + controls, async (t) => {
    const page = makeMockDomElement("main"),
      wrapper = makeMockDomElement("section"),
      root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    page.appendChild(wrapper);
    wrapper.appendChild(root);
    const { observed, notify, flush } = await playerObservers(t, page);
    const p = douYinPlayerRuntime;
    t.after(p.start());
    if (controls) {
      root.appendChild(makeMockDomElement("xg-right-grid"));
      PlayerControlExtensionRegistry.register({ id: "wrapped", order: 1, mount: () => makeMockDomElement("button") });
    } else {
      mockCountCollector(t);
      t.after(showCompleteLikeCommentCollectShareCount());
    }
    const signal = p.getOrCreateContext(root).signal;
    flush();
    wrapper.remove();
    notify([{ type: "childList", target: page, addedNodes: [], removedNodes: [wrapper] }], () => root.remove());
    assert.deepEqual([p.getTrackedRootCount(), observed.has(root), signal.aborted], [0, false, true]);
  });

it("U3 P2-04 控件嵌套后复用各自直属插槽，注销无残留", (t) => {
  const { reg, a, grid } = makeControlCase(t);
  const other = makeMockDomElement("xg-right-grid");
  a.appendChild(other);
  document.querySelectorAll.mock.mockImplementation((sel) => a.querySelectorAll(sel));
  let mounts = 0;
  const stop = reg.register({
    id: "nested",
    order: 1,
    mount() {
      mounts++;
      return makeMockDomElement("button");
    },
  });
  reg.reconcileNow();
  const original = grid.firstElementChild;
  grid.prepend(other);
  reg.reconcileNow();
  a.appendChild(other);
  reg.reconcileNow();
  assert.equal(grid.children.length, 1);
  assert.equal(grid.firstElementChild, original);
  assert.equal(other.children.length, 1);
  assert.equal(mounts, 2);
  stop();
  assert.equal(a.querySelectorAll('[data-dy-extension-slot="true"]').length, 0);
});

it("U3 P2-05 隐藏直播的插槽被整体移走，旧实例立即退出", async (t) => {
  const { reg, a, grid } = makeControlCase(t);
  const live = makeMockDomElement("div", { "data-e2e": "feed-live" }),
    outside = makeMockDomElement("section");
  a.appendChild(live);
  live.appendChild(grid);
  const { utils } = await runtime.load("/src/env.ts");
  let visible = true,
    cleaned = 0;
  t.mock.method(utils, "isVisible", () => visible);
  const stop = reg.register({
    id: "hidden",
    order: 1,
    targetKinds: ["live"],
    mount: () => ({ element: makeMockDomElement("button"), cleanup: () => cleaned++ }),
  });
  reg.reconcileNow();
  visible = false;
  outside.appendChild(grid.firstElementChild);
  reg.reconcileNow();
  assert.deepEqual([cleaned, reg.getMountedInstanceCount(), outside.children.length], [1, 0, 0]);
  stop();
  assert.equal(cleaned, 1);
});

for (const adopt of [true, false])
  it("U3 P2-05 移槽期间同步注册，跨根接管或原根重建 " + adopt, (t) => {
    const { reg, a, grid } = makeControlCase(t);
    const next = makeMockDomElement(adopt ? "xg-right-grid" : "section");
    const button = makeMockDomElement("button");
    const stop = reg.register({
      id: "move",
      order: 1,
      mount: () => ({
        element: button,
        cleanup() {
          reg.register({
            id: "move",
            order: 1,
            mount: ({ controlsRoot }) => (adopt ? controlsRoot.querySelector("button") : makeMockDomElement("button")),
          });
        },
      }),
    });
    reg.reconcileNow();
    const slot = grid.firstElementChild;
    a.appendChild(next);
    next.appendChild(slot);
    document.querySelectorAll.mock.mockImplementation((sel) => a.querySelectorAll(sel));
    stop();
    assert.equal(reg.getMountedInstanceCount(), 1);
    if (adopt) {
      assert.equal(next.firstElementChild, slot);
      assert.equal(next.querySelector("button"), button);
    } else {
      assert.ok(grid.querySelector("button"));
      assert.equal(next.children.length, 0);
    }
    reg.clearAll();
    assert.equal(next.children.length, 0);
  });

for (const duringMount of [false, true])
  it("U3 P2-05 移到已有插槽的控件后只回收旧槽 duringMount=" + duringMount, (t) => {
    const { reg, a, grid } = makeControlCase(t);
    const other = makeMockDomElement("xg-right-grid");
    a.appendChild(other);
    document.querySelectorAll.mock.mockImplementation((sel) => a.querySelectorAll(sel));
    const stop = reg.register({ id: "occupied", order: 1, mount: () => makeMockDomElement("button") });
    reg.reconcileNow();
    const existing = other.firstElementChild;
    const move = () => {
      other.appendChild(grid.firstElementChild);
      reg.reconcileNow();
    };
    if (duringMount) {
      reg.register({
        id: "move-while-mounting",
        order: 2,
        mount({ controlsRoot }) {
          if (controlsRoot === other) move();
          return makeMockDomElement("button");
        },
      });
    } else move();
    assert.equal(other.firstElementChild, existing);
    assert.equal(other.children.length, 1);
    stop();
    reg.clearAll();
    assert.equal(other.children.length, 0);
  });

for (const existing of [true, false])
  it("U3 P2-06 控件失去类名后自动交接，目标已存在=" + existing, async (t) => {
    const cls = "douyin-player-controls-right",
      page = makeMockDomElement("main"),
      root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
    const grid = makeMockDomElement("div", {}, [cls]),
      next = makeMockDomElement("div");
    page.appendChild(root);
    root.appendChild(grid);
    if (existing) root.appendChild(next);
    const { notify, flush, change } = await playerObservers(t, page);
    let cleaned = 0;
    const stop = PlayerControlExtensionRegistry.register({
      id: "auto",
      order: 1,
      mount: () => ({
        element: makeMockDomElement("button"),
        cleanup() {
          cleaned++;
        },
      }),
    });
    flush();
    const signal = douYinPlayerRuntime.instances.get(root).signal;
    const buttons = () => [grid, next].map((el) => el.querySelectorAll("button").length);
    assert.deepEqual(buttons(), [1, 0]);
    const flip = (from, to) => {
      from.classList.remove(cls);
      to.classList.add(cls);
      notify(
        [from, to].map((target) => ({
          type: "attributes",
          attributeName: "class",
          target,
          addedNodes: [],
          removedNodes: [],
        }))
      );
    };
    if (existing) flip(grid, next);
    else {
      grid.classList.remove(cls);
      next.classList.add(cls);
      root.appendChild(next);
      change(root, [next]);
    }
    assert.equal(cleaned, 1);
    assert.deepEqual(buttons(), [0, 1]);
    assert.equal(douYinPlayerRuntime.instances.get(root).signal, signal);
    assert.equal(douYinPlayerRuntime.instances.get(root).controls, next);
    stop();
    flip(next, grid);
    assert.deepEqual(buttons(), [0, 0]);
    assert.equal(cleaned, 2);
  });

it("U4 ARCH-02 播放器无关内容变化不触发全登记表清理", async (t) => {
  const page = makeMockDomElement("main"),
    root = makeMockDomElement("div", {}, ["basePlayerContainer"]),
    caption = makeMockDomElement("div");
  page.appendChild(root);
  root.appendChild(caption);
  root.appendChild(makeMockDomElement("xg-right-grid"));
  const { change, flush } = await playerObservers(t, page);
  PlayerControlExtensionRegistry.register({ id: "probe", order: 1, mount: () => makeMockDomElement("button") });
  flush();
  mockCountCollector(t);
  t.after(showCompleteLikeCommentCollectShareCount());
  flush();
  const prune = t.mock.method(douYinPlayerRuntime, "pruneDisconnectedContexts");
  for (let i = 0; i < 4; i++) {
    const text = makeMockDomElement("span");
    caption.appendChild(text);
    change(caption, [text]);
    text.remove();
    change(caption, [], [text]);
  }
  assert.equal(prune.mock.callCount(), 0);
  assert.equal(PlayerControlExtensionRegistry.getMountedInstanceCount(), 1);
});

for (const cleanupFirst of [false, true])
  it("V1 P1-02 整槽迁入内嵌播放器后不交付原结果，先清理=" + cleanupFirst, async (t) => {
    const { g, b, click, dialogs, notify, flush } = await parseControls(t);
    const slot = g.firstElementChild,
      button = slot.firstElementChild;
    const pending = click();
    const inner = makeMockDomElement("xg-right-grid");
    b.appendChild(inner);
    g.appendChild(b);
    inner.appendChild(slot);
    assert.equal(button.closest(".basePlayerContainer"), b);
    notify(
      [
        { type: "childList", target: g, addedNodes: [b], removedNodes: [slot] },
        { type: "childList", target: inner, addedNodes: [slot], removedNodes: [] },
      ],
      () => cleanupFirst
    );
    await pending;
    assert.equal(dialogs.length, 0);
    flush();
    await click(inner);
    assert.equal(JSON.parse(dialogs[0].content.text).awemeId, "Y");
  });

for (const nested of [true, false])
  it("V2 P2-01 新控件保留已有解析和下载按钮及点击，嵌套=" + nested, async (t) => {
    const { a, g, click, dialogs, notify, reg, flush } = await parseControls(t, true);
    const { supportVideoDownloader } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts");
    t.mock.method(douYinFeatureRuntime, "register", (feature) => feature.mount({ settings: { get: () => true } })[0]);
    const cleanups = supportVideoDownloader();
    t.after(() => cleanups.forEach((fn) => fn()));
    const outer = makeMockDomElement("section");
    a.appendChild(outer);
    if (nested) outer.appendChild(g);
    const parse = g.querySelector(".gm-video-filter-parse-btn"),
      download = g.querySelector(".gm-video-download-btn");
    assert.ok(parse && download);
    const pending = click();
    outer.classList.add("douyin-player-controls-right");
    notify([{ type: "attributes", target: outer, attributeName: "class", addedNodes: [], removedNodes: [] }]);
    await pending;
    flush();
    assert.equal(g.querySelector(".gm-video-filter-parse-btn"), parse);
    assert.equal(g.querySelector(".gm-video-download-btn"), download);
    assert.equal(JSON.parse(dialogs[0].content.text).awemeId, "X");
    for (const sel of [".gm-video-filter-parse-btn", ".gm-video-download-btn", '[data-dy-extension-slot="true"]'])
      assert.equal(a.querySelectorAll(sel).length, 2);
    reg.clearAll();
    assert.equal(a.querySelectorAll('[data-dy-extension-slot="true"]').length, 0);
  });

it("直播内实际作品用于计数、播放、缓存固定和解析，忽略控件里的预览", async (t) => {
  const { a, b, g, reg, click, flush, dialogs } = await parseControls(t);
  const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  t.after(() => store.clear());
  b.remove();
  const inner = a.appendChild(makeMockDomElement("section")).appendChild(makeMockDomElement("div", {}, ["xgplayer"]));
  inner.__reactFiber$test = a.__reactFiber$test;
  delete a.__reactFiber$test;
  inner.appendChild(g);
  g.appendChild(makeMockDomElement("video")).src = "preview.mp4";
  const video = inner.appendChild(makeMockDomElement("video"));
  video.src = "main.mp4";
  const label = makeMockDomElement("span"),
    find = a.querySelector.bind(a);
  a.querySelector = (sel) => (sel.startsWith('[data-e2e="video-player-digg"] >') ? label : find(sel));
  for (const [aweme_id, digg_count] of [
    ["X", 111],
    ["Z", 999],
  ])
    store.recordNetworkAweme({ aweme_id, statistics: { digg_count } });
  t.after(showCompleteLikeCommentCollectShareCount());
  flush();
  reg.reconcileNow();
  const pending = click();
  const current = douYinPlayerRuntime.setActiveFromVideo(video);
  await pending;
  assert.deepEqual(
    [
      a.getAttribute("data-show-full-count"),
      label.textContent,
      current.awemeId,
      store.getPinnedIds(),
      dialogs.map((d) => JSON.parse(d.content.text).awemeId),
    ],
    ["X", "111", "X", ["X"], ["X"]]
  );
});

for (const [kind, feed, update] of [
  ["xgplayer", true, "Z"],
  ["xgplayer", false, null],
  ["douyin-player", true, "X"],
  ["douyin-player", true, null],
])
  it(`W1 P1-01 直播内 base 包裹实际作品 ${kind} feed=${feed} update=${update}`, async (t) => {
    const { a, b, g, live, click, reg, dialogs } = await parseControls(t);
    const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
    t.after(() => store.clear());
    t.mock.method((await import("qmsg")).default, "error", () => {});
    const inner = makeMockDomElement("div", {}, [kind]);
    inner.__reactFiber$test = a.__reactFiber$test;
    delete a.__reactFiber$test;
    if (!feed) delete live.__reactFiber$test;
    if (!update) b.remove();
    a.appendChild(makeMockDomElement("section")).appendChild(inner);
    inner.appendChild(g);
    reg.reconcileNow();
    const pending = click();
    if (update) store.recordNetworkAweme({ aweme_id: update, desc: "changed" });
    await pending;
    assert.deepEqual(
      dialogs.map((d) => JSON.parse(d.content.text).awemeId),
      update === "X" ? [] : ["X"]
    );
  });

for (const location of ["self", "neighbor", "feed", "neighborAndValid"])
  it("W1 P2-01 直属控件排除其他直播和控件内部的播放器 " + location, async (t) => {
    const { a, b, g, live, reg, click, dialogs } = await parseControls(t);
    delete live.__reactFiber$test;
    b.remove();
    live.appendChild(g);
    const host =
      location === "self"
        ? g
        : live.appendChild(
            location === "feed"
              ? makeMockDomElement("div", { "data-e2e": "feed-live" })
              : makeMockDomElement("xg-right-grid")
          );
    host.appendChild(a);
    if (location === "neighborAndValid") {
      b.isConnected = true;
      live.appendChild(b);
    }
    const errors = t.mock.method((await import("qmsg")).default, "error", () => {});
    reg.reconcileNow();
    await click();
    assert.deepEqual(
      dialogs.map((d) => JSON.parse(d.content.text).awemeId),
      location === "neighborAndValid" ? ["Y"] : []
    );
    assert.equal(errors.mock.callCount(), location === "neighborAndValid" ? 0 : 1);
  });

for (const placement of ["feed", "outer", "inner"])
  for (const replace of [true, false])
    it(`W2 P1-02 同链外层提供作品，实际视频决定换代 placement=${placement} replace=${replace}`, async (t) => {
      const { a, b, g, live, reg, click, dialogs } = await parseControls(t);
      delete live.__reactFiber$test;
      b.remove();
      a.classList.remove("basePlayerContainer");
      a.classList.add("xgplayer");
      const base = makeMockDomElement("div", {}, ["basePlayerContainer"]);
      a.appendChild(makeMockDomElement("section")).appendChild(base);
      const video = base.appendChild(makeMockDomElement("video"));
      video.src = "first.mp4";
      ({ feed: live, outer: a, inner: base })[placement].appendChild(g);
      if (placement === "outer") g.appendChild(makeMockDomElement("video")).src = "preview.mp4";
      reg.reconcileNow();
      const p = douYinPlayerRuntime;
      const signal = p.getOrCreateContext(base, video).signal;
      const pending = click();
      if (replace) {
        video.remove();
        const next = base.appendChild(makeMockDomElement("video"));
        next.src = "second.mp4";
        p.getOrCreateContext(base, next);
      } else p.setActiveFromVideo(video);
      await pending;
      if (!replace) assert.equal(p.current.awemeId, "X");
      assert.equal(signal.aborted, replace);
      assert.deepEqual(
        dialogs.map((d) => JSON.parse(d.content.text).awemeId),
        replace ? [] : ["X"]
      );
    });

for (const cleanupFirst of [false, true])
  it("W2 P1-03 整组控件从视频移入同根直播，先清理=" + cleanupFirst, async (t) => {
    const { a, b, g, click, dialogs, notify, flush } = await parseControls(t, true);
    const pending = click();
    const live = makeMockDomElement("div", { "data-e2e": "feed-live" });
    live.__reactFiber$test = b.__reactFiber$test;
    a.appendChild(live);
    live.appendChild(g);
    notify(
      [
        { type: "childList", target: a, addedNodes: [live], removedNodes: [g] },
        { type: "childList", target: live, addedNodes: [g], removedNodes: [] },
      ],
      () => cleanupFirst
    );
    await pending;
    assert.equal(dialogs.length, 0);
    flush();
    await click();
    assert.equal(JSON.parse(dialogs[0].content.text).awemeId, "Y");
  });

for (const own of ["none", "paused", "playing", "preview", "preview-paused"])
  it("W3 P1-04 外层活动标记只按自有视频评分，静音只操作当前视频 " + own, async (t) => {
    const { a, b, live, page, reg, click, dialogs } = await parseControls(t);
    const { DouYinVideoPlayerCommands: commands } = await runtime.load(
      "/src/main/video/player/DouYinVideoPlayerCommands.ts"
    );
    b.remove();
    const host = makeMockDomElement("div", { "data-e2e": "feed-active-video" }, ["basePlayerContainer"]);
    page.appendChild(host);
    host.appendChild(live);
    a.classList.remove("basePlayerContainer");
    a.classList.add("xgplayer");
    a.getBoundingClientRect = host.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      bottom: 100,
      right: 100,
      width: 100,
      height: 100,
    });
    const inner = a.appendChild(makeMockDomElement("video"));
    const preview = own === "preview" || own === "preview-paused";
    const parent = preview ? host.appendChild(makeMockDomElement("xg-right-grid")) : own === "none" ? page : host;
    const other = parent.appendChild(makeMockDomElement("video"));
    inner.src = "x.mp4";
    other.src = "other.mp4";
    inner.muted = other.muted = inner.paused = false;
    other.paused = own === "paused";
    t.mock.method(document, "querySelectorAll", (selector) =>
      selector === "video[src]" ? [inner, other] : page.querySelectorAll(selector)
    );
    reg.reconcileNow();
    douYinPlayerRuntime.setActiveFromVideo(inner);
    if (own === "preview-paused") inner.paused = true;
    const pending = click();
    if (preview) douYinPlayerRuntime.setActiveFromVideo(other);
    commands.toggleMute();
    await pending;
    if (preview) assert.equal(douYinPlayerRuntime.current?.video, inner);
    assert.deepEqual([inner.muted, other.muted], own === "playing" ? [false, true] : [true, false]);
    assert.deepEqual(
      dialogs.map((d) => JSON.parse(d.content.text).awemeId),
      own === "playing" ? [] : ["X"]
    );
  });

it("冷启动时先出现的直播小窗不抢占尚未播放的正片根", (t) => {
  const card = makeMockDomElement("div", { "data-e2e": "feed-active-video" });
  const live = card.appendChild(makeMockDomElement("div", { "data-e2e": "feed-live" }, ["isSmallWindow"]));
  const preview = live
    .appendChild(makeMockDomElement("div", {}, ["douyin-player"]))
    .appendChild(makeMockDomElement("video"));
  preview.src = "preview.mp4";
  preview.paused = false;
  const root = card.appendChild(makeMockDomElement("div", {}, ["basePlayerContainer"]));
  const main = root.appendChild(makeMockDomElement("video"));
  main.src = "main.mp4";
  main.paused = true;
  t.mock.method(document, "querySelectorAll", (selector) => (selector.includes("feed-active-video") ? [card] : []));
  const player = new DouYinPlayerRuntime({ awemeStore: null });
  t.after(() => player.reset());
  const current = player.resolveCurrent();
  assert.equal(current?.root, root);
  assert.equal(current?.video, main);
});

it("同一推荐卡里先挂载的直播小窗不会接管正片，独立直播仍能激活", async (t) => {
  const { findPlaybackVideo } = await runtime.load("/src/utils/PlayerMedia.ts");
  const slide = makeMockDomElement("div", { "data-e2e": "feed-active-video" }, ["basePlayerContainer"]);
  const live = slide.appendChild(makeMockDomElement("div", { "data-e2e": "feed-live" }, ["isSmallWindow"]));
  const preview = live
    .appendChild(makeMockDomElement("div", {}, ["douyin-player"]))
    .appendChild(makeMockDomElement("video"));
  const main = slide.appendChild(makeMockDomElement("video"));
  main.src = "main.mp4";
  preview.src = "live.mp4";
  main.paused = preview.paused = false;
  t.mock.method(document, "querySelectorAll", (selector) => (selector.includes("feed-active-video") ? [slide] : []));
  const player = new DouYinPlayerRuntime({ awemeStore: null });
  t.after(() => player.reset());
  player.setActiveFromVideo(main);
  player.setActiveFromVideo(preview);
  assert.equal(player.current?.video, main);
  assert.equal(findPlaybackVideo(slide), main);
  live.classList.remove("isSmallWindow");
  player.setActiveFromVideo(preview);
  assert.equal(player.current?.video, preview);
});

it("静音回退保留普通视频，跳过控件内的预览视频", async (t) => {
  const { DouYinVideoPlayerCommands: commands } = await runtime.load(
    "/src/main/video/player/DouYinVideoPlayerCommands.ts"
  );
  const main = makeMockDomElement("video");
  const preview = makeMockDomElement("xg-right-grid").appendChild(makeMockDomElement("video"));
  main.src = "main.mp4";
  preview.src = "preview.mp4";
  main.muted = preview.muted = false;
  t.mock.method(douYinPlayerRuntime, "resolveCurrent", () => null);
  t.mock.method(document, "querySelectorAll", (selector) => (selector === "video[src]" ? [main, preview] : []));
  commands.toggleMute();
  assert.deepEqual([main.muted, preview.muted], [true, false]);
});

for (const videoFirst of [false, true, "clearBeforeIdle"])
  it("W4 P2-02 仅运行时存活，隐藏根随包装层卸载，先卸载视频=" + videoFirst, async (t) => {
    const page = makeMockDomElement("main");
    const { observed, change, notify, flush } = await playerObservers(t, page);
    const p = douYinPlayerRuntime,
      stop = p.start();
    const wrapper = page.appendChild(makeMockDomElement("section"));
    const root = wrapper.appendChild(makeMockDomElement("div", {}, ["basePlayerContainer"]));
    const video = root.appendChild(makeMockDomElement("video"));
    video.src = "video.mp4";
    const first = p.setActiveFromVideo(video).signal;
    if (videoFirst) {
      video.remove();
      change(root, [], [video]);
    }
    root.classList.remove("basePlayerContainer");
    change(page, [wrapper], [wrapper]);
    assert.equal(first.aborted, false);
    wrapper.remove();
    root.isConnected = false;
    notify([{ type: "childList", target: page, removedNodes: [wrapper], addedNodes: [] }], () => {
      if (videoFirst === "clearBeforeIdle") root.remove();
    });
    assert.deepEqual([first.aborted, observed.size, p.getTrackedRootCount()], [true, 0, 0]);
    root.isConnected = true;
    page.appendChild(root);
    const next = p.getOrCreateContext(root);
    root.remove();
    notify([{ type: "childList", target: page, removedNodes: [root], addedNodes: [] }], () => false);
    stop();
    assert.equal(next.signal.aborted, true);
    root.isConnected = true;
    page.appendChild(root);
    const release = p.start();
    const renewed = p.getOrCreateContext(root);
    flush();
    assert.equal(renewed.signal.aborted, false);
    release();
    assert.equal(observed.size, 0);
  });

for (const tracked of [false, true])
  for (const mode of ["strip", "afterDetach", "stop"])
    it((tracked ? "W4 P2-02 已播放的隐藏根移除后释放 " : "V2 P2-02 隐藏根只读计数后无残留 ") + mode, async (t) => {
      const page = makeMockDomElement("main"),
        p = douYinPlayerRuntime;
      const { observed, change, flush } = await playerObservers(t, page);
      mockCountCollector(t);
      t.after(p.start());
      const roots = Array.from({ length: 4 }, (_, i) => {
        const el = makeMockDomElement("div", {}, ["basePlayerContainer"]),
          label = makeMockDomElement("span");
        el.__reactFiber$test = { memoizedProps: { awemeInfo: { awemeId: "v" + i, stats: { diggCount: 101 + i } } } };
        el.querySelector = (sel) => (sel.startsWith('[data-e2e="video-player-digg"] >') ? label : null);
        page.appendChild(el);
        if (tracked) {
          const video = el.appendChild(makeMockDomElement("video"));
          video.src = i + ".mp4";
          p.setActiveFromVideo(video);
        }
        return { el, label };
      });
      const stop = showCompleteLikeCommentCollectShareCount();
      t.after(() => {
        if (mode !== "stop") stop();
      });
      flush();
      const signals = [];
      for (const [i, { el, label }] of roots.entries()) {
        assert.equal(el.getAttribute("data-show-full-count"), "v" + i);
        assert.equal(label.textContent, String(101 + i));
        if (p.instances.has(el)) signals.push(p.instances.get(el).signal);
      }
      assert.equal(signals.length, tracked ? 4 : 0);
      if (mode === "stop") stop();
      assert.equal(
        signals.some((s) => s.aborted),
        false
      );
      for (const { el } of roots) {
        if (mode === "strip") el.classList.remove("basePlayerContainer");
        el.remove();
        if (mode === "afterDetach") el.classList.remove("basePlayerContainer");
        change(page, [], [el]);
      }
      assert.deepEqual([p.getTrackedRootCount(), observed.size, signals.filter((s) => !s.aborted).length], [0, 0, 0]);
    });

for (const modern of [false, true])
  for (const split of modern ? [true, false, "strip", "afterDetach", "replace", "nested"] : [true, false])
    it(
      (typeof split === "string" ? "W4" : "V3") + " P3-01 清理空控制栏快照 modern=" + modern + " split=" + split,
      async (t) => {
        const page = makeMockDomElement("main"),
          p = douYinPlayerRuntime,
          root = makeMockDomElement("div", {}, ["basePlayerContainer"]);
        const bar = modern
          ? makeMockDomElement("div", {}, ["douyin-player-controls"])
          : makeMockDomElement("xg-controls");
        const grid = modern
          ? makeMockDomElement("div", {}, ["douyin-player-controls-right"])
          : makeMockDomElement("xg-right-grid");
        page.appendChild(root);
        const parent = split === "nested" ? root.appendChild(makeMockDomElement("div", {}, ["xgplayer"])) : root;
        parent.appendChild(bar);
        bar.appendChild(grid);
        const { change, flush } = await playerObservers(t, page);
        const reg = PlayerControlExtensionRegistry;
        reg.register({ id: "bar", order: 1, mount: () => makeMockDomElement("button") });
        flush();
        const before = p.instances.get(root);
        assert.equal(before.controls, bar);
        if (split) {
          grid.remove();
          change(bar, [], [grid]);
          assert.equal(p.instances.get(root).controls, bar);
        }
        if (split === "strip" || split === "replace" || split === "nested")
          bar.classList.remove("douyin-player-controls");
        bar.remove();
        if (split === "afterDetach") bar.classList.remove("douyin-player-controls");
        grid.isConnected = false;
        const replacement =
          split === "replace" ? root.appendChild(makeMockDomElement("div", {}, ["douyin-player-controls"])) : null;
        change(parent, replacement ? [replacement] : [], [bar]);
        assert.equal(reg.getMountedInstanceCount(), 0);
        assert.equal(p.instances.get(root).signal, before.signal);
        assert.equal(p.instances.get(root).controls === replacement, true);
      }
    );
