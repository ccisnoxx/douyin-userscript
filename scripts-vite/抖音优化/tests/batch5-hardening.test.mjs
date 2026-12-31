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
let DouYinUtils;
let buildParseInfoDialogHTML;
let DouYinLivePlayer;
let DouYinUser;
let FilterRuleRepository;
let validateImportRules;
let isFunctionHandlerRule;
let applyImportedFunctionRulePolicy;
let preserveNonFormRuleOptionFields;
let DouYinVideoFilterState;
let DouYinElementUtil;
let DyChat;
let DouYinVideoMobileMode;
let DouYinRecommend;
let DouYinLive;
let DouYinLiveDanmaku;
let DouYinLiveMessageFilter;
let DouYinLiveMessage;
let DouYinHook;
let DouYinNetWorkHook;
let ApiConfig;
let DouYinShortCut;
let DouYinLiveShortCut;
let DouYinVideoPlayerShortCut;
let showCompleteLikeCommentCollectShareCount;
let createFeatureRuntime;
let douYinFeatureRuntime;
let douYinPlayerRuntime;
let DouYinRouter;
let DouYinMutationScheduler;
let DOMUtils;
let httpx;
let pops;
let utils;
let Panel;
let ReactUtils;
let Qmsg;
let unsafeWindow;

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
    return this.#children.filter((n) => n.nodeType === 1);
  }

  get textContent() {
    if (this._text !== undefined) {
      return this._text;
    }
    return this.#children.map((n) => n.textContent ?? "").join("");
  }

  set textContent(value) {
    this.#children = [];
    this._text = String(value);
  }

  appendChild(child) {
    this._text = undefined;
    child.parentNode = this;
    child.parentElement = this;
    this.#children.push(child);
    return child;
  }

  remove() {
    if (this.#parent) {
      const idx = this.#parent.#children.indexOf(this);
      if (idx >= 0) this.#parent.#children.splice(idx, 1);
      this.#parent = null;
    }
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

  dispatchEvent() {
    return true;
  }

  matches(selector) {
    return selector
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        if (part === "*") return true;
        if (part.startsWith("#")) return this.id === part.slice(1);
        if (part.startsWith(".")) {
          const cls = part.slice(1);
          return this.className.split(/\s+/).includes(cls);
        }
        const attrMatch = part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (attrMatch) {
          const [, name, expected] = attrMatch;
          if (!this.#attrs.has(name)) return false;
          return expected === undefined || this.#attrs.get(name) === expected;
        }
        return this.#tagName === part.toUpperCase();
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
  ({ DouYinUtils } = await runtime.load("/src/utils/DouYinUtils.ts"));
  ({ buildParseInfoDialogHTML } = await runtime.load("/src/main/video/player/DouYinVideoPlayerDownloader.ts"));
  ({ DouYinLivePlayer } = await runtime.load("/src/main/live/player/DouYinLivePlayer.ts"));
  ({ DouYinUser } = await runtime.load("/src/main/user/DouYinUser.ts"));
  ({ FilterRuleRepository, validateImportRules, isFunctionHandlerRule, applyImportedFunctionRulePolicy } =
    await runtime.load("/src/main/video/filter/FilterRuleRepository.ts"));
  ({ preserveNonFormRuleOptionFields } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts"));
  ({ DouYinVideoFilterState } = await runtime.load("/src/main/video/filter/DouYinVideoFilterState.ts"));
  ({ DouYinElementUtil } = await runtime.load("/src/utils/DouYinElementUtil.ts"));
  ({ DyChat } = await runtime.load("/src/main/chat/DyChat.ts"));
  ({ DouYinVideoMobileMode } = await runtime.load("/src/main/video/player/DouYinVideoMobileMode.ts"));
  ({ DouYinRecommend } = await runtime.load("/src/main/recommend/DouYinRecommend.ts"));
  ({ DouYinLive } = await runtime.load("/src/main/live/DouYinLive.ts"));
  ({ DouYinLiveDanmaku } = await runtime.load("/src/main/live/DouYinLiveDanmaku.ts"));
  ({ DouYinLiveMessageFilter } = await runtime.load("/src/main/live/DouYinLiveMessageFilter.ts"));
  ({ DouYinLiveMessage } = await runtime.load("/src/main/live/DouYinLiveMessage.ts"));
  ({ DouYinHook } = await runtime.load("/src/hook/DouYinHook.ts"));
  ({ DouYinNetWorkHook } = await runtime.load("/src/hook/DouYinNetWorkHook.ts"));
  ({ ApiConfig } = await runtime.load("/src/api/ApiConfig.ts"));
  ({ DouYinShortCut } = await runtime.load("/src/main/DouYinShortCut.ts"));
  ({ DouYinLiveShortCut } = await runtime.load("/src/main/live/DouYinLiveShortCut.ts"));
  ({ DouYinVideoPlayerShortCut } = await runtime.load("/src/main/video/player/DouYinVideoPlayerShortCut.ts"));
  ({ showCompleteLikeCommentCollectShareCount } = await runtime.load(
    "/src/main/video/player/DouYinVideoPlayerCounts.ts"
  ));
  ({ createFeatureRuntime, douYinFeatureRuntime } = await runtime.load("/src/runtime/FeatureRuntime.ts"));
  ({ douYinPlayerRuntime } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts"));
  ({ DouYinRouter } = await runtime.load("/src/router/DouYinRouter.ts"));
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ DOMUtils, httpx, pops, utils } = await runtime.load("/src/env.ts"));
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
  ({ ReactUtils } = await runtime.load("/../../script-components/components/src/utils/ReactUtils.ts"));
  ({ unsafeWindow } = await runtime.load("ViteGM"));
  const qmsgModule = await import("qmsg");
  Qmsg = qmsgModule.default ?? qmsgModule;
});

after(async () => {
  douYinFeatureRuntime?.dispose();
  await runtime?.close();
});

describe("Batch 5 Step 1: DOM XSS escaping, URL sanitization, orientation fallback & UID safety", () => {
  it("escapes untrusted metadata and blocks dangerous URL schemes including opaque-origin blob URLs", () => {
    assert.equal(DouYinUtils.sanitizeHttpUrl("blob:javascript:alert(1)"), "");
    assert.equal(DouYinUtils.sanitizeHttpUrl("blob:null/1234"), "");
    assert.equal(DouYinUtils.sanitizeHttpUrl("blob:data:text/html,<svg>"), "");
    assert.equal(DouYinUtils.sanitizeHttpUrl("javascript:alert(1)"), "");
    assert.equal(
      DouYinUtils.sanitizeHttpUrl("blob:https://live.douyin.com/550e8400"),
      "blob:https://live.douyin.com/550e8400"
    );

    const html = buildParseInfoDialogHTML({
      isFromNetWork: true,
      videoInfo: {
        author: `<img src=x onerror=alert(1)>`,
        desc: `文案" onclick="alert(2) & <script>x</script>`,
      },
      videoDownloadInfo: {
        fileName: `demo"onmouseover="x`,
        urlInfoList: [
          {
            width: 1920,
            height: 1080,
            fps: 60,
            format: `mp4" data-x="1`,
            isH265: 1,
            dataSize: 1024,
            url: `javascript:alert(1)`,
            backUrl: [`https://cdn.example.com/v.mp4?a=1&b=2`, `data:text/html,<svg onload=alert(1)>`, `blob:null/bad`],
          },
        ],
      },
      musicDownloadInfo: {
        fileName: "song",
        urlInfoList: [
          {
            album: `<b>专辑</b>`,
            author: `<i>歌手</i>`,
            title: `<svg onload=alert(3)>`,
            duration: 90,
            url: `//music.example.com/a.mp3?x=1&y=2`,
            backUrl: [`javascript:void(0)`],
          },
        ],
      },
      pictureDownloadInfo: {
        fileName: "pic",
        urlInfoList: [
          {
            width: 800,
            height: 600,
            url: `javascript:alert(4)`,
          },
        ],
      },
    });

    assert.equal(html.includes("<img src=x"), false);
    assert.equal(html.includes("<script>"), false);
    assert.equal(html.includes("<svg onload"), false);
    assert.equal(html.includes("javascript:"), false);
    assert.equal(html.includes("data:text/html"), false);
    assert.equal(html.includes("blob:null"), false);
    assert.equal(html.includes("&lt;img src=x onerror=alert(1)&gt;"), true);
    assert.equal(html.includes("https://cdn.example.com/v.mp4?a=1&amp;b=2"), true);
    assert.equal(html.includes("https://music.example.com/a.mp3?x=1&amp;y=2"), true);

    const liveHtml = DouYinLivePlayer.buildParseDialogHTML({
      version: `<img src=x onerror=alert(9)>`,
      src: `blob:javascript:alert(10)`,
      baseConfig: {
        abr: {
          bitrate: 4000,
          urls: {
            4000: `https://live.example.com/stream.flv?a=1&b=2`,
            "<b>hd</b>": `data:text/html,boom`,
          },
        },
      },
    });
    assert.equal(liveHtml.includes("<img src=x"), false);
    assert.equal(liveHtml.includes("javascript:"), false);
    assert.equal(liveHtml.includes("data:text/html"), false);
    assert.equal(liveHtml.includes("&lt;b&gt;hd&lt;/b&gt;"), true);
    assert.equal(liveHtml.includes('rel="noopener noreferrer"'), true);

    const livePlayerSource = fs.readFileSync(path.join(srcRootDir, "main/live/player/DouYinLivePlayer.ts"), "utf8");
    assert.equal(livePlayerSource.includes("88wv"), false, "width unit typo 88wv must be fixed to 88vw");
    assert.equal(livePlayerSource.includes("88vw"), true);
  });

  it("handles missing screen.orientation safely in isVerticalScreen() and renders UID via textContent", () => {
    const originalScreen = globalThis.screen;
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    try {
      Object.defineProperty(globalThis, "screen", { value: {}, configurable: true });
      Object.defineProperty(window, "innerWidth", { value: 400, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
      assert.equal(DouYinUtils.isVerticalScreen(), true);

      Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: 700, configurable: true });
      assert.equal(DouYinUtils.isVerticalScreen(), false);
    } finally {
      Object.defineProperty(globalThis, "screen", { value: originalScreen, configurable: true });
      Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: originalInnerHeight, configurable: true });
    }

    const originalWaitReact = ReactUtils.waitReactPropsToSet;
    const originalCreateElement = DOMUtils.createElement;
    const originalDocCreateElement = document.createElement;
    const originalDOMOn = DOMUtils.on;
    const originalDOMRemove = DOMUtils.remove;
    const originalHref = globalThis.location.href;

    globalThis.location.href = "https://www.douyin.com/user/MS4wLjABAAAA";
    DouYinRouter.refreshSnapshot(globalThis.location.href);

    const target = new MockMiniElement("div");
    let clickOffCalls = 0;
    ReactUtils.waitReactPropsToSet = (_selector, _prop, option) => {
      option.set(
        {
          return: {
            memoizedProps: {
              userInfo: { uid: `<img src=x onerror=alert(1)>12345` },
            },
          },
        },
        target
      );
    };
    DOMUtils.createElement = (tag, props = {}) => {
      assert.equal("innerHTML" in props, false, "DouYinUser must not pass innerHTML when creating UID node");
      return new MockMiniElement(tag, { class: props.className ?? "" });
    };
    document.createElement = (tag) => new MockMiniElement(tag);
    DOMUtils.on = () => ({
      off() {
        clickOffCalls++;
      },
    });
    DOMUtils.remove = () => {};

    try {
      const cleanup = DouYinUser.addShowUserUID();
      const descendants = target.querySelectorAll("*");
      assert.equal(
        descendants.some((el) => el.tagName === "IMG"),
        false
      );
      assert.equal(target.textContent, "UID：<img src=x onerror=alert(1)>12345");
      cleanup();
      assert.equal(clickOffCalls, 1, "cleanup must unregister UID click listener");
    } finally {
      ReactUtils.waitReactPropsToSet = originalWaitReact;
      DOMUtils.createElement = originalCreateElement;
      document.createElement = originalDocCreateElement;
      DOMUtils.on = originalDOMOn;
      DOMUtils.remove = originalDOMRemove;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });
});

