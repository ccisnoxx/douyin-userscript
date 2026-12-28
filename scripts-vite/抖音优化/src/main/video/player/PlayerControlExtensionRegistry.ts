/**
 * Unified player controls extension registry.
 *
 * Shares a single MutationScheduler task for `.basePlayerContainer` and
 * `[data-e2e="feed-live"]` controls roots and keeps mounted extension buttons
 * deterministically ordered by `order` without cross-feature DOM hacks.
 */
import { $$, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  douYinPlayerRuntime,
  resolvePlayerRootFromElement,
  PLAYER_CONTROLS_SELECTOR,
  PLAYER_RIGHT_GRID_SELECTOR,
  PLAYER_ROOT_SELECTOR,
  type PlayerContext,
  type PlayerRuntimeEventDetail,
} from "./DouYinPlayerRuntime";

export type PlayerControlTargetKind = "video" | "live";

export type PlayerControlMountContext = {
  controlsRoot: HTMLElement;
  playerRoot: HTMLElement | null;
  playerContext: PlayerContext | null;
  isDyPlayer: boolean;
  targetKind: PlayerControlTargetKind;
};

export type PlayerControlMountedHandle = {
  element: HTMLElement;
  /** Invoked when the owning player root switches to a new video identity. */
  onIdentityChange?: (nextContext: PlayerContext) => void;
  /** Deterministic per-instance teardown on player disposal or extension removal. */
  cleanup?: () => void;
};

export type PlayerControlExtension = {
  id: string;
  order: number;
  targetKinds?: readonly PlayerControlTargetKind[];
  /**
   * When true and `onIdentityChange` is not provided, remounts this instance
   * whenever the owning `PlayerContext` changes identity.
   */
  remountOnIdentityChange?: boolean;
  mount(context: PlayerControlMountContext): HTMLElement | PlayerControlMountedHandle | null | void;
  unmount?(): void;
};

const VIDEO_CONTROL_SELECTORS = [
  ".basePlayerContainer xg-right-grid",
  ".basePlayerContainer .douyin-player-controls-right",
];

const LIVE_CONTROL_SELECTORS = [
  '[data-e2e="feed-live"] xg-right-grid',
  '[data-e2e="feed-live"] .douyin-player-controls-right',
];

export const PLAYER_EXTENSION_SLOT_ATTR = "data-dy-extension-slot";
// 兼容旧版直接挂在控件上的按钮。内层控件有自己的插槽，不能跨根删除。
export const removeOrphanButton = (controlsRoot: HTMLElement, className: string) => {
  controlsRoot
    .querySelector(`:scope > .${className}, :scope > [${PLAYER_EXTENSION_SLOT_ATTR}="true"] > .${className}`)
    ?.remove();
};
const CONTROL_WAKE_SELECTORS = [
  PLAYER_CONTROLS_SELECTOR,
  PLAYER_ROOT_SELECTOR,
  "[" + PLAYER_EXTENSION_SLOT_ATTR + '="true"]',
];

// 每次注册都有独立身份，调用方可以重复使用同一个扩展对象。
type Registration = { extension: PlayerControlExtension };

type MountedExtensionRecord = {
  registration: Registration;
  controlsRoot: HTMLElement;
  slotElement: HTMLElement;
  playerRoot: HTMLElement | null;
  targetKind: PlayerControlTargetKind;
  element: HTMLElement;
  onIdentityChange?: (nextContext: PlayerContext) => void;
  cleanup?: () => void;
  playerSignal?: AbortSignal;
};

const extensions = new Map<string, Registration>();
const mountedByControlsRoot = new Map<HTMLElement, Map<string, MountedExtensionRecord>>();
// 同根嵌套协调共享一次挂载，尚未排序插入 DOM 的记录仍由外层持有。
const mountingRoots = new WeakMap<
  HTMLElement,
  { owner: () => void; ownsRoot: (slot?: HTMLElement) => boolean; queue: Set<Registration> }
