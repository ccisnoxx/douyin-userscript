import { addStyle, log } from "@/env";
import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";

export const DouYinFollowBlock = {
  init() {
    douYinFeatureRuntime.register(
      defineMenuFeature({
        id: "dy-follow-block-live-flashing-avatar",
        scope: "route",
        keys: "dy-follow-blockUserLiveFlashingAvatar",
        matchRoute: (route) => route.isFollow && !route.isLive,
        trackValues: false,
        mount: () => this.blockUserLiveFlashingAvatar(),
      })
    );
  },
  /**
   * 【屏蔽】用户直播时闪烁的头像
   */
  blockUserLiveFlashingAvatar() {
    log.info(`【屏蔽】用户直播时闪烁的头像`);
    return addStyle(/*css*/ `
    .route-scroll-container [data-e2e="follow-slide-avatar"] *{
        animation: none !important;
    }
    .route-scroll-container [data-e2e="follow-slide-avatar"] span{
        border: transparent;
    }
    .route-scroll-container [data-e2e="follow-slide-avatar"] img[src*="avatar-live"]{
        display: none !important;
    }
    `);
  },
};
