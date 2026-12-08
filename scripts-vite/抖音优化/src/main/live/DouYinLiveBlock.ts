import { $$, addStyle, DOMUtils, log } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinActiveLiveRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";

type LiveChatBadgeKind = "level" | "vip" | "fans";

const LIVE_CHAT_BADGE_ATTR: Record<LiveChatBadgeKind, string> = {
  level: "data-dy-chat-badge-level",
  vip: "data-dy-chat-badge-vip",
  fans: "data-dy-chat-badge-fans",
};

const activeLiveChatBadgeCounts = new Map<LiveChatBadgeKind, number>();
let stopLiveChatBadgeObserver: (() => void) | undefined;

const markLiveChatItemBadges = ($item: Element) => {
  const wantLevel = (activeLiveChatBadgeCounts.get("level") ?? 0) > 0;
  const wantVip = (activeLiveChatBadgeCounts.get("vip") ?? 0) > 0;
  const wantFans = (activeLiveChatBadgeCounts.get("fans") ?? 0) > 0;
  if (!wantLevel && !wantVip && !wantFans) {
    return;
  }
  const imgs = $item.querySelectorAll<HTMLImageElement>("img[src]");
  for (let index = 0; index < imgs.length; index++) {
    const $img = imgs[index];
    const src = $img.getAttribute("src") ?? "";
    const $parent = $img.parentElement;
    if (!$parent || $parent === $item) {
      continue;
    }
    if (wantLevel && (src.includes("level") || src.includes("aweme_grade_buff") || src.includes("league"))) {
      if (!$parent.hasAttribute(LIVE_CHAT_BADGE_ATTR.level)) {
        $parent.setAttribute(LIVE_CHAT_BADGE_ATTR.level, "true");
      }
    }
    if (wantVip && src.includes("subscribe")) {
      if (!$parent.hasAttribute(LIVE_CHAT_BADGE_ATTR.vip)) {
        $parent.setAttribute(LIVE_CHAT_BADGE_ATTR.vip, "true");
      }
    }
    if (wantFans && src.includes("fansclub")) {
      if (!$parent.hasAttribute(LIVE_CHAT_BADGE_ATTR.fans)) {
        $parent.setAttribute(LIVE_CHAT_BADGE_ATTR.fans, "true");
      }
    }
  }
  if (wantFans) {
    const fansDivs = $item.querySelectorAll<HTMLElement>('span > div[style*="fansclub"]');
    for (let index = 0; index < fansDivs.length; index++) {
      const $span = fansDivs[index].parentElement;
      if ($span && $span.tagName === "SPAN" && !$span.hasAttribute(LIVE_CHAT_BADGE_ATTR.fans)) {
        $span.setAttribute(LIVE_CHAT_BADGE_ATTR.fans, "true");
      }
    }
  }
};

const scanLiveChatBadges = (batch?: DouYinMutationBatch) => {
  if (!DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
    return;
  }
  const items =
    batch && !batch.isFullScan
      ? DouYinMutationScheduler.collectElements<HTMLElement>(batch, "#chatroom .webcast-chatroom___item")
      : Array.from($$<HTMLElement>("#chatroom .webcast-chatroom___item"));
  for (let index = 0; index < items.length; index++) {
    markLiveChatItemBadges(items[index]);
  }
};

const acquireLiveChatBadgeSync = (kind: LiveChatBadgeKind): (() => void) => {
  const prevCount = activeLiveChatBadgeCounts.get(kind) ?? 0;
  activeLiveChatBadgeCounts.set(kind, prevCount + 1);
  if (!stopLiveChatBadgeObserver) {
    stopLiveChatBadgeObserver = DouYinMutationScheduler.register({
      id: "live.block.chatBadges",
      scope: "live",
      target: document,
      config: {
        childList: true,
        subtree: true,
      },
      mutationSelectors: [".webcast-chatroom___list", ".webcast-chatroom___item"],
      immediate: true,
      minIntervalMs: 50,
      priority: "frame",
      run: scanLiveChatBadges,
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });
  } else if (prevCount === 0) {
    // New badge kind enabled while scheduler is already active: scan existing chat items once.
    scanLiveChatBadges();
  }
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const nextCount = (activeLiveChatBadgeCounts.get(kind) ?? 1) - 1;
    if (nextCount <= 0) {
      activeLiveChatBadgeCounts.delete(kind);
      $$<HTMLElement>(`[${LIVE_CHAT_BADGE_ATTR[kind]}]`).forEach(($el) => {
        $el.removeAttribute(LIVE_CHAT_BADGE_ATTR[kind]);
      });
    } else {
      activeLiveChatBadgeCounts.set(kind, nextCount);
    }
    if (activeLiveChatBadgeCounts.size === 0 && stopLiveChatBadgeObserver) {
      stopLiveChatBadgeObserver();
      stopLiveChatBadgeObserver = undefined;
    }
  };
};