>();
const pendingHiddenLiveGrids = new Set<HTMLElement>();
let sortedExtensionsCache: Registration[] = [];
const hasLiveExtensions = () => sortedExtensionsCache.some(({ extension }) => extension.targetKinds?.includes("live"));
let stopObserver: (() => void) | null = null;
let stopRuntimeListeners: (() => void) | null = null;
let releasePlayerRuntime: (() => void) | null = null;
let liveVisibilityObserver: IntersectionObserver | null = null;
let controlClassObserver: MutationObserver | undefined;

const createExtensionSlotElement = (controlsRoot: HTMLElement): HTMLElement => {
  const doc = controlsRoot.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  const $slot = doc ? doc.createElement("div") : null;
  if (!$slot) {
    return controlsRoot;
  }
  $slot.setAttribute(PLAYER_EXTENSION_SLOT_ATTR, "true");
  if ($slot.style) {
    $slot.style.display = "contents";
  }
  return $slot;
};

const ensureExtensionSlot = (controlsRoot: HTMLElement): HTMLElement => {
  // 嵌套控件的插槽可能排在本根插槽前面。
  for (const child of controlsRoot.children) {
    if (child.getAttribute(PLAYER_EXTENSION_SLOT_ATTR) === "true") return child as HTMLElement;
  }
  const $slot = createExtensionSlotElement(controlsRoot);
  if ($slot !== controlsRoot) {
    if (typeof controlsRoot.prepend === "function") {
      controlsRoot.prepend($slot);
    } else if (typeof controlsRoot.insertBefore === "function") {
      controlsRoot.insertBefore($slot, controlsRoot.firstElementChild ?? null);
    } else {
      controlsRoot.appendChild($slot);
    }
  }
  return $slot;
};

const removeExtensionSlotIfEmpty = (controlsRoot: HTMLElement, $slot?: HTMLElement) => {
  if (!$slot || $slot === controlsRoot || $slot.children.length) return;
  const owner = $slot.parentElement;
  if (!owner || mountingRoots.get(owner)?.ownsRoot($slot)) return;
  const records = mountedByControlsRoot.get(owner);
  if (records) {
    for (const record of records.values()) if (record.slotElement === $slot) return;
  }
  $slot.remove();
};

const orderElementsInContainer = (container: HTMLElement, elements: HTMLElement[]) => {
  let previous: HTMLElement | null = null;
  for (let index = 0; index < elements.length; index++) {
    const $el = elements[index];
    if (previous == null) {
      if (container.firstElementChild !== $el) {
        if (typeof container.prepend === "function") {
          container.prepend($el);
        } else if (typeof container.insertBefore === "function") {
          container.insertBefore($el, container.firstElementChild ?? null);
        } else {
          container.appendChild($el);
        }
      }
    } else if (previous.nextElementSibling !== $el) {
      if (typeof previous.after === "function") {
        previous.after($el);
      } else if (typeof container.insertBefore === "function") {
        container.insertBefore($el, previous.nextElementSibling ?? null);
      } else {
        container.appendChild($el);
      }
    }
    previous = $el;
  }
};

const isMountedHandle = (value: unknown): value is PlayerControlMountedHandle => {
  return (
    typeof value === "object" &&
    value != null &&
    "element" in value &&
    typeof (value as PlayerControlMountedHandle).element === "object" &&
    (value as PlayerControlMountedHandle).element != null
  );
};

const cleanupMountedRecord = (record: MountedExtensionRecord) => {
  try {
    record.cleanup?.();
  } catch (error) {
    log.error(
      `[PlayerControlExtensionRegistry] extension "${record.registration.extension.id}" instance cleanup failed`,
      error
    );
  }
  if (record.element.parentElement === record.slotElement || record.element.parentElement === record.controlsRoot) {
    // cleanup 可以连同整槽一起交给另一根，按回调返回后的真实归属保护接管者。
    const owner =
      record.element.parentElement === record.controlsRoot ? record.controlsRoot : record.slotElement.parentElement;
    const records = owner && mountedByControlsRoot.get(owner);
    if (records) {
      for (const current of records.values()) if (current.element === record.element) return;
    }
    try {
      record.element.remove();
    } catch (error) {
      log.error(
        `[PlayerControlExtensionRegistry] extension "${record.registration.extension.id}" element removal failed`,
        error
      );
    }
  }
};

