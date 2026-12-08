import { log } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";

export const DouYinVideoBlock_RightMenu = {
  $data: {
    /**
     * 右键菜单的通用选择器
     */
    menuSelector: '.basePlayerContainer div:not(.danmu) div[style*="top:"][style*="left:"]:not([style*="transform:"])',
    /**
     * 右键菜单的通用选择器（仅推荐/搜索）
     */
    menuSelector_sliderVideo:
      '#sliderVideo .basePlayerContainer div:not(.danmu) div[style*="top:"][style*="left:"]:not([style*="transform:"])',
    /**
     * 右键菜单的通用选择器（仅合集/详情）
     */
    menuSelector_slideMode: `#slideMode .basePlayerContainer div:not(.danmu) div[style*="top:"][style*="left:"]:not([style*="transform:"])`,
    /**
     * 右键菜单的通用选择器（仅单个视频）
     */
    menuSelector_onlyVideo: `.video-detail-container .basePlayerContainer div:not(.danmu) div[style*="top:"][style*="left:"]:not([style*="transform:"])`,
  },
  $el: {
    hideMenuStyle: null as null | HTMLStyleElement,
  },
  init() {
    const items: {
      key: string;
      dependsOnVideoRoute?: boolean;
      callback: () => FeatureSyncCleanupResult;
    }[] = [
      { key: "dy-video-player-block-right-menu-clearScreen", callback: () => this.clearScreen() },
      { key: "dy-video-player-block-right-menu-comment", callback: () => this.comment() },
      { key: "dy-video-player-block-right-menu-like", callback: () => this.like() },
      { key: "dy-video-player-block-right-menu-enterAuthorHomePage", callback: () => this.enterAuthorHomePage() },
      { key: "dy-video-player-block-right-menu-recommendToFriends", callback: () => this.recommendToFriends() },
      { key: "dy-video-player-block-right-menu-share", dependsOnVideoRoute: true, callback: () => this.share() },
      { key: "dy-video-player-block-right-menu-notInterested", callback: () => this.notInterested() },
      { key: "dy-video-player-block-right-menu-feedback", dependsOnVideoRoute: true, callback: () => this.feedback() },
      { key: "dy-video-player-block-right-menu-report", dependsOnVideoRoute: true, callback: () => this.report() },
      {
        key: "dy-video-player-block-right-menu-enterDetailsPage",
        dependsOnVideoRoute: true,
        callback: () => this.enterDetailsPage(),
      },
    ];
    const allKeys = items.map((item) => item.key);
    douYinFeatureRuntime.registerMany([
      ...items.map((item) => ({
        id: `dy-video-block-right-menu:${item.key}`,
        scope: "route" as const,
        settings: [item.key],
        matchRoute: isDouYinNonLiveIndexRoute,
        resolveStateKey: ({
          route,
          settings,
        }: {
          route: ReturnType<typeof DouYinRouter.getSnapshot>;
          settings: { isEnabled: (key: string) => boolean };
        }) => {
          if (!settings.isEnabled(item.key)) {
            return null;
          }
          return item.dependsOnVideoRoute ? (route.isVideo ? "video" : "default") : "enabled";
        },
        mount: item.callback,
      })),
      defineMenuFeature({
        id: "dy-video-block-right-menu:all",
        scope: "route",
        keys: allKeys,
        mode: "and",
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => {
          const $style = addBlockCSS(
            this.$data.menuSelector,
            this.$data.menuSelector_sliderVideo,
            this.$data.menuSelector_slideMode,
            this.$data.menuSelector_onlyVideo
          );
          this.$el.hideMenuStyle = $style ?? null;
          return () => {
            $style?.remove();
            if (this.$el.hideMenuStyle === $style) {
              this.$el.hideMenuStyle = null;
            }
          };
        },
      }),
    ]);
  },
  /**
   * 【屏蔽】清屏
   */
  clearScreen() {
    log.info(`【屏蔽】右键菜单-清屏`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(1):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】评论
   */
  comment() {
    log.info(`【屏蔽】右键菜单-评论`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(2):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】赞
   */
  like() {
    log.info(`【屏蔽】右键菜单-赞`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(3):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】进入作者主页
   */
  enterAuthorHomePage() {
    log.info(`【屏蔽】右键菜单-进入作者主页`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(4):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】推荐给朋友
   */
  recommendToFriends() {
    log.info(`【屏蔽】右键菜单-推荐给朋友`);
    return addBlockCSS(
      `${this.$data.menuSelector_slideMode} > *:nth-child(5):not([data-danmu-id]):not(:empty)`,
      `${this.$data.menuSelector_sliderVideo} > *:nth-child(5):not([data-danmu-id]):not(:empty)`
    );
  },
  /**
   * 【屏蔽】分享
   */
  share() {
    log.info(`【屏蔽】右键菜单-分享`);
    if (DouYinRouter.isVideo()) {
      return addBlockCSS(`${this.$data.menuSelector_onlyVideo} > *:nth-child(5):not([data-danmu-id]):not(:empty)`);
    }
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(6):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】不感兴趣
   */
  notInterested() {
    log.info(`【屏蔽】右键菜单-不感兴趣`);
    // 在进入详情页时，此选项没有
    return addBlockCSS(`${this.$data.menuSelector_sliderVideo} > *:nth-child(7):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】意见反馈
   */
  feedback() {
    log.info(`【屏蔽】右键菜单-意见反馈`);
    if (DouYinRouter.isVideo()) {
      return addBlockCSS(`${this.$data.menuSelector_onlyVideo} > *:nth-last-child(2):not([data-danmu-id]):not(:empty)`);
    }
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-last-child(3):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】举报
   */
  report() {
    log.info(`【屏蔽】右键菜单-举报`);
    if (DouYinRouter.isVideo()) {
      return addBlockCSS(`${this.$data.menuSelector_onlyVideo} > *:nth-last-child(1):not([data-danmu-id]):not(:empty)`);
    }
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-last-child(2):not([data-danmu-id]):not(:empty)`);
  },
  /**
   * 【屏蔽】进入详情页
   */
  enterDetailsPage() {
    log.info(`【屏蔽】右键菜单-进入详情页`);
    if (DouYinRouter.isVideo()) {
      return;
    }
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-last-child(1):not([data-danmu-id]):not(:empty)`);
  },
};

export const DouYinVideoBlock_RightMenu_Live = {
  $data: {
    /**
     * 右键菜单的通用选择器
     */
    menuSelector: '[data-e2e="feed-live"] div[style*="top:"][style*="left:"]:not([style*="transform:"])',
  },
  $el: {
    hideMenuStyle: null as null | HTMLStyleElement,
  },
  init() {
    const items: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-video-player-block-right-menu-live-not-interested", () => this.notInterested()],
      ["dy-video-player-block-right-menu-live-report", () => this.report()],
      ["dy-video-player-block-right-menu-live-open-blank-room", () => this.openBlankRoom()],
    ];
    douYinFeatureRuntime.registerMany([
      ...items.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-video-block-right-menu-live:${key}`,
          scope: "route",
          keys: key,
          matchRoute: isDouYinNonLiveIndexRoute,
          trackValues: false,
          mount: mountFn,
        })
      ),
      defineMenuFeature({
        id: "dy-video-block-right-menu-live:all",
        scope: "route",
        keys: items.map(([key]) => key),
        mode: "and",
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => {
          const $style = addBlockCSS(`${this.$data.menuSelector}`);
          this.$el.hideMenuStyle = $style ?? null;
          return () => {
            $style?.remove();
            if (this.$el.hideMenuStyle === $style) {
              this.$el.hideMenuStyle = null;
            }
          };
        },
      }),
    ]);
  },
  /**
   * 【屏蔽】不感兴趣
   */
  notInterested() {
    log.info(`【屏蔽】右键菜单-直播间-不感兴趣`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(1):not(:empty)`);
  },
  /**
   * 【屏蔽】举报
   */
  report() {
    log.info(`【屏蔽】右键菜单-直播间-举报`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(2):not(:empty)`);
  },
  /**
   * 【屏蔽】在新标签页打开直播间
   */
  openBlankRoom() {
    log.info(`【屏蔽】右键菜单-直播间-在新标签页打开直播间`);
    return addBlockCSS(`${this.$data.menuSelector} > *:nth-child(3):not(:empty)`);
  },
};
