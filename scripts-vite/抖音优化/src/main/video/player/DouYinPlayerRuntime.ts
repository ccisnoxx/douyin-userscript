/**
 * Shared video player runtime tracking the active player context (root, video,
 * controls, awemeId, generation, identityKey) and cached React Fiber awemeInfo
 * identity resolution.
 */
import { utils } from "@/env";
import { DouYinUtils } from "@/utils/DouYinUtils";
import type { ReactFiberNode } from "@components/types/compat";
import type { DouYinVideoAwemeInfoWithDOM } from "../../../../types/DouYinVideoType";
import { AwemeStore, douYinAwemeStore } from "../aweme/AwemeStore";

export type PlayerContextView = Readonly<{
  readonly generation: number;
  readonly identityKey?: string;
  readonly root: HTMLElement;
  readonly video: HTMLVideoElement | null;
  readonly controls: HTMLElement | null;
  readonly awemeId?: string;
  readonly signal: AbortSignal;
  /**
   * Read-only signal facade preserved for existing callers reading `ctx.abortController.signal`.
   * External consumers cannot abort or replace the runtime-owned controller.
   */
  readonly abortController: Readonly<{
    readonly signal: AbortSignal;
  }>;
}>;

export type PlayerContext = PlayerContextView;

type InternalPlayerRecord = {
  generation: number;
  identityKey?: string;
  root: HTMLElement;
  video: HTMLVideoElement | null;
  controls: HTMLElement | null;
  awemeId?: string;
  abortController: AbortController;
  snapshot: PlayerContextView;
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

const belongsToRoot = (root: HTMLElement, element: Element | null | undefined): boolean => {
  if (!element || !element.isConnected) {
    return false;
  }
  if (typeof root.contains === "function" && !root.contains(element)) {
    return false;
  }
  const resolved = resolvePlayerRootFromElement(element);
  return resolved === null ? true : resolved === root;
};

const queryOwnedElement = <T extends Element>(root: HTMLElement, selector: string): T | null => {
  if (typeof root.querySelectorAll === "function") {
    const candidates = root.querySelectorAll<T>(selector);
    for (let index = 0; index < candidates.length; index++) {
      if (belongsToRoot(root, candidates[index])) {
        return candidates[index];
      }
    }
  }
  const single = root.querySelector<T>(selector);
  return single && belongsToRoot(root, single) ? single : null;
};

const createPlayerContextSnapshot = (record: Omit<InternalPlayerRecord, "snapshot">): PlayerContextView => {
  const signal = record.abortController.signal;
  return Object.freeze({
    generation: record.generation,
    identityKey: record.identityKey,
    root: record.root,
    video: record.video,
    controls: record.controls,
    awemeId: record.awemeId,
    signal,
    abortController: Object.freeze({
      signal,
    }),
  });
};

const compareDomOrder = (a: HTMLElement, b: HTMLElement): number => {
  if (a === b) {
    return 0;
  }
  if (typeof a.compareDocumentPosition === "function") {
    const pos = a.compareDocumentPosition(b);
    if (pos & 4) {
      // b follows a
      return -1;
    }
    if (pos & 2) {
      // b precedes a
      return 1;
    }
  }
  // Fallback for mock DOMs without compareDocumentPosition: compare paths from shared ancestor.
  const ancestorsA: Element[] = [];
  let cursor: Element | null = a;
  while (cursor) {
    ancestorsA.push(cursor);
    cursor = cursor.parentElement;
  }
  const ancestorSetA = new Set<Element>(ancestorsA);
  const ancestorsB: Element[] = [];
  cursor = b;
  while (cursor && !ancestorSetA.has(cursor)) {
    ancestorsB.push(cursor);
    cursor = cursor.parentElement;
  }
  if (cursor && ancestorsB.length > 0) {
    const idxInA = ancestorsA.indexOf(cursor);
    if (idxInA > 0) {
      const childA = ancestorsA[idxInA - 1];
      const childB = ancestorsB[ancestorsB.length - 1];
      const siblings = Array.from(cursor.children ?? []);
      const posA = siblings.indexOf(childA);
      const posB = siblings.indexOf(childB);
      if (posA !== -1 && posB !== -1 && posA !== posB) {
        return posA - posB;
      }
    }
  }
  return 0;
};

const computeGeometricDistance = (a: HTMLElement, b: HTMLElement): number => {
  if (typeof a.getBoundingClientRect === "function" && typeof b.getBoundingClientRect === "function") {
    const rectA = a.getBoundingClientRect();
    const rectB = b.getBoundingClientRect();
    const centerAX = rectA.left + rectA.width / 2;
    const centerAY = rectA.top + rectA.height / 2;
    const centerBX = rectB.left + rectB.width / 2;
    const centerBY = rectB.top + rectB.height / 2;
    return Math.hypot(centerAX - centerBX, centerAY - centerBY);
  }
  return Number.POSITIVE_INFINITY;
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
  private currentRecord: InternalPlayerRecord | null = null;
  readonly instances = new WeakMap<HTMLElement, PlayerContext>();

  private readonly internalInstances = new WeakMap<HTMLElement, InternalPlayerRecord>();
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

  get current(): PlayerContext | null {
    return this.currentRecord?.snapshot ?? null;
  }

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
    const currentId = this.currentRecord?.awemeId;
    if (currentId) {
      pinned.push(currentId);
    }

    // Select up to one immediate preceding and one immediate following connected root
    // by DOM document position (with geometric distance and visibility ratio tie-breaking)
    // instead of arbitrary Set insertion order.
    const currentRoot = this.currentRecord?.root;
    if (currentRoot && currentRoot.isConnected) {
      const candidates: {
        root: HTMLElement;
        awemeId: string;
        distance: number;
        ratio: number;
        domRel: number;
      }[] = [];

      for (const root of this.trackedRoots) {
        if (root === currentRoot || !root.isConnected) {
          continue;
        }
        const siblingRecord = this.internalInstances.get(root);
        if (!siblingRecord?.awemeId || siblingRecord.awemeId === currentId) {
          continue;
        }
        candidates.push({
          root,
          awemeId: siblingRecord.awemeId,
          distance: computeGeometricDistance(currentRoot, root),
          ratio: this.visibleRatios.get(root) ?? 0,
          domRel: compareDomOrder(currentRoot, root),
        });
      }

      if (candidates.length > 0) {
        // Preceding candidates (`domRel > 0` means currentRoot comes AFTER candidate):
        // pick the LAST preceding root in document order (closest before currentRoot).
        const preceding = candidates.filter((item) => item.domRel > 0);
        if (preceding.length > 0) {
          preceding.sort((a, b) => compareDomOrder(b.root, a.root) || a.distance - b.distance || b.ratio - a.ratio);
          if (!pinned.includes(preceding[0].awemeId)) {
            pinned.push(preceding[0].awemeId);
          }
        }
        // Following candidates (`domRel < 0` means currentRoot comes BEFORE candidate):
        // pick the FIRST following root in document order (closest after currentRoot).
        const following = candidates.filter((item) => item.domRel < 0);
        if (following.length > 0) {
          following.sort((a, b) => compareDomOrder(a.root, b.root) || a.distance - b.distance || b.ratio - a.ratio);
          if (!pinned.includes(following[0].awemeId)) {
            pinned.push(following[0].awemeId);
          }
        }
        // Unordered roots (e.g. separate subtrees without DOM order): pick nearest by geometry / visibility.
        if (pinned.length < 3) {
          const unordered = candidates
            .filter((item) => item.domRel === 0 && !pinned.includes(item.awemeId))
            .sort((a, b) => a.distance - b.distance || b.ratio - a.ratio);
          for (let index = 0; index < unordered.length && pinned.length < 3; index++) {
            pinned.push(unordered[index].awemeId);
          }
        }
      }
    }

    if (pinned.length < 3 && this.previousActiveAwemeId && !pinned.includes(this.previousActiveAwemeId)) {
      pinned.push(this.previousActiveAwemeId);
    }

    this.awemeStore.setPinnedIds(pinned);
  }

  acquire(): () => void {
    return this.start();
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
            (!this.currentRecord ||
              !this.currentRecord.root.isConnected ||
              !this.visibleRatios.has(this.currentRecord.root))
          ) {
            this.resolveCurrent();
          }
        },
        {
          root: null,
          threshold: [0.25, 0.6, 0.85],
        }
      );
      // Re-observe contexts that were created before `start()` / `acquire()` was invoked.
      this.trackedRoots.forEach((root) => {
        if (root.isConnected) {
          this.interObserver?.observe(root);
        }
      });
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
    if (this.currentRecord) {
      if (!this.currentRecord.abortController.signal.aborted) {
        this.currentRecord.abortController.abort();
      }
      this.currentRecord = null;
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
    const record = this.internalInstances.get(root);
    this.trackedRoots.delete(root);
    this.visibleRatios.delete(root);
    this.identityCache.delete(root);
    this.interObserver?.unobserve(root);
    if (!record) {
      return false;
    }
    this.internalInstances.delete(root);
    this.instances.delete(root);
    const previousAwemeId = record.awemeId;
    const previousIdentityKey = record.identityKey;
    const previousGeneration = record.generation;
    if (!record.abortController.signal.aborted) {
      record.abortController.abort();
    }
    if (this.currentRecord === record) {
      this.currentRecord = null;
      this.lastDispatchedRoot = null;
      this.lastDispatchedGeneration = -1;
      this.lastDispatchedAwemeId = undefined;
      this.lastDispatchedIdentityKey = undefined;
      this.lastDispatchedVideo = null;
    }
    this.emitRuntimeEvent("player:disposed", {
      context: record.snapshot,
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
      const record = this.internalInstances.get(root);
      if (record && !record.abortController.signal.aborted) {
        contexts.push(record.snapshot);
      }
    });
    return contexts;
  }

  getOrCreateContext(root: HTMLElement, videoHint?: HTMLVideoElement | null): PlayerContext {
    let record = this.internalInstances.get(root);
    if (!record || record.abortController.signal.aborted) {
      const video =
        videoHint && belongsToRoot(root, videoHint) ? videoHint : queryOwnedElement<HTMLVideoElement>(root, "video");
      const controls = queryOwnedElement<HTMLElement>(root, PLAYER_CONTROLS_SELECTOR);
      const { awemeId } = this.readRootAwemeIdentity(root);
      const identityKey = computeIdentityKey(awemeId, video, root);
      const abortController = new AbortController();
      const baseRecord = {
        generation: 1,
        identityKey,
        root,
        video,
        controls,
        awemeId,
        abortController,
      };
      record = {
        ...baseRecord,
        snapshot: createPlayerContextSnapshot(baseRecord),
      };
      this.internalInstances.set(root, record);
      this.instances.set(root, record.snapshot);
      this.trackedRoots.add(root);
      // Populate identity cache bound to generation 1.
      this.readRootAwemeIdentity(root, record.generation);
      this.observeRoot(root);
      this.emitRuntimeEvent("player:mounted", { context: record.snapshot });
      return record.snapshot;
    }

    const previousVideo = record.video;
    const previousControls = record.controls;
    const previousAwemeId = record.awemeId;
    const previousIdentityKey = record.identityKey;
    const previousGeneration = record.generation;
    const previousVideoLostOwnership = previousVideo != null && !belongsToRoot(root, previousVideo);

    if (videoHint && belongsToRoot(root, videoHint)) {
      record.video = videoHint;
    } else if (!belongsToRoot(root, record.video)) {
      record.video = queryOwnedElement<HTMLVideoElement>(root, "video");
    }
    if (!belongsToRoot(root, record.controls)) {
      record.controls = queryOwnedElement<HTMLElement>(root, PLAYER_CONTROLS_SELECTOR);
    }

    const { awemeId: nextAwemeId } = this.readRootAwemeIdentity(root, record.generation);
    const nextIdentityKey = computeIdentityKey(nextAwemeId, record.video, root);
    const videoRebound = previousVideoLostOwnership || (previousVideo != null && record.video !== previousVideo);
    const awemeCleared = previousAwemeId !== undefined && nextAwemeId === undefined;
    const identityChanged =
      nextAwemeId !== previousAwemeId || nextIdentityKey !== previousIdentityKey || awemeCleared || videoRebound;

    if (identityChanged) {
      if (!record.abortController.signal.aborted) {
        record.abortController.abort();
      }
      record.generation++;
      record.abortController = new AbortController();
      record.awemeId = nextAwemeId;
      record.identityKey = nextIdentityKey;
      record.snapshot = createPlayerContextSnapshot(record);
      this.instances.set(root, record.snapshot);
      this.identityCache.delete(root);
      this.readRootAwemeIdentity(root, record.generation);
      this.emitRuntimeEvent("player:identitychange", {
        context: record.snapshot,
        previousAwemeId,
        previousIdentityKey,
        previousGeneration,
      });
      if (this.currentRecord === record) {
        if (previousAwemeId && previousAwemeId !== nextAwemeId) {
          this.previousActiveAwemeId = previousAwemeId;
        }
        this.syncPinnedAwemes();
      }
    } else if (record.video !== previousVideo || record.controls !== previousControls) {
      record.snapshot = createPlayerContextSnapshot(record);
      this.instances.set(root, record.snapshot);
    }
    return record.snapshot;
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
    const nextRecord = this.internalInstances.get(nextContext.root) ?? null;
    const unchanged =
      this.currentRecord != null &&
      this.lastDispatchedRoot === nextContext.root &&
      this.lastDispatchedGeneration === nextContext.generation &&
      this.lastDispatchedAwemeId === nextContext.awemeId &&
      this.lastDispatchedVideo === nextContext.video;
    const previousAwemeId = this.lastDispatchedAwemeId;
    const previousIdentityKey = this.lastDispatchedIdentityKey;
    const previousGeneration = this.lastDispatchedGeneration;
    this.currentRecord = nextRecord;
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

    if (this.currentRecord && this.currentRecord.root.isConnected && this.isElementVisible(this.currentRecord.root)) {
      return this.promoteCurrent(this.getOrCreateContext(this.currentRecord.root));
    }
    this.currentRecord = null;
    this.syncPinnedAwemes();
    return null;
  }

  reset() {
    this.activeRefCount = 0;
    this.detachRuntimeListeners();
  }
}

export const douYinPlayerRuntime = new DouYinPlayerRuntime();
