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
import { commentTimeJump as applyCommentTimeJump } from "./DouYinVideoPlayerCommentTimeJump";
import { hookCopyLinkButton as applyHookCopyLinkButton } from "./DouYinVideoPlayerCopyLink";
import { showCompleteLikeCommentCollectShareCount as applyShowCompleteLikeCommentCollectShareCount } from "./DouYinVideoPlayerCounts";
import { supportVideoDownloader as applySupportVideoDownloader } from "./DouYinVideoPlayerDownloader";
import {
  autoEnterElementFullScreen as applyAutoEnterElementFullScreen,
  doubleClickAction as applyDoubleClickAction,
  fullScreen as applyFullScreen,
} from "./DouYinVideoPlayerFullscreen";
import { waitToRemovePauseDialog as applyWaitToRemovePauseDialog } from "./DouYinVideoPlayerPauseDialog";
import {
  chooseQuality as applyChooseQuality,
  chooseVideoRate as applyChooseVideoRate,
  objectFit as applyObjectFit,
  playbackrate as applyPlaybackrate,
} from "./DouYinVideoPlayerPlayback";
import { registerVideoPlayerSettingBindings } from "./DouYinVideoPlayerSettings";
import { DouYinVideoPlayerShortCut } from "./DouYinVideoPlayerShortCut";
import { DouYinVideoPlayerState } from "./DouYinVideoPlayerState";
import {
  allowSelectTitleText as applyAllowSelectTitleText,
  autoHideBottomControls as applyAutoHideBottomControls,
  changeBackgroundColor as applyChangeBackgroundColor,
  disableRightToolbarTransform as applyDisableRightToolbarTransform,
  playerCollectShowScroll as applyPlayerCollectShowScroll,
  removeStyleBottom as applyRemoveStyleBottom,
  rightToolBarAutoHide as applyRightToolBarAutoHide,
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
    douYinFeatureRuntime.batch(() => {
      douYinFeatureRuntime.registerMany([
        defineActionFeature({
          id: "dy-video-player-runtime",
          scope: "route",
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
  fullScreen(mode: VideoPlayerFullScreenMode) {
    return applyFullScreen(mode);
  },
  autoEnterElementFullScreen(userKeyBoard = false, isWebSiteFullScreen = true, options?: { signal?: AbortSignal }) {
    return applyAutoEnterElementFullScreen(userKeyBoard, isWebSiteFullScreen, options);
  },
  doubleClickAction(action: VideoPlayerDoubleClickAction) {
    return applyDoubleClickAction(action);
  },
  changeCommentToBottom() {
    return DouYinVideoMobileMode.changeCommentToBottom();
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
    return DouYinVideoMobileMode.mobileMode();
  },
  repairVideoProgressBar() {
    return DouYinVideoMobileMode.repairVideoProgressBar();
  },
  changeBackgroundColor(color: string) {
    return applyChangeBackgroundColor(color);
  },
  autoHideBottomControls(value: "info" | "controls" | "info-controls") {
    return applyAutoHideBottomControls(value);
  },
  rightToolBarAutoHide() {
    return applyRightToolBarAutoHide();
  },
  gestureBackCloseComment() {
    return DouYinVideoMobileMode.gestureBackCloseComment();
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
  playbackrate(rate: number | string) {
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
  showCompleteLikeCommentCollectShareCount() {
    return applyShowCompleteLikeCommentCollectShareCount();
  },
};
