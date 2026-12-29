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
let DouYinPlayerRuntime;
let PLAYER_INACTIVE_ATTR;
let setAttributeIdempotent;
let syncPlayerInactiveAttribute;
let startPlayerInactiveStateSync;
let DouYinVideoElementAutoHide;
let DouYinVideoElementAutoHideRoleAttr;
let DouYinMutationScheduler;
let Panel;

class MockAttrElement extends globalThis.HTMLElement {
  #tagName;
  #attrs = new Map();
  #classes = new Set();
  #classList;
  #children = [];
  #parent = null;
  #listeners = new Map();
  #connected = true;
  setAttributeCalls = 0;

  constructor(tagName = "div", attrs = {}, classes = []) {
    super();
    this.#tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      this.#attrs.set(k, String(v));
    }
    classes.forEach((cls) => this.#classes.add(cls));
    this.#classList = {
      contains: (name) => this.#classes.has(name),
      add: (name) => this.#classes.add(name),
      remove: (name) => this.#classes.delete(name),
    };
  }

  get classList() {
    return this.#classList;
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

  get id() {
    return this.#attrs.get("id") ?? "";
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

  get parentNode() {
    return this.#parent;
  }

  get children() {
    return this.#children;
  }

  appendChild(child) {
    child.#parent = this;
    this.#children.push(child);
    return child;
  }

  remove() {
    this.#connected = false;
    if (this.#parent) {
      this.#parent.#children = this.#parent.#children.filter((item) => item !== this);
      this.#parent = null;
    }
  }

  contains(node) {
    if (node === this) return true;
    return this.#children.some((child) => child.contains(node));
  }

  getAttribute(name) {
    return this.#attrs.has(name) ? this.#attrs.get(name) : null;
  }

  setAttribute(name, value) {
    this.setAttributeCalls++;
    this.#attrs.set(name, String(value));
  }

  hasAttribute(name) {
    return this.#attrs.has(name);
  }

  removeAttribute(name) {
    this.#attrs.delete(name);
  }

  addEventListener(type, fn) {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type, fn) {
    this.#listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event) {
    const handlers = Array.from(this.#listeners.get(event.type) ?? []);
    handlers.forEach((fn) => fn(event));
    return true;
  }

  matches(selector) {
    return selector
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .some((part) => {
        if (part.includes(":not([data-is-inject-mouse-hide])")) {
          if (this.hasAttribute("data-is-inject-mouse-hide")) return false;
          part = part.replace(":not([data-is-inject-mouse-hide])", "").trim();
        }
        if (part.startsWith(".")) {
          return this.#classes.has(part.slice(1));
        }
        if (part.startsWith("#")) {
          return this.id === part.slice(1);
        }
        if (part.startsWith("[")) {
          const match = part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (!match) return false;
          const [, attr, expected] = match;
          return expected === undefined ? this.hasAttribute(attr) : this.getAttribute(attr) === expected;
        }
        return this.#tagName.toLowerCase() === part.toLowerCase();
      });
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.#parent;
    }
    return null;
  }

  querySelector(selector) {
    for (const child of this.#children) {
      if (child.matches(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.#children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  compareDocumentPosition(other) {
    return this === other ? 0 : 4;
  }
}

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ DouYinPlayerRuntime } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts"));
  ({ PLAYER_INACTIVE_ATTR, setAttributeIdempotent, syncPlayerInactiveAttribute, startPlayerInactiveStateSync } =
    await runtime.load("/src/main/video/player/PlayerStateAttributeSync.ts"));
  ({ DouYinVideoElementAutoHide, DouYinVideoElementAutoHideRoleAttr } = await runtime.load(
    "/src/main/video/DouYinVideoElementAutoHide.ts"
  ));
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
});

after(async () => {
  await runtime?.close();
});

describe("PlayerStateAttributeSync (.xgplayer-inactive -> data-dy-player-inactive)", () => {
  it("同步独立详情和新版普通播放器的空闲状态，移除后不留属性", () => {
    const playerRuntime = new DouYinPlayerRuntime();
    const detail = new MockAttrElement("div", { "data-e2e": "player-container" });
    const base = detail.appendChild(new MockAttrElement("div", {}, ["basePlayerContainer", "xgplayer"]));
    const feed = new MockAttrElement("div", {}, ["playerContainer"]);
    const modern = feed.appendChild(new MockAttrElement("div", {}, ["douyin-player", "douyin-player-inactive"]));
    const stop = startPlayerInactiveStateSync({ runtime: playerRuntime, root: detail, useMutationScheduler: false });
    try {
      playerRuntime.getOrCreateContext(base);
      playerRuntime.getOrCreateContext(modern);
      assert.equal(detail.getAttribute(PLAYER_INACTIVE_ATTR), "false");
      assert.equal(feed.getAttribute(PLAYER_INACTIVE_ATTR), "true");
      modern.classList.remove("douyin-player-inactive");
      assert.equal(syncPlayerInactiveAttribute(modern), true);
      assert.equal(feed.getAttribute(PLAYER_INACTIVE_ATTR), "false");
    } finally {
      stop();
      playerRuntime.reset();
    }
    assert.equal(detail.hasAttribute(PLAYER_INACTIVE_ATTR), false);
    assert.equal(feed.hasAttribute(PLAYER_INACTIVE_ATTR), false);
  });

  it("同坐标事件不延长空闲时间，换片、直播和停用释放旧状态", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const playerRuntime = new DouYinPlayerRuntime();
    const create = (live = false) => {
      const container = new MockAttrElement("div", live ? { "data-e2e": "feed-live" } : {}, ["playerContainer"]);
      const root = container.appendChild(new MockAttrElement("div", {}, ["basePlayerContainer"]));
      const video = root.appendChild(new MockAttrElement("video"));
      const move = (x) => container.dispatchEvent({ type: "mousemove", clientX: x, clientY: 30, buttons: 0 });
      return { container, root, video, move, idle: () => container.hasAttribute("data-dy-pointer-idle") };
    };
    const a = create(),
      b = create(),
      live = create(true);
    playerRuntime.setActiveFromVideo(a.video);
    const stop = startPlayerInactiveStateSync({
      runtime: playerRuntime,
      root: a.container,
      useMutationScheduler: false,
    });
    try {
      a.move(10);
      t.mock.timers.tick(1500);
      a.move(10);
      t.mock.timers.tick(500);
      assert.equal(a.idle(), true);
      a.move(10);
      assert.equal(a.idle(), true);
      a.move(11);
      assert.equal(a.idle(), false);
      a.video.paused = true;
      a.video.dispatchEvent({ type: "pause" });
      t.mock.timers.tick(3000);
      assert.equal(a.idle(), false);
      a.video.paused = false;
      playerRuntime.setActiveFromVideo(a.video);
      a.video.dispatchEvent({ type: "play" });
      t.mock.timers.tick(1999);
      a.move(11);
      assert.equal(a.idle(), false);
      t.mock.timers.tick(1);
      assert.equal(a.idle(), true, "同视频恢复播放两秒后静止指针应空闲");
      a.video.paused = true;
      a.video.dispatchEvent({ type: "pause" });
      assert.equal(a.idle(), false);
      a.video.paused = false;
      a.video.dispatchEvent({ type: "play" });
      t.mock.timers.tick(1000);
      playerRuntime.setActiveFromVideo(b.video);
      a.video.dispatchEvent({ type: "play" });
      t.mock.timers.tick(1000);
      assert.equal(a.idle(), false);
      assert.equal(b.idle(), false);
      b.move(11);
      t.mock.timers.tick(1000);
      assert.equal(b.idle(), true);
      playerRuntime.setActiveFromVideo(live.video);
      t.mock.timers.tick(2500);
      assert.equal(b.idle(), false);
      assert.equal(live.idle(), false);
      playerRuntime.setActiveFromVideo(a.video);
      playerRuntime.disposeContext(a.root);
      t.mock.timers.tick(2500);
      assert.equal(a.idle(), false);
      playerRuntime.setActiveFromVideo(b.video);
    } finally {
      stop();
      playerRuntime.reset();
    }
    b.video.dispatchEvent({ type: "play" });
    b.move(20);
    t.mock.timers.tick(2500);
    assert.equal(b.idle(), false);
  });

  it("writes attributes idempotently and observes tracked .xgplayer directly without subtree: true", () => {
    const observedCalls = [];
    const originalMO = globalThis.MutationObserver;
    class TrackingMutationObserver {
      constructor(cb) {
        this.cb = cb;
        this.disconnected = false;
      }
      observe(target, config) {
        observedCalls.push({ observer: this, target, config });
      }
      disconnect() {
        this.disconnected = true;
      }
    }
    globalThis.MutationObserver = TrackingMutationObserver;

    try {
      const playerRuntime = new DouYinPlayerRuntime();
      const playerContainer = new MockAttrElement("div", {}, ["playerContainer"]);
      const basePlayer = new MockAttrElement("div", {}, ["basePlayerContainer"]);
      const xgplayer = new MockAttrElement("div", {}, ["xgplayer"]);
      playerContainer.appendChild(basePlayer);
      basePlayer.appendChild(xgplayer);

      // Idempotent helper check
      assert.equal(setAttributeIdempotent(playerContainer, "data-test", "1"), true);
      const writesBefore = playerContainer.setAttributeCalls;
      assert.equal(setAttributeIdempotent(playerContainer, "data-test", "1"), false);
      assert.equal(playerContainer.setAttributeCalls, writesBefore, "redundant setAttribute must be skipped");

      const stop = startPlayerInactiveStateSync({
        runtime: playerRuntime,
        root: playerContainer,
        useMutationScheduler: false,
      });

      // Mounting a player triggers targeted class-only observer (never subtree: true)
      playerRuntime.getOrCreateContext(basePlayer);
      assert.equal(playerContainer.getAttribute(PLAYER_INACTIVE_ATTR), "false");
      assert.equal(observedCalls.length, 1);
      assert.equal(observedCalls[0].target, xgplayer);
      assert.deepEqual(observedCalls[0].config, { attributes: true, attributeFilter: ["class"] });

      // Simulate xgplayer becoming inactive -> updates data-dy-player-inactive="true"
      xgplayer.classList.add("xgplayer-inactive");
      observedCalls[0].observer.cb([], observedCalls[0].observer);
      assert.equal(playerContainer.getAttribute(PLAYER_INACTIVE_ATTR), "true");

      // Repeated sync with unchanged class does not perform extra setAttribute writes
      const callsAtTrue = playerContainer.setAttributeCalls;
      assert.equal(syncPlayerInactiveAttribute(xgplayer, playerContainer), false);
      assert.equal(playerContainer.setAttributeCalls, callsAtTrue);

      // Disposing the player context disconnects its observer and clears the attribute
      playerRuntime.disposeContext(basePlayer);
      assert.equal(observedCalls[0].observer.disconnected, true);
      assert.equal(playerContainer.hasAttribute(PLAYER_INACTIVE_ATTR), false);

      stop();
    } finally {
      globalThis.MutationObserver = originalMO;
    }
  });
});

