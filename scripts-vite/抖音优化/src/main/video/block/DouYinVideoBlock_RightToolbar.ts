import { addStyle, log } from "@/env";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";
import { PatchScope } from "@/utils/PatchScope";
import { acquirePlayerBlockRole, PLAYER_BLOCK_ATTR } from "./PlayerBlockAttributeSync";

/**
 * 右侧工具栏
 */
export const DouYinVideoBlock_RightToolbar = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["shieldPlaySwitchButton", () => this.shieldPlaySwitchButton()],
      ["blockAIDouYin", () => this.blockAIDouYin()],
      ["shieldAuthorAvatar", () => this.blockAuthorAvatar()],
      ["blockUserLiveSmallWindow", () => this.blockUserLiveSmallWindow()],
      ["dy-video-blockUserLiveFlashingAvatar", () => this.blockUserLiveFlashingAvatar()],
      ["shieldLikeButton", () => this.blockLikeButton()],
      ["shieldCommentButton", () => this.blockCommentButton()],
      ["shieldCollectionButton", () => this.blockCollectionButton()],
      ["shieldSharenButton", () => this.blockSharenButton()],
      ["shieldListenDouYinButton", () => this.blockListenDouYinButton()],
      ["shieldRelatedRecommendationsButton", () => this.blockRelatedRecommendationsButton()],
      ["shieldMoreButton", () => this.blockMoreButton()],
    ];
    douYinFeatureRuntime.registerMany(
      bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-video-block-right-toolbar:${key}`,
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
   * 【屏蔽】右侧工具栏
   */
  blockToolBar() {
    log.info(`【屏蔽】右侧工具栏`);
    return addBlockCSS(".slider-video .positionBox");
  },
  /**
   * 【屏蔽】切换播放↑↓
   */
  shieldPlaySwitchButton() {
    log.info("【屏蔽】切换播放↑↓");
    return [
      addBlockCSS(
        '.positionBox  .xgplayer-playswitch[data-state="normal"]',
        "div.xgplayer-playswitch",
        /* 全屏下的右侧的切换播放 */
        ".xgplayer-playswitch",
        /* 全屏下的直播视频的右侧的切换播放 */
        '[data-e2e="feed-live"]>div:has(svg path[d="M7.269 16.316a1.393 1.393 0 0 1 0-1.97l5.056-5.055a1.393 1.393 0 0 1 1.97 0l.011.011 5.045 5.045a1.393 1.393 0 1 1-1.97 1.97l-4.071-4.072-4.071 4.071a1.393 1.393 0 0 1-1.97 0z"])'
      ),
      addStyle(/*css*/ `
			div[data-e2e="slideList"]{
				/* 修复屏蔽后的视频宽度占据 */
				padding: 0px !important;
			}
			`),
    ];
  },
  /**
   * 【屏蔽】AI抖音
   */
  blockAIDouYin() {
    log.info(`【屏蔽】AI抖音`);

    const storageScope = new PatchScope({
      owner: "right-toolbar-block-ai-douyin",
      onError: (error) => {
        log.error("屏蔽 AI 抖音 Storage 还原失败", error);
      },
    });
    storageScope.patchStorage(window.localStorage, "aiEntryClose", "1");
    return [
      () => storageScope.restore(),
      acquirePlayerBlockRole("right-ai-douyin"),
      addBlockCSS(`[${PLAYER_BLOCK_ATTR["right-ai-douyin"]}="true"]`),
    ];
  },
  /**
   * 【屏蔽】作者头像
   */
  blockAuthorAvatar() {
    log.info("【屏蔽】作者头像");
    return [
      acquirePlayerBlockRole("right-author-avatar"),
      addBlockCSS(
        `.basePlayerContainer [data-e2e="video-avatar"]`,
        `[${PLAYER_BLOCK_ATTR["right-author-avatar"]}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】直播小窗
   */
  blockUserLiveSmallWindow() {
    log.info(`【屏蔽】直播小窗`);
    return [
      addBlockCSS(
        'a[href*="live.douyin.com"] + div[style*="absolute"]:has(#slider-card[data-e2e="feed-live"] a[href*="live.douyin.com"])',
        // 仅有边框的情况
        'a[href*="live.douyin.com"] + div[style*="absolute"]:empty',
        "body > .__pre_create_player__ .LivePlayer_PreCreatePlayer",
        '[data-e2e="feed-active-video"] .LivePlayer_Preview',
        // 仅有边框的情况
        '[data-e2e="feed-active-video"] a[href*="live.douyin.com/"]+[style*="absolute"]'
      ),
      addStyle(/*css*/ `
        [data-e2e="feed-live"] .LivePlayer_Preview{
          display: block !important;
        }
      `),
    ];
  },
  /**
   * 【屏蔽】右侧直播时闪烁的头像
   */
  blockUserLiveFlashingAvatar() {
    log.info(`【屏蔽】右侧直播时闪烁的头像`);
    return [
      acquirePlayerBlockRole("right-live-avatar-badge"),
      addBlockCSS(
        // 直播 文字
        '.basePlayerContainer a[href*="live.douyin.com"] img[src*="douyin_web/media/avatar-live"]',
        `[${PLAYER_BLOCK_ATTR["right-live-avatar-badge"]}="true"]`
      ),
      // 去除闪烁效果
      // 去除红色边框
      addStyle(/*css*/ `
      .basePlayerContainer a[href*="live.douyin.com"] .semi-avatar-wrapper .semi-avatar-additionalBorder{
        border: transparent !important;
      }
      .basePlayerContainer a[href*="live.douyin.com"] .semi-avatar-wrapper .semi-avatar{
        animation: none !important;
        border: 1px solid rgba(255,255,255,.06) !important;
      }
    `),
    ];
  },
  /**
   * 【屏蔽】点赞
   */
  blockLikeButton() {
    log.info("【屏蔽】点赞");
    return [
      acquirePlayerBlockRole("right-like"),
      addBlockCSS(`.basePlayerContainer [data-e2e="video-player-digg"]`, `[${PLAYER_BLOCK_ATTR["right-like"]}="true"]`),
    ];
  },
  /**
   * 【屏蔽】评论
   */
  blockCommentButton() {
    log.info("【屏蔽】评论");
    return [
      acquirePlayerBlockRole("right-comment"),
      addBlockCSS(
        `.basePlayerContainer [data-e2e="feed-comment-icon"]`,
        `[${PLAYER_BLOCK_ATTR["right-comment"]}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】收藏
   */
  blockCollectionButton() {
    log.info("【屏蔽】收藏");
    return [
      acquirePlayerBlockRole("right-collect"),
      addBlockCSS(
        `[${PLAYER_BLOCK_ATTR["right-collect"]}="true"]`,
        // 2024.7.2 新增其它的样式匹配
        '.basePlayerContainer div[data-e2e="video-player-collect"][data-e2e-state="video-player-no-collect"]'
      ),
    ];
  },
  /**
   * 【屏蔽】分享
   */
  blockSharenButton() {
    log.info("【屏蔽】分享");
    return [
      acquirePlayerBlockRole("right-share"),
      addBlockCSS(
        `.basePlayerContainer [data-e2e="video-player-share"]`,
        `[${PLAYER_BLOCK_ATTR["right-share"]}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】听抖音
   */
  blockListenDouYinButton() {
    log.info("【屏蔽】听抖音");
    return [acquirePlayerBlockRole("right-listen"), addBlockCSS(`[${PLAYER_BLOCK_ATTR["right-listen"]}="true"]`)];
  },
  /**
   * 【屏蔽】看相关
   */
  blockRelatedRecommendationsButton() {
    log.info("【屏蔽】看相关");
    return [
      acquirePlayerBlockRole("right-related"),
      addBlockCSS(`[${PLAYER_BLOCK_ATTR["right-related"]}="true"]`),
      addStyle(/*css*/ `
				/* 修复分享的悬浮框距离底部的高度 */
				[data-e2e="video-player-share"]+div[data-e2e="video-share-container"] > div:first-child{
					bottom: 0px !important;
				}
			`),
    ];
  },
  /**
   * 【屏蔽】更多
   */
  blockMoreButton() {
    log.info("【屏蔽】更多");
    return [
      acquirePlayerBlockRole("right-more"),
      addBlockCSS(
        `[${PLAYER_BLOCK_ATTR["right-more"]}="true"]`,
        // 2024.7.2 新增其它的样式匹配
        '.basePlayerContainer div[data-e2e="video-play-more"]'
      ),
      addStyle(/*css*/ `
				/* 修复分享的悬浮框距离底部的高度 */
				[data-e2e="video-player-share"]+div[data-e2e="video-share-container"] > div:first-child{
					bottom: 0px !important;
				}
			`),
    ];
  },
};
