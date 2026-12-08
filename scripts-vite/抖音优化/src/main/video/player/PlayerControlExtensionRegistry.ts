/**
 * Unified player controls extension registry.
 *
 * Shares a single MutationScheduler task for `.basePlayerContainer` and
 * `[data-e2e="feed-live"]` controls roots and keeps mounted extension buttons
 * deterministically ordered by `order` without cross-feature DOM hacks.
 */
import { $$, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";

export type PlayerControlTargetKind = "video" | "live";

export type PlayerControlMountContext = {
  controlsRoot: HTMLElement;
  playerRoot: HTMLElement | null;
  isDyPlayer: boolean;
  targetKind: PlayerControlTargetKind;
};

export type PlayerControlExtension = {
  id: string;
  order: number;
  targetKinds?: readonly PlayerControlTargetKind[];
  mount(context: PlayerControlMountContext): HTMLElement | null | void;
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

const extensions = new Map<string, PlayerControlExtension>();
const pendingHiddenLiveGrids = new Set<HTMLElement>();
let sortedExtensionsCache: PlayerControlExtension[] = [];
let hasLiveExtensionCache = false;
let stopObserver: (() => void) | null = null;
let liveVisibilityObserver: IntersectionObserver | null = null;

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

  const context: PlayerControlMountContext = {
    controlsRoot,
    playerRoot,
    isDyPlayer,
    targetKind,
  };

  const mountedElements: HTMLElement[] = [];
  for (let index = 0; index < sortedExtensionsCache.length; index++) {
    const ext = sortedExtensionsCache[index];
    const targetKinds = ext.targetKinds ?? ["video"];
    if (!targetKinds.includes(targetKind)) {
      continue;
    }
    const mounted = ext.mount(context);
    if (mounted) {
      mountedElements.push(mounted);
    }
  }

  let previous: HTMLElement | null = null;
  for (let index = 0; index < mountedElements.length; index++) {
    const $el = mountedElements[index];
    if (previous == null) {
      if (controlsRoot.firstElementChild !== $el) {
        controlsRoot.prepend($el);
      }
    } else if (previous.nextElementSibling !== $el) {
      previous.after($el);
    }
    previous = $el;
  }

  return mountedElements.length;
};

const scanControlExtensions = (batch: DouYinMutationBatch) => {
  let candidateCount = 0;
  let mountedCount = 0;
  DouYinPerformance.measure(
    "player.controlExtensions.scan",
    () => {
      pruneDisconnectedHiddenLiveGrids();
      if (DouYinRouter.isLive() || sortedExtensionsCache.length === 0) {
        return;
      }
      const videoRightGrids = DouYinMutationScheduler.collectElements<HTMLElement>(batch, VIDEO_CONTROL_SELECTORS);
      for (let index = 0; index < videoRightGrids.length; index++) {
        mountedCount += mountExtensionsOnRoot(videoRightGrids[index], "video");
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
  if (typeof document === "undefined" || DouYinRouter.isLive() || sortedExtensionsCache.length === 0) {
    return;
  }
  const videoRoots = Array.from($$<HTMLElement>(VIDEO_CONTROL_SELECTORS.join(", ")));
  for (let index = 0; index < videoRoots.length; index++) {
    mountExtensionsOnRoot(videoRoots[index], "video");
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
      existing.unmount?.();
    }
    const hadObserver = stopObserver != null;
    extensions.set(extension.id, extension);
    refreshExtensionCache();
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
        extension.unmount?.();
      }
      if (extensions.size === 0) {
        stopObserver?.();
        stopObserver = null;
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
  clearAll() {
    const list = Array.from(extensions.values());
    extensions.clear();
    refreshExtensionCache();
    list.forEach((ext) => ext.unmount?.());
    stopObserver?.();
    stopObserver = null;
    clearPendingHiddenLiveGrids();
  },
};