const cleanupMountedRoot = (controlsRoot: HTMLElement) => {
  const records = mountedByControlsRoot.get(controlsRoot);
  if (!records) return;
  mountedByControlsRoot.delete(controlsRoot);
  const detached = Array.from(records.values());
  // 清理回调也能同步触发换代，进行中的旧通知不得继续遍历。
  records.clear();
  for (const record of detached) cleanupMountedRecord(record);
  removeExtensionSlotIfEmpty(controlsRoot, detached[0]?.slotElement);
};

// 先从所有根移交旧实例。cleanup 内重新注册或重新协调不能改变本次清理对象。
const cleanupInstances = (matches: (record: MountedExtensionRecord) => boolean) => {
  const detached: MountedExtensionRecord[] = [];
  for (const [root, records] of mountedByControlsRoot) {
    for (const [id, record] of records) {
      if (!matches(record)) continue;
      records.delete(id);
      detached.push(record);
    }
    if (!records.size && !mountingRoots.get(root)?.ownsRoot()) mountedByControlsRoot.delete(root);
  }
  for (const record of detached) {
    cleanupMountedRecord(record);
    removeExtensionSlotIfEmpty(record.controlsRoot, record.slotElement);
  }
};

export const controlKind = (root: HTMLElement): PlayerControlTargetKind | undefined => {
  if (!root.matches(PLAYER_RIGHT_GRID_SELECTOR)) return;
  if (root.closest('[data-e2e="feed-live"]')) return "live";
  if (root.closest(".basePlayerContainer")) return "video";
};

// 同一个控件根可以在视频和直播之间移动，即使没有注册直播扩展也要清理视频实例。
const pruneInvalidMountedRoots = () => {
  douYinPlayerRuntime.pruneDisconnectedContexts(true);
  cleanupInstances((record) => {
    const { controlsRoot, element, slotElement, targetKind } = record;
    if (mountingRoots.get(controlsRoot)?.ownsRoot()) return false;
    return (
      !controlsRoot.isConnected ||
      !element.isConnected ||
      (slotElement !== controlsRoot && slotElement.parentElement !== controlsRoot) ||
      (element.parentElement !== slotElement && element.parentElement !== controlsRoot) ||
      controlKind(controlsRoot) !== targetKind
    );
  });
};

const matchesPlayerRoot = (controlsRoot: HTMLElement, playerRoot: HTMLElement | null, targetRoot: HTMLElement) => {
  const owner = resolvePlayerRootFromElement(controlsRoot);
  if (owner) return owner === targetRoot;
  if (playerRoot === targetRoot) {
    return true;
  }
  if (typeof targetRoot.contains === "function" && targetRoot.contains(controlsRoot)) {
    return true;
  }
  if (playerRoot && typeof targetRoot.contains === "function" && targetRoot.contains(playerRoot)) {
    return true;
  }
  return false;
};

