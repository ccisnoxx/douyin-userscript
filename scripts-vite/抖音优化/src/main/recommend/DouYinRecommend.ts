import { $, $$, DOMUtils, log, utils } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { PatchScope } from "@/utils/PatchScope";
import { Panel } from "@components/setting/panel";
import { CommonUtil } from "@components/utils/CommonUtil";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";

export const DouYinRecommend = {
  init() {
    douYinFeatureRuntime.registerMany([
      defineMenuFeature({
        id: "dy-recommend-pause-video",
        scope: "route",
        keys: "dy-recommend-pauseVideo",
        matchRoute: (route) => route.isRecommend,
        remountOnRouteChange: true,
        trackValues: false,
        mount: () => this.pauseVideo(),
      }),
      defineMenuFeature({
        id: "dy-recommend-disable-video-satisfaction",
        scope: "route",
        keys: "dy-recommend-disableVideoSatisfaction",
        matchRoute: (route) => route.isRecommend,
        trackValues: false,
        mount: () => this.disableVideoSatisfaction(),
      }),
      defineMenuFeature<string>({
        id: "dy-recommend-automatic-continuous-playback",
        scope: "route",
        keys: "dy-recommend-automaticContinuousPlayback",
        matchRoute: (route) => route.isRecommend,
        waitDomReady: true,
        mount: ({ value }) => {
          const isPlayCollection = value === "Sequence+Collection";
          return this.automaticContinuousPlayback(isPlayCollection);
        },
      }),
    ]);
  },
  /**
   * 禁止自动播放
   */
  pauseVideo() {
    log.info(`禁止自动播放`);
    let cleaned = false;
    let cleanupListeners: (() => void) | undefined;
    const selector = ['.page-recommend-container [data-e2e="feed-active-video"] video'];
    DOMUtils.waitAnyNode<HTMLVideoElement>(selector, 10000).then(($video) => {
      if (cleaned || !$video || !DouYinRouter.isRecommend()) {
        return;
      }
      $video.autoplay = false;
      $video.pause();
      const timeout = 3000;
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
      const offAllListener = () => {
        clearTimeout(timeId);
        playListener.off();
        clickListener.off();
        keyboardListener?.off();
        cleanupListeners = undefined;
        log.info(`已移除监听自动播放`);
      };
      // 在firefox中video会重载，如果只触发一次，它依旧会自动播放
      const playCallback = (evt: Event) => {
        // disable autoplay listener remove tag
        DOMUtils.preventEvent(evt);
        $video.autoplay = false;
        $video.pause();
        log.success("成功禁止自动播放视频");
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
          offAllListener();
          if ($video.paused) {
            $video.play();
          } else {
            $video.pause();
          }
        },
        {
          capture: true,
          once: true,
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
            offAllListener();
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
      const timeId = setTimeout(offAllListener, timeout);
      cleanupListeners = offAllListener;
    });
    return [
      () => {
        cleaned = true;
        cleanupListeners?.();
      },
    ];
  },
  /**
   * 自动连播
   * @param isPlayCollection 是否播放合集内容
   */
  automaticContinuousPlayback(isPlayCollection: boolean) {
    log.info(`自动连播`);
    const isLiveSlideContainer = ($container: Element): boolean => {
      return (
        $container.matches('[data-e2e="feed-live"]') ||
        Boolean($container.closest('[data-e2e="feed-live"]')) ||
        Boolean($container.querySelector('[data-e2e="feed-live"]'))
      );
    };
    /**
     * 查找当前推荐页中非直播的活跃视频元素（无 :has() 查询，且直播检测收敛到当前滑块容器）
     */
    const queryActiveVideo = (): HTMLVideoElement | null => {
      const $videos = $$<HTMLVideoElement>('.page-recommend-container [data-e2e="feed-active-video"] video');
      for (let index = 0; index < $videos.length; index++) {
        const $video = $videos[index];
        const $activeContainer = $video.closest<HTMLElement>('[data-e2e="feed-active-video"]');
        if ($activeContainer && !isLiveSlideContainer($activeContainer)) {
          return $video;
        }
      }
      return null;
    };
    const keyboardHookPageUpAndDown = Panel.getDynamicValue("dy-keyboard-hook-pageUpAndDown");
    let cleaned = false;
    let switchGeneration = 0;
    /**
     * 切换视频
     */
    const switchActiveVideo = () => {
      const $next = $(".xgplayer-playswitch-next");
      if ($next) {
        $next.click();
      } else {
        if (keyboardHookPageUpAndDown.value) {
          Qmsg.error("自动连播切换失败，请勿禁用↑↓翻页快捷键");
          return;
        }
        const keydownEvent = new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "ArrowDown",
          code: "ArrowDown",
          keyCode: 40,
          which: 40,
        });
        DOMUtils.emit(document.body || document, keydownEvent, {
          disableHook: true,
        });
      }
    };
    /**
     * 获取合集内的信息
     */
    const queryRelatedModeInfo = () => {
      const $relatedList = $$("#related-card-list-container .related-list-item-in-small-card");
      const currentRelatedPlayIndex = $relatedList.findIndex(($el) => {
        return Boolean($el.querySelector(".video-playing-item"));
      });
      const $exit = $(
        '.slider-video span:has(svg path[d="M16.7071 3.29289C16.3166 2.90237 15.6834 2.90237 15.2929 3.29289L7.29289 11.2929C6.90237 11.6834 6.90237 12.3166 7.29289 12.7071L15.2929 20.7071C15.6834 21.0976 16.3166 21.0976 16.7071 20.7071C17.0976 20.3166 17.0976 19.6834 16.7071 19.2929L9.41421 12L16.7071 4.70711C17.0976 4.31658 17.0976 3.68342 16.7071 3.29289Z"])'
      );
      return {
        listLength: $relatedList.length,
        currentIndex: currentRelatedPlayIndex,
        maxIndex: $relatedList.length - 1,
        isEnded: currentRelatedPlayIndex === $relatedList.length - 1,
        $exit,
        $relatedList,
        $currentRelated: $relatedList[currentRelatedPlayIndex],
      };
    };
    // Single document-level capture `ended` delegation avoids per-frame MutationScheduler scans,
    // `:has([data-e2e="feed-live"])` selectors, and unbounded detached-<video> closure retention.
    const endedListener = DOMUtils.on(
      document,
      "ended",
      async (evt) => {
        if (cleaned || !DouYinRouter.isRecommend()) {
          return;
        }
        const target = evt.target;
        if (!(target instanceof Element) || target.tagName !== "VIDEO") {
          return;
        }
        const $activeVideo = target as HTMLVideoElement;
        const $activeContainer = $activeVideo.closest<HTMLElement>('[data-e2e="feed-active-video"]');
        if (!$activeContainer || isLiveSlideContainer($activeContainer)) {
          return;
        }
        const $recommend = $activeContainer.closest<HTMLElement>(".page-recommend-container");
        if (!$recommend) {
          return;
        }
        log.success(`视频播放完毕，准备切换至下一个视频`);
        DOMUtils.preventEvent(evt);
        const currentGeneration = ++switchGeneration;
        const isStale = () => cleaned || currentGeneration !== switchGeneration || !DouYinRouter.isRecommend();
        const currentVideoSrc = $activeVideo.src;
        const alreadyInSlideMode = Boolean($activeVideo.closest("#slideMode"));
        if (isPlayCollection && !alreadyInSlideMode) {
          // 仅在当前活跃滑块内查找合集入口，避免命中预加载邻近滑块或背景 DOM
          const $collectionNextEpisode = $(
            `xpath:.//div[contains(@class,'under-title-tag')]/descendant::span[contains(text(),"合集")]`,
            $activeContainer
          );
          if ($collectionNextEpisode) {
            const key = utils.getReactInstance($collectionNextEpisode)?.reactFiber?.return?.key;
            const isSeries =
              key === "series" || key === "mix" || $collectionNextEpisode.textContent.trim().startsWith("合集：");
            if (isSeries) {
              const isLatestSeries = $collectionNextEpisode.parentElement?.parentElement?.textContent
                .trim()
                .includes("已是最新集");
              if (!isLatestSeries) {
                log.success(`点击 合集`);
                $collectionNextEpisode.click();
                // 等待合集页面加载完成
                await DOMUtils.waitNode("#slideMode", 3000);
                if (isStale()) {
                  return;
                }
                log.success(`合集容器加载完成`);
                await utils.sleep(1500);
                if (isStale()) {
                  return;
                }
              }
            }
          }
        }
        if (isStale()) {
          return;
        }
        CommonUtil.interval(
          async (isTimeout) => {
            if (isStale()) {
              return true;
            }
            /**
             * 当前是否是合集播放
             */
            const isSlideMode = Boolean($activeVideo.closest("#slideMode"));
            if (isTimeout) {
              // 用超时来处理合集内播放到最后一个视频
              const { $exit } = queryRelatedModeInfo();
              if (isSlideMode) {
                log.success(`当前视频为合集中的最后一个视频，退出合集并播放下一个视频`);
                // 退出合集
                if ($exit) {
                  $exit.click();
                  log.info(`点击退出合集按钮`);
                  await utils.sleep(1500);
                } else {
                  log.error(`退出合集失败，未找到退出合集按钮`);
                }
              } else {
                log.error(`切换视频超时，切换失败`);
              }
              return true;
            }
            const $playingVideo = queryActiveVideo();
            const playingSrc = $playingVideo?.src;
            // 不是同一video元素
            // 是同一video元素,但是src不同(这个时候是在合集页面里播放的)
            if (isSlideMode) {
              // 当前为合集
              // 合集里的视频播放完后会自动往下切换
              if (playingSrc && $activeVideo === $playingVideo && currentVideoSrc !== playingSrc) {
                // 在合集里，这时候播放视频使用的是同一个video元素
                log.success("合集-切换视频成功");
                return true;
              }
            } else {
              if ($activeVideo !== $playingVideo) {
                log.success("切换视频成功");
                return true;
              }
            }
            // 切换失败
            // 继续切换
            switchActiveVideo();
          },
          500,
          5000
        );
      },
      { capture: true }
    );
    return [
      () => {
        cleaned = true;
        switchGeneration++;
        endedListener.off();
      },
      keyboardHookPageUpAndDown.destory,
    ];
  },
  /**
   * 禁用视频满意评价
   */
  disableVideoSatisfaction() {
    log.info(`禁用视频满意评价`);
    const storageScope = new PatchScope({
      owner: "recommend-disable-satisfaction",
      onError: (error) => {
        log.error("禁用视频满意评价 Storage 还原失败", error);
      },
    });
    storageScope.patchStorage(unsafeWindow.localStorage, "questionV1", String(Date.now() + 1000 * 60 * 60 * 24 * 365));
    return () => {
      storageScope.restore();
    };
  },
};
