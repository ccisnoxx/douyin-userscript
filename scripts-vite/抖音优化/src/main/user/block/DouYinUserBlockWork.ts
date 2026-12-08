import { log } from "@/env";
import { douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";

export const DouYinUserBlockWork = {
  init() {
    const keys = ["dy-user-works-block-works", "dy-user-works-block-recommend", "dy-user-works-block-likes"] as const;
    douYinFeatureRuntime.register({
      id: "dy-user-works-block",
      scope: "route",
      settings: keys,
      matchRoute: (route) => route.isUser && !route.isSearch,
      resolveStateKey: ({ settings }) => {
        const flags = keys.map((key) => settings.isEnabled(key));
        if (flags.every((flag) => !flag)) {
          return null;
        }
        return flags.every(Boolean) ? "all" : flags.map((flag) => (flag ? "1" : "0")).join("");
      },
      mount: ({ settings }) => {
        const [works, recommend, likes] = keys.map((key) => settings.isEnabled(key));
        if (works && recommend && likes) {
          return addBlockCSS("#user-tabbar");
        }
        const results: (HTMLStyleElement | undefined)[] = [];
        if (works) {
          results.push(this.blockWorks());
        }
        if (recommend) {
          results.push(this.blockRecommend());
        }
        if (likes) {
          results.push(this.blockLikes());
        }
        return results;
      },
    });
  },
  /**
   * 【屏蔽】作品
   */
  blockWorks() {
    log.info(`【屏蔽】作品`);
    return addBlockCSS("#user-tabbar #semiTabpost");
  },
  /**
   * 【屏蔽】推荐
   */
  blockRecommend() {
    log.info(`【屏蔽】推荐`);
    return addBlockCSS("#user-tabbar #semiTabrecommend");
  },
  /**
   * 【屏蔽】喜欢
   */
  blockLikes() {
    log.info(`【屏蔽】喜欢`);
    return addBlockCSS("#user-tabbar #semiTablike");
  },
};