const handlePlayerIdentityChange = (context: PlayerContext) => {
  const rootsToRemount: { controlsRoot: HTMLElement; targetKind: PlayerControlTargetKind }[] = [];
  mountedByControlsRoot.forEach((records, controlsRoot) => {
    if (!controlsRoot.isConnected) {
      cleanupMountedRoot(controlsRoot);
      return;
    }
    let needsRemount = false;
    let remountKind: PlayerControlTargetKind = "video";
    records.forEach((record, extensionId) => {
      // 前一个扩展可能同步派发更晚的换代。
      if (context.signal.aborted) return;
      if (!matchesPlayerRoot(controlsRoot, record.playerRoot, context.root)) {
        return;
      }
      if (record.playerSignal === context.signal) {
        return;
      }
      if (record.onIdentityChange) {
        try {
          record.playerSignal = context.signal;
          record.onIdentityChange(context);
        } catch (error) {
          log.error(
            `[PlayerControlExtensionRegistry] extension "${record.registration.extension.id}" onIdentityChange failed; remounting`,
            error
          );
          if (records.get(extensionId) !== record || context.signal.aborted) return;
          records.delete(extensionId);
          cleanupMountedRecord(record);
          removeExtensionSlotIfEmpty(controlsRoot, record.slotElement);
          needsRemount = true;
          remountKind = record.targetKind;
        }
        return;
      }
      if (record.registration.extension.remountOnIdentityChange) {
        records.delete(extensionId);
        cleanupMountedRecord(record);
        removeExtensionSlotIfEmpty(controlsRoot, record.slotElement);
        needsRemount = true;
        remountKind = record.targetKind;
        return;
      }
      record.playerSignal = context.signal;
    });
    if (records.size === 0 && mountedByControlsRoot.get(controlsRoot) === records) {
      mountedByControlsRoot.delete(controlsRoot);
    }
    if (needsRemount) {
      rootsToRemount.push({ controlsRoot, targetKind: remountKind });
    }
  });

  for (let index = 0; index < rootsToRemount.length; index++) {
    const item = rootsToRemount[index];
    mountExtensionsOnRoot(item.controlsRoot, item.targetKind);
  }
};

const handlePlayerDisposed = (context: PlayerContext) => {
  // 旧代 abort 期间可能已重新挂载同根，代次数字可能同为 1，按信号交接控件。
  const replacement = douYinPlayerRuntime.instances.get(context.root);
  if (replacement) return handlePlayerIdentityChange(replacement);
  cleanupInstances(
    (record) =>
      !record.controlsRoot.isConnected || matchesPlayerRoot(record.controlsRoot, record.playerRoot, context.root)
  );
};

const ensureRuntimeListenersActive = () => {
  if (!releasePlayerRuntime) {
    releasePlayerRuntime = douYinPlayerRuntime.acquire();
  }
  if (stopRuntimeListeners) {
    return;
  }
  const onIdentityChange = (event: Event) => {
    const detail = (event as CustomEvent<PlayerRuntimeEventDetail>).detail;
    if (detail?.context) {
      handlePlayerIdentityChange(detail.context);
    }
  };
  const onDisposed = (event: Event) => {
    const detail = (event as CustomEvent<PlayerRuntimeEventDetail>).detail;
    if (detail?.context) {
      handlePlayerDisposed(detail.context);
    }
  };
  douYinPlayerRuntime.addEventListener("player:identitychange", onIdentityChange);
  douYinPlayerRuntime.addEventListener("player:disposed", onDisposed);
  stopRuntimeListeners = () => {
    douYinPlayerRuntime.removeEventListener("player:identitychange", onIdentityChange);
    douYinPlayerRuntime.removeEventListener("player:disposed", onDisposed);
  };
};

const stopAllRuntimeListeners = () => {
  stopRuntimeListeners?.();
  stopRuntimeListeners = null;
  const release = releasePlayerRuntime;
  releasePlayerRuntime = null;
  release?.();
};

const clearPendingHiddenLiveGrids = () => {
  pendingHiddenLiveGrids.clear();
  liveVisibilityObserver?.disconnect();
  liveVisibilityObserver = null;
};

const forgetHiddenGrid = (grid: HTMLElement) => {
  if (!pendingHiddenLiveGrids.delete(grid)) return;
  liveVisibilityObserver?.unobserve(grid);
  if (!pendingHiddenLiveGrids.size) clearPendingHiddenLiveGrids();
};

