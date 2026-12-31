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
let commentTimeJump;
let findCommentTimeMatches;
let parseCommentTimestampSeconds;
let hookCopyLinkButton;
let DouYinLiveMessageFilter;
let DouYinHook;
let DouYinLive;
let DouYin;
let DouYinAccount;
let DouYinRecommend;
let DouYinRouter;
let DouYinMutationScheduler;
let PatchScope;
let douYinFeatureRuntime;
let douYinPlayerRuntime;
let DouYinVideoPlayer;
let DOMUtils;
let utils;
let Panel;
let Qmsg;

class MockTextNode {
  nodeType = 3;
  parentNode = null;
  parentElement = null;
  textContent = "";

  constructor(text) {
    this.textContent = String(text);
  }
}

class MockMiniElement extends globalThis.HTMLElement {
  #tagName;
  #attrs = new Map();
  #children = [];
  #parent = null;

  constructor(tagName = "div", attrs = {}) {
    super();
    this.#tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      this.#attrs.set(k, String(v));
    }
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
    return true;
  }

  get className() {
    return this.#attrs.get("class") ?? "";
  }

  set className(value) {
    this.#attrs.set("class", String(value));
  }

  get parentNode() {
    return this.#parent;
  }

  set parentNode(value) {
    this.#parent = value;
  }

  get parentElement() {
    return this.#parent;
  }

  set parentElement(value) {
    this.#parent = value;
  }

  get childNodes() {
    return this.#children;
  }

  get children() {
    return this.#children.filter((node) => node.nodeType === 1);
  }

  get textContent() {
    return this.#children.map((node) => node.textContent ?? "").join("");
  }

  set textContent(value) {
    this.#children = [];
    if (value !== "" && value != null) {
      this.appendChild(new MockTextNode(String(value)));
    }
  }

  appendChild(child) {
    if (child.parentNode && child.parentNode !== this) {
      const idx = child.parentNode.#children.indexOf(child);
      if (idx >= 0) child.parentNode.#children.splice(idx, 1);
    }
    child.parentNode = this;
    child.parentElement = this;
    this.#children.push(child);
    return child;
  }

  replaceChild(nextNode, prevNode) {
    const idx = this.#children.indexOf(prevNode);
    assert.ok(idx >= 0, "prevNode must be a child");
    nextNode.parentNode = this;
    nextNode.parentElement = this;
    prevNode.parentNode = null;
    prevNode.parentElement = null;
    this.#children[idx] = nextNode;
    return prevNode;
  }

  setAttribute(name, value) {
    this.#attrs.set(name, String(value));
  }

  getAttribute(name) {
    return this.#attrs.has(name) ? this.#attrs.get(name) : null;
  }

  hasAttribute(name) {
    return this.#attrs.has(name);
  }

  removeAttribute(name) {
    this.#attrs.delete(name);
  }

  contains(node) {
    if (node === this) return true;
    return this.#children.some((child) => (child.nodeType === 1 ? child.contains(node) : child === node));
  }

  matches(selector) {
    return selector
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .some((part) => {
        if (part === "*") return true;
        if (part.startsWith("#")) {
          return this.id === part.slice(1);
        }
        if (part.startsWith(".")) {
          return this.className.split(/\s+/).includes(part.slice(1));
        }
        const attrMatch = part.match(/^\[([^=\]]+)(?:=['"]([^'"]*)['"])?\]$/);
        if (attrMatch) {
          const [, attr, expected] = attrMatch;
          return expected === undefined ? this.hasAttribute(attr) : this.getAttribute(attr) === expected;
        }
        if (/^[a-zA-Z0-9-]+$/.test(part)) {
          return this.#tagName.toLowerCase() === part.toLowerCase();
        }
        return false;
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
      if (child.nodeType !== 1) continue;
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
        if (child.nodeType === 1) {
          if (child.matches(selector)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }
}

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ commentTimeJump, findCommentTimeMatches, parseCommentTimestampSeconds } = await runtime.load(
    "/src/main/video/player/DouYinVideoPlayerCommentTimeJump.ts"
  ));
  ({ hookCopyLinkButton } = await runtime.load("/src/main/video/player/DouYinVideoPlayerCopyLink.ts"));
  ({ DouYinLiveMessageFilter } = await runtime.load("/src/main/live/DouYinLiveMessageFilter.ts"));
  ({ DouYinHook } = await runtime.load("/src/hook/DouYinHook.ts"));
  ({ DouYinLive } = await runtime.load("/src/main/live/DouYinLive.ts"));
  ({ DouYin } = await runtime.load("/src/main/DouYin.ts"));
  ({ DouYinAccount } = await runtime.load("/src/account/DouYinAccount.ts"));
  ({ DouYinRecommend } = await runtime.load("/src/main/recommend/DouYinRecommend.ts"));
  ({ DouYinRouter } = await runtime.load("/src/router/DouYinRouter.ts"));
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ PatchScope } = await runtime.load("/src/utils/PatchScope.ts"));
  ({ douYinFeatureRuntime } = await runtime.load("/src/runtime/FeatureRuntime.ts"));
  ({ douYinPlayerRuntime } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts"));
  ({ DouYinVideoPlayer } = await runtime.load("/src/main/video/player/DouYinVideoPlayer.ts"));
  ({ DOMUtils, utils } = await runtime.load("/src/env.ts"));
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
  const qmsgModule = await import("qmsg");
  Qmsg = qmsgModule.default ?? qmsgModule;
});

