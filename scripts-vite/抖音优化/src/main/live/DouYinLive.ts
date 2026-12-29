import { DOMUtils, MenuRegister, addStyle, cookieManager, log, utils } from "@/env";
import { DouYinHook } from "@/hook/DouYinHook";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  defineActionFeature,
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinActiveLiveRoute,
  onDomReady,
  waitNodeWithSignal,
} from "@/runtime/FeatureRuntime";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { PatchScope } from "@/utils/PatchScope";
import { Panel } from "@components/setting/panel";
import { ReactUtils } from "@components/utils/ReactUtils";
import Qmsg from "qmsg";
import { DouYinVideoPlayer } from "../video/player/DouYinVideoPlayer";
import { DouYinLiveBlock } from "./DouYinLiveBlock";
import { DouYinLiveDanmaku } from "./DouYinLiveDanmaku";
import { DouYinLiveShortCut } from "./DouYinLiveShortCut";
import { DouYinLivePlayer } from "./player/DouYinLivePlayer";

export const VideoQualityMap: {
  [key: string]: {
    label: string;
    sign: number;
  };
} = {
  auto: {
    label: "自动",
    sign: 0,
  },
  origin: {
    label: "原画",
    sign: 5,
  },
  uhd: {
    label: "蓝光",
    sign: 4,
  },
  hd: {
    label: "超清",
    sign: 3,
  },
  sd: {
    label: "高清",
    sign: 2,
  },
  ld: {
    label: "标清",
    sign: 1,
  },
};
/**
 * 直播画质
 * webcast_local_quality
 * + ld 标清
 * + sd 高清
 * + hd 超清
 * + origin 原画
 *
 * 弹幕设置
 * DanmaSetting_GiftAndPackage
 * {
 *   "__tea_cache_tokens_随机4位数字["uuid"]_playRoom.split(",")[0]": {
 *        expired: Date.now(), # 过期时间
 *        giftOn: false, # 送礼信息
 *        packageOn: false, # 福袋口令
 *    }
 * }
 */
