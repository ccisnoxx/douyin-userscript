/**
 * Playback quality, rate, and video fit commands.
 */
import { $$, addStyle, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinElementUtil } from "@/utils/DouYinElementUtil";
import { PatchScope } from "@/utils/PatchScope";
import { feedTrack, findPlaybackVideo, isFeedTrackMoving, isPlayerPreview } from "@/utils/PlayerMedia";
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

type QualityPreference = { definition: VideoQualityDefinition; serialized: string };

const VIDEO_QUALITY_BY_GEAR_TYPE = new Map<number, QualityPreference>(
  VIDEO_QUALITY_DEFINITIONS.map((definition) => [
    definition.gearType,
    {
      definition,
      serialized: JSON.stringify(definition),
    },
  ])
);

const syncVideoQualityStorage = ({ definition, serialized }: QualityPreference, clickedHeight?: number) => {
  const localQualityStr = unsafeWindow.sessionStorage.getItem(QUALITY_SESSION_KEY);
  if (localQualityStr) {
    const localQualityConfig = utils.toJSON(localQualityStr);
    if (localQualityConfig?.["gearName"] === definition.gearName) {
      return;
    }
    // 仅撤回本站在自动点击中同步写入的单片降档，不覆盖其他选档。
    if (
      clickedHeight !== undefined &&
      (typeof localQualityConfig?.gearName !== "string" || qualityHeight(localQualityConfig.gearName) !== clickedHeight)
    )
      return;
  }
  if (!localQualityStr && clickedHeight !== undefined) return;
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

// 推荐菜单可能合并多种编码的档位，实际播放器只加载其中一种。用站点的档位编号，
// 不按短边推算分辨率（例如 3840 × 2088 仍是 4K）。
// 未提供清单时沿用菜单。明确处于换源或归属冲突时返回 null，暂缓点击。
const readDecodedGears = (menu: HTMLElement, { video, awemeId }: PlayerContext, limit: number) => {
  const container = utils.getReactInstance(menu)?.reactContainer;
  const props = container?.stateNode?.current?.memoizedState?.element?.props;
  const player = props?.player;
  if (!player || !video) return;
  if (
    (player.video && player.video !== video) ||
    (awemeId && props.awemeInfo?.awemeId && props.awemeInfo.awemeId !== awemeId)
  )
    return null;
  const streams = player.config?.definition?.list;
  if (limit === 0 || !Array.isArray(streams)) return;
  const current = player.curDefinition;
  if (!player.video || !video.videoWidth || !video.videoHeight || current?.definition == null) return null;
  if (!awemeId || !props.awemeInfo?.awemeId) return null;

  const heights = new Set<number>();
  let decodedHeight: number | undefined;
  for (const stream of streams) {
    const id = stream?.definition;
    if (id === "自动" || id === 0 || id === "0") continue;
    if (typeof id !== "number" && typeof id !== "string") return null;
    const gear = VIDEO_QUALITY_BY_GEAR_TYPE.get(Number(id))?.definition;
    if (!gear || gear.done !== 1) return null;
    const height = qualityHeight(gear.gearName);
    if (height === undefined) return null;
    heights.add(height);
    // 同档不同码率可能采用不同尺寸，只有当前档的流能匹配输出帧时才确认切换完成。
    if (
      String(gear.gearType) === String(current.definition) &&
      stream.width === video.videoWidth &&
      stream.height === video.videoHeight
    )
      decodedHeight = height;
  }
  return decodedHeight === undefined ? null : { heights, decodedHeight };
};

const bestAvailableGear = (menu: HTMLElement, limit: number, context: PlayerContext) => {
  const list = menu.querySelector(".gear .virtual");
  if (!list) return;
  const decoded = readDecodedGears(menu, context, limit);
  if (decoded === null) return;
  let best: { item: HTMLElement; height: number; hdr: boolean } | undefined;
  for (const item of list.children) {
    if (!(item instanceof HTMLElement) || !item.matches(".item") || !isAvailableGear(item)) continue;
    const label = item.textContent.trim();
    const height = qualityHeight(label);
    if (height === undefined || height > limit || (height > 0 && decoded && !decoded.heights.has(height))) continue;
    const hdr = /HDR/i.test(label);
    if (!best || height > best.height || (height === best.height && best.hdr && !hdr)) {
      best = { item, height, hdr };
    }
  }
  return best && { ...best, belowTarget: decoded && decoded.decodedHeight < best.height };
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
const watchQualityMenu = (
  context: PlayerContext,
  preference: QualityPreference,
  preloadUntil: number,
  claimCorrection: (id: string) => boolean,
  release: () => void
) => {
  const { root, signal, video } = context;
  if (!video || video.closest('[data-e2e="feed-live"]')) return;
  const player = video.closest(INNER_PLAYER_ROOT_SELECTOR) ?? root;
  const track = feedTrack(video);
  const limit = qualityHeight(preference.definition.gearName)!;
  let stopped = false;
  let preloadTimer: ReturnType<typeof setTimeout> | undefined;
  let lastClick: { item: HTMLElement; label: string } | undefined;
  const apply = () => {
    if (stopped || document.hidden || preloadTimer !== undefined) return;
    const menu = currentQualityMenu(context, player);
    if (!menu) return;
    const best = bestAvailableGear(menu, limit, context);
    if (!best) return;
    const { item, height, belowTarget } = best;
    const selected = item.classList.contains("selected");
    if (selected && !belowTarget) {
      lastClick = undefined;
      return;
    }
    if (selected && (video.paused || video.readyState < 2)) return;
    if (!selected && lastClick?.item === item && lastClick.label === item.textContent) return;
    if (isFeedTrackMoving(track)) return;
    const { percentage, nodeCenterX, nodeCenterY } = DouYinElementUtil.getPercentInWindowView(video);
    if (percentage <= 0) return;
    const slide = root.closest('[data-e2e="feed-active-video"], [data-e2e="video-detail"], .sliderVideo') ?? root;
    // 修改偏好时设置面板仍覆盖视频。只跳过脚本弹层，保留站点详情页对后台播放器的遮挡。
    const hit = document
      .elementsFromPoint(nodeCenterX, nodeCenterY)
      .find((el) => !el.matches(".pops-shadow-container"));
    if (!hit || !slide.contains(hit)) return;
    // 点选后菜单可能已更新，但播放器和输出帧仍在低档。重选与首次点击分别去重。
    if (selected && (!context.awemeId || !claimCorrection(context.awemeId))) return;
    lastClick = { item, label: item.textContent };
    item.click();
    if (!stopped && douYinPlayerRuntime.current?.signal === signal && height < limit)
      syncVideoQualityStorage(preference, height);
  };
  const onSlideSettled = (event: TransitionEvent) => {
    if (event.target === track && event.propertyName === "transform") apply();
  };
  const onMediaChange = (event: Event) => {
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
    document.removeEventListener("playing", onMediaChange, true);
    document.removeEventListener("resize", onMediaChange, true);
    signal.removeEventListener("abort", release);
  };
  signal.addEventListener("abort", release, { once: true });
  track?.addEventListener("transitionend", onSlideSettled);
  track?.addEventListener("transitioncancel", onSlideSettled);
  document.addEventListener("visibilitychange", apply);
  document.addEventListener("playing", onMediaChange, true);
  document.addEventListener("resize", onMediaChange, true);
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
  let menu: ReturnType<typeof watchQualityMenu>;
  let manual: { awemeId?: string; video: WeakRef<HTMLVideoElement>; source?: string } | undefined;
  let preloadUntil = 0;
  // 点击会同步换源，重选次数跟随作品，不能随播放器重新挂载而重置。
  let correctedId: string | undefined;
  const claimCorrection = (id: string) => {
    if (correctedId === id) return false;
    correctedId = id;
    return true;
  };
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
    if (!manual) syncVideoQualityStorage(entry);
    if (!context) return;
    if (context.awemeId && correctedId !== context.awemeId) correctedId = undefined;
    menu = watchQualityMenu(context, entry, preloadUntil, claimCorrection, release);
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
    const $innerVideo = findPlaybackVideo($innerRoot);
    if ($innerVideo) {
      return $innerVideo;
    }
  }
  const $outerRoot = $el.closest(OUTER_PLAYER_ROOT_SELECTOR);
  if ($outerRoot) {
    return findPlaybackVideo($outerRoot);
  }
  return null;
};

const applyRateToPlaybackSetting = ($playbackSetting: Element, numericRate: number, ignoreLive: boolean = false) => {
  if (ignoreLive && $playbackSetting.closest('[data-e2e="feed-live"]')) return false;
  const $video = findPlayerVideoForElement($playbackSetting);
  if (ignoreLive && $video?.closest('[data-e2e="feed-live"]')) return false;
  if ($video && $video.playbackRate !== numericRate) {
    $video.playbackRate = numericRate;
  }
  const $container = utils.getReactInstance($playbackSetting).reactContainer;
  const player = $container?.memoizedState?.element?.props?.xgCase;
  if (typeof player?.updatePlayBackRatio !== "function") return false;
  player.updatePlayBackRatio();
  return true;
};

const pagePlaybackSettings = () =>
  PLAYBACK_SETTING_SELECTORS.flatMap((selector) => Array.from($$<HTMLElement>(selector)));

// 站点的更新函数可能同步切换设置或卸载当前功能。每次返回后重新确认本次扫描仍然有效。
function applyPlaybackRate(
  rate: VideoPlayerRate,
  settings: Element[],
  videos: Iterable<HTMLVideoElement>,
  ignoreLive: boolean,
  isCurrent?: () => boolean
) {
  unsafeWindow.sessionStorage.setItem(PLAYBACK_RATE_SESSION_KEY, rate);
  const numericRate = Number(rate);
  let applied = false;
  for (const setting of settings) {
    if (applyRateToPlaybackSetting(setting, numericRate, ignoreLive)) applied = true;
    if (isCurrent && !isCurrent()) return applied;
  }
  // 控件回调只能说明对应的播放器已更新，页面上可能还有无控件视频。
  for (const video of videos) {
    if (video.playbackRate !== numericRate && !isPlayerPreview(video) && !video.closest('[data-e2e="feed-live"]'))
      video.playbackRate = numericRate;
  }
  return applied;
}

/** 选择视频倍速 */
export function chooseVideoRate(rate: VideoPlayerRate = "1", options?: { silent?: boolean; ignoreLive?: boolean }) {
  const settings = pagePlaybackSettings();
  const applied = applyPlaybackRate(rate, settings, [], Boolean(options?.ignoreLive));
  if (applied) log.success("调用函数设置倍速成功");
  else if (!options?.silent)
    Qmsg.error(settings.length ? "设置倍速失败，原因：未找到更新播放倍速的函数" : "未找到倍速按钮元素");
  return applied;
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
  let stopped = false;
  const isCurrent = () => !stopped;
  const scanPlaybackRate = (batch: DouYinMutationBatch) => {
    let applied = false;
    DouYinPerformance.measure(
      "player.playbackRate.scan",
      () => {
        if (stopped || DouYinRouter.isLive()) return;
        const settings = batch.isFullScan
          ? pagePlaybackSettings()
          : DouYinMutationScheduler.collectElements<HTMLElement>(batch, PLAYBACK_SETTING_SELECTORS);
        const videos = batch.isFullScan
          ? $$<HTMLVideoElement>("video")
          : DouYinMutationScheduler.collectElements<HTMLVideoElement>(batch, "video");
        if (!batch.isFullScan && !settings.length && !videos.length) return;
        applied = applyPlaybackRate(rateStr, settings, videos, true, isCurrent);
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
    const target = event.target;
    if (
      stopped ||
      DouYinRouter.isLive() ||
      !(target instanceof HTMLVideoElement) ||
      isPlayerPreview(target) ||
      target.closest('[data-e2e="feed-live"]')
    )
      return;
    const container = target.closest(".basePlayerContainer, .xgplayer, .douyin-player");
    const setting = container?.querySelector(PLAYBACK_SETTING_SELECTORS.join(", "));
    applyPlaybackRate(rateStr, setting ? [setting] : [], [target], true, isCurrent);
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
  return () => {
    if (stopped) return;
    stopped = true;
    document.removeEventListener("loadedmetadata", applyRateOnMediaEvent, true);
    document.removeEventListener("play", applyRateOnMediaEvent, true);
    stopObserver();
    applyPlaybackRate("1", pagePlaybackSettings(), $$<HTMLVideoElement>("video"), true);
  };
}