describe("Batch 5 Step 2: Filter import security, 3-button dialog, network finally, edit fidelity & state bounds", () => {
  it("rejects empty scope, empty ruleValue, and duplicate batch uuids, and disables enabled function rules under safe policy", () => {
    const fnRule = {
      uuid: "fn-1",
      enable: true,
      name: "外部脚本",
      data: { scope: ["all"], ruleName: "desc", isFunctionHandler: true, ruleValue: "return true;", remarks: "" },
    };
    const dynFnRule = {
      uuid: "fn-dyn",
      enable: true,
      name: "动态脚本",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "广告", remarks: "" },
      dynamicData: [{ ruleName: "nickname", isFunctionHandler: true, ruleValue: "return false;", remarks: "" }],
    };
    const declarativeRule = {
      uuid: "dec-1",
      enable: true,
      name: "普通规则",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "推广", remarks: "" },
    };

    const { validRules, skippedRules } = validateImportRules([
      {
        uuid: "empty-scope",
        enable: true,
        name: "无作用域",
        data: { scope: [], ruleName: "desc", ruleValue: "a", remarks: "" },
      },
      {
        uuid: "empty-val",
        enable: true,
        name: "空正则",
        data: { scope: ["all"], ruleName: "desc", ruleValue: "   ", remarks: "" },
      },
      {
        uuid: "empty-dyn-val",
        enable: true,
        name: "动态空值",
        data: { scope: ["all"], ruleName: "desc", ruleValue: "ok", remarks: "" },
        dynamicData: [{ ruleName: "nickname", ruleValue: "", remarks: "" }],
      },
      fnRule,
      { ...fnRule, name: "同批重复UUID" },
      dynFnRule,
      declarativeRule,
    ]);

    assert.deepEqual(
      validRules.map((r) => r.uuid),
      ["fn-1", "fn-dyn", "dec-1"]
    );
    assert.equal(skippedRules.length, 4);
    assert.equal(
      skippedRules.some((s) => s.reason.includes("uuid 重复")),
      true
    );

    assert.equal(isFunctionHandlerRule(fnRule), true);
    assert.equal(isFunctionHandlerRule(dynFnRule), true);
    assert.equal(isFunctionHandlerRule(declarativeRule), false);

    const disabledBatch = applyImportedFunctionRulePolicy(validRules, "disable");
    assert.equal(disabledBatch[0].enable, false);
    assert.equal(disabledBatch[1].enable, false);
    assert.equal(disabledBatch[2].enable, true);
    assert.equal(fnRule.enable, true, "policy transform must not mutate source rule object");
  });

  it("enforces 3-button confirm semantics, settles on pops:before-destory, and closes $loading on network error", async () => {
    const originalAlert = pops.alert;
    const originalConfirm = pops.confirm;
    const originalPrompt = pops.prompt;
    const originalDOMOn = DOMUtils.on;
    const originalHttpxGet = httpx.get;
    const originalLoading = Qmsg.loading;
    const originalError = Qmsg.error;
    const originalInfo = Qmsg.info;
    const originalSuccess = Qmsg.success;

    const repo = new FilterRuleRepository();
    let storedRules = [];
    repo.getAllRule = () => [...storedRules];
    repo.setAllRule = (next) => {
      storedRules = [...next];
    };

    const listeners = new Map();
    let lastConfirmConfig = null;
    let lastConfirmDestroyHook = null;
    let lastPromptOk = null;
    let loadingCloseCount = 0;

    DOMUtils.on = (el, eventName, cb) => {
      listeners.set(el, { eventName, cb });
      return { off() {} };
    };
    Qmsg.loading = () => ({
      close() {
        loadingCloseCount++;
      },
    });
    Qmsg.error = () => {};
    Qmsg.info = () => {};
    Qmsg.success = () => {};

    const createImportDialog = () => {
      const $local = new MockMiniElement("button", { "data-mode": "local" });
      const $network = new MockMiniElement("button", { "data-mode": "network" });
      const $clipboard = new MockMiniElement("button", { "data-mode": "clipboard" });
      return {
        close() {},
        $shadowRoot: {
          querySelector(sel) {
            if (sel.includes("local")) return $local;
            if (sel.includes("network")) return $network;
            if (sel.includes("clipboard")) return $clipboard;
            return null;
          },
        },
        buttons: { $local, $network, $clipboard },
      };
    };

    const runNetworkImport = async (confirmAction, responseImpl) => {
      listeners.clear();
      lastConfirmConfig = null;
      lastConfirmDestroyHook = null;
      lastPromptOk = null;
      const dialog = createImportDialog();
      pops.alert = () => dialog;
      pops.prompt = (cfg) => {
        lastPromptOk = cfg.btn.ok.callback;
        return {
          $shadowRoot: {
            querySelector() {
              return new MockMiniElement("input");
            },
          },
        };
      };
      pops.confirm = (cfg) => {
        lastConfirmConfig = cfg;
        const emitterHandlers = new Map();
        const inst = {
          emitter: {
            on(evt, fn) {
              emitterHandlers.set(evt, fn);
            },
          },
        };
        queueMicrotask(() => {
          if (confirmAction === "destroy") {
            lastConfirmDestroyHook = emitterHandlers.get("pops:before-destory");
            lastConfirmDestroyHook?.();
          } else {
            cfg.btn[confirmAction].callback({ close() {} });
          }
        });
        return inst;
      };
      httpx.get = responseImpl;

      repo.importRules();
      const networkHandler = listeners.get(dialog.buttons.$network).cb;
      networkHandler(new Event("click", { cancelable: true }));
      assert.equal(typeof lastPromptOk, "function");
      await lastPromptOk({ text: "https://example.com/rules.json", close() {} });
    };

    const payloadJson = JSON.stringify([
      {
        uuid: "imported-fn",
        enable: true,
        name: "外部脚本<img src=x>",
        data: { scope: ["all"], ruleName: "desc", isFunctionHandler: true, ruleValue: "return true;", remarks: "" },
      },
    ]);

    try {
      // 1) Network rejection must still close $loading in finally
      loadingCloseCount = 0;
      await runNetworkImport("cancel", async () => {
        throw new Error("connection refused");
      });
      assert.equal(loadingCloseCount, 1, "$loading.close() must run in finally when httpx.get rejects");

      // 2) Cancel button must cancel import (not enable function rules!), and mask toClose must be false
      storedRules = [];
      await runNetworkImport("cancel", async () => ({ status: true, data: { responseText: payloadJson } }));
      assert.equal(lastConfirmConfig.mask.clickEvent.toClose, false);
      assert.equal(lastConfirmConfig.btn.other.enable, true);
      assert.equal(lastConfirmConfig.btn.other.type, "danger");
      assert.equal(
        lastConfirmConfig.content.text.includes("<img src=x>"),
        false,
        "rule name in confirm must be escaped"
      );
      assert.equal(storedRules.length, 0, "clicking cancel must NOT import rules");

      // 3) External destruction via pops:before-destory must settle Promise as cancel without hanging
      storedRules = [];
      await runNetworkImport("destroy", async () => ({ status: true, data: { responseText: payloadJson } }));
      assert.equal(typeof lastConfirmDestroyHook, "function");
      assert.equal(storedRules.length, 0);

      // 4) Default ok button imports function rule disabled
      storedRules = [];
      await runNetworkImport("ok", async () => ({ status: true, data: { responseText: payloadJson } }));
      assert.equal(storedRules.length, 1);
      assert.equal(storedRules[0].enable, false);

      // 5) Explicit danger other button imports function rule enabled
      storedRules = [];
      await runNetworkImport("other", async () => ({ status: true, data: { responseText: payloadJson } }));
      assert.equal(storedRules.length, 1);
      assert.equal(storedRules[0].enable, true);
    } finally {
      pops.alert = originalAlert;
      pops.confirm = originalConfirm;
      pops.prompt = originalPrompt;
      DOMUtils.on = originalDOMOn;
      httpx.get = originalHttpxGet;
      Qmsg.loading = originalLoading;
      Qmsg.error = originalError;
      Qmsg.info = originalInfo;
      Qmsg.success = originalSuccess;
    }
  });

  it("preserves matchMode & requiredFields on edit and bounds/deduplicates onlyShowFilteredVideo state", () => {
    const edited = { ruleName: ["desc"], ruleValue: "广告", remarks: "" };
    preserveNonFormRuleOptionFields(edited, {
      matchMode: "includes",
      requiredFields: ["desc", "nickname"],
    });
    assert.equal(edited.matchMode, "includes");
    assert.deepEqual(edited.requiredFields, ["desc", "nickname"]);

    DouYinVideoFilterState.isFilterAwemeInfoListWithOnlyShowFilteredVideo.clear();
    const r1 = {
      uuid: "r1",
      enable: true,
      name: "r1",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "a", remarks: "" },
    };
    const r2 = {
      uuid: "r2",
      enable: true,
      name: "r2",
      data: { scope: ["all"], ruleName: "desc", ruleValue: "b", remarks: "" },
    };

    DouYinVideoFilterState.recordOnlyShowFilteredRule("id-1", r1, 2);
    DouYinVideoFilterState.recordOnlyShowFilteredRule("id-1", r1, 2);
    DouYinVideoFilterState.recordOnlyShowFilteredRule("id-1", r2, 2);
    assert.equal(DouYinVideoFilterState.isFilterAwemeInfoListWithOnlyShowFilteredVideo.get("id-1").length, 2);

    DouYinVideoFilterState.recordOnlyShowFilteredRule("id-2", r1, 2);
    DouYinVideoFilterState.recordOnlyShowFilteredRule("id-3", r1, 2);
    assert.equal(DouYinVideoFilterState.isFilterAwemeInfoListWithOnlyShowFilteredVideo.size(), 2);
    assert.equal(DouYinVideoFilterState.isFilterAwemeInfoListWithOnlyShowFilteredVideo.has("id-1"), false);
    assert.equal(DouYinVideoFilterState.isFilterAwemeInfoListWithOnlyShowFilteredVideo.has("id-2"), true);
    assert.equal(DouYinVideoFilterState.isFilterAwemeInfoListWithOnlyShowFilteredVideo.has("id-3"), true);

    const parseBtnSource = fs.readFileSync(
      path.join(srcRootDir, "main/video/filter/DouYinVideoFilterParseButton.ts"),
      "utf8"
    );
    assert.equal(/^\s*xg-icon \.xg-tips,/m.test(parseBtnSource), false, "must scope .xg-tips selector to parse button");
    assert.equal(parseBtnSource.includes("xg-icon.gm-video-filter-parse-btn .xg-tips"), true);
    assert.equal(parseBtnSource.includes('const sourceType = isFromNetWork ? "network" : "dom"'), true);
  });
});

