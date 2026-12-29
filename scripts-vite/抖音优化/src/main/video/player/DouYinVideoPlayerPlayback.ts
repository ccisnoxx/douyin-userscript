/**
 * Playback quality, rate, and video fit commands.
 */
import { $$, addStyle, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinElementUtil } from "@/utils/DouYinElementUtil";
import { PatchScope } from "@/utils/PatchScope";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import {
  douYinPlayerRuntime,
  getVideoMediaSrc,
  type PlayerContext,
  resolvePlayerRootFromElement,
} from "./DouYinPlayerRuntime";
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

const INNER_PLAYER_ROOT_SELECTOR = ".xgplayer, .douyin-player";
const QUALITY_MENU = ".xgplayer-playclarity-setting, .douyin-player-playclarity-setting";
const QUALITY_LABELS = new Map([
  ["高清", 1080],
  ["清晰", 720],
  ["流畅", 540],
  ["极速", 360],
  ["智能", 0],
  ["自动", 0],
]);

const qualityHeight = (label: string) => {
  const pixels = /(\d{3,4})\s*p(?:hdr(?:10)?)?\b/i.exec(label);
  if (pixels) return Number(pixels[1]);
  const kilo = /\b([248])\s*k(?:hdr(?:10)?)?\b/i.exec(label);
  if (kilo) return kilo[1] === "2" ? 1440 : kilo[1] === "4" ? 2160 : 4320;
  return QUALITY_LABELS.get(label);
};

const isAvailableGear = (item: Element) =>
  !item.matches('[disabled], [aria-disabled="true"], .disabled') &&
  !item.querySelector('.login, .loginV2, [aria-disabled="true"]') &&
  !/登录|会员专享|付费/.test(item.textContent);

const bestAvailableGear = (menu: Element, limit: number) => {
  const list = menu.querySelector(".gear .virtual");
  if (!list) return;
  let best: { item: HTMLElement; height: number; hdr: boolean } | undefined;
  for (const item of list.children) {
    if (!(item instanceof HTMLElement) || !item.matches(".item") || !isAvailableGear(item)) continue;
    const label = item.textContent.trim();
    const height = qualityHeight(label);
    if (height === undefined || height > limit) continue;
    const hdr = /HDR/i.test(label);
    if (!best || height > best.height || (height === best.height && best.hdr && !hdr)) {
      best = { item, height, hdr };
    }
  }
  return best?.item;
};

const qualityMenuId = (menu: HTMLElement) => /playclarity-setting-unique-(\d+)(?:-|\s|$)/.exec(menu.className)?.[1];

const currentQualityMenu = (context: PlayerContext, player: Element, previousId?: string) => {
  const { root, signal, video, awemeId } = context;
  if (
    !video ||
    video.closest('[data-e2e="feed-live"]') ||
    signal.aborted ||
    douYinPlayerRuntime.current?.signal !== signal ||
    !video.isConnected ||
    !player.contains(video) ||
    resolvePlayerRootFromElement(video) !== root ||
    DouYinRouter.isLive()
  )
    return;
  let fallback: HTMLElement | undefined;
  let ambiguous = false;
  for (const menu of player.querySelectorAll<HTMLElement>(QUALITY_MENU)) {
    if (resolvePlayerRootFromElement(menu) !== root || menu.closest('[data-e2e="feed-live"]')) continue;
    const id = qualityMenuId(menu);
    if (awemeId && id) {
      if (id === awemeId) return menu;
      continue;
    }
    // 同根换代后，迟到的旧菜单和新菜单可能同时存在。无法核实作品时只保留存储偏好。
    if (context.generation > 1 && !previousId) continue;
    if (fallback) ambiguous = true;
    fallback = menu;
  }
  if (ambiguous || (previousId && fallback && qualityMenuId(fallback) !== previousId)) return;
  return fallback;
};

