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
import { douYinPlayerRuntime, type PlayerContext, type PlayerRuntimeEventDetail } from "./DouYinPlayerRuntime";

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

const CONTROL_WAKE_SELECTORS = [
  ".basePlayerContainer xg-right-grid",
  '[data-e2e="feed-live"] xg-right-grid',
  ".douyin-player-controls-right",
];

export const PLAYER_EXTENSION_SLOT_ATTR = "data-dy-extension-slot";

type MountedExtensionRecord = {
  extension: PlayerControlExtension;
  controlsRoot: HTMLElement;
  slotElement: HTMLElement;
  playerRoot: HTMLElement | null;
  targetKind: PlayerControlTargetKind;
  element: HTMLElement;
  onIdentityChange?: (nextContext: PlayerContext) => void;
  cleanup?: () => void;
  generation: number;
};

const extensions = new Map<string, PlayerControlExtension>();
const mountedByControlsRoot = new Map<HTMLElement, Map<string, MountedExtensionRecord>>();
const slotByControlsRoot = new Map<HTMLElement, HTMLElement>();
const pendingHiddenLiveGrids = new Set<HTMLElement>();
let sortedExtensionsCache: PlayerControlExtension[] = [];
let hasLiveExtensionCache = false;
let stopObserver: (() => void) | null = null;
let stopRuntimeListeners: (() => void) | null = null;
let releasePlayerRuntime: (() => void) | null = null;
let liveVisibilityObserver: IntersectionObserver | null = null;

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
  const existing = slotByControlsRoot.get(controlsRoot);
  if (existing && existing.isConnected && existing.parentElement === controlsRoot) {
    return existing;
  }
  const queried =
    typeof controlsRoot.querySelector === "function"
      ? controlsRoot.querySelector<HTMLElement>(`[${PLAYER_EXTENSION_SLOT_ATTR}="true"]`)
      : null;
  if (queried && queried.parentElement === controlsRoot) {
    slotByControlsRoot.set(controlsRoot, queried);
    return queried;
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
    slotByControlsRoot.set(controlsRoot, $slot);
  }
  return $slot;
};

const removeExtensionSlotIfEmpty = (controlsRoot: HTMLElement) => {
  const $slot = slotByControlsRoot.get(controlsRoot);
  if (!$slot) {
    return;
  }
  const records = mountedByControlsRoot.get(controlsRoot);
  if (records && records.size > 0) {
    return;
  }
  slotByControlsRoot.delete(controlsRoot);
  if ($slot !== controlsRoot && $slot.parentElement === controlsRoot) {
    try {
      $slot.remove();
    } catch {
      // ignore
    }
  }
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
    log.error(`[PlayerControlExtensionRegistry] extension "${record.extension.id}" instance cleanup failed`, error);
  } finally {
    if (record.element.parentElement === record.slotElement || record.element.parentElement === record.controlsRoot) {
      try {
        record.element.remove();
      } catch (error) {
        log.error(`[PlayerControlExtensionRegistry] extension "${record.extension.id}" element removal failed`, error);
      }
    }
  }
};

const cleanupMountedRoot = (controlsRoot: HTMLElement) => {
  const records = mountedByControlsRoot.get(controlsRoot);
  if (!records) {
    removeExtensionSlotIfEmpty(controlsRoot);
    return;
  }
  mountedByControlsRoot.delete(controlsRoot);
  records.forEach((record) => {
    cleanupMountedRecord(record);
  });
  removeExtensionSlotIfEmpty(controlsRoot);
};

const cleanupMountedInstancesForExtension = (extensionId: string) => {
  mountedByControlsRoot.forEach((records, controlsRoot) => {
    const record = records.get(extensionId);
    if (!record) {
      return;
    }
    records.delete(extensionId);
    cleanupMountedRecord(record);
    if (records.size === 0) {
      mountedByControlsRoot.delete(controlsRoot);
      removeExtensionSlotIfEmpty(controlsRoot);
    }
  });
};

