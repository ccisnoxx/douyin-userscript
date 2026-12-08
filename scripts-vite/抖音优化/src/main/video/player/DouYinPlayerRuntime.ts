/**
 * Shared video player runtime tracking the active player context (root, video,
 * controls, awemeId, generation, identityKey) and cached React Fiber awemeInfo
 * identity resolution.
 */
import { utils } from "@/env";
import { DouYinUtils } from "@/utils/DouYinUtils";
import type { ReactFiberNode } from "@whitesev/utils/dist/types/src/types/React.js";
import type { DouYinVideoAwemeInfoWithDOM } from "../../../../types/DouYinVideoType";
import { AwemeStore, douYinAwemeStore } from "../aweme/AwemeStore";

export type PlayerContext = {
  generation: number;
  identityKey?: string;
  root: HTMLElement;
  video: HTMLVideoElement | null;
  controls: HTMLElement | null;
  awemeId?: string;
  abortController: AbortController;
};

export type PlayerRuntimeEventDetail = {
  context: PlayerContext;
  previousAwemeId?: string;
  previousIdentityKey?: string;
  previousGeneration?: number;
};

export type ResolvedAwemeIdentity = {
  context: PlayerContext | null;
  awemeInfo: DouYinVideoAwemeInfoWithDOM | null;
  awemeId?: string;
};

type FiberAwemeExtraction = {
  awemeInfo: DouYinVideoAwemeInfoWithDOM;
  ownerFiber: ReactFiberNode;
  propName: "awemeInfo" | "originData";
  sourceElement: Element;
  sourceFiber: ReactFiberNode;
  chainDepth: number;
};

type CachedRootIdentity = {
  generation: number;
  sourceElement: Element;
  sourceParentElement: Element | null;
  sourceFiber: ReactFiberNode;
  chainDepth: number;
  ownerFiber: ReactFiberNode;
  awemeInfo: DouYinVideoAwemeInfoWithDOM;
  awemeId?: string;
};

const PLAYER_ROOT_SELECTOR = ".basePlayerContainer, .xgplayer, .douyin-player";
const ACTIVE_FEED_VIDEO_SELECTOR = '[data-e2e="feed-active-video"]';
const PLAYER_CONTROLS_SELECTOR = "xg-right-grid, .douyin-player-controls-right, xg-controls, .douyin-player-controls";

const findFiberPropWithOwner = (
  startFiber: ReactFiberNode,
  propName: "awemeInfo" | "originData"
): { awemeInfo: DouYinVideoAwemeInfoWithDOM; ownerFiber: ReactFiberNode; chainDepth: number } | null => {
  let cursor: ReactFiberNode | null | undefined = startFiber;
  let depth = 0;
  const visited = new Set<ReactFiberNode>();
  while (cursor && typeof cursor === "object" && !visited.has(cursor)) {
    visited.add(cursor);
    if (typeof cursor.memoizedProps === "object" && cursor.memoizedProps != null) {
      const value = cursor.memoizedProps[propName];
      if (typeof value === "object" && value != null) {
        return {
          awemeInfo: value as DouYinVideoAwemeInfoWithDOM,
          ownerFiber: cursor,
          chainDepth: depth,
        };
      }
    }
    cursor = typeof cursor.return === "object" && cursor.return != null ? cursor.return : null;
    depth++;
  }
  return null;
};

const extractAwemeInfoWithMeta = ($element: Element | null | undefined): FiberAwemeExtraction | null => {
  if (!$element) {
    return null;
  }
  const $basePlayerContainer = $element.closest<HTMLElement>(".basePlayerContainer");
  const candidateSources: { element: Element; fiber: ReactFiberNode }[] = [];
  const seenFibers = new Set<ReactFiberNode>();
  const addCandidate = (el: Element | null | undefined) => {
    if (!el) {
      return;
    }
    const fiber = utils.getReactInstance(el as HTMLElement)?.reactFiber;
    if (fiber && !seenFibers.has(fiber)) {
      seenFibers.add(fiber);
      candidateSources.push({ element: el, fiber });
    }
  };
  addCandidate($element);
  addCandidate($element.parentElement);
  addCandidate($basePlayerContainer);

  if (!candidateSources.length) {
    return null;
  }
  // Search every candidate Fiber chain for `awemeInfo` first so a nested child's `originData`
  // or an isolated sub-root never shadows the player's actual `awemeInfo`.
  for (let index = 0; index < candidateSources.length; index++) {
    const source = candidateSources[index];
    const found = findFiberPropWithOwner(source.fiber, "awemeInfo");
    if (found) {
      return {
        ...found,
        propName: "awemeInfo",
        sourceElement: source.element,
        sourceFiber: source.fiber,
      };
    }
  }
  for (let index = 0; index < candidateSources.length; index++) {
    const source = candidateSources[index];
    const found = findFiberPropWithOwner(source.fiber, "originData");
    if (found) {
      return {
        ...found,
        propName: "originData",
        sourceElement: source.element,
        sourceFiber: source.fiber,
      };
    }
  }
  return null;
};