describe("Batch 5 Step 3: watchFeedVideoListChange leak elimination & DyChat hardening", () => {
  it("registers watchFeedVideoListChange directly on DouYinMutationScheduler without infinite DOMUtils.waitAnyNode", () => {
    const originalWaitAnyNode = DOMUtils.waitAnyNode;
    const originalRegister = DouYinMutationScheduler.register;
    let waitAnyNodeCalls = 0;
    let registerCalls = 0;
    let unregisterCalls = 0;

    DOMUtils.waitAnyNode = () => {
      waitAnyNodeCalls++;
      return new Promise(() => {});
    };
    DouYinMutationScheduler.register = () => {
      registerCalls++;
      return () => {
        unregisterCalls++;
      };
    };

    try {
      const stop = DouYinElementUtil.watchFeedVideoListChange(() => {});
      assert.equal(waitAnyNodeCalls, 0, "must not call infinite DOMUtils.waitAnyNode");
      assert.equal(registerCalls, 1);
      stop();
      assert.equal(unregisterCalls, 1);
    } finally {
      DOMUtils.waitAnyNode = originalWaitAnyNode;
      DouYinMutationScheduler.register = originalRegister;
    }
  });

  it("handles undefined uid, new conversations, AbortSignal cancel, SPA leave from /chat, and zero-success failure", async () => {
    const execTimeKey = "dy-chat-autoKeepTheSparkAlive-latestRunTimeStamp";
    const userListKey = "dy-chat-autoKeepTheSparkAlive-userList";
    const originalHref = globalThis.location.href;
    const originalQuerySelector = document.querySelector;
    const originalQuerySelectorAll = document.querySelectorAll;
    const originalGetReact = utils.getReactInstance;
    const originalSimulateClick = DouYinUtils.simulateClick;
    const originalQmsgLoading = Qmsg.loading;
    const originalQmsgError = Qmsg.error;
    const originalQmsgInfo = Qmsg.info;
    const prevExecTime = Panel.getValue(execTimeKey);
    const prevUserList = Panel.getValue(userListKey);

    globalThis.location.href = "https://www.douyin.com/chat";
    DouYinRouter.refreshSnapshot(globalThis.location.href);
    Panel.setValue(execTimeKey, 0);
    Panel.setValue(userListKey, "10002");

    let loadingClosed = 0;
    const errors = [];
    Qmsg.loading = () => ({
      close() {
        loadingClosed++;
      },
      setHTML() {},
    });
    Qmsg.error = (msg) => errors.push(msg);
    Qmsg.info = () => {};

    const groupChatItem = new MockMiniElement("div", { "data-e2e": "conversation-item" });
    const newFriendItem = new MockMiniElement("div", { "data-e2e": "conversation-item" });
    const clickedItems = [];
    DouYinUtils.simulateClick = (el) => clickedItems.push(el);
    utils.getReactInstance = (el) => {
      if (el === groupChatItem) {
        return {
          reactFiber: {
            return: {
              memoizedProps: {
                conversation: { toParticipantUserId: undefined },
              },
            },
          },
        };
      }
      if (el === newFriendItem) {
        return {
          reactFiber: {
            return: {
              memoizedProps: {
                conversation: { toParticipantUserId: "10002", myLastVisibleMessage: undefined },
              },
            },
          },
        };
      }
      return {};
    };
    document.querySelector = (sel) => {
      if (sel.includes("conversation-item")) return newFriendItem;
      return null;
    };
    document.querySelectorAll = (sel) => {
      if (sel.includes("conversation-item")) return [groupChatItem, newFriendItem];
      return [];
    };

    try {
      await DyChat.autoKeepTheSparkAlive();
      assert.deepEqual(clickedItems, [newFriendItem], "new friend with undefined latestChatTime must be attempted");
      assert.equal(errors.includes("获取聊天窗口失败"), true);
      assert.ok(loadingClosed >= 1, "loading toast must always close in finally");
      assert.equal(Panel.getValue(execTimeKey), 0, "zero-success run must NOT lock out retries via execTimeKey");

      // Verify SPA route leave (wb_url_change away from /chat) immediately aborts the 60s waitNodeAbortable
      const origWinAdd = window.addEventListener;
      const origWinRemove = window.removeEventListener;
      const winListeners = new Map();
      window.addEventListener = (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      };
      window.removeEventListener = (type, fn) => {
        winListeners.get(type)?.delete(fn);
      };
      try {
        loadingClosed = 0;
        document.querySelector = () => null;
        const pendingLeave = DyChat.autoKeepTheSparkAlive();
        await Promise.resolve();
        globalThis.location.href = "https://www.douyin.com/?recommend=1";
        DouYinRouter.refreshSnapshot(globalThis.location.href);
        winListeners.get("wb_url_change")?.forEach((fn) => fn(new Event("wb_url_change")));
        await pendingLeave;
        assert.ok(loadingClosed >= 1, "leaving /chat must immediately close loading toast without waiting 60s");
        assert.equal(winListeners.get("wb_url_change")?.size ?? 0, 0, "route listener must be cleaned up on finish");
        assert.equal(Panel.getValue(execTimeKey), 0);
      } finally {
        window.addEventListener = origWinAdd;
        window.removeEventListener = origWinRemove;
      }

      // Verify AbortSignal immediately aborts while waiting on /chat
      globalThis.location.href = "https://www.douyin.com/chat";
      DouYinRouter.refreshSnapshot(globalThis.location.href);
      loadingClosed = 0;
      const controller = new AbortController();
      const pendingAbort = DyChat.autoKeepTheSparkAlive(controller.signal);
      await Promise.resolve();
      controller.abort();
      await pendingAbort;
      assert.ok(loadingClosed >= 1, "abort must immediately close loading toast");
      assert.equal(Panel.getValue(execTimeKey), 0);
    } finally {
      Panel.setValue(execTimeKey, prevExecTime);
      Panel.setValue(userListKey, prevUserList);
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
      document.querySelector = originalQuerySelector;
      document.querySelectorAll = originalQuerySelectorAll;
      utils.getReactInstance = originalGetReact;
      DouYinUtils.simulateClick = originalSimulateClick;
      Qmsg.loading = originalQmsgLoading;
      Qmsg.error = originalQmsgError;
      Qmsg.info = originalQmsgInfo;
    }
  });
});