const pruneDisconnectedMountedRoots = () => {
  if (mountedByControlsRoot.size === 0) {
    return;
  }
  mountedByControlsRoot.forEach((records, controlsRoot) => {
    if (!controlsRoot.isConnected) {
      mountedByControlsRoot.delete(controlsRoot);
      records.forEach((record) => {
        cleanupMountedRecord(record);
      });
      removeExtensionSlotIfEmpty(controlsRoot);
      return;
    }
    records.forEach((record, extensionId) => {
      const inExpectedContainer =
        record.element.parentElement === record.slotElement || record.element.parentElement === controlsRoot;
      if (!record.element.isConnected || !inExpectedContainer) {
        records.delete(extensionId);
        cleanupMountedRecord(record);
      }
    });
    if (records.size === 0) {
      mountedByControlsRoot.delete(controlsRoot);
      removeExtensionSlotIfEmpty(controlsRoot);
    }
  });
};

const matchesPlayerRoot = (controlsRoot: HTMLElement, playerRoot: HTMLElement | null, targetRoot: HTMLElement) => {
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
      if (!matchesPlayerRoot(controlsRoot, record.playerRoot, context.root)) {
        return;
      }
      if (record.generation === context.generation) {
        return;
      }
      if (record.onIdentityChange) {
        try {
          record.onIdentityChange(context);
          record.generation = context.generation;
        } catch (error) {
          log.error(
            `[PlayerControlExtensionRegistry] extension "${record.extension.id}" onIdentityChange failed; remounting`,
            error
          );
          records.delete(extensionId);
          cleanupMountedRecord(record);
          needsRemount = true;
          remountKind = record.targetKind;
        }
        return;
      }
      if (record.extension.remountOnIdentityChange) {
        records.delete(extensionId);
        cleanupMountedRecord(record);
        needsRemount = true;
        remountKind = record.targetKind;
        return;
      }
      record.generation = context.generation;
    });
    if (records.size === 0) {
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
  const rootsToCleanup: HTMLElement[] = [];
  mountedByControlsRoot.forEach((records, controlsRoot) => {
    if (!controlsRoot.isConnected) {
      rootsToCleanup.push(controlsRoot);
      return;
    }
    for (const record of records.values()) {
      if (matchesPlayerRoot(controlsRoot, record.playerRoot, context.root)) {
        rootsToCleanup.push(controlsRoot);
        break;
      }
    }
  });
  for (let index = 0; index < rootsToCleanup.length; index++) {
    cleanupMountedRoot(rootsToCleanup[index]);
  }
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
  releasePlayerRuntime?.();
  releasePlayerRuntime = null;
};

const clearPendingHiddenLiveGrids = () => {
  pendingHiddenLiveGrids.clear();
  liveVisibilityObserver?.disconnect();
  liveVisibilityObserver = null;
};

const pruneDisconnectedHiddenLiveGrids = () => {
  if (pendingHiddenLiveGrids.size === 0) {
    return;
  }
  pendingHiddenLiveGrids.forEach(($grid) => {
    if (!$grid.isConnected) {
      pendingHiddenLiveGrids.delete($grid);
      liveVisibilityObserver?.unobserve($grid);
    }
  });
  if (pendingHiddenLiveGrids.size === 0 && liveVisibilityObserver) {
    liveVisibilityObserver.disconnect();
    liveVisibilityObserver = null;
  }
};

const ensureLiveVisibilityObserver = () => {
  if (liveVisibilityObserver || typeof IntersectionObserver === "undefined") {
    return liveVisibilityObserver;
  }
  liveVisibilityObserver = new IntersectionObserver((entries) => {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      const $grid = entry.target as HTMLElement;
      if (!$grid.isConnected) {
        pendingHiddenLiveGrids.delete($grid);
        liveVisibilityObserver?.unobserve($grid);
        continue;
      }
      if (entry.isIntersecting && !DouYinRouter.isLive() && hasLiveExtensionCache) {
        mountExtensionsOnRoot($grid, "live");
      }
    }
    if (pendingHiddenLiveGrids.size === 0 && liveVisibilityObserver) {
      liveVisibilityObserver.disconnect();
      liveVisibilityObserver = null;
    }
  });
  return liveVisibilityObserver;
};

