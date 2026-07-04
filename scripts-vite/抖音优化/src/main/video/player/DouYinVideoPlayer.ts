/**
 * Video player feature facade.
 *
 * This file keeps the stable public entry and setting bindings while behavior
 * lives in focused player modules.
 */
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
import { registerVideoPlayerSettingBindings } from "./DouYinVideoPlayerSettings";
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
    registerVideoPlayerSettingBindings(this);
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
