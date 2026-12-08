/**
 * Shared video player runtime tracking the active player context (root, video,
 * controls, awemeId) and shared React Fiber awemeInfo extraction.
 */
import { utils } from "@/env";
import { DouYinUtils } from "@/utils/DouYinUtils";
import type { ReactFiberNode } from "@whitesev/utils/dist/types/src/types/React.js";
import type { DouYinVideoAwemeInfoWithDOM } from "../../../../types/DouYinVideoType";

export type PlayerContext = {
  root: HTMLElement;
  video: HTMLVideoElement | null;
  controls: HTMLElement | null;
  awemeId?: string;
  abortController: AbortController;
};

const PLAYER_ROOT_SELECTOR = ".basePlayerContainer, .xgplayer, .douyin-player";
const ACTIVE_FEED_VIDEO_SELECTOR = '[data-e2e="feed-active-video"]';
const PLAYER_CONTROLS_SELECTOR = "xg-right-grid, .douyin-player-controls-right, xg-controls, .douyin-player-controls";

const findFiberProp = (
  startFiber: ReactFiberNode,
  propName: "awemeInfo" | "originData"
): DouYinVideoAwemeInfoWithDOM | null => {
  const found = utils.queryProperty<ReactFiberNode, DouYinVideoAwemeInfoWithDOM>(startFiber, (target) => {
    if (typeof target.memoizedProps === "object" && target.memoizedProps != null) {
      const value = target.memoizedProps[propName];
      if (typeof value === "object" && value != null) {
        return {
          isFind: true,
          data: value,
        };
      }
    }
    if (typeof target.return === "object" && target.return != null) {
      return {
        isFind: false,
        data: target.return,
      };
    }
    return {
      isFind: false,
      data: null,
    };
  });
  return found && typeof found === "object" ? found : null;
};

export const extractAwemeInfoFromElement = (
  $element: Element | null | undefined
): DouYinVideoAwemeInfoWithDOM | null => {
  if (!$element) {
    return null;
  }
  const selfFiber = utils.getReactInstance($element as HTMLElement)?.reactFiber;
  const parentFiber = $element.parentElement
    ? utils.getReactInstance($element.parentElement as HTMLElement)?.reactFiber
    : undefined;
  const $basePlayerContainer = $element.closest<HTMLElement>(".basePlayerContainer");
  const containerFiber = $basePlayerContainer ? utils.getReactInstance($basePlayerContainer)?.reactFiber : undefined;

  const candidateFibers: ReactFiberNode[] = [];
  for (const fiber of [selfFiber, parentFiber, containerFiber]) {
    if (fiber && !candidateFibers.includes(fiber)) {
      candidateFibers.push(fiber);
    }
  }
  if (!candidateFibers.length) {
    return null;
  }
  // Search every candidate Fiber chain for `awemeInfo` first so a nested child's `originData`
  // or an isolated sub-root never shadows the player's actual `awemeInfo`.
  for (let index = 0; index < candidateFibers.length; index++) {
    const found = findFiberProp(candidateFibers[index], "awemeInfo");
    if (found) {
      return found;
    }
  }
  for (let index = 0; index < candidateFibers.length; index++) {
    const found = findFiberProp(candidateFibers[index], "originData");
    if (found) {
      return found;
    }
  }
  return null;
};

const resolvePlayerRootFromElement = ($el: Element | null | undefined): HTMLElement | null => {
  if (!$el) {
    return null;
  }
  const $base = $el.closest<HTMLElement>(".basePlayerContainer");
  if ($base) {
    return $base;
  }
  const $player = $el.closest<HTMLElement>(".xgplayer, .douyin-player");
  if ($player) {
    return $player;
  }
  if ($el instanceof HTMLElement && $el.matches(PLAYER_ROOT_SELECTOR)) {
    return $el;
  }
  return $el.querySelector<HTMLElement>(PLAYER_ROOT_SELECTOR);
};

export class DouYinPlayerRuntime extends EventTarget {
  current: PlayerContext | null = null;
  readonly instances = new WeakMap<HTMLElement, PlayerContext>();

  private recentPlayedVideo: HTMLVideoElement | null = null;
  private lastDispatchedRoot: HTMLElement | null = null;
  private lastDispatchedAwemeId: string | undefined = undefined;
  private lastDispatchedVideo: HTMLVideoElement | null = null;
  private readonly visibleRatios = new Map<HTMLElement, number>();
  private interObserver: IntersectionObserver | null = null;
  private stopMediaListeners: (() => void) | null = null;
  private activeRefCount = 0;

  private isVideoActivelyPlaying(video: HTMLVideoElement | null | undefined): boolean {
    if (!video || !video.isConnected || DouYinUtils.isVideoEmptySrc(video)) {
      return false;
    }
    return video.paused === false && video.ended !== true;
  }