after(async () => {
  douYinFeatureRuntime?.dispose();
  await runtime?.close();
});

describe("DouYinVideoPlayerCommentTimeJump XSS safety, colon-chain boundaries, Safari safety & seek scoping", () => {
  it("avoids regex lookbehind / innerHTML and parses valid timestamps while rejecting colon chains", () => {
    const source = fs.readFileSync(
      path.join(srcRootDir, "main/video/player/DouYinVideoPlayerCommentTimeJump.ts"),
      "utf8"
    );
    const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.equal(/\(\?<[=!]/.test(codeOnly), false, "must not use regex lookbehind (breaks Safari < 16.4)");
    assert.equal(codeOnly.includes("innerHTML"), false, "must not assign innerHTML from comment text");

    // Reject numeric colon chains and invalid timestamp shapes
    assert.deepEqual(findCommentTimeMatches("2024:01:02"), []);
    assert.deepEqual(findCommentTimeMatches("123:05:10"), []);
    assert.deepEqual(findCommentTimeMatches("12:34:56:78"), []);
    assert.deepEqual(findCommentTimeMatches("01:02:03:04:05"), []);
    assert.deepEqual(findCommentTimeMatches("12:34:60"), []);
    assert.deepEqual(findCommentTimeMatches("12:34:5"), []);
    assert.deepEqual(findCommentTimeMatches("123:45"), []);

    // Accept valid timestamps adjacent to CJK, labels with colon, and sentence punctuation
    assert.deepEqual(
      findCommentTimeMatches("高能:01:23 BGM:04:05 01:02:03:绝了 00:05").map((m) => [m.text, m.seconds]),
      [
        ["01:23", 83],
        ["04:05", 245],
        ["01:02:03", 3723],
        ["00:05", 5],
      ]
    );
    assert.equal(parseCommentTimestampSeconds("01:02:03"), 3723);
  });

  it("never creates injected HTML elements, avoids double-wrapping HH:MM:SS, unwraps cleanly, and scopes seek target", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const originalCollect = DouYinMutationScheduler.collectElements;
    const originalCreateElement = document.createElement;
    const originalCreateTextNode = document.createTextNode;
    const originalCreateTreeWalker = document.createTreeWalker;
    const originalQuerySelectorAll = document.querySelectorAll;
    const originalDOMOn = DOMUtils.on;
    const originalResolveCurrent = douYinPlayerRuntime.resolveCurrent;
    const originalNodeFilter = globalThis.NodeFilter;
    const originalQmsgError = Qmsg.error;
    const qmsgErrors = [];
    Qmsg.error = (msg) => {
      qmsgErrors.push(msg);
    };

    globalThis.NodeFilter = {
      SHOW_TEXT: 4,
      FILTER_ACCEPT: 1,
      FILTER_REJECT: 2,
    };

    // Image slide (#sliderVideo with NO <video>) containing a comment with XSS payload + timestamps
    const imageSlide = new MockMiniElement("div", { id: "sliderVideo" });
    const commentItem = new MockMiniElement("div", { "data-e2e": "comment-item" });
    const textHost = new MockMiniElement("span");
    const rawPayload = `<img src=x onerror=alert(1)> 看01:02:03这里和04:05，排除2024:01:02`;
    textHost.appendChild(new MockTextNode(rawPayload));
    commentItem.appendChild(textHost);
    imageSlide.appendChild(commentItem);

    // Separate background video that must NOT be seeked when clicking inside imageSlide
    const backgroundVideo = { currentTime: 0, duration: 500 };
    let resolveCurrentCalls = 0;
    douYinPlayerRuntime.resolveCurrent = () => {
      resolveCurrentCalls++;
      return { video: backgroundVideo };
    };

    let scheduledTask = null;
    let capturedClickHandler = null;
    DouYinMutationScheduler.register = (task) => {
      scheduledTask = task;
      return () => {};
    };
    DouYinMutationScheduler.collectElements = () => [commentItem];
    DOMUtils.on = (_target, eventName, selector, handler) => {
      if (eventName === "click" && selector === ".dy-comment-time") {
        capturedClickHandler = handler;
      }
      return { off() {} };
    };
    document.createElement = (tag) => new MockMiniElement(tag);
    document.createTextNode = (text) => new MockTextNode(text);
    document.createTreeWalker = (root, _whatToShow, filter) => {
      const queue = [];
      const walk = (node) => {
        for (const child of node.childNodes ?? []) {
          if (child.nodeType === 3) {
            if (filter.acceptNode(child) === globalThis.NodeFilter.FILTER_ACCEPT) {
              queue.push(child);
            }
          } else if (child.nodeType === 1) {
            walk(child);
          }
        }
      };
      walk(root);
      let cursor = 0;
      return {
        nextNode() {
          return cursor < queue.length ? queue[cursor++] : null;
        },
      };
    };
    document.querySelectorAll = (sel) => {
      if (sel.includes("data-dy-time-wrapper")) {
        return commentItem.querySelectorAll("[data-dy-time-wrapper]");
      }
      if (sel.includes("data-dy-time-processed")) {
        return commentItem.hasAttribute("data-dy-time-processed") ? [commentItem] : [];
      }
      return [];
    };

    let cleanups = [];
    try {
      cleanups = commentTimeJump();
      scheduledTask.run({ isFullScan: true, recordCount: 1, addedElements: [] });

      // Inspect ALL descendants via `*` selector (not filtered by tag) to prove zero <img> injection
      const allDescendants = commentItem.querySelectorAll("*");
      assert.ok(allDescendants.length >= 4);
      assert.equal(
        allDescendants.some((el) => el.tagName === "IMG"),
        false
      );

      const timeSpans = commentItem.querySelectorAll(".dy-comment-time");
      assert.equal(timeSpans.length, 2);
      assert.equal(timeSpans[0].textContent, "01:02:03");
      assert.equal(timeSpans[0].getAttribute("data-time"), "3723");
      assert.equal(timeSpans[0].children.length, 0);
      assert.equal(timeSpans[1].textContent, "04:05");
      assert.equal(timeSpans[1].getAttribute("data-time"), "245");
      assert.equal(textHost.textContent, rawPayload);

      // Clicking timestamp inside an image slide (#sliderVideo with no <video>) must NOT seek backgroundVideo
      assert.equal(typeof capturedClickHandler, "function");
      const slideClickEvent = new Event("click", { cancelable: true });
      capturedClickHandler(slideClickEvent, timeSpans[1]);
      assert.equal(slideClickEvent.defaultPrevented, true);
      assert.equal(resolveCurrentCalls, 0);
      assert.equal(backgroundVideo.currentTime, 0);
      assert.deepEqual(qmsgErrors, ["未找到视频元素"]);

      const live = imageSlide.appendChild(
        new MockMiniElement("div", { class: "isSmallWindow", "data-e2e": "feed-live" })
      );
      const preview = live.appendChild(new MockMiniElement("video"));
      const main = imageSlide.appendChild(new MockMiniElement("video"));
      main.currentTime = preview.currentTime = 0;
      main.duration = 500;
      capturedClickHandler(new Event("click", { cancelable: true }), timeSpans[1]);
      assert.equal(main.currentTime, 245);
      assert.equal(preview.currentTime, 0);

      // Clicking timestamp inside an external portal comment (no slide ancestor) DOES fall back to active player
      const portalTimeSpan = new MockMiniElement("span", { class: "dy-comment-time", "data-time": "245" });
      const portalClickEvent = new Event("click", { cancelable: true });
      capturedClickHandler(portalClickEvent, portalTimeSpan);
      assert.equal(portalClickEvent.defaultPrevented, true);
      assert.equal(resolveCurrentCalls, 1);
      assert.equal(backgroundVideo.currentTime, 245);

      // Cleanup unwraps back to plain Text node
      cleanups.forEach((item) => {
        if (typeof item === "function") item();
      });
      cleanups = [];
      assert.equal(commentItem.hasAttribute("data-dy-time-processed"), false);
      assert.equal(commentItem.querySelectorAll("[data-dy-time-wrapper]").length, 0);
      assert.equal(textHost.childNodes.length, 1);
      assert.equal(textHost.childNodes[0].nodeType, 3);
      assert.equal(textHost.textContent, rawPayload);
    } finally {
      cleanups.forEach((item) => {
        if (typeof item === "function") item();
      });
      DouYinMutationScheduler.register = originalRegister;
      DouYinMutationScheduler.collectElements = originalCollect;
      document.createElement = originalCreateElement;
      document.createTextNode = originalCreateTextNode;
      document.createTreeWalker = originalCreateTreeWalker;
      document.querySelectorAll = originalQuerySelectorAll;
      DOMUtils.on = originalDOMOn;
      douYinPlayerRuntime.resolveCurrent = originalResolveCurrent;
      globalThis.NodeFilter = originalNodeFilter;
      Qmsg.error = originalQmsgError;
    }
  });
});

