/**
 * Targeted player state attribute synchronizer.
 *
 * Mirrors high-frequency player DOM state (such as `.xgplayer-inactive`) onto
 * enclosing `.playerContainer` elements via `data-dy-*` attributes so dynamic
 * hover/visibility CSS can avoid ancestor `:has()` style invalidation without
 * adding any document-wide `attributes: true, subtree: true` observers.
 */
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import {
  DouYinPlayerRuntime,
  douYinPlayerRuntime,
  type PlayerContext,
  type PlayerRuntimeEventDetail,
} from "./DouYinPlayerRuntime";

export const PLAYER_INACTIVE_ATTR = "data-dy-player-inactive";
export const POINTER_IDLE_ATTR = "data-dy-pointer-idle";
const PLAYER_SELECTOR = ".xgplayer, .douyin-player";
const getContainer = (player: Element) =>
  player.closest<HTMLElement>(".playerContainer") ?? player.closest<HTMLElement>('[data-e2e="player-container"]');

export const setAttributeIdempotent = (el: Element, name: string, value: string): boolean => {
  if (el.getAttribute(name) === value) {
    return false;
  }
  el.setAttribute(name, value);
  return true;
};

export const removeAttributeIdempotent = (el: Element, name: string): boolean => {
  if (!el.hasAttribute(name)) {
    return false;
  }
  el.removeAttribute(name);
  return true;
};

export const syncPlayerInactiveAttribute = ($xgplayer: Element, $container?: Element | null): boolean => {
  const $targetContainer = $container ?? getContainer($xgplayer);
  if (!$targetContainer) {
    return false;
  }
  const nextValue = String(
    $xgplayer.classList.contains("xgplayer-inactive") || $xgplayer.classList.contains("douyin-player-inactive")
  );
  return setAttributeIdempotent($targetContainer, PLAYER_INACTIVE_ATTR, nextValue);
};

export type PlayerInactiveStateSyncOptions = {
  runtime?: DouYinPlayerRuntime;
  root?: Document | Element;
  /** Optional hook to disable scheduler registration in isolated unit tests. */
  useMutationScheduler?: boolean;
};

type ObservedPlayerEntry = {
  container: HTMLElement;
  observer: MutationObserver | null;
};

// 实站的空闲期为 2 秒。同坐标事件也会重置站点计时，所以单独记录当前播放器的实际移动。
const watchPointerIdle = (runtime: DouYinPlayerRuntime) => {
  let release: (() => void) | undefined;
  // 原地切片会更换播放器节点，但鼠标位置没有改变。
  let x: number | undefined, y: number | undefined;
  const activate = () => {
    release?.();
    const context = runtime.current;
    if (!context || context.signal.aborted || context.root.closest('[data-e2e="feed-live"]')) return;
    const host = getContainer(context.root);
    if (!host) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      removeAttributeIdempotent(host, POINTER_IDLE_ATTR);
    };
    const arm = () => {
      reset();
      if (context.video?.paused) return;
      timer = setTimeout(() => {
        if (
          !host.isConnected ||
          context.video?.paused ||
          host.querySelector(
            "xg-controls:hover, .douyin-player-controls:hover, .positionBox:hover, #video-info-wrap:hover, input:focus, textarea:focus"
          )
        )
          return;
        setAttributeIdempotent(host, POINTER_IDLE_ATTR, "true");
      }, 2000);
    };
    const move = (event: MouseEvent) => {
      if (event.clientX === x && event.clientY === y) return;
      x = event.clientX;
      y = event.clientY;
      arm();
    };
    const stop = () => {
      reset();
      context.video?.removeEventListener("pause", reset);
      context.video?.removeEventListener("play", arm);
      host.removeEventListener("mousemove", move, true);
      context.signal.removeEventListener("abort", stop);
      release = undefined;
    };
    release = stop;
    // 同视频暂停后再播放不会触发 activechange。
    context.video?.addEventListener("pause", reset);
    context.video?.addEventListener("play", arm);
    host.addEventListener("mousemove", move, true);
    context.signal.addEventListener("abort", stop, { once: true });
    arm();
  };
  runtime.addEventListener("activechange", activate);
  activate();
  return () => {
    runtime.removeEventListener("activechange", activate);
    release?.();
  };
};

/**
 * Syncs the native inactive class onto the enclosing feed or detail container
 * via `data-dy-player-inactive="true" | "false"`.
 *
 * Uses per-player `MutationObserver({ attributes: true, attributeFilter: ["class"] })`
 * directly on tracked player elements (never `subtree: true`).
 */