describe("DouYinVideoElementAutoHide role attributes, delayedCssSelectors, and shared hoverGroup", () => {
  it("tracks shared hoverGroup ref-counts across info & controls and clears cleanly on teardown", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalCollect = DouYinMutationScheduler.collectElements;
    const originalIO = globalThis.IntersectionObserver;

    const host = new MockAttrElement("div", {}, ["basePlayerContainer"]);
    const infoEl = new MockAttrElement("div", {}, ["info-wrap"]);
    const controlsEl = new MockAttrElement("xg-controls", {}, ["xgplayer-controls"]);
    host.appendChild(infoEl);
    host.appendChild(controlsEl);

    const registeredTasks = [];
    DouYinMutationScheduler.register = (task) => {
      registeredTasks.push(task);
      return () => {};
    };
    DouYinMutationScheduler.collectElements = (_batch, selectors) => {
      const joined = selectors.join(",");
      if (joined.includes("info-wrap")) return [infoEl];
      if (joined.includes("xgplayer-controls")) return [controlsEl];
      return [];
    };
    globalThis.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    const delayKey = "test-autohide-hover-delay";
    Panel.setValue(delayKey, 3000);

    const hoverGroup = {
      attr: "data-dy-bottom-hover",
      resolveHost: ($el) => $el.closest(".basePlayerContainer"),
    };

    let cleanups = [];
    try {
      const infoCleanups = DouYinVideoElementAutoHide(delayKey, [".info-wrap"], false, undefined, {
        role: "bottom-info",
        delayedCssSelectors: [`[${DouYinVideoElementAutoHideRoleAttr}="bottom-info"]`],
        hoverGroup,
      });
      const controlsCleanups = DouYinVideoElementAutoHide(delayKey, [".xgplayer-controls"], true, undefined, {
        role: "bottom-controls",
        hoverGroup,
      });
      cleanups = [...infoCleanups, ...controlsCleanups];

      // Delayed CSS uses attribute role selector rather than :has()
      const infoStyleEl = infoCleanups.find((item) => item && typeof item === "object" && "innerHTML" in item);
      assert.ok(infoStyleEl, "expected style element");
      assert.equal(infoStyleEl.innerHTML.includes(":has("), false);
      assert.equal(infoStyleEl.innerHTML.includes('[data-dy-autohide-role="bottom-info"]'), true);

      // Run both scheduled scans
      registeredTasks.forEach((task) => task.run({ isFullScan: true, recordCount: 1, addedElements: [] }));
      assert.equal(infoEl.getAttribute(DouYinVideoElementAutoHideRoleAttr), "bottom-info");
      assert.equal(controlsEl.getAttribute(DouYinVideoElementAutoHideRoleAttr), "bottom-controls");

      // Hover info -> sets data-dy-bottom-hover="true" on shared host
      infoEl.dispatchEvent(new Event("mouseenter"));
      assert.equal(host.getAttribute("data-dy-bottom-hover"), "true");

      // Move pointer into controls BEFORE leaving info -> attribute stays "true" without flicker
      controlsEl.dispatchEvent(new Event("mouseenter"));
      infoEl.dispatchEvent(new Event("mouseleave"));
      assert.equal(host.getAttribute("data-dy-bottom-hover"), "true");

      // Leave controls -> ref-count reaches 0 -> attribute removed
      controlsEl.dispatchEvent(new Event("mouseleave"));
      assert.equal(host.hasAttribute("data-dy-bottom-hover"), false);

      // Teardown while hovered must immediately clear host hover attribute (never stuck)
      infoEl.dispatchEvent(new Event("mouseenter"));
      assert.equal(host.getAttribute("data-dy-bottom-hover"), "true");
      cleanups.forEach((item) => {
        if (typeof item === "function") item();
      });
      cleanups = [];
      assert.equal(host.hasAttribute("data-dy-bottom-hover"), false);
      assert.equal(infoEl.hasAttribute(DouYinVideoElementAutoHideRoleAttr), false);
    } finally {
      cleanups.forEach((item) => {
        if (typeof item === "function") item();
      });
      DouYinMutationScheduler.register = originalRegister;
      DouYinMutationScheduler.collectElements = originalCollect;
      globalThis.IntersectionObserver = originalIO;
    }
  });

  it("clears data-dy-bottom-hover when a hovered member is detached without mouseleave and shares .playerContainer across siblings", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalCollect = DouYinMutationScheduler.collectElements;
    const originalIO = globalThis.IntersectionObserver;

    // Sibling layout: #video-info-wrap wrapper sits under .playerContainer alongside .basePlayerContainer
    const playerContainer = new MockAttrElement("div", {}, ["playerContainer"]);
    const basePlayer = new MockAttrElement("div", {}, ["basePlayerContainer"]);
    const controlsEl = new MockAttrElement("xg-controls", {}, ["xgplayer-controls"]);
    const infoWrapper = new MockAttrElement("div", {}, ["info-wrap"]);
    basePlayer.appendChild(controlsEl);
    playerContainer.appendChild(basePlayer);
    playerContainer.appendChild(infoWrapper);

    const registeredTasks = [];
    DouYinMutationScheduler.register = (task) => {
      registeredTasks.push(task);
      return () => {};
    };
    DouYinMutationScheduler.collectElements = (_batch, selectors) => {
      const joined = selectors.join(",");
      if (joined.includes("info-wrap")) return [infoWrapper];
      if (joined.includes("xgplayer-controls")) return [controlsEl];
      return [];
    };
    globalThis.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    const delayKey = "test-autohide-detach-delay";
    Panel.setValue(delayKey, 3000);
    const hoverGroup = {
      attr: "data-dy-bottom-hover",
      resolveHost: ($el) => $el.closest(".playerContainer") ?? $el.closest(".basePlayerContainer"),
    };

    let cleanups = [];
    try {
      cleanups = [
        ...DouYinVideoElementAutoHide(delayKey, [".info-wrap"], false, undefined, {
          role: "bottom-info",
          hoverGroup,
        }),
        ...DouYinVideoElementAutoHide(delayKey, [".xgplayer-controls"], true, undefined, {
          role: "bottom-controls",
          hoverGroup,
        }),
      ];
      registeredTasks.forEach((task) => task.run({ isFullScan: true, recordCount: 1, addedElements: [] }));

      // Hover controls inside .basePlayerContainer -> stamps shared .playerContainer
      controlsEl.dispatchEvent(new Event("mouseenter"));
      assert.equal(playerContainer.getAttribute("data-dy-bottom-hover"), "true");

      // Detach controlsEl while hovered (no mouseleave fires!) -> host mouseover prunes disconnected member
      controlsEl.remove();
      playerContainer.dispatchEvent(new Event("mouseover"));
      assert.equal(playerContainer.hasAttribute("data-dy-bottom-hover"), false);

      // Re-test host mouseleave fallback clearing any stale hover state
      infoWrapper.dispatchEvent(new Event("mouseenter"));
      assert.equal(playerContainer.getAttribute("data-dy-bottom-hover"), "true");
      infoWrapper.remove();
      playerContainer.dispatchEvent(new Event("mouseleave"));
      assert.equal(playerContainer.hasAttribute("data-dy-bottom-hover"), false);
    } finally {
      cleanups.forEach((item) => {
        if (typeof item === "function") item();
      });
      DouYinMutationScheduler.register = originalRegister;
      DouYinMutationScheduler.collectElements = originalCollect;
      globalThis.IntersectionObserver = originalIO;
    }
  });
});

