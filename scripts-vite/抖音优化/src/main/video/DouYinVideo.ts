import { addStyle } from "@/env";
import { DouYinLifecycle } from "@/lifecycle/DouYinLifecycle";
import blockCSS from "./css/block.css?raw";

/**
 * 单个视频页面
 */
export const DouYinVideo = {
  init() {
    DouYinLifecycle.register("dy-video-block-css", "route", () => addStyle(blockCSS));
  },
};