const refreshExtensionCache = () => {
  sortedExtensionsCache = Array.from(extensions.values()).sort((a, b) => a.order - b.order);
  hasLiveExtensionCache = sortedExtensionsCache.some((ext) => (ext.targetKinds ?? ["video"]).includes("live"));
  if (!hasLiveExtensionCache) {
    clearPendingHiddenLiveGrids();
  }
};

const mountExtensionsOnRoot = (controlsRoot: HTMLElement, targetKind: PlayerControlTargetKind): number => {
  if (!controlsRoot.isConnected) {
    pendingHiddenLiveGrids.delete(controlsRoot);
    liveVisibilityObserver?.unobserve(controlsRoot);
    cleanupMountedRoot(controlsRoot);
    return 0;
  }
  if (targetKind === "live" && !utils.isVisible(controlsRoot, false)) {
    if (!pendingHiddenLiveGrids.has(controlsRoot)) {
      pendingHiddenLiveGrids.add(controlsRoot);
      ensureLiveVisibilityObserver()?.observe(controlsRoot);
    }
    return 0;
  }
  if (pendingHiddenLiveGrids.delete(controlsRoot)) {
    liveVisibilityObserver?.unobserve(controlsRoot);
  }

  const isDyPlayer = controlsRoot.classList.contains("douyin-player-controls-right");
  const playerRoot =
    targetKind === "live"
      ? controlsRoot.closest<HTMLElement>('[data-e2e="feed-live"]')
      : controlsRoot.closest<HTMLElement>(".basePlayerContainer");
  const playerContext =
    douYinPlayerRuntime.getContextForElement(controlsRoot) ??
    (playerRoot ? douYinPlayerRuntime.getContextForElement(playerRoot) : null);
  const currentGeneration = playerContext?.generation ?? 0;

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

  const slotElement = ensureExtensionSlot(controlsRoot);
  const mountedElements: HTMLElement[] = [];
  for (let index = 0; index < sortedExtensionsCache.length; index++) {
    const ext = sortedExtensionsCache[index];
    const targetKinds = ext.targetKinds ?? ["video"];
    if (!targetKinds.includes(targetKind)) {
      continue;
    }

    const existingRecord = rootRecords.get(ext.id);
    if (
      existingRecord &&
      existingRecord.extension === ext &&
      existingRecord.targetKind === targetKind &&
      existingRecord.element.isConnected &&
      (existingRecord.element.parentElement === slotElement || existingRecord.element.parentElement === controlsRoot)
    ) {
      existingRecord.slotElement = slotElement;
      if (playerContext && existingRecord.generation !== currentGeneration) {
        if (existingRecord.onIdentityChange) {
          try {
            existingRecord.onIdentityChange(playerContext);
            existingRecord.generation = currentGeneration;
            mountedElements.push(existingRecord.element);
            continue;
          } catch (error) {
            log.error(
              `[PlayerControlExtensionRegistry] extension "${ext.id}" onIdentityChange failed; remounting`,
              error
            );
            rootRecords.delete(ext.id);
            cleanupMountedRecord(existingRecord);
          }
        } else if (ext.remountOnIdentityChange) {
          rootRecords.delete(ext.id);
          cleanupMountedRecord(existingRecord);
        } else {
          existingRecord.generation = currentGeneration;
          mountedElements.push(existingRecord.element);
          continue;
        }
      } else {
        mountedElements.push(existingRecord.element);
        continue;
      }
    } else if (existingRecord) {
      rootRecords.delete(ext.id);
      cleanupMountedRecord(existingRecord);
    }

    try {
      const mounted = ext.mount(context);
      if (mounted) {
        if (isMountedHandle(mounted)) {
          rootRecords.set(ext.id, {
            extension: ext,
            controlsRoot,
            slotElement,
            playerRoot,
            targetKind,
            element: mounted.element,
            onIdentityChange: mounted.onIdentityChange,
            cleanup: mounted.cleanup,
            generation: currentGeneration,
          });
          mountedElements.push(mounted.element);
        } else {
          rootRecords.set(ext.id, {
            extension: ext,
            controlsRoot,
            slotElement,
            playerRoot,
            targetKind,
            element: mounted,
            generation: currentGeneration,
          });
          mountedElements.push(mounted);
        }
      }
    } catch (error) {
      log.error(`[PlayerControlExtensionRegistry] extension "${ext.id}" mount failed`, error);
    }
  }

  if (rootRecords.size === 0) {
    mountedByControlsRoot.delete(controlsRoot);
    removeExtensionSlotIfEmpty(controlsRoot);
    return 0;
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
      pruneDisconnectedHiddenLiveGrids();
      pruneDisconnectedMountedRoots();
      if (DouYinRouter.isLive() || sortedExtensionsCache.length === 0) {
        return;
      }
      const videoRightGrids = DouYinMutationScheduler.collectElements<HTMLElement>(batch, VIDEO_CONTROL_SELECTORS);
      for (let index = 0; index < videoRightGrids.length; index++) {
        const $grid = videoRightGrids[index];
        if ($grid.closest('[data-e2e="feed-live"]')) {
          continue;
        }
        mountedCount += mountExtensionsOnRoot($grid, "video");
      }
      candidateCount += videoRightGrids.length;

      if (hasLiveExtensionCache) {
        const processedLiveGrids = new Set<HTMLElement>();
        if (pendingHiddenLiveGrids.size > 0) {
          Array.from(pendingHiddenLiveGrids).forEach(($grid) => {
            processedLiveGrids.add($grid);
            mountedCount += mountExtensionsOnRoot($grid, "live");
          });
        }
        const liveRightGrids = DouYinMutationScheduler.collectElements<HTMLElement>(batch, LIVE_CONTROL_SELECTORS);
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
  pruneDisconnectedHiddenLiveGrids();
  pruneDisconnectedMountedRoots();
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
  if (hasLiveExtensionCache) {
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
  stopObserver = DouYinMutationScheduler.register({
    id: "player.controlExtensions",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    wakeSelectors: CONTROL_WAKE_SELECTORS,
    immediate: true,
    minIntervalMs: 100,
    priority: "idle",
    run: scanControlExtensions,
    meta: () => ({
      pathname: window.location.pathname,
      extensionCount: sortedExtensionsCache.length,
    }),
  });
};

export const PlayerControlExtensionRegistry = {
  register(extension: PlayerControlExtension): () => void {
    const existing = extensions.get(extension.id);
    if (existing) {
      cleanupMountedInstancesForExtension(existing.id);
      try {
        existing.unmount?.();
      } catch (error) {
        log.error(`[PlayerControlExtensionRegistry] extension "${existing.id}" unmount failed`, error);
      }
    }
    const hadObserver = stopObserver != null;
    extensions.set(extension.id, extension);
    refreshExtensionCache();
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
      if (current === extension) {
        extensions.delete(extension.id);
        refreshExtensionCache();
        cleanupMountedInstancesForExtension(extension.id);
        try {
          extension.unmount?.();
        } catch (error) {
          log.error(`[PlayerControlExtensionRegistry] extension "${extension.id}" unmount failed`, error);
        }
      }
      if (extensions.size === 0) {
        stopObserver?.();
        stopObserver = null;
        stopAllRuntimeListeners();
        clearPendingHiddenLiveGrids();
      }
    };
  },
  reconcileNow() {
    reconcileMountedRootsNow();
  },
  getRegisteredIds() {
    return sortedExtensionsCache.map((ext) => ext.id);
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
    Array.from(mountedByControlsRoot.keys()).forEach((controlsRoot) => {
      cleanupMountedRoot(controlsRoot);
    });
    list.forEach((ext) => {
      try {
        ext.unmount?.();
      } catch (error) {
        log.error(`[PlayerControlExtensionRegistry] extension "${ext.id}" unmount failed`, error);
      }
    });
    stopObserver?.();
    stopObserver = null;
    stopAllRuntimeListeners();
    clearPendingHiddenLiveGrids();
  },
};
