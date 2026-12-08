import { log } from "@/env";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";

export const DouYinVideoPlayerBlockMouseHoverTip = {
  init() {
    douYinFeatureRuntime.batch(() => {
      // 右侧工具栏的
      DouYinVideoPlayerBlockMouseHoverTip_RightToolBar.init();

      // 底部工具栏的
      DouYinVideoPlayerBlockMouseHoverTip_BottomToolBar.init();
    });
  },
};

export const DouYinVideoPlayerBlockMouseHoverTip_RightToolBar = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-video-mouseHoverTip-rightToolBar-enterUserHome", () => this.blockEnterUserHomeMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-follow", () => this.blockFollowMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-addLike", () => this.blockAddLikeMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-comment", () => this.blockCommentMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-collect", () => this.blockCollectMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-share", () => this.blockShareMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-seeCorrelation", () => this.blockSeeCorrelationMouseHoverTip()],
      ["dy-video-mouseHoverTip-rightToolBar-more", () => this.blockMoreMouseHoverTip()],
    ];
    douYinFeatureRuntime.registerMany(
      bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-video-hover-tip-right:${key}`,
          scope: "route",
          keys: key,
          matchRoute: isDouYinNonLiveIndexRoute,
          trackValues: false,
          mount: mountFn,
        })
      )
    );
  },
  /**
   * 禁用进入作者主页按钮的悬浮提示
   */
  blockEnterUserHomeMouseHoverTip() {
    log.info(`禁用进入作者主页按钮的悬浮提示`);
    return addBlockCSS(`.positionBox div > div:has( >a[data-e2e="video-avatar"]) + .semi-portal`);
  },
  /**
   * 禁用关注按钮的悬浮提示
   */
  blockFollowMouseHoverTip() {
    log.info(`禁用关注按钮的悬浮提示`);
    return addBlockCSS(`div[data-e2e="feed-follow-icon"]  .semi-portal`);
  },
  /**
   * 禁用点赞按钮的悬浮提示
   */
  blockAddLikeMouseHoverTip() {
    log.info(`禁用点赞按钮的悬浮提示`);
    return addBlockCSS(`div[data-e2e="video-player-digg"] + .semi-portal`);
  },
  /**
   * 禁用评论按钮的悬浮提示
   */
  blockCommentMouseHoverTip() {
    log.info(`禁用评论按钮的悬浮提示`);
    return addBlockCSS(`div[data-e2e="feed-comment-icon"] + .semi-portal`);
  },
  /**
   * 禁用收藏按钮的悬浮提示
   */
  blockCollectMouseHoverTip() {
    log.info(`禁用收藏按钮的悬浮提示`);
    return addBlockCSS(`div[data-e2e="video-player-collect"] + .semi-always-dark`);
  },
  /**
   * 禁用分享按钮的悬浮提示
   */
  blockShareMouseHoverTip() {
    log.info(`禁用分享按钮的悬浮提示`);
    return addBlockCSS(`div[data-e2e="video-share-container"]`);
  },
  /**
   * 禁用看相关推荐按钮的悬浮提示
   */
  blockSeeCorrelationMouseHoverTip() {
    log.info(`禁用看相关推荐按钮的悬浮提示`);
    return addBlockCSS(`.positionBox div:has(+[data-e2e="video-play-more"]) .semi-portal`);
  },
  /**
   * 禁用更多按钮的悬浮提示
   */
  blockMoreMouseHoverTip() {
    log.info(`禁用更多按钮的悬浮提示`);
    return addBlockCSS(`[data-e2e="video-play-more"] > div:has([data-e2e="more-music-detail"])`);
  },
};

export const DouYinVideoPlayerBlockMouseHoverTip_BottomToolBar = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-video-mouseHoverTip-bottomToolBar-automaticBroadcast", () => this.blockAutomaticBroadcast()],
      ["dy-video-mouseHoverTip-bottomToolBar-clearScreen", () => this.blockClearScreenMouseHoverTip()],
      ["dy-video-mouseHoverTip-bottomToolBar-watchLater", () => this.blockWatchLaterMouseHoverTip()],
      ["dy-video-mouseHoverTip-bottomToolBar-pageFullScreen", () => this.blockPageFullScreenMouseHoverTip()],
      ["dy-video-mouseHoverTip-bottomToolBar-fullScreen", () => this.blockFullScreenMouseHoverTip()],
    ];
    douYinFeatureRuntime.registerMany(
      bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-video-hover-tip-bottom:${key}`,
          scope: "route",
          keys: key,
          matchRoute: isDouYinNonLiveIndexRoute,
          trackValues: false,
          mount: mountFn,
        })
      )
    );
  },
  /**
   * 禁用自动连播按钮的悬浮提示
   */
  blockAutomaticBroadcast() {
    log.info(`禁用自动连播按钮的悬浮提示`);
    return addBlockCSS(`div[data-e2e="video-player-auto-play"] + .xgTips`);
  },
  /**
   * 禁用清屏按钮的悬浮提示
   */
  blockClearScreenMouseHoverTip() {
    log.info(`禁用清屏按钮的悬浮提示`);
    return addBlockCSS(`.xgplayer-immersive-switch-setting .xgTips`);
  },
  /**
   * 禁用稍后再看按钮的悬浮提示
   */
  blockWatchLaterMouseHoverTip() {
    log.info(`禁用稍后再看按钮的悬浮提示`);
    return addBlockCSS(`.xgplayer-watch-later .xgTips`, `.xgplayer-watch-later-item + .xgTips`);
  },
  /**
   * 禁用网页全屏按钮的悬浮提示
   */
  blockPageFullScreenMouseHoverTip() {
    log.info(`禁用网页全屏按钮的悬浮提示`);
    return addBlockCSS(`.xgplayer-page-full-screen .xgTips`);
  },
  /**
   * 禁用全屏按钮的悬浮提示
   */
  blockFullScreenMouseHoverTip() {
    log.info(`禁用全屏按钮的悬浮提示`);
    return addBlockCSS(`.xgplayer-fullscreen .xg-tips`);
  },
};
