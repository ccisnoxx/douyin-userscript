import { log } from "@/env";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";
import { acquirePlayerBlockRole, PLAYER_BLOCK_ATTR } from "./PlayerBlockAttributeSync";

/**
 * 评论区
 */
export const DouYinVideoBlock_Comment = {
  init() {
    const simpleBindings: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-video-shieldUserCommentToolBar", () => this.shieldUserCommentToolBar()],
      ["dy-video-shieldUserCommentEveryOneAllSearch", () => this.shieldUserCommentEveryOneAllSearch()],
      ["dy-video-comment-blockDetails", () => this.blockDetails()],
      ["dy-video-comment-blockTAWork", () => this.blockTAWork()],
      ["dy-video-comment-blockComment", () => this.blockComment()],
      ["dy-video-comment-blockCollection", () => this.blockCollection()],
      ["dy-video-comment-blockAskAI", () => this.blockAskAI()],
      ["dy-video-comment-blockRelatedRecommend", () => this.blockRelatedRecommend()],
      ["dy-video-comment-blockHotSpot", () => this.blockHotSpot()],
    ];
    const statsKeys = [
      "dy-video-comment-blockReply",
      "dy-video-comment-blockShare",
      "dy-video-comment-blockLike",
      "dy-video-comment-blockDislike",
    ] as const;
    douYinFeatureRuntime.registerMany([
      ...simpleBindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-video-block-comment:${key}`,
          scope: "route",
          keys: key,
          matchRoute: isDouYinNonLiveIndexRoute,
          trackValues: false,
          mount: mountFn,
        })
      ),
      {
        id: "dy-video-block-comment:stats-actions",
        scope: "route",
        settings: statsKeys,
        matchRoute: isDouYinNonLiveIndexRoute,
        resolveStateKey: ({ settings }) => {
          const flags = statsKeys.map((key) => settings.isEnabled(key));
          if (flags.every((flag) => !flag)) {
            return null;
          }
          return flags.every(Boolean) ? "all" : flags.map((flag) => (flag ? "1" : "0")).join("");
        },
        mount: ({ settings }) => {
          const [reply, share, like, dislike] = statsKeys.map((key) => settings.isEnabled(key));
          if (reply && share && like && dislike) {
            return addBlockCSS("#videoSideCard .comment-item-stats-container");
          }
          const results: FeatureSyncCleanupResult[] = [];
          if (reply) results.push(this.blockReply());
          if (share) results.push(this.blockShare());
          if (like) results.push(this.blockLike());
          if (dislike) results.push(this.blockDislike());
          return results.flat();
        },
      },
    ]);
  },

  /**
   * 【屏蔽】评论工具栏
   */
  shieldUserCommentToolBar() {
    log.info("【屏蔽】评论工具栏");
    return [addBlockCSS(".comment-input-container")];
  },
  /**
   * 【屏蔽】大家都在搜
   */
  shieldUserCommentEveryOneAllSearch() {
    log.info("【屏蔽】大家都在搜");
    return [addBlockCSS(".comment-header-with-search")];
  },
  /**
   * 【屏蔽】详情
   */
  blockDetails() {
    log.info("【屏蔽】详情");
    return addBlockCSS(
      '#videoSideCard [role="tablist"] [aria-controls="semiTabPaneldetail_tab"][aria-selected="false"]'
    );
  },
  /**
   * 【屏蔽】TA的作品
   */
  blockTAWork() {
    log.info("【屏蔽】TA的作品");
    return addBlockCSS(
      '#videoSideCard [role="tablist"] [aria-controls="semiTabPanelauthor_card"][aria-selected="false"]'
    );
  },
  /**
   * 【屏蔽】评论
   */
  blockComment() {
    log.info("【屏蔽】评论");
    return addBlockCSS('#videoSideCard [role="tablist"] [aria-controls="semiTabPanelcomment"][aria-selected="false"]');
  },
  /**
   * 【屏蔽】合集
   */
  blockCollection() {
    log.info("【屏蔽】合集");
    return addBlockCSS(
      '#videoSideCard [role="tablist"] [aria-controls="semiTabPanelplaylet_card"][aria-selected="false"]',
      '#videoSideCard [role="tablist"] [aria-controls="semiTabPanelcompilation_card"][aria-selected="false"]'
    );
  },
  /**
   * 【屏蔽】问AI
   */
  blockAskAI() {
    log.info("【屏蔽】问AI");
    return addBlockCSS('#videoSideCard [role="tablist"] [aria-controls="semiTabPanelai_card"][aria-selected="false"]');
  },
  /**
   * 【屏蔽】相关推荐
   */
  blockRelatedRecommend() {
    log.info("【屏蔽】相关推荐");
    return addBlockCSS(
      '#videoSideCard [role="tablist"] [aria-controls="semiTabPanelrelated_card"][aria-selected="false"]'
    );
  },
  /**
   * 【屏蔽】热点
   */
  blockHotSpot() {
    log.info("【屏蔽】热点");
    return addBlockCSS('#videoSideCard [role="tab"][aria-controls="semiTabPanelhot_card"][aria-selected="false"]');
  },
  /**
   * 【屏蔽】回复
   */
  blockReply() {
    log.info("【屏蔽】回复");
    return [
      acquirePlayerBlockRole("comment-reply"),
      addBlockCSS(`#videoSideCard .comment-item-stats-container > div[${PLAYER_BLOCK_ATTR["comment-reply"]}="true"]`),
    ];
  },
  /**
   * 【屏蔽】分享
   */
  blockShare() {
    log.info("【屏蔽】分享");
    return [
      acquirePlayerBlockRole("comment-share"),
      addBlockCSS(`#videoSideCard .comment-item-stats-container > div[${PLAYER_BLOCK_ATTR["comment-share"]}="true"]`),
    ];
  },
  /**
   * 【屏蔽】点赞
   */
  blockLike() {
    log.info("【屏蔽】点赞");
    return [
      acquirePlayerBlockRole("comment-like"),
      addBlockCSS(
        `#videoSideCard .comment-item-stats-container > div > p[${PLAYER_BLOCK_ATTR["comment-like"]}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】不喜欢
   */
  blockDislike() {
    log.info("【屏蔽】不喜欢");
    return [
      acquirePlayerBlockRole("comment-dislike"),
      addBlockCSS(
        `#videoSideCard .comment-item-stats-container > div > p[${PLAYER_BLOCK_ATTR["comment-dislike"]}="true"]`
      ),
    ];
  },
};
