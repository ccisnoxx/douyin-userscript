import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, setTestLocation } from "./helpers/testRuntime.mjs";

let runtime;
let DouYinRouter;
let DouYinElementUtil;
let findPlayerVideoForElement;
let DouYinVideoElementAutoHide;
let DouYinMutationScheduler;
let Panel;

before(async () => {
  runtime = await createViteTestRuntime();
  ({ DouYinRouter } = await runtime.load("/src/router/DouYinRouter.ts"));
  ({ DouYinElementUtil } = await runtime.load("/src/utils/DouYinElementUtil.ts"));
  ({ findPlayerVideoForElement } = await runtime.load("/src/main/video/player/DouYinVideoPlayerPlayback.ts"));
  ({ DouYinVideoElementAutoHide } = await runtime.load("/src/main/video/DouYinVideoElementAutoHide.ts"));
  ({ DouYinMutationScheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts"));
  ({ Panel } = await runtime.load("/../../script-components/components/src/setting/panel.ts"));
});

after(async () => {
  await runtime?.close();
});

const createTreeNode = (tagName, classList = [], children = []) => {
  const classes = new Set(classList);
  const node = {
    tagName: tagName.toUpperCase(),
    parentElement: null,
    children: [],
    matches(selector) {
      return selector
        .split(",")
        .map((part) => part.trim())
        .some((part) => {
          if (part.startsWith(".")) {
            return classes.has(part.slice(1));
          }
          return this.tagName.toLowerCase() === part.toLowerCase();
        });
    },
    closest(selector) {
      let current = this;
      while (current) {
        if (current.matches(selector)) {
          return current;
        }
        current = current.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const result = [];
      for (const child of this.children) {
        if (child.matches(selector)) {
          result.push(child);
        }
        result.push(...child.querySelectorAll(selector));
      }
      return result;
    },
  };
  children.forEach((child) => {
    child.parentElement = node;
    node.children.push(child);
  });
  return node;
};

describe("DouYinRouter href handling & snapshot caching", () => {
  it("honors explicit href in isLive, isCreator, isRecommend, and isLiveUCenter regardless of current location", () => {
    setTestLocation("https://www.douyin.com/search/cat");

    assert.equal(DouYinRouter.isLive(), false);
    assert.equal(DouYinRouter.isLive("https://live.douyin.com/123456"), true);
    assert.equal(DouYinRouter.isLive("https://www.douyin.com/follow/live/999"), true);
    assert.equal(DouYinRouter.isLive("https://www.douyin.com/root/live/888"), true);
    assert.equal(DouYinRouter.isLiveUCenter("https://live.douyin.com/ucenter/profile"), true);

    assert.equal(DouYinRouter.isCreator(), false);
    assert.equal(DouYinRouter.isCreator("https://creator.douyin.com/creator-micro/home"), true);

    assert.equal(DouYinRouter.isRecommend(), false);
    assert.equal(DouYinRouter.isRecommend("https://www.douyin.com/?recommend=1"), true);
    assert.equal(DouYinRouter.isRecommend("https://www.douyin.com/video/123?recommend=1"), false);
  });

  it("recognizes portal live by query key only on the main site and preserves the underlying profile", () => {
    const profile = "https://www.douyin.com/user/self";
    for (const href of [
      profile,
      profile + "#live_web_rid=123",
      profile + "?other=live_web_rid",
      "https://creator.douyin.com/?live_web_rid=123",
    ]) {
      assert.equal(DouYinRouter.isLive(href), false, href);
    }
    for (const href of [
      profile + "?live_web_rid=123",
      profile + "?tab=post&live_web_rid=",
      "https://douyin.com/?live_web_rid=123",
    ]) {
      assert.equal(DouYinRouter.getSnapshot(href).kind, "live", href);
    }
    assert.equal(DouYinRouter.getSnapshot(profile + "?live_web_rid=123").isUser, true);
  });

  it("caches current route snapshot and refreshes automatically when location.href changes", () => {
    setTestLocation("https://www.douyin.com/?recommend=1");
    const snap1 = DouYinRouter.getSnapshot();
    const snap2 = DouYinRouter.getSnapshot();
    assert.equal(snap1, snap2);
    assert.equal(snap1.kind, "recommend");

    setTestLocation("https://www.douyin.com/user/MS4wLjAB/search/music");
    const snap3 = DouYinRouter.getSnapshot();
    assert.notEqual(snap3, snap1);
    assert.equal(snap3.kind, "search");
    assert.equal(snap3.isUser, true);
    assert.equal(snap3.isUserSearch, true);
    assert.equal(snap3.isSearch, true);
  });
});

describe("Player video boundary lookup", () => {
  it("播放器内排在主视频前的控件预览不能接收倍速操作", () => {
    const preview = createTreeNode("xg-right-grid", [], [createTreeNode("video")]);
    const button = createTreeNode("xg-icon", ["xgplayer-playback-setting"]);
    const main = createTreeNode("video");
    createTreeNode("div", ["xgplayer"], [preview, button, main]);
    assert.equal(findPlayerVideoForElement(button), main);
    createTreeNode("div", ["xgplayer"], [preview, button]);
    assert.equal(findPlayerVideoForElement(button), null);
  });
  it("does not cross player root boundary to grab a sibling player's <video>", () => {
    const siblingVideo = createTreeNode("video");
    const siblingPlayer = createTreeNode(
      "div",
      ["basePlayerContainer"],
      [createTreeNode("div", ["xgplayer"], [siblingVideo])]
    );

    const currentPlaybackSetting = createTreeNode("xg-icon", ["xgplayer-playback-setting"]);
    const currentPlayer = createTreeNode(
      "div",
      ["basePlayerContainer"],
      [createTreeNode("div", ["xgplayer"], [createTreeNode("div", ["controls"], [currentPlaybackSetting])])]
    );

    // Shared slide list containing two sibling players
    createTreeNode("div", ["slidelist"], [siblingPlayer, currentPlayer]);

    assert.equal(findPlayerVideoForElement(currentPlaybackSetting), null);
    assert.equal(DouYinElementUtil.findUpward(currentPlaybackSetting, "video", ".basePlayerContainer"), undefined);
  });

  it("returns the current player's own <video> when present inside the same player root", () => {
    const siblingVideo = createTreeNode("video");
    const siblingPlayer = createTreeNode(
      "div",
      ["basePlayerContainer"],
      [createTreeNode("div", ["xgplayer"], [siblingVideo])]
    );

    const currentVideo = createTreeNode("video");
    const currentPlaybackSetting = createTreeNode("xg-icon", ["xgplayer-playback-setting"]);
    const currentPlayer = createTreeNode(
      "div",
      ["basePlayerContainer"],
      [
        createTreeNode(
          "div",
          ["xgplayer"],
          [currentVideo, createTreeNode("div", ["controls"], [currentPlaybackSetting])]
        ),
      ]
    );

    createTreeNode("div", ["slidelist"], [siblingPlayer, currentPlayer]);

    assert.equal(findPlayerVideoForElement(currentPlaybackSetting), currentVideo);
  });
});

describe("DouYinVideoElementAutoHide gate selectors", () => {
  it("registers candidateScan.selectors as mutationSelectors instead of complex :has() selectors", () => {
    const originalRegister = DouYinMutationScheduler.register;
    const registeredTasks = [];
    DouYinMutationScheduler.register = (task) => {
      registeredTasks.push(task);
      return () => {};
    };
    try {
      const complexSelectors = [
        "div:has(>#video-info-wrap)",
        ".player-position-box-bottom",
        '.douyin-player > div:has([aria-label*="直播"])',
      ];
      const simpleAnchors = ["#video-info-wrap", ".player-position-box-bottom", '.douyin-player [aria-label*="直播"]'];

      const cleanups = DouYinVideoElementAutoHide(
        "dy-video-autoHideBottomControls-delayTime",
        complexSelectors,
        false,
        {
          selectors: simpleAnchors,
          resolveTargets: () => [],
        }
      );

      assert.equal(registeredTasks.length, 1);
      assert.deepEqual(registeredTasks[0].mutationSelectors, simpleAnchors);
      assert.equal(
        registeredTasks[0].mutationSelectors.some((selector) => selector.includes(":has(")),
        false
      );

      cleanups.forEach((item) => {
        if (typeof item === "function") {
          item();
        }
      });
    } finally {
      DouYinMutationScheduler.register = originalRegister;
    }
  });

  it("reschedules active auto-hide timers immediately when delayTime setting changes", async () => {
    const delayKey = "test-autohide-reschedule-delay";
    Panel.setDefaultValue(delayKey, 5000);
    Panel.setValue(delayKey, 5000);

    const originalRegister = DouYinMutationScheduler.register;
    const originalCollect = DouYinMutationScheduler.collectElements;
    const originalIO = globalThis.IntersectionObserver;

    let scheduledRun;
    let ioCallback;
    globalThis.IntersectionObserver = class MockIO {
      constructor(cb) {
        ioCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    const attrs = new Map();
    const targetEl = {
      isConnected: true,
      hasAttribute: (k) => attrs.has(k),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      querySelector: () => null,
      closest: () => null,
      matches: () => true,
    };

    DouYinMutationScheduler.register = (task) => {
      scheduledRun = task.run;
      return () => {};
    };
    DouYinMutationScheduler.collectElements = () => [targetEl];

    let cleanups = [];
    try {
      cleanups = DouYinVideoElementAutoHide(delayKey, [".auto-hide-target"]);
      scheduledRun({
        isFullScan: true,
        reason: "immediate",
        recordCount: 0,
        records: [],
        addedElements: [],
        mutationTargets: [],
        attributeTargets: [],
      });

      // Trigger intersection -> element shows and starts a 5000ms pending hide timer.
      ioCallback([{ isIntersecting: true, target: targetEl }]);
      assert.equal(targetEl.hasAttribute("data-opacity-show"), true);
      assert.equal(targetEl.hasAttribute("data-opacity-hide"), false);

      // Lower delay from 5000ms to 25ms -> existing timer MUST reschedule instead of waiting 5000ms.
      Panel.setValue(delayKey, 25);
      await new Promise((resolve) => setTimeout(resolve, 70));
      assert.equal(targetEl.hasAttribute("data-opacity-show"), false);
      assert.equal(targetEl.hasAttribute("data-opacity-hide"), true);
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

it("精简 A5 自动隐藏只占用一个延迟监听，注销后归零", (t) => {
  const key = "test-single-auto-hide-delay";
  Panel.setDefaultValue(key, 500);
  const add = t.mock.method(Panel, "addValueChangeListener");
  const remove = t.mock.method(Panel, "removeValueChangeListener");
  t.mock.method(DouYinMutationScheduler, "register", () => () => {});
  const cleanup = DouYinVideoElementAutoHide(key, [".auto-hide-target"]);
  try {
    Panel.setValue(key, 0);
    Panel.setValue(key, 60);
  } finally {
    for (const f of cleanup) if (typeof f === "function") f();
  }
  const calls = add.mock.calls.filter((c) => c.arguments[0] === key);
  assert.equal(calls.length, 1);
  assert.equal(remove.mock.calls.filter((c) => c.arguments[0] === calls[0].result).length, 1);
});