export const DouYinLiveBlock_ChatRoom = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["live-shieldChatRoom", () => this.shieldChatRoom()],
      ["live-shielChatRoomVipSeats", () => this.shielChatRoomVipSeats()],
      ["live-shieldDoubleScreen", () => this.shieldDoubleScreen()],
      ["dy-live-shieldUserLevelIcon", () => this.shieldUserLevelIcon()],
      ["dy-live-shieldUserVIPIcon", () => this.shieldUserVIPIcon()],
      ["dy-live-shieldUserFansIcon", () => this.shieldUserFansIcon()],
      ["dy-live-shieldMessage", () => this.shieldMessage()],
      ["dy-live-blockBottomArea", () => this.blockBottomArea()],
    ];
    douYinFeatureRuntime.registerMany(
      bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `dy-live-block-chatroom:${key}`,
          scope: "route",
          keys: key,
          matchRoute: isDouYinActiveLiveRoute,
          trackValues: false,
          mount: mountFn,
        })
      )
    );
  },
  /**
   * 【屏蔽】评论区（聊天室）
   */
  shieldChatRoom() {
    log.info("【屏蔽】评论区（聊天室）");
    return [
      addBlockCSS(
        "#chatroom",
        // 2025.6.29 新版
        "#RightBackgroundLayout"
      ),
      addStyle(/*css*/ `
            div[data-e2e="living-container"],
            div[data-e2e="living-container"] > div{
                margin-bottom: 0px !important;
            }`),
    ];
  },
  /**
   * 【屏蔽】副屏
   */
  shieldDoubleScreen() {
    log.info("【屏蔽】副屏");
    return [addBlockCSS("#double_screen")];
  },
  /**
   * 【屏蔽】评论区的贵宾席
   */
  shielChatRoomVipSeats() {
    log.info("【屏蔽】评论区的贵宾席");
    return [
      addBlockCSS(
        "#chatroom > div > div:has(#audiencePanelScrollId)",
        '#chatroom > div > div:has([data-e2e="live-room-audience"])',
        // Firefox上的CSS，多了个pace-island
        '#chatroom > pace-island > div > div:has([data-e2e="live-room-audience"])'
      ),
    ];
  },
  /**
   * 【屏蔽】用户等级图标
   */
  shieldUserLevelIcon() {
    log.info("【屏蔽】用户等级图标");
    return [
      acquireLiveChatBadgeSync("level"),
      addBlockCSS(
        '#chatroom .webcast-chatroom___item img[src*="level"]',
        '#chatroom .webcast-chatroom___item img[src*="aweme_grade_buff"]',
        '#chatroom .webcast-chatroom___item img[src*="league"]',
        `#chatroom .webcast-chatroom___item [${LIVE_CHAT_BADGE_ATTR.level}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】VIP图标
   */
  shieldUserVIPIcon() {
    log.info("【屏蔽】VIP图标");
    return [
      acquireLiveChatBadgeSync("vip"),
      addBlockCSS(
        '#chatroom .webcast-chatroom___item img[src*="subscribe"]',
        `#chatroom .webcast-chatroom___item [${LIVE_CHAT_BADGE_ATTR.vip}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】粉丝牌
   */
  shieldUserFansIcon() {
    log.info("【屏蔽】粉丝牌");
    return [
      acquireLiveChatBadgeSync("fans"),
      addBlockCSS(
        '#chatroom .webcast-chatroom___item span > div[style*="fansclub"]',
        '#chatroom .webcast-chatroom___item img[src*="fansclub"]',
        `#chatroom .webcast-chatroom___item [${LIVE_CHAT_BADGE_ATTR.fans}="true"]`
      ),
    ];
  },
  /**
   * 【屏蔽】信息播报
   */
  shieldMessage() {
    log.info("【屏蔽】信息播报");
    return [
      addBlockCSS(
        "#chatroom .webcast-chatroom___bottom-message",
        // 上面的滚动播报，xxx进入/加入了直播间
        `#chatroom > div > div> pace-island:has([style*="new_grade_enter"])`,
        '#chatroom > div > div> div:has([style*="new_grade_enter"])',
        '#chatroom > div > div> div:has([style*="/enter"])'
      ),
    ];
  },
  /**
   * 【屏蔽】底部遮挡区域
   */
  blockBottomArea() {
    log.info("【屏蔽】底部遮挡区域");
    return addStyle(/*css*/ `
      .webcast-chatroom___list{
        clip-path: none !important;
      }
    `);
  },
};

export const DouYinLiveBlock_VideoAreaRightMenu = {
  init() {
    douYinFeatureRuntime.register(
      defineMenuFeature({
        id: "dy-live-block-video-right-menu:downloadClient",
        scope: "route",
        keys: "dy-live-blockVideoRightMenu-downloadClient",
        matchRoute: isDouYinActiveLiveRoute,
        trackValues: false,
        mount: () => this.blockDownloadClient(),
      })
    );
  },
  /**
   * 【屏蔽】右键菜单-下载客户端
   */
  blockDownloadClient() {
    log.info(`【屏蔽】右键菜单-下载客户端`);
    return [addBlockCSS('.__menu_container_className:has(>a[href*="douyin-pc-web"])')];
  },
};

/**
 * 需验证以下状态下的屏蔽情况，防止误杀
 *
 * + Chrome、Firefox浏览器下
 * + 普通播放情况下
 * + 网页宽屏模式下
 * + F11全屏情况下
 */
export const DouYinLiveBlock = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["live-shieldTopToolBarInfo", () => this.shieldTopToolBarInfo()],
      ["live-shieldGiftEffects", () => this.shieldGiftEffects()],
      ["live-shieldLucky", () => this.shieldLucky()],
      ["live-shielYellowCar", () => this.shieldYellowCar()],
      ["live-shieldDanmuku", () => this.shieldDanmu()],
      ["live-block-exhibition-banner-dylive-tooltip", () => this.block_exhibition_banner_dylive_tooltip()],
    ];
    douYinFeatureRuntime.batch(() => {
      douYinFeatureRuntime.registerMany([
        defineMenuFeature({
          id: "dy-live-block:live-shieldGiftColumn",
          scope: "route",
          keys: "live-shieldGiftColumn",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          trackValues: false,
          mount: ({ signal }) => this.shieldGiftColumn(signal),
        }),
        ...bindings.map(([key, mountFn]) =>
          defineMenuFeature({
            id: `dy-live-block:${key}`,
            scope: "route",
            keys: key,
            matchRoute: isDouYinActiveLiveRoute,
            trackValues: false,
            mount: mountFn,
          })
        ),
      ]);
      DouYinLiveBlock_ChatRoom.init();
      DouYinLiveBlock_VideoAreaRightMenu.init();
    });
  },
  /**
   * 【屏蔽】底部的礼物栏
   */
  shieldGiftColumn(signal?: AbortSignal) {
    log.info("【屏蔽】底部的礼物栏");
    const result = [
      addBlockCSS(
        // 2025.5.9
        'div[data-e2e="living-container"] [id^="living_room_player_container"] > :last-child:has(.gitBarOptimizeEnabled )',
        // Firefox上的CSS，多了个pace-island
        'div[data-e2e="living-container"] >div> div:has(>pace-island >.gitBarOptimizeEnabled)',
        // 全屏状态下的
        'div[data-e2e="living-container"] xg-controls > div:has(div[data-e2e="gifts-container"]):not(:has(video))',
        // 2025.6.29 新版
        "#BottomLayout:not([data-multi-camera])",
        // 2025.7.23 新版 全屏下的礼物栏
        ".douyin-player .douyin-player-controls >div:nth-child(2):has(> .gitBarOptimizeEnabled )",
        // 2025.9.6 新版
        `[data-e2e="living-container"] >div div:has(>pace-island>.gitBarOptimizeEnabled)`
      ),
      addStyle(/*css*/ `
      /* 去除全屏状态下的礼物栏后，上面的工具栏bottom也去除 */
      div[data-e2e="living-container"] xg-controls xg-inner-controls:has(+div div[data-e2e="gifts-container"]){
          bottom: 0 !important;
      }`),
    ];

    let cleaned = false;
    let $multiCameraStyle: HTMLStyleElement | undefined;
    let $markedBottomLayout: HTMLElement | undefined;
    // 兼容 多机位
    DOMUtils.waitNode<HTMLElement>("#BottomLayout:contains('多机位')", 10000).then(($el) => {
      if (cleaned || signal?.aborted || !$el || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) return;
      DOMUtils.attr($el, "data-multi-camera", "true");
      $markedBottomLayout = $el;
      $multiCameraStyle = addBlockCSS("#BottomLayout[data-multi-camera] .gitBarOptimizeEnabled");
    });

    return [
      ...result,
      () => {
        cleaned = true;
        $multiCameraStyle?.remove();
        $multiCameraStyle = undefined;
        $markedBottomLayout?.removeAttribute("data-multi-camera");
        $markedBottomLayout = undefined;
        $$<HTMLElement>("#BottomLayout[data-multi-camera]").forEach(($el) => {
          $el.removeAttribute("data-multi-camera");
        });
      },
    ];
  },
  /**
   * 【屏蔽】顶栏信息
   * 包括直播作者、右侧的礼物展馆
   */
  shieldTopToolBarInfo() {
    log.info("【屏蔽】顶栏信息");
    return [
      addBlockCSS(
        'div[data-e2e="living-container"] div[id*="living_room_player_container"] > pace-island[id^="island_"]',
        // 2024.12.26
        'div[data-e2e="living-container"] div[id*="living_room_player_container"] >div>div>pace-island[id^="island_"]:has(.__isFullPlayer)',
        // 全屏状态下的
        'div[data-e2e="living-container"] xg-bar.xg-top-bar',
        // 2025.6.29 新版
        "#HeaderLayout",
        // 2025.7.23 新版 全屏下的礼物栏
        ".douyin-player .douyin-player-top-bar"
      ),
      addStyle(/*css*/ `
				/* 去除屏蔽顶部后直播的video偏移 */
				#PlayerLayout [id^="living_player_containerdouyin-player"]{
					padding-top: 0 !important;
				}
			`),
    ];
  },
  /**
   * 【屏蔽】礼物特效
   */
  shieldGiftEffects() {
    log.info("【屏蔽】礼物特效");
    const result: (HTMLStyleElement | undefined)[] = [
      addBlockCSS("#GiftTrayLayout", "#GiftEffectLayout", "#GiftMenuLayout", 'div[id^="gift_effect_bg_"]'),
    ];
    return result;
  },
  /**
   * 【屏蔽】福袋
   */
  shieldLucky() {
    log.info("【屏蔽】福袋");
    return [
      addBlockCSS(
        '.basicPlayer[data-e2e="basicPlayer"] > pace-island[id^="island_"]:has(.ShortTouchContainer):has(>div > div:not([class*="video_layout_container"]) > div)',
        // 2026.6.29 新版
        "#ShortTouchLayout x-view",
        // 2025.7.23 新版
        "#ShortTouchLayout .ShortTouchContainer"
      ),
    ];
  },
  /**
   * 【屏蔽】小黄车
   */
  shieldYellowCar() {
    log.info("【屏蔽】小黄车");
    return [
      addBlockCSS(
        'div[id^="living_room_player_container"] .basicPlayer  > div:has(div[data-e2e="yellowCart-container"])',
        // 2026.6.29 新版
        "#EcmoCardLayout"
      ),
    ];
  },
  /**
   * 屏蔽弹幕
   */
  shieldDanmu() {
    log.info("屏蔽弹幕");
    return [
      addBlockCSS(
        "xg-danmu.xgplayer-danmu",
        // 2025.6.29 新版
        "#DanmakuLayout"
      ),
    ];
  },
  /**
   * 【屏蔽】点亮展馆帮主播集星
   */
  block_exhibition_banner_dylive_tooltip() {
    log.info(`【屏蔽】点亮展馆帮主播集星`);
    return [addBlockCSS('[data-e2e="exhibition-banner"] .dylive-tooltip')];
  },
};
