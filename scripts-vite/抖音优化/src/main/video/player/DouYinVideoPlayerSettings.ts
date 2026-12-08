/**
 * Setting bindings for the video player facade.
 *
 * The target is explicit so this module can map Panel settings to public player
 * actions without importing the facade and creating a back-dependency.
 */
import { utils } from "@/env";
import type { DouYinLifecycleCleanupResult } from "@/lifecycle/DouYinLifecycle";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  getDouYinVideoSubRouteVariant,
  isDouYinNonLiveIndexRoute,
  serializeFeatureStateKey,
  type FeatureCleanupResult,
} from "@/runtime/FeatureRuntime";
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
  return douYinFeatureRuntime.registerMany([
    {
      id: "dy-video-player-full-screen",
      scope: "route",
      settings: [DouYinVideoPlayerSettingRegistry.fullScreen.key],
      matchRoute: isDouYinNonLiveIndexRoute,
      resolveStateKey: ({ route, settings }) => {
        const key = DouYinVideoPlayerSettingRegistry.fullScreen.key;
        if (!settings.isEnabled(key)) {
          return null;
        }
        const mode = settings.get<VideoPlayerFullScreenMode>(key);
        if (mode === "mouseEnterShow") {
          return serializeFeatureStateKey(mode);
        }
        // `true` and `"bottomInfoWrap-rightToolBar"` inject sub-route-dependent blockSearchFloatingBar CSS.
        return `${serializeFeatureStateKey(mode)}:${getDouYinVideoSubRouteVariant(route)}`;
      },
      mount: ({ settings }) => {
        const mode = settings.get<VideoPlayerFullScreenMode>(DouYinVideoPlayerSettingRegistry.fullScreen.key);
        return target.fullScreen(mode) as FeatureCleanupResult;
      },
    },
    defineMenuFeature({
      id: "dy-video-player-parse-video",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.parseVideo.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.supportVideoDownloader() as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-hook-copy-link",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.hookCopyLinkButton.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.hookCopyLinkButton() as FeatureCleanupResult,
    }),
    defineMenuFeature<[boolean, number]>({
      id: "dy-video-player-auto-enter-fullscreen",
      scope: "route",
      keys: VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS,
      matchRoute: isDouYinNonLiveIndexRoute,
      remountOnRouteChange: true,
      trackValues: false,
      isEnabled: ({ route, settings }) => {
        const [mainKey, childKey] = VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS;
        const mainValue = settings.isEnabled(mainKey);
        const childValue = settings.get<number>(childKey);
        if (route.isSearch && mainValue) {
          if (childValue == 1) {
            return true;
          }
          if (childValue == 0) {
            return false;
          }
        }
        return mainValue;
      },
      mount: ({ signal }) => target.autoEnterElementFullScreen(false, true, { signal }),
    }),
    defineMenuFeature<"" | VideoPlayerDoubleClickAction>({
      id: "dy-video-player-double-click-action",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.doubleClickAction.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      isEnabled: ({ settings }) => {
        const key = DouYinVideoPlayerSettingRegistry.doubleClickAction.key;
        if (settings.isDisabled(key)) {
          return false;
        }
        const value = settings.get<string>(key);
        return Boolean(value) && value !== "";
      },
      mount: ({ value }) => {
        if (value === "") {
          return;
        }
        return target.doubleClickAction(value) as FeatureCleanupResult;
      },
    }),
    defineMenuFeature<[boolean, string]>({
      id: "dy-video-player-background-color",
      scope: "route",
      keys: VIDEO_PLAYER_BACKGROUND_COLOR_SETTING_KEYS,
      matchRoute: isDouYinNonLiveIndexRoute,
      mount: ({ value }) => target.changeBackgroundColor(value[1]) as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-remove-style-bottom",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.removeStyleBottom.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.removeStyleBottom() as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-disable-right-toolbar-transform",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.disableRightToolbarTransform.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.disableRightToolbarTransform() as FeatureCleanupResult,
    }),
    {
      id: "dy-video-choose-quality",
      scope: "route",
      settings: [DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key],
      matchRoute: isDouYinNonLiveIndexRoute,
      remountOnRouteChange: true,
      resolveStateKey: ({ settings }) => {
        const key = DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key;
        if (settings.isDisabled(key)) {
          return null;
        }
        const value = settings.get<number>(key, DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.defaultValue);
        return String(value);
      },
      mount: ({ settings }) => {
        const mode = settings.get<number>(
          DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key,
          DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.defaultValue
        );
        return target.chooseQuality(mode);
      },
    },
    defineMenuFeature<string>({
      id: "dy-video-player-object-fit",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.objectFit.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      mount: ({ value }) => target.objectFit(value) as FeatureCleanupResult,
    }),
    defineMenuFeature<[boolean, number | string]>({
      id: "dy-video-player-playback-rate",
      scope: "route",
      keys: VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS,
      matchRoute: isDouYinNonLiveIndexRoute,
      isEnabled: ({ settings }) => {
        const [enableKey, rateKey] = VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS;
        if (!settings.isEnabled(enableKey)) {
          return false;
        }
        const rate = settings.get<number | string>(rateKey);
        return !utils.isNull(rate) && Boolean(rate);
      },
      mount: ({ value }) => {
        const rate = value[1];
        if (utils.isNull(rate)) {
          return;
        }
        return target.playbackrate(rate) as FeatureCleanupResult;
      },
    }),
    defineMenuFeature({
      id: "dy-video-player-allow-select-title",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.allowSelectTitleText.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.allowSelectTitleText() as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-collect-show-scroll",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.playerCollectShowScroll.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.playerCollectShowScroll() as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-wait-remove-pause-dialog",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.waitToRemovePauseDialog.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      trackValues: false,
      mount: () => target.waitToRemovePauseDialog() as FeatureCleanupResult,
    }),
    defineMenuFeature<"info" | "controls" | "info-controls">({
      id: "dy-video-player-auto-hide-bottom-controls",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.autoHideBottomControls.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      mount: ({ value }) => target.autoHideBottomControls(value) as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-right-toolbar-auto-hide",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.rightToolBarAutoHide.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      trackValues: false,
      mount: () => target.rightToolBarAutoHide() as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-comment-time-jump",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.commentTimeJump.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      trackValues: false,
      mount: () => target.commentTimeJump() as FeatureCleanupResult,
    }),
    defineMenuFeature({
      id: "dy-video-player-show-complete-counts",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.showLikeCommentCollectShareCount.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      trackValues: false,
      mount: () => target.showCompleteLikeCommentCollectShareCount() as FeatureCleanupResult,
    }),
  ]);
}
