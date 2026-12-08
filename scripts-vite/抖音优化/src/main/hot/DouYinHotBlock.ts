import { log } from "@/env";
import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";

export const DouYinHotBlock = {
  init() {
    douYinFeatureRuntime.register(
      defineMenuFeature({
        id: "dy-hot-block-right-hot-list",
        scope: "route",
        keys: "dy-hot-blockRightHotList",
        matchRoute: (route) => route.isHot,
        trackValues: false,
        mount: () => this.blockRightHotList(),
      })
    );
  },
  /**
   * 【屏蔽】右侧抖音热榜
   */
  blockRightHotList() {
    log.info(`【屏蔽】右侧抖音热榜`);
    return addBlockCSS('#douyin-right-container [data-e2e="feed-right-list-container"]');
  },
};
