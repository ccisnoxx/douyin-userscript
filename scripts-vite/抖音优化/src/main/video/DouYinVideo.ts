import { addStyle } from "@/env";
import { defineActionFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import blockCSS from "./css/block.css?raw";

/**
 * 单个视频页面
 */
export const DouYinVideo = {
  init() {
    douYinFeatureRuntime.register(
      defineActionFeature({
        id: "dy-video-block-css",
        scope: "route",
        matchRoute: (route) => route.isVideo,
        mount: () => addStyle(blockCSS),
      })
    );
  },
};