export const DouYinLive = {
  init() {
    douYinFeatureRuntime.batch(() => {
      DouYinLiveBlock.init();
      DouYinLiveDanmaku.init();
      DouYinLivePlayer.init();
      douYinFeatureRuntime.registerMany([
        defineActionFeature({
          id: "dy-live-short-cut",
          scope: "global",
          order: 60,
          mount: () => DouYinLiveShortCut.init(),
        }),
        defineActionFeature({
          id: "dy-live-parse-player-menu",
          scope: "route",
          matchRoute: isDouYinActiveLiveRoute,
          mount: () => {
            DouYinLivePlayer.registerMenu();
            return () => {
              MenuRegister.delete("live-parsePlayerInstance");
              DouYinLivePlayer.$el.$player = null;
              DouYinLivePlayer.$data.playerInstance = null;
            };
          },
        }),
        defineMenuFeature({
          id: "dy-live-pause-video",
          scope: "route",
          keys: "live-pauseVideo",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          trackValues: false,
          mount: ({ signal }) => this.disableVideoAutoPlay(signal),
        }),
        defineMenuFeature({
          id: "dy-live-background-color",
          scope: "route",
          keys: ["live-bgColor-enable", "live-changeBackgroundColor"],
          matchRoute: isDouYinActiveLiveRoute,
          mount: () => this.changeBackgroundColor(),
        }),
        defineMenuFeature({
          id: "dy-live-prevent-wheel-switch",
          scope: "route",
          keys: "live-prevent-wheel-switchLiveRoom",
          matchRoute: isDouYinActiveLiveRoute,
          trackValues: false,
          mount: () => {
            log.info(`禁用鼠标滚轮切换直播间`);
            const result = DOMUtils.on(
              document,
              ["wheel", "mousewheel"],
              (evt) => {
                if (!DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
                  return;
                }
                DOMUtils.preventEvent(evt, true);
              },
              {
                capture: true,
                overrideTarget: false,
              }
            );
            return result.off;
          },
        }),
        defineMenuFeature({
          id: "dy-live-quick-gift",
          scope: "route",
          keys: "dy-live-quickGift",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          trackValues: false,
          mount: ({ signal }) => {
            const cleanups: (() => void)[] = [this.disableQuickGift()];
            if (typeof document !== "undefined" && document.readyState === "loading") {
              cleanups.push(
                onDomReady(() => {
                  if (!signal.aborted && DouYinRouter.isLive() && !DouYinRouter.isLiveUCenter()) {
                    window.localStorage.setItem("disable_shortcut_key_v2", "false");
                  }
                }, signal)
              );
            }
            return cleanups;
          },
        }),
        defineMenuFeature<["website-fullscreen" | "fullscreen" | "", "switch-video-play-state" | ""]>({
          id: "dy-live-click-actions",
          scope: "route-instance",
          keys: ["dy-live-doubleClickAction", "dy-live-oneClickAction"],
          mode: "or",
          matchRoute: isDouYinActiveLiveRoute,
          mount: ({ value, signal, route }) => {
            const [doubleClickActionValue, oneClickActionValue] = value;
            if (doubleClickActionValue === "" && oneClickActionValue === "") {
              return;
            }
            return this.oneClickOrDoubleClickAction(doubleClickActionValue, oneClickActionValue, signal, route.href);
          },
        }),
        defineMenuFeature({
          id: "dy-live-danmu-shield-rule",
          scope: "route",
          keys: "live-danmu-shield-rule-enable",
          matchRoute: isDouYinActiveLiveRoute,
          waitDomReady: true,
          trackValues: false,
          mount: () => DouYinHook.hookLiveMessageDecoder(),
        }),
        defineMenuFeature({
          id: "dy-live-wait-remove-pause-dialog",
          scope: "route",
          keys: "live-waitToRemovePauseDialog",
          matchRoute: isDouYinActiveLiveRoute,
          waitDomReady: true,
          trackValues: false,
          mount: () => this.waitToRemovePauseDialog(),
        }),
        defineMenuFeature({
          id: "dy-live-show-audience-count",
          scope: "route",
          keys: "dy-live-showLiveRoomAudienceCount",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          waitDomReady: true,
          trackValues: false,
          mount: ({ signal }) => this.showRoomUserCount(signal),
        }),
        defineMenuFeature<string>({
          id: "dy-live-choose-quality",
          scope: "route",
          keys: "live-chooseQuality",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          waitDomReady: true,
          isEnabled: ({ settings }) => {
            if (settings.isDisabled("live-chooseQuality")) {
              return false;
            }
            const value = settings.get<string>("live-chooseQuality");
            return Boolean(value) && value !== "auto";
          },
          mount: ({ value, signal }) => {
            this.chooseQuality(value, signal);
          },
        }),
        defineMenuFeature({
          id: "dy-live-auto-enter-fullscreen",
          scope: "route",
          keys: "live-autoEnterElementFullScreen",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          waitDomReady: true,
          trackValues: false,
          mount: ({ signal }) => {
            this.autoEnterElementFullScreen(signal);
          },
        }),
        defineMenuFeature({
          id: "dy-live-auto-close-chatroom",
          scope: "route",
          keys: "dy-live-autoCloseChatRoom",
          matchRoute: isDouYinActiveLiveRoute,
          remountOnRouteChange: true,
          waitDomReady: true,
          trackValues: false,
          mount: ({ signal }) => {
            this.autoCloseChatRoom(signal);
          },
        }),
      ]);
    });
  },
  /**
   * 自动进入网页全屏
   */
  autoEnterElementFullScreen(signal?: AbortSignal) {
    ReactUtils.waitReactPropsToSet(
      "xg-icon.xgplayer-fullscreen + xg-icon  div:has(>svg)",
      "reactFiber",
      {
        check(reactInstance) {
          return typeof reactInstance?.memoizedProps?.onClick === "function";
        },
        set(reactInstance, $target) {
          if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          const $xgIcon = $target.closest<HTMLElement>("xg-icon");
          if ($xgIcon && DOMUtils.text($xgIcon).includes("退出网页全屏")) {
            log.warn("抖音已自动进入网页全屏，不执行脚本的操作");
            return;
          }
          reactInstance.memoizedProps.onClick();
          log.success("成功自动进入网页全屏");
        },
      },
      { signal }
    );
  },
  /**
   * 选择画质
   * @param quality 选择的画质，默认原画
   */
  chooseQuality(quality = "origin", signal?: AbortSignal) {
    const hasOwnQuality = (key: string): boolean => Object.prototype.hasOwnProperty.call(VideoQualityMap, key);
    if (!hasOwnQuality(quality)) {
      log.error("未知的直播画质配置：【" + quality + "】");
      return;
    }
    const chooseQualityName = VideoQualityMap[quality].label;
    const selectAvailableQuality = (currentQualityList: unknown, targetQuality: string): string | undefined => {
      if (!Array.isArray(currentQualityList) || currentQualityList.length === 0) {
        return undefined;
      }
      if (currentQualityList.includes(targetQuality)) {
        return targetQuality;
      }
      Qmsg.warning("当前直播没有【" + targetQuality + "】画质，自动选择最高画质");
      const knownQualities = currentQualityList.filter((item): item is string => {
        if (typeof item !== "string" || !hasOwnQuality(item)) {
          log.error("画质【" + String(item) + "】不存在");
          return false;
        }
        return true;
      });
      if (knownQualities.length === 0) {
        return undefined;
      }
      const sortedQualityList = [...knownQualities].sort((a, b) => VideoQualityMap[a].sign - VideoQualityMap[b].sign);
      return sortedQualityList[sortedQualityList.length - 1];
    };
    window.localStorage.setItem("webcast_local_quality", quality);
    cookieManager.update({
      name: "webcast_local_quality",
      value: quality,
      domain: ".douyin.com",
    });
    cookieManager.update({
      name: "live_local_quality",
      value: quality,
      domain: ".douyin.com",
    });
    ReactUtils.waitReactPropsToSet(
      'xg-inner-controls xg-right-grid >div:has([data-e2e="quality-selector"])',
      "reactProps",
      {
        check(reactInstance) {
          return (
            typeof reactInstance?.children?.props?.children?.props?.qualityHandler === "object" &&
            typeof reactInstance?.children?.props?.children?.props?.qualityHandler?.getCurrentQualityList === "function"
          );
        },
        set(reactInstance) {
          if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          const qualityHandler = reactInstance.children.props.children.props.qualityHandler;
          // 当前直播可选的画质
          const currentQualityList: string[] = qualityHandler.getCurrentQualityList();
          const selectedQuality = selectAvailableQuality(currentQualityList, quality);
          if (!selectedQuality) {
            return;
          }
          qualityHandler.setCurrentQuality(selectedQuality);
          log.success("成功设置画质为【" + selectedQuality + "】");
        },
      },
      { signal }
    );
    ReactUtils.waitReactPropsToSet(
      "#PlayerLayout .douyin-player-controls .QualitySwitchNewPlugin > div",
      "reactFiber",
      {
        check(reactPropInst) {
          return (
            typeof reactPropInst?.return?.memoizedProps?.qualityHandler?.setCurrentQuality === "function" &&
            Array.isArray(reactPropInst?.return?.memoizedProps?.qualityList)
          );
        },
        set(reactPropInst) {
          if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          const qualityHandler = reactPropInst.return.memoizedProps.qualityHandler;
          // 当前直播可选的画质
          const currentQualityList: string[] = reactPropInst?.return?.memoizedProps?.qualityList;
          const selectedQuality = selectAvailableQuality(currentQualityList, quality);
          if (!selectedQuality) {
            return;
          }
          qualityHandler.setCurrentQuality(selectedQuality);
          log.success("成功设置画质为【" + selectedQuality + "】");
        },
      },
      { signal }
    );
    const switchSelector = `#PlayerLayout .douyin-player-controls .QualitySwitchNewPlugin > div [data-e2e="quality-selector"] > div:contains("${chooseQualityName}")`;
    ReactUtils.waitReactPropsToSet(
      switchSelector,
      "reactProps",
      {
        check(reactPropInst) {
          return typeof reactPropInst?.onClick === "function";
        },
        set(reactPropInst, $el) {
          if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          log.success(`调用onClick切换至画质【${DOMUtils.text($el)}】`);
          reactPropInst.onClick();
        },
      },
      { signal }
    );
  },
  /**
   * 长时间无操作，已暂停播放
   * 累计节能xx分钟
   */
  waitToRemovePauseDialog() {
    log.info("监听【长时间无操作，已暂停播放】弹窗");
    /**
     * 检测并关闭弹窗
     * @param $el
     * @param from 检测来源
     * + "1"
     * + "2"
     */
    const checkDialogToClose = ($el: HTMLElement, from: string) => {
      const eleText = DOMUtils.text($el);
      if (eleText.includes("长时间无操作") && eleText.includes("暂停播放")) {
        Qmsg.info(`检测${from}：出现【长时间无操作，已暂停播放】弹窗`);
        let closeDialogFn: Function | null = null;
        const $rect = utils.getReactInstance($el);
        if (typeof $rect.reactContainer === "object" && $rect.reactContainer) {
          closeDialogFn =
            utils.queryProperty($rect.reactContainer, (obj) => {
              // 不要用onMaskClick，该函数调用不会关闭弹窗
              if (typeof obj["onClose"] === "function") {
                return {
                  isFind: true,
                  data: obj["onClose"],
                };
              } else if (typeof obj?.["memoizedProps"]?.["onClose"] === "function") {
                return {
                  isFind: true,
                  data: obj?.["memoizedProps"]?.["onClose"],
                };
              } else {
                // 未找到，进入下一层
                return {
                  isFind: false,
                  data: obj["child"],
                };
              }
            }) || $rect?.reactContainer?.memoizedState?.element?.props?.children?.props?.onClose;
        }
        if (typeof closeDialogFn !== "function") {
          if (typeof $rect.reactFiber === "object" && $rect.reactFiber && ["3"].includes(from.toString())) {
            closeDialogFn = utils.queryProperty($rect.reactFiber, (obj) => {
              // 不要用onMaskClick，该函数调用不会关闭弹窗
              if (typeof obj["onClose"] === "function") {
                return {
                  isFind: true,
                  data: obj["onClose"],
                };
              } else if (typeof obj?.["memoizedProps"]?.["onClose"] === "function") {
                return {
                  isFind: true,
                  data: obj?.["memoizedProps"]?.["onClose"],
                };
              } else {
                // 未找到，进入下一层
                return {
                  isFind: false,
                  data: obj["return"],
                };
              }
            });
          }
        }
        if (typeof closeDialogFn === "function") {
          Qmsg.success(`检测${from}：调用函数关闭弹窗`);
          closeDialogFn();
          return true;
        }
      }
      return false;
    };
    const observerTarget = document.body || document.documentElement;
    const scanLivePauseDialog = (batch: DouYinMutationBatch) => {
      let elementTimingCount = 0;
      let bodyDialogCount = 0;
      let tipsLayoutCount = 0;
      let closedCount = 0;
      DouYinPerformance.measure(
        "live.pauseDialog.scan",
        () => {
          if (!DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          const elementTimingList = DouYinMutationScheduler.collectElements<HTMLDivElement>(
            batch,
            "body > div[elementtiming='element-timing']",
            { root: observerTarget }
          );
          const bodyDialogList = DouYinMutationScheduler.collectElements<HTMLDivElement>(
            batch,
            'body > div:not([id="root"]):not(:empty)',
            { root: observerTarget }
          );
          const tipsLayoutList = DouYinMutationScheduler.collectElements<HTMLDivElement>(batch, "#TipsLayout > div", {
            root: observerTarget,
          });
          elementTimingCount = elementTimingList.length;
          bodyDialogCount = bodyDialogList.length;
          tipsLayoutCount = tipsLayoutList.length;
          elementTimingList.forEach(($elementTiming) => {
            if (checkDialogToClose($elementTiming, "1")) {
              closedCount++;
            }
          });
          bodyDialogList.forEach(($el) => {
            if (checkDialogToClose($el, "2")) {
              closedCount++;
            }
          });
          tipsLayoutList.forEach(($el) => {
            if (checkDialogToClose($el, "3")) {
              closedCount++;
            }
          });
        },
        () => ({
          pathname: window.location.pathname,
          enabled: true,
          elementTimingCount,
          bodyDialogCount,
          tipsLayoutCount,
          closedCount,
          isFullScan: batch.isFullScan,
        })
      );
    };

    const stopObserver = DouYinMutationScheduler.register({
      id: "live.pauseDialog",
      scope: "live",
      target: observerTarget,
      config: {
        subtree: true,
        childList: true,
      },
      mutationSelectors: ["body > div:not(#root)", "body > div[elementtiming='element-timing']", "#TipsLayout > div"],
      immediate: true,
      minIntervalMs: 100,
      priority: "idle",
      run: scanLivePauseDialog,
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });
    return [
      () => {
        stopObserver();
      },
    ];
  },
  /**
   * 禁止自动播放视频
   */
  disableVideoAutoPlay(signal: AbortSignal) {
    log.info("禁止自动播放视频");
    let cleanupRegisteredListeners: (() => void) | undefined;
    // 两种播放器共享一次等待，保留旧版同时命中时的选择顺序。
    waitNodeWithSignal(
      () =>
        document.querySelector<HTMLVideoElement>('.basicPlayer[data-e2e="basicPlayer"] video') ??
        document.querySelector<HTMLVideoElement>("#PlayerLayout .douyin-player video"),
      { signal, attributeFilter: ["class", "data-e2e", "id"] }
    ).then(($video) => {
      if (signal.aborted || !$video || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) return;

      $video.autoplay = false;
      $video.pause();
      const timeout = 3000;
      // 移除旧的监听
      DOMUtils.off(
        $video,
        "play",
        void 0,
        {
          capture: true,
        },
        (value) => {
          return value.callback.toString().includes("disable autoplay listener remove tag");
        }
      );
      DOMUtils.off(
        $video,
        "pause",
        void 0,
        {
          capture: true,
        },
        (value) => {
          return value.callback.toString().includes("disable autoplay listener remove tag");
        }
      );
      DOMUtils.off($video.parentElement, "click", void 0, {}, (value) => {
        return value.callback.toString().includes("disable autoplay listener remove tag");
      });
      DOMUtils.off(
        window,
        "keydown",
        void 0,
        {
          capture: true,
        },
        (value) => {
          return value.callback.toString().includes("disable autoplay listener remove tag");
        }
      );

      let timeId: ReturnType<typeof setTimeout> | undefined;
      let initialListenersStopped = false;
      let pauseReloadListener: { off: () => void } | undefined;
      let playReloadListener: { off: () => void } | undefined;
      const removeReloadWorkaround = () => {
        pauseReloadListener?.off();
        pauseReloadListener = undefined;
        playReloadListener?.off();
        playReloadListener = undefined;
      };
      const listenPlayVideo = () => {
        playReloadListener?.off();
        DOMUtils.off(
          $video,
          "play",
          void 0,
          {
            capture: true,
          },
          (value) => {
            return value.callback.toString().includes("disable autoplay listener remove tag");
          }
        );
        playReloadListener = DOMUtils.on(
          $video,
          "play",
          () => {
            // disable autoplay listener remove tag
            // 如果长时间暂停会导致点击播放时不加载直播
            // 此bug仅在firefox上复现
            // 临时解决方法：监听play事件重载视频
            log.info(`播放-视频重载`);
            DouYinLivePlayer.reloadVideo();
          },
          {
            once: true,
            capture: true,
          }
        );
      };
      const stopInitialListeners = (enableReloadWorkaround: boolean) => {
        if (initialListenersStopped) {
          return;
        }
        initialListenersStopped = true;
        if (timeId != null) {
          clearTimeout(timeId);
          timeId = undefined;
        }
        playListener.off();
        clickListener.off();
        keyboardListener.off();
        log.info(`已移除监听自动播放`);
        if (!enableReloadWorkaround || signal.aborted) {
          return;
        }
        pauseReloadListener = DOMUtils.on(
          $video,
          "pause",
          () => {
            // disable autoplay listener remove tag
            // 第2、3、4...次暂停一段时间后再播放依旧卡屏（不加载，依旧firefox）
            // 监听暂停，监听播放
            listenPlayVideo();
          },
          {
            capture: true,
          }
        );
        listenPlayVideo();
      };
      // 在firefox中video会重载，如果只触发一次，它依旧会自动播放
      const playCallback = (evt: Event) => {
        // disable autoplay listener remove tag
        DOMUtils.preventEvent(evt);
        $video.autoplay = false;
        $video.pause();
        log.success("成功禁止自动播放视频(直播)");
      };
      const playListener = DOMUtils.on($video, "play", playCallback, {
        capture: true,
      });
      const clickListener = DOMUtils.on(
        $video.parentElement,
        "click",
        (evt) => {
          // disable autoplay listener remove tag
          DOMUtils.preventEvent(evt);
          stopInitialListeners(true);
          if ($video.paused) {
            $video.play();
          } else {
            $video.pause();
          }
        },
        {
          capture: true,
          once: true,
          overrideTarget: false,
        }
      );
      const keyboardListener = DOMUtils.on(
        window,
        "keydown",
        (evt) => {
          // disable autoplay listener remove tag
          if (DouYinUtils.isIgnoreKeyboardTarget()) {
            return;
          }
          if (evt.code === "Space" && !evt.ctrlKey && !evt.altKey && !evt.shiftKey && !evt.metaKey) {
            DOMUtils.preventEvent(evt);
            stopInitialListeners(true);
            if ($video.paused) {
              $video.play();
            } else {
              $video.pause();
            }
          }
        },
        {
          capture: true,
        }
      );
      timeId = setTimeout(() => {
        stopInitialListeners(true);
      }, timeout);
      cleanupRegisteredListeners = () => {
        stopInitialListeners(false);
        removeReloadWorkaround();
      };
      if (signal.aborted) {
        cleanupRegisteredListeners();
      }
    });

    return () => {
      cleanupRegisteredListeners?.();
    };
  },
  /**
   * 修改视频背景颜色
   * @param color 颜色
   */
  changeBackgroundColor() {
    log.info("修改视频背景颜色");
    const color = Panel.getValue<string>("live-changeBackgroundColor");
    return addStyle(/*css*/ `
		div[id^="living_room_player_container"] div[data-anchor-id="living-background"] div:has(>.xgplayer-dynamic-bg),
		#LeftBackgroundLayout {
			background: ${color} !important;
		}
		div[id^="living_room_player_container"] div[data-anchor-id="living-background"] .xgplayer-dynamic-bg,
		#LeftBackgroundLayout .douyin-player-dynamic-background{
			visibility: hidden;
		}
		`);
  },
  /**
   * 自动关闭聊天室
   *
   * 兼容旧版 `.chatroom_close` 与当前新版构建关闭按钮 `.KH9DQgyz`（不匹配展开入口 `.chat_room_fold`），
   * 并在点击前确认 `#chatroom` 处于展开可见态，避免已收起时重复触发。
   */
  autoCloseChatRoom(signal?: AbortSignal) {
    ReactUtils.waitReactPropsToSet(
      "#chatroom .chatroom_close, #chatroom .KH9DQgyz",
      "reactFiber",
      {
        check(reactPropInst) {
          return typeof reactPropInst?.memoizedProps?.onClick === "function";
        },
        set(_reactPropInst, $el) {
          if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          const $chatroom = $el.closest<HTMLElement>("#chatroom");
          if ($chatroom) {
            const computedDisplay =
              typeof window.getComputedStyle === "function" ? window.getComputedStyle($chatroom)?.display : undefined;
            const rectWidth =
              typeof $chatroom.getBoundingClientRect === "function"
                ? $chatroom.getBoundingClientRect().width
                : undefined;
            if (
              $chatroom.style?.display === "none" ||
              computedDisplay === "none" ||
              (typeof rectWidth === "number" && rectWidth <= 0)
            ) {
              return;
            }
          }
          log.info(`自动关闭聊天室-点击关闭聊天室按钮`);
          $el.click();
        },
      },
      { signal }
    );
  },
  /**
   * 禁用快捷键送礼
   */
  disableQuickGift() {
    log.info(`禁用快捷键送礼 - localStorage处理`);
    const storageScope = new PatchScope({
      owner: "live-disable-quick-gift",
      onError: (error) => {
        log.error("禁用快捷键送礼 Storage 还原失败", error);
      },
    });
    storageScope.patchStorage(window.localStorage, "disable_shortcut_key_v2", "false");
    return () => {
      storageScope.restore();
    };
  },

  /**
   * 双击video动作
   * @param doubleClickAction 双击动作
   * @param oneClickAction 单击动作
   */
  oneClickOrDoubleClickAction(
    doubleClickAction: "website-fullscreen" | "fullscreen" | "",
    oneClickAction: "switch-video-play-state" | "",
    signal: AbortSignal,
    roomUrl: string
  ) {
    log.info(`直播点击动作：double=${doubleClickAction || "none"}, single=${oneClickAction || "none"}`);
    // DOMUtils.onOneOrDouble 的 off 不取消待执行的单击。由当前房间持有计时器。
    let pending: { player: Element; timer: ReturnType<typeof setTimeout> } | undefined;
    const cancel = () => {
      if (pending) clearTimeout(pending.timer);
      pending = undefined;
    };
    const listener = DOMUtils.on<MouseEvent>(
      document,
      "click",
      '[id^="living_player_container"] .douyin-player',
      (evt, player) => {
        const target = evt.target;
        const double = pending?.player === player;
        cancel();
        if (signal.aborted || location.href !== roomUrl || !(target instanceof Element)) return;
        // 保持原来的判定顺序，双击只检查第二次点击是否落在操作区。
        const canHandle = () =>
          player.isConnected &&
          player.contains(target) &&
          !target.closest(".douyin-player-controls, #ShortTouchLayout, #short_touch_land_lottery_land_userMain");
        if (double) {
          if (doubleClickAction && canHandle()) {
            DOMUtils.preventEvent(evt);
            DouYinVideoPlayer.autoEnterElementFullScreen(true, doubleClickAction === "website-fullscreen");
          }
          return;
        }
        const video = player.querySelector("video");
        const timer = setTimeout(() => {
          pending = undefined;
          if (
            !oneClickAction ||
            signal.aborted ||
            location.href !== roomUrl ||
            !canHandle() ||
            player.querySelector("video") !== video
          )
            return;
          if (!video) {
            Qmsg.error("未找到video元素");
            return;
          }
          if (video.paused) {
            DouYinLivePlayer.reloadVideo();
          } else {
            video.pause();
            log.info("暂停视频");
          }
        }, 300);
        pending = { player, timer };
      },
      { capture: true, overrideTarget: false }
    );
    return () => {
      cancel();
      listener.off();
    };
  },
  /**
   * 显示直播间具体人数
   */
  showRoomUserCount(signal: AbortSignal) {
    log.info("显示直播间具体人数");
    let stopObserver: (() => void) | undefined;
    const audienceSelector = '[data-e2e="live-room-audience"]';
    waitNodeWithSignal(audienceSelector, { signal, attributeFilter: ["data-e2e"] }).then(($audience) => {
      if (signal.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) return;
      if (!$audience) {
        log.error("未找到观众人数元素");
        return;
      }
      const $liveingContainer = $audience.closest('[data-e2e="living-container"]');
      if (!$liveingContainer) {
        log.error("未找到直播间容器");
        return;
      }
      const react = utils.getReactInstance($audience)?.reactFiber;
      if (!react) {
        log.error("未找到react实例");
        return;
      }
      const observerTarget = document.body || document.documentElement;
      let currentAudience: HTMLElement | null = $audience;
      let currentReact: typeof react | undefined = react;
      const updateRoomUserCount = (batch: DouYinMutationBatch) => {
        if (signal.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
          return;
        }
        if (!currentAudience?.isConnected) {
          const nextAudience =
            DouYinMutationScheduler.collectElements<HTMLElement>(batch, audienceSelector, {
              root: observerTarget,
            })[0] ?? null;
          if (!nextAudience || !nextAudience.closest('[data-e2e="living-container"]')) {
            return;
          }
          currentAudience = nextAudience;
          currentReact = utils.getReactInstance(nextAudience)?.reactFiber;
        }
        const activeReact = utils.getReactInstance(currentAudience)?.reactFiber ?? currentReact;
        if (!activeReact) {
          return;
        }
        currentReact = activeReact;
        const display_value = utils.queryProperty(activeReact, (target) => {
          // {
          //     "display_long": "10万+在线观众",
          //     "display_middle": "10万+",
          //     "display_short": "10万+",
          //     "display_value": 138770,
          //     "display_version": 1663849727,
          //     "incremental": false,
          //     "is_hidden": false
          // }
          const __display_value__ =
            target?.memoizedProps?.value?.store?.roomStore?.roomInfo?.room?.room_view_stats?.display_value;
          if (typeof __display_value__ === "number") {
            return {
              isFind: true,
              data: __display_value__,
            };
          } else {
            return {
              isFind: false,
              data: target?.return,
            };
          }
        });
        if (typeof display_value === "number") {
          const displayText = String(display_value);
          if (currentAudience.textContent !== displayText) {
            DOMUtils.text(currentAudience, displayText);
            log.info(`更新人数：${displayText}`);
          }
        }
      };
      stopObserver = DouYinMutationScheduler.register({
        id: "live.showRoomUserCount",
        scope: "live",
        target: observerTarget,
        config: {
          subtree: true,
          childList: true,
        },
        mutationSelectors: ['[data-e2e="live-room-audience"]', "#HeaderLayout", '[id*="living_room_player_container"]'],
        immediate: true,
        minIntervalMs: 500,
        priority: "idle",
        run: updateRoomUserCount,
        meta: () => ({
          pathname: window.location.pathname,
        }),
      });
    });
    return [
      () => {
        stopObserver?.();
        stopObserver = undefined;
      },
    ];
  },
};
