/**
 * Setting bindings for the video player facade.
 *
 * The target is explicit so this module can map Panel settings to public player
 * actions without importing the facade and creating a back-dependency.
 */
import { DOMUtils, utils } from "@/env";
import { DouYinLifecycle } from "@/lifecycle/DouYinLifecycle";
import type { DouYinLifecycleCleanupResult } from "@/lifecycle/DouYinLifecycle";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";
import type {
  VideoPlayerDoubleClickAction,
  VideoPlayerFullScreenMode,
  VideoPlayerRate,
} from "./DouYinVideoPlayerTypes";
import {
  DouYinVideoPlayerSettingRegistry,
  VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS,
  VIDEO_PLAYER_BACKGROUND_COLOR_SETTING_KEYS,
  VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS,
} from "./DouYinVideoPlayerSettingsRegistry";

export type VideoPlayerSettingBindingTarget = {
  fullScreen(mode: VideoPlayerFullScreenMode): unknown;
  autoEnterElementFullScreen(
    userKeyBoard?: boolean,
    isWebSiteFullScreen?: boolean,
    options?: { signal?: AbortSignal }
  ): DouYinLifecycleCleanupResult;
  doubleClickAction(action: VideoPlayerDoubleClickAction): unknown;
  chooseQuality(mode?: number): DouYinLifecycleCleanupResult;
  chooseVideoRate(rate?: VideoPlayerRate): unknown;
  supportVideoDownloader($parseNode?: Element): unknown;
  hookCopyLinkButton(): unknown;
  changeBackgroundColor(color: string): unknown;
  autoHideBottomControls(value: "info" | "controls" | "info-controls"): unknown;
  rightToolBarAutoHide(): unknown;
  waitToRemovePauseDialog(): unknown;
  removeStyleBottom(): unknown;
  disableRightToolbarTransform(): unknown;
  objectFit(value: string): unknown;
  playbackrate(rate: number | string): unknown;
  allowSelectTitleText(): unknown;
  playerCollectShowScroll(): unknown;
  commentTimeJump(): unknown;
  showCompleteLikeCommentCollectShareCount(): unknown;
};

export function registerVideoPlayerSettingBindings(target: VideoPlayerSettingBindingTarget) {
  const runCleanupResult = (cleanup: DouYinLifecycleCleanupResult) => {
    if (typeof cleanup === "function") {
      cleanup();
    } else if (Array.isArray(cleanup)) {
      cleanup.forEach((fn) => {
        if (typeof fn === "function") {
          fn();
        }
      });
    }
  };
  const registerRouteQuality = () => {
    DouYinLifecycle.register("dy-video-choose-quality", "route", () => {
      if (DouYinRouter.isLive()) return;
      let activeQualityCleanup: DouYinLifecycleCleanupResult = target.chooseQuality(
        Panel.getValue(
          DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key,
          DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.defaultValue
        )
      );
      const listenerId = Panel.addValueChangeListener(
        DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key,
        (_key, newValue) => {
          runCleanupResult(activeQualityCleanup);
          activeQualityCleanup = undefined;
          if (DouYinRouter.isLive()) return;
          activeQualityCleanup = target.chooseQuality(newValue);
        }
      );
      return () => {
        Panel.removeValueChangeListener(listenerId);
        runCleanupResult(activeQualityCleanup);
        activeQualityCleanup = undefined;
      };
    });
  };
  Panel.execMenuOnce(
    DouYinVideoPlayerSettingRegistry.fullScreen.key,
    (config) => {
      if (DouYinRouter.isLive()) return;
      return target.fullScreen(config.value);
    },
    void 0,
    true
  );
  Panel.execMenuOnce(
    DouYinVideoPlayerSettingRegistry.parseVideo.key,
    () => {
      if (DouYinRouter.isLive()) return;
      return target.supportVideoDownloader();
    },
    void 0,
    true
  );
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.hookCopyLinkButton.key, () => {
    return target.hookCopyLinkButton();
  });
  Panel.exec(
    VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS,
    () => {
      if (DouYinRouter.isLive()) return;
      DouYinLifecycle.register("dy-video-auto-enter-fullscreen", "route", ({ signal }) => {
        if (DouYinRouter.isLive()) return;
        return target.autoEnterElementFullScreen(false, true, { signal });
      });
    },
    (keyList) => {
      const [mainKey, childKey] = keyList;
      const mainValue = Panel.getValue<boolean>(mainKey);
      const childValue = Panel.getValue<number>(childKey);
      if (DouYinRouter.isSearch()) {
        if (mainValue) {
          if (childValue == 1) {
            // 开
            return true;
          } else if (childValue == 0) {
            // 关
            return false;
          } else {
            // 默认
          }
        }
      }
      return mainValue;
    },
    false
  );
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.doubleClickAction.key, (option) => {
    if (option.value === "") return;
    return target.doubleClickAction(option.value);
  });
  Panel.execMenuOnce(VIDEO_PLAYER_BACKGROUND_COLOR_SETTING_KEYS, (option) => {
    return target.changeBackgroundColor(option.value[1]);
  });
  Panel.execMenuOnce(
    DouYinVideoPlayerSettingRegistry.removeStyleBottom.key,
    () => {
      if (DouYinRouter.isLive()) return;
      return target.removeStyleBottom();
    },
    void 0,
    true
  );
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.disableRightToolbarTransform.key, () => {
    return target.disableRightToolbarTransform();
  });
  registerRouteQuality();
  Panel.execMenuOnce(
    DouYinVideoPlayerSettingRegistry.objectFit.key,
    (option) => {
      if (DouYinRouter.isLive()) return;
      return target.objectFit(option.value);
    },
    void 0,
    true
  );
  Panel.execMenuOnce(VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS, (option) => {
    const rate = option.value[1];
    if (utils.isNull(rate)) return;
    return target.playbackrate(rate);
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.allowSelectTitleText.key, () => {
    return target.allowSelectTitleText();
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.playerCollectShowScroll.key, () => {
    return target.playerCollectShowScroll();
  });
  DOMUtils.onReady(() => {
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.waitToRemovePauseDialog.key, () => {
      return target.waitToRemovePauseDialog();
    });
    Panel.execMenuOnce(
      DouYinVideoPlayerSettingRegistry.autoHideBottomControls.key,
      (config) => {
        if (DouYinRouter.isLive()) return;
        return target.autoHideBottomControls(config.value);
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      DouYinVideoPlayerSettingRegistry.rightToolBarAutoHide.key,
      () => {
        if (DouYinRouter.isLive()) return;
        return target.rightToolBarAutoHide();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.commentTimeJump.key, () => {
      return target.commentTimeJump();
    });
    Panel.execMenuOnce(
      DouYinVideoPlayerSettingRegistry.showLikeCommentCollectShareCount.key,
      () => {
        if (DouYinRouter.isLive()) return;
        return target.showCompleteLikeCommentCollectShareCount();
      },
      void 0,
      true
    );
  });
}
