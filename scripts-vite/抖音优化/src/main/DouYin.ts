import { $$, addStyle, cookieManager, DOMUtils, log } from "@/env";
import { DouYinNetWorkHook } from "@/hook/DouYinNetWorkHook";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import { createRouteTransitionCoordinator } from "@/router/DouYinRouteCoordinator";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import {
  defineActionFeature,
  defineMenuFeature,
  douYinFeatureRuntime,
  waitNodeListWithSignal,
  waitNodeWithSignal,
} from "@/runtime/FeatureRuntime";
import { ViewportMetaManager } from "@/utils/ViewportMetaManager";
import { Panel } from "@components/setting/panel";
import { CommonUtil } from "@components/utils/CommonUtil";
import Qmsg from "qmsg";
import { DouYinAccount } from "../account/DouYinAccount";
import { DouYinHook } from "../hook/DouYinHook";
import { DouYinBlock } from "./block-frame/DouYinBlock";
import blockCSS from "./css/block.css?raw";
import { DouYinGestureBackClearHash } from "./DouYinGestureBackConfig";
import { DouYinRedirect } from "./DouYinRedirect";
import { DouYinFollow } from "./follow/DouYinFollow";
import { DouYinHot } from "./hot/DouYinHot";
import { DouYinLive } from "./live/DouYinLive";
import { DouYinNote } from "./note/DouYinNote";
import { DouYinRecommend } from "./recommend/DouYinRecommend";
import { DouYinSearch } from "./search/DouYinSearch";
import { DouYinUser } from "./user/DouYinUser";
import { DouYinVideo } from "./video/DouYinVideo";
import { DouYinVideoFilter } from "./video/filter/DouYinVideoFilter";
import { DouYinVideoPlayer } from "./video/player/DouYinVideoPlayer";
import { DouYinUrlHandler } from "@/router/DouYinUrlHandler";
import { DouYinRouterChangeData } from "./DouYinRouterChangeData";
import { DouYinShortCut } from "./DouYinShortCut";
import { DyChat } from "./chat/DyChat";