export const startPlayerInactiveStateSync = (options: PlayerInactiveStateSyncOptions = {}): (() => void) => {
  const runtime = options.runtime ?? douYinPlayerRuntime;
  const scanRoot = options.root ?? (typeof document !== "undefined" ? document : undefined);
  const useMutationScheduler = options.useMutationScheduler ?? true;

  const stopPointerIdle = watchPointerIdle(runtime);
  const observedPlayers = new Map<HTMLElement, ObservedPlayerEntry>();
  let stopped = false;

  const releasePlayerEntry = ($xgplayer: HTMLElement, entry: ObservedPlayerEntry) => {
    entry.observer?.disconnect();
    observedPlayers.delete($xgplayer);
    // Only clear container attribute if no other tracked `.xgplayer` currently targets this container.
    let stillReferenced = false;
    observedPlayers.forEach((other) => {
      if (other.container === entry.container) {
        stillReferenced = true;
      }
    });
    if (!stillReferenced) {
      removeAttributeIdempotent(entry.container, PLAYER_INACTIVE_ATTR);
    }
  };

  const pruneDisconnectedPlayers = () => {
    if (observedPlayers.size === 0) {
      return;
    }
    observedPlayers.forEach((entry, $xgplayer) => {
      if (!$xgplayer.isConnected || !entry.container.isConnected) {
        releasePlayerEntry($xgplayer, entry);
      }
    });
  };

  const trackXgPlayer = ($xgplayer: HTMLElement | null | undefined) => {
    if (stopped || !$xgplayer || !$xgplayer.isConnected) {
      return;
    }
    if ($xgplayer.closest('[data-e2e="feed-live"]')) return;
    const $container = getContainer($xgplayer);
    if (!$container || !$container.isConnected) {
      return;
    }
    const existing = observedPlayers.get($xgplayer);
    if (existing) {
      if (existing.container === $container) {
        syncPlayerInactiveAttribute($xgplayer, $container);
        return;
      }
      releasePlayerEntry($xgplayer, existing);
    }

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        if (stopped) {
          return;
        }
        if (!$xgplayer.isConnected || !$container.isConnected) {
          const current = observedPlayers.get($xgplayer);
          if (current) {
            releasePlayerEntry($xgplayer, current);
          }
          return;
        }
        syncPlayerInactiveAttribute($xgplayer, $container);
      });
      observer.observe($xgplayer, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    observedPlayers.set($xgplayer, {
      container: $container,
      observer,
    });
    syncPlayerInactiveAttribute($xgplayer, $container);
  };

  const trackFromRoot = ($root: Element | null | undefined) => {
    if (stopped || !$root || !("isConnected" in $root) || !$root.isConnected) {
      return;
    }
    if (typeof $root.matches === "function" && $root.matches(PLAYER_SELECTOR)) {
      trackXgPlayer($root as HTMLElement);
      return;
    }
    const $nested = $root.querySelector<HTMLElement>(PLAYER_SELECTOR);
    if ($nested) {
      trackXgPlayer($nested);
    }
  };

  const untrackFromRoot = ($root: HTMLElement) => {
    observedPlayers.forEach((entry, $xgplayer) => {
      if (
        $xgplayer === $root ||
        entry.container === $root ||
        !$xgplayer.isConnected ||
        (typeof $root.contains === "function" && $root.contains($xgplayer))
      ) {
        releasePlayerEntry($xgplayer, entry);
      }
    });
  };

  const handleRuntimeEvent = (event: Event) => {
    const detail = (event as CustomEvent<PlayerRuntimeEventDetail>).detail;
    const context: PlayerContext | undefined = detail?.context;
    if (!context) {
      return;
    }
    if (event.type === "player:disposed") {
      if (!runtime.instances.has(context.root)) untrackFromRoot(context.root);
      return;
    }
    trackFromRoot(context.root);
  };

  // Hydrate currently tracked player contexts and any existing mounted players.
  const trackedContexts = runtime.getTrackedContexts();
  for (let index = 0; index < trackedContexts.length; index++) {
    trackFromRoot(trackedContexts[index].root);
  }
  if (scanRoot && typeof scanRoot.querySelectorAll === "function") {
    const existingPlayers = scanRoot.querySelectorAll<HTMLElement>(PLAYER_SELECTOR);
    for (let index = 0; index < existingPlayers.length; index++) {
      trackXgPlayer(existingPlayers[index]);
    }
  }

  runtime.addEventListener("player:mounted", handleRuntimeEvent);
  runtime.addEventListener("player:identitychange", handleRuntimeEvent);
  runtime.addEventListener("player:disposed", handleRuntimeEvent);

  let stopScheduler: (() => void) | null = null;
  if (useMutationScheduler && typeof document !== "undefined") {
    stopScheduler = DouYinMutationScheduler.register({
      id: "player.stateAttrSync.inactive",
      scope: "player",
      target: document,
      config: {
        subtree: true,
        childList: true,
      },
      mutationSelectors: [".xgplayer", ".douyin-player", ".playerContainer", '[data-e2e="player-container"]'],
      immediate: false,
      minIntervalMs: 100,
      priority: "idle",
      run: (batch: DouYinMutationBatch) => {
        if (stopped || DouYinRouter.isLive()) {
          return;
        }
        pruneDisconnectedPlayers();
        const nodes = DouYinMutationScheduler.collectElements<HTMLElement>(batch, [".xgplayer", ".douyin-player"]);
        for (let index = 0; index < nodes.length; index++) {
          trackXgPlayer(nodes[index]);
        }
      },
      meta: () => ({
        observedCount: observedPlayers.size,
      }),
    });
  }

  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    stopPointerIdle();
    runtime.removeEventListener("player:mounted", handleRuntimeEvent);
    runtime.removeEventListener("player:identitychange", handleRuntimeEvent);
    runtime.removeEventListener("player:disposed", handleRuntimeEvent);
    stopScheduler?.();
    stopScheduler = null;
    Array.from(observedPlayers.entries()).forEach(([$xgplayer, entry]) => {
      releasePlayerEntry($xgplayer, entry);
    });
    observedPlayers.clear();
  };
};
