/**
 * Setting bindings for the video player facade.
 *
 * The target is explicit so this module can map Panel settings to public player
 * actions without importing the facade and creating a back-dependency.
 */
import { utils } from "@/env";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  getDouYinVideoSubRouteVariant,
  isDouYinNonLiveIndexRoute,
  serializeFeatureStateKey,
  type FeatureCleanupResult,
} from "@/runtime/FeatureRuntime";
import type { VideoPlayerDoubleClickAction, VideoPlayerFullScreenMode } from "./DouYinVideoPlayerTypes";
import {
  DouYinVideoPlayerSettingRegistry,
  VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS,
  VIDEO_PLAYER_BACKGROUND_COLOR_SETTING_KEYS,
  VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS,
} from "./DouYinVideoPlayerSettingsRegistry";

export type VideoPlayerSettingBindingTarget = {
  fullScreen(mode: VideoPlayerFullScreenMode): FeatureCleanupResult;
  autoEnterElementFullScreen(
    userKeyBoard?: boolean,
    isWebSiteFullScreen?: boolean,
    options?: { signal?: AbortSignal }
  ): FeatureCleanupResult;
  doubleClickAction(action: VideoPlayerDoubleClickAction): FeatureCleanupResult;
  chooseQuality(mode?: number): FeatureCleanupResult;
  supportVideoDownloader($parseNode?: Element): FeatureCleanupResult;
  hookCopyLinkButton(): FeatureCleanupResult;
  changeBackgroundColor(color: string): FeatureCleanupResult;
  autoHideBottomControls(value: "info" | "controls" | "info-controls"): FeatureCleanupResult;
  rightToolBarAutoHide(): FeatureCleanupResult;
  waitToRemovePauseDialog(): FeatureCleanupResult;
  removeStyleBottom(): FeatureCleanupResult;
  disableRightToolbarTransform(): FeatureCleanupResult;
  objectFit(value: string): FeatureCleanupResult;
  playbackrate(rate: number | string): FeatureCleanupResult;
  allowSelectTitleText(): FeatureCleanupResult;
  playerCollectShowScroll(): FeatureCleanupResult;
  commentTimeJump(): FeatureCleanupResult;
  showCompleteLikeCommentCollectShareCount(): FeatureCleanupResult;
};

export function registerVideoPlayerSettingBindings(target: VideoPlayerSettingBindingTarget) {
  const routeSwitch = (id: string, keys: string, mount: () => FeatureCleanupResult, options?: { waitDomReady: true }) =>
    defineMenuFeature({
      id,
      scope: "route",
      keys,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount,
      ...options,
    });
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
        return target.fullScreen(mode);
      },
    },
    defineMenuFeature({
      id: "dy-video-player-parse-video",
      scope: "route-family",
      keys: DouYinVideoPlayerSettingRegistry.parseVideo.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      trackValues: false,
      mount: () => target.supportVideoDownloader(),
    }),
    routeSwitch("dy-video-player-hook-copy-link", DouYinVideoPlayerSettingRegistry.hookCopyLinkButton.key, () =>
      target.hookCopyLinkButton()
    ),
    defineMenuFeature<[boolean, number]>({
      id: "dy-video-player-auto-enter-fullscreen",
      scope: "route-instance",
      keys: VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS,
      matchRoute: isDouYinNonLiveIndexRoute,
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
        return target.doubleClickAction(value);
      },
    }),
    defineMenuFeature<[boolean, string]>({
      id: "dy-video-player-background-color",
      scope: "route",
      keys: VIDEO_PLAYER_BACKGROUND_COLOR_SETTING_KEYS,
      matchRoute: isDouYinNonLiveIndexRoute,
      mount: ({ value }) => target.changeBackgroundColor(value[1]),
    }),
    routeSwitch("dy-video-player-remove-style-bottom", DouYinVideoPlayerSettingRegistry.removeStyleBottom.key, () =>
      target.removeStyleBottom()
    ),
    routeSwitch(
      "dy-video-player-disable-right-toolbar-transform",
      DouYinVideoPlayerSettingRegistry.disableRightToolbarTransform.key,
      () => target.disableRightToolbarTransform()
    ),
    {
      id: "dy-video-choose-quality",
      // 手动选档跟随作品。仅 URL 变化时保留，切换播放器由 activechange 接管。
      scope: "route-family",
      settings: [DouYinVideoPlayerSettingRegistry.chooseVideoDefinition.key],
      matchRoute: isDouYinNonLiveIndexRoute,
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
      mount: ({ value }) => target.objectFit(value),
    }),
    defineMenuFeature<[boolean, number | string]>({
      id: "dy-video-player-playback-rate",
      scope: "route-family",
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
        return target.playbackrate(rate);
      },
    }),
    routeSwitch("dy-video-player-allow-select-title", DouYinVideoPlayerSettingRegistry.allowSelectTitleText.key, () =>
      target.allowSelectTitleText()
    ),
    routeSwitch(
      "dy-video-player-collect-show-scroll",
      DouYinVideoPlayerSettingRegistry.playerCollectShowScroll.key,
      () => target.playerCollectShowScroll()
    ),
    routeSwitch(
      "dy-video-player-wait-remove-pause-dialog",
      DouYinVideoPlayerSettingRegistry.waitToRemovePauseDialog.key,
      () => target.waitToRemovePauseDialog(),
      { waitDomReady: true }
    ),
    defineMenuFeature<"info" | "controls" | "info-controls">({
      id: "dy-video-player-auto-hide-bottom-controls",
      scope: "route",
      keys: DouYinVideoPlayerSettingRegistry.autoHideBottomControls.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      mount: ({ value }) => target.autoHideBottomControls(value),
    }),
    routeSwitch(
      "dy-video-player-right-toolbar-auto-hide",
      DouYinVideoPlayerSettingRegistry.rightToolBarAutoHide.key,
      () => target.rightToolBarAutoHide(),
      { waitDomReady: true }
    ),
    routeSwitch(
      "dy-video-player-comment-time-jump",
      DouYinVideoPlayerSettingRegistry.commentTimeJump.key,
      () => target.commentTimeJump(),
      { waitDomReady: true }
    ),
    defineMenuFeature({
      id: "dy-video-player-show-complete-counts",
      scope: "route-family",
      keys: DouYinVideoPlayerSettingRegistry.showLikeCommentCollectShareCount.key,
      matchRoute: isDouYinNonLiveIndexRoute,
      waitDomReady: true,
      trackValues: false,
      mount: () => target.showCompleteLikeCommentCollectShareCount(),
    }),
  ]);
}