// 仅观察本代播放器的菜单。虚拟列表换片时，旧菜单有可能晚于视频节点被替换。
const watchQualityMenu = (context: PlayerContext, limit: number, preloadUntil: number, release: () => void) => {
  const { root, signal, video } = context;
  if (!video || video.closest('[data-e2e="feed-live"]')) return;
  const player = video.closest(INNER_PLAYER_ROOT_SELECTOR) ?? root;
  const track = video.closest('[data-e2e="feed-item"]')?.parentElement;
  let stopped = false;
  let preloadTimer: ReturnType<typeof setTimeout> | undefined;
  let lastClick: { item: HTMLElement; label: string } | undefined;
  const apply = () => {
    if (stopped || document.hidden || preloadTimer !== undefined) return;
    const menu = currentQualityMenu(context, player);
    if (!menu) return;
    const item = bestAvailableGear(menu, limit);
    if (!item || item.classList.contains("selected")) {
      lastClick = undefined;
      return;
    }
    if (lastClick?.item === item && lastClick.label === item.textContent) return;
    // 换片的 playing 可能早于轨道归位。此时点击会被站点随后恢复的上一条画质覆盖。
    if (
      track
        ?.getAnimations()
        .some((a) => "transitionProperty" in a && a.transitionProperty === "transform" && a.playState === "running")
    )
      return;
    const { percentage, nodeCenterX, nodeCenterY } = DouYinElementUtil.getPercentInWindowView(video);
    if (percentage <= 0) return;
    const slide = root.closest('[data-e2e="feed-active-video"], [data-e2e="video-detail"], .sliderVideo') ?? root;
    // 修改偏好时设置面板仍覆盖视频。只跳过脚本弹层，保留站点详情页对后台播放器的遮挡。
    const hit = document
      .elementsFromPoint(nodeCenterX, nodeCenterY)
      .find((el) => !el.matches(".pops-shadow-container"));
    if (!hit || !slide.contains(hit)) return;
    lastClick = { item, label: item.textContent };
    item.click();
  };
  const onSlideSettled = (event: TransitionEvent) => {
    if (event.target === track && event.propertyName === "transform") apply();
  };
  const onPlaying = (event: Event) => {
    if (event.target === video) apply();
  };
  const remaining = preloadUntil - performance.now();
  if (track && remaining > 0) {
    preloadTimer = setTimeout(() => {
      preloadTimer = undefined;
      apply();
    }, remaining);
  }
  const unwatch = DouYinMutationScheduler.register({
    id: "player.quality.menu",
    scope: "player",
    target: player,
    config: {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: ["class", "disabled", "aria-disabled"],
    },
    wakeSelectors: [QUALITY_MENU],
    run: apply,
  });
  const stop = () => {
    stopped = true;
    unwatch();
    if (preloadTimer !== undefined) clearTimeout(preloadTimer);
    track?.removeEventListener("transitionend", onSlideSettled);
    track?.removeEventListener("transitioncancel", onSlideSettled);
    document.removeEventListener("visibilitychange", apply);
    document.removeEventListener("playing", onPlaying, true);
    signal.removeEventListener("abort", release);
  };
  signal.addEventListener("abort", release, { once: true });
  track?.addEventListener("transitionend", onSlideSettled);
  track?.addEventListener("transitioncancel", onSlideSettled);
  document.addEventListener("visibilitychange", apply);
  document.addEventListener("playing", onPlaying, true);
  return { apply, stop };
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
  const limit = qualityHeight(definition.gearName)!;
  let menu: ReturnType<typeof watchQualityMenu>;
  let manual: { awemeId?: string; video: WeakRef<HTMLVideoElement>; source?: string } | undefined;
  let preloadUntil = 0;
  const release = () => {
    menu?.stop();
    menu = undefined;
  };
  // 手选换源后 play 可能先于作品 ID 到达。此时只信任原节点上唯一且 ID 一致的菜单。
  const manualMenu = (context: PlayerContext, video: HTMLVideoElement) => {
    const previousId = !context.awemeId && manual?.video.deref() === video ? manual.awemeId : undefined;
    return currentQualityMenu(context, video.closest(INNER_PLAYER_ROOT_SELECTOR) ?? context.root, previousId);
  };
  // 计数等读取也能先于 activechange 更新播放器代次。按设置绑定一次，点击时核对当前归属。
  const onManual = (event: MouseEvent) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const item = event.target.closest(".item");
    if (!item?.parentElement?.matches(".gear .virtual") || !isAvailableGear(item)) return;
    const context = douYinPlayerRuntime.current;
    const video = context?.video;
    if (!context || !video) return;
    const selectedMenu = manualMenu(context, video);
    if (!selectedMenu?.contains(item)) return;
    manual = {
      awemeId: context.awemeId ?? qualityMenuId(selectedMenu),
      video: new WeakRef(video),
      source: getVideoMediaSrc(video),
    };
    // 站点手选后约 1 秒还会改写相邻视频源，连续手选按最后一次计时。
    preloadUntil = performance.now() + 1250;
    release();
  };
  const onActivePlayerChange = () => {
    release();
    const context = douYinPlayerRuntime.current;
    if (DouYinRouter.isLive()) return;
    if (manual && context) {
      const { awemeId, video } = context;
      // 已确认不同作品时不能因复用同一节点或媒体源而继承手选。
      const sameClip =
        manual.awemeId && awemeId
          ? manual.awemeId === awemeId
          : video &&
            manual.video.deref() === video &&
            ((!awemeId && manual.awemeId && manualMenu(context, video)) ||
              (manual.source && manual.source === getVideoMediaSrc(video)));
      if (sameClip) {
        if (awemeId) manual.awemeId = awemeId;
        if (video) {
          manual.video = new WeakRef(video);
          manual.source = getVideoMediaSrc(video);
        }
        return;
      }
      manual = undefined;
    }
    if (!manual) syncVideoQualityStorage(definition, serialized);
    if (!context) return;
    menu = watchQualityMenu(context, limit, preloadUntil, release);
    // 点击可同步触发换片，先交接清理句柄，再操作菜单。
    menu?.apply();
  };
  const active = douYinPlayerRuntime.resolveCurrent();
  document.addEventListener("click", onManual, true);
  douYinPlayerRuntime.addEventListener("activechange", onActivePlayerChange);
  if (active) onActivePlayerChange();
  log.success("设置当前视频的清晰度: " + definition.gearName);
  return () => {
    document.removeEventListener("click", onManual, true);
    douYinPlayerRuntime.removeEventListener("activechange", onActivePlayerChange);
    release();
    storageScope.restore();
  };
}

const PLAYBACK_RATE_SESSION_KEY = "player_playbackratio";
const PLAYBACK_SETTING_SELECTORS = ["xg-icon.xgplayer-playback-setting", ".douyin-player-playback-setting"];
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
  if (ignoreLive && ($video?.closest('[data-e2e="feed-live"]') || $playbackSetting.closest('[data-e2e="feed-live"]')))
    return false;
  if ($video && $video.playbackRate !== numericRate) {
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

// 控件回调只能说明对应的播放器已更新，页面上可能还有无控件视频。
const applyRateToVideos = (videos: Iterable<HTMLVideoElement>, rate: number) => {
  for (const video of videos) {
    if (video.playbackRate !== rate && !video.closest('[data-e2e="feed-live"]')) video.playbackRate = rate;
  }
};
const applyRateToPage = (rate: VideoPlayerRate) => {
  const applied = chooseVideoRate(rate, { silent: true, ignoreLive: true });
  applyRateToVideos($$<HTMLVideoElement>("video"), Number(rate));
  return applied;
};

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
          applied = applyRateToPage(rateStr);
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
        applyRateToVideos($videos, numericRate);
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
      applyRateToPage("1");
    },
  ];
}
