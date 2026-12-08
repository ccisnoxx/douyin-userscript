import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { addBlockCSS, log } from "@components/env.base";
import { BlockLeftNavigator } from "./blockLeftNavigator";
import { blockLeftNavigatorOther } from "./blockLeftNavigatorOther";
import { BlockSearchFrame } from "./blockSearchFrame";
import { BlockTopNavigator } from "./blockTopNavigator";
import { DouYinBlockAdaptation } from "./DouYinBlockAdaptation";

export const DouYinBlock = {
  init() {
    douYinFeatureRuntime.batch(() => {
      BlockLeftNavigator.init();
      blockLeftNavigatorOther.init();
      BlockTopNavigator.init();
      BlockSearchFrame.init();
      DouYinBlockAdaptation.init();
      douYinFeatureRuntime.register(
        defineMenuFeature({
          id: "dy-block-continue-watching-phone-live",
          scope: "global",
          order: -50,
          keys: "block-continue-watching-phone-watching-live",
          trackValues: false,
          mount: () => this.continueWatchingPhoneWatchingLive(),
        })
      );
    });
  },
  /**
   * 【屏蔽】是否续播手机在看的直播？
   */
  continueWatchingPhoneWatchingLive() {
    log.info(`【屏蔽】是否续播手机在看的直播？`);
    return addBlockCSS(
      '#douyin-header>div:nth-child(2):has([aria-label*="直播"]):not(header)>div:first-child:not(:empty)'
    );
  },
};