export const DouYin = {
  __featuresRegistered: false,
  __routePending: false,
  init() {
    if (!(DouYinRouter.isIndex() || DouYinRouter.isLive()) || DouYinRouter.isLiveUCenter()) {
      // 抖音会加载多个同域 iframe；非目标 iframe 跳过初始化即可，不应制造 error 噪音。
      if (!CommonUtil.isTopWindow()) {
        log.info("当前 iframe 不在主站或直播页面，跳过初始化");
        return;
      }
      // 当前仅主站和直播页面支持
      log.error("当前仅主站和直播页面支持");
      return;
    }
    const route = DouYinRouter.getSnapshot();
    const beforeUrl = DouYinRouterChangeData.beforeURL ?? null;
    if (!this.__featuresRegistered) {
      this.__featuresRegistered = true;
      DouYinRouterChangeData.currentURL = route.href;
      DouYinPerformance.measure("douyin.global.init", () => {
        douYinFeatureRuntime.batch(() => {
          douYinFeatureRuntime.start({ route, beforeUrl });
          this.initGlobalScope();
          this.registerRouteFeatures();
          // 快捷键劫持放到最后（order: 1000），避免自定义快捷键也被劫持。
          DouYinPerformance.measure("douyin.global.hook.init", () => DouYinHook.init());
        });
      });
      return;
    }
    DouYinPerformance.measure("douyin.route.init", () => {
      douYinFeatureRuntime.commitRouteTransition(route, beforeUrl);
    });
  },
  /**
   * 注册整个脚本生命周期内只需要注册一次的全局能力。
   */
  initGlobalScope() {
    douYinFeatureRuntime.registerMany([
      defineActionFeature({
        id: "dy-global-block-css",
        scope: "global",
        order: -100,
        mount: ({ signal }) => this.removeAds(signal),
      }),
      defineActionFeature({
        id: "dy-global-gesture-back-clear-hash",
        scope: "global",
        order: -90,
        mount: () => {
          DouYinGestureBackClearHash();
        },
      }),
      defineActionFeature({
        id: "dy-global-short-cut",
        scope: "global",
        order: 50,
        mount: () => DouYinShortCut.init(),
      }),
      defineMenuFeature({
        id: "dy-global-watch-login-dialog",
        scope: "global",
        keys: ["watchLoginDialogToClose", "disguiseLogin"],
        mode: "or",
        matchRoute: (route) => !route.isLiveUCenter,
        trackValues: false,
        mount: () => DouYinAccount.watchLoginDialogToClose(),
      }),
      {
        id: "dy-global-disguise-login",
        scope: "route",
        settings: ["disguiseLogin"],
        matchRoute: (route) => !route.isLiveUCenter,
        resolveStateKey: ({ route, settings }) => {
          if (!settings.isEnabled("disguiseLogin")) {
            return null;
          }
          if (route.isLive) {
            return "live";
          }
          if (route.isSearch) {
            return "search";
          }
          if (route.isUser || route.isVideo || route.isNote || route.isChat) {
            return "other";
          }
          return "feed";
        },
        mount: () => DouYinAccount.disguiseLogin(),
      },
      defineMenuFeature({
        id: "dy-global-initial-scale",
        scope: "global",
        keys: "dy-initialScale",
        waitDomReady: true,
        trackValues: false,
        mount: ({ signal }) => this.initialScale(signal),
      }),
      defineMenuFeature({
        id: "dy-global-remove-meta-apple-itunes-app",
        scope: "global",
        keys: "dy-apple-removeMetaAppleItunesApp",
        trackValues: false,
        mount: ({ signal }) => this.removeMetaAppleItunesApp(signal),
      }),
      defineMenuFeature({
        id: "dy-global-listen-router-change",
        scope: "global",
        keys: "dy-common-listenRouterChange",
        trackValues: false,
        mount: () => this.listenRouterChange(),
      }),
      defineMenuFeature({
        id: "dy-global-nav-search-click-to-new-tab",
        scope: "global",
        keys: "dy-search-click-to-new-tab",
        trackValues: false,
        mount: () => this.navSearchClickToNewTab(),
      }),
      defineMenuFeature({
        id: "dy-global-chat-auto-keep-spark",
        scope: "global",
        keys: "dy-chat-autoKeepTheSparkAlive",
        trackValues: false,
        mount: ({ signal }) => {
          void DyChat.autoKeepTheSparkAlive(signal);
        },
      }),
    ]);
    DouYinNetWorkHook.init();
    DouYinBlock.init();
  },
  /**
   * 注册所有随 SPA 路由按 matchRoute 差量启停的页面模块。
   */
  registerRouteFeatures() {
    this.initRouteModule("videoFilter", () => DouYinVideoFilter.init());
    this.initRouteModule("redirect", () => DouYinRedirect.init());
    this.initRouteModule("live", () => DouYinLive.init());
    this.initRouteModule("videoPlayer", () => DouYinVideoPlayer.init());
    this.initRouteModule("recommend", () => DouYinRecommend.init());
    this.initRouteModule("search", () => DouYinSearch.init());
    this.initRouteModule("user", () => DouYinUser.init());
    this.initRouteModule("video", () => DouYinVideo.init());
    this.initRouteModule("note", () => DouYinNote.init());
    this.initRouteModule("follow", () => DouYinFollow.init());
    this.initRouteModule("hot", () => DouYinHot.init());
  },
  /**
   * 兼容保留：按当前路由协调所有路由模块。
   */
  initRouteScope() {
    if (!this.__featuresRegistered) {
      this.registerRouteFeatures();
    }
    douYinFeatureRuntime.reconcileRoute(DouYinRouter.getSnapshot(), DouYinRouterChangeData.beforeURL ?? null);
  },
  initRouteModule(name: string, run: () => void) {
    return DouYinPerformance.measure(`douyin.route.module.${name}.init`, run, {
      pathname: window.location.pathname,
    });
  },
  /**
   * 移除ads
   */
  removeAds(signal?: AbortSignal) {
    const GLOBAL_BANNER_ATTR = "data-dy-block-global-banner";
    let cleaned = false;
    const localAbortController = new AbortController();
    const onOuterAbort = () => {
      if (!localAbortController.signal.aborted) {
        localAbortController.abort();
      }
    };
    if (signal?.aborted) {
      localAbortController.abort();
    } else {
      signal?.addEventListener("abort", onOuterAbort, { once: true });
    }
    // 左侧导航栏的下面的抖音精选
    cookieManager.update(
      {
        name: "JXEntranceNegative",
        value: "1",
      },
      () => {
        log.info("添加Cookie清除左侧导航栏的下面的 抖音精选");
      }
    );
    void waitNodeWithSignal<HTMLElement>(
      () =>
        DOMUtils.selector<HTMLElement>(
          '#douyin-navigation [data-e2e="douyin-navigation"] > div > div > div:regexp("下载抖音精选|条条都是宝藏视频")'
        ),
      {
        timeoutMs: 10000,
        signal: localAbortController.signal,
      }
    ).then(($el) => {
      if (cleaned || localAbortController.signal.aborted || !$el) {
        return;
      }
      DOMUtils.remove($el);
    });
    const markGlobalBanners = () => {
      if (cleaned) {
        return;
      }
      const nextMarked = new Set<Element>();
      const wallpaperModals = Array.from($$<HTMLElement>("#wallpaper-modal"));
      for (let index = 0; index < wallpaperModals.length; index++) {
        const prev = wallpaperModals[index].previousElementSibling;
        if (prev && prev.tagName === "DIV") {
          nextMarked.add(prev);
        }
      }
      const downloadLinks = Array.from($$<HTMLElement>('a[download*="douyin-downloade"]'));
      for (let index = 0; index < downloadLinks.length; index++) {
        const $parent = downloadLinks[index].parentElement;
        if (!$parent || $parent.tagName !== "DIV") {
          continue;
        }
        const $next = $parent.nextElementSibling;
        if (!$next) {
          continue;
        }
        const hasDirectListDlg =
          $next.tagName === "DIV" &&
          Array.from($next.children).some(($child) => $child.matches('[data-e2e="listDlgTest-container"]'));
        if ($next.matches(".popShadowAnimation, .userMenuPanelShadowAnimation") || hasDirectListDlg) {
          nextMarked.add($parent);
        }
      }
      $$<HTMLElement>(`[${GLOBAL_BANNER_ATTR}]`).forEach(($el) => {
        if (!nextMarked.has($el)) {
          $el.removeAttribute(GLOBAL_BANNER_ATTR);
        }
      });
      nextMarked.forEach(($el) => {
        if (!$el.hasAttribute(GLOBAL_BANNER_ATTR)) {
          $el.setAttribute(GLOBAL_BANNER_ATTR, "true");
        }
      });
    };
    const stopBannerObserver = DouYinMutationScheduler.register({
      id: "common.globalBlockBanners",
      scope: "common",
      target: document,
      config: {
        childList: true,
        subtree: true,
      },
      mutationSelectors: [
        "#wallpaper-modal",
        'a[download*="douyin-downloade"]',
        ".popShadowAnimation",
        ".userMenuPanelShadowAnimation",
        '[data-e2e="listDlgTest-container"]',
      ],
      immediate: true,
      minIntervalMs: 150,
      priority: "idle",
      run: markGlobalBanners,
    });
    return [
      addStyle(blockCSS),
      () => {
        cleaned = true;
        signal?.removeEventListener("abort", onOuterAbort);
        if (!localAbortController.signal.aborted) {
          localAbortController.abort();
        }
        stopBannerObserver();
        $$<HTMLElement>(`[${GLOBAL_BANNER_ATTR}]`).forEach(($el) => {
          $el.removeAttribute(GLOBAL_BANNER_ATTR);
        });
      },
    ];
  },
  /**
   * 固定meta viewport缩放倍率为1（统一由 ViewportMetaManager 协调所有权，避免与手机模式互相移除）
   */
  initialScale(signal?: AbortSignal) {
    return ViewportMetaManager.acquire("dy-initialScale", signal);
  },
  /**
   * 移除<meta>标签name="apple-itunes-app"
   */
  async removeMetaAppleItunesApp(signal?: AbortSignal) {
    if (signal?.aborted) {
      return;
    }
    const $metaList = await waitNodeListWithSignal<HTMLMetaElement>('meta[name="apple-itunes-app"]', {
      timeoutMs: 10000,
      signal,
    });
    if (signal?.aborted || !$metaList || $metaList.length === 0) {
      return;
    }
    DOMUtils.remove($metaList);
  },
  /**
   * 监听Router重载
   */
  listenRouterChange() {
    log.info(`监听Router重载`);
    let url = window.location.href;
    const getSafePathname = (targetUrl: string) => {
      try {
        return new URL(targetUrl, window.location.origin).pathname;
      } catch {
        return targetUrl;
      }
    };
    const coordinator = createRouteTransitionCoordinator({
      abortOldRoute: ({ beforeUrl, url: currentUrl }) => {
        DouYinPerformance.measure(
          "douyin.route.cleanup",
          () => {
            douYinFeatureRuntime.prepareRouteTransition(DouYinRouter.getSnapshot(currentUrl), beforeUrl);
          },
          {
            beforePathname: getSafePathname(beforeUrl),
            currentPathname: getSafePathname(currentUrl),
          }
        );
      },
      emitUrlChange: ({ beforeUrl, url: currentUrl, generation, signal, callbackTimeoutMs }) => {
        if (Panel.$data.urlChangeReloadMenuExecOnce.size() === 0) {
          return;
        }
        return Panel.emitUrlChangeWithExecMenuOnceEvent({
          url: currentUrl,
          beforeUrl,
          generation,
          signal,
          callbackTimeoutMs,
        });
      },
      initRoute: ({ beforeUrl, url: currentUrl }) => {
        this.__routePending = false;
        const nextRoute = DouYinRouter.getSnapshot(currentUrl);
        if (!(nextRoute.isIndex || nextRoute.isLive) || nextRoute.isLiveUCenter) {
          return;
        }
        if (!this.__featuresRegistered) {
          this.init();
          return;
        }
        DouYinPerformance.measure(
          "douyin.route.init",
          () => {
            douYinFeatureRuntime.commitRouteTransition(nextRoute, beforeUrl);
          },
          {
            pathname: getSafePathname(currentUrl),
            kind: nextRoute.kind,
          }
        );
      },
      onError: ({ beforeUrl, url: currentUrl }, error) => {
        log.error("[DouYin] route transition failed", {
          beforeUrl,
          currentUrl,
          error,
        });
      },
    });
    const transition = (beforeUrl: string, currentUrl: string) => {
      this.__routePending = true;
      url = currentUrl;
      DouYinRouterChangeData.beforeURL = beforeUrl;
      DouYinRouterChangeData.currentURL = currentUrl;
      DouYinRouter.refreshSnapshot(currentUrl);
      log.success(`Router Change Before: ` + beforeUrl);
      log.success(`Router Change Now: ` + currentUrl);
      void coordinator.transition(beforeUrl, currentUrl);
    };
    const onLocationChange = () => {
      const href = window.location.href;
      if (url !== href) transition(url, href);
    };
    // 主页首开浮层可能只发 currententrychange，历史前进后关闭可能只发 popstate。
    const onLiveHistoryChange = () => {
      const href = window.location.href;
      if (url !== href && (DouYinRouter.isLive(url) || DouYinRouter.isLive(href))) onLocationChange();
    };
    const listener = DOMUtils.on(window, "wb_url_change", onLocationChange);
    const historyListener = DOMUtils.on(window, "popstate", onLiveHistoryChange);
    const navigation = window.navigation;
    navigation?.addEventListener("currententrychange", onLiveHistoryChange);
    // 停用期间可能漏掉导航，也可能中断同一地址的 prepare → commit。
    const { beforeURL, currentURL } = DouYinRouterChangeData;
    if (this.__routePending || currentURL !== url) {
      transition(currentURL === url ? (beforeURL ?? currentURL) : currentURL, url);
    }
    return [
      () => {
        coordinator.dispose();
        listener.off();
        historyListener.off();
        navigation?.removeEventListener("currententrychange", onLiveHistoryChange);
      },
    ];
  },
  /**
   * 新标签页打开搜索结果
   */
  navSearchClickToNewTab() {
    log.info(`新标签页打开搜索结果`);
    // 搜索框按钮点击
    // 超链接点击
    const listener_1 = DOMUtils.on(
      document,
      "click",
      [
        '[data-click="doubleClick"]:has(input[data-e2e="searchbar-input"]) button[data-e2e="searchbar-button"]',
        'a[href*="douyin.com/search/"]',
      ],
      (evt, $click) => {
        DOMUtils.preventEvent(evt);
        let url: string | undefined;
        if ($click instanceof HTMLAnchorElement) {
          // 视频区域的点击信息
          url = $click.href;
        } else {
          // 顶部搜索框的搜索按钮
          const $doubleClick = $click.closest<HTMLElement>('[data-click="doubleClick"]');
          if (!$doubleClick) {
            Qmsg.error("未找到搜索框元素");
            return;
          }
          const $input = $doubleClick.querySelector<HTMLInputElement>("input")!;
          let searchText = $input.value;
          if (searchText == null || searchText === "") {
            // 这时候获取不到搜索内容
            // 搜索内容元素在input前面
            const $before = DOMUtils.prev($input);
            if ($before) {
              searchText = DOMUtils.text($before);
            } else {
              const placeholder = $input.placeholder.trim();
              if (placeholder != null && placeholder !== "" && placeholder !== "搜索你感兴趣的内容") {
                searchText = placeholder;
              } else {
                log.error("搜索内容为空，不进行搜索");
                return;
              }
            }
          }
          log.info(`当前的搜索内容：` + searchText);
          url = DouYinUrlHandler.getSearchUrl(searchText);
        }
        log.info(`新标签页打开搜索：${url}`);
        window.open(url, "_blank");
        return false;
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    // 搜索建议
    const listener_2 = DOMUtils.on(
      document,
      "click",
      '[data-e2e="searchbar-button"] + div [data-text][data-index]',
      (evt, $selector) => {
        const $click = evt.composedPath()[0] as HTMLElement;
        const $icon = $click.closest(".icon[data-text]");
        if ($icon && $selector.contains($icon)) {
          // 忽略点击填入输入框的图标
          return;
        }
        const $closeSVG = $click.closest<HTMLElement>("svg");
        if ($closeSVG && $selector.contains($closeSVG)) {
          // 忽略点击关闭图标
          // 但是好像依旧不生效
          return;
        }
        DOMUtils.preventEvent(evt);
        const searchText = $selector.getAttribute("data-text");
        if (!searchText) {
          log.error("未找到搜索建议内容", $selector);
          Qmsg.error("未找到搜索建议内容");
          return;
        }
        const url = DouYinUrlHandler.getSearchUrl(searchText);
        window.open(url, "_blank");
        return false;
      },
      { capture: true, isComposedPath: true, overrideTarget: false }
    );
    return [listener_1.off, listener_2.off];
  },
};
