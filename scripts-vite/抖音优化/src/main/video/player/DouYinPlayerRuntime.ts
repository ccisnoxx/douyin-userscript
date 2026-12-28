/**
 * Shared video player runtime tracking the active player context (root, video,
 * controls, awemeId, generation, identityKey) and cached React Fiber awemeInfo
 * identity resolution.
 */
import { utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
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

export const PLAYER_ROOT_SELECTOR = ".basePlayerContainer, .xgplayer, .douyin-player";
const ACTIVE_FEED_VIDEO_SELECTOR = '[data-e2e="feed-active-video"]';
export const PLAYER_RIGHT_GRID_SELECTOR = "xg-right-grid, .douyin-player-controls-right";
export const PLAYER_CONTROLS_SELECTOR = `${PLAYER_RIGHT_GRID_SELECTOR}, xg-controls, .douyin-player-controls`;

// 同一父指针不一定代表同一分支。沿实际子链确认成员，兼容不完整的宿主信息。
const childBranch = (parent: ReactFiberNode, node: ReactFiberNode) => {
  const seen = new Set<ReactFiberNode>();
  for (let child: ReactFiberNode | null = parent.child; child && !seen.has(child); child = child.sibling) {
    if (child === node || child === node.alternate) return child;
    seen.add(child);
  }
};

const committedFiber = (fiber: ReactFiberNode) => {
  if (!fiber.alternate) return fiber;
  let root = fiber;
  const visited = new Set<ReactFiberNode>();
  while (root.return && typeof root.return === "object") {
    if (visited.has(root)) return fiber;
    visited.add(root);
    const parent: ReactFiberNode = root.return;
    const other = parent.alternate;
    if (root.alternate && other) {
      if (parent.child && parent.child === other.child) {
        const shared = childBranch(parent, root);
        if (shared) return shared === root ? fiber : fiber.alternate;
      } else if (root.alternate.return === parent) {
        // 共享结束后两个 return 可能仍相同。始终让 root 指向原始 fiber 所属的候选分支。
        const member = childBranch(parent, root);
        const inOther = member ? member === root.alternate : childBranch(other, root) === root;
        root = inOther ? other : parent;
        continue;
      }
    }
    root = parent;
  }
  const state = root.stateNode as { current?: unknown } | null;
  return root.alternate && state?.current === root.alternate ? fiber.alternate : fiber;
};

const committedParent = (fiber: ReactFiberNode): ReactFiberNode | null => {
  const parent = fiber.return;
  if (!parent || typeof parent !== "object") return null;
  return (parent.child && parent.child === parent.alternate?.child) || fiber.alternate?.return === parent
    ? committedFiber(parent)
    : parent;
};

// 直播组件之间可沿 Fiber 向上读取，但不能越过包住这条直播的外部播放器。
const outsidePlayerFiber = (live: Element | null) => {
  const outer = live?.parentElement?.closest<HTMLElement>(PLAYER_ROOT_SELECTOR);
  return outer && utils.getReactInstance(outer)?.reactFiber;
};

const findFiberPropWithOwner = (
  startFiber: ReactFiberNode,
  propName: "awemeInfo" | "originData",
  outside: ReactFiberNode | null | undefined
): { awemeInfo: DouYinVideoAwemeInfoWithDOM; ownerFiber: ReactFiberNode; chainDepth: number } | null => {
  let cursor: ReactFiberNode | null | undefined = startFiber;
  let depth = 0;
  const visited = new Set<ReactFiberNode>();
  while (cursor && typeof cursor === "object" && !visited.has(cursor)) {
    if (outside && (cursor === outside || cursor === outside.alternate)) break;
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
    cursor = committedParent(cursor);
    depth++;
  }
  return null;
};

const extractAwemeInfoWithMeta = ($element: Element | null | undefined): FiberAwemeExtraction | null => {
  if (!$element) {
    return null;
  }
  const $basePlayerContainer = $element.closest<HTMLElement>(".basePlayerContainer");
  const live = $element.closest('[data-e2e="feed-live"]');
  const candidateSources: { element: Element; fiber: ReactFiberNode }[] = [];
  const seenFibers = new Set<ReactFiberNode>();
  const addCandidate = (el: Element | null | undefined) => {
    if (!el || (live && el !== live && !live.contains(el))) {
      return;
    }
    const fiber = utils.getReactInstance(el as HTMLElement)?.reactFiber;
    if (fiber && !seenFibers.has(fiber)) {
      seenFibers.add(fiber);
      candidateSources.push({ element: el, fiber: committedFiber(fiber) });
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
  const outside = outsidePlayerFiber(live);
  for (const propName of ["awemeInfo", "originData"] as const) {
    for (const source of candidateSources) {
      const found = findFiberPropWithOwner(source.fiber, propName, outside);
      if (found) return { ...found, propName, sourceElement: source.element, sourceFiber: source.fiber };
    }
  }
  return null;
};

export const extractAwemeInfoFromElement = (
  $element: Element | null | undefined
): DouYinVideoAwemeInfoWithDOM | null => {
  return extractAwemeInfoWithMeta($element)?.awemeInfo ?? null;
};

export const resolvePlayerRootFromElement = ($el: Element | null | undefined): HTMLElement | null => {
  if (!$el) {
    return null;
  }
  const $base = $el.closest<HTMLElement>(".basePlayerContainer");
  if ($base) {
    // 直播可能整体嵌在另一个视频里。内层播放器的控件、视频事件和解析须指向同一根。
    const live = $el.closest('[data-e2e="feed-live"]');
    if (live && live !== $base && $base.contains(live)) {
      const inner = $el.closest<HTMLElement>(".xgplayer, .douyin-player");
      if (inner && live.contains(inner)) return inner;
    }
    return $base;
  }
  const $player = $el.closest<HTMLElement>(".xgplayer, .douyin-player");
  if ($player) {
    return $player;
  }
  // 控件只能属于上层播放器，不能反查控件内部的第一个播放器。
  if ($el instanceof HTMLElement && $el.matches(PLAYER_RIGHT_GRID_SELECTOR)) return null;
  return $el.querySelector<HTMLElement>(PLAYER_ROOT_SELECTOR);
};

const inLive = (live: HTMLElement, element: Element) =>
  element.closest(`[data-e2e="feed-live"], ${PLAYER_RIGHT_GRID_SELECTOR}`) === live;

const livePlayers = (parent: HTMLElement, live: HTMLElement) =>
  Array.from(parent.querySelectorAll<HTMLElement>(PLAYER_ROOT_SELECTOR)).filter((node) => inLive(live, node));

const singleChainLeaf = (players: HTMLElement[]) => {
  const leaf = players.at(-1);
  return leaf && players.every((node) => node.contains(leaf)) ? leaf : null;
};

// 直播内的 base 可能只负责布局。仅沿同一播放器链取作品，避免误读直播外壳或相邻播放器。
const playerSource = (root: HTMLElement, live: HTMLElement | null) => {
  if (!live || !root.matches(".basePlayerContainer")) return root;
  const players = livePlayers(root, live).filter((node) => resolvePlayerRootFromElement(node) === root);
  return singleChainLeaf(players) ?? root;
};

// base 与实际播放器可以互为父子，作品只在当前直播的祖先链上回退。
const readPlayerChain = (start: HTMLElement, live: HTMLElement | null) => {
  let node: HTMLElement | null = start;
  while (node) {
    const info = extractAwemeInfoWithMeta(node);
    if (info || !live) return info;
    node = node.parentElement?.closest<HTMLElement>(PLAYER_ROOT_SELECTOR) ?? null;
    if (node && !live.contains(node)) break;
  }
  return null;
};

export const isPlayerPreview = (video: Element) => !!video.closest(PLAYER_RIGHT_GRID_SELECTOR);

const belongsToRoot = (root: HTMLElement, element: Element | null | undefined): boolean => {
  if (!element || !element.isConnected) {
    return false;
  }
  if (element.tagName === "VIDEO" && isPlayerPreview(element)) return false;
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

const resolveControls = (root: HTMLElement, previous?: HTMLElement | null) =>
  previous?.matches(PLAYER_CONTROLS_SELECTOR) && belongsToRoot(root, previous)
    ? previous
    : queryOwnedElement<HTMLElement>(root, PLAYER_CONTROLS_SELECTOR);

const createPlayerContextSnapshot = (
  record: Omit<InternalPlayerRecord, "snapshot">,
  controls: HTMLElement | null
): PlayerContextView => {
  const signal = record.abortController.signal;
  return Object.freeze({
    generation: record.generation,
    identityKey: record.identityKey,
    root: record.root,
    video: record.video,
    controls,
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
  const pos = a.compareDocumentPosition(b);
  if (pos & Node.DOCUMENT_POSITION_DISCONNECTED) return 0;
  return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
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
  private static nextId = 0;
  private readonly removalTaskId = "player.runtime.removals." + ++DouYinPlayerRuntime.nextId;
  private currentRecord: InternalPlayerRecord | null = null;
  private readonly players = new Map<HTMLElement, InternalPlayerRecord>();
  readonly instances = {
    get: (root: HTMLElement) => this.players.get(root)?.snapshot,
    has: (root: HTMLElement) => this.players.has(root),
  };
  private readonly identityCache = new WeakMap<HTMLElement, CachedRootIdentity>();
  private readonly awemeStore: AwemeStore | null;
  // 视频元素可能跨根迁移，播放历史只属于产生该次播放事件的代次。
  private recentPlayback: Pick<PlayerContext, "signal" | "root" | "video"> | null = null;
  private get recentPlayedVideo() {
    const context = this.recentPlayback;
    return context && belongsToRoot(context.root, context.video) ? context.video : null;
  }
  private previousActiveAwemeId: string | undefined = undefined;
  private lastDispatch: Pick<PlayerContext, "root" | "generation" | "awemeId" | "identityKey" | "video"> | null = null;
  private readonly visibleRatios = new Map<HTMLElement, number>();
  private interObserver: IntersectionObserver | null = null;
  private stopMediaListeners: (() => void) | null = null;
  private lifetime = 0;
  private readonly leases = new Set<symbol>();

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
    const source = utils.getReactInstance(cached.sourceElement as HTMLElement)?.reactFiber;
    const currentSourceFiber = source && committedFiber(source);
    if (!currentSourceFiber || currentSourceFiber !== cached.sourceFiber) {
      return false;
    }
    // 缓存校验和首次提取必须沿同一条已提交的父链。
    const outside = outsidePlayerFiber(root.closest('[data-e2e="feed-live"]'));
    let cursor: ReactFiberNode | null | undefined = currentSourceFiber;
    if (outside && (cursor === outside || cursor === outside.alternate)) return false;
    for (let step = 0; step < cached.chainDepth; step++) {
      // 新出现的更近来源优先于仍然有效的旧所有者。
      const nearer = cursor.memoizedProps?.awemeInfo;
      if (nearer && typeof nearer === "object") return false;
      cursor = committedParent(cursor);
      if (!cursor || (outside && (cursor === outside || cursor === outside.alternate))) {
        return false;
      }
    }
    if (cursor !== cached.ownerFiber) {
      return false;
    }
    if (cached.ownerFiber.memoizedProps?.awemeInfo !== cached.awemeInfo) {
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
    const live = root.closest<HTMLElement>('[data-e2e="feed-live"]');
    const source = playerSource(root, live);
    const cached = this.identityCache.get(root);
    if (source === root && cached && this.isCachedIdentityStillValid(root, cached, expectedGeneration)) {
      return {
        awemeInfo: cached.awemeInfo,
        awemeId: cached.awemeId,
      };
    }

    const extracted = readPlayerChain(source, live);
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
    if (expectedGeneration !== undefined && extracted.sourceElement === root && extracted.propName === "awemeInfo") {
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
    } else {
      this.identityCache.delete(root);
    }
    return {
      awemeInfo: extracted.awemeInfo,
      awemeId,
    };
  }

  private readonly resolvePinnedAwemes = () => {
    const current = this.currentRecord;
    const pinned = new Set<string>();
    if (!current?.root.isConnected) return pinned;
    if (current.awemeId) pinned.add(current.awemeId);
    let previous: InternalPlayerRecord | undefined;
    let next: InternalPlayerRecord | undefined;
    const unordered: InternalPlayerRecord[] = [];
    let previousStillTracked = false;
    for (const [root, candidate] of this.players) {
      if (root === current.root || !root.isConnected) continue;
      if (!candidate?.awemeId || candidate.awemeId === current.awemeId) continue;
      if (candidate.awemeId === this.previousActiveAwemeId) previousStillTracked = true;
      const order = compareDomOrder(current.root, root);
      if (order > 0) {
        if (!previous || compareDomOrder(previous.root, root) < 0) previous = candidate;
      } else if (order < 0) {
        if (!next || compareDomOrder(next.root, root) > 0) next = candidate;
      } else unordered.push(candidate);
    }
    if (previous?.awemeId) pinned.add(previous.awemeId);
    if (next?.awemeId) pinned.add(next.awemeId);
    // 只有无法按文档顺序判断的节点才需要布局测量。
    if (pinned.size < 3 && unordered.length) {
      const ranked = unordered
        .map(({ root, awemeId }) => ({
          awemeId,
          distance: computeGeometricDistance(current.root, root),
          ratio: this.visibleRatios.get(root) ?? 0,
        }))
        .sort((a, b) => a.distance - b.distance || b.ratio - a.ratio);
      for (const { awemeId } of ranked) {
        if (awemeId) pinned.add(awemeId);
        if (pinned.size === 3) break;
      }
    }
    if (pinned.size < 3 && previousStillTracked && this.previousActiveAwemeId) pinned.add(this.previousActiveAwemeId);
    return pinned;
  };

  acquire(): () => void {
    return this.start();
  }

  start(): () => void {
    const lease = Symbol();
    this.leases.add(lease);
    if (this.leases.size === 1) this.attachRuntimeListeners();
    return () => {
      if (this.leases.delete(lease) && this.leases.size === 0) this.detachRuntimeListeners();
    };
  }

  private attachRuntimeListeners() {
    if (typeof document === "undefined") {
      return;
    }
    const lifetime = this.lifetime;
    const onVideoPlay = (event: Event) => {
      const video = this.extractVideoTarget(event);
      if (video && lifetime === this.lifetime) {
        this.setActiveFromVideo(video);
      }
    };
    const onVideoLoadedMetadata = (event: Event) => {
      const video = this.extractVideoTarget(event);
      if (lifetime !== this.lifetime || !video || !video.isConnected || isPlayerPreview(video)) {
        return;
      }
      // 元数据事件不代表本代播放。跨根移动的节点甚至可能仍处于 paused=false。
      if (this.isVideoActivelyPlaying(this.recentPlayedVideo)) {
        return;
      }
      const root = resolvePlayerRootFromElement(video) ?? video.parentElement;
      if (!root) return;
      if (video.closest(ACTIVE_FEED_VIDEO_SELECTOR)) {
        this.promoteCurrent(this.getOrCreateContext(root, video));
      } else if (this.isElementVisible(root)) {
        const candidate = this.getOrCreateContext(root, video);
        if (lifetime === this.lifetime && !this.resolveCurrent()) this.promoteCurrent(candidate);
      }
    };
    document.addEventListener("play", onVideoPlay, true);
    document.addEventListener("loadedmetadata", onVideoLoadedMetadata, true);
    // 已隐藏的播放器断连时不一定再有可见性事件。与控件、计数共用同一组子树观察。
    const stopRemovals = DouYinMutationScheduler.register({
      id: this.removalTaskId,
      scope: "player",
      target: document,
      config: { childList: true, subtree: true },
      priority: "idle",
      // 包装层可能在下一次空闲回调前被清空。只在移除当时识别，真正释放前复查连接。
      removalSelector: (node) => {
        if (!this.players.size || node.isConnected) return false;
        if (node instanceof HTMLElement && this.players.has(node)) return true;
        if (!node.firstElementChild) return false;
        for (const child of node.querySelectorAll<HTMLElement>("*")) {
          if (this.players.has(child)) return true;
        }
        return false;
      },
      run: (batch) => {
        if (!this.players.size || lifetime !== this.lifetime) return;
        if (batch.isFullScan || batch.mayHaveRemoval) {
          this.pruneDisconnectedContexts(true);
          return;
        }
        for (const { target, removedNodes } of batch.records) {
          if (!removedNodes?.length || !(target instanceof Element)) continue;
          const player = target.closest<HTMLElement>(PLAYER_ROOT_SELECTOR);
          const root = player && resolvePlayerRootFromElement(player);
          if (root) this.refreshControls(this.players.get(root));
        }
      },
    });
    this.stopMediaListeners = () => {
      stopRemovals();
      document.removeEventListener("play", onVideoPlay, true);
      document.removeEventListener("loadedmetadata", onVideoLoadedMetadata, true);
    };

    if (typeof IntersectionObserver !== "undefined") {
      const observer = new IntersectionObserver(
        (entries) => {
          if (this.interObserver !== observer) return;
          let changed = false;
          for (let index = 0; index < entries.length; index++) {
            const entry = entries[index];
            const target = entry.target as HTMLElement;
            if (!this.players.has(target)) continue;
            if (!target.isConnected) {
              this.disposeContext(target);
              if (this.interObserver !== observer) return;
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
      this.interObserver = observer;
      // Re-observe contexts that were created before `start()` / `acquire()` was invoked.
      this.players.forEach((_, root) => {
        if (root.isConnected) {
          this.interObserver?.observe(root);
        }
      });
    }
  }

  private detachRuntimeListeners() {
    this.lifetime++;
    this.stopMediaListeners?.();
    this.stopMediaListeners = null;
    this.interObserver?.disconnect();
    this.interObserver = null;
    this.visibleRatios.clear();
    this.recentPlayback = null;
    this.previousActiveAwemeId = undefined;
    this.lastDispatch = null;
    // 先一次性移交全部旧实例。abort 或 disposed 回调可以同步开启新租期，甚至复用后续旧根。
    const detached: InternalPlayerRecord[] = [];
    for (const root of this.players.keys()) {
      const record = this.unlinkRecord(root);
      if (record) detached.push(record);
    }
    this.currentRecord = null;
    this.awemeStore?.setPinnedIds([]);
    for (const record of detached) this.finishDisposal(record);
  }

  observeRoot(root: HTMLElement | null | undefined) {
    if (!root || !this.interObserver) {
      return;
    }
    this.interObserver.observe(root);
  }

  disposeContext(root: HTMLElement): boolean {
    if (!this.disposeRecord(root)) return false;
    if (!this.currentRecord) this.awemeStore?.setPinnedIds([]);
    return true;
  }

  private disposeRecord(root: HTMLElement): boolean {
    const record = this.unlinkRecord(root);
    if (!record) return false;
    this.finishDisposal(record);
    return true;
  }

  private unlinkRecord(root: HTMLElement) {
    const record = this.players.get(root);
    this.visibleRatios.delete(root);
    this.identityCache.delete(root);
    this.interObserver?.unobserve(root);
    if (!record) return;
    if (this.recentPlayback?.signal === record.abortController.signal) {
      this.recentPlayback = null;
    }
    this.players.delete(root);
    if (this.currentRecord === record) this.currentRecord = null;
    // 滚出视区后 current 可能已为空。先释放旧引用，避免覆盖 abort 回调重建的实例。
    if (this.lastDispatch?.root === root) this.lastDispatch = null;
    return record;
  }

  private finishDisposal(record: InternalPlayerRecord) {
    if (!record.abortController.signal.aborted) {
      record.abortController.abort();
    }
    this.emitRuntimeEvent("player:disposed", {
      context: record.snapshot,
      previousAwemeId: record.awemeId,
      previousIdentityKey: record.identityKey,
      previousGeneration: record.generation,
    });
  }

  private refreshControls(record: InternalPlayerRecord | undefined) {
    const previous = record?.snapshot.controls;
    if (!record || !previous) return;
    const controls = resolveControls(record.root, previous);
    if (controls !== previous) record.snapshot = createPlayerContextSnapshot(record, controls);
  }

  pruneDisconnectedContexts(refreshControls = false): number {
    if (this.players.size === 0) {
      return 0;
    }
    let disposedCount = 0;
    const lifetime = this.lifetime;
    const roots = Array.from(this.players.keys());
    for (let index = 0; index < roots.length; index++) {
      const root = roots[index];
      if (!root.isConnected) {
        if (this.disposeRecord(root)) {
          disposedCount++;
          if (this.lifetime !== lifetime) return disposedCount;
        }
      } else if (refreshControls) {
        this.refreshControls(this.players.get(root));
      }
    }
    if (disposedCount && !this.currentRecord) this.awemeStore?.setPinnedIds([]);
    return disposedCount;
  }

  getTrackedRootCount(): number {
    return this.players.size;
  }

  getTrackedContexts(): PlayerContext[] {
    this.pruneDisconnectedContexts();
    const contexts: PlayerContext[] = [];
    this.players.forEach((record) => {
      if (!record.abortController.signal.aborted) {
        contexts.push(record.snapshot);
      }
    });
    return contexts;
  }

  private forgetMigratedPlayback(root: HTMLElement, video: HTMLVideoElement | null) {
    // 接管时即切断旧播放历史，不能等原根下一次扫描，节点可能已经移回。
    if (video && this.recentPlayback?.video === video && this.recentPlayback.root !== root) this.recentPlayback = null;
  }

  getOrCreateContext(root: HTMLElement, videoHint?: HTMLVideoElement | null): PlayerContext {
    let record = this.players.get(root);
    if (!record || record.abortController.signal.aborted) {
      const video =
        videoHint && belongsToRoot(root, videoHint) ? videoHint : queryOwnedElement<HTMLVideoElement>(root, "video");
      this.forgetMigratedPlayback(root, video);
      const { awemeId } = this.readRootAwemeIdentity(root);
      const identityKey = computeIdentityKey(awemeId, video, root);
      const abortController = new AbortController();
      const baseRecord = {
        generation: 1,
        identityKey,
        root,
        video,
        awemeId,
        abortController,
      };
      record = {
        ...baseRecord,
        snapshot: createPlayerContextSnapshot(baseRecord, resolveControls(root)),
      };
      this.players.set(root, record);
      // Populate identity cache bound to generation 1.
      this.readRootAwemeIdentity(root, record.generation);
      this.observeRoot(root);
      this.emitRuntimeEvent("player:mounted", { context: record.snapshot });
      return record.snapshot;
    }

    const previousVideo = record.video;
    const previousControls = record.snapshot.controls;
    const previousAwemeId = record.awemeId;
    const previousIdentityKey = record.identityKey;
    const previousGeneration = record.generation;
    const previousVideoLostOwnership = previousVideo != null && !belongsToRoot(root, previousVideo);

    if (videoHint && belongsToRoot(root, videoHint)) {
      record.video = videoHint;
    } else if (!belongsToRoot(root, record.video)) {
      record.video = queryOwnedElement<HTMLVideoElement>(root, "video");
    }
    this.forgetMigratedPlayback(root, record.video);
    const controls = resolveControls(root, previousControls);

    const { awemeId: nextAwemeId } = this.readRootAwemeIdentity(root, record.generation);
    const nextIdentityKey = computeIdentityKey(nextAwemeId, record.video, root);
    const videoRebound = previousVideoLostOwnership || (previousVideo != null && record.video !== previousVideo);
    const identityChanged = nextAwemeId !== previousAwemeId || nextIdentityKey !== previousIdentityKey || videoRebound;

    if (identityChanged) {
      const previousController = record.abortController;
      const previousSignal = previousController.signal;
      record.generation++;
      record.abortController = new AbortController();
      if (this.recentPlayback?.signal === previousSignal) {
        // 同根同节点继续播放时延续优先级，暂停或迁移的节点须等待新的播放事件。
        this.recentPlayback =
          !videoRebound && this.isVideoActivelyPlaying(record.video)
            ? { root, video: record.video, signal: record.abortController.signal }
            : null;
      }
      record.awemeId = nextAwemeId;
      record.identityKey = nextIdentityKey;
      record.snapshot = createPlayerContextSnapshot(record, controls);
      this.identityCache.delete(root);
      this.readRootAwemeIdentity(root, record.generation);
      // abort 回调可重读同根。先发布新代，避免回调创建出第二个独立记录。
      const nextSignal = record.abortController.signal;
      previousController.abort();
      if (nextSignal.aborted) return record.snapshot;
      this.emitRuntimeEvent("player:identitychange", {
        context: record.snapshot,
        previousAwemeId,
        previousIdentityKey,
        previousGeneration,
      });
    } else if (record.video !== previousVideo || controls !== previousControls) {
      record.snapshot = createPlayerContextSnapshot(record, controls);
    }
    return record.snapshot;
  }

  getContextForElement($el: Element | null | undefined): PlayerContext | null {
    const lifetime = this.lifetime;
    this.pruneDisconnectedContexts();
    if (lifetime !== this.lifetime) return null;
    const root = resolvePlayerRootFromElement($el);
    if (!root) {
      return null;
    }
    return this.getOrCreateContext(root, $el?.tagName === "VIDEO" ? ($el as HTMLVideoElement) : null);
  }

  /**
   * Shared identity resolver cached by `(playerRoot, generation)` with committed Fiber
   * reference verification so counts, downloader, and parse button avoid repeated
   * Fiber tree walks on unchanged slides while reacting immediately to reuse.
   */
  resolveAwemeIdentity(
    $el: Element | null | undefined,
    registration: "create" | "existing" = "create"
  ): ResolvedAwemeIdentity {
    if (!$el) {
      return { context: null, awemeInfo: null, awemeId: undefined };
    }
    const root = resolvePlayerRootFromElement($el);
    if (!root || (registration === "existing" && !this.players.has(root))) {
      const awemeInfo =
        root && root === $el ? this.readRootAwemeIdentity(root).awemeInfo : extractAwemeInfoFromElement($el);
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

  resolveLiveControl(live: HTMLElement, controls: HTMLElement): ResolvedAwemeIdentity {
    const root = resolvePlayerRootFromElement(controls);
    const current = root && this.resolveAwemeIdentity(root);
    let context = current?.context ?? null;
    const direct = !root || (root !== live && root.contains(live));
    const singleVideo = (parent: HTMLElement) => {
      const videos = Array.from(parent.querySelectorAll("video")).filter((video) => inLive(live, video));
      return videos.length === 1 ? videos[0] : null;
    };
    if (!direct) {
      // 外层可提供作品，换代则由实际播放的视频决定。
      if (root !== live && !context?.video) {
        const video = singleVideo(root);
        if (video) context = this.getContextForElement(video);
      }
      const nearest = controls.closest<HTMLElement>(PLAYER_ROOT_SELECTOR);
      const awemeInfo = nearest && nearest !== root ? readPlayerChain(nearest, live)?.awemeInfo : current?.awemeInfo;
      if (awemeInfo) return { context, awemeInfo, awemeId: awemeInfo.awemeId };
    }
    const players = livePlayers(live, live);
    if (!direct && players.some((node) => !root.contains(node) && !node.contains(root)))
      return { context, awemeInfo: null };
    let awemeInfo = extractAwemeInfoFromElement(live);
    if (direct && !awemeInfo) {
      const leaf = singleChainLeaf(players);
      if (leaf) {
        context = this.getContextForElement(singleVideo(players[0]) ?? leaf);
        awemeInfo = readPlayerChain(leaf, live)?.awemeInfo ?? null;
      }
    }
    return { context, awemeInfo, awemeId: awemeInfo?.awemeId };
  }

  private promoteCurrent(nextContext: PlayerContext, played = false): PlayerContext | null {
    const nextRecord = this.players.get(nextContext.root);
    // 挂载、换代和清理均会同步通知外部。旧调用栈不能向新实例发布播放状态。
    if (!nextRecord || nextContext.signal.aborted || nextRecord.snapshot !== nextContext) return null;
    if (played) this.recentPlayback = { root: nextContext.root, video: nextContext.video, signal: nextContext.signal };
    const previous = this.lastDispatch;
    const { root, generation, awemeId, video, identityKey } = nextContext;
    const unchanged =
      this.currentRecord != null &&
      previous?.root === root &&
      previous.generation === generation &&
      previous.awemeId === awemeId &&
      previous.video === video;
    this.currentRecord = nextRecord;
    if (unchanged) {
      this.awemeStore?.resumePlayerPins(this.resolvePinnedAwemes);
      return nextContext;
    }
    if (previous?.awemeId && previous.awemeId !== awemeId) {
      this.previousActiveAwemeId = previous.awemeId;
    }
    this.lastDispatch = { root, generation, awemeId, video, identityKey };
    if (nextContext.awemeId) this.awemeStore?.touch(nextContext.awemeId);
    this.awemeStore?.setPinnedIds(this.resolvePinnedAwemes);

    const detail: PlayerRuntimeEventDetail = {
      context: nextContext,
      previousAwemeId: previous?.awemeId,
      previousIdentityKey: previous?.identityKey,
      previousGeneration: previous?.generation,
    };
    this.emitRuntimeEvent("player:activechange", detail);
    if (this.currentRecord !== nextRecord || nextContext.signal.aborted) return null;
    this.emitRuntimeEvent("activechange", detail);
    return nextContext;
  }

  setActiveFromVideo(video: HTMLVideoElement | null | undefined): PlayerContext | null {
    const lifetime = this.lifetime;
    this.pruneDisconnectedContexts();
    if (lifetime !== this.lifetime || !video || !video.isConnected || isPlayerPreview(video)) {
      return null;
    }
    const root = resolvePlayerRootFromElement(video) ?? video.parentElement;
    if (!root) {
      return null;
    }
    const context = this.getOrCreateContext(root, video);
    return this.promoteCurrent(context, true);
  }

  /**
   * 按优先级解析当前活动播放器：
   * 1. 抖音 `[data-e2e="feed-active-video"]` 活动标记
   * 2. 最近触发 `play` 或正在播放且连通的 `<video>`
   * 3. `IntersectionObserver` 可见占比最高的播放器容器
   * 4. 已缓存且仍连通的 `current`
   */
  resolveCurrent(): PlayerContext | null {
    const lifetime = this.lifetime;
    this.pruneDisconnectedContexts();
    if (lifetime !== this.lifetime) return this.current;

    // If a visible player video is actively playing (e.g. a modal/split-screen player above a background feed),
    // prefer it over an occluded background `[data-e2e="feed-active-video"]`.
    const recentVideo = this.recentPlayedVideo;
    const recentVideoRoot =
      recentVideo && recentVideo.isConnected
        ? (resolvePlayerRootFromElement(recentVideo) ?? recentVideo.parentElement)
        : null;
    const isRecentPlayingAndVisible =
      recentVideoRoot != null && this.isVideoActivelyPlaying(recentVideo) && this.isElementVisible(recentVideoRoot);

    if (typeof document !== "undefined") {
      const matches = Array.from(document.querySelectorAll<HTMLElement>(ACTIVE_FEED_VIDEO_SELECTOR)).filter(
        ($el) => $el && $el.isConnected
      );
      if (!matches.length) {
        const single =
          document.querySelector<HTMLElement>(ACTIVE_FEED_VIDEO_SELECTOR) ??
          this.currentRecord?.video?.closest<HTMLElement>(ACTIVE_FEED_VIDEO_SELECTOR);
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
          const $video = queryOwnedElement<HTMLVideoElement>($root, "video");
          // 空的活动外壳不能抢走内部暂停的主视频，留给下方的播放记录校验代次。
          if (
            !$video &&
            recentVideo?.paused &&
            this.currentRecord?.video === recentVideo &&
            $root.contains(recentVideo) &&
            !DouYinUtils.isVideoEmptySrc(recentVideo) &&
            this.isElementVisible(recentVideoRoot)
          )
            continue;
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
            return this.promoteCurrent(this.getOrCreateContext(recentVideoRoot, recentVideo));
          }
          return this.promoteCurrent(this.getOrCreateContext(bestRoot));
        }
      }
    }

    if (
      recentVideoRoot &&
      recentVideo &&
      !DouYinUtils.isVideoEmptySrc(recentVideo) &&
      (this.isVideoActivelyPlaying(recentVideo) || this.isElementVisible(recentVideoRoot))
    ) {
      const context = this.getOrCreateContext(recentVideoRoot, recentVideo);
      if (lifetime !== this.lifetime) return this.current;
      // 读身份可能切换代次，并使刚取出的暂停视频失去优先权。
      if (this.recentPlayback?.signal === context.signal) return this.promoteCurrent(context);
    }

    let bestRoot: HTMLElement | null = null;
    let bestRatio = 0;
    for (const [root, ratio] of this.visibleRatios.entries()) {
      if (!root.isConnected) {
        this.disposeContext(root);
        if (lifetime !== this.lifetime) return this.current;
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
    this.awemeStore?.setPinnedIds([]);
    return null;
  }

  reset() {
    this.leases.clear();
    this.detachRuntimeListeners();
  }
}

export const douYinPlayerRuntime = new DouYinPlayerRuntime();