const pruneHiddenLiveGrids = () => {
  pendingHiddenLiveGrids.forEach((grid) => {
    if (!grid.isConnected || controlKind(grid) !== "live") forgetHiddenGrid(grid);
  });
};

const ensureLiveVisibilityObserver = () => {
  if (liveVisibilityObserver || typeof IntersectionObserver === "undefined") return liveVisibilityObserver;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      // disconnect 不会撤回已经排队的回调，且上一次 mount 也可能同步换代。
      if (observer !== liveVisibilityObserver) return;
      const grid = entry.target as HTMLElement;
      if (!pendingHiddenLiveGrids.has(grid)) continue;
      if (!grid.isConnected || controlKind(grid) !== "live") {
        forgetHiddenGrid(grid);
      } else if (entry.isIntersecting && !DouYinRouter.isLive() && hasLiveExtensions()) {
        mountExtensionsOnRoot(grid, "live");
      }
    }
  });
  liveVisibilityObserver = observer;
  return observer;
};

const refreshExtensionCache = () => {
  sortedExtensionsCache = Array.from(extensions.values()).sort((a, b) => a.extension.order - b.extension.order);
  if (!hasLiveExtensions()) {
    clearPendingHiddenLiveGrids();
  }
};

const mountExtensionsOnRoot = (
  controlsRoot: HTMLElement,
  targetKind: PlayerControlTargetKind,
  retryOnMove = true
): number => {
  if (!controlsRoot.isConnected) {
    forgetHiddenGrid(controlsRoot);
    cleanupMountedRoot(controlsRoot);
    return 0;
  }
  const owner = releasePlayerRuntime;
  if (!owner || (targetKind === "live" && !hasLiveExtensions()) || controlKind(controlsRoot) !== targetKind) return 0;
  const isDyPlayer = controlsRoot.classList.contains("douyin-player-controls-right");
  const currentRoot = () =>
    controlsRoot.closest<HTMLElement>(targetKind === "live" ? '[data-e2e="feed-live"]' : ".basePlayerContainer");
  const playerRoot = currentRoot();
  if (isDyPlayer && playerRoot)
    controlClassObserver?.observe(playerRoot, { subtree: true, attributeFilter: ["class"] });
  if (targetKind === "live" && !utils.isVisible(controlsRoot, false)) {
    if (!pendingHiddenLiveGrids.has(controlsRoot)) {
      pendingHiddenLiveGrids.add(controlsRoot);
      ensureLiveVisibilityObserver()?.observe(controlsRoot);
    }
    return 0;
  }
  forgetHiddenGrid(controlsRoot);

  const pending = mountingRoots.get(controlsRoot);
  if (pending?.owner === owner) {
    for (const entry of sortedExtensionsCache) pending.queue.add(entry);
    return 0;
  }
  // 无直接归属的直播控件不能绑定到容器下任意一个并列播放器。
  const playerContext = douYinPlayerRuntime.getContextForElement(controlsRoot);
  if (owner !== releasePlayerRuntime || playerContext?.signal.aborted) return 0;
  const playerSignal = playerContext?.signal;
  // 整个 feed-live 可以连同控件一起被移动，直播容器不变时也要校验外层播放器。
  const samePlayer = () =>
    currentRoot() === playerRoot &&
    (targetKind !== "live" || resolvePlayerRootFromElement(controlsRoot) === (playerContext?.root ?? null));

  const context: PlayerControlMountContext = {
    controlsRoot,
    playerRoot,
    playerContext,
    isDyPlayer,
    targetKind,
  };

  let rootRecords = mountedByControlsRoot.get(controlsRoot);
  if (!rootRecords) {
    rootRecords = new Map<string, MountedExtensionRecord>();
    mountedByControlsRoot.set(controlsRoot, rootRecords);
  }

  // 缺少适用扩展或挂载返回空时，不能用插删空插槽唤醒自己的扫描。
  let slotElement = rootRecords.values().next().value?.slotElement;
  if (slotElement && slotElement.parentElement !== controlsRoot) slotElement = ensureExtensionSlot(controlsRoot);
  const ownsRoot = (slot?: HTMLElement) =>
    (!slot || slotElement === slot) &&
    releasePlayerRuntime === owner &&
    !playerSignal?.aborted &&
    mountedByControlsRoot.get(controlsRoot) === rootRecords &&
    controlsRoot.isConnected &&
    controlKind(controlsRoot) === targetKind &&
    samePlayer() &&
    (!slotElement || slotElement === controlsRoot || slotElement.parentElement === controlsRoot);
  const queue = new Set(sortedExtensionsCache);
  mountingRoots.set(controlsRoot, { owner, ownsRoot, queue });
  try {
    for (const registration of queue) {
      if (!ownsRoot()) break;
      const ext = registration.extension;
      if (extensions.get(ext.id) !== registration || !(ext.targetKinds ?? ["video"]).includes(targetKind)) continue;

      const record = rootRecords.get(ext.id);
      if (record) {
        if (
          record.registration === registration &&
          record.targetKind === targetKind &&
          record.element.isConnected &&
          (record.element.parentElement === slotElement || record.element.parentElement === controlsRoot)
        ) {
          slotElement ??= ensureExtensionSlot(controlsRoot);
          record.slotElement = slotElement;
          record.playerRoot = playerRoot;
          if (!playerContext || record.playerSignal === playerSignal) continue;
          if (record.onIdentityChange || !ext.remountOnIdentityChange) {
            try {
              record.playerSignal = playerSignal;
              record.onIdentityChange?.(playerContext);
              continue;
            } catch (error) {
              log.error(
                `[PlayerControlExtensionRegistry] extension "${ext.id}" onIdentityChange failed; remounting`,
                error
              );
              if (rootRecords.get(ext.id) !== record || !ownsRoot()) continue;
            }
          }
        }
        rootRecords.delete(ext.id);
        cleanupMountedRecord(record);
        if (!ownsRoot() || extensions.get(ext.id) !== registration || rootRecords.has(ext.id)) continue;
      }

      try {
        const mounted = ext.mount(context);
        if (!mounted) continue;
        const handle = isMountedHandle(mounted) ? mounted : { element: mounted };
        const next: MountedExtensionRecord = {
          registration,
          controlsRoot,
          slotElement: slotElement ?? controlsRoot,
          playerRoot,
          targetKind,
          playerSignal,
          element: handle.element,
          onIdentityChange: handle.onIdentityChange,
          cleanup: handle.cleanup,
        };
        // mount 可以同步注销、换代或递归协调。返回的句柄仍由本次调用负责收尾。
        if (!ownsRoot() || extensions.get(ext.id) !== registration || rootRecords.has(ext.id)) {
          cleanupMountedRecord(next);
          continue;
        }
        slotElement ??= ensureExtensionSlot(controlsRoot);
        next.slotElement = slotElement;
        rootRecords.set(ext.id, next);
      } catch (error) {
        log.error(`[PlayerControlExtensionRegistry] extension "${ext.id}" mount failed`, error);
      }
    }
  } finally {
    mountingRoots.delete(controlsRoot);
  }

  if (!rootRecords.size || !slotElement || !ownsRoot()) {
    if (!rootRecords.size && mountedByControlsRoot.get(controlsRoot) === rootRecords)
      mountedByControlsRoot.delete(controlsRoot);
    removeExtensionSlotIfEmpty(controlsRoot, slotElement);
    // 旧挂载返回后再协调新根，避免在扩展回调内递归挂载或重新创建已销毁的播放器。
    const kind = controlKind(controlsRoot);
    const replaced = playerContext && playerSignal?.aborted && douYinPlayerRuntime.instances.has(playerContext.root);
    if (
      retryOnMove &&
      owner === releasePlayerRuntime &&
      controlsRoot.isConnected &&
      kind &&
      (kind !== targetKind || !samePlayer() || replaced)
    )
      return mountExtensionsOnRoot(controlsRoot, kind, false);
    return 0;
  }

  // 前一个回调可能释放了本轮早先处理的实例，只对当前仍然登记的元素排序。
  const mountedElements: HTMLElement[] = [];
  for (const { extension } of sortedExtensionsCache) {
    const record = rootRecords.get(extension.id);
    if (record) mountedElements.push(record.element);
  }
  orderElementsInContainer(slotElement, mountedElements);
  return mountedElements.length;
};

