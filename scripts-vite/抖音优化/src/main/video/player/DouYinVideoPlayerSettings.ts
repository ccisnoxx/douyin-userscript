/**
 * Setting bindings for the video player facade.
 *
 * The target is explicit so this module can map Panel settings to public player
 * actions without importing the facade and creating a back-dependency.
 */
import { DOMUtils } from "@/env";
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
  autoEnterElementFullScreen(userKeyBoard?: boolean, isWebSiteFullScreen?: boolean): unknown;
  doubleClickAction(action: VideoPlayerDoubleClickAction): unknown;
  changeCommentToBottom(): unknown;
  chooseQuality(mode?: number): DouYinLifecycleCleanupResult;
  chooseVideoRate(rate?: VideoPlayerRate): unknown;
  supportVideoDownloader($parseNode?: Element): unknown;
  hookCopyLinkButton(): unknown;
  mobileMode(): unknown;
  repairVideoProgressBar(): unknown[];
  changeBackgroundColor(color: string): unknown;
  titleInfoAutoHide(): unknown;
  videoControlsAutoHide(): unknown;
  rightToolBarAutoHide(): unknown;
  gestureBackCloseComment(): unknown;
  waitToRemovePauseDialog(): unknown;
  removeStyleBottom(): unknown;
  disableRightToolbarTransform(): unknown;
  objectFit(value: string): unknown;
  playbackrate(rate: number): unknown;
  allowSelectTitleText(): unknown;
  playerCollectShowScroll(): unknown;
  commentTimeJump(): unknown;
};

export function registerVideoPlayerSettingBindings(target: VideoPlayerSettingBindingTarget) {
  const registerRouteQuality = () => {
    DouYinLifecycle.register("dy-video-choose-quality", "route", () => {
      return target.chooseQuality(
        Panel.getValue(
          DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key,
          DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.defaultValue
        )
      );
    });
  };
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.changeCommentToBottom.key, () => {
    return target.changeCommentToBottom();
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.fullScreen.key, (config) => {
    return target.fullScreen(config.value);
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.parseVideo.key, () => {
    return target.supportVideoDownloader();
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.hookCopyLinkButton.key, () => {
    return target.hookCopyLinkButton();
  });
  Panel.exec(
    VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS,
    () => {
      target.autoEnterElementFullScreen();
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
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.repairProgressBar.key, () => {
    const result: unknown[] = [];
    Panel.onceExec(DouYinVideoPlayerSettingRegistry.repairProgressBar.key, () => {
      result.push(...target.repairVideoProgressBar());
    });
    return result;
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.gestureBackCloseComment.key, () => {
    return target.gestureBackCloseComment();
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.removeStyleBottom.key, () => {
    return target.removeStyleBottom();
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.disableRightToolbarTransform.key, () => {
    return target.disableRightToolbarTransform();
  });
  registerRouteQuality();
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.objectFit.key, (option) => {
    return target.objectFit(option.value);
  });
  Panel.execMenuOnce(VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS, (option) => {
    return target.playbackrate(option.value[1]);
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.allowSelectTitleText.key, () => {
    return target.allowSelectTitleText();
  });
  Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.playerCollectShowScroll.key, () => {
    return target.playerCollectShowScroll();
  });
  DOMUtils.onReady(() => {
    registerRouteQuality();
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.waitToRemovePauseDialog.key, () => {
      return target.waitToRemovePauseDialog();
    });
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.mobileMode.key, () => {
      return target.mobileMode();
    });
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.titleInfoAutoHide.key, () => {
      return target.titleInfoAutoHide();
    });
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.videoControlsAutoHide.key, () => {
      return target.videoControlsAutoHide();
    });
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.rightToolBarAutoHide.key, () => {
      return target.rightToolBarAutoHide();
    });
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.commentTimeJump.key, () => {
      return target.commentTimeJump();
    });
  });
}