describe("Batch 5 Step 4: Mobile progress bar AND contract, passive touch, real Space resume & delegated ended", () => {
  it("mounts repairVideoProgressBar only when both mobileMode and repairProgressBar are enabled and uses passive touch listeners", () => {
    const originalDOMOn = DOMUtils.on;
    const originalHref = globalThis.location.href;
    const prevMobile = Panel.getValue("mobileMode");
    const prevRepair = Panel.getValue("repairProgressBar");

    const touchOptions = [];
    DOMUtils.on = (_target, eventName, _selector, _cb, option) => {
      if (eventName === "touchstart" || eventName === "touchend") {
        touchOptions.push({ eventName, option });
      }
      return { off() {} };
    };

    try {
      globalThis.location.href = "https://www.douyin.com/?recommend=1";
      DouYinRouter.refreshSnapshot(globalThis.location.href);
      douYinFeatureRuntime.dispose();
      Panel.setValue("mobileMode", true);
      Panel.setValue("repairProgressBar", false);

      DouYinVideoMobileMode.init();
      douYinFeatureRuntime.start({ route: DouYinRouter.getSnapshot() });

      let diag = douYinFeatureRuntime.getDiagnostics().find((d) => d.id === "dy-video-mobile-repair-progress-bar");
      assert.equal(diag?.active, false, "must stay inactive when repairProgressBar is false");
      assert.equal(touchOptions.length, 0);

      Panel.setValue("repairProgressBar", true);
      diag = douYinFeatureRuntime.getDiagnostics().find((d) => d.id === "dy-video-mobile-repair-progress-bar");
      assert.equal(diag?.active, true, "must activate once both mobileMode and repairProgressBar are true");
      assert.equal(touchOptions.length, 2);
      assert.equal(
        touchOptions.every((item) => item.option?.capture === true && item.option?.passive === true),
        true,
        "touchstart and touchend must be passive: true"
      );
    } finally {
      douYinFeatureRuntime.dispose();
      Panel.setValue("mobileMode", prevMobile);
      Panel.setValue("repairProgressBar", prevRepair);
      DOMUtils.on = originalDOMOn;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });

  it("keeps Space resume active after pressing a non-Space key in pauseVideo, and scopes live detection to active container", async () => {
    const originalHref = globalThis.location.href;
    const originalQuery = document.querySelector;
    const originalDOMOn = DOMUtils.on;

    const originalIgnore = DouYinUtils.isIgnoreKeyboardTarget;

    globalThis.location.href = "https://www.douyin.com/?recommend=1";
    DouYinRouter.refreshSnapshot(globalThis.location.href);
    DouYinUtils.isIgnoreKeyboardTarget = () => false;

    const mockVideo = new MockMiniElement("video");
    mockVideo.paused = true;
    let playCount = 0;
    mockVideo.play = () => {
      playCount++;
      mockVideo.paused = false;
    };
    mockVideo.pause = () => {
      mockVideo.paused = true;
    };

    let keydownHandler = null;
    let keydownOption = null;
    let keydownRemoved = false;
    document.querySelector = () => mockVideo;

    DOMUtils.on = (_target, eventName, cb, option) => {
      if (eventName === "keydown") {
        keydownHandler = cb;
        keydownOption = option;
      }
      return {
        off() {
          if (eventName === "keydown") keydownRemoved = true;
        },
      };
    };

    let cleanups = [];
    try {
      cleanups = DouYinRecommend.pauseVideo();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(typeof keydownHandler, "function");
      assert.notEqual(keydownOption?.once, true, "keydown listener must not use once:true");

      // Pressing non-Space key must NOT disarm the listener
      keydownHandler(new KeyboardEvent("keydown", { code: "KeyA", cancelable: true }));
      assert.equal(keydownRemoved, false);
      assert.equal(playCount, 0);

      // Subsequent Space key MUST resume playback and then detach listeners
      keydownHandler(new KeyboardEvent("keydown", { code: "Space", cancelable: true }));
      assert.equal(playCount, 1);
      assert.equal(keydownRemoved, true);
    } finally {
      cleanups.forEach((fn) => fn());
      document.querySelector = originalQuery;
      DOMUtils.on = originalDOMOn;

      DouYinUtils.isIgnoreKeyboardTarget = originalIgnore;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }

    // Verify automaticContinuousPlayback ignores live active containers, allows sibling live cards,
    // and enforces single-flight generation on rapid ended events
    let endedHandler = null;
    DOMUtils.on = (_target, eventName, cb) => {
      if (eventName === "ended") endedHandler = cb;
      return { off() {} };
    };
    const originalQuerySelector = document.querySelector;
    let nextButtonClicks = 0;
    document.querySelector = (sel) => {
      if (sel === ".xgplayer-playswitch-next") {
        return {
          click() {
            nextButtonClicks++;
          },
        };
      }
      return null;
    };

    let playbackCleanups = [];
    try {
      playbackCleanups = DouYinRecommend.automaticContinuousPlayback(false);
      const recommendRoot = new MockMiniElement("div", { class: "page-recommend-container" });
      const siblingLiveCard = new MockMiniElement("div", { "data-e2e": "feed-live" });
      const normalSlide = new MockMiniElement("div", { "data-e2e": "feed-active-video" });
      const normalVideo = new MockMiniElement("video");
      normalVideo.src = "https://cdn.example.com/1.mp4";
      normalSlide.appendChild(normalVideo);

      const liveSlide = new MockMiniElement("div", { "data-e2e": "feed-active-video" });
      const liveInner = new MockMiniElement("div", { "data-e2e": "feed-live" });
      const liveVideo = new MockMiniElement("video");
      liveInner.appendChild(liveVideo);
      liveSlide.appendChild(liveInner);

      recommendRoot.appendChild(siblingLiveCard);
      recommendRoot.appendChild(normalSlide);
      recommendRoot.appendChild(liveSlide);

      const preview = normalSlide
        .appendChild(new MockMiniElement("xg-right-grid"))
        .appendChild(new MockMiniElement("video"));
      const previewEnded = new Event("ended", { cancelable: true });
      Object.defineProperty(previewEnded, "target", { value: preview });
      await endedHandler(previewEnded);
      assert.equal(previewEnded.defaultPrevented, false);

      // Ended on live slide must be ignored (defaultPrevented stays false)
      const liveEnded = new Event("ended", { cancelable: true });
      Object.defineProperty(liveEnded, "target", { value: liveVideo });
      await endedHandler(liveEnded);
      assert.equal(liveEnded.defaultPrevented, false);

      // Ended on normal slide must be handled even when siblingLiveCard exists under .page-recommend-container
      const normalEnded = new Event("ended", { cancelable: true });
      Object.defineProperty(normalEnded, "target", { value: normalVideo });
      await endedHandler(normalEnded);
      assert.equal(normalEnded.defaultPrevented, true);

      // Cleanup cancels the current switch and its retries.
      playbackCleanups.forEach((fn) => fn());
      playbackCleanups = [];
    } finally {
      playbackCleanups.forEach((fn) => fn());
      DOMUtils.on = originalDOMOn;
      document.querySelector = originalQuerySelector;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
    assert.equal(nextButtonClicks, 0);
  });
});

describe("Batch 5 Step 5: Live danmaku real abortable wait, checked-node marking, decoder isolation, quality safety & network hooks", () => {
  it("immediately calls onMouseLeave on AbortSignal without waiting 2000ms and serializes queued tasks", async () => {
    const originalHref = globalThis.location.href;
    const originalWaitReact = ReactUtils.waitReactPropsToSet;
    const originalSelector = DOMUtils.selector;
    const originalRegister = DouYinMutationScheduler.register;

    globalThis.location.href = "https://live.douyin.com/123456";
    DouYinRouter.refreshSnapshot(globalThis.location.href);

    const events = [];
    const registeredTasks = [];
    let unregisters = 0;
    ReactUtils.waitReactPropsToSet = (_selector, _prop, option) => {
      option.set({
        onMouseEnter() {
          events.push("enter");
        },
        onMouseLeave() {
          events.push("leave");
        },
      });
    };
    DOMUtils.selector = () => null;
    DouYinMutationScheduler.register = (task) => {
      registeredTasks.push(task);
      return () => {
        unregisters++;
      };
    };

    try {
      const firstAbort = new AbortController();
      const secondAbort = new AbortController();
      DouYinLiveDanmaku.blockGift(firstAbort.signal);
      DouYinLiveDanmaku.blockLuckyBag(secondAbort.signal);

      await Promise.resolve();
      await Promise.resolve();
      assert.deepEqual(events, ["enter"]);
      assert.equal(registeredTasks.length, 1);

      // Aborting firstAbort MUST immediately stop its wait, run onMouseLeave, and advance queue to second task
      firstAbort.abort();
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(events, ["enter", "leave", "enter"]);
      assert.equal(unregisters, 1);
      assert.equal(registeredTasks.length, 2);

      // Abort second task as well
      secondAbort.abort();
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(events, ["enter", "leave", "enter", "leave"]);
      assert.equal(unregisters, 2);
    } finally {
      ReactUtils.waitReactPropsToSet = originalWaitReact;
      DOMUtils.selector = originalSelector;
      DouYinMutationScheduler.register = originalRegister;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });

  it("marks allowed DOM chat items as data-is-filter='checked' and isolates decoder execFilter exceptions", async () => {
    const originalGetReact = utils.getReactInstance;
    const originalCheck = DouYinLiveMessageFilter.checkMessageFilter;
    const node = new MockMiniElement("div");

    utils.getReactInstance = () => ({
      reactFiber: { return: { memoizedProps: { message: { payload: { content: "hello" } } } } },
    });
    DouYinLiveMessageFilter.checkMessageFilter = () => false;
    try {
      DouYinLiveMessageFilter.execMessageFilterWithNode([node]);
      assert.equal(node.getAttribute("data-is-filter"), "checked");
    } finally {
      utils.getReactInstance = originalGetReact;
      DouYinLiveMessageFilter.checkMessageFilter = originalCheck;
    }

    const originalHref = globalThis.location.href;
    const originalMsgInst = unsafeWindow.__MESSAGE_INSTANCE__;
    const originalExecFilter = DouYinLiveMessage.execFilter;
    globalThis.location.href = "https://live.douyin.com/999";
    DouYinRouter.refreshSnapshot(globalThis.location.href);

    const decoder = {
      async decode() {
        return { content: "keep-me" };
      },
      encode() {},
      loadSchema() {},
    };
    unsafeWindow.__MESSAGE_INSTANCE__ = { decoder };
    DouYinLiveMessage.execFilter = () => {
      throw new Error("filter boom");
    };
    let cleanups = [];
    try {
      cleanups = DouYinHook.hookLiveMessageDecoder();
      const result = await decoder.decode(new Uint8Array(), "WebcastChatMessage");
      assert.deepEqual(result, { content: "keep-me" });
    } finally {
      cleanups.forEach((fn) => fn());
      unsafeWindow.__MESSAGE_INSTANCE__ = originalMsgInst;
      DouYinLiveMessage.execFilter = originalExecFilter;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });

  it("filters unknown/audio-only quality keys before sorting, rejects prototype keys, and does not mutate React qualityList", () => {
    const originalHref = globalThis.location.href;
    const originalWaitReact = ReactUtils.waitReactPropsToSet;
    const originalWarn = Qmsg.warning;

    globalThis.location.href = "https://live.douyin.com/777";
    DouYinRouter.refreshSnapshot(globalThis.location.href);
    Qmsg.warning = () => {};

    assert.doesNotThrow(() => {
      DouYinLive.chooseQuality("nonexistent_quality_key");
      DouYinLive.chooseQuality("toString");
    });

    // Trailing unknown key "ao" must NOT win as highest quality!
    const originalList = ["hd", "uhd", "ao"];
    const chosen = [];
    let emptyCalled = false;
    ReactUtils.waitReactPropsToSet = (selector, _prop, option) => {
      if (selector.includes("xg-inner-controls")) {
        option.set({
          children: {
            props: {
              children: {
                props: {
                  qualityHandler: {
                    getCurrentQualityList: () => originalList,
                    setCurrentQuality: (q) => chosen.push(q),
                  },
                },
              },
            },
          },
        });
      } else if (selector.includes("QualitySwitchNewPlugin > div") && !selector.includes(":contains")) {
        option.set({
          return: {
            memoizedProps: {
              qualityList: ["ao"],
              qualityHandler: {
                setCurrentQuality: () => {
                  emptyCalled = true;
                },
              },
            },
          },
        });
      }
    };

    try {
      DouYinLive.chooseQuality("origin");
      assert.deepEqual(originalList, ["hd", "uhd", "ao"], "React qualityList must NOT be mutated in place");
      assert.deepEqual(chosen, ["uhd"], "must ignore unknown trailing key 'ao' and choose highest known quality 'uhd'");
      assert.equal(emptyCalled, false, "all-unknown qualityList must NOT invoke setCurrentQuality");
    } finally {
      ReactUtils.waitReactPropsToSet = originalWaitReact;
      Qmsg.warning = originalWarn;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });

  it("hardens ApiConfig.getTtwid, deduplicates concurrent ttwid fetches, keeps originResponse on failure, and preserves non-JSON AB responses", async () => {
    const originalPost = httpx.post;
    const originalGet = httpx.get;
    const originalGetTtwid = ApiConfig.getTtwid;
    const originalAjaxHooker = DouYinNetWorkHook.__ajaxHooker;

    try {
      httpx.post = async () => ({ status: false, data: undefined });
      assert.equal(await ApiConfig.getTtwid(), undefined);

      const registeredHooks = [];
      DouYinNetWorkHook.__ajaxHooker = {
        hook(fn) {
          registeredHooks.push(fn);
          return { remove() {} };
        },
      };
      let ttwidCalls = 0;
      ApiConfig.getTtwid = async () => {
        ttwidCalls++;
        await new Promise((r) => setTimeout(r, 10));
        return "ttwid-abc";
      };
      httpx.get = async () => {
        throw new Error("network down");
      };

      const stopRecommendHook = DouYinNetWorkHook.hookRecommendNoUserProfile();
      const hookFn = registeredHooks[0];
      await assert.doesNotReject(() => hookFn({ url: "http://[::1" }));

      let downstreamCalled = 0;
      const req1 = {
        url: "https://www.douyin.com/aweme/v1/web/tab/feed/?count=10",
        response: () => {
          downstreamCalled++;
        },
      };
      const req2 = {
        url: "https://www.douyin.com/aweme/v1/web/tab/feed/?count=10",
        response: () => {
          downstreamCalled++;
        },
      };
      await Promise.all([hookFn(req1), hookFn(req2)]);
      assert.equal(ttwidCalls, 1, "concurrent tab/feed requests must share a single in-flight getTtwid()");

      const res1 = { responseText: '{"status_code":0,"aweme_list":[]}' };
      await req1.response(res1);
      assert.equal(downstreamCalled, 1, "originResponse must still execute when anonymous httpx.get rejects");
      stopRecommendHook();

      const abHooks = [];
      const stopQuality = DouYinNetWorkHook.hookVideoQuality({
        mode: "menu-only",
        ajaxHooker: {
          hook(fn) {
            abHooks.push(fn);
            return { remove() {} };
          },
        },
      });
      const abReq = { url: "https://www.douyin.com/service/2/abtest_config/?foo=1", response: undefined };
      abHooks[0](abReq);
      const emptyResp = { responseText: "" };
      abReq.response(emptyResp);
      assert.equal(emptyResp.responseText, "", "empty AB response must not be overwritten with '{}'");
      stopQuality();
    } finally {
      httpx.post = originalPost;
      httpx.get = originalGet;
      ApiConfig.getTtwid = originalGetTtwid;
      DouYinNetWorkHook.__ajaxHooker = originalAjaxHooker;
    }
  });
});

describe("Batch 5 Step 6: FeatureRuntime nested batch override restoration, shortcut cleanups & incremental detail counts", () => {
  it("preserves and restores activeRouteOverride across nested batch/start/commitRouteTransition combinations without leaking", () => {
    const settingsAdapter = {
      getValue: () => true,
      getDefaultValue: () => true,
      addValueChangeListener: () => 1,
      removeValueChangeListener: () => {},
    };
    const routeDefault = DouYinRouter.getSnapshot("https://www.douyin.com/?recommend=1");
    const routeA = DouYinRouter.getSnapshot("https://live.douyin.com/11111");
    const routeB = DouYinRouter.getSnapshot("https://live.douyin.com/22222");
    let liveProviderRoute = routeDefault;

    const rt = createFeatureRuntime({
      name: "batch-override-nested-test",
      settingsAdapter,
      getRouteSnapshot: () => liveProviderRoute,
    });

    // Case 1: feature mount calls runtime.batch(() => register(inner)) during commitRouteTransition
    const seenInner = [];
    rt.register({
      id: "outer",
      scope: "route",
      resolveStateKey: ({ route }) => (route.isLive ? route.href : null),
      mount() {
        rt.batch(() => {
          rt.register({
            id: "inner-dynamic",
            scope: "route",
            resolveStateKey: ({ route }) => {
              seenInner.push(route.href);
              return route.isLive ? route.href : null;
            },
            mount() {},
          });
        });
      },
    });
    rt.commitRouteTransition(routeA, routeDefault.href);
    assert.deepEqual(seenInner, [routeA.href]);

    // After commitRouteTransition completes, activeRouteOverride must be cleared so liveProviderRoute is read
    const seenProbe = [];
    rt.register({
      id: "probe",
      scope: "route",
      resolveStateKey: ({ route }) => {
        seenProbe.push(route.href);
        return route.href;
      },
      mount() {},
    });
    assert.deepEqual(seenProbe, [routeDefault.href], "override must clear after commitRouteTransition");
    rt.dispose();

    // Case 2 (P1-1 Path A): inside reconcileFeature, mount calls batch(() => commitRouteTransition(routeB))
    const rtA = createFeatureRuntime({
      name: "path-a-test",
      settingsAdapter,
      getRouteSnapshot: () => liveProviderRoute,
    });
    let triggeredA = false;
    rtA.register({
      id: "trigger-a",
      scope: "route",
      resolveStateKey: () => "on",
      mount() {
        if (triggeredA) return;
        triggeredA = true;
        rtA.batch(() => {
          rtA.commitRouteTransition(routeB, routeDefault.href);
        });
      },
    });
    rtA.reconcileFeature("trigger-a");
    const seenAfterA = [];
    rtA.register({
      id: "probe-a",
      scope: "route",
      resolveStateKey: ({ route }) => {
        seenAfterA.push(route.href);
        return route.href;
      },
      mount() {},
    });
    assert.deepEqual(seenAfterA, [routeDefault.href], "Path A must not leak routeB in activeRouteOverride");
    rtA.dispose();

    // Case 3 (P1-1 Path B): outer batch(() => { start({ route: routeA }); }) where mount calls commitRouteTransition(routeB)
    const rtB = createFeatureRuntime({
      name: "path-b-test",
      settingsAdapter,
      getRouteSnapshot: () => liveProviderRoute,
    });
    let triggeredB = false;
    rtB.register({
      id: "trigger-b",
      scope: "route",
      resolveStateKey: ({ route }) => route.href,
      mount() {
        if (triggeredB) return;
        triggeredB = true;
        rtB.commitRouteTransition(routeB, routeA.href);
      },
    });
    rtB.batch(() => {
      rtB.start({ route: routeA });
    });
    const seenAfterB = [];
    rtB.register({
      id: "probe-b",
      scope: "route",
      resolveStateKey: ({ route }) => {
        seenAfterB.push(route.href);
        return route.href;
      },
      mount() {},
    });
    assert.deepEqual(seenAfterB, [routeDefault.href], "Path B must not leak routeA in activeRouteOverride");
    rtB.dispose();
  });

  it("returns shortcut cleanups and prevents secondary containers from overwriting video-detail counts even on incremental batches", () => {
    const originalGlobal = DouYinShortCut.shortCut.initGlobalKeyboardListener;
    const originalLive = DouYinLiveShortCut.shortCut.initGlobalKeyboardListener;
    const originalVideo = DouYinVideoPlayerShortCut.shortCut.initGlobalKeyboardListener;

    let cleared = 0;
    const fakeInit = () => () => {
      cleared++;
    };
    DouYinShortCut.shortCut.initGlobalKeyboardListener = fakeInit;
    DouYinLiveShortCut.shortCut.initGlobalKeyboardListener = fakeInit;
    DouYinVideoPlayerShortCut.shortCut.initGlobalKeyboardListener = fakeInit;

    try {
      const c1 = DouYinShortCut.init();
      const c2 = DouYinLiveShortCut.init();
      const c3 = DouYinVideoPlayerShortCut.init();
      c1();
      c2();
      c3();
      assert.equal(cleared, 3);
    } finally {
      DouYinShortCut.shortCut.initGlobalKeyboardListener = originalGlobal;
      DouYinLiveShortCut.shortCut.initGlobalKeyboardListener = originalLive;
      DouYinVideoPlayerShortCut.shortCut.initGlobalKeyboardListener = originalVideo;
    }

    const originalHref = globalThis.location.href;
    const originalRegister = DouYinMutationScheduler.register;
    const originalCollect = DouYinMutationScheduler.collectElements;
    const originalQuerySelectorAll = document.querySelectorAll;
    const originalResolveIdentity = douYinPlayerRuntime.resolveAwemeIdentity;
    const originalAjaxHooker = DouYinNetWorkHook.__ajaxHooker;

    globalThis.location.href = "https://www.douyin.com/video/7400000000000000001";
    DouYinRouter.refreshSnapshot(globalThis.location.href);
    DouYinNetWorkHook.__ajaxHooker = {
      hook() {
        return { remove() {} };
      },
    };

    const detailRoot = new MockMiniElement("div", { "data-e2e": "video-detail" });
    const primaryContainer = new MockMiniElement("div", { class: "basePlayerContainer" });
    detailRoot.appendChild(primaryContainer);
    const secondaryContainer = new MockMiniElement("div", { class: "basePlayerContainer" });

    const detailDigg = new MockMiniElement("span");
    let scheduledTask = null;

    DouYinMutationScheduler.register = (task) => {
      scheduledTask = task;
      return () => {};
    };
    DouYinMutationScheduler.collectElements = () => [secondaryContainer];
    document.querySelectorAll = (sel) => {
      if (sel === ".basePlayerContainer") return [secondaryContainer, primaryContainer];
      if (sel === '[data-e2e="video-detail"] .basePlayerContainer') return [primaryContainer];
      if (sel.includes("detail-video-info") && sel.includes("nth-child(1)")) return [detailDigg];
      return [];
    };
    douYinPlayerRuntime.resolveAwemeIdentity = (el) => {
      if (el === primaryContainer) {
        return { awemeInfo: { awemeId: "primary", stats: { diggCount: 123456 } } };
      }
      return { awemeInfo: { awemeId: "secondary", stats: { diggCount: 999 } } };
    };

    let cleanupCounts;
    try {
      cleanupCounts = showCompleteLikeCommentCollectShareCount();
      // Full scan writes primary detail count
      scheduledTask.run({ isFullScan: true, recordCount: 1, addedElements: [] });
      assert.equal(detailDigg.textContent, "123456");

      // Incremental batch containing ONLY secondaryContainer must NOT overwrite primary detail count!
      scheduledTask.run({ isFullScan: false, recordCount: 1, addedElements: [secondaryContainer] });
      assert.equal(
        detailDigg.textContent,
        "123456",
        "incremental batch with only secondary container must not overwrite primary video-detail count"
      );
    } finally {
      cleanupCounts?.();
      DouYinMutationScheduler.register = originalRegister;
      DouYinMutationScheduler.collectElements = originalCollect;
      document.querySelectorAll = originalQuerySelectorAll;
      douYinPlayerRuntime.resolveAwemeIdentity = originalResolveIdentity;
      DouYinNetWorkHook.__ajaxHooker = originalAjaxHooker;
      globalThis.location.href = originalHref;
      DouYinRouter.refreshSnapshot(originalHref);
    }
  });
});

it("推荐页连播在原节点换源后停止翻页，停用和后续 ended 立即回收旧重试", async (t) => {
  const originalHref = location.href;
  location.href = "https://www.douyin.com/?recommend=1";
  DouYinRouter.refreshSnapshot();
  const root = new MockMiniElement("div", { class: "page-recommend-container" });
  const slide = root.appendChild(new MockMiniElement("div", { "data-e2e": "feed-active-video" }));
  const live = slide.appendChild(new MockMiniElement("div", { "data-e2e": "feed-live", class: "isSmallWindow" }));
  const preview = live.appendChild(new MockMiniElement("video"));
  const video = slide.appendChild(new MockMiniElement("video"));
  video.src = "first";
  let ended;
  let clicks = 0;
  const timers = new Set();
  t.mock.method(utils, "workerSetTimeout", (fn) => {
    timers.add(fn);
    return fn;
  });
  t.mock.method(utils, "workerClearTimeout", (id) => timers.delete(id));
  t.mock.method(DOMUtils, "on", (_, name, callback) => {
    if (name === "ended") ended = callback;
    return { off() {} };
  });
  t.mock.method(document, "querySelector", (selector) =>
    selector === ".xgplayer-playswitch-next" ? { click: () => clicks++ } : preview
  );
  t.mock.method(document, "querySelectorAll", (selector) =>
    selector === ".xgplayer-playswitch-next" ? [{ click: () => clicks++ }] : [preview, video]
  );
  const cleanups = DouYinRecommend.automaticContinuousPlayback(false);
  t.after(() => {
    cleanups.forEach((fn) => fn());
    location.href = originalHref;
    DouYinRouter.refreshSnapshot();
  });
  const finish = async (target = video) => {
    const event = new Event("ended", { cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    await ended(event);
    await Promise.resolve();
  };
  await finish(preview);
  assert.equal(clicks, 0);
  assert.equal(timers.size, 0);
  await finish();
  assert.equal(clicks, 1);
  assert.equal(timers.size, 1);
  video.src = "second";
  const [retry] = timers;
  timers.delete(retry);
  await retry();
  await Promise.resolve();
  assert.equal(clicks, 1);
  assert.equal(timers.size, 0);
  video.currentSrc = "old-source";
  await finish();
  video.currentSrc = "new-source";
  const [sourceRetry] = timers;
  timers.delete(sourceRetry);
  await sourceRetry();
  assert.equal(clicks, 2);
  assert.equal(timers.size, 0);
  await finish();
  await finish();
  assert.equal(timers.size, 1);
  cleanups.splice(0).forEach((fn) => fn());
  assert.equal(timers.size, 0);
});

it("直播禁止自动播放按视频交接，恢复后每次暂停只重载一次，换房即释放", async (t) => {
  const originalHref = location.href;
  location.href = "https://live.douyin.com/123";
  DouYinRouter.refreshSnapshot();
  t.after(() => {
    location.href = originalHref;
    DouYinRouter.refreshSnapshot();
  });
  const video = new MockMiniElement("div").appendChild(new MockMiniElement("video"));
  video.pause = () => {
    video.paused = true;
  };
  video.play = () => {
    video.paused = false;
  };
  let current = video;
  let reloads = 0;
  const listeners = new Map();
  t.mock.method(document, "querySelector", () => current);
  t.mock.method(DouYinLivePlayer, "reloadVideo", () => {
    reloads++;
  });
  t.mock.method(DOMUtils, "on", (_, name, cb) => {
    listeners.set(name, cb);
    return { off: () => listeners.delete(name) };
  });
  const controller = new AbortController();
  const release = DouYinLive.disableVideoAutoPlay(controller.signal);
  t.after(release);
  await Promise.resolve();
  const click = listeners.get("click");
  click(new Event("click"));
  assert.equal(video.paused, false);
  click(new Event("click"));
  assert.equal(video.paused, false);
  const play = listeners.get("play");
  play();
  play();
  listeners.get("pause")();
  play();
  assert.equal(reloads, 2);
  current = null;
  listeners.get("pause")();
  play();
  assert.equal(reloads, 2);
  controller.abort();
  assert.equal(listeners.size, 0);
  release();
});

it("关闭评论区使排队中的打开失效，重复点击只进入一次手势模式", async (t) => {
  const { GestureBack } = await runtime.load("@components/utils/GestureBack");
  const handlers = [];
  let enters = 0;
  t.mock.method(DOMUtils, "on", (_, name, selector, callback) => {
    if (name === "click") handlers.push(callback);
    return { off() {} };
  });
  t.mock.method(GestureBack.prototype, "enterGestureBackMode", () => {
    enters++;
  });
  t.mock.method(GestureBack.prototype, "quitGestureBackMode", () => {});
  t.mock.method(GestureBack.prototype, "removePopStateEvent", () => {});
  const close = new MockMiniElement("svg");
  t.mock.method(document, "querySelector", () => close);
  const [stop] = DouYinVideoMobileMode.gestureBackCloseComment();
  t.after(stop);
  const [openDrawer, closeDrawer] = handlers;
  openDrawer();
  closeDrawer();
  await Promise.resolve();
  assert.equal(enters, 0);
  openDrawer();
  openDrawer();
  await Promise.resolve();
  assert.equal(enters, 1);
  openDrawer();
  stop();
  await Promise.resolve();
  assert.equal(enters, 1);
});

it("退出手势期间重新打开或停用，旧退出流程不能继续后退或卸载新监听", async (t) => {
  const { GestureBack } = await runtime.load("@components/utils/GestureBack");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const win = {
    location: { hash: "#/drawer" },
    history: { back: () => calls.push("back"), pushState: () => calls.push("push") },
  };
  t.mock.method(DOMUtils, "on", () => calls.push("on"));
  t.mock.method(DOMUtils, "off", () => calls.push("off"));
  const gesture = new GestureBack({ win, hash: "drawer" });
  const previous = gesture.quitGestureBackMode();
  const duplicate = gesture.quitGestureBackMode();
  gesture.enterGestureBackMode();
  t.mock.timers.tick(150);
  await Promise.resolve();
  assert.deepEqual(calls, ["back", "push", "off", "on"]);
  const last = gesture.quitGestureBackMode();
  gesture.removePopStateEvent();
  t.mock.timers.tick(150);
  await Promise.all([previous, duplicate, last]);
  assert.deepEqual(calls, ["back", "push", "off", "on", "back", "off"]);
  assert.equal(gesture.isBacking, false);
});