const scanControlExtensions = (batch: DouYinMutationBatch) => {
  let candidateCount = 0;
  let mountedCount = 0;
  DouYinPerformance.measure(
    "player.controlExtensions.scan",
    () => {
      const videoRightGrids = DouYinMutationScheduler.collectElements<HTMLElement>(batch, VIDEO_CONTROL_SELECTORS);
      const liveRightGrids = hasLiveExtensions()
        ? DouYinMutationScheduler.collectElements<HTMLElement>(batch, LIVE_CONTROL_SELECTORS)
        : [];
      // 空播放器移除需要唤醒扫描。播放器内部普通内容变化不需要遍历所有登记记录。
      if (!batch.isFullScan && !videoRightGrids.length && !liveRightGrids.length && !batch.mayHaveRemoval) return;
      pruneHiddenLiveGrids();
      pruneInvalidMountedRoots();
      if (DouYinRouter.isLive() || sortedExtensionsCache.length === 0) return;
      for (let index = 0; index < videoRightGrids.length; index++) {
        const $grid = videoRightGrids[index];
        if ($grid.closest('[data-e2e="feed-live"]')) {
          continue;
        }
        mountedCount += mountExtensionsOnRoot($grid, "video");
      }
      candidateCount += videoRightGrids.length;

      if (hasLiveExtensions()) {
        const processedLiveGrids = new Set<HTMLElement>();
        if (pendingHiddenLiveGrids.size > 0) {
          Array.from(pendingHiddenLiveGrids).forEach(($grid) => {
            processedLiveGrids.add($grid);
            mountedCount += mountExtensionsOnRoot($grid, "live");
          });
        }
        for (let index = 0; index < liveRightGrids.length; index++) {
          const $grid = liveRightGrids[index];
          if (processedLiveGrids.has($grid)) {
            continue;
          }
          processedLiveGrids.add($grid);
          mountedCount += mountExtensionsOnRoot($grid, "live");
        }
        candidateCount += liveRightGrids.length;
      }
    },
    () => ({
      pathname: window.location.pathname,
      extensionCount: sortedExtensionsCache.length,
      candidateCount,
      mountedCount,
      isFullScan: batch.isFullScan,
    })
  );
};

