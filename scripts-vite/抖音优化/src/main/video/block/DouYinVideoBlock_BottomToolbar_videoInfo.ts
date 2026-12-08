import { $$, DOMUtils, log } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";
import { acquirePlayerBlockRole, PLAYER_BLOCK_ATTR } from "./PlayerBlockAttributeSync";

/**
 * 底部工具栏 - 视频信息区域
 */
export const DouYinVideoBlock_BottomToolbar_videoInfo = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-video-bottom-shieldVideoInfoWrap", () => this.blockVideoInfoWrap()],
      ["dy-video-blockClickRecommend", () => this.blockClickRecommend()],
      ["dy-video-blockTitleTopTag", () => this.blobkTitleTopTag()],
      ["dy-video-bottom-shieldVideoUnderTitleTag", () => this.blockVideoUnderTitleTag()],
      ["dy-video-blockVideoTag", () => this.blockVideoTag()],
      ["dy-video-blockAIIdentifyTheScreen", () => this.blockAIIdentifyTheScreen()],
      ["dy-video-blockClickUpdateReminder", () => this.blockClickUpdateReminder()],
      ["dy-video-blockAuthorDeclaration", () => this.blockAuthorDeclaration()],
    ];
    douYinFeatureRuntime.registerMany(
      bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-video-block-bottom-info:${key}`,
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
   * 【屏蔽】视频信息
   */
  blockVideoInfoWrap() {
    log.info("【屏蔽】视频信息");
    return [
      addBlockCSS(
        "#video-info-wrap",
        // 直播的信息区域
        '[data-e2e="feed-live"] [data-e2e="basicPlayer"] > div:has([aria-label*="直播"])',
        '[data-e2e="feed-live"] .douyin-player > div:has(a[href])'
      ),
      this.blockClickRecommend(),
      ...this.blobkTitleTopTag(),
    ];
  },
  /**
   * 【屏蔽】点击推荐或共xx人推荐
   */
  blockClickRecommend() {
    log.info(`【屏蔽】点击推荐或共xx人推荐`);
    return addBlockCSS(".xgplayer-recommend-tag");
  },
  /**
   * 【屏蔽】视频标题上面的标签
   *
   * - 每周精选
   * - 抖音精选
   * - 游戏评分
   * - 购物
   */
  blobkTitleTopTag() {
    log.info(`【屏蔽】视频标题上面的标签`);
    return [
      acquirePlayerBlockRole("title-top-tag"),
      addBlockCSS(
        `[${PLAYER_BLOCK_ATTR["title-top-tag"]}="true"]`,
        // 购物
        ".player-position-box-bottom .xgplayer-shop-anchor"
      ),
    ];
  },
  /**
   * 【屏蔽】视频标题下的标签
   */
  blockVideoUnderTitleTag() {
    log.info(`【屏蔽】视频标题下的标签`);
    return [addBlockCSS("#video-info-wrap .under-title-tag", '.video-info-detail [data-e2e="video-desc"] + div')];
  },
  /**
   * 【屏蔽】视频标签
   */
  blockVideoTag() {
    log.info(`【屏蔽】视频标签`);
    return [
      acquirePlayerBlockRole("video-tag"),
      addBlockCSS(
        '[data-e2e="video-desc"] span > a[href*="douyin.com/search"]',
        `[data-e2e="video-desc"] span[${PLAYER_BLOCK_ATTR["video-tag"]}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】识别画面
   */
  blockAIIdentifyTheScreen() {
    log.info(`【屏蔽】识别画面`);
    return [acquirePlayerBlockRole("ai-screen"), addBlockCSS(`[${PLAYER_BLOCK_ATTR["ai-screen"]}="true"]`)];
  },
  /**
   * 【屏蔽】及时接收作品更新提醒
   */
  blockClickUpdateReminder() {
    const reminderKeyword = "及时接收作品更新提醒";
    const collectReminderElements = (batch: DouYinMutationBatch): HTMLElement[] => {
      if (batch.isFullScan) {
        return Array.from($$<HTMLElement>(".basePlayerContainer div:has(>div>div):contains('及时接收作品更新提醒')"));
      }
      const affectedContainers = new Set<HTMLElement>();
      const inspectNode = ($el: Element) => {
        if (!$el.textContent?.includes(reminderKeyword)) {
          return;
        }
        const $container = $el.closest<HTMLElement>(".basePlayerContainer");
        if ($container) {
          affectedContainers.add($container);
          return;
        }
        $el.querySelectorAll<HTMLElement>(".basePlayerContainer").forEach(($childContainer) => {
          affectedContainers.add($childContainer);
        });
      };
      batch.addedElements.forEach(inspectNode);
      batch.mutationTargets.forEach(inspectNode);
      if (affectedContainers.size === 0) {
        return [];
      }
      const reminders = new Set<HTMLElement>();
      affectedContainers.forEach(($container) => {
        $$<HTMLElement>("div:has(>div>div):contains('及时接收作品更新提醒')", $container).forEach(($el) => {
          reminders.add($el);
        });
      });
      return Array.from(reminders);
    };
    const stopObserver = DouYinMutationScheduler.register({
      id: "video.block.clickUpdateReminder",
      scope: "player",
      target: document,
      config: {
        subtree: true,
        childList: true,
      },
      mutationSelectors: [".basePlayerContainer"],
      immediate: true,
      priority: "idle",
      run: (batch) => {
        if (DouYinRouter.isLive()) {
          return;
        }
        const $reminder = collectReminderElements(batch);
        // 修复因移除导致视频信息为归为问题
        if ($reminder.length) {
          for (const $reminderItem of $reminder) {
            const $basePlayerContainer = $reminderItem.closest<HTMLElement>(".basePlayerContainer");
            const $videoInfoDetail = $basePlayerContainer?.querySelector<HTMLElement>(".video-info-detail");
            if ($videoInfoDetail) {
              DOMUtils.css($videoInfoDetail, "padding-bottom", "8px");
            }
          }
          DOMUtils.remove($reminder);
          log.success(`【屏蔽】及时接收作品更新提醒`);
        }
      },
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });
    return [
      () => {
        stopObserver();
      },
    ];
  },
  /**
   * 【屏蔽】作者声明
   */
  blockAuthorDeclaration() {
    log.info(`【屏蔽】作者声明`);
    return [
      acquirePlayerBlockRole("safety-bar"),
      addBlockCSS("a.safetyBar", `[${PLAYER_BLOCK_ATTR["safety-bar"]}="true"]`),
    ];
  },
};
