/**
 * Video player feature facade.
 *
 * This file keeps the stable public entry and setting bindings while behavior
 * lives in focused player modules.
 */
import { DOMUtils } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";
import { DouYinVideoBlock } from "../block/DouYinVideoBlock";
import { DouYinVideoPlayerBlockMouseHoverTip } from "./DouYinVideoPlayerBlockMouseHoverTip";
import { commentTimeJump as applyCommentTimeJump } from "./DouYinVideoPlayerCommentTimeJump";
import { hookCopyLinkButton as applyHookCopyLinkButton } from "./DouYinVideoPlayerCopyLink";
import { supportVideoDownloader as applySupportVideoDownloader } from "./DouYinVideoPlayerDownloader";
import {
  autoEnterElementFullScreen as applyAutoEnterElementFullScreen,
  doubleClickAction as applyDoubleClickAction,
  fullScreen as applyFullScreen,
  gestureBackCloseComment as applyGestureBackCloseComment,
} from "./DouYinVideoPlayerFullscreen";
import { waitToRemovePauseDialog as applyWaitToRemovePauseDialog } from "./DouYinVideoPlayerPauseDialog";
import {
  chooseQuality as applyChooseQuality,
  chooseVideoRate as applyChooseVideoRate,
  objectFit as applyObjectFit,
  playbackrate as applyPlaybackrate,
} from "./DouYinVideoPlayerPlayback";
import { DouYinVideoPlayerShortCut } from "./DouYinVideoPlayerShortCut";
import { DouYinVideoPlayerState } from "./DouYinVideoPlayerState";
import {
  allowSelectTitleText as applyAllowSelectTitleText,
  changeBackgroundColor as applyChangeBackgroundColor,
  changeCommentToBottom as applyChangeCommentToBottom,
  disableRightToolbarTransform as applyDisableRightToolbarTransform,
  mobileMode as applyMobileMode,
  playerCollectShowScroll as applyPlayerCollectShowScroll,
  removeStyleBottom as applyRemoveStyleBottom,
  repairVideoProgressBar as applyRepairVideoProgressBar,
  rightToolBarAutoHide as applyRightToolBarAutoHide,
  titleInfoAutoHide as applyTitleInfoAutoHide,
  videoControlsAutoHide as applyVideoControlsAutoHide,
} from "./DouYinVideoPlayerStyles";
import type {
  VideoPlayerDoubleClickAction,
  VideoPlayerFullScreenMode,
  VideoPlayerRate,
} from "./DouYinVideoPlayerTypes";

export type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

