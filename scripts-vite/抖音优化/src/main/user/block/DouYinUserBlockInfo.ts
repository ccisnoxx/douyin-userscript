import { log } from "@/env";
import { defineMenuFeature, douYinFeatureRuntime, type FeatureSyncCleanupResult } from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";

export const DouYinUserBlockInfo = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-user-block-name", () => this.blockName()],
      ["dy-user-block-follow", () => this.blockFollow()],
      ["dy-user-block-fans", () => this.blockFans()],
      ["dy-user-block-likes", () => this.blockLikes()],
      ["dy-user-block-id", () => this.blockId()],
      ["dy-user-block-ip", () => this.blockIp()],
      ["dy-user-block-age", () => this.blockAge()],
      ["dy-user-block-intro", () => this.blockIntro()],
      ["dy-user-block-shareHomeButton", () => this.shareHomeButton()],
      ["dy-user-block-moreButton", () => this.moreButton()],
      ["dy-user-block-followButton", () => this.followButton()],
      ["dy-user-block-messageButton", () => this.messageButton()],
    ];
    douYinFeatureRuntime.registerMany(
      bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-user-block-info:${key}`,
          scope: "route",
          keys: key,
          matchRoute: (route) => route.isUser && !route.isSearch,
          trackValues: false,
          mount: mountFn,
        })
      )
    );
  },
  /**
   * 【屏蔽】用户名
   */
  blockName() {
    log.info(`【屏蔽】用户名`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] > div:first-child');
  },
  /**
   * 【屏蔽】关注
   */
  blockFollow() {
    log.info(`【屏蔽】关注`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] [data-e2e="user-info-follow"]');
  },
  /**
   * 【屏蔽】粉丝
   */
  blockFans() {
    log.info(`【屏蔽】粉丝`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] [data-e2e="user-info-fans"]');
  },
  /**
   * 【屏蔽】获赞
   */
  blockLikes() {
    log.info(`【屏蔽】获赞`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] [data-e2e="user-info-like"]');
  },
  /**
   * 【屏蔽】抖音号
   */
  blockId() {
    log.info(`【屏蔽】抖音号`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"]  > p > span:nth-child(1)');
  },
  /**
   * 【屏蔽】IP属地
   */
  blockIp() {
    log.info(`【屏蔽】IP属地`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] > p > span:nth-child(2)');
  },
  /**
   * 【屏蔽】年龄
   */
  blockAge() {
    log.info(`【屏蔽】年龄`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] > p > span:nth-child(3)');
  },
  /**
   * 【屏蔽】介绍
   *
   * 实测 `[data-e2e="user-info"]` 直接子节点在无简介主页中 `p + div` 可能是群聊容器，
   * 避免使用 `p + div` / `:nth-child(4)` 误伤群聊或 `.gm-user-uid`；
   * `t_m2gjO6` 为当前抖音前端构建的个人简介容器类名。
   */
  blockIntro() {
    log.info(`【屏蔽】介绍`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info"] > div.t_m2gjO6');
  },
  /**
   * 【屏蔽】分享主页
   */
  shareHomeButton() {
    log.info(`【屏蔽】分享主页`);
    return addBlockCSS('[data-e2e="user-detail"] #frame-user-info-share-button');
  },
  /**
   * 【屏蔽】更多
   */
  moreButton() {
    log.info(`【屏蔽】更多`);
    return addBlockCSS('[data-e2e="user-detail"] #tooltip');
  },
  /**
   * 【屏蔽】关注
   */
  followButton() {
    log.info(`【屏蔽】关注`);
    return addBlockCSS('[data-e2e="user-detail"] [data-e2e="user-info-follow-btn"]');
  },
  /**
   * 【屏蔽】私信
   */
  messageButton() {
    log.info(`【屏蔽】私信`);
    return addBlockCSS(
      '[data-e2e="user-detail"] *:has(+[data-e2e="user-info-follow-btn"])',
      '[data-e2e="user-detail"] [data-e2e="user-info-follow-btn"]+*'
    );
  },
};