const reconcileMountedRootsNow = () => {
  pruneHiddenLiveGrids();
  pruneInvalidMountedRoots();
  if (typeof document === "undefined" || DouYinRouter.isLive() || sortedExtensionsCache.length === 0) {
    return;
  }
  const videoRoots = Array.from($$<HTMLElement>(VIDEO_CONTROL_SELECTORS.join(", ")));
  for (let index = 0; index < videoRoots.length; index++) {
    const $grid = videoRoots[index];
    if ($grid.closest('[data-e2e="feed-live"]')) {
      continue;
    }
    mountExtensionsOnRoot($grid, "video");
  }
  if (hasLiveExtensions()) {
    const liveRoots = Array.from($$<HTMLElement>(LIVE_CONTROL_SELECTORS.join(", ")));
    for (let index = 0; index < liveRoots.length; index++) {
      mountExtensionsOnRoot(liveRoots[index], "live");
    }
  }
};

const ensureObserverActive = () => {
  if (stopObserver || typeof document === "undefined") {
    return;
  }
  // 新版控件可能只在已有节点间转移 class。观察已发现的播放器，避免全页属性监听。
  if (typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver((records) => {
      if (observer !== controlClassObserver || DouYinRouter.isLive()) return;
      const grids = new Set<HTMLElement>();
      for (const { target } of records) {
        const grid = target as HTMLElement;
        if (
          grid.matches(PLAYER_RIGHT_GRID_SELECTOR) !==
          (mountedByControlsRoot.has(grid) || pendingHiddenLiveGrids.has(grid))
        )
          grids.add(grid);
      }
      if (!grids.size) return;
      pruneHiddenLiveGrids();
      pruneInvalidMountedRoots();
      for (const grid of grids) {
        const kind = controlKind(grid);
        if (kind && observer === controlClassObserver) mountExtensionsOnRoot(grid, kind);
      }
    });
    controlClassObserver = observer;
  }
  const stopScan = DouYinMutationScheduler.register({
    id: "player.controlExtensions",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    // 控件和空播放器可能分批移除，后者已没有可用于唤醒的控件或插槽。
    wakeSelectors: CONTROL_WAKE_SELECTORS,
    removalSelector: CONTROL_WAKE_SELECTORS.join(", "),
    immediate: true,
    minIntervalMs: 100,
    priority: "idle",
    run: scanControlExtensions,
    meta: () => ({
      pathname: window.location.pathname,
      extensionCount: sortedExtensionsCache.length,
    }),
  });
  stopObserver = () => {
    controlClassObserver?.disconnect();
    controlClassObserver = undefined;
    stopScan();
  };
};

