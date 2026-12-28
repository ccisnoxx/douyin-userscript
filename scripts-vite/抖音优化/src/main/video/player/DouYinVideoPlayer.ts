/**
 * Video player feature facade.
 *
 * This file keeps the stable public entry and setting bindings while behavior
 * lives in focused player modules.
 */
import { defineActionFeature, douYinFeatureRuntime, isDouYinNonLiveIndexRoute } from "@/runtime/FeatureRuntime";
import { DouYinVideoBlock } from "../block/DouYinVideoBlock";
import { douYinPlayerRuntime } from "./DouYinPlayerRuntime";
import { DouYinVideoMobileMode } from "./DouYinVideoMobileMode";
import { DouYinVideoPlayerBlockMouseHoverTip } from "./DouYinVideoPlayerBlockMouseHoverTip";
import { commentTimeJump } from "./DouYinVideoPlayerCommentTimeJump";
import { hookCopyLinkButton } from "./DouYinVideoPlayerCopyLink";
import { showCompleteLikeCommentCollectShareCount } from "./DouYinVideoPlayerCounts";
import { supportVideoDownloader } from "./DouYinVideoPlayerDownloader";
import { autoEnterElementFullScreen, doubleClickAction, fullScreen } from "./DouYinVideoPlayerFullscreen";
import { waitToRemovePauseDialog } from "./DouYinVideoPlayerPauseDialog";
import { chooseQuality, chooseVideoRate, objectFit, playbackrate } from "./DouYinVideoPlayerPlayback";
import { registerVideoPlayerSettingBindings } from "./DouYinVideoPlayerSettings";
import { DouYinVideoPlayerShortCut } from "./DouYinVideoPlayerShortCut";
import { DouYinVideoPlayerState } from "./DouYinVideoPlayerState";
import {
  allowSelectTitleText,
  autoHideBottomControls,
  changeBackgroundColor,
  disableRightToolbarTransform,
  playerCollectShowScroll,
  removeStyleBottom,
  rightToolBarAutoHide,
} from "./DouYinVideoPlayerStyles";

export type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

export const DouYinVideoPlayer = {
  $flag: DouYinVideoPlayerState,
  init() {
    douYinFeatureRuntime.batch(() => {
      douYinFeatureRuntime.registerMany([
        defineActionFeature({
          id: "dy-video-player-runtime",
          scope: "route-family",
          order: -30,
          matchRoute: isDouYinNonLiveIndexRoute,
          mount: () => douYinPlayerRuntime.start(),
        }),
        defineActionFeature({
          id: "dy-video-player-short-cut",
          scope: "global",
          order: 60,
          mount: () => DouYinVideoPlayerShortCut.init(),
        }),
      ]);
      DouYinVideoBlock.init();
      DouYinVideoPlayerBlockMouseHoverTip.init();
      DouYinVideoMobileMode.init();
      registerVideoPlayerSettingBindings(this);
    });
  },
  fullScreen,
  autoEnterElementFullScreen,
  doubleClickAction,
  changeCommentToBottom() {
    return DouYinVideoMobileMode.changeCommentToBottom();
  },
  chooseQuality,
  chooseVideoRate,
  supportVideoDownloader,
  hookCopyLinkButton,
  mobileMode() {
    return DouYinVideoMobileMode.mobileMode();
  },
  repairVideoProgressBar() {
    return DouYinVideoMobileMode.repairVideoProgressBar();
  },
  changeBackgroundColor,
  autoHideBottomControls,
  rightToolBarAutoHide,
  gestureBackCloseComment() {
    return DouYinVideoMobileMode.gestureBackCloseComment();
  },
  waitToRemovePauseDialog,
  removeStyleBottom,
  disableRightToolbarTransform,
  objectFit,
  playbackrate,
  allowSelectTitleText,
  playerCollectShowScroll,
  commentTimeJump,
  showCompleteLikeCommentCollectShareCount,
};
