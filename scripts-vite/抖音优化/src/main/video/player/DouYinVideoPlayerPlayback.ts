/**
 * Playback quality, rate, and video fit commands.
 */
import { $$, addStyle, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { PatchScope } from "@/utils/PatchScope";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import { douYinPlayerRuntime } from "./DouYinPlayerRuntime";
import type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

const QUALITY_SESSION_KEY = "MANUAL_SWITCH";

type VideoQualityDefinition = Readonly<{
  done: number;
  gearClarity: string;
  gearName: string;
  gearType: number;
  qualityType?: number;
  clarityReal?: readonly string[];
}>;

const HIGH_CLARITY_REAL: readonly string[] = Object.freeze([
  "adapt_lowest_4_1",
  "normal_1080_0",
  "adapt_lowest_1440_1",
  "low_720_0",
  "normal_720_0",
  "low_540_0",
  "normal_540_0",
  "adapt_lowest_1080_1",
  "lower_540_0",
  "adapt_low_540_0",
  "720_2_1",
  "540_2_1",
  "540_3_1",
]);

const STANDARD_CLARITY_REAL: readonly string[] = Object.freeze([
  "normal_1080_0",
  "normal_1080_0",
  "normal_720_0",
  "low_720_0",
  "normal_540_0",
  "low_720_0",
  "low_540_0",
  "low_540_0",
  "lower_540_0",
  "adapt_low_540_0",
  "adapt_low_540_0",
  "adapt_lowest_1080_1",
  "720_2_1",
  "720_2_1",
  "720_3_1",
  "540_2_1",
  "720_3_1",
  "540_2_1",
  "720_4_1",
  "720_4_1",
  "540_3_1",
  "540_3_1",
]);

const VIDEO_QUALITY_DEFINITIONS: readonly VideoQualityDefinition[] = Object.freeze([
  {
    done: 1,
    gearClarity: "20",
    qualityType: 72,
    gearName: "超清 4K",
    gearType: -2,
    clarityReal: HIGH_CLARITY_REAL,
  },
  {
    done: 1,
    gearClarity: "10",
    qualityType: 7,
    gearName: "超清 2K",
    gearType: -1,
    clarityReal: HIGH_CLARITY_REAL,
  },
  {
    done: 1,
    gearClarity: "5",
    gearName: "高清 1080P",
    gearType: 1,
    clarityReal: STANDARD_CLARITY_REAL,
    qualityType: 1,
  },
  {
    done: 1,
    gearClarity: "4",
    gearName: "高清 720P",
    gearType: 2,
    clarityReal: STANDARD_CLARITY_REAL,
    qualityType: 10,
  },
  {
    done: 1,
    gearClarity: "3",
    gearName: "标清 540P",
    gearType: 3,
    clarityReal: STANDARD_CLARITY_REAL,
    qualityType: 20,
  },
  {
    done: 1,
    gearClarity: "2",
    gearName: "极速",
    gearType: 4,
    qualityType: 21,
  },
  {
    done: 1,
    gearClarity: "0",
    gearName: "智能",
    gearType: 0,
    clarityReal: STANDARD_CLARITY_REAL,
  },
  {
    done: -999,
    gearClarity: "-999",
    gearName: "无",
    gearType: -999,
  },
]);

const VIDEO_QUALITY_BY_GEAR_TYPE = new Map<
  number,
  {
    definition: VideoQualityDefinition;
    serialized: string;
  }
>(
  VIDEO_QUALITY_DEFINITIONS.map((definition) => [
    definition.gearType,
    {
      definition,
      serialized: JSON.stringify(definition),
    },
  ])
);

const syncVideoQualityStorage = (definition: VideoQualityDefinition, serialized: string) => {
  const localQualityStr = unsafeWindow.sessionStorage.getItem(QUALITY_SESSION_KEY);
  if (localQualityStr) {
    const localQualityConfig = utils.toJSON(localQualityStr);
    if (localQualityConfig?.["gearName"] === definition.gearName) {
      return;
    }
  }
  unsafeWindow.sessionStorage.setItem(QUALITY_SESSION_KEY, serialized);
};

/**
 * 选择视频清晰度(画质)
 *
 * "Win32", "Windows" 限制hardwareConcurrency > 8 才有超清2k、4k的视频
 *
 * "Mac68K", "MacPPC", "Macintosh", "MacIntel" 限制hardwareConcurrency >= 8 才有超清2k、4k的视频
 *
 * @param [mode=0] 视频播放模式
 */
export function chooseQuality(mode = 0) {
  log.info("选择视频清晰度: " + mode);
  const entry = VIDEO_QUALITY_BY_GEAR_TYPE.get(mode);
  if (!entry) {
    log.error("该清晰度不存在: " + mode);
    return;
  }
  const { definition, serialized } = entry;
  if (definition.gearName === "无") {
    return;
  }
  const storageScope = new PatchScope({
    owner: "video-choose-quality",
    onError: (error) => {
      log.error("清晰度 Storage 还原失败", error);
    },
  });
  storageScope.patchStorage(unsafeWindow.sessionStorage, QUALITY_SESSION_KEY, serialized);
  const onActivePlayerChange = () => {
    if (DouYinRouter.isLive()) {
      return;
    }
    syncVideoQualityStorage(definition, serialized);
  };
  douYinPlayerRuntime.addEventListener("activechange", onActivePlayerChange);
  log.success("设置当前视频的清晰度: " + definition.gearName);
  return () => {
    douYinPlayerRuntime.removeEventListener("activechange", onActivePlayerChange);
    storageScope.restore();
  };
}

const PLAYBACK_RATE_SESSION_KEY = "player_playbackratio";
const PLAYBACK_SETTING_SELECTORS = ["xg-icon.xgplayer-playback-setting", ".douyin-player-playback-setting"];
const INNER_PLAYER_ROOT_SELECTOR = ".xgplayer, .douyin-player";
const OUTER_PLAYER_ROOT_SELECTOR = ".basePlayerContainer";

export const findPlayerVideoForElement = ($el: Element): HTMLVideoElement | null => {
  const $innerRoot = $el.closest(INNER_PLAYER_ROOT_SELECTOR);
  if ($innerRoot) {
    const $innerVideo = $innerRoot.querySelector<HTMLVideoElement>("video");
    if ($innerVideo) {
      return $innerVideo;
    }
  }
  const $outerRoot = $el.closest(OUTER_PLAYER_ROOT_SELECTOR);
  if ($outerRoot) {
    return $outerRoot.querySelector<HTMLVideoElement>("video");
  }
  return null;
};

const applyRateToPlaybackSetting = ($playbackSetting: Element, numericRate: number, ignoreLive: boolean = false) => {
  const $video = findPlayerVideoForElement($playbackSetting);
  if ($video && (!ignoreLive || !$video.closest('[data-e2e="feed-live"]'))) {
    $video.playbackRate = numericRate;
  }
  const $container = utils.getReactInstance($playbackSetting).reactContainer;
  const updatePlayBackRatio = $container?.memoizedState?.element?.props?.xgCase?.updatePlayBackRatio;
  if (typeof updatePlayBackRatio === "function") {
    updatePlayBackRatio();
    return true;
  }
  return false;
};

/**
 * 选择视频倍速
 * @param [rate="1"] 倍速
 */
export function chooseVideoRate(rate: VideoPlayerRate = "1", options?: { silent?: boolean; ignoreLive?: boolean }) {
  /**
   * 设置播放倍速
   *
   * 先设置session的值，再调用更新函数
   * @param value
   */
  const setRate = function (value: VideoPlayerRate = "1") {
    unsafeWindow.sessionStorage.setItem(PLAYBACK_RATE_SESSION_KEY, String(value));
    let isSuccess = false;
    const $$playbackSetting = [
      ...$$<HTMLLIElement>("xg-icon.xgplayer-playback-setting"),
      ...$$<HTMLElement>(".douyin-player-playback-setting"),
    ];
    if (!$$playbackSetting.length) {
      if (!options?.silent) {
        Qmsg.error("未找到倍速按钮元素");
      }
      return false;
    }
    const numericRate = Number(value);
    const ignoreLive = Boolean(options?.ignoreLive);
    $$playbackSetting.forEach(($playbackSetting) => {
      if (applyRateToPlaybackSetting($playbackSetting, numericRate, ignoreLive)) {
        isSuccess = true;
      }
    });
    if (!isSuccess) {
      if (!options?.silent) {
        Qmsg.error("设置倍速失败，原因：未找到更新播放倍速的函数");
      }
    } else {
      log.success("调用函数设置倍速成功");
    }
    return isSuccess;
  };
  return setRate(rate);
}

/**
 * 自定义video object-fit
 * @param value
 */
export function objectFit(value: string) {
  const allowValue = ["fill", "contain", "cover", "none", "scale-down"];
  if (!allowValue.includes(value)) return;
  log.info(`自定义video object-fit`);
  return addStyle(/*css*/ `
		.xgplayer video,
    .douyin-player video {
			object-fit: ${value};
		}
		`);
}

/**
 * 固定倍速
 * @param rate 速度
 */
export function playbackrate(rate: number | string) {
  const numericRate = Number(rate);
  if (utils.isNull(rate) || Number.isNaN(numericRate)) return;
  log.info(`自定义播放倍速：${rate}`);
  const rateStr = String(rate) as VideoPlayerRate;
  const scanPlaybackRate = (batch: DouYinMutationBatch) => {
    let applied = false;
    DouYinPerformance.measure(
      "player.playbackRate.scan",
      () => {
        if (DouYinRouter.isLive()) return;
        if (batch.isFullScan) {
          applied = Boolean(chooseVideoRate(rateStr, { silent: true, ignoreLive: true }));
          if (!applied) {
            $$<HTMLVideoElement>("video").forEach(($video) => {
              if ($video.closest('[data-e2e="feed-live"]')) return;
              $video.playbackRate = numericRate;
            });
          }
          return;
        }
        const $playbackSettings = DouYinMutationScheduler.collectElements<HTMLElement>(
          batch,
          PLAYBACK_SETTING_SELECTORS
        );
        const $videos = DouYinMutationScheduler.collectElements<HTMLVideoElement>(batch, "video");
        if (!$playbackSettings.length && !$videos.length) {
          return;
        }
        unsafeWindow.sessionStorage.setItem(PLAYBACK_RATE_SESSION_KEY, rateStr);
        $playbackSettings.forEach(($playbackSetting) => {
          if (applyRateToPlaybackSetting($playbackSetting, numericRate, true)) {
            applied = true;
          }
        });
        $videos.forEach(($video) => {
          if ($video.closest('[data-e2e="feed-live"]')) return;
          if ($video.playbackRate !== numericRate) {
            $video.playbackRate = numericRate;
          }
        });
      },
      () => ({
        pathname: window.location.pathname,
        rate: numericRate,
        applied,
        isFullScan: batch.isFullScan,
      })
    );
  };
  // Handle reused <video> elements (e.g. #slideMode collections or recycled feed slides)
  // whose src changes without triggering childList mutations.
  const applyRateOnMediaEvent = (event: Event) => {
    if (DouYinRouter.isLive()) return;
    const target = event.target;
    if (!(target instanceof HTMLVideoElement)) return;
    if (target.closest('[data-e2e="feed-live"]')) return;
    if (target.playbackRate !== numericRate) {
      target.playbackRate = numericRate;
    }
    unsafeWindow.sessionStorage.setItem(PLAYBACK_RATE_SESSION_KEY, rateStr);
    const $container = target.closest(".basePlayerContainer, .xgplayer, .douyin-player");
    const $playbackSetting = $container?.querySelector(PLAYBACK_SETTING_SELECTORS.join(", "));
    if ($playbackSetting) {
      applyRateToPlaybackSetting($playbackSetting, numericRate, true);
    }
  };
  document.addEventListener("loadedmetadata", applyRateOnMediaEvent, true);
  document.addEventListener("play", applyRateOnMediaEvent, true);
  const stopObserver = DouYinMutationScheduler.register({
    id: "player.playbackRate",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: ["video", ...PLAYBACK_SETTING_SELECTORS],
    immediate: true,
    minIntervalMs: 200,
    priority: "frame",
    run: scanPlaybackRate,
  });
  return [
    () => {
      document.removeEventListener("loadedmetadata", applyRateOnMediaEvent, true);
      document.removeEventListener("play", applyRateOnMediaEvent, true);
      stopObserver();
    },
    () => {
      if (!chooseVideoRate("1", { silent: true, ignoreLive: true })) {
        $$<HTMLVideoElement>("video").forEach(($video) => {
          if ($video.closest('[data-e2e="feed-live"]')) return;
          $video.playbackRate = 1;
        });
      }
    },
  ];
}
