/**
 * Setting bindings for the video player facade.
 *
 * The target is explicit so this module can map Panel settings to public player
 * actions without importing the facade and creating a back-dependency.
 */
import { DOMUtils } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";
import type {
  VideoPlayerDoubleClickAction,
  VideoPlayerFullScreenMode,
  VideoPlayerRate,
} from "./DouYinVideoPlayerTypes";

export type VideoPlayerSettingBindingTarget = {
  fullScreen(mode: VideoPlayerFullScreenMode): unknown;
  autoEnterElementFullScreen(userKeyBoard?: boolean, isWebSiteFullScreen?: boolean): unknown;
  doubleClickAction(action: VideoPlayerDoubleClickAction): unknown;
  changeCommentToBottom(): unknown;
  chooseQuality(mode?: number): unknown;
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
  Panel.execMenuOnce("changeCommentToBottom", () => {
    return target.changeCommentToBottom();
  });
  Panel.execMenuOnce("fullScreen", (config) => {
    return target.fullScreen(config.value);
  });
  Panel.execMenuOnce("parseVideo", () => {
    return target.supportVideoDownloader();
  });
  Panel.execMenuOnce("dy-video-hookCopyLinkButton", () => {
    return target.hookCopyLinkButton();
  });
  Panel.exec(
    ["autoEnterElementFullScreen", "search-autoEnterElementFullScreen"],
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
  Panel.execMenuOnce("dy-video-doubleClickAction", (option) => {
    if (option.value === "") return;
    return target.doubleClickAction(option.value);
  });
  Panel.execMenuOnce(["dy-video-bgColor-enable", "dy-video-changeBackgroundColor"], (option) => {
    return target.changeBackgroundColor(option.value[1]);
  });
  Panel.execMenuOnce("repairProgressBar", () => {
    const result: unknown[] = [];
    Panel.onceExec("repairProgressBar", () => {
      result.push(...target.repairVideoProgressBar());
    });
    return result;
  });
  Panel.execMenuOnce("dy-video-gestureBackCloseComment", () => {
    return target.gestureBackCloseComment();
  });
  Panel.execMenuOnce("dy-video-removeStyle-bottom", () => {
    return target.removeStyleBottom();
  });
  Panel.execMenuOnce("dy-video-disableRightToolbarTransform", () => {
    return target.disableRightToolbarTransform();
  });
  target.chooseQuality(Panel.getValue("chooseVideoDefinition"));
  Panel.execMenuOnce("dy-video-object-fit", (option) => {
    return target.objectFit(option.value);
  });
  Panel.execMenuOnce(["dy-video-playbackrate", "dy-video-playbackrate-select-value"], (option) => {
    return target.playbackrate(option.value[1]);
  });
  Panel.execMenuOnce("dy-video-allowSelectTitleText", () => {
    return target.allowSelectTitleText();
  });
  Panel.execMenuOnce("dy-video-playerCollectShowScroll", () => {
    return target.playerCollectShowScroll();
  });
  DOMUtils.onReady(() => {
    target.chooseQuality(Panel.getValue("chooseVideoDefinition"));
    Panel.execMenuOnce("dy-video-waitToRemovePauseDialog", () => {
      return target.waitToRemovePauseDialog();
    });
    Panel.execMenuOnce("mobileMode", () => {
      return target.mobileMode();
    });
    Panel.execMenuOnce("dy-video-titleInfoAutoHide", () => {
      return target.titleInfoAutoHide();
    });
    Panel.execMenuOnce("dy-video-videoControlsAutoHide", () => {
      return target.videoControlsAutoHide();
    });
    Panel.execMenuOnce("dy-video-rightToolBarAutoHide", () => {
      return target.rightToolBarAutoHide();
    });
    Panel.execMenuOnce("dy-video-commentTimeJump", () => {
      return target.commentTimeJump();
    });
  });
}
