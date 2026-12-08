import { log } from "@/env";
import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";

export const DouYinRedirect = {
  init() {
    douYinFeatureRuntime.register(
      defineMenuFeature({
        id: "douyin-redirect-url-home-to-root",
        scope: "route",
        order: -95,
        keys: "douyin-redirect-url-home-to-root",
        remountOnRouteChange: true,
        trackValues: false,
        mount: () => {
          this.redirectUrlHomeToRoot();
        },
      })
    );
  },
  /**
   * 从首页到根目录
   */
  redirectUrlHomeToRoot() {
    if (window.location.pathname === "/home") {
      log.info("从首页跳转到根目录");
      window.location.href = window.location.origin + "/?is_from_mobile_home=1&recommend=1";
    }
  },
};
