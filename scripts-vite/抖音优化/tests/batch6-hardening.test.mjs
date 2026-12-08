import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals, setTestLocation } from "./helpers/testRuntime.mjs";

ensureBrowserGlobals("https://www.douyin.com/?recommend=1");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRootDir = path.resolve(__dirname, "../src");

function splitSelectors(selector) {
  const result = [];
  let current = "";
  let quote = null;
  let bracketDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "[") {
      bracketDepth++;
      current += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (ch === "(") {
      parenDepth++;
      current += ch;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (ch === "," && bracketDepth === 0 && parenDepth === 0) {
      if (current.trim()) result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function tokenizeComplexSelector(selector) {
  const tokens = [];
  let current = "";
  let quote = null;
  let bracketDepth = 0;
  let parenDepth = 0;
  const flushCompound = () => {
    const trimmed = current.trim();
    if (trimmed) tokens.push({ type: "compound", value: trimmed });
    current = "";
  };
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "[") {
      bracketDepth++;
      current += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (ch === "(") {
      parenDepth++;
      current += ch;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (bracketDepth === 0 && parenDepth === 0 && (ch === ">" || ch === "+")) {
      flushCompound();
      if (tokens.length > 0 && tokens[tokens.length - 1].type === "combinator") {
        tokens[tokens.length - 1].value = ch;
      } else {
        tokens.push({ type: "combinator", value: ch });
      }
    } else if (bracketDepth === 0 && parenDepth === 0 && /\s/.test(ch)) {
      flushCompound();
      if (tokens.length > 0 && tokens[tokens.length - 1].type === "compound") {
        tokens.push({ type: "combinator", value: " " });
      }
    } else {
      current += ch;
    }
  }
  flushCompound();
  while (tokens.length > 0 && tokens[tokens.length - 1].type === "combinator") {
    tokens.pop();
  }
  return tokens;
}

function matchCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  let rest = compound;
  let pseudoFirstChild = false;
  if (rest.includes(":first-child")) {
    pseudoFirstChild = true;
    rest = rest.replaceAll(":first-child", "");
  }
  const attrChecks = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner) => {
    const m = inner.match(/^([^\s=*^$~|]+)(?:\s*([*^$~|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?$/);
    if (m) {
      attrChecks.push({
        name: m[1],
        op: m[2] ?? null,
        val: m[3] ?? m[4] ?? m[5] ?? null,
      });
    }
    return "";
  });
  let tag = null;
  let id = null;
  const classes = [];
  const tagMatch = rest.match(/^([a-zA-Z0-9_-]+|\*)/);
  if (tagMatch) {
    tag = tagMatch[1];
    rest = rest.slice(tagMatch[0].length);
  }
  for (const m of rest.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    id = m[1];
  }
  for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    classes.push(m[1]);
  }
  if (tag && tag !== "*" && el.tagName.toLowerCase() !== tag.toLowerCase()) {
    return false;
  }
  if (id !== null && el.getAttribute("id") !== id) {
    return false;
  }
  if (classes.length > 0) {
    const classSet = new Set((el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));
    for (const cls of classes) {
      if (!classSet.has(cls)) return false;
    }
  }
  for (const check of attrChecks) {
    if (!el.hasAttribute(check.name)) return false;
    const actual = el.getAttribute(check.name) ?? "";
    if (check.op === "=" && actual !== check.val) return false;
    if (check.op === "*=" && !actual.includes(check.val)) return false;
    if (check.op === "^=" && !actual.startsWith(check.val)) return false;
    if (check.op === "$=" && !actual.endsWith(check.val)) return false;
  }
  if (pseudoFirstChild) {
    const parent = el.parentElement;
    if (!parent || parent.children[0] !== el) return false;
  }
  return true;
}

function matchSingleSelector(el, selector) {
  const tokens = tokenizeComplexSelector(selector);
  if (tokens.length === 0) return false;
  const matchFrom = (node, idx) => {
    if (!node || !matchCompound(node, tokens[idx].value)) return false;
    if (idx === 0) return true;
    const comb = tokens[idx - 1].value;
    const prevIdx = idx - 2;
    if (comb === ">") {
      return matchFrom(node.parentElement, prevIdx);
    }
    if (comb === "+") {
      return matchFrom(node.previousElementSibling, prevIdx);
    }
    let ancestor = node.parentElement;
    while (ancestor) {
      if (matchFrom(ancestor, prevIdx)) return true;
      ancestor = ancestor.parentElement;
    }
    return false;
  };
  return matchFrom(el, tokens.length - 1);
}

class MiniDomElement extends globalThis.HTMLElement {
  #tagName;
  #attrs = new Map();
  #children = [];
  #parent = null;
  #listeners = new Map();
  style = {};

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
  set id(v) {
    this.#attrs.set("id", String(v));
  }
  get className() {
    return this.#attrs.get("class") ?? "";
  }
  set className(v) {
    this.#attrs.set("class", String(v));
  }
  get classList() {
    const getList = () => (this.className ? this.className.split(/\s+/).filter(Boolean) : []);
    return {
      contains: (c) => getList().includes(c),
      add: (...cs) => {
        const s = new Set(getList());
        cs.forEach((c) => s.add(c));
        this.className = Array.from(s).join(" ");
      },
      remove: (...cs) => {
        const s = new Set(getList());
        cs.forEach((c) => s.delete(c));
        this.className = Array.from(s).join(" ");
      },
    };
  }
  get parentNode() {
    return this.#parent;
  }
  set parentNode(v) {
    this.#parent = v;
  }
  get parentElement() {
    return this.#parent;
  }
  set parentElement(v) {
    this.#parent = v;
  }
  get childNodes() {
    return this.#children;
  }
  get children() {
    return this.#children.filter((c) => c && c.nodeType === 1);
  }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (
        cur === globalThis.document?.documentElement ||
        cur === globalThis.document?.body ||
        cur === globalThis.document?.head
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }
  get previousElementSibling() {
    if (!this.#parent) return null;
    const siblings = this.#parent.children;
    const idx = siblings.indexOf(this);
    return idx > 0 ? siblings[idx - 1] : null;
  }
  get nextElementSibling() {
    if (!this.#parent) return null;
    const siblings = this.#parent.children;
    const idx = siblings.indexOf(this);
    return idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;
  }
  get textContent() {
    if (this._text !== undefined) return this._text;
    return this.#children.map((c) => c.textContent ?? "").join("");
  }
  set textContent(v) {
    this.#children = [];
    this._text = String(v);
  }
  get innerHTML() {
    return this._innerHTML ?? "";
  }
  set innerHTML(v) {
    this._innerHTML = String(v);
  }
  appendChild(child) {
    this._text = undefined;
    if (child.parentElement) {
      child.remove();
    }
    child.parentNode = this;
    child.parentElement = this;
    this.#children.push(child);
    return child;
  }
  append(...children) {
    children.forEach((c) => this.appendChild(c));
  }
  remove() {
    if (this.#parent) {
      const idx = this.#parent.#children.indexOf(this);
      if (idx >= 0) this.#parent.#children.splice(idx, 1);
      this.#parent = null;
    }
  }
  clearChildren() {
    for (const child of Array.from(this.#children)) {
      child.parentNode = null;
      child.parentElement = null;
    }
    this.#children.length = 0;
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
  matches(selector) {
    return splitSelectors(selector).some((part) => matchSingleSelector(this, part));
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  contains(node) {
    if (node === this) return true;
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  addEventListener(type, fn) {
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
    this.#listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this.#listeners.get(type)?.delete(fn);
  }
  dispatchEvent(evt) {
    const set = this.#listeners.get(evt.type);
    if (set) {
      for (const fn of Array.from(set)) fn(evt);
    }
    return true;
  }
}

function createMiniDocument() {
  const html = new MiniDomElement("html");
  const head = new MiniDomElement("head");
  const body = new MiniDomElement("body");
  html.appendChild(head);
  html.appendChild(body);
  const docListeners = new Map();
  return {
    nodeName: "#document",
    readyState: "complete",
    isConnected: true,
    documentElement: html,
    head,
    body,
    createElement(tag) {
      return new MiniDomElement(tag);
    },
    createDocumentFragment() {
      return new MiniDomElement("fragment");
    },
    querySelector(sel) {
      return html.querySelector(sel);
    },
    querySelectorAll(sel) {
      return html.querySelectorAll(sel);
    },
    elementFromPoint() {
      return null;
    },
    contains(node) {
      return node === html || html.contains(node);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const set = docListeners.get(evt.type);
      if (set) {
        for (const fn of Array.from(set)) fn(evt);
      }
      return true;
    },
    reset() {
      head.clearChildren();
      body.clearChildren();
      docListeners.clear();
      this.readyState = "complete";
    },
  };
}

// Install MiniDocument and window event listener support BEFORE Vite loads DOMUtils.
const sharedMiniDoc = createMiniDocument();
globalThis.document = sharedMiniDoc;
const windowListeners = new Map();
if (typeof globalThis.window.addEventListener !== "function") {
  globalThis.window.addEventListener = (type, fn) => {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type).add(fn);
  };
}
if (typeof globalThis.window.removeEventListener !== "function") {
  globalThis.window.removeEventListener = (type, fn) => {
    windowListeners.get(type)?.delete(fn);
  };
}

const activeTestObservers = new Set();
globalThis.MutationObserver = class ControllableMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.connected = false;
  }
  observe() {
    this.connected = true;
    activeTestObservers.add(this);
  }
  disconnect() {
    this.connected = false;
    activeTestObservers.delete(this);
  }
  takeRecords() {
    return [];
  }
};

function emitMutationRecords(records) {
  for (const obs of Array.from(activeTestObservers)) {
    if (obs.connected) {
      obs.callback(records, obs);
    }
  }
}

let runtime;
let DouYin;
let DouYinAccount;
let DouYinHook;
let DouYinNetWorkHook;
let DouYinLive;
let DouYinLiveBlock;
let DouYinLiveBlock_ChatRoom;
let DouYinRecommend;
let DouYinSearch;
let DouYinSearchBlock;
let DouYinUserBlockInfo;
let DouYinVideoFilter;
let DouYinVideoBlock_Comment;
let DouYinVideoBlock_RightToolbar;
let DouYinVideoBlock_BottomToolbar_videoInfo;
let DouYinVideoBlock_BottomToolbar_PlayerComponents;
let removeStyleBottom;
let chooseQuality;
let acquirePlayerBlockRole;
let PLAYER_BLOCK_ATTR;
let PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR;
let PatchScope;
let ViewportMetaManager;
let MANAGED_VIEWPORT_META_ATTR;
let MANAGED_VIEWPORT_CONTENT;
let MDouYinShareChallenge;
let MDouYinShareMusic;
let MDouYinShareNote;
let MDouYinShareUser;
let MDouYinShareVideo;
let mDouYinFeatureRuntime;
let ReactUtils;
let DOMUtils;
let utils;
let Qmsg;
let Panel;

function withMiniDocument(fn) {
  sharedMiniDoc.reset();
  const restore = () => {
    sharedMiniDoc.reset();
  };
  try {
    const res = fn(sharedMiniDoc);
    if (res && typeof res.then === "function") {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

function runCleanupList(cleanups) {
  if (!cleanups) return;
  const list = Array.isArray(cleanups) ? cleanups : [cleanups];
  for (const item of list) {
    if (typeof item === "function") {
      item();
    } else if (item && typeof item.remove === "function") {
      item.remove();
    }
  }
}

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ DouYin } = await runtime.load("/src/main/DouYin.ts"));
  ({ DouYinAccount } = await runtime.load("/src/account/DouYinAccount.ts"));
  ({ DouYinHook } = await runtime.load("/src/hook/DouYinHook.ts"));
  ({ DouYinNetWorkHook } = await runtime.load("/src/hook/DouYinNetWorkHook.ts"));
  ({ DouYinLive } = await runtime.load("/src/main/live/DouYinLive.ts"));
  ({ DouYinLiveBlock, DouYinLiveBlock_ChatRoom } = await runtime.load("/src/main/live/DouYinLiveBlock.ts"));
  ({ DouYinRecommend } = await runtime.load("/src/main/recommend/DouYinRecommend.ts"));
  ({ DouYinSearch } = await runtime.load("/src/main/search/DouYinSearch.ts"));
  ({ DouYinSearchBlock } = await runtime.load("/src/main/search/DouYinSearchBlock.ts"));
  ({ DouYinUserBlockInfo } = await runtime.load("/src/main/user/block/DouYinUserBlockInfo.ts"));
  ({ DouYinVideoFilter } = await runtime.load("/src/main/video/filter/DouYinVideoFilter.ts"));
  ({ DouYinVideoBlock_Comment } = await runtime.load("/src/main/video/block/DouYinVideoBlock_Comment.ts"));
  ({ DouYinVideoBlock_RightToolbar } = await runtime.load("/src/main/video/block/DouYinVideoBlock_RightToolbar.ts"));
  ({ DouYinVideoBlock_BottomToolbar_videoInfo } = await runtime.load(
    "/src/main/video/block/DouYinVideoBlock_BottomToolbar_videoInfo.ts"
  ));
  ({ DouYinVideoBlock_BottomToolbar_PlayerComponents } = await runtime.load(
    "/src/main/video/block/DouYinVideoBlock_BottomToolbar_PlayerComponents.ts"
  ));
  ({ removeStyleBottom } = await runtime.load("/src/main/video/player/DouYinVideoPlayerStyles.ts"));
  ({ chooseQuality } = await runtime.load("/src/main/video/player/DouYinVideoPlayerPlayback.ts"));
  ({ acquirePlayerBlockRole, PLAYER_BLOCK_ATTR, PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR } = await runtime.load(
    "/src/main/video/block/PlayerBlockAttributeSync.ts"
  ));
  ({ PatchScope } = await runtime.load("/src/utils/PatchScope.ts"));
  ({ ViewportMetaManager, MANAGED_VIEWPORT_META_ATTR, MANAGED_VIEWPORT_CONTENT } = await runtime.load(
    "/src/utils/ViewportMetaManager.ts"
  ));
  ({ MDouYinShareChallenge } = await runtime.load("/src/m-main/share/challenge/MDouYinShareChallenge.ts"));
  ({ MDouYinShareMusic } = await runtime.load("/src/m-main/share/music/MDouYinShareMusic.ts"));
  ({ MDouYinShareNote } = await runtime.load("/src/m-main/share/note/MDouYinShareNote.ts"));
  ({ MDouYinShareUser } = await runtime.load("/src/m-main/share/user/MDouYinShareUser.ts"));
  ({ MDouYinShareVideo } = await runtime.load("/src/m-main/share/video/MDouYinShareVideo.ts"));
  ({ mDouYinFeatureRuntime } = await runtime.load("/src/runtime/FeatureRuntime.ts"));
  ({ ReactUtils } = await runtime.load("/../../script-components/components/src/utils/ReactUtils.ts"));
  ({ DOMUtils, utils } = await runtime.load("/src/env.ts"));
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
  const qmsgModule = await import("qmsg");
  Qmsg = qmsgModule.default ?? qmsgModule;
});

after(async () => {
  mDouYinFeatureRuntime?.dispose();
  await runtime?.close();
});

describe("Batch 6: Live chatroom & global banner attribute sync", () => {
  it("replaces live chatroom *:has() with ref-counted badge attributes and cleans up cleanly", () => {
    const liveBlockSrc = fs.readFileSync(path.join(srcRootDir, "main/live/DouYinLiveBlock.ts"), "utf8");
    assert.equal(liveBlockSrc.includes(".webcast-chatroom___item *:has("), false);

    setTestLocation("https://live.douyin.com/123456");
    withMiniDocument((doc) => {
      const chatroom = new MiniDomElement("div", { id: "chatroom" });
      const item = new MiniDomElement("div", { class: "webcast-chatroom___item" });
      const levelWrap = new MiniDomElement("span");
      levelWrap.appendChild(new MiniDomElement("img", { src: "https://cdn.example/level_12.png" }));
      const vipWrap = new MiniDomElement("span");
      vipWrap.appendChild(new MiniDomElement("img", { src: "https://cdn.example/subscribe_vip.png" }));
      const fansWrap = new MiniDomElement("span");
      fansWrap.appendChild(new MiniDomElement("div", { style: "background-image:url(fansclub_badge.png)" }));
      const directImg = new MiniDomElement("img", { src: "https://cdn.example/level_direct.png" });
      item.append(levelWrap, vipWrap, fansWrap, directImg);
      chatroom.appendChild(item);
      doc.body.appendChild(chatroom);

      const cLevel = DouYinLiveBlock_ChatRoom.shieldUserLevelIcon();
      const cVip = DouYinLiveBlock_ChatRoom.shieldUserVIPIcon();
      const cFans = DouYinLiveBlock_ChatRoom.shieldUserFansIcon();

      assert.equal(levelWrap.getAttribute("data-dy-chat-badge-level"), "true");
      assert.equal(vipWrap.getAttribute("data-dy-chat-badge-vip"), "true");
      assert.equal(fansWrap.getAttribute("data-dy-chat-badge-fans"), "true");
      // Never marks the chat item root itself when an img is a direct child.
      assert.equal(item.hasAttribute("data-dy-chat-badge-level"), false);

      // Releasing one badge strips only its attribute while keeping others active.
      runCleanupList(cLevel);
      assert.equal(levelWrap.hasAttribute("data-dy-chat-badge-level"), false);
      assert.equal(vipWrap.getAttribute("data-dy-chat-badge-vip"), "true");
      assert.equal(fansWrap.getAttribute("data-dy-chat-badge-fans"), "true");

      runCleanupList(cVip);
      runCleanupList(cFans);
      assert.equal(vipWrap.hasAttribute("data-dy-chat-badge-vip"), false);
      assert.equal(fansWrap.hasAttribute("data-dy-chat-badge-fans"), false);
    });
    setTestLocation("https://www.douyin.com/?recommend=1");
  });

  it("removes global bare div:has() from block.css and marks/cleans global banners in DouYin.removeAds()", async () => {
    const rawBlockCss = fs.readFileSync(path.join(srcRootDir, "main/css/block.css"), "utf8");
    const blockCss = rawBlockCss.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.equal(/(^|[\n,])\s*div:has\(/m.test(blockCss), false);
    assert.equal(/:has\([^)]*\):has\(/.test(blockCss), false);
    assert.equal(blockCss.includes('[data-dy-block-global-banner="true"]'), true);

    const videoBlockSrc = fs.readFileSync(path.join(srcRootDir, "main/video/block/DouYinVideoBlock.ts"), "utf8");
    assert.equal(/addBlockCSS\([\s\S]*["']div:has\(/.test(videoBlockSrc), false);

    const prevWaitNode = DOMUtils.waitNode;
    DOMUtils.waitNode = () => Promise.resolve(null);
    try {
      await withMiniDocument(async (doc) => {
        const container = new MiniDomElement("div");
        const wallpaperBanner = new MiniDomElement("div", { id: "wp-banner" });
        const wallpaperModal = new MiniDomElement("div", { id: "wallpaper-modal" });
        const dlWrap = new MiniDomElement("div", { id: "dl-wrap" });
        dlWrap.appendChild(new MiniDomElement("a", { download: "douyin-downloader.exe" }));
        const popSibling = new MiniDomElement("div", { class: "popShadowAnimation" });
        const dlWrap2 = new MiniDomElement("div", { id: "dl-wrap-2" });
        dlWrap2.appendChild(new MiniDomElement("a", { download: "douyin-downloader-2.exe" }));
        const dlgSibling = new MiniDomElement("div");
        dlgSibling.appendChild(new MiniDomElement("div", { "data-e2e": "listDlgTest-container" }));
        // Deeply nested listDlgTest-container (non-direct child) must NOT match.
        const dlWrapDeep = new MiniDomElement("div", { id: "dl-wrap-deep" });
        dlWrapDeep.appendChild(new MiniDomElement("a", { download: "douyin-downloader-3.exe" }));
        const deepSibling = new MiniDomElement("div");
        const deepInner = new MiniDomElement("div");
        deepInner.appendChild(new MiniDomElement("div", { "data-e2e": "listDlgTest-container" }));
        deepSibling.appendChild(deepInner);
        const innocentDiv = new MiniDomElement("div", { id: "innocent" });
        innocentDiv.appendChild(new MiniDomElement("a", { download: "douyin-downloader.exe" }));
        const normalSibling = new MiniDomElement("div", { class: "normal" });

        container.append(
          wallpaperBanner,
          wallpaperModal,
          dlWrap,
          popSibling,
          dlWrap2,
          dlgSibling,
          dlWrapDeep,
          deepSibling,
          innocentDiv,
          normalSibling
        );
        doc.body.appendChild(container);

        const cleanups = DouYin.removeAds();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(wallpaperBanner.getAttribute("data-dy-block-global-banner"), "true");
        assert.equal(dlWrap.getAttribute("data-dy-block-global-banner"), "true");
        assert.equal(dlWrap2.getAttribute("data-dy-block-global-banner"), "true");
        assert.equal(dlWrapDeep.hasAttribute("data-dy-block-global-banner"), false);
        assert.equal(innocentDiv.hasAttribute("data-dy-block-global-banner"), false);

        // Removing #wallpaper-modal and emitting a mutation unmarks the previous div (no sticky hide).
        wallpaperModal.remove();
        emitMutationRecords([{ type: "childList", target: container, addedNodes: [], removedNodes: [wallpaperModal] }]);
        await new Promise((r) => setTimeout(r, 200));
        assert.equal(wallpaperBanner.hasAttribute("data-dy-block-global-banner"), false);
        assert.equal(dlWrap.getAttribute("data-dy-block-global-banner"), "true");

        runCleanupList(cleanups);
        assert.equal(wallpaperBanner.hasAttribute("data-dy-block-global-banner"), false);
        assert.equal(dlWrap.hasAttribute("data-dy-block-global-banner"), false);
        assert.equal(dlWrap2.hasAttribute("data-dy-block-global-banner"), false);
      });
    } finally {
      DOMUtils.waitNode = prevWaitNode;
    }
  });

  it("cleans up data-multi-camera attribute when DouYinLiveBlock.shieldGiftColumn tears down", async () => {
    setTestLocation("https://live.douyin.com/999");
    const prevWaitNode = DOMUtils.waitNode;
    try {
      await withMiniDocument(async (doc) => {
        const bottomLayout = new MiniDomElement("div", { id: "BottomLayout" });
        bottomLayout.textContent = "多机位";
        doc.body.appendChild(bottomLayout);

        DOMUtils.waitNode = () => Promise.resolve(bottomLayout);
        const ac = new AbortController();
        const cleanups = DouYinLiveBlock.shieldGiftColumn(ac.signal);
        await Promise.resolve();
        assert.equal(bottomLayout.getAttribute("data-multi-camera"), "true");

        runCleanupList(cleanups);
        assert.equal(bottomLayout.hasAttribute("data-multi-camera"), false);
      });
    } finally {
      DOMUtils.waitNode = prevWaitNode;
      setTestLocation("https://www.douyin.com/?recommend=1");
    }
  });
});

describe("Batch 6: PlayerBlockAttributeSync across comment, right toolbar, and bottom video info", () => {
  it("tags comment, right-toolbar, and bottom video-info wrappers and strips attributes on cleanup", () => {
    setTestLocation("https://www.douyin.com/?recommend=1");
    withMiniDocument((doc) => {
      // Comment stats tree
      const sideCard = new MiniDomElement("div", { id: "videoSideCard" });
      const stats = new MiniDomElement("div", { class: "comment-item-stats-container" });
      const replyDiv = new MiniDomElement("div");
      const replySvg = new MiniDomElement("svg");
      replySvg.appendChild(
        new MiniDomElement("path", {
          d: "M6 17.617C6 11.561 11.578 7 18 7s12 4.561 12 10.617c0 3.036-1.51 5.529-3.749 7.728-.187.184-.381.364-.58.54-1.925 2.082-3.911 3.417-5.847 3.973-.77.221-1.702.242-2.454-.381-.68-.564-.837-1.361-.878-1.823a3.848 3.848 0 0 1-.01-.136C10.898 26.91 6 23.264 6 17.617zM18 10c-5.177 0-9 3.602-9 7.617 0 3.867 3.794 6.992 9.152 6.992h1.5v1.717l-.06.206c0-.001-.03.104-.06.259 1.155-.46 2.515-1.394 3.984-2.996l.056-.06.063-.055c.182-.16.353-.318.514-.475C26.075 21.312 27 19.543 27 17.617 27 13.602 23.177 10 18 10z",
        })
      );
      replyDiv.appendChild(replySvg);
      const likeWrap = new MiniDomElement("div");
      const likeP = new MiniDomElement("p");
      const likeSvg = new MiniDomElement("svg");
      likeSvg.appendChild(
        new MiniDomElement("path", {
          d: "M7.646 4.168c-2.238 0-4.035 1.919-4.035 4.152l.002.13a.834.834 0 0 0-.001.073c.006.3.075.66.15.962.074.294.178.622.294.86.467 1.004 1.284 1.979 2.071 2.78a23.69 23.69 0 0 0 2.646 2.323l.015.012.012.01c.174.175.543.54 1.2.54h.019c.186 0 .63 0 1.028-.387l.033-.027c.033-.029.08-.067.14-.117l.003-.003c.436-.359 1.456-1.2 2.462-2.214.644-.646 1.312-1.396 1.822-2.17a7.94 7.94 0 0 0 .2-.318.84.84 0 0 0 .063-.13.956.956 0 0 1 .11-.214.835.835 0 0 0 .074-.144c.029-.073.05-.121.066-.154l.003-.007a.832.832 0 0 0 .147-.29c.125-.444.21-.835.219-1.316a.82.82 0 0 0-.002-.067 5.39 5.39 0 0 0 .002-.16c-.015-2.22-1.807-4.124-4.035-4.124-.845 0-1.667.262-2.316.789a4.029 4.029 0 0 0-2.392-.789zm7.076 4.153V8.424l-.002.07c0 .008 0 .022.002.039a3.065 3.065 0 0 1-.121.721 1.9 1.9 0 0 0-.078.144 3.297 3.297 0 0 0-.089.2c-.083.135-.137.24-.193.38a6.64 6.64 0 0 1-.124.195v.001c-.425.644-1.007 1.305-1.613 1.912l-.002.001a31.607 31.607 0 0 1-2.342 2.106l-.032.026-.12.1-.048-.046c-.05-.05-.119-.105-.152-.131l-.006-.005A22.003 22.003 0 0 1 7.32 11.96l-.003-.003c-.747-.76-1.408-1.577-1.753-2.323a3.149 3.149 0 0 1-.185-.555 3.468 3.468 0 0 1-.1-.553.964.964 0 0 0 0-.104V8.42a3.56 3.56 0 0 1-.001-.099c0-1.373 1.11-2.485 2.368-2.485.662 0 1.288.269 1.848.85a.833.833 0 0 0 1.282-.099c.33-.47.892-.751 1.578-.751 1.258 0 2.368 1.113 2.368 2.485z",
        })
      );
      likeP.appendChild(likeSvg);
      likeWrap.appendChild(likeP);
      stats.append(replyDiv, likeWrap);
      sideCard.appendChild(stats);

      // Right toolbar + bottom video info tree
      const playerContainer = new MiniDomElement("div", { class: "playerContainer basePlayerContainer" });
      const diggTip = new MiniDomElement("div", { class: "dy-tip-container", "aria-describedby": "tip-digg" });
      diggTip.appendChild(new MiniDomElement("div", { "data-e2e": "video-player-digg" }));
      const shareWrap = new MiniDomElement("div");
      shareWrap.appendChild(new MiniDomElement("div", { "data-e2e": "video-player-share" }));
      const liveAvatarLink = new MiniDomElement("a", { href: "https://live.douyin.com/1" });
      const liveBadgeWrap = new MiniDomElement("div");
      liveBadgeWrap.appendChild(new MiniDomElement("img", { src: "https://cdn/douyin_web/media/avatar-live.png" }));
      liveAvatarLink.appendChild(liveBadgeWrap);

      const islandOuter = new MiniDomElement("div");
      const islandInner = new MiniDomElement("div");
      const island = new MiniDomElement("pace-island");
      const infoWrap = new MiniDomElement("div", { id: "video-info-wrap" });
      const desc = new MiniDomElement("div", { "data-e2e": "video-desc" });
      const tagSpan = new MiniDomElement("span");
      tagSpan.appendChild(new MiniDomElement("a", { href: "https://www.douyin.com/search/test" }));
      desc.appendChild(tagSpan);
      const safetyWrap = new MiniDomElement("div");
      safetyWrap.appendChild(new MiniDomElement("a", { class: "safetyBar" }));
      infoWrap.append(desc, safetyWrap);
      island.appendChild(infoWrap);
      islandInner.appendChild(island);
      islandOuter.appendChild(islandInner);

      const directInfoHost = new MiniDomElement("div");
      const directTopTag = new MiniDomElement("span");
      directTopTag.appendChild(new MiniDomElement("img", { src: "https://cdn/top-tag.png" }));
      const directInfoWrap = new MiniDomElement("div", { id: "video-info-wrap" });
      directInfoHost.append(directTopTag, directInfoWrap);

      playerContainer.append(diggTip, shareWrap, liveAvatarLink, islandOuter, directInfoHost);
      doc.body.append(sideCard, playerContainer);

      const c1 = DouYinVideoBlock_Comment.blockReply();
      const c2 = DouYinVideoBlock_Comment.blockLike();
      const c3 = DouYinVideoBlock_RightToolbar.blockLikeButton();
      const c4 = DouYinVideoBlock_RightToolbar.blockSharenButton();
      const c5 = DouYinVideoBlock_RightToolbar.blockUserLiveFlashingAvatar();
      const c6 = DouYinVideoBlock_BottomToolbar_videoInfo.blobkTitleTopTag();
      const c7 = DouYinVideoBlock_BottomToolbar_videoInfo.blockVideoTag();
      const c8 = DouYinVideoBlock_BottomToolbar_videoInfo.blockAuthorDeclaration();
      const c9 = DouYinVideoBlock_BottomToolbar_PlayerComponents.blockBottomVideoToolBar();
      const c10 = removeStyleBottom();

      assert.equal(replyDiv.getAttribute(PLAYER_BLOCK_ATTR["comment-reply"]), "true");
      assert.equal(likeP.getAttribute(PLAYER_BLOCK_ATTR["comment-like"]), "true");
      assert.equal(diggTip.getAttribute(PLAYER_BLOCK_ATTR["right-like"]), "true");
      assert.equal(shareWrap.getAttribute(PLAYER_BLOCK_ATTR["right-share"]), "true");
      assert.equal(liveBadgeWrap.getAttribute(PLAYER_BLOCK_ATTR["right-live-avatar-badge"]), "true");
      assert.equal(directTopTag.getAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), "true");
      assert.equal(tagSpan.getAttribute(PLAYER_BLOCK_ATTR["video-tag"]), "true");
      assert.equal(safetyWrap.getAttribute(PLAYER_BLOCK_ATTR["safety-bar"]), "true");
      assert.equal(directInfoHost.getAttribute(PLAYER_BLOCK_ATTR["video-info-wrap-host"]), "true");
      assert.equal(islandOuter.getAttribute(PLAYER_BLOCK_ATTR["video-info-wrap-island-host"]), "true");

      // Double-acquiring the same role keeps attribute until BOTH owners release.
      const extraRelease = acquirePlayerBlockRole("comment-reply");
      runCleanupList(c1);
      assert.equal(replyDiv.getAttribute(PLAYER_BLOCK_ATTR["comment-reply"]), "true");
      extraRelease();
      assert.equal(replyDiv.hasAttribute(PLAYER_BLOCK_ATTR["comment-reply"]), false);

      for (const cleanup of [c2, c3, c4, c5, c6, c7, c8, c9, c10]) {
        runCleanupList(cleanup);
      }
      assert.equal(likeP.hasAttribute(PLAYER_BLOCK_ATTR["comment-like"]), false);
      assert.equal(diggTip.hasAttribute(PLAYER_BLOCK_ATTR["right-like"]), false);
      assert.equal(shareWrap.hasAttribute(PLAYER_BLOCK_ATTR["right-share"]), false);
      assert.equal(liveBadgeWrap.hasAttribute(PLAYER_BLOCK_ATTR["right-live-avatar-badge"]), false);
      assert.equal(directTopTag.hasAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), false);
      assert.equal(tagSpan.hasAttribute(PLAYER_BLOCK_ATTR["video-tag"]), false);
      assert.equal(safetyWrap.hasAttribute(PLAYER_BLOCK_ATTR["safety-bar"]), false);
      assert.equal(directInfoHost.hasAttribute(PLAYER_BLOCK_ATTR["video-info-wrap-host"]), false);
      assert.equal(islandOuter.hasAttribute(PLAYER_BLOCK_ATTR["video-info-wrap-island-host"]), false);
    });
  });

  it("handles incremental mutations, slider active transitions, negated unmarking, and strict-ancestor guards across remaining roles", async () => {
    setTestLocation("https://www.douyin.com/?recommend=1");
    await withMiniDocument(async (doc) => {
      // Mount roles first on an empty document so subsequent updates exercise incremental batches (`isFullScan: false`).
      const cleanups = [
        ...DouYinVideoBlock_Comment.blockShare(),
        ...DouYinVideoBlock_Comment.blockDislike(),
        ...DouYinVideoBlock_RightToolbar.blockAuthorAvatar(),
        ...DouYinVideoBlock_RightToolbar.blockCommentButton(),
        ...DouYinVideoBlock_RightToolbar.blockCollectionButton(),
        ...DouYinVideoBlock_RightToolbar.blockMoreButton(),
        ...DouYinVideoBlock_RightToolbar.blockListenDouYinButton(),
        ...DouYinVideoBlock_RightToolbar.blockRelatedRecommendationsButton(),
        ...DouYinVideoBlock_RightToolbar.blockAIDouYin(),
        ...DouYinVideoBlock_BottomToolbar_videoInfo.blobkTitleTopTag(),
        ...DouYinVideoBlock_BottomToolbar_videoInfo.blockAIIdentifyTheScreen(),
        ...DouYinVideoBlock_BottomToolbar_PlayerComponents.blockBottomVideoToolBar(),
      ];

      // 1. Preloaded inactive sliderVideo -> later becomes feed-active-video via attribute flip; also xgplayer-only host.
      const slider = new MiniDomElement("div", { id: "sliderVideo", "data-e2e": "feed-video" });
      const sliderOuter = new MiniDomElement("div");
      const sliderInner = new MiniDomElement("div");
      const sliderWrap = new MiniDomElement("div", { id: "video-info-wrap" });
      sliderInner.appendChild(sliderWrap);
      sliderOuter.appendChild(sliderInner);
      slider.appendChild(sliderOuter);

      const xgOnly = new MiniDomElement("div", { class: "xgplayer" });
      const xgInfoHost = new MiniDomElement("div");
      xgInfoHost.appendChild(new MiniDomElement("div", { id: "video-info-wrap" }));
      xgOnly.appendChild(xgInfoHost);

      // 2. Remaining comment & right-toolbar roles + strict-ancestor guard (.basePlayerContainer itself has aria-describedby).
      const sideCard = new MiniDomElement("div", { id: "videoSideCard" });
      const stats = new MiniDomElement("div", { class: "comment-item-stats-container" });
      const shareDiv = new MiniDomElement("div");
      const shareSvg = new MiniDomElement("svg");
      shareSvg.appendChild(
        new MiniDomElement("path", {
          d: "M12.066 5.295l-.553.578.553-.578zM10.281 7.3v.8h.8v-.8h-.8zm-.213.002l-.022.8h.035l-.013-.8zM4.823 9.35l.585.545-.585-.545zm-1.821 4.688l.8.024v-.049l-.8.025zm.632.765l-.703-.383.703.383zm6.647-2.056h.8v-.67l-.658-.118-.142.787zm1.754 1.965l.53.6-.53-.6zm4.275-3.776l.53.599-.53-.6zm.03-1.554l.553-.578-.553.578zm-5.259-3.326c0-.224.27-.34.432-.184l1.106-1.156c-1.18-1.13-3.138-.293-3.138 1.34h1.6zm0 1.244V6.057h-1.6v1.244h1.6zm-1 .801l.2-.001V6.5c-.076 0-.152 0-.228.002l.028 1.6zM5.408 9.896c1.605-1.72 3.93-1.813 4.638-1.794l.043-1.6c-.813-.021-3.754.054-5.851 2.303l1.17 1.091zm-1.607 4.118c-.014-.44.096-1.169.373-1.963.275-.79.69-1.572 1.234-2.155l-1.17-1.09c-.738.79-1.25 1.788-1.575 2.718-.322.924-.483 1.853-.461 2.54l1.6-.05zm-.87.407a.463.463 0 0 1 .234-.208.558.558 0 0 1 .485.034c.158.09.187.207.178.177a1.205 1.205 0 0 1-.027-.36l-1.6-.049c-.01.335.02.639.104.9.084.26.247.546.55.72.318.183.66.165.921.056.246-.101.442-.286.56-.504l-1.405-.766zm7.35-1.673l.141-.788h-.002l-.005-.001-.014-.003a3.758 3.758 0 0 0-.232-.034 11.84 11.84 0 0 0-2.684-.053c-1.532.15-3.549.708-4.554 2.552l1.405.766c.61-1.12 1.916-1.59 3.305-1.726a10.234 10.234 0 0 1 2.492.073h.007v.001l.141-.787zm.8 1.174v-1.175h-1.6v1.175h1.6zm.425.192a.255.255 0 0 1-.425-.192h-1.6c0 1.599 1.886 2.449 3.084 1.39l-1.06-1.198zm4.274-3.777l-4.274 3.777 1.059 1.199 4.274-3.777-1.059-1.199zm.007-.376a.255.255 0 0 1-.007.376l1.06 1.199c.813-.72.838-1.98.053-2.731L15.787 9.96zm-4.274-4.088l4.274 4.088 1.106-1.156-4.274-4.088-1.106 1.156z",
        })
      );
      shareDiv.appendChild(shareSvg);
      const dislikeWrap = new MiniDomElement("div");
      const dislikeP = new MiniDomElement("p");
      const dislikeSvg = new MiniDomElement("svg");
      dislikeSvg.appendChild(
        new MiniDomElement("path", {
          d: "M15.58 8.58c0 .1 0 .21-.01.31v.13l-.01.06c-.04.44-.13.8-.27 1.22-.02.08-.06.15-.12.21h.01c-.04.07-.07.13-.1.19a.37.37 0 0 1-.05.11c-.07.11-.09.14-.13.23-.01.04-.03.07-.05.1-.67 1.09-1.71 2.14-2.56 2.91-.43.39-.83.72-1.12.97-.13.1-.25.19-.33.26l-.03.03-.11.08h-.01l-.01.02h-.01c-.1.11-.33.33-.67.41h-.01c-.09.04-.19.07-.29.08-.58.08-.95-.23-1.11-.37l-.03-.03c-.64-.45-1.27-.93-1.87-1.43-.98-.83-2.16-1.95-2.84-3.13-.14-.24-.26-.5-.36-.77-.11-.29-.2-.59-.25-.89h-.01v-.06l-.02-.14c-.29-2.05.92-4.16 2.92-4.45.15-.02.29-.03.43-.03.88 0 1.7.36 2.41.99.14.13.23.31.23.5l.02 1.29 1.3.96c.14.1.23.26.26.44.03.17-.01.35-.12.5l-.94 1.32.63 1.34c.07.17.08.35.02.51a.69.69 0 0 1-.35.38c-.16.08-.34.09-.51.03a.67.67 0 0 1-.38-.34l-.81-1.7a.702.702 0 0 1-.06-.35c.01-.12.05-.23.12-.33l.79-1.11-1.02-.76a.55.55 0 0 1-.2-.23.641.641 0 0 1-.08-.3l-.02-1.31c-.43-.32-.86-.47-1.28-.47-.08 0-.17 0-.25.02-1.07.15-1.98 1.39-1.77 2.92l.02.1v.02s.01.05.01.08c.03.14.09.36.18.59.09.26.19.46.24.55h.01c.57.98 1.6 1.98 2.55 2.79.54.45 1.09.87 1.66 1.28l.03.02c.07.06.16.12.2.15.03.03.06.05.09.07.03-.01.07-.02.11-.03l.09-.09c.05-.04.13-.11.2-.16l.02-.02.03-.03.32-.26c.36-.29.72-.6 1.07-.91.81-.74 1.72-1.67 2.29-2.58.06-.13.11-.23.19-.36.03-.06.06-.13.09-.19.02-.04.05-.09.09-.14.09-.31.14-.53.17-.78v-.2c.12-1.49-.85-2.63-1.89-2.7h-.12c-.57 0-1.19.26-1.49.68-.05.07-.11.14-.19.18a.55.55 0 0 1-.25.1c-.09.02-.18.02-.27 0a.545.545 0 0 1-.24-.12.54.54 0 0 1-.18-.19.825.825 0 0 1-.1-.26.576.576 0 0 1 .02-.26c.02-.09.06-.17.11-.24.6-.84 1.67-1.25 2.59-1.25.08 0 .15 0 .22.01 1.87.12 3.16 1.92 3.16 3.83z",
        })
      );
      dislikeP.appendChild(dislikeSvg);
      dislikeWrap.appendChild(dislikeP);
      stats.append(shareDiv, dislikeWrap);
      sideCard.appendChild(stats);

      const basePlayer = new MiniDomElement("div", { class: "basePlayerContainer", "aria-describedby": "self-guard" });
      const avatarTip = new MiniDomElement("div", { class: "dy-tip-container" });
      avatarTip.appendChild(new MiniDomElement("div", { "data-e2e": "video-avatar" }));
      const commentTip = new MiniDomElement("div", { class: "dy-tip-container" });
      commentTip.appendChild(new MiniDomElement("div", { "data-e2e": "feed-comment-icon" }));
      const collectTip = new MiniDomElement("div", { class: "dy-tip-container" });
      collectTip.appendChild(new MiniDomElement("div", { "data-e2e": "video-player-collect" }));
      const moreTip = new MiniDomElement("div", { class: "dy-tip-container" });
      moreTip.appendChild(new MiniDomElement("div", { "data-e2e": "video-play-more" }));
      const listenWrap = new MiniDomElement("div", { "aria-describedby": "listen-tip" });
      const listenSvg = new MiniDomElement("svg");
      listenSvg.appendChild(
        new MiniDomElement("path", {
          d: "M9.68718 12.4801C8.612 14.3927 8.1197 16.7374 8.05821 19.0767C8.23942 18.9661 8.4351 18.8725 8.64383 18.7988L9.16952 18.6132C10.7699 18.0482 12.5315 18.8701 13.1042 20.4491L15.3865 26.7417C15.9591 28.3206 15.126 30.0586 13.5257 30.6236L13 30.8092C11.4155 31.3686 9.85676 30.6485 8.86663 29.2939C8.83318 29.2583 8.80192 29.22 8.7732 29.1788C7.33136 27.1149 6.42117 24.618 6.13186 21.9841C5.75876 18.5873 6.12658 14.6403 7.8929 11.4983C9.70099 8.28189 12.9317 6 17.9885 6C23.0436 6 26.2778 8.27305 28.092 11.4819C29.8643 14.6168 30.2393 18.557 29.8725 21.9536C29.5881 24.5883 28.6825 27.0875 27.2445 29.155C27.2194 29.1911 27.1924 29.2251 27.1636 29.2569C26.1749 30.6354 24.6023 31.3737 23.0035 30.8092L22.4778 30.6236C20.8774 30.0586 20.0443 28.3206 20.617 26.7417L22.8993 20.4491C23.472 18.8701 25.2335 18.0482 26.8339 18.6132L27.3596 18.7988C27.5669 18.8719 27.7613 18.9648 27.9415 19.0744C27.8783 16.7301 27.382 14.3817 26.3001 12.468C24.846 9.89593 22.2949 8.02429 17.9885 8.02428C13.684 8.02428 11.1369 9.90129 9.68718 12.4801Z",
        })
      );
      listenWrap.appendChild(listenSvg);
      const relatedTip = new MiniDomElement("div", { class: "dy-tip-container" });
      const relatedSvg = new MiniDomElement("svg");
      relatedSvg.appendChild(
        new MiniDomElement("path", {
          d: "M14 8a8 8 0 00-8 8v4a8 8 0 008 8h8a8 8 0 008-8v-4a8 8 0 00-8-8h-8zm8.5 10.866a1 1 0 000-1.732l-6-3.464a1 1 0 00-1.5.866v6.928a1 1 0 001.5.866l6-3.464z",
        })
      );
      relatedTip.appendChild(relatedSvg);
      const aiArea = new MiniDomElement("div", { class: "immersive-player-switch-on-hide-interaction-area" });
      const aiBtn = new MiniDomElement("div");
      const aiSvg = new MiniDomElement("svg");
      aiSvg.appendChild(new MiniDomElement("g", { filter: "url(#entryIcon_svg__filter_0)" }));
      aiBtn.appendChild(aiSvg);
      aiArea.appendChild(aiBtn);

      // Direct child listen svg under basePlayer must NOT hide basePlayer itself!
      const directListenSvg = new MiniDomElement("svg");
      directListenSvg.appendChild(
        new MiniDomElement("path", {
          d: "M9.68718 12.4801C8.612 14.3927 8.1197 16.7374 8.05821 19.0767C8.23942 18.9661 8.4351 18.8725 8.64383 18.7988L9.16952 18.6132C10.7699 18.0482 12.5315 18.8701 13.1042 20.4491L15.3865 26.7417C15.9591 28.3206 15.126 30.0586 13.5257 30.6236L13 30.8092C11.4155 31.3686 9.85676 30.6485 8.86663 29.2939C8.83318 29.2583 8.80192 29.22 8.7732 29.1788C7.33136 27.1149 6.42117 24.618 6.13186 21.9841C5.75876 18.5873 6.12658 14.6403 7.8929 11.4983C9.70099 8.28189 12.9317 6 17.9885 6C23.0436 6 26.2778 8.27305 28.092 11.4819C29.8643 14.6168 30.2393 18.557 29.8725 21.9536C29.5881 24.5883 28.6825 27.0875 27.2445 29.155C27.2194 29.1911 27.1924 29.2251 27.1636 29.2569C26.1749 30.6354 24.6023 31.3737 23.0035 30.8092L22.4778 30.6236C20.8774 30.0586 20.0443 28.3206 20.617 26.7417L22.8993 20.4491C23.472 18.8701 25.2335 18.0482 26.8339 18.6132L27.3596 18.7988C27.5669 18.8719 27.7613 18.9648 27.9415 19.0744C27.8783 16.7301 27.382 14.3817 26.3001 12.468C24.846 9.89593 22.2949 8.02429 17.9885 8.02428C13.684 8.02428 11.1369 9.90129 9.68718 12.4801Z",
        })
      );

      // 3. `.player-position-box-bottom` child count 1 -> 2 -> 1 AND negated unmark for douyin-player + ai-screen.
      const posBox = new MiniDomElement("div", { class: "player-position-box-bottom" });
      const gameCard = new MiniDomElement("div");
      gameCard.appendChild(new MiniDomElement("img", { src: "https://cdn/game_center/icon.png" }));
      posBox.appendChild(gameCard);

      const dyPlayer = new MiniDomElement("div", { class: "douyin-player" });
      const dyL1 = new MiniDomElement("div");
      const dyL2 = new MiniDomElement("div");
      dyL2.appendChild(new MiniDomElement("img", { src: "https://cdn/game_center/badge.png" }));
      dyL1.appendChild(dyL2);
      dyPlayer.appendChild(dyL1);

      const descHolder = new MiniDomElement("div", { class: "video-info-detail" });
      const descEl = new MiniDomElement("div", { "data-e2e": "video-desc" });
      const aiAfterDesc = new MiniDomElement("div");
      const aiAfterSvg = new MiniDomElement("svg");
      aiAfterSvg.appendChild(new MiniDomElement("g", { filter: "url(#icon_ai_svg__filter_1)" }));
      aiAfterDesc.appendChild(aiAfterSvg);
      descHolder.append(descEl, aiAfterDesc);

      basePlayer.append(
        avatarTip,
        commentTip,
        collectTip,
        moreTip,
        listenWrap,
        relatedTip,
        aiArea,
        directListenSvg,
        posBox,
        dyPlayer,
        descHolder
      );
      doc.body.append(slider, xgOnly, sideCard, basePlayer);
      emitMutationRecords([
        { type: "childList", target: doc.body, addedNodes: [slider, xgOnly, sideCard, basePlayer], removedNodes: [] },
      ]);
      await new Promise((r) => setTimeout(r, 80));

      // Verify slider active-switch CSS matching & xgplayer-only host marking
      assert.equal(sliderInner.getAttribute(PLAYER_BLOCK_ATTR["video-info-wrap-host"]), "true");
      assert.equal(sliderOuter.getAttribute(PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR), "true");
      assert.equal(
        sliderOuter.matches(
          `#sliderVideo[data-e2e="feed-active-video"] [${PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR}="true"]`
        ),
        false
      );
      slider.setAttribute("data-e2e", "feed-active-video");
      assert.equal(
        sliderOuter.matches(
          `#sliderVideo[data-e2e="feed-active-video"] [${PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR}="true"]`
        ),
        true
      );
      assert.equal(xgInfoHost.getAttribute(PLAYER_BLOCK_ATTR["video-info-wrap-host"]), "true");

      // Verify all remaining roles & strict-ancestor self-guard
      assert.equal(shareDiv.getAttribute(PLAYER_BLOCK_ATTR["comment-share"]), "true");
      assert.equal(dislikeP.getAttribute(PLAYER_BLOCK_ATTR["comment-dislike"]), "true");
      assert.equal(avatarTip.getAttribute(PLAYER_BLOCK_ATTR["right-author-avatar"]), "true");
      assert.equal(commentTip.getAttribute(PLAYER_BLOCK_ATTR["right-comment"]), "true");
      assert.equal(collectTip.getAttribute(PLAYER_BLOCK_ATTR["right-collect"]), "true");
      assert.equal(moreTip.getAttribute(PLAYER_BLOCK_ATTR["right-more"]), "true");
      assert.equal(listenWrap.getAttribute(PLAYER_BLOCK_ATTR["right-listen"]), "true");
      assert.equal(basePlayer.hasAttribute(PLAYER_BLOCK_ATTR["right-listen"]), false);
      assert.equal(relatedTip.getAttribute(PLAYER_BLOCK_ATTR["right-related"]), "true");
      assert.equal(aiBtn.getAttribute(PLAYER_BLOCK_ATTR["right-ai-douyin"]), "true");
      assert.equal(gameCard.hasAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), false);
      assert.equal(dyL2.getAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), "true");
      assert.equal(aiAfterDesc.getAttribute(PLAYER_BLOCK_ATTR["ai-screen"]), "true");

      // Incremental mutation: add 2nd child to posBox -> marks child 0; add #video-info-wrap to dyL2 & .under-title-tag to aiAfterDesc -> UNMARKS both!
      const secondPosChild = new MiniDomElement("div");
      posBox.appendChild(secondPosChild);
      const lateInfoWrap = new MiniDomElement("div", { id: "video-info-wrap" });
      dyL2.appendChild(lateInfoWrap);
      const lateUnderTitle = new MiniDomElement("div", { class: "under-title-tag" });
      aiAfterDesc.appendChild(lateUnderTitle);
      emitMutationRecords([
        { type: "childList", target: posBox, addedNodes: [secondPosChild], removedNodes: [] },
        { type: "childList", target: dyL2, addedNodes: [lateInfoWrap], removedNodes: [] },
        { type: "childList", target: aiAfterDesc, addedNodes: [lateUnderTitle], removedNodes: [] },
      ]);
      await new Promise((r) => setTimeout(r, 80));

      assert.equal(gameCard.getAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), "true");
      assert.equal(dyL2.hasAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), false);
      assert.equal(aiAfterDesc.hasAttribute(PLAYER_BLOCK_ATTR["ai-screen"]), false);

      // Removing 2nd child from posBox unmarks child 0 cleanly.
      secondPosChild.remove();
      emitMutationRecords([{ type: "childList", target: posBox, addedNodes: [], removedNodes: [secondPosChild] }]);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(gameCard.hasAttribute(PLAYER_BLOCK_ATTR["title-top-tag"]), false);

      runCleanupList(cleanups);
      assert.equal(sliderOuter.hasAttribute(PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR), false);
    });
  });
});

describe("Batch 6: PatchScope CAS storage restoration across all 5 storage modules", () => {
  it("supports patchStorage(storage, key, null) removal with CAS restore", () => {
    window.localStorage.setItem("TEST_REMOVE_KEY", "original-value");
    const scope1 = new PatchScope({ owner: "test-remove-1" });
    scope1.patchStorage(window.localStorage, "TEST_REMOVE_KEY", null);
    assert.equal(window.localStorage.getItem("TEST_REMOVE_KEY"), null);
    scope1.restore();
    assert.equal(window.localStorage.getItem("TEST_REMOVE_KEY"), "original-value");

    // External modification while patched must be preserved on restore (CAS).
    const scope2 = new PatchScope({ owner: "test-remove-2" });
    scope2.patchStorage(window.localStorage, "TEST_REMOVE_KEY", null);
    assert.equal(window.localStorage.getItem("TEST_REMOVE_KEY"), null);
    window.localStorage.setItem("TEST_REMOVE_KEY", "host-updated");
    scope2.restore();
    assert.equal(window.localStorage.getItem("TEST_REMOVE_KEY"), "host-updated");
    window.localStorage.removeItem("TEST_REMOVE_KEY");
  });

  it("restores storage entries cleanly and respects CAS across playback, account, right-toolbar, live, and recommend", () => {
    // 1. chooseQuality -> sessionStorage MANUAL_SWITCH
    window.sessionStorage.setItem("MANUAL_SWITCH", "prev-quality");
    const qualityCleanup = chooseQuality(1);
    assert.notEqual(window.sessionStorage.getItem("MANUAL_SWITCH"), "prev-quality");
    runCleanupList(qualityCleanup);
    assert.equal(window.sessionStorage.getItem("MANUAL_SWITCH"), "prev-quality");
    window.sessionStorage.removeItem("MANUAL_SWITCH");

    // 2. DouYinVideoBlock_RightToolbar.blockAIDouYin -> localStorage aiEntryClose
    window.localStorage.removeItem("aiEntryClose");
    const aiCleanup = DouYinVideoBlock_RightToolbar.blockAIDouYin();
    assert.equal(window.localStorage.getItem("aiEntryClose"), "1");
    runCleanupList(aiCleanup);
    assert.equal(window.localStorage.getItem("aiEntryClose"), null);

    // 3. DouYinLive.disableQuickGift -> localStorage disable_shortcut_key_v2 (plus CAS external write)
    window.localStorage.setItem("disable_shortcut_key_v2", "true");
    const giftCleanup1 = DouYinLive.disableQuickGift();
    assert.equal(window.localStorage.getItem("disable_shortcut_key_v2"), "false");
    giftCleanup1();
    assert.equal(window.localStorage.getItem("disable_shortcut_key_v2"), "true");
    const giftCleanup2 = DouYinLive.disableQuickGift();
    window.localStorage.setItem("disable_shortcut_key_v2", "custom-host");
    giftCleanup2();
    assert.equal(window.localStorage.getItem("disable_shortcut_key_v2"), "custom-host");
    window.localStorage.removeItem("disable_shortcut_key_v2");

    // 4. DouYinRecommend.disableVideoSatisfaction -> localStorage questionV1
    window.localStorage.removeItem("questionV1");
    const satCleanup = DouYinRecommend.disableVideoSatisfaction();
    const writtenQuestionTs = Number(window.localStorage.getItem("questionV1"));
    assert.equal(Number.isFinite(writtenQuestionTs) && writtenQuestionTs > Date.now(), true);
    satCleanup();
    assert.equal(window.localStorage.getItem("questionV1"), null);

    // 5. DouYinAccount.disguiseLogin -> UNLOGIN_CLARITY_NEW removed, HasUserLogin/has_login_show restored
    setTestLocation("https://www.douyin.com/video/123456");
    const prevWaitNode = DOMUtils.waitNode;
    DOMUtils.waitNode = () => Promise.resolve(null);
    try {
      window.localStorage.setItem("UNLOGIN_CLARITY_NEW", "1");
      window.localStorage.setItem("HasUserLogin", "0");
      window.localStorage.removeItem("has_login_show");
      const loginCleanups = DouYinAccount.disguiseLogin();
      assert.equal(window.localStorage.getItem("UNLOGIN_CLARITY_NEW"), null);
      assert.equal(window.localStorage.getItem("HasUserLogin"), "1");
      assert.equal(JSON.parse(window.localStorage.getItem("has_login_show") ?? "{}").count, 1);
      runCleanupList(loginCleanups);
      assert.equal(window.localStorage.getItem("UNLOGIN_CLARITY_NEW"), "1");
      assert.equal(window.localStorage.getItem("HasUserLogin"), "0");
      assert.equal(window.localStorage.getItem("has_login_show"), null);
      window.localStorage.removeItem("UNLOGIN_CLARITY_NEW");
      window.localStorage.removeItem("HasUserLogin");
    } finally {
      DOMUtils.waitNode = prevWaitNode;
      setTestLocation("https://www.douyin.com/?recommend=1");
    }
  });
});

describe("Batch 6: ViewportMetaManager unified ownership & ReactUtils rAF coalescing", () => {
  it("coordinates shared viewport leases, restores host viewport on last release, and handles loading-state early release", async () => {
    await withMiniDocument(async (doc) => {
      ViewportMetaManager.resetForTest();
      const hostMeta = new MiniDomElement("meta", {
        name: "viewport",
        content: "width=device-width,initial-scale=2",
      });
      doc.head.appendChild(hostMeta);

      const releaseGlobal = ViewportMetaManager.acquire("dy-initialScale");
      const ac = new AbortController();
      ViewportMetaManager.acquire("mobileMode", ac.signal);

      assert.equal(ViewportMetaManager.getActiveOwnerCount(), 2);
      const metasWhileBoth = doc.head.querySelectorAll('meta[name="viewport"]');
      assert.equal(metasWhileBoth.length, 1);
      assert.equal(metasWhileBoth[0].getAttribute(MANAGED_VIEWPORT_META_ATTR), "true");
      assert.equal(metasWhileBoth[0].getAttribute("content"), MANAGED_VIEWPORT_CONTENT);

      // Unmounting mobileMode via AbortSignal keeps managed viewport while dy-initialScale is active.
      ac.abort();
      assert.equal(ViewportMetaManager.getActiveOwnerCount(), 1);
      assert.equal(doc.head.querySelectorAll(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).length, 1);

      // Releasing last owner removes managed meta and restores original host viewport.
      releaseGlobal();
      assert.equal(ViewportMetaManager.getActiveOwnerCount(), 0);
      const restored = doc.head.querySelectorAll('meta[name="viewport"]');
      assert.equal(restored.length, 1);
      assert.equal(restored[0].hasAttribute(MANAGED_VIEWPORT_META_ATTR), false);
      assert.equal(restored[0].getAttribute("content"), "width=device-width,initial-scale=2");

      // Loading-state same-tick release -> acquire must NOT bypass DOMContentLoaded or wedge installInFlight.
      doc.head.clearChildren();
      doc.readyState = "loading";
      const earlyRelease = ViewportMetaManager.acquire("early-owner");
      earlyRelease();
      const laterRelease = ViewportMetaManager.acquire("later-owner");
      // Flush microtasks BEFORE DOMContentLoaded: managed meta must NOT be injected early!
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(doc.head.querySelectorAll(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).length, 0);

      // Simulate HTML parser adding a host viewport meta before DOMContentLoaded fires.
      doc.head.appendChild(
        new MiniDomElement("meta", { name: "viewport", content: "width=device-width,initial-scale=3" })
      );
      doc.readyState = "interactive";
      doc.dispatchEvent(new Event("DOMContentLoaded"));
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(doc.head.querySelectorAll(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).length, 1);
      laterRelease();
      const restoredLate = doc.head.querySelectorAll('meta[name="viewport"]');
      assert.equal(restoredLate.length, 1);
      assert.equal(restoredLate[0].getAttribute("content"), "width=device-width,initial-scale=3");
      ViewportMetaManager.resetForTest();
    });
  });

  it("coalesces burst MutationObserver callbacks into a single rAF selector query and cancels on AbortSignal", async () => {
    const prevMO = globalThis.MutationObserver;
    const prevRAF = globalThis.requestAnimationFrame;
    const prevCancelRAF = globalThis.cancelAnimationFrame;
    const prevSelector = DOMUtils.selector;

    let observerCallback = null;
    let disconnectCount = 0;
    const scheduledRafs = new Map();
    let nextRafId = 1;
    let cancelledIds = [];
    let selectorCalls = 0;
    let foundEl = null;

    globalThis.MutationObserver = class TestMO {
      constructor(cb) {
        observerCallback = cb;
      }
      observe() {}
      disconnect() {
        disconnectCount++;
      }
      takeRecords() {
        return [];
      }
    };
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRafId++;
      scheduledRafs.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      cancelledIds.push(id);
      scheduledRafs.delete(id);
    };
    DOMUtils.selector = () => {
      selectorCalls++;
      return foundEl;
    };

    try {
      // Case 1: 10 synchronous mutations collapse to 1 rAF and 1 selector check (beyond initial fast-path + post-observe check).
      const fakeEl = new MiniDomElement("div");
      const ac1 = new AbortController();
      const waitPromise = ReactUtils.waitReactPropsToSet(
        "#coalesced-target",
        "reactFiber",
        {
          check: () => true,
          set: () => {},
        },
        { signal: ac1.signal, timeoutMs: 2000, intervalMs: 50 }
      );
      const initialCalls = selectorCalls;
      assert.equal(initialCalls, 2);
      assert.equal(typeof observerCallback, "function");

      for (let i = 0; i < 10; i++) {
        observerCallback([]);
      }
      assert.equal(scheduledRafs.size, 1);
      assert.equal(selectorCalls, initialCalls);

      foundEl = fakeEl;
      const [[id1, rafFn]] = Array.from(scheduledRafs.entries());
      scheduledRafs.delete(id1);
      rafFn(16);
      // Synchronously after the coalesced rAF callback: only 1 selector query ran for all 10 mutations.
      assert.equal(selectorCalls, initialCalls + 1);
      assert.equal(disconnectCount, 1);
      ac1.abort();
      await waitPromise;

      // Case 2: Aborting while rAF is queued cancels rAF and disconnects observer cleanly.
      foundEl = null;
      selectorCalls = 0;
      disconnectCount = 0;
      cancelledIds = [];
      scheduledRafs.clear();
      const ac2 = new AbortController();
      const waitPromise2 = ReactUtils.waitReactPropsToSet(
        "#aborted-target",
        "reactFiber",
        {
          check: () => true,
          set: () => {},
        },
        { signal: ac2.signal, timeoutMs: 2000, intervalMs: 50 }
      );
      observerCallback([]);
      assert.equal(scheduledRafs.size, 1);
      ac2.abort();
      const result2 = await waitPromise2;
      assert.equal(result2[0].status, "aborted");
      assert.equal(cancelledIds.length, 1);
      assert.equal(scheduledRafs.size, 0);
      assert.equal(disconnectCount, 1);

      // Case 3: Background tab (document.hidden === true) bypasses suspended rAF via 16ms timer fallback.
      const prevHidden = globalThis.document.hidden;
      try {
        globalThis.document.hidden = true;
        foundEl = null;
        selectorCalls = 0;
        scheduledRafs.clear();
        const ac3 = new AbortController();
        const waitPromise3 = ReactUtils.waitReactPropsToSet(
          "#bg-tab-target",
          "reactFiber",
          { check: () => true, set: () => {} },
          { signal: ac3.signal, timeoutMs: 2000, intervalMs: 50 }
        );
        foundEl = fakeEl;
        observerCallback([]);
        assert.equal(scheduledRafs.size, 0, "hidden tab must not queue rAF");
        await new Promise((r) => setTimeout(r, 35));
        assert.equal(selectorCalls >= 3, true);
        ac3.abort();
        await waitPromise3;

        // Case 4: Foreground tab switched to background mid-frame (rAF never fires) resolves via 100ms safety timer.
        globalThis.document.hidden = false;
        foundEl = null;
        selectorCalls = 0;
        cancelledIds = [];
        scheduledRafs.clear();
        const ac4 = new AbortController();
        const waitPromise4 = ReactUtils.waitReactPropsToSet(
          "#stalled-raf-target",
          "reactFiber",
          { check: () => true, set: () => {} },
          { signal: ac4.signal, timeoutMs: 2000, intervalMs: 50 }
        );
        foundEl = fakeEl;
        observerCallback([]);
        assert.equal(scheduledRafs.size, 1);
        await new Promise((r) => setTimeout(r, 130));
        assert.equal(cancelledIds.length, 1, "safety timer should cancel stalled rAF");
        assert.equal(selectorCalls >= 3, true);
        ac4.abort();
        await waitPromise4;
      } finally {
        globalThis.document.hidden = prevHidden;
      }
    } finally {
      globalThis.MutationObserver = prevMO;
      globalThis.requestAnimationFrame = prevRAF;
      globalThis.cancelAnimationFrame = prevCancelRAF;
      DOMUtils.selector = prevSelector;
    }
  });
});

describe("Batch 6: Dead-code removal, search hardening, and m-main/share runtime & URL safety", () => {
  it("confirms removed dead methods are absent and DouYinSearch escapes quotes, backslashes, and newlines at runtime", async () => {
    assert.equal("liveMessage" in DouYinHook, false);
    assert.equal("hookUserNoLoginResponse" in DouYinNetWorkHook, false);
    assert.equal("unlockImageQuality" in DouYinLive, false);
    assert.equal("registerFeatureLifecycle" in DouYinVideoFilter, false);

    setTestLocation("https://www.douyin.com/search/test");
    const prevWaitNode = DOMUtils.waitNode;
    try {
      await withMiniDocument(async (doc) => {
        const card = new MiniDomElement("div", { id: "relatedVideoCard" });
        card.className = 'card"bad\\cls\nnext';
        doc.body.appendChild(card);
        DOMUtils.waitNode = () => Promise.resolve(card);
        const cleanup = DouYinSearch.mobileMode();
        await Promise.resolve();
        const styles = doc.head.querySelectorAll("style");
        const cssText = styles.map((s) => s.innerHTML || s.textContent || "").join("\n");
        assert.equal(cssText.includes('#relatedVideoCard[class="card\\"bad\\\\cls\\a next"]'), true);
        runCleanupList(cleanup);
      });
    } finally {
      DOMUtils.waitNode = prevWaitNode;
      setTestLocation("https://www.douyin.com/?recommend=1");
    }
  });

  it("restores previous inline width when DouYinSearchBlock.resizeSearchFilterBar cleans up and ignores non-DIV siblings", async () => {
    setTestLocation("https://www.douyin.com/search/test");
    const prevWidth = DOMUtils.width;
    const prevCss = DOMUtils.css;
    DOMUtils.width = () => 640;
    DOMUtils.css = (el, prop, val) => {
      el.style[prop] = val;
    };
    try {
      await withMiniDocument(async (doc) => {
        const area = new MiniDomElement("div", { id: "search-content-area" });
        const filterBar = new MiniDomElement("div", { id: "search-filter" });
        filterBar.style.width = "320px";
        const resultContainer = new MiniDomElement("div", { id: "search-result-container" });
        area.append(filterBar, resultContainer);
        doc.body.appendChild(area);

        const cleanup = DouYinSearchBlock.resizeSearchFilterBar();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(filterBar.style.width, "640px");
        cleanup();
        assert.equal(filterBar.style.width, "320px");

        // Non-DIV previous sibling (e.g., <section>) must NOT have its width overwritten.
        area.clearChildren();
        const nonDivSibling = new MiniDomElement("section");
        nonDivSibling.style.width = "200px";
        area.append(nonDivSibling, resultContainer);
        const cleanup2 = DouYinSearchBlock.resizeSearchFilterBar();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(nonDivSibling.style.width, "200px");
        cleanup2();
      });
    } finally {
      DOMUtils.width = prevWidth;
      DOMUtils.css = prevCss;
      setTestLocation("https://www.douyin.com/?recommend=1");
    }
  });

  it("manages m-main/share CSS via mDouYinFeatureRuntime and guards fiber props + productionUrl safety", () => {
    const shareFiles = [
      "m-main/share/challenge/MDouYinShareChallenge.ts",
      "m-main/share/music/MDouYinShareMusic.ts",
      "m-main/share/note/MDouYinShareNote.ts",
      "m-main/share/user/MDouYinShareUser.ts",
      "m-main/share/video/MDouYinShareVideo.ts",
    ];
    for (const rel of shareFiles) {
      const content = fs.readFileSync(path.join(srcRootDir, rel), "utf8");
      assert.equal(/init\(\)\s*\{\s*addStyle\(/.test(content), false, `${rel} should not call bare addStyle in init()`);
      assert.equal(content.includes('"@whitesev/domutils"'), false, `${rel} should import DOMUtils from @/env`);
    }

    const prevOn = DOMUtils.on;
    const prevGetReact = utils.getReactInstance;
    const prevOpen = window.open;
    const prevQmsgError = Qmsg.error;

    const handlers = new Map();
    const opened = [];
    const errors = [];
    let currentFiber = null;

    DOMUtils.on = (_target, _event, selector, cb) => {
      handlers.set(Array.isArray(selector) ? selector.join(",") : selector, cb);
      return { off() {} };
    };
    utils.getReactInstance = () => ({ reactFiber: currentFiber });
    window.open = (url, target, features) => {
      opened.push({ url, target, features });
      return null;
    };
    Qmsg.error = (msg) => {
      errors.push(String(msg));
    };

    try {
      setTestLocation("https://www.iesdouyin.com/share/user/123");
      const fakeEvent = new Event("click");
      const fakeClick = new MiniDomElement("div");

      // Challenge: missing listData does not throw; valid item opens with noopener,noreferrer.
      const cChallenge = MDouYinShareChallenge.coverVideoCard();
      const challengeCb = handlers.get("#pagelet-worklist li.item");
      currentFiber = { index: 5, return: { return: { return: { memoizedProps: { listData: [] } } } } };
      assert.doesNotThrow(() => challengeCb(fakeEvent, fakeClick));
      assert.equal(opened.length, 0);
      currentFiber = {
        index: 0,
        return: { return: { return: { memoizedProps: { listData: [{ aweme_id: "777" }] } } } },
      };
      challengeCb(fakeEvent, fakeClick);
      assert.deepEqual(opened.at(-1), {
        url: "https://www.douyin.com/video/777",
        target: "_blank",
        features: "noopener,noreferrer",
      });
      runCleanupList(cChallenge);

      // Note: missing hashtagId/sec_uid/musicId/awemeId never throws.
      const cNoteUser = MDouYinShareNote.coverUser();
      const cNoteTag = MDouYinShareNote.coverHashTag();
      const cNoteMusic = MDouYinShareNote.coverMusic();
      const cNoteRec = MDouYinShareNote.coverRecommend();
      const cNoteExciting = MDouYinShareNote.coverExcitingGraphicsAndText();
      currentFiber = { index: 0, return: { memoizedProps: {} } };
      assert.doesNotThrow(() => handlers.get(".message-con__top")(fakeEvent, fakeClick));
      assert.doesNotThrow(() =>
        handlers.get(".message-con__content__body .message-con__content__body-text")(fakeEvent, fakeClick)
      );
      assert.doesNotThrow(() => handlers.get(".message-con__footer")(fakeEvent, fakeClick));
      assert.doesNotThrow(() => handlers.get("#masonry .card")(fakeEvent, fakeClick));
      assert.doesNotThrow(() => handlers.get(".container .related-list-con .related-note-item")(fakeEvent, fakeClick));
      runCleanupList([cNoteUser, cNoteTag, cNoteMusic, cNoteRec, cNoteExciting]);

      // Music & Video runtime handler checks
      const cMusic = MDouYinShareMusic.coverVideoCard();
      const musicCb = handlers.get("#pagelet-worklist li.item");
      currentFiber = {
        index: 0,
        return: { return: { return: { memoizedProps: { listData: [{ aweme_id: "909" }] } } } },
      };
      musicCb(fakeEvent, fakeClick);
      assert.deepEqual(opened.at(-1), {
        url: "https://www.douyin.com/video/909",
        target: "_blank",
        features: "noopener,noreferrer",
      });
      runCleanupList(cMusic);

      const cVideoGlobal = MDouYinShareVideo.coverGlobalClick();
      const videoGlobalCb = handlers.get(".right-con,.footer,.mix-info");
      assert.doesNotThrow(() => videoGlobalCb(new Event("click")));
      runCleanupList(cVideoGlobal);

      // User: productionUrl rejects javascript:, blob:, data:, vbscript:; allows https: and root-relative /share/video/...
      const cUserPost = MDouYinShareUser.coverPostListContainer();
      const cUserPlaylet = MDouYinShareUser.coverPlayletList();
      const postCb = handlers.get(".post-list-container .user-post-cover");
      const playletCb = handlers.get(".user-playlet-list .playlet-item");

      opened.length = 0;
      for (const dangerous of [
        "javascript:alert(1)",
        "blob:https://www.douyin.com/1234",
        "data:text/html,<script>alert(1)</script>",
        "vbscript:msgbox(1)",
      ]) {
        currentFiber = { return: { memoizedProps: { productionUrl: dangerous } } };
        postCb(fakeEvent, fakeClick);
      }
      assert.equal(opened.length, 0);

      currentFiber = { return: { memoizedProps: { productionUrl: "/share/video/456" } } };
      postCb(fakeEvent, fakeClick);
      assert.deepEqual(opened.at(-1), {
        url: "https://www.iesdouyin.com/share/video/456",
        target: "_blank",
        features: "noopener,noreferrer",
      });

      currentFiber = { return: { memoizedProps: { productionUrl: "https://www.douyin.com/video/888" } } };
      postCb(fakeEvent, fakeClick);
      assert.deepEqual(opened.at(-1), {
        url: "https://www.douyin.com/video/888",
        target: "_blank",
        features: "noopener,noreferrer",
      });

      // Playlet out-of-bounds index guarded.
      currentFiber = { key: "k", index: 99, return: { return: { pendingProps: { playletList: [] } } } };
      assert.doesNotThrow(() => playletCb(fakeEvent, fakeClick));
      runCleanupList([cUserPost, cUserPlaylet]);

      // Runtime CSS registration & teardown check across all 5 m-main/share modules.
      MDouYinShareChallenge.init();
      MDouYinShareMusic.init();
      MDouYinShareNote.init();
      MDouYinShareUser.init();
      MDouYinShareVideo.init();
      const activeIds = mDouYinFeatureRuntime.getActiveIds();
      for (const expectedId of [
        "m-dy-share-challenge:css",
        "m-dy-share-music:css",
        "m-dy-share-note:css",
        "m-dy-share-user:css",
        "m-dy-share-video:css",
      ]) {
        assert.equal(activeIds.includes(expectedId), true, `${expectedId} should be mounted`);
      }
      mDouYinFeatureRuntime.dispose();
      assert.equal(mDouYinFeatureRuntime.getActiveIds().length, 0);
    } finally {
      DOMUtils.on = prevOn;
      utils.getReactInstance = prevGetReact;
      window.open = prevOpen;
      Qmsg.error = prevQmsgError;
      Panel.clear?.();
      setTestLocation("https://www.douyin.com/?recommend=1");
    }
  });

  it("targets only the user intro node in DouYinUserBlockInfo.blockIntro without hiding user-info, group chat, or UID", () => {
    withMiniDocument((doc) => {
      const styleEl = DouYinUserBlockInfo.blockIntro();
      const cssText = styleEl?.innerHTML || styleEl?.textContent || "";
      const selector = '[data-e2e="user-detail"] [data-e2e="user-info"] > div.t_m2gjO6';
      assert.equal(cssText.includes(selector), true);
      assert.equal(/\[data-e2e="user-info"\]\s*\{/.test(cssText), false);

      // Sample 1: profile with bio + group chat + UID
      const detail1 = new MiniDomElement("div", { "data-e2e": "user-detail" });
      const info1 = new MiniDomElement("div", { "data-e2e": "user-info" });
      const name1 = new MiniDomElement("div", { class: "REOLM3RC" });
      const stats1 = new MiniDomElement("div", { class: "CWN_di6c" });
      const meta1 = new MiniDomElement("p", { class: "XtXz7asc" });
      const intro1 = new MiniDomElement("div", { class: "t_m2gjO6" });
      intro1.appendChild(new MiniDomElement("div", { class: "Ae8QdcOg" }));
      const group1 = new MiniDomElement("div", { class: "QJMcSq9T NtWWWbnJ" });
      const uid1 = new MiniDomElement("p", { class: "gm-user-uid" });
      info1.append(name1, stats1, meta1, intro1, group1, uid1);
      detail1.appendChild(info1);
      doc.body.appendChild(detail1);

      const hits1 = doc.querySelectorAll(selector);
      assert.deepEqual(hits1, [intro1]);
      assert.equal(info1.matches(selector), false);
      assert.equal(group1.matches(selector), false);
      assert.equal(uid1.matches(selector), false);

      // Sample 2: /user/self without bio (group chat sits immediately after meta <p>)
      doc.body.clearChildren();
      const detail2 = new MiniDomElement("div", { "data-e2e": "user-detail" });
      const info2 = new MiniDomElement("div", { "data-e2e": "user-info" });
      const name2 = new MiniDomElement("div", { class: "REOLM3RC" });
      const stats2 = new MiniDomElement("div", { class: "CWN_di6c" });
      const meta2 = new MiniDomElement("p", { class: "XtXz7asc" });
      const group2 = new MiniDomElement("div", { class: "QJMcSq9T NtWWWbnJ" });
      const uid2 = new MiniDomElement("p", { class: "gm-user-uid" });
      info2.append(name2, stats2, meta2, group2, uid2);
      detail2.appendChild(info2);
      doc.body.appendChild(detail2);

      assert.equal(doc.querySelectorAll(selector).length, 0);

      runCleanupList(styleEl);
      assert.equal(doc.head.querySelectorAll("style").includes(styleEl), false);
    });
  });

  it("closes expanded live chatroom for both legacy .chatroom_close and new .KH9DQgyz while skipping hidden chatroom or fold button", async () => {
    setTestLocation("https://live.douyin.com/436890599494");
    const prevGetReact = utils.getReactInstance;
    const prevGetComputedStyle = window.getComputedStyle;
    const reactFiberMap = new WeakMap();
    const computedDisplayMap = new WeakMap();
    utils.getReactInstance = ($el) => ({ reactFiber: reactFiberMap.get($el) });
    window.getComputedStyle = ($el) => ({ display: computedDisplayMap.get($el) ?? "flex" });

    try {
      await withMiniDocument(async (doc) => {
        // Case 1: New live chatroom close button `.KH9DQgyz` when `#chatroom` is expanded
        const chatroom1 = new MiniDomElement("div", { id: "chatroom" });
        chatroom1.getBoundingClientRect = () => ({ width: 320, height: 600 });
        computedDisplayMap.set(chatroom1, "flex");
        const newCloseBtn = new MiniDomElement("div", { class: "KH9DQgyz" });
        let newCloseClicks = 0;
        newCloseBtn.click = () => {
          newCloseClicks++;
        };
        reactFiberMap.set(newCloseBtn, { memoizedProps: { onClick: () => {} } });
        chatroom1.appendChild(newCloseBtn);
        doc.body.appendChild(chatroom1);

        const ac1 = new AbortController();
        DouYinLive.autoCloseChatRoom(ac1.signal);
        await new Promise((r) => setTimeout(r, 25));
        ac1.abort();
        assert.equal(newCloseClicks, 1);

        // Case 2: Legacy `.chatroom_close` when `#chatroom` is expanded
        doc.body.clearChildren();
        const chatroom2 = new MiniDomElement("div", { id: "chatroom" });
        chatroom2.getBoundingClientRect = () => ({ width: 320, height: 600 });
        computedDisplayMap.set(chatroom2, "flex");
        const legacyCloseBtn = new MiniDomElement("div", { class: "chatroom_close" });
        let legacyClicks = 0;
        legacyCloseBtn.click = () => {
          legacyClicks++;
        };
        reactFiberMap.set(legacyCloseBtn, { memoizedProps: { onClick: () => {} } });
        chatroom2.appendChild(legacyCloseBtn);
        doc.body.appendChild(chatroom2);

        const ac2 = new AbortController();
        DouYinLive.autoCloseChatRoom(ac2.signal);
        await new Promise((r) => setTimeout(r, 25));
        ac2.abort();
        assert.equal(legacyClicks, 1);

        // Case 3: Collapsed `#chatroom` (`display: none`, width 0) + external expand button `.chat_room_fold` -> must NOT click either
        doc.body.clearChildren();
        const chatroom3 = new MiniDomElement("div", { id: "chatroom" });
        chatroom3.getBoundingClientRect = () => ({ width: 0, height: 0 });
        computedDisplayMap.set(chatroom3, "none");
        const hiddenCloseBtn = new MiniDomElement("div", { class: "KH9DQgyz" });
        let hiddenCloseClicks = 0;
        hiddenCloseBtn.click = () => {
          hiddenCloseClicks++;
        };
        reactFiberMap.set(hiddenCloseBtn, { memoizedProps: { onClick: () => {} } });
        chatroom3.appendChild(hiddenCloseBtn);

        const roomInfoBar = new MiniDomElement("div", { id: "room_info_bar" });
        const foldBtn = new MiniDomElement("div", { class: "I0a9b2xl chat_room_fold" });
        let foldClicks = 0;
        foldBtn.click = () => {
          foldClicks++;
        };
        reactFiberMap.set(foldBtn, { memoizedProps: { onClick: () => {} } });
        roomInfoBar.appendChild(foldBtn);
        doc.body.append(chatroom3, roomInfoBar);

        const ac3 = new AbortController();
        DouYinLive.autoCloseChatRoom(ac3.signal);
        await new Promise((r) => setTimeout(r, 25));
        ac3.abort();
        assert.equal(hiddenCloseClicks, 0);
        assert.equal(foldClicks, 0);
      });
    } finally {
      utils.getReactInstance = prevGetReact;
      window.getComputedStyle = prevGetComputedStyle;
      setTestLocation("https://www.douyin.com/?recommend=1");
    }
  });
});