export const PlayerControlExtensionRegistry = {
  register(extension: PlayerControlExtension): () => void {
    const previous = extensions.get(extension.id);
    const registration = { extension };
    const hadObserver = stopObserver != null;
    extensions.set(extension.id, registration);
    refreshExtensionCache();
    if (previous) {
      const existing = previous.extension;
      cleanupInstances((record) => record.registration === previous);
      try {
        existing.unmount?.();
      } catch (error) {
        log.error(`[PlayerControlExtensionRegistry] extension "${existing.id}" unmount failed`, error);
      }
    }
    if (extensions.get(extension.id) !== registration) return () => {};
    ensureRuntimeListenersActive();
    ensureObserverActive();
    if (hadObserver) {
      reconcileMountedRootsNow();
    }

    let cleaned = false;
    return () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      const current = extensions.get(extension.id);
      if (current === registration) {
        extensions.delete(extension.id);
        refreshExtensionCache();
        cleanupInstances((record) => record.registration === registration);
        try {
          extension.unmount?.();
        } catch (error) {
          log.error(`[PlayerControlExtensionRegistry] extension "${extension.id}" unmount failed`, error);
        }
      }
      if (extensions.size === 0) {
        stopObserver?.();
        stopObserver = null;
        clearPendingHiddenLiveGrids();
        stopAllRuntimeListeners();
      }
    };
  },
  reconcileNow() {
    reconcileMountedRootsNow();
  },
  getRegisteredIds() {
    return sortedExtensionsCache.map(({ extension }) => extension.id);
  },
  getMountedInstanceCount(extensionId?: string): number {
    let count = 0;
    mountedByControlsRoot.forEach((records) => {
      if (extensionId) {
        if (records.has(extensionId)) {
          count++;
        }
      } else {
        count += records.size;
      }
    });
    return count;
  },
  clearAll() {
    const list = Array.from(extensions.values());
    extensions.clear();
    refreshExtensionCache();
    cleanupInstances(() => true);
    list.forEach(({ extension: ext }) => {
      try {
        ext.unmount?.();
      } catch (error) {
        log.error(`[PlayerControlExtensionRegistry] extension "${ext.id}" unmount failed`, error);
      }
    });
    if (extensions.size === 0) {
      stopObserver?.();
      stopObserver = null;
      clearPendingHiddenLiveGrids();
      stopAllRuntimeListeners();
    }
  },
};