export const DouYinVideoPlayer = {
  $flag: DouYinVideoPlayerState,
  init() {
    DouYinVideoBlock.init();
    Panel.onceExec("dy-short-cut", () => {
      DouYinVideoPlayerShortCut.init();
    });
    DouYinVideoPlayerBlockMouseHoverTip.init();
    Panel.execMenuOnce("changeCommentToBottom", () => {
      return this.changeCommentToBottom();
    });
    Panel.execMenuOnce("fullScreen", (config) => {
      return this.fullScreen(config.value);
    });
    Panel.execMenuOnce("parseVideo", () => {
      return this.supportVideoDownloader();
    });
    Panel.execMenuOnce("dy-video-hookCopyLinkButton", () => {
      return this.hookCopyLinkButton();
    });
    Panel.exec(
      ["autoEnterElementFullScreen", "search-autoEnterElementFullScreen"],
      () => {
        this.autoEnterElementFullScreen();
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
    Panel.execMenuOnce("dy-video-doubleClickAction", (option) => {
      if (option.value === "") return;
      return this.doubleClickAction(option.value);
    });
    Panel.execMenuOnce(["dy-video-bgColor-enable", "dy-video-changeBackgroundColor"], (option) => {
      return this.changeBackgroundColor(option.value[1]);
    });
    Panel.execMenuOnce("repairProgressBar", () => {
      const result: HTMLStyleElement[] = [];
      Panel.onceExec("repairProgressBar", () => {
        result.push(...this.repairVideoProgressBar());
      });
      return result;
    });
    Panel.execMenuOnce("dy-video-gestureBackCloseComment", () => {
      return this.gestureBackCloseComment();
    });
    Panel.execMenuOnce("dy-video-removeStyle-bottom", () => {
      return this.removeStyleBottom();
    });
    Panel.execMenuOnce("dy-video-disableRightToolbarTransform", () => {
      return this.disableRightToolbarTransform();
    });
    DouYinVideoPlayer.chooseQuality(Panel.getValue("chooseVideoDefinition"));
    Panel.execMenuOnce("dy-video-object-fit", (option) => {
      return this.objectFit(option.value);
    });
    Panel.execMenuOnce(["dy-video-playbackrate", "dy-video-playbackrate-select-value"], (option) => {
      return this.playbackrate(option.value[1]);
    });
    Panel.execMenuOnce("dy-video-allowSelectTitleText", () => {
      return this.allowSelectTitleText();
    });
    Panel.execMenuOnce("dy-video-playerCollectShowScroll", () => {
      return this.playerCollectShowScroll();
    });
    DOMUtils.onReady(() => {
      DouYinVideoPlayer.chooseQuality(Panel.getValue("chooseVideoDefinition"));
      Panel.execMenuOnce("dy-video-waitToRemovePauseDialog", () => {
        return this.waitToRemovePauseDialog();
      });
      Panel.execMenuOnce("mobileMode", () => {
        return this.mobileMode();
      });
      Panel.execMenuOnce("dy-video-titleInfoAutoHide", () => {
        return this.titleInfoAutoHide();
      });
      Panel.execMenuOnce("dy-video-videoControlsAutoHide", () => {
        return this.videoControlsAutoHide();
      });
      Panel.execMenuOnce("dy-video-rightToolBarAutoHide", () => {
        return this.rightToolBarAutoHide();
      });
      Panel.execMenuOnce("dy-video-commentTimeJump", () => {
        return this.commentTimeJump();
      });
    });
  },
  fullScreen(mode: VideoPlayerFullScreenMode) {
    return applyFullScreen(mode);
  },
  autoEnterElementFullScreen(userKeyBoard = false, isWebSiteFullScreen = true) {
    return applyAutoEnterElementFullScreen(userKeyBoard, isWebSiteFullScreen);
  },
  doubleClickAction(action: VideoPlayerDoubleClickAction) {
    return applyDoubleClickAction(action);
  },
  changeCommentToBottom() {
    return applyChangeCommentToBottom();
  },
  chooseQuality(mode = 0) {
    return applyChooseQuality(mode);
  },
  chooseVideoRate(rate: VideoPlayerRate = "1") {
    return applyChooseVideoRate(rate);
  },
  supportVideoDownloader($parseNode?: Element) {
    return applySupportVideoDownloader($parseNode);
  },
  hookCopyLinkButton() {
    return applyHookCopyLinkButton();
  },
  mobileMode() {
    return applyMobileMode();
  },
  repairVideoProgressBar() {
    return applyRepairVideoProgressBar();
  },
  changeBackgroundColor(color: string) {
    return applyChangeBackgroundColor(color);
  },
  titleInfoAutoHide() {
    return applyTitleInfoAutoHide();
  },
  videoControlsAutoHide() {
    return applyVideoControlsAutoHide();
  },
  rightToolBarAutoHide() {
    return applyRightToolBarAutoHide();
  },
  gestureBackCloseComment() {
    return applyGestureBackCloseComment();
  },
  waitToRemovePauseDialog() {
    return applyWaitToRemovePauseDialog();
  },
  removeStyleBottom() {
    return applyRemoveStyleBottom();
  },
  disableRightToolbarTransform() {
    return applyDisableRightToolbarTransform();
  },
  objectFit(value: string) {
    return applyObjectFit(value);
  },
  playbackrate(rate: number) {
    return applyPlaybackrate(rate);
  },
  allowSelectTitleText() {
    return applyAllowSelectTitleText();
  },
  playerCollectShowScroll() {
    return applyPlayerCollectShowScroll();
  },
  commentTimeJump() {
    return applyCommentTimeJump();
  },
};