  private isElementVisible(el: HTMLElement | null | undefined): boolean {
    if (!el || !el.isConnected) {
      return false;
    }
    const observedRatio = this.visibleRatios.get(el);
    if (observedRatio !== undefined) {
      return observedRatio > 0;
    }
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return false;
      }
      const viewportWidth = typeof window !== "undefined" ? window.innerWidth || 0 : 0;
      const viewportHeight = typeof window !== "undefined" ? window.innerHeight || 0 : 0;
      if (viewportWidth > 0 && viewportHeight > 0) {
        return rect.bottom > 0 && rect.right > 0 && rect.top < viewportHeight && rect.left < viewportWidth;
      }
    }
    return true;
  }

  private extractVideoTarget(event: Event): HTMLVideoElement | null {
    const target = event.target;
    if (typeof HTMLVideoElement !== "undefined" && target instanceof HTMLVideoElement) {
      return target;
    }
    if (
      target &&
      typeof target === "object" &&
      "tagName" in target &&
      String((target as Element).tagName).toUpperCase() === "VIDEO"
    ) {
      return target as HTMLVideoElement;
    }
    return null;
  }

  start(): () => void {
    this.activeRefCount++;
    if (this.activeRefCount === 1) {
      this.attachRuntimeListeners();
    }
    let cleaned = false;
    return () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      this.activeRefCount = Math.max(0, this.activeRefCount - 1);
      if (this.activeRefCount === 0) {
        this.detachRuntimeListeners();
      }
    };
  }

  private attachRuntimeListeners() {
    if (typeof document === "undefined") {
      return;
    }
    const onVideoPlay = (event: Event) => {
      const video = this.extractVideoTarget(event);
      if (video) {
        this.setActiveFromVideo(video);
      }
    };
    const onVideoLoadedMetadata = (event: Event) => {
      const video = this.extractVideoTarget(event);
      if (!video || !video.isConnected) {
        return;
      }
      // Avoid letting offscreen preloaded slides hijack the currently playing video.
      if (this.isVideoActivelyPlaying(video)) {
        this.setActiveFromVideo(video);
        return;
      }
      if (this.isVideoActivelyPlaying(this.recentPlayedVideo)) {
        return;
      }
      const root = resolvePlayerRootFromElement(video) ?? video.parentElement;
      if (root && (video.closest(ACTIVE_FEED_VIDEO_SELECTOR) != null || this.isElementVisible(root))) {
        this.setActiveFromVideo(video);
      }
    };
    document.addEventListener("play", onVideoPlay, true);
    document.addEventListener("loadedmetadata", onVideoLoadedMetadata, true);
    this.stopMediaListeners = () => {
      document.removeEventListener("play", onVideoPlay, true);
      document.removeEventListener("loadedmetadata", onVideoLoadedMetadata, true);
    };

    if (typeof IntersectionObserver !== "undefined") {
      this.interObserver = new IntersectionObserver(
        (entries) => {
          let changed = false;
          for (let index = 0; index < entries.length; index++) {
            const entry = entries[index];
            const target = entry.target as HTMLElement;
            if (!target.isConnected || !entry.isIntersecting) {
              if (this.visibleRatios.delete(target)) {
                changed = true;
              }
            } else {
              this.visibleRatios.set(target, entry.intersectionRatio);
              changed = true;
            }
          }
          if (
            changed &&
            (!this.current || !this.current.root.isConnected || !this.visibleRatios.has(this.current.root))
          ) {
            this.resolveCurrent();
          }
        },
        {
          root: null,
          threshold: [0.25, 0.6, 0.85],
        }
      );
    }
  }

  private detachRuntimeListeners() {
    this.stopMediaListeners?.();
    this.stopMediaListeners = null;
    this.interObserver?.disconnect();
    this.interObserver = null;
    this.visibleRatios.clear();
    this.recentPlayedVideo = null;
    this.lastDispatchedRoot = null;
    this.lastDispatchedAwemeId = undefined;
    this.lastDispatchedVideo = null;
    if (this.current) {
      this.current.abortController.abort();
      this.current = null;
    }
  }

  observeRoot(root: HTMLElement | null | undefined) {
    if (!root || !this.interObserver) {
      return;
    }
    this.interObserver.observe(root);
  }

  getOrCreateContext(root: HTMLElement, videoHint?: HTMLVideoElement | null): PlayerContext {
    let context = this.instances.get(root);
    if (!context || context.abortController.signal.aborted) {
      context = {
        root,
        video: videoHint ?? root.querySelector<HTMLVideoElement>("video"),
        controls: root.querySelector<HTMLElement>(PLAYER_CONTROLS_SELECTOR),
        awemeId: extractAwemeInfoFromElement(root)?.awemeId,
        abortController: new AbortController(),
      };
      this.instances.set(root, context);
      this.observeRoot(root);
    } else {
      if (videoHint && videoHint.isConnected) {
        context.video = videoHint;
      } else if (!context.video || !context.video.isConnected) {
        context.video = root.querySelector<HTMLVideoElement>("video");
      }
      if (!context.controls || !context.controls.isConnected) {
        context.controls = root.querySelector<HTMLElement>(PLAYER_CONTROLS_SELECTOR);
      }
      const nextAwemeId = extractAwemeInfoFromElement(root)?.awemeId;
      if (nextAwemeId) {
        context.awemeId = nextAwemeId;
      }
    }
    return context;
  }

  getContextForElement($el: Element | null | undefined): PlayerContext | null {
    const root = resolvePlayerRootFromElement($el);
    if (!root) {
      return null;
    }
    return this.getOrCreateContext(root);
  }

  private promoteCurrent(nextContext: PlayerContext | null): PlayerContext | null {
    if (!nextContext) {
      return null;
    }
    const unchanged =
      this.current != null &&
      this.lastDispatchedRoot === nextContext.root &&
      this.lastDispatchedAwemeId === nextContext.awemeId &&
      this.lastDispatchedVideo === nextContext.video;
    this.current = nextContext;
    if (unchanged) {
      return nextContext;
    }
    this.lastDispatchedRoot = nextContext.root;
    this.lastDispatchedAwemeId = nextContext.awemeId;
    this.lastDispatchedVideo = nextContext.video;
    if (typeof Event !== "undefined") {
      this.dispatchEvent(new Event("activechange"));
    }
    return nextContext;
  }

  setActiveFromVideo(video: HTMLVideoElement | null | undefined): PlayerContext | null {
    if (!video || !video.isConnected) {
      return null;
    }
    this.recentPlayedVideo = video;
    const root = resolvePlayerRootFromElement(video) ?? video.parentElement;
    if (!root) {
      return null;
    }
    return this.promoteCurrent(this.getOrCreateContext(root, video));
  }

  /**
   * 按优先级解析当前活动播放器：
   * 1. 抖音 `[data-e2e="feed-active-video"]` 活动标记
   * 2. 最近触发 `play` / `loadedmetadata` 且连通的 `<video>`
   * 3. `IntersectionObserver` 可见占比最高的播放器容器
   * 4. 已缓存且仍连通的 `current`
   */
  resolveCurrent(): PlayerContext | null {
    // If a visible player video is actively playing (e.g. a modal/split-screen player above a background feed),
    // prefer it over an occluded background `[data-e2e="feed-active-video"]`.
    const recentVideoRoot =
      this.recentPlayedVideo && this.recentPlayedVideo.isConnected
        ? (resolvePlayerRootFromElement(this.recentPlayedVideo) ?? this.recentPlayedVideo.parentElement)
        : null;
    const isRecentPlayingAndVisible =
      recentVideoRoot != null &&
      this.isVideoActivelyPlaying(this.recentPlayedVideo) &&
      this.isElementVisible(recentVideoRoot);

    if (typeof document !== "undefined") {
      const matches = Array.from(document.querySelectorAll<HTMLElement>(ACTIVE_FEED_VIDEO_SELECTOR)).filter(
        ($el) => $el && $el.isConnected
      );
      if (!matches.length) {
        const single = document.querySelector<HTMLElement>(ACTIVE_FEED_VIDEO_SELECTOR);
        if (single && single.isConnected) {
          matches.push(single);
        }
      }
      if (matches.length > 0) {
        let bestRoot: HTMLElement | null = null;
        let bestScore = -1;
        for (let index = 0; index < matches.length; index++) {
          const $match = matches[index];
          const $root = resolvePlayerRootFromElement($match) ?? $match;
          const $video = $root.querySelector<HTMLVideoElement>("video");
          const score =
            (this.isVideoActivelyPlaying($video) ? 4 : 0) +
            (this.isElementVisible($root) ? 2 : 0) +
            (index > 0 ? 1 : 0);
          if (score >= bestScore) {
            bestScore = score;
            bestRoot = $root;
          }
        }
        if (bestRoot) {
          if (isRecentPlayingAndVisible && recentVideoRoot !== bestRoot && bestScore < 4) {
            return this.promoteCurrent(this.getOrCreateContext(recentVideoRoot, this.recentPlayedVideo));
          }
          return this.promoteCurrent(this.getOrCreateContext(bestRoot));
        }
      }
    }

    if (
      recentVideoRoot &&
      this.recentPlayedVideo &&
      !DouYinUtils.isVideoEmptySrc(this.recentPlayedVideo) &&
      (this.isVideoActivelyPlaying(this.recentPlayedVideo) || this.isElementVisible(recentVideoRoot))
    ) {
      return this.promoteCurrent(this.getOrCreateContext(recentVideoRoot, this.recentPlayedVideo));
    }

    let bestRoot: HTMLElement | null = null;
    let bestRatio = 0;
    for (const [root, ratio] of this.visibleRatios.entries()) {
      if (!root.isConnected) {
        this.visibleRatios.delete(root);
        continue;
      }
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestRoot = root;
      }
    }
    if (bestRoot) {
      return this.promoteCurrent(this.getOrCreateContext(bestRoot));
    }

    if (this.current && this.current.root.isConnected && this.isElementVisible(this.current.root)) {
      return this.promoteCurrent(this.getOrCreateContext(this.current.root));
    }
    this.current = null;
    return null;
  }

  reset() {
    this.activeRefCount = 0;
    this.detachRuntimeListeners();
  }
}

export const douYinPlayerRuntime = new DouYinPlayerRuntime();
