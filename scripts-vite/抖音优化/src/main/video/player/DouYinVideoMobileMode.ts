import { $, $$, addStyle, DOMUtils, log, utils } from "@/env";
import { DouYinGestureBackHashConfig } from "@/main/DouYinGestureBackConfig";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  onDomReady,
} from "@/runtime/FeatureRuntime";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { ViewportMetaManager } from "@/utils/ViewportMetaManager";
import { addBlockCSS } from "@components/env.base";
import { GestureBack } from "@components/utils/GestureBack";
import Qmsg from "qmsg";
import MobileCSS from "../css/mobile.css?raw";
import splitCSS from "../css/portraitCommentSplit.css?raw";
import { DouYinVideoPlayerSettingRegistry } from "./DouYinVideoPlayerSettingsRegistry";

export const DouYinVideoMobileMode = {
  init() {
    douYinFeatureRuntime.registerMany([
      defineMenuFeature({
        id: "dy-video-mobile-change-comment-to-bottom",
        scope: "route",
        keys: [
          DouYinVideoPlayerSettingRegistry.mobileMode.key,
          DouYinVideoPlayerSettingRegistry.changeCommentToBottom.key,
        ],
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => this.changeCommentToBottom(),
      }),
      defineMenuFeature({
        id: "dy-video-mobile-gesture-back-close-comment",
        scope: "route",
        keys: [
          DouYinVideoPlayerSettingRegistry.mobileMode.key,
          DouYinVideoPlayerSettingRegistry.gestureBackCloseComment.key,
        ],
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => this.gestureBackCloseComment(),
      }),
      defineMenuFeature({
        id: "dy-video-mobile-repair-progress-bar",
        scope: "route",
        keys: [DouYinVideoPlayerSettingRegistry.mobileMode.key, DouYinVideoPlayerSettingRegistry.repairProgressBar.key],
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: ({ signal }) => this.repairVideoProgressBar(signal),
      }),
      defineMenuFeature({
        id: "dy-video-mobile-mode",
        scope: "route",
        keys: DouYinVideoPlayerSettingRegistry.mobileMode.key,
        matchRoute: isDouYinNonLiveIndexRoute,
        waitDomReady: true,
        trackValues: false,
        mount: ({ signal }) => this.mobileMode(signal),
      }),
    ]);
  },
  /**
   * 手机模式
   */
  mobileMode(signal?: AbortSignal) {
    log.info("启用手机模式");
    const result: any[] = [ViewportMetaManager.acquire("mobileMode", signal)];
    /* 屏蔽底部视频工具栏右侧的?帮助反馈按钮 */
    result.push(addBlockCSS("img#douyin-temp-sidebar")!, addStyle(MobileCSS));
    // 选择器已严格限定到 [data-e2e="video-detail"]，直接常驻注入以兼容 SPA 跳转视频详情页
    result.push(
      addStyle(/*css*/ `
          #douyin-right-container .parent-route-container [data-e2e="video-detail"]{
            min-width: unset !important;
            padding: 0 10px;

            & .basePlayerContainer{
               min-width: unset !important;
            }
            & [data-e2e="detail-video-info"] > div{
              flex-flow: wrap;
            }
          }
        `)
    );
    return result;
  },
  /**
   * 自适应评论区
   */
  changeCommentToBottom() {
    log.info("自适应评论区");
    const results: (HTMLStyleElement | (() => void))[] = [
      /* 2024.5.27 dy更名videoSideBar=>videoSideCard */
      addStyle(/*css*/ `
      /* 竖屏样式 */
      @media screen and (orientation: portrait) {
         #sliderVideo[data-e2e="feed-active-video"],
         #slideMode[data-e2e="feed-active-video"]{
          --comment-height: 75%;
         }
        #sliderVideo[data-e2e="feed-video"] #videoSideBar #relatedVideoCard,
        #sliderVideo[data-e2e="feed-video"] #videoSideCard #relatedVideoCard{
          display: none !important;
        }
        /* 左侧的视频宽度撑满 */
        #sliderVideo[data-e2e] .playerContainer,
        #slideMode[data-e2e] .playerContainer{
          width: 100% !important;
        }
        /* 右侧的评论区宽度撑满，position使用absolute */
        #sliderVideo[data-e2e="feed-active-video"] #videoSideBar:has(#relatedVideoCard),
        #slideMode[data-e2e="feed-active-video"] #videoSideBar:has(#relatedVideoCard),
        #sliderVideo[data-e2e="feed-active-video"] #videoSideCard:has(#relatedVideoCard),
        #slideMode[data-e2e="feed-active-video"] #videoSideCard:has(#relatedVideoCard){
          width: 100%;
          height: var(--comment-height);
          left: 0;
          right: 0;
          bottom: 0;
          background-color: rgba(0, 0, 0, 0.9);
          transition: height .15s linear !important;
          position: absolute;
        }
      }
		`),
      addStyle(splitCSS),
    ];

    const portraitMediaQuery =
      typeof window.matchMedia === "function" ? window.matchMedia("(orientation: portrait)") : null;
    const isPortraitViewport = () => {
      return portraitMediaQuery ? portraitMediaQuery.matches : DouYinUtils.isVerticalScreen();
    };
    const activeCommentSelector = '[data-e2e="feed-active-video"] #videoSideCard';
    const incrementalCommentSelectors = [
      activeCommentSelector,
      '#sliderVideo[data-e2e="feed-active-video"]',
      '#slideMode[data-e2e="feed-active-video"]',
    ];
    const COMMENT_OPEN_ATTR = "data-dy-comment-open";
    let activeCommentEl: HTMLElement | null = null;
    let activeFeedVideoEl: HTMLElement | null = null;
    let viewportSyncRafId: number | undefined;
    const clearActiveCommentShow = (fullCleanup: boolean = false) => {
      if (activeCommentEl) {
        activeCommentEl.removeAttribute("data-comment-show");
        activeCommentEl = null;
      }
      if (activeFeedVideoEl) {
        activeFeedVideoEl.removeAttribute(COMMENT_OPEN_ATTR);
        activeFeedVideoEl = null;
      }
      if (fullCleanup) {
        $$("[data-comment-show]").forEach(($el) => {
          $el.removeAttribute("data-comment-show");
        });
        $$(`[${COMMENT_OPEN_ATTR}]`).forEach(($el) => {
          $el.removeAttribute(COMMENT_OPEN_ATTR);
        });
      }
    };
    const resolveCommentFromBatch = (batch?: DouYinMutationBatch): HTMLElement | null => {
      if (!batch || batch.isFullScan) {
        return $<HTMLElement>(activeCommentSelector) ?? null;
      }
      const matchedNodes = DouYinMutationScheduler.collectElements<HTMLElement>(batch, incrementalCommentSelectors);
      for (let index = 0; index < matchedNodes.length; index++) {
        const $node = matchedNodes[index];
        if ($node.id === "videoSideCard") {
          return $node;
        }
        const $sideCard = $node.querySelector<HTMLElement>("#videoSideCard");
        if ($sideCard) {
          return $sideCard;
        }
      }
      if (activeCommentEl?.isConnected && activeCommentEl.closest('[data-e2e="feed-active-video"]')) {
        return activeCommentEl;
      }
      return $<HTMLElement>(activeCommentSelector) ?? null;
    };
    const syncCommentSplit = (batch?: DouYinMutationBatch) => {
      DouYinPerformance.measure(
        "player.mobileMode.commentSplit.scan",
        () => {
          if (DouYinRouter.isLive()) {
            clearActiveCommentShow(!batch || batch.isFullScan);
            return;
          }
          // 仅在竖屏视口下与 @media (orientation: portrait) 联动切换分屏状态
          if (!isPortraitViewport()) {
            clearActiveCommentShow(false);
            return;
          }
          const $comment = resolveCommentFromBatch(batch);
          if (activeCommentEl && activeCommentEl !== $comment) {
            activeCommentEl.removeAttribute("data-comment-show");
            activeCommentEl = null;
          }
          if (!$comment) {
            if (activeFeedVideoEl) {
              activeFeedVideoEl.removeAttribute(COMMENT_OPEN_ATTR);
              activeFeedVideoEl = null;
            }
            return;
          }
          const $feedVideo = $comment.closest<HTMLElement>('[data-e2e="feed-active-video"]');
          if (activeFeedVideoEl && activeFeedVideoEl !== $feedVideo) {
            activeFeedVideoEl.removeAttribute(COMMENT_OPEN_ATTR);
            activeFeedVideoEl = null;
          }
          const width = DOMUtils.width($comment, true);
          const opacity = DOMUtils.css($comment, "opacity");
          if (width && opacity != "0") {
            // 可见
            if (!$comment.hasAttribute("data-comment-show")) {
              $comment.setAttribute("data-comment-show", "");
            }
            if ($feedVideo && $feedVideo.getAttribute(COMMENT_OPEN_ATTR) !== "true") {
              $feedVideo.setAttribute(COMMENT_OPEN_ATTR, "true");
            }
            activeCommentEl = $comment;
            activeFeedVideoEl = $feedVideo;
          } else {
            // 不可见
            if ($comment.hasAttribute("data-comment-show")) {
              $comment.removeAttribute("data-comment-show");
            }
            if ($feedVideo && $feedVideo.hasAttribute(COMMENT_OPEN_ATTR)) {
              $feedVideo.removeAttribute(COMMENT_OPEN_ATTR);
            }
            if (activeCommentEl === $comment) {
              activeCommentEl = null;
            }
            if (activeFeedVideoEl === $feedVideo) {
              activeFeedVideoEl = null;
            }
          }
        },
        () => ({
          pathname: window.location.pathname,
          isFullScan: batch ? batch.isFullScan : true,
        })
      );
    };
    const scheduleViewportSync = () => {
      if (viewportSyncRafId != null) {
        return;
      }
      if (typeof requestAnimationFrame === "function") {
        viewportSyncRafId = requestAnimationFrame(() => {
          viewportSyncRafId = undefined;
          syncCommentSplit();
        });
        return;
      }
      syncCommentSplit();
    };
    const stopObserver = DouYinMutationScheduler.register({
      id: "player.mobileMode.commentSplit",
      scope: "player",
      target: document,
      config: {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
      },
      mutationSelectors: [
        activeCommentSelector,
        "#videoSideCard",
        '#sliderVideo[data-e2e="feed-active-video"]',
        '#slideMode[data-e2e="feed-active-video"]',
      ],
      immediate: true,
      minIntervalMs: 100,
      priority: "frame",
      run: syncCommentSplit,
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });

    const visibilityChangeListener = DOMUtils.on(document, "visibilitychange", () => {
      if (!document.hidden) scheduleViewportSync();
    });
    const pageChangeListener = DOMUtils.on(
      window,
      ["resize", "pageshow"],
      () => {
        scheduleViewportSync();
      },
      {
        passive: true,
      }
    );

    results.push(() => {
      if (viewportSyncRafId != null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(viewportSyncRafId);
        viewportSyncRafId = undefined;
      }
      stopObserver();
      visibilityChangeListener.off();
      pageChangeListener.off();
      clearActiveCommentShow(true);
    });
    return results;
  },
  /**
   * 手势返回关闭评论区
   */
  gestureBackCloseComment() {
    log.info(`手势返回关闭评论区`);
    const gestureback = new GestureBack({
      hash: DouYinGestureBackHashConfig.videoCommentDrawer,
      useUrl: true,
      beforeHistoryBackCallBack(isUrlChange) {
        if (isUrlChange) {
          closeComment();
        }
      },
    });

    const $closeSelector = `#relatedVideoCard .semi-tabs + div svg:has(path[d="M22.133 23.776a1.342 1.342 0 1 0 1.898-1.898l-4.112-4.113 4.112-4.112a1.342 1.342 0 0 0-1.898-1.898l-4.112 4.112-4.113-4.112a1.342 1.342 0 1 0-1.898 1.898l4.113 4.112-4.113 4.113a1.342 1.342 0 0 0 1.898 1.898l4.113-4.113 4.112 4.113z"])`;
    /**
     * 关闭评论区
     */
    function closeComment() {
      const $close = $<HTMLElement>($closeSelector);
      if ($close) {
        const rect = utils.getReactInstance($close);
        if (rect) {
          const fn = rect.reactProps?.onClick;
          if (typeof fn === "function") {
            fn();
          } else {
            Qmsg.error("调用关闭评论区按钮的onClick函数失败");
          }
        } else {
          Qmsg.error("获取关闭评论区按钮react信息失败");
        }
      } else {
        Qmsg.error("未找到关闭评论区的按钮");
      }
    }

    let cleaned = false;
    const result1 = DOMUtils.on(
      document,
      "click",
      `.xgplayer div[data-e2e="feed-comment-icon"]`,
      () => {
        log.info(`手势 => 打开评论区`);
        DOMUtils.waitNode($closeSelector, 10000).then(($el) => {
          if (cleaned || !$el || DouYinRouter.isLive()) {
            return;
          }
          log.info(`手势 => 评论区出现`);
          gestureback.enterGestureBackMode();
        });
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    const result2 = DOMUtils.on(
      document,
      "click",
      $closeSelector,
      () => {
        log.info(`手势 => 关闭评论区`);
        gestureback.quitGestureBackMode();
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    return [
      () => {
        cleaned = true;
        result1.off();
        result2.off();
        gestureback.removePopStateEvent();
      },
    ];
  },
  /**
   * 修复进度条按钮
   */
  repairVideoProgressBar(signal?: AbortSignal) {
    log.info("修复进度条按钮");
    const result: any[] = [
      addStyle(/*css*/ `
          /* 禁止触发touch事件，因为会影响到按钮点击不到 */
          @media screen and (max-width: 600px) and (orientation: portrait),
            screen and (max-height: 600px) and (orientation: landscape) {
            xg-outer,
            xg-inners {
              pointer-events: none;
            }
          }
          `),
    ];
    let cleaned = false;
    let touchStartOff: (() => void) | undefined;
    let touchEndOff: (() => void) | undefined;
    let cancelDomReady: (() => void) | undefined;
    result.push(() => {
      cleaned = true;
      cancelDomReady?.();
      cancelDomReady = undefined;
      touchStartOff?.();
      touchEndOff?.();
      touchStartOff = undefined;
      touchEndOff = undefined;
    });
    const isMobile = () => {
      if (DouYinUtils.isVerticalScreen()) {
        // 竖屏
        return window.innerWidth <= 600;
      } else {
        // 横屏
        return window.innerHeight <= 600;
      }
    };
    cancelDomReady = onDomReady(() => {
      if (cleaned || signal?.aborted) {
        return;
      }
      // 让拖拽进度条的按钮拖拽时修改进度条高度
      const touchStartListener = DOMUtils.on(
        document.body,
        "touchstart",
        "xg-progress",
        (_event, $click) => {
          if (cleaned || !isMobile()) return;
          const $xg_outer = $click.querySelector<HTMLElement>("xg-outer");
          if ($xg_outer) {
            $xg_outer.style.height = "6px";
          }
        },
        {
          capture: true,
          passive: true,
          overrideTarget: false,
        }
      );
      // 让拖拽进度条的按钮拖拽时修改进度条高度
      const touchEndListener = DOMUtils.on(
        document.body,
        "touchend",
        "xg-progress",
        (_event, $click) => {
          if (cleaned || !isMobile()) return;
          const $xg_outer = $click.querySelector<HTMLElement>("xg-outer");
          if ($xg_outer) {
            $xg_outer.style.height = "";
          }
        },
        {
          capture: true,
          passive: true,
          overrideTarget: false,
        }
      );
      touchStartOff = touchStartListener.off;
      touchEndOff = touchEndListener.off;
    });

    return result;
  },
};
