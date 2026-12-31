import { $, DOMUtils, log, utils } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { defineMenuFeature, douYinFeatureRuntime, waitNodeWithSignal } from "@/runtime/FeatureRuntime";
import { preventVideoAutoplay } from "../video/VideoAutoplay";
import { findPlaybackVideo, isPlayerPreview } from "@/utils/PlayerMedia";
import { PatchScope } from "@/utils/PatchScope";
import { Panel } from "@components/setting/panel";
import { sleepAbortable } from "@components/utils/sleepAbortable";
import { CommonUtil } from "@components/utils/CommonUtil";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";

const activeVideo = () => findPlaybackVideo(document, '.page-recommend-container [data-e2e="feed-active-video"] video');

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
        mount: ({ signal }) => this.pauseVideo(signal),
      }),
      defineMenuFeature({
        id: "dy-recommend-disable-video-satisfaction",
        scope: "route",
        keys: "dy-recommend-disableVideoSatisfaction",
        matchRoute: (route) => route.isRecommend,
        trackValues: false,
        mount: () => this.disableVideoSatisfaction(),
      }),
      defineMenuFeature<boolean | "Sequence+Collection">({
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
  pauseVideo(signal?: AbortSignal) {
    log.info("禁止自动播放");
    return [
      preventVideoAutoplay({
        signal,
        matchesRoute: () => DouYinRouter.isRecommend(),
        findVideo: activeVideo,
      }),
    ];
  },
  /**
   * 自动连播
   * @param isPlayCollection 是否播放合集内容
   */
  automaticContinuousPlayback(isPlayCollection: boolean) {
    log.info(`自动连播`);
    const keyboardHookPageUpAndDown = Panel.getDynamicValue("dy-keyboard-hook-pageUpAndDown");
    let pendingSwitch: AbortController | undefined;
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
    const exitCollection = () => {
      const $exit = $(
        '.slider-video span:has(svg path[d="M16.7071 3.29289C16.3166 2.90237 15.6834 2.90237 15.2929 3.29289L7.29289 11.2929C6.90237 11.6834 6.90237 12.3166 7.29289 12.7071L15.2929 20.7071C15.6834 21.0976 16.3166 21.0976 16.7071 20.7071C17.0976 20.3166 17.0976 19.6834 16.7071 19.2929L9.41421 12L16.7071 4.70711C17.0976 4.31658 17.0976 3.68342 16.7071 3.29289Z"])'
      );
      if ($exit) $exit.click();
      else log.error("退出合集失败，未找到退出合集按钮");
    };

    const getCollectionEntry = (container: HTMLElement) => {
      const entry = $(
        `xpath:.//div[contains(@class,'under-title-tag')]/descendant::span[contains(text(),"合集")]`,
        container
      );
      if (!entry) return;
      const key = utils.getReactInstance(entry)?.reactFiber?.return?.key;
      if (key !== "series" && key !== "mix" && !entry.textContent.trim().startsWith("合集：")) return;
      if (!entry.parentElement?.parentElement?.textContent.includes("已是最新集")) return entry;
    };

    // Single document-level capture `ended` delegation avoids per-frame MutationScheduler scans,
    // `:has([data-e2e="feed-live"])` selectors, and unbounded detached-<video> closure retention.
    const endedListener = DOMUtils.on(
      document,
      "ended",
      async (evt) => {
        if (!DouYinRouter.isRecommend()) {
          return;
        }
        const target = evt.target;
        if (!(target instanceof Element) || target.tagName !== "VIDEO") {
          return;
        }
        const $activeVideo = target as HTMLVideoElement;
        const $activeContainer = $activeVideo.closest<HTMLElement>('[data-e2e="feed-active-video"]');
        if (!$activeContainer || isPlayerPreview($activeVideo) || $activeVideo.closest('[data-e2e="feed-live"]')) {
          return;
        }
        const $recommend = $activeContainer.closest<HTMLElement>(".page-recommend-container");
        if (!$recommend) {
          return;
        }
        log.success(`视频播放完毕，准备切换至下一个视频`);
        DOMUtils.preventEvent(evt);
        pendingSwitch?.abort();
        pendingSwitch = new AbortController();
        const { signal } = pendingSwitch;
        const src = $activeVideo.src;
        const currentSrc = $activeVideo.currentSrc;
        // 合集和普通推荐都可能复用 video。站点已经切换时不能再翻页或退出新合集。
        const stillCurrent = () =>
          !signal.aborted &&
          DouYinRouter.isRecommend() &&
          $activeVideo.src === src &&
          $activeVideo.currentSrc === currentSrc &&
          activeVideo() === $activeVideo;
        const collection =
          isPlayCollection && !$activeVideo.closest("#slideMode") && getCollectionEntry($activeContainer);
        if (collection) {
          collection.click();
          await waitNodeWithSignal("#slideMode", { signal, timeoutMs: 3000 });
          if (!stillCurrent()) return;
          await sleepAbortable(1500, signal);
        }
        CommonUtil.interval(
          (timedOut) => {
            if (!stillCurrent()) return true;
            if (timedOut) {
              if ($activeVideo.closest("#slideMode")) exitCollection();
              else log.error("切换视频超时，切换失败");
              return true;
            }
            switchActiveVideo();
          },
          500,
          5000,
          signal
        );
      },
      { capture: true }
    );
    return [
      () => {
        pendingSwitch?.abort();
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
