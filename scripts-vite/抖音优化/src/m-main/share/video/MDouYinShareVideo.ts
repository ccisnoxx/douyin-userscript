import { DOMUtils, addStyle } from "@/env";
import { defineActionFeature, defineMenuFeature, mDouYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import blockCSS from "./block.css?raw";
import beautifyCSS from "./beautify.css?raw";

export const MDouYinShareVideo = {
  init() {
    mDouYinFeatureRuntime.registerMany([
      defineActionFeature({
        id: "m-dy-share-video:css",
        scope: "global",
        order: -10,
        mount: () => [addStyle(blockCSS), addStyle(beautifyCSS)],
      }),
      defineMenuFeature({
        id: "m-dy-share-video-cover-global-click",
        scope: "global",
        keys: "m-dy-share-video-coverGlobalClick",
        trackValues: false,
        mount: () => this.coverGlobalClick(),
      }),
    ]);
  },
  /**
   * 阻止全局点击，会跳转
   */
  coverGlobalClick() {
    const result = DOMUtils.on(
      document,
      "click",
      [".right-con", ".footer", ".mix-info"],
      (event) => {
        return DOMUtils.preventEvent(event);
      },
      {
        capture: true,
      }
    );
    return [result.off];
  },
};