export const extractAwemeInfoFromElement = (
  $element: Element | null | undefined
): DouYinVideoAwemeInfoWithDOM | null => {
  return extractAwemeInfoWithMeta($element)?.awemeInfo ?? null;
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

const getVideoMediaSrc = (video: HTMLVideoElement | null | undefined): string | undefined => {
  if (!video) {
    return undefined;
  }
  const candidate = video.currentSrc || video.src || video.getAttribute?.("src") || "";
  if (typeof candidate !== "string") {
    return undefined;
  }
  const trimmed = candidate.trim();
  return trimmed !== "" ? trimmed : undefined;
};

const computeIdentityKey = (
  awemeId: string | undefined,
  video: HTMLVideoElement | null,
  root: HTMLElement
): string | undefined => {
  if (typeof awemeId === "string" && awemeId !== "") {
    return `aweme:${awemeId}`;
  }
  const videoSrc = getVideoMediaSrc(video);
  if (videoSrc) {
    return `src:${videoSrc}`;
  }
  const e2e = root.getAttribute?.("data-e2e");
  if (typeof e2e === "string" && e2e !== "") {
    return `e2e:${e2e}`;
  }
  return undefined;
};

const createRuntimeEvent = (type: string, detail: PlayerRuntimeEventDetail): Event => {
  if (typeof CustomEvent !== "undefined") {
    return new CustomEvent(type, { detail });
  }
  const event = new Event(type);
  Reflect.set(event, "detail", detail);
  return event;
};

export class DouYinPlayerRuntime extends EventTarget {
  current: PlayerContext | null = null;
  readonly instances = new WeakMap<HTMLElement, PlayerContext>();

  private readonly trackedRoots = new Set<HTMLElement>();
  private readonly identityCache = new WeakMap<HTMLElement, CachedRootIdentity>();
  private readonly awemeStore: AwemeStore | null;
  private recentPlayedVideo: HTMLVideoElement | null = null;
  private previousActiveAwemeId: string | undefined = undefined;
  private lastDispatchedRoot: HTMLElement | null = null;
  private lastDispatchedGeneration = -1;
  private lastDispatchedAwemeId: string | undefined = undefined;
  private lastDispatchedIdentityKey: string | undefined = undefined;
  private lastDispatchedVideo: HTMLVideoElement | null = null;
  private readonly visibleRatios = new Map<HTMLElement, number>();
  private interObserver: IntersectionObserver | null = null;
  private stopMediaListeners: (() => void) | null = null;
  private activeRefCount = 0;

  constructor(options?: { awemeStore?: AwemeStore | null }) {
    super();
    this.awemeStore = options?.awemeStore === undefined ? douYinAwemeStore : options.awemeStore;
  }

  private emitRuntimeEvent(type: string, detail: PlayerRuntimeEventDetail) {
    if (typeof Event === "undefined") {
      return;
    }
    this.dispatchEvent(createRuntimeEvent(type, detail));
  }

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

  private isCachedIdentityStillValid(
    root: HTMLElement,
    cached: CachedRootIdentity,
    expectedGeneration?: number
  ): boolean {
    if (expectedGeneration !== undefined && cached.generation !== expectedGeneration) {
      return false;
    }
    if (cached.sourceParentElement !== root.parentElement) {
      return false;
    }
    const currentSourceFiber = utils.getReactInstance(cached.sourceElement as HTMLElement)?.reactFiber;
    if (!currentSourceFiber || currentSourceFiber !== cached.sourceFiber) {
      return false;
    }
    // Verify the exact `.return` chain from sourceFiber still reaches `ownerFiber` without ancestor replacement.
    let cursor: ReactFiberNode | null | undefined = currentSourceFiber;
    for (let step = 0; step < cached.chainDepth; step++) {
      cursor = cursor && typeof cursor.return === "object" ? cursor.return : null;
      if (!cursor) {
        return false;
      }
    }
    if (cursor !== cached.ownerFiber) {
      return false;
    }
    if (cached.ownerFiber.memoizedProps?.awemeInfo !== cached.awemeInfo) {
      return false;
    }
    // React 17/18 may commit a newer `awemeInfo` on the owner fiber's `alternate` when reusing a host DOM node.
    const alternateAweme = cached.ownerFiber.alternate?.memoizedProps?.awemeInfo;
    if (typeof alternateAweme === "object" && alternateAweme != null && alternateAweme !== cached.awemeInfo) {
      return false;
    }
    const currentAwemeId =
      typeof cached.awemeInfo.awemeId === "string" && cached.awemeInfo.awemeId !== ""
        ? cached.awemeInfo.awemeId
        : undefined;
    return currentAwemeId === cached.awemeId;
  }

  private readRootAwemeIdentity(
    root: HTMLElement,
    expectedGeneration?: number
  ): {
    awemeInfo: DouYinVideoAwemeInfoWithDOM | null;
    awemeId?: string;
  } {
    const cached = this.identityCache.get(root);
    if (cached && this.isCachedIdentityStillValid(root, cached, expectedGeneration)) {
      return {
        awemeInfo: cached.awemeInfo,
        awemeId: cached.awemeId,
      };
    }

    const extracted = extractAwemeInfoWithMeta(root);
    if (!extracted) {
      this.identityCache.delete(root);
      return {
        awemeInfo: null,
        awemeId: undefined,
      };
    }
    const awemeId =
      typeof extracted.awemeInfo.awemeId === "string" && extracted.awemeInfo.awemeId !== ""
        ? extracted.awemeInfo.awemeId
        : undefined;
    // Only cache primary `awemeInfo` hits so a fallback `originData` never shadows a later `awemeInfo` mount.
    if (expectedGeneration !== undefined && extracted.propName === "awemeInfo") {
      this.identityCache.set(root, {
        generation: expectedGeneration,
        sourceElement: extracted.sourceElement,
        sourceParentElement: root.parentElement,
        sourceFiber: extracted.sourceFiber,
        chainDepth: extracted.chainDepth,
        ownerFiber: extracted.ownerFiber,
        awemeInfo: extracted.awemeInfo,
        awemeId,
      });
    } else if (extracted.propName !== "awemeInfo") {
      this.identityCache.delete(root);
    }
    return {
      awemeInfo: extracted.awemeInfo,
      awemeId,
    };
  }

  private syncPinnedAwemes() {
    if (!this.awemeStore) {
      return;
    }
    const pinned: string[] = [];
    const currentId = this.current?.awemeId;
    if (currentId) {
      pinned.push(currentId);
    }
    if (this.previousActiveAwemeId && this.previousActiveAwemeId !== currentId) {
      pinned.push(this.previousActiveAwemeId);
    }
    // Pin up to one adjacent tracked connected root (e.g., preloaded next slide in virtual list).
    if (this.current?.root) {
      for (const root of this.trackedRoots) {
        if (root === this.current.root || !root.isConnected) {
          continue;
        }
        const siblingCtx = this.instances.get(root);
        if (siblingCtx?.awemeId && !pinned.includes(siblingCtx.awemeId)) {
          pinned.push(siblingCtx.awemeId);
          if (pinned.length >= 3) {
            break;
          }
        }
      }
    }
    this.awemeStore.setPinnedIds(pinned);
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
            if (!target.isConnected) {
              this.disposeContext(target);
              changed = true;
            } else if (!entry.isIntersecting) {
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
    this.previousActiveAwemeId = undefined;
    this.lastDispatchedRoot = null;
    this.lastDispatchedGeneration = -1;
    this.lastDispatchedAwemeId = undefined;
    this.lastDispatchedIdentityKey = undefined;
    this.lastDispatchedVideo = null;
    const roots = Array.from(this.trackedRoots);
    for (let index = 0; index < roots.length; index++) {
      this.disposeContext(roots[index]);
    }
    if (this.current) {
      if (!this.current.abortController.signal.aborted) {
        this.current.abortController.abort();
      }
      this.current = null;
    }
    this.awemeStore?.setPinnedIds([]);
  }

  observeRoot(root: HTMLElement | null | undefined) {
    if (!root || !this.interObserver) {
      return;
    }
    this.interObserver.observe(root);
  }

  disposeContext(root: HTMLElement): boolean {
    const context = this.instances.get(root);
    this.trackedRoots.delete(root);
    this.visibleRatios.delete(root);
    this.identityCache.delete(root);
    this.interObserver?.unobserve(root);
    if (!context) {
      return false;
    }
    this.instances.delete(root);
    const previousAwemeId = context.awemeId;
    const previousIdentityKey = context.identityKey;
    const previousGeneration = context.generation;
    if (!context.abortController.signal.aborted) {
      context.abortController.abort();
    }
    if (this.current === context) {
      this.current = null;
      this.lastDispatchedRoot = null;
      this.lastDispatchedGeneration = -1;
      this.lastDispatchedAwemeId = undefined;
      this.lastDispatchedIdentityKey = undefined;
      this.lastDispatchedVideo = null;
    }
    this.emitRuntimeEvent("player:disposed", {
      context,
      previousAwemeId,
      previousIdentityKey,
      previousGeneration,
    });
    this.syncPinnedAwemes();
    return true;
  }

  pruneDisconnectedContexts(): number {
    if (this.trackedRoots.size === 0) {
      return 0;
    }
    let disposedCount = 0;
    const roots = Array.from(this.trackedRoots);
    for (let index = 0; index < roots.length; index++) {
      const root = roots[index];
      if (!root.isConnected) {
        if (this.disposeContext(root)) {
          disposedCount++;
        }
      }
    }
    return disposedCount;
  }

  getTrackedRootCount(): number {
    return this.trackedRoots.size;
  }

  getTrackedContexts(): PlayerContext[] {
    this.pruneDisconnectedContexts();
    const contexts: PlayerContext[] = [];
    this.trackedRoots.forEach((root) => {
      const ctx = this.instances.get(root);
      if (ctx && !ctx.abortController.signal.aborted) {
        contexts.push(ctx);
      }
    });
    return contexts;
  }

  getOrCreateContext(root: HTMLElement, videoHint?: HTMLVideoElement | null): PlayerContext {
    let context = this.instances.get(root);
    if (!context || context.abortController.signal.aborted) {
      const video = videoHint ?? root.querySelector<HTMLVideoElement>("video");
      const controls = root.querySelector<HTMLElement>(PLAYER_CONTROLS_SELECTOR);
      const { awemeId } = this.readRootAwemeIdentity(root);
      const identityKey = computeIdentityKey(awemeId, video, root);
      context = {
        generation: 1,
        identityKey,
        root,
        video,
        controls,
        awemeId,
        abortController: new AbortController(),
      };
      this.instances.set(root, context);
      this.trackedRoots.add(root);
      // Populate identity cache bound to generation 1.
      this.readRootAwemeIdentity(root, context.generation);
      this.observeRoot(root);
      this.emitRuntimeEvent("player:mounted", { context });
      return context;
    }

    const previousVideo = context.video;
    const previousAwemeId = context.awemeId;
    const previousIdentityKey = context.identityKey;
    const previousGeneration = context.generation;

    if (videoHint && videoHint.isConnected) {
      context.video = videoHint;
    } else if (!context.video || !context.video.isConnected) {
      context.video = root.querySelector<HTMLVideoElement>("video");
    }
    if (!context.controls || !context.controls.isConnected) {
      context.controls = root.querySelector<HTMLElement>(PLAYER_CONTROLS_SELECTOR);
    }

    const { awemeId: nextAwemeId } = this.readRootAwemeIdentity(root, context.generation);
    const nextIdentityKey = computeIdentityKey(nextAwemeId, context.video, root);
    const videoReplacedWithoutAweme =
      nextAwemeId === undefined && previousVideo != null && context.video != null && context.video !== previousVideo;
    const awemeCleared = previousAwemeId !== undefined && nextAwemeId === undefined;
    const identityChanged =
      nextAwemeId !== previousAwemeId ||
      nextIdentityKey !== previousIdentityKey ||
      awemeCleared ||
      videoReplacedWithoutAweme;

    if (identityChanged) {
      if (!context.abortController.signal.aborted) {
        context.abortController.abort();
      }
      context.generation++;
      context.abortController = new AbortController();
      context.awemeId = nextAwemeId;
      context.identityKey = nextIdentityKey;
      this.identityCache.delete(root);
      this.readRootAwemeIdentity(root, context.generation);
      this.emitRuntimeEvent("player:identitychange", {
        context,
        previousAwemeId,
        previousIdentityKey,
        previousGeneration,
      });
      if (this.current === context) {
        if (previousAwemeId && previousAwemeId !== nextAwemeId) {
          this.previousActiveAwemeId = previousAwemeId;
        }
        this.syncPinnedAwemes();
      }
    }
    return context;
  }

  getContextForElement($el: Element | null | undefined): PlayerContext | null {
    this.pruneDisconnectedContexts();
    const root = resolvePlayerRootFromElement($el);
    if (!root) {
      return null;
    }
    return this.getOrCreateContext(root);
  }

  /**
   * Shared identity resolver cached by `(playerRoot, generation)` with O(1) Fiber
   * reference verification so counts, downloader, and parse button avoid repeated
   * Fiber tree walks on unchanged slides while reacting immediately to reuse.
   */
  resolveAwemeIdentity($el: Element | null | undefined): ResolvedAwemeIdentity {
    if (!$el) {
      return { context: null, awemeInfo: null, awemeId: undefined };
    }
    const root = resolvePlayerRootFromElement($el);
    if (!root) {
      const awemeInfo = extractAwemeInfoFromElement($el);
      return {
        context: null,
        awemeInfo,
        awemeId: awemeInfo?.awemeId,
      };
    }
    const context = this.getOrCreateContext(root);
    const { awemeInfo, awemeId } = this.readRootAwemeIdentity(root, context.generation);
    if (awemeInfo) {
      return {
        context,
        awemeInfo,
        awemeId,
      };
    }
    // Fallback to direct element lookup if an isolated child carries awemeInfo outside player root.
    const fallback = $el !== root ? extractAwemeInfoFromElement($el) : null;
    return {
      context,
      awemeInfo: fallback,
      awemeId: fallback?.awemeId ?? context.awemeId,
    };
  }

  private promoteCurrent(nextContext: PlayerContext | null): PlayerContext | null {
    if (!nextContext) {
      return null;
    }
    const unchanged =
      this.current != null &&
      this.lastDispatchedRoot === nextContext.root &&
      this.lastDispatchedGeneration === nextContext.generation &&
      this.lastDispatchedAwemeId === nextContext.awemeId &&
      this.lastDispatchedVideo === nextContext.video;
    const previousAwemeId = this.lastDispatchedAwemeId;
    const previousIdentityKey = this.lastDispatchedIdentityKey;
    const previousGeneration = this.lastDispatchedGeneration;
    this.current = nextContext;
    if (unchanged) {
      return nextContext;
    }
    if (previousAwemeId && previousAwemeId !== nextContext.awemeId) {
      this.previousActiveAwemeId = previousAwemeId;
    }
    this.lastDispatchedRoot = nextContext.root;
    this.lastDispatchedGeneration = nextContext.generation;
    this.lastDispatchedAwemeId = nextContext.awemeId;
    this.lastDispatchedIdentityKey = nextContext.identityKey;
    this.lastDispatchedVideo = nextContext.video;
    this.syncPinnedAwemes();

    const detail: PlayerRuntimeEventDetail = {
      context: nextContext,
      previousAwemeId,
      previousIdentityKey,
      previousGeneration: previousGeneration >= 0 ? previousGeneration : undefined,
    };
    this.emitRuntimeEvent("player:activechange", detail);
    this.emitRuntimeEvent("activechange", detail);
    return nextContext;
  }

  setActiveFromVideo(video: HTMLVideoElement | null | undefined): PlayerContext | null {
    this.pruneDisconnectedContexts();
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
    this.pruneDisconnectedContexts();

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
        this.disposeContext(root);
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
    this.syncPinnedAwemes();
    return null;
  }

  reset() {
    this.activeRefCount = 0;
    this.detachRuntimeListeners();
  }
}

export const douYinPlayerRuntime = new DouYinPlayerRuntime();