describe("Static Tier-1 :has() elimination guards", () => {
  it("eliminates high-frequency dynamic :has() rules from fullscreen, auto-hide, and portrait split styles", () => {
    const fullscreenSrc = fs.readFileSync(
      path.join(srcRootDir, "main/video/player/DouYinVideoPlayerFullscreen.ts"),
      "utf8"
    );
    const stylesSrc = fs.readFileSync(path.join(srcRootDir, "main/video/player/DouYinVideoPlayerStyles.ts"), "utf8");
    const portraitCss = fs
      .readFileSync(path.join(srcRootDir, "main/video/css/portraitCommentSplit.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    assert.equal(
      fullscreenSrc.includes(".playerContainer:not(:has(.xgplayer-inactive))"),
      false,
      "DouYinVideoPlayerFullscreen.ts must use data-dy-player-inactive instead of :not(:has(.xgplayer-inactive))"
    );
    assert.equal(
      /div:has\([^)]*:hover/.test(stylesSrc),
      false,
      "DouYinVideoPlayerStyles.ts must not use bare div:has(...:hover) selectors"
    );
    assert.equal(
      /^\s*div:has\(/m.test(stylesSrc),
      false,
      "DouYinVideoPlayerStyles.ts must not contain unscoped leading div:has(...) selectors"
    );
    assert.equal(
      portraitCss.includes(":has("),
      false,
      'portraitCommentSplit.css must use [data-dy-comment-open="true"] instead of :has([data-comment-show])'
    );
    assert.equal(portraitCss.includes('[data-dy-comment-open="true"]'), true);
  });
});