describe("DouYinVideoPlayerCopyLink awemeInfo priority", () => {
  it("只有最后一次复制可提示结果，卸载和迟到的失败都不能干扰新请求", async (t) => {
    let click;
    const button = new MockMiniElement("div").appendChild(new MockMiniElement("button"));
    const url = { shareInfo: { shareUrl: "https://www.douyin.com/video/1?test" } };
    t.mock.method(DOMUtils, "on", (_, __, ___, callback) => {
      click = () => callback(new Event("click", { cancelable: true }), button);
      return { off() {} };
    });
    t.mock.method(utils, "getReactInstance", () => ({
      reactFiber: { return: { return: { memoizedProps: { awemeInfo: url } } } },
    }));
    const copies = [];
    t.mock.method(utils, "copy", () => {
      const task = Promise.withResolvers();
      copies.push(task);
      return task.promise;
    });
    const messages = [];
    t.mock.method(Qmsg, "success", (text) => messages.push(text));
    t.mock.method(Qmsg, "error", (text) => messages.push(text));
    const [stop] = hookCopyLinkButton();
    const old = click();
    const latest = click();
    copies[1].resolve(true);
    await latest;
    copies[0].reject(new Error("old"));
    await old;
    assert.deepEqual(messages, ["已复制链接"]);
    const failed = click();
    copies[2].reject(new Error("copy"));
    await failed;
    const disposed = click();
    stop();
    copies[3].resolve(true);
    await disposed;
    assert.deepEqual(messages, ["已复制链接", "复制链接失败"]);
  });
  it("prefers button-owned awemeInfo with shareUrl over root originData fallback", async () => {
    const originalDOMOn = DOMUtils.on;
    const originalGetReact = utils.getReactInstance;
    const originalCopy = utils.copy;
    const originalResolve = douYinPlayerRuntime.resolveAwemeIdentity;
    const originalQmsgSuccess = Qmsg.success;

    let clickHandler = null;
    const copiedValues = [];
    const toastMessages = [];
    Qmsg.success = (msg) => {
      toastMessages.push(msg);
    };
    const buttonParent = new MockMiniElement("div");
    const button = new MockMiniElement("button");
    buttonParent.appendChild(button);

    DOMUtils.on = (_target, _event, _selector, cb) => {
      clickHandler = cb;
      return { off() {} };
    };
    utils.getReactInstance = (el) => {
      if (el === buttonParent) {
        return {
          reactFiber: {
            return: {
              return: {
                memoizedProps: {
                  awemeInfo: {
                    shareInfo: { shareUrl: "https://www.douyin.com/video/999888?utm=123" },
                  },
                },
              },
            },
          },
        };
      }
      return {};
    };
    douYinPlayerRuntime.resolveAwemeIdentity = () => ({
      context: null,
      // Simulate root fallback originData lacking shareUrl
      awemeInfo: { awemeId: "wrong-origin-data" },
      awemeId: "wrong-origin-data",
    });
    utils.copy = async (text) => {
      copiedValues.push(text);
      return true;
    };

    let cleanups = [];
    try {
      cleanups = hookCopyLinkButton();
      assert.equal(typeof clickHandler, "function");
      const copyClickEvent = new Event("click", { cancelable: true });
      clickHandler(copyClickEvent, button);
      assert.equal(copyClickEvent.defaultPrevented, true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(copiedValues, ["https://www.douyin.com/video/999888"]);
      assert.deepEqual(toastMessages, ["已复制链接"]);
    } finally {
      cleanups.forEach((fn) => fn());
      DOMUtils.on = originalDOMOn;
      utils.getReactInstance = originalGetReact;
      utils.copy = originalCopy;
      douYinPlayerRuntime.resolveAwemeIdentity = originalResolve;
      Qmsg.success = originalQmsgSuccess;
    }
  });
});

describe("DouYinLiveMessageFilter invalid regex isolation & PatchScope decoder hook", () => {
  it("isolates malformed regex lines in initRule() while keeping valid filter rules active", () => {
    const originalGet = DouYinLiveMessageFilter.get;
    try {
      DouYinLiveMessageFilter.get = () => "[unclosed\n违规广告\n(unterminated\n^测试消息$";
      assert.doesNotThrow(() => {
        DouYinLiveMessageFilter.initRule();
      });

      assert.equal(DouYinLiveMessageFilter.$data.rule.length, 2);
      assert.equal(DouYinLiveMessageFilter.$data.invalidRules.length, 2);
      assert.equal(DouYinLiveMessageFilter.$data.invalidRules[0].pattern, "[unclosed");
      assert.equal(DouYinLiveMessageFilter.$data.invalidRules[1].pattern, "(unterminated");

      assert.equal(DouYinLiveMessageFilter.checkMessageFilter({ payload: { content: "这是一条违规广告弹幕" } }), true);
      assert.equal(DouYinLiveMessageFilter.checkMessageFilter({ payload: { content: "正常弹幕" } }), false);
      assert.equal(DouYinLiveMessageFilter.checkMessageFilter({ payload: { content: "测试消息" } }), true);
    } finally {
      DouYinLiveMessageFilter.get = originalGet;
      DouYinLiveMessageFilter.$data.rule.length = 0;
      DouYinLiveMessageFilter.$data.invalidRules.length = 0;
    }
  });

  it("composes hookLiveMessageDecoder via PatchScope synchronously, is cleanup-idempotent, and falls back on non-patchable decoder", async (t) => {
    const originalHref = globalThis.location.href;
    const originalGet = DouYinLiveMessageFilter.get;
    const prevMsgInstance = Reflect.get(globalThis.window, "__MESSAGE_INSTANCE__");

    globalThis.location.href = "https://live.douyin.com/123456";
    DouYinRouter.refreshSnapshot("https://live.douyin.com/123456");

    const baseDecoder = {
      async decode(_data, method) {
        return { content: method === "blocked" ? "屏蔽词" : "正常内容" };
      },
      encode() {},
      loadSchema() {},
    };
    const originalDecodeRef = baseDecoder.decode;

    Reflect.set(globalThis.window, "__MESSAGE_INSTANCE__", { decoder: baseDecoder });
    DouYinLiveMessageFilter.get = () => "屏蔽词";

    const siblingScope = new PatchScope({ owner: "sibling-decoder-observer" });
    let siblingCalls = 0;
    let fallbackMountCount = 0;
    let fallbackCleanupCount = 0;

    t.mock.method(DouYinMutationScheduler, "register", (task) => {
      assert.equal(task.id, "live.messageFilter");
      fallbackMountCount++;
      return () => {
        fallbackCleanupCount++;
      };
    });

    const runCleanups = (list) => {
      if (typeof list === "function") list();
      else if (Array.isArray(list)) list.forEach((fn) => typeof fn === "function" && fn());
    };

    let stopDecoderHook;
    let stopFrozenHook;
    try {
      stopDecoderHook = DouYinHook.hookLiveMessageDecoder();
      // Immediate attach requires no 5000ms wait when decoder already exists
      siblingScope.patchMethod(baseDecoder, "decode", (next) => {
        return async function (...args) {
          siblingCalls++;
          return Reflect.apply(next, this, args);
        };
      });

      const filteredResult = await baseDecoder.decode(new Uint8Array(), "blocked");
      assert.deepEqual(filteredResult, {}, "matched message must be dropped");

      const allowedResult = await baseDecoder.decode(new Uint8Array(), "allowed");
      assert.equal(allowedResult.content, "正常内容");
      assert.equal(siblingCalls, 2);

      // Restoring live decoder hook keeps sibling wrapper intact; second cleanup call is idempotent
      const pending = baseDecoder.decode(new Uint8Array(), "blocked");
      runCleanups(stopDecoderHook);
      runCleanups(stopDecoderHook);
      stopDecoderHook = undefined;
      assert.deepEqual(await pending, { content: "屏蔽词" }, "停用之前开始解码的消息不能继续套用已卸载的过滤器");

      const afterRestore = await baseDecoder.decode(new Uint8Array(), "blocked");
      assert.equal(afterRestore.content, "屏蔽词", "filter hook must be removed");
      assert.equal(siblingCalls, 4, "sibling PatchScope wrapper must still execute after live hook restores");

      siblingScope.restore();
      assert.equal(baseDecoder.decode, originalDecodeRef);

      // Frozen / non-patchable decoder must fall back to DouYinLiveMessage.filterMessage()
      const frozenDecoder = Object.freeze({
        async decode() {
          return { content: "屏蔽词" };
        },
        encode() {},
        loadSchema() {},
      });
      Reflect.set(globalThis.window, "__MESSAGE_INSTANCE__", { decoder: frozenDecoder });
      const init = t.mock.method(DouYinLiveMessageFilter, "init");
      stopFrozenHook = DouYinHook.hookLiveMessageDecoder();
      assert.equal(fallbackMountCount, 1, "non-patchable decoder must fall back to DOM filterMessage");
      assert.equal(init.mock.callCount(), 1, "DOM 回退沿用同一组规则监听");
      assert.notEqual(DouYinLiveMessageFilter.$data.ruleListener, undefined);
      runCleanups(stopFrozenHook);
      stopFrozenHook = undefined;
      assert.equal(fallbackCleanupCount, 1);
      assert.equal(DouYinLiveMessageFilter.$data.ruleListener, undefined);
    } finally {
      runCleanups(stopDecoderHook);
      runCleanups(stopFrozenHook);
      siblingScope.restore();
      DouYinLiveMessageFilter.get = originalGet;
      DouYinLiveMessageFilter.cleanup();
      Reflect.set(globalThis.window, "__MESSAGE_INSTANCE__", prevMsgInstance);
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });
});

describe("Live click mode='or', real Account login-dialog ownership & Recommend ended-listener cleanup", () => {
  it("直播节点等待在三轮停用、命中和回调前换代时立即释放", async (t) => {
    const originalHref = location.href;
    const originalObserver = globalThis.MutationObserver;
    location.href = "https://www.douyin.com/user/self?live_web_rid=1";
    DouYinRouter.refreshSnapshot(location.href);
    t.after(() => {
      globalThis.MutationObserver = originalObserver;
      location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    });
    const observers = new Map();
    const timers = new Set();
    globalThis.MutationObserver = class {
      constructor(cb) {
        this.notify = () => cb([], this);
      }
      observe(_, config) {
        observers.set(this, config);
      }
      disconnect() {
        observers.delete(this);
      }
    };
    t.mock.method(globalThis, "setTimeout", (fn, ms) => {
      const timer = { fn, ms };
      timers.add(timer);
      return timer;
    });
    t.mock.method(globalThis, "clearTimeout", (timer) => timers.delete(timer));
    const video = new MockMiniElement("div").appendChild(new MockMiniElement("video"));
    let pauses = 0,
      tasks = 0,
      listeners = 0;
    video.pause = () => pauses++;
    const audience = new MockMiniElement("div", { "data-e2e": "living-container" }).appendChild(
      new MockMiniElement("span")
    );
    let present = false;
    t.mock.method(document, "querySelector", (selector) => {
      if (!present) return null;
      if (selector.includes("live-room-audience")) return audience;
      return selector.includes("#PlayerLayout") ? video : null;
    });
    t.mock.method(utils, "getReactInstance", () => ({ reactFiber: {} }));
    t.mock.method(DOMUtils, "off", () => {});
    t.mock.method(DOMUtils, "on", () => {
      listeners++;
      return { off: () => listeners-- };
    });
    t.mock.method(DouYinMutationScheduler, "register", () => {
      tasks++;
      return () => tasks--;
    });
    const start = () => {
      const ctrl = new AbortController();
      const stopVideo = DouYinLive.disableVideoAutoPlay(ctrl.signal);
      const [stopCount] = DouYinLive.showRoomUserCount(ctrl.signal);
      return () => {
        ctrl.abort();
        stopVideo();
        stopCount();
      };
    };
    const empty = () => assert.deepEqual([observers.size, timers.size, listeners, tasks], [0, 0, 0, 0]);
    for (let n = 0; n < 3; n++) {
      const stop = start();
      const stale = [...observers.keys()];
      assert.ok(stale.length);
      stop();
      empty();
      present = true;
      stale.forEach((x) => x.notify());
      await Promise.resolve();
      assert.equal(pauses, 0);
      empty();
      present = false;
    }
    const stop = start();
    assert.equal(observers.size, 2);
    assert.ok([...observers.values()].every((x) => x.attributeFilter.includes("data-e2e")));
    const pending = [...observers.keys()];
    present = true;
    pending.forEach((x) => x.notify());
    pending.forEach((x) => x.notify());
    empty();
    await Promise.resolve();
    assert.deepEqual([pauses, tasks, listeners], [1, 1, 3]);
    assert.deepEqual(
      [...timers].map((x) => x.ms),
      [3000]
    );
    stop();
    empty();
    const cancelBeforeCallback = start();
    cancelBeforeCallback();
    await Promise.resolve();
    assert.equal(pauses, 1);
    empty();
  });

  it("mounts dy-live-click-actions with single-click only and cancels pending work across rooms", async (t) => {
    const { DouYinLivePlayer } = await runtime.load("/src/main/live/player/DouYinLivePlayer.ts");
    const originalHref = location.href;
    const prevDouble = Panel.getValue("dy-live-doubleClickAction");
    const prevOne = Panel.getValue("dy-live-oneClickAction");
    const room = "https://www.douyin.com/user/self?live_web_rid=";
    const visit = (href) => {
      const before = location.href;
      location.href = href;
      douYinFeatureRuntime.reconcileRoute(DouYinRouter.refreshSnapshot(href), before);
    };
    location.href = room + "1";
    DouYinRouter.refreshSnapshot(location.href);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let fullscreen = 0,
      reloads = 0,
      pauses = 0,
      offCalls = 0,
      click;
    t.mock.method(DouYinVideoPlayer, "autoEnterElementFullScreen", () => {
      fullscreen++;
      return () => {};
    });
    t.mock.method(DouYinLivePlayer, "reloadVideo", () => reloads++);
    const on = DOMUtils.on.bind(DOMUtils);
    t.mock.method(DOMUtils, "on", (...args) => {
      if (args[1] !== "click" || !String(args[2]).includes("living_player_container")) return on(...args);
      click = args[3];
      return {
        off: () => {
          offCalls++;
          click = undefined;
        },
      };
    });
    const player = new MockMiniElement("div", { class: "douyin-player" });
    const video = player.appendChild(new MockMiniElement("video"));
    video.paused = false;
    video.pause = () => {
      pauses++;
      video.paused = true;
    };
    const hit = (target = video) => {
      const event = new Event("click", { cancelable: true });
      Object.defineProperty(event, "target", { value: target });
      click(event, player);
      return event;
    };
    const tick = (ms) => t.mock.timers.tick(ms);
    try {
      Panel.setValue("dy-live-doubleClickAction", "");
      Panel.setValue("dy-live-oneClickAction", "switch-video-play-state");
      douYinFeatureRuntime.dispose();
      DouYinLive.init();
      assert.ok(douYinFeatureRuntime.getActiveIds().includes("dy-live-click-actions"));
      assert.equal(typeof click, "function");
      hit();
      hit();
      tick(300);
      assert.deepEqual([fullscreen, pauses], [0, 0]);
      hit();
      tick(299);
      assert.equal(pauses, 0);
      tick(1);
      assert.equal(pauses, 1);
      hit();
      tick(300);
      assert.equal(reloads, 1);
      hit();
      visit(room + "2");
      tick(300);
      assert.equal(reloads, 1, "换房不得重载新视频");
      assert.equal(offCalls, 1);
      video.paused = false;
      hit();
      visit("https://www.douyin.com/user/self");
      visit(room + "2");
      tick(300);
      assert.equal(pauses, 1, "关闭后重开同房也应取消旧单击");
      hit();
      location.href = room + "3";
      tick(300);
      assert.equal(pauses, 1, "地址已变而路由通知尚未到达时也不得执行");
      visit(room + "4");
      hit();
      Panel.setValue("dy-live-doubleClickAction", "website-fullscreen");
      tick(300);
      assert.equal(pauses, 1);
      hit();
      assert.equal(hit().defaultPrevented, true);
      tick(300);
      assert.deepEqual([fullscreen, pauses], [1, 1]);
      hit(player);
      const nextVideo = new MockMiniElement("video");
      nextVideo.paused = true;
      player.replaceChild(nextVideo, video);
      tick(300);
      assert.equal(reloads, 1, "旧单击不能重载原容器内的新视频");
      player.replaceChild(video, nextVideo);
      const controls = player.appendChild(new MockMiniElement("div", { class: "douyin-player-controls" }));
      hit(controls);
      tick(300);
      assert.equal(pauses, 1);
      hit(controls);
      hit();
      tick(300);
      assert.deepEqual([fullscreen, pauses], [2, 1], "先判定同一播放器内的双击，再按最后一次点击目标过滤");
      hit();
      hit(controls);
      tick(300);
      assert.deepEqual([fullscreen, pauses], [2, 1]);
      hit();
      const previousOff = offCalls;
      douYinFeatureRuntime.unregister("dy-live-click-actions");
      assert.equal(offCalls, previousOff + 1);
      tick(300);
      assert.deepEqual([pauses, reloads], [1, 1]);
    } finally {
      douYinFeatureRuntime.dispose();
      Panel.setValue("dy-live-doubleClickAction", prevDouble);
      Panel.setValue("dy-live-oneClickAction", prevOne);
      location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });

  it("wires real DouYin.initGlobalScope() login-dialog single ownership, mode='or', and /ucenter/ unmount", () => {
    const originalHref = globalThis.location.href;
    const originalWatch = DouYinAccount.watchLoginDialogToClose;
    const originalDisguise = DouYinAccount.disguiseLogin;
    const prevWatchVal = Panel.getValue("watchLoginDialogToClose");
    const prevDisguiseVal = Panel.getValue("disguiseLogin");

    let watchMounts = 0;
    let watchUnmounts = 0;
    let disguiseMounts = 0;
    let disguiseUnmounts = 0;

    globalThis.location.href = "https://live.douyin.com/556677";
    DouYinRouter.refreshSnapshot("https://live.douyin.com/556677");

    DouYinAccount.watchLoginDialogToClose = () => {
      watchMounts++;
      return () => {
        watchUnmounts++;
      };
    };

    try {
      // Verify real disguiseLogin() implementation does NOT directly call watchLoginDialogToClose()
      const disguiseSource = fs.readFileSync(path.join(srcRootDir, "account/DouYinAccount.ts"), "utf8");
      const disguiseFnBody = disguiseSource.slice(
        disguiseSource.indexOf("disguiseLogin()"),
        disguiseSource.indexOf("watchLoginDialogToClose()")
      );
      assert.equal(disguiseFnBody.includes("watchLoginDialogToClose"), false);

      DouYinAccount.disguiseLogin = () => {
        disguiseMounts++;
        return () => {
          disguiseUnmounts++;
        };
      };

      Panel.setValue("watchLoginDialogToClose", false);
      Panel.setValue("disguiseLogin", true);
      douYinFeatureRuntime.dispose();
      DouYin.initGlobalScope();

      assert.equal(watchMounts, 1, "disguiseLogin=true must activate dy-global-watch-login-dialog once");
      assert.equal(disguiseMounts, 1);

      // Toggling watchLoginDialogToClose ON then OFF while disguiseLogin stays ON keeps it alive with zero churn
      Panel.setValue("watchLoginDialogToClose", true);
      Panel.setValue("watchLoginDialogToClose", false);
      assert.equal(watchMounts, 1);
      assert.equal(watchUnmounts, 0);

      // Navigating SPA to live /ucenter/ must unmount BOTH watch-login-dialog and disguise-login
      const ucenterUrl = "https://live.douyin.com/ucenter/profile";
      globalThis.location.href = ucenterUrl;
      const ucenterRoute = DouYinRouter.refreshSnapshot(ucenterUrl);
      douYinFeatureRuntime.reconcileRoute(ucenterRoute, "https://live.douyin.com/556677");
      assert.equal(watchUnmounts, 1, "dy-global-watch-login-dialog must unmount on /ucenter/");
      assert.equal(disguiseUnmounts, 1, "dy-global-disguise-login must unmount on /ucenter/");
    } finally {
      douYinFeatureRuntime.dispose();
      DouYinAccount.watchLoginDialogToClose = originalWatch;
      DouYinAccount.disguiseLogin = originalDisguise;
      Panel.setValue("watchLoginDialogToClose", prevWatchVal);
      Panel.setValue("disguiseLogin", prevDisguiseVal);
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });

  it("delegates capture ended listener on document and removes it on automaticContinuousPlayback cleanup", () => {
    const originalHref = globalThis.location.href;
    const originalRegister = DouYinMutationScheduler.register;
    const originalDOMOn = DOMUtils.on;

    globalThis.location.href = "https://www.douyin.com/?recommend=1";
    DouYinRouter.refreshSnapshot("https://www.douyin.com/?recommend=1");

    let schedulerRegisterCalls = 0;
    let onCalls = 0;
    let offHandleCalls = 0;

    DouYinMutationScheduler.register = () => {
      schedulerRegisterCalls++;
      return () => {};
    };
    DOMUtils.on = (target, eventName, _cb, option) => {
      if (eventName === "ended") {
        onCalls++;
        assert.equal(target, document, "should delegate ended listener on document");
        assert.equal(option?.capture, true);
      }
      return {
        off() {
          offHandleCalls++;
        },
      };
    };

    let cleanups = [];
    try {
      cleanups = DouYinRecommend.automaticContinuousPlayback(false);
      assert.equal(schedulerRegisterCalls, 0, "should not register a frame MutationScheduler task");
      assert.equal(onCalls, 1);

      cleanups.forEach((fn) => fn());
      cleanups = [];
      assert.equal(offHandleCalls, 1, "cleanup must invoke stored DOMUtils.on capture off() handle");
    } finally {
      cleanups.forEach((fn) => fn());
      DouYinMutationScheduler.register = originalRegister;
      DOMUtils.on = originalDOMOn;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });
});
