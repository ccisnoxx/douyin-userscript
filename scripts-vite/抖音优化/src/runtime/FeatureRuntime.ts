/**
 * Unified feature lifecycle & setting-driven reconciliation runtime.
 *
 * Replaces scattered `Panel.execMenuOnce` resource ownership, manual
 * `DouYinLifecycle` bridges, and uncancellable `DOMUtils.onReady` wrappers
 * with a single diff-driven runtime:
 * - Decouples feature identity (`id`) from GM setting keys so multiple
 *   features can independently subscribe to the same setting key.
 * - Uses `Panel` strictly as storage + value-change event source.
 * - Supports route-level prepare/commit transitions with immediate abort on
 *   leaving/remounting features while keeping surviving features mounted.
 * - Integrates abortable `waitDomReady` gating and stale async mount teardown.
 */
import { log } from "@/env";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter, type DouYinRouteSnapshot } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";
import { unsafeWindow } from "ViteGM";

export type FeatureScope = "global" | "route" | "route-family" | "route-instance";

export type FeatureLease = {
  readonly token: symbol;
  readonly featureId: string;
  release(): void;
};

export type FeatureUnregister = (() => void) & FeatureLease;

export type FeatureCleanup = () => void;

export type FeatureSyncCleanupResult =
  | FeatureCleanup
  | Element
  | null
  | undefined
  | void
  | (FeatureCleanup | Element | null | undefined | void)[];

export type FeatureCleanupResult = FeatureSyncCleanupResult | Promise<FeatureSyncCleanupResult>;

export type FeatureSettingsAdapter = {
  getValue<T = unknown>(key: string, defaultValue?: T): T;
  getDefaultValue<T = unknown>(key: string): T | undefined;
  isDisabled?(key: string): boolean;
  addValueChangeListener(key: string, callback: (key: string, newValue: unknown, oldValue: unknown) => void): number;
  removeValueChangeListener(listenerId: number): void;
};

export type FeatureSettingSnapshot = {
  get<T = unknown>(key: string, defaultValue?: T): T;
  getDefault<T = unknown>(key: string): T | undefined;
  isDisabled(key: string): boolean;
  isEnabled(key: string, reverse?: boolean): boolean;
};

export type FeatureResolveInput = {
  readonly route: DouYinRouteSnapshot;
  readonly beforeUrl: string | null;
  readonly settings: FeatureSettingSnapshot;
};

export type FeatureContext = {
  readonly id: string;
  readonly scope: FeatureScope;
  readonly route: DouYinRouteSnapshot;
  readonly beforeUrl: string | null;
  readonly generation: number;
  readonly signal: AbortSignal;
  readonly settings: FeatureSettingSnapshot;
  /** Returns the latest active route snapshot (prefer over capturing `ctx.route` in surviving features). */
  getRoute(): DouYinRouteSnapshot;
  /** Subscribes to route transitions while this feature instance remains mounted. */
  onRouteChange(callback: (nextRoute: DouYinRouteSnapshot, beforeUrl: string | null) => void): FeatureCleanup;
  /** Runs an abort-bound async task with structured error capture. */
  runAsync<T>(task: (signal: AbortSignal) => Promise<T>, onError?: (error: unknown) => void): Promise<T | undefined>;
  /** Schedules a timeout automatically cancelled when this feature unmounts. */
  setTimeout(callback: () => void, delayMs: number): FeatureCleanup;
  /** Waits for a DOM element with automatic cancellation when `ctx.signal` aborts. */
  waitNode<T extends Element = HTMLElement>(
    selectorOrFinder: string | (() => T | null | undefined),
    timeoutMs?: number
  ): Promise<T | null>;
  onCleanup(fn: FeatureCleanup): void;
  adopt(resource: FeatureSyncCleanupResult): void;
};

export type FeatureDefinition = {
  /** Unique feature ID, decoupled from GM setting keys. */
  id: string;
  scope: FeatureScope;
  /** Ascending mount order; unmount runs in reverse order. Default: 0. */
  order?: number;
  /** Persisted GM setting keys that trigger targeted reconciliation when changed. */
  settings?: readonly string[];
  /** Route predicate. Omitted means all routes supported by this runtime. */
  matchRoute?: (route: DouYinRouteSnapshot) => boolean;
  /**
   * When true, route-scoped features unmount in `prepareRouteTransition` and
   * mount fresh in `commitRouteTransition` even if `stateKey` is unchanged.
   */
  remountOnRouteChange?: boolean;
  /**
   * When true, global-scoped features are also re-evaluated during route
   * transitions (e.g. global block CSS with a search-route override setting).
   */
  reconcileOnRouteChange?: boolean;
  /**
   * Defer `mount(ctx)` until `document.readyState !== "loading"`.
   * Automatically cancelled if the feature unmounts or changes generation before ready.
   */
  waitDomReady?: boolean;
  /**
   * Compute the desired active state key:
   * - `null | undefined | false` => feature should be unmounted.
   * - non-empty string (or `true`, normalized to `"enabled"`) => feature should
   *   be mounted; changing the string unmounts the old instance before mounting.
   */
  resolveStateKey: (input: FeatureResolveInput) => string | boolean | null | undefined;
  mount: (ctx: FeatureContext) => FeatureCleanupResult;
};

export type FeatureDiagnostic = {
  id: string;
  scope: FeatureScope;
  order: number;
  active: boolean;
  waitingDomReady: boolean;
  stateKey: string | null;
  generation: number;
  leaseCount: number;
  mountCount: number;
  unmountCount: number;
  activeCleanupCount: number;
  lastError?: unknown;
};

export type RegisterFeatureOptions = {
  /**
   * Force replacing an already-active definition with the same `id` (unmounts old
   * instance first). By default, re-registering an already-active `id` keeps the
   * existing definition and reconciles it idempotently without flicker; if the
   * entry is inactive, the new definition is installed cleanly.
   */
  replace?: boolean;
};

export type FeatureRuntimeOptions = {
  name?: string;
  settingsAdapter?: FeatureSettingsAdapter;
  getRouteSnapshot?: () => DouYinRouteSnapshot;
  /**
   * Auto-start reconciliation immediately on `register()` even before `start()`
   * is explicitly called. Default: `true`.
   */
  autoStart?: boolean;
  /**
   * Custom DOM-ready hook for testing or specialized environments.
   * Should invoke `onReady` synchronously if already ready, or subscribe and
   * return a cancel function.
   */
  waitDomReady?: (signal: AbortSignal, onReady: () => void) => void | (() => void);
  /**
   * When true, registering a different definition under an already-active feature ID
   * without `{ replace: true }` throws immediately instead of only logging a warning.
   */
  strictDuplicateCheck?: boolean;
};

export type FeatureRuntime = {
  register(definition: FeatureDefinition, options?: RegisterFeatureOptions): FeatureUnregister;
  registerMany(definitions: readonly FeatureDefinition[], options?: RegisterFeatureOptions): () => void;
  has(id: string): boolean;
  unregister(id: string): void;
  start(options?: { route?: DouYinRouteSnapshot; beforeUrl?: string | null }): void;
  prepareRouteTransition(nextRoute: DouYinRouteSnapshot, beforeUrl?: string | null): void;
  commitRouteTransition(nextRoute: DouYinRouteSnapshot, beforeUrl?: string | null): void;
  reconcileRoute(nextRoute: DouYinRouteSnapshot, beforeUrl?: string | null): void;
  reconcileFeature(id: string): void;
  reconcileAll(): void;
  batch<T>(fn: () => T): T;
  cleanupScope(scope: FeatureScope): void;
  dispose(): void;
  getDiagnostics(): FeatureDiagnostic[];
  getActiveIds(): string[];
  isStarted(): boolean;
  getCurrentRoute(): DouYinRouteSnapshot;
};

type FeatureEntry = {
  id: string;
  seq: number;
  definition: FeatureDefinition;
  leases: Set<symbol>;
  subscribedKeys: Set<string>;
  routeChangeListeners: Set<(nextRoute: DouYinRouteSnapshot, beforeUrl: string | null) => void>;
  active: boolean;
  waitingDomReady: boolean;
  stateKey: string | null;
  generation: number;
  abortController: AbortController | null;
  cleanups: FeatureCleanup[];
  mountCount: number;
  unmountCount: number;
  lastError?: unknown;
};

/**
 * Abortable DOM node waiter bound to an `AbortSignal`.
 * Disconnects its `MutationObserver` and clears its timeout immediately on abort.
 */
export const waitNodeWithSignal = <T extends Element = HTMLElement>(
  selectorOrFinder: string | (() => T | null | undefined),
  options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    root?: ParentNode;
  }
): Promise<T | null> => {
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? 10000;
  const query = (): T | null => {
    if (typeof selectorOrFinder === "function") {
      return selectorOrFinder() ?? null;
    }
    const root = options?.root ?? (typeof document !== "undefined" ? document : null);
    if (!root || typeof root.querySelector !== "function") {
      return null;
    }
    return root.querySelector<T>(selectorOrFinder);
  };

  if (signal?.aborted) {
    return Promise.resolve(null);
  }
  const existing = query();
  if (existing) {
    return Promise.resolve(existing);
  }
  if (timeoutMs <= 0 || typeof MutationObserver === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }

  return new Promise<T | null>((resolve) => {
    let settled = false;
    let observer: MutationObserver | null = null;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const finish = (value: T | null) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };

    const onAbort = () => finish(null);
    const check = () => {
      if (settled) {
        return;
      }
      if (signal?.aborted) {
        finish(null);
        return;
      }
      const found = query();
      if (found) {
        finish(found);
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    const observeTarget = (options?.root as Node | undefined) ?? document.documentElement ?? document;
    observer = new MutationObserver(check);
    try {
      observer.observe(observeTarget, {
        childList: true,
        subtree: true,
      });
    } catch {
      finish(query());
      return;
    }
    if (Number.isFinite(timeoutMs)) {
      timerId = setTimeout(() => {
        finish(query());
      }, timeoutMs);
    }
    check();
  });
};

/**
 * Abortable DOM node-list waiter bound to an `AbortSignal`.
 */
export const waitNodeListWithSignal = <T extends Element = HTMLElement>(
  selector: string,
  options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    root?: ParentNode;
  }
): Promise<T[] | null> => {
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? 10000;
  const queryAll = (): T[] => {
    const root = options?.root ?? (typeof document !== "undefined" ? document : null);
    if (!root || typeof root.querySelectorAll !== "function") {
      return [];
    }
    return Array.from(root.querySelectorAll<T>(selector));
  };

  if (signal?.aborted) {
    return Promise.resolve(null);
  }
  const existing = queryAll();
  if (existing.length > 0) {
    return Promise.resolve(existing);
  }
  if (timeoutMs <= 0 || typeof MutationObserver === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }

  return new Promise<T[] | null>((resolve) => {
    let settled = false;
    let observer: MutationObserver | null = null;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const finish = (value: T[] | null) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };

    const onAbort = () => finish(null);
    const check = () => {
      if (settled) {
        return;
      }
      if (signal?.aborted) {
        finish(null);
        return;
      }
      const found = queryAll();
      if (found.length > 0) {
        finish(found);
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    const observeTarget = (options?.root as Node | undefined) ?? document.documentElement ?? document;
    observer = new MutationObserver(check);
    try {
      observer.observe(observeTarget, {
        childList: true,
        subtree: true,
      });
    } catch {
      const fallback = queryAll();
      finish(fallback.length > 0 ? fallback : null);
      return;
    }
    if (Number.isFinite(timeoutMs)) {
      timerId = setTimeout(() => {
        const finalMatches = queryAll();
        finish(finalMatches.length > 0 ? finalMatches : null);
      }, timeoutMs);
    }
    check();
  });
};

/**
 * Abortable DOM-ready helper. Runs synchronously if `document.readyState` is
 * already `"interactive"` or `"complete"`, otherwise waits for
 * `DOMContentLoaded` and unsubscribes automatically if `signal` aborts.
 */
export const onDomReady = (callback: () => void, signal?: AbortSignal): (() => void) => {
  if (signal?.aborted) {
    return () => {};
  }
  if (typeof document === "undefined" || document.readyState !== "loading") {
    callback();
    return () => {};
  }

  let finished = false;
  const cleanup = () => {
    if (finished) {
      return;
    }
    finished = true;
    document.removeEventListener("DOMContentLoaded", onReady);
    signal?.removeEventListener("abort", cleanup);
  };
  const onReady = () => {
    if (finished || signal?.aborted) {
      cleanup();
      return;
    }
    cleanup();
    callback();
  };

  document.addEventListener("DOMContentLoaded", onReady, { once: true });
  signal?.addEventListener("abort", cleanup, { once: true });
  return cleanup;
};

export const serializeFeatureStateKey = (value: unknown): string => {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const isThenable = (value: unknown): value is PromiseLike<FeatureSyncCleanupResult> => {
  return typeof value === "object" && value != null && typeof Reflect.get(value, "then") === "function";
};

const toCleanupList = (result: FeatureSyncCleanupResult): FeatureCleanup[] => {
  const cleanups: FeatureCleanup[] = [];
  const append = (value: FeatureSyncCleanupResult) => {
    if (value == null) {
      return;
    }
    if (typeof value === "function") {
      cleanups.push(value);
      return;
    }
    if (typeof Element !== "undefined" && value instanceof Element) {
      cleanups.push(() => {
        value.remove();
      });
      return;
    }
    if (
      typeof value === "object" &&
      "remove" in value &&
      typeof (value as { remove?: unknown }).remove === "function"
    ) {
      cleanups.push(() => {
        (value as { remove: () => void }).remove();
      });
      return;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) {
        append(value[index]);
      }
    }
  };

  append(result);
  return cleanups;
};

const createDefaultPanelSettingsAdapter = (): FeatureSettingsAdapter => {
  return {
    getValue<T = unknown>(key: string, defaultValue?: T): T {
      return Panel.getValue<T>(key, defaultValue);
    },
    getDefaultValue<T = unknown>(key: string): T | undefined {
      return Panel.getDefaultValue<T>(key);
    },
    isDisabled(key: string): boolean {
      const disabledKeys = Panel.$data?.contentConfigInitDisabledKeys;
      return Array.isArray(disabledKeys) ? disabledKeys.includes(key) : false;
    },
    addValueChangeListener(key, callback) {
      return Panel.addValueChangeListener(key, callback);
    },
    removeValueChangeListener(listenerId) {
      Panel.removeValueChangeListener(listenerId);
    },
  };
};

const createSettingSnapshot = (adapter: FeatureSettingsAdapter): FeatureSettingSnapshot => {
  return {
    get<T = unknown>(key: string, defaultValue?: T): T {
      return adapter.getValue<T>(key, defaultValue);
    },
    getDefault<T = unknown>(key: string): T | undefined {
      return adapter.getDefaultValue<T>(key);
    },
    isDisabled(key: string): boolean {
      return adapter.isDisabled ? adapter.isDisabled(key) : false;
    },
    isEnabled(key: string, reverse: boolean = false): boolean {
      let enabled = Boolean(adapter.getValue(key));
      if (adapter.isDisabled?.(key)) {
        enabled = false;
      }
      return reverse ? !enabled : enabled;
    },
  };
};

const normalizeResolvedStateKey = (raw: string | boolean | null | undefined): string | null => {
  if (raw === false || raw === null || raw === undefined) {
    return null;
  }
  if (raw === true) {
    return "enabled";
  }
  return raw;
};

const compareEntriesAsc = (a: FeatureEntry, b: FeatureEntry) => {
  const orderA = a.definition.order ?? 0;
  const orderB = b.definition.order ?? 0;
  if (orderA !== orderB) {
    return orderA - orderB;
  }
  return a.seq - b.seq;
};

export const createFeatureRuntime = (options: FeatureRuntimeOptions = {}): FeatureRuntime => {
  const runtimeName = options.name ?? "douyin";
  const adapter = options.settingsAdapter ?? createDefaultPanelSettingsAdapter();
  const settingsSnapshot = createSettingSnapshot(adapter);
  const autoStart = options.autoStart ?? true;
  const customWaitDomReady = options.waitDomReady;

  const entries = new Map<string, FeatureEntry>();
  const keySubscribers = new Map<string, Set<string>>();
  const keyListenerIds = new Map<string, number>();

  let nextSeq = 0;
  let started = false;
  let batchDepth = 0;
  let reconcilingDepth = 0;
  let activeRouteOverride: DouYinRouteSnapshot | null = null;
  let deferredRouteOverride: { previous: DouYinRouteSnapshot | null } | null = null;
  let currentBeforeUrl: string | null = null;

  const flushDeferredRouteOverride = () => {
    if (batchDepth === 0 && reconcilingDepth === 0 && deferredRouteOverride != null) {
      activeRouteOverride = deferredRouteOverride.previous;
      deferredRouteOverride = null;
    }
  };
  const dirtyIds = new Set<string>();

  const getCurrentRoute = (): DouYinRouteSnapshot => {
    if (activeRouteOverride) {
      return activeRouteOverride;
    }
    if (options.getRouteSnapshot) {
      return options.getRouteSnapshot();
    }
    return DouYinRouter.getSnapshot();
  };

  const runCleanups = (entry: FeatureEntry, cleanups: FeatureCleanup[]) => {
    for (let index = cleanups.length - 1; index >= 0; index--) {
      try {
        cleanups[index]();
      } catch (error) {
        entry.lastError = error;
        log.error(`[FeatureRuntime:${runtimeName}] cleanup failed`, {
          id: entry.id,
          scope: entry.definition.scope,
          error,
        });
      }
    }
  };

  const unmountEntry = (entry: FeatureEntry) => {
    if (!entry.active && !entry.waitingDomReady && entry.cleanups.length === 0 && !entry.abortController) {
      return;
    }
    const wasActive = entry.active;
    entry.active = false;
    entry.waitingDomReady = false;
    entry.stateKey = null;
    entry.generation++;
    if (wasActive) {
      entry.unmountCount++;
    }

    const pendingCleanups = entry.cleanups;
    entry.cleanups = [];
    entry.routeChangeListeners.clear();

    const controller = entry.abortController;
    entry.abortController = null;
    if (controller && !controller.signal.aborted) {
      try {
        controller.abort();
      } catch (error) {
        entry.lastError = error;
        log.error(`[FeatureRuntime:${runtimeName}] abort failed`, {
          id: entry.id,
          scope: entry.definition.scope,
          error,
        });
      }
    }

    if (pendingCleanups.length > 0) {
      DouYinPerformance.measure(
        `douyin.feature.unmount.${entry.definition.scope}`,
        () => {
          runCleanups(entry, pendingCleanups);
        },
        {
          id: entry.id,
          scope: entry.definition.scope,
          cleanupCount: pendingCleanups.length,
        }
      );
    }
  };

  const evaluateDesiredStateKey = (
    entry: FeatureEntry,
    route: DouYinRouteSnapshot,
    beforeUrl: string | null
  ): string | null => {
    try {
      if (entry.definition.matchRoute && !entry.definition.matchRoute(route)) {
        return null;
      }
      return normalizeResolvedStateKey(
        entry.definition.resolveStateKey({
          route,
          beforeUrl,
          settings: settingsSnapshot,
        })
      );
    } catch (error) {
      entry.lastError = error;
      log.error(`[FeatureRuntime:${runtimeName}] resolveStateKey failed`, {
        id: entry.id,
        scope: entry.definition.scope,
        error,
      });
      return null;
    }
  };

  const mountEntry = (
    entry: FeatureEntry,
    desiredStateKey: string,
    route: DouYinRouteSnapshot,
    beforeUrl: string | null
  ) => {
    const controller = new AbortController();
    const currentGeneration = ++entry.generation;

    entry.active = true;
    entry.waitingDomReady = false;
    entry.stateKey = desiredStateKey;
    entry.abortController = controller;
    entry.cleanups = [];
    entry.lastError = undefined;
    entry.mountCount++;

    const executeMount = () => {
      if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
        return;
      }
      entry.waitingDomReady = false;

      const context: FeatureContext = {
        id: entry.id,
        scope: entry.definition.scope,
        route,
        beforeUrl,
        generation: currentGeneration,
        signal: controller.signal,
        settings: settingsSnapshot,
        getRoute() {
          return getCurrentRoute();
        },
        onRouteChange(callback) {
          if (typeof callback !== "function") {
            return () => {};
          }
          if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
            return () => {};
          }
          entry.routeChangeListeners.add(callback);
          let removed = false;
          const unsubscribe = () => {
            if (removed) {
              return;
            }
            removed = true;
            entry.routeChangeListeners.delete(callback);
          };
          entry.cleanups.push(unsubscribe);
          return unsubscribe;
        },
        async runAsync<T>(
          task: (signal: AbortSignal) => Promise<T>,
          onError?: (error: unknown) => void
        ): Promise<T | undefined> {
          if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
            return undefined;
          }
          try {
            return await task(controller.signal);
          } catch (error) {
            if (controller.signal.aborted) {
              return undefined;
            }
            entry.lastError = error;
            if (onError) {
              onError(error);
            } else {
              log.error(`[FeatureRuntime:${runtimeName}] runAsync failed`, {
                id: entry.id,
                scope: entry.definition.scope,
                error,
              });
            }
            return undefined;
          }
        },
        setTimeout(callback: () => void, delayMs: number): FeatureCleanup {
          if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
            return () => {};
          }
          let cleared = false;
          const timerId = globalThis.setTimeout(() => {
            if (cleared || !entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
              return;
            }
            cleared = true;
            try {
              callback();
            } catch (error) {
              entry.lastError = error;
              log.error(`[FeatureRuntime:${runtimeName}] setTimeout callback failed`, {
                id: entry.id,
                scope: entry.definition.scope,
                error,
              });
            }
          }, delayMs);
          const cancel = () => {
            if (cleared) {
              return;
            }
            cleared = true;
            clearTimeout(timerId);
          };
          entry.cleanups.push(cancel);
          return cancel;
        },
        waitNode<T extends Element = HTMLElement>(
          selectorOrFinder: string | (() => T | null | undefined),
          timeoutMs?: number
        ): Promise<T | null> {
          return waitNodeWithSignal(selectorOrFinder, {
            timeoutMs,
            signal: controller.signal,
          });
        },
        onCleanup(fn: FeatureCleanup) {
          if (typeof fn !== "function") {
            return;
          }
          if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
            runCleanups(entry, [fn]);
            return;
          }
          entry.cleanups.push(fn);
        },
        adopt(resource: FeatureSyncCleanupResult) {
          const list = toCleanupList(resource);
          if (!list.length) {
            return;
          }
          if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
            runCleanups(entry, list);
            return;
          }
          entry.cleanups.push(...list);
        },
      };

      try {
        const rawResult = DouYinPerformance.measure(
          `douyin.feature.mount.${entry.definition.scope}`,
          () => entry.definition.mount(context),
          () => ({
            id: entry.id,
            scope: entry.definition.scope,
            activeCleanupCount: entry.cleanups.length,
          })
        );

        if (isThenable(rawResult)) {
          Promise.resolve(rawResult).then(
            (resolvedResult) => {
              const resolvedCleanups = toCleanupList(resolvedResult);
              if (!resolvedCleanups.length) {
                return;
              }
              if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
                runCleanups(entry, resolvedCleanups);
                return;
              }
              entry.cleanups.push(...resolvedCleanups);
            },
            (error) => {
              if (entry.generation === currentGeneration) {
                entry.lastError = error;
                const registeredCleanups = entry.cleanups;
                entry.cleanups = [];
                entry.active = false;
                entry.waitingDomReady = false;
                entry.stateKey = null;
                entry.abortController = null;
                if (!controller.signal.aborted) {
                  controller.abort();
                }
                if (registeredCleanups.length > 0) {
                  runCleanups(entry, registeredCleanups);
                }
              }
              log.error(`[FeatureRuntime:${runtimeName}] async mount failed`, {
                id: entry.id,
                scope: entry.definition.scope,
                error,
              });
            }
          );
        } else {
          const syncCleanups = toCleanupList(rawResult);
          if (!syncCleanups.length) {
            return;
          }
          if (!entry.active || entry.generation !== currentGeneration || controller.signal.aborted) {
            runCleanups(entry, syncCleanups);
          } else {
            entry.cleanups.push(...syncCleanups);
          }
        }
      } catch (error) {
        entry.lastError = error;
        const registeredCleanups = entry.cleanups;
        entry.cleanups = [];
        entry.active = false;
        entry.waitingDomReady = false;
        entry.stateKey = null;
        entry.abortController = null;
        if (!controller.signal.aborted) {
          controller.abort();
        }
        if (registeredCleanups.length > 0) {
          runCleanups(entry, registeredCleanups);
        }
        log.error(`[FeatureRuntime:${runtimeName}] mount failed`, {
          id: entry.id,
          scope: entry.definition.scope,
          error,
        });
      }
    };

    if (!entry.definition.waitDomReady) {
      executeMount();
      return;
    }

    if (customWaitDomReady) {
      let ranSync = false;
      entry.waitingDomReady = true;
      const cancelWait = customWaitDomReady(controller.signal, () => {
        ranSync = true;
        executeMount();
      });
      if (
        typeof cancelWait === "function" &&
        !ranSync &&
        entry.waitingDomReady &&
        entry.generation === currentGeneration
      ) {
        entry.cleanups.push(cancelWait);
      }
      return;
    }

    if (typeof document === "undefined" || document.readyState !== "loading") {
      executeMount();
      return;
    }

    entry.waitingDomReady = true;
    const cancelReady = onDomReady(executeMount, controller.signal);
    if (entry.waitingDomReady && entry.generation === currentGeneration) {
      entry.cleanups.push(cancelReady);
    }
  };

  const reconcileEntrySet = (targetEntries: FeatureEntry[], route: DouYinRouteSnapshot, beforeUrl: string | null) => {
    if (targetEntries.length === 0) {
      return;
    }
    const sortedAsc = [...targetEntries].sort(compareEntriesAsc);
    const desiredMap = new Map<FeatureEntry, string | null>();
    for (let index = 0; index < sortedAsc.length; index++) {
      const entry = sortedAsc[index];
      desiredMap.set(entry, evaluateDesiredStateKey(entry, route, beforeUrl));
    }

    // Phase 1: unmount mismatched or state-changing features in reverse order (LIFO).
    for (let index = sortedAsc.length - 1; index >= 0; index--) {
      const entry = sortedAsc[index];
      const desired = desiredMap.get(entry) ?? null;
      if (entry.active && (desired === null || desired !== entry.stateKey)) {
        unmountEntry(entry);
      }
    }

    // Phase 2: mount newly active or state-changed features in ascending order (FIFO).
    for (let index = 0; index < sortedAsc.length; index++) {
      const entry = sortedAsc[index];
      // Entry might have been unregistered or replaced during Phase 1 cleanup.
      if (entries.get(entry.id) !== entry) {
        continue;
      }
      const desired = desiredMap.get(entry) ?? null;
      if (desired !== null && (!entry.active || entry.stateKey !== desired)) {
        mountEntry(entry, desired, route, beforeUrl);
      }
    }
  };

  const drainDirtyQueue = () => {
    if (batchDepth > 0 || !started) {
      return;
    }
    if (reconcilingDepth > 0) {
      return;
    }
    reconcilingDepth++;
    try {
      let guard = 0;
      while (dirtyIds.size > 0) {
        if (++guard > 32) {
          log.error(`[FeatureRuntime:${runtimeName}] reconciliation loop limit exceeded`, {
            pendingIds: Array.from(dirtyIds),
          });
          dirtyIds.clear();
          break;
        }
        const batchIds = Array.from(dirtyIds);
        dirtyIds.clear();
        const targetEntries: FeatureEntry[] = [];
        for (let index = 0; index < batchIds.length; index++) {
          const entry = entries.get(batchIds[index]);
          if (entry) {
            targetEntries.push(entry);
          }
        }
        if (targetEntries.length > 0) {
          reconcileEntrySet(targetEntries, getCurrentRoute(), currentBeforeUrl);
        }
      }
    } finally {
      reconcilingDepth--;
      flushDeferredRouteOverride();
    }
  };

  const markDirty = (ids: Iterable<string>) => {
    for (const id of ids) {
      if (entries.has(id)) {
        dirtyIds.add(id);
      }
    }
    drainDirtyQueue();
  };

  const subscribeKeyForEntry = (entry: FeatureEntry, key: string) => {
    entry.subscribedKeys.add(key);
    let subscribers = keySubscribers.get(key);
    if (!subscribers) {
      subscribers = new Set<string>();
      keySubscribers.set(key, subscribers);
      const listenerId = adapter.addValueChangeListener(key, () => {
        const currentSubscribers = keySubscribers.get(key);
        if (!currentSubscribers || currentSubscribers.size === 0) {
          return;
        }
        markDirty(currentSubscribers);
      });
      keyListenerIds.set(key, listenerId);
    }
    subscribers.add(entry.id);
  };

  const unsubscribeAllKeysForEntry = (entry: FeatureEntry) => {
    entry.subscribedKeys.forEach((key) => {
      const subscribers = keySubscribers.get(key);
      if (!subscribers) {
        return;
      }
      subscribers.delete(entry.id);
      if (subscribers.size === 0) {
        keySubscribers.delete(key);
        const listenerId = keyListenerIds.get(key);
        keyListenerIds.delete(key);
        if (listenerId !== undefined) {
          adapter.removeValueChangeListener(listenerId);
        }
      }
    });
    entry.subscribedKeys.clear();
  };

  const syncEntrySubscriptions = (entry: FeatureEntry, nextKeys: readonly string[] | undefined) => {
    const desiredKeys = new Set(nextKeys ?? []);
    // Remove keys no longer needed
    entry.subscribedKeys.forEach((key) => {
      if (!desiredKeys.has(key)) {
        const subscribers = keySubscribers.get(key);
        if (subscribers) {
          subscribers.delete(entry.id);
          if (subscribers.size === 0) {
            keySubscribers.delete(key);
            const listenerId = keyListenerIds.get(key);
            keyListenerIds.delete(key);
            if (listenerId !== undefined) {
              adapter.removeValueChangeListener(listenerId);
            }
          }
        }
        entry.subscribedKeys.delete(key);
      }
    });
    // Add newly requested keys
    desiredKeys.forEach((key) => {
      if (!entry.subscribedKeys.has(key)) {
        subscribeKeyForEntry(entry, key);
      }
    });
  };

  const isRouteScope = (scope: FeatureScope) =>
    scope === "route" || scope === "route-family" || scope === "route-instance";

  const isRouteAffectedEntry = (entry: FeatureEntry) => {
    return (
      isRouteScope(entry.definition.scope) ||
      Boolean(entry.definition.matchRoute) ||
      Boolean(entry.definition.reconcileOnRouteChange)
    );
  };

  const createLeaseCleanup = (entry: FeatureEntry, token: symbol): FeatureUnregister => {
    let released = false;
    const release = () => {
      if (released) {
        return;
      }
      released = true;
      if (!entry.leases.delete(token)) {
        return;
      }
      if (entry.leases.size === 0 && entries.get(entry.id) === entry) {
        runtime.unregister(entry.id);
      }
    };
    return Object.assign(release, {
      token,
      featureId: entry.id,
      release,
    });
  };

  const runtime: FeatureRuntime = {
    register(definition: FeatureDefinition, registerOptions: RegisterFeatureOptions = {}) {
      const token = Symbol(definition.id);
      const existing = entries.get(definition.id);
      if (existing) {
        if (registerOptions.replace) {
          unmountEntry(existing);
          existing.leases.clear();
          existing.leases.add(token);
          existing.definition = definition;
          syncEntrySubscriptions(existing, definition.settings);
        } else if (!existing.active) {
          existing.leases.add(token);
          existing.definition = definition;
          syncEntrySubscriptions(existing, definition.settings);
        } else {
          if (existing.definition !== definition) {
            if (options.strictDuplicateCheck) {
              throw new Error(
                `[FeatureRuntime:${runtimeName}] duplicate registration with different definition for active feature "${definition.id}"`
              );
            }
            if (import.meta.env.DEV) {
              log.warn(`[FeatureRuntime:${runtimeName}] duplicate registration kept active definition`, {
                id: definition.id,
              });
            }
          }
          existing.leases.add(token);
        }
        if (!started && autoStart) {
          started = true;
        }
        if (started) {
          markDirty([existing.id]);
        }
        return createLeaseCleanup(existing, token);
      }

      const entry: FeatureEntry = {
        id: definition.id,
        seq: ++nextSeq,
        definition,
        leases: new Set<symbol>([token]),
        subscribedKeys: new Set<string>(),
        routeChangeListeners: new Set(),
        active: false,
        waitingDomReady: false,
        stateKey: null,
        generation: 0,
        abortController: null,
        cleanups: [],
        mountCount: 0,
        unmountCount: 0,
      };
      entries.set(definition.id, entry);
      syncEntrySubscriptions(entry, definition.settings);

      if (!started && autoStart) {
        started = true;
      }
      if (started) {
        markDirty([entry.id]);
      }

      return createLeaseCleanup(entry, token);
    },

    registerMany(definitions: readonly FeatureDefinition[], registerOptions: RegisterFeatureOptions = {}) {
      const unregisters: (() => void)[] = [];
      runtime.batch(() => {
        for (let index = 0; index < definitions.length; index++) {
          unregisters.push(runtime.register(definitions[index], registerOptions));
        }
      });
      return () => {
        for (let index = unregisters.length - 1; index >= 0; index--) {
          unregisters[index]();
        }
      };
    },

    has(id: string) {
      return entries.has(id);
    },

    unregister(id: string) {
      const entry = entries.get(id);
      if (!entry) {
        return;
      }
      entry.leases.clear();
      dirtyIds.delete(id);
      unmountEntry(entry);
      unsubscribeAllKeysForEntry(entry);
      entries.delete(id);
    },

    start(startOptions = {}) {
      if (startOptions.beforeUrl !== undefined) {
        currentBeforeUrl = startOptions.beforeUrl;
      }
      started = true;
      const previousOverride = activeRouteOverride;
      if (startOptions.route) {
        activeRouteOverride = startOptions.route;
      }
      try {
        markDirty(entries.keys());
      } finally {
        if (batchDepth === 0) {
          activeRouteOverride = previousOverride;
          flushDeferredRouteOverride();
        } else if (startOptions.route) {
          deferredRouteOverride ??= { previous: previousOverride };
        }
      }
    },

    prepareRouteTransition(nextRoute: DouYinRouteSnapshot, beforeUrl: string | null = null) {
      currentBeforeUrl = beforeUrl;
      started = true;
      const routeAffected = Array.from(entries.values())
        .filter((entry) => entry.active && isRouteAffectedEntry(entry))
        .sort(compareEntriesAsc);

      // Unmount in reverse order (LIFO) any feature that will not survive this transition.
      for (let index = routeAffected.length - 1; index >= 0; index--) {
        const entry = routeAffected[index];
        const mustRemount =
          entry.definition.scope === "route-instance" ||
          (isRouteScope(entry.definition.scope) && Boolean(entry.definition.remountOnRouteChange));
        if (mustRemount) {
          unmountEntry(entry);
          continue;
        }
        const desired = evaluateDesiredStateKey(entry, nextRoute, beforeUrl);
        if (desired === null || desired !== entry.stateKey) {
          unmountEntry(entry);
        }
      }
    },

    commitRouteTransition(nextRoute: DouYinRouteSnapshot, beforeUrl: string | null = null) {
      currentBeforeUrl = beforeUrl;
      started = true;
      const survivingGenerationById = new Map<string, number>();
      const affectedIds: string[] = [];
      entries.forEach((entry) => {
        if (entry.active && entry.routeChangeListeners.size > 0) {
          survivingGenerationById.set(entry.id, entry.generation);
        }
        if (isRouteAffectedEntry(entry)) {
          affectedIds.push(entry.id);
        }
      });
      const previousOverride = activeRouteOverride;
      activeRouteOverride = nextRoute;
      try {
        markDirty(affectedIds);
        // Notify surviving mounted features (whose generation did not change during commit).
        survivingGenerationById.forEach((prevGen, id) => {
          const entry = entries.get(id);
          if (!entry || !entry.active || entry.generation !== prevGen || entry.routeChangeListeners.size === 0) {
            return;
          }
          for (const listener of Array.from(entry.routeChangeListeners)) {
            if (!entry.active || entry.generation !== prevGen) {
              break;
            }
            try {
              listener(nextRoute, beforeUrl);
            } catch (error) {
              entry.lastError = error;
              log.error(`[FeatureRuntime:${runtimeName}] onRouteChange failed`, {
                id: entry.id,
                scope: entry.definition.scope,
                error,
              });
            }
          }
        });
      } finally {
        if (batchDepth === 0) {
          activeRouteOverride = previousOverride;
          flushDeferredRouteOverride();
        } else {
          deferredRouteOverride ??= { previous: previousOverride };
        }
      }
    },

    reconcileRoute(nextRoute: DouYinRouteSnapshot, beforeUrl: string | null = null) {
      runtime.prepareRouteTransition(nextRoute, beforeUrl);
      runtime.commitRouteTransition(nextRoute, beforeUrl);
    },

    reconcileFeature(id: string) {
      if (!started) {
        started = true;
      }
      markDirty([id]);
    },

    reconcileAll() {
      if (!started) {
        started = true;
      }
      markDirty(entries.keys());
    },

    batch<T>(fn: () => T): T {
      batchDepth++;
      try {
        return fn();
      } finally {
        batchDepth--;
        if (batchDepth === 0) {
          try {
            drainDirtyQueue();
          } finally {
            flushDeferredRouteOverride();
          }
        }
      }
    },

    cleanupScope(scope: FeatureScope) {
      const scopedEntries = Array.from(entries.values())
        .filter((entry) =>
          scope === "route" ? isRouteScope(entry.definition.scope) : entry.definition.scope === scope
        )
        .sort(compareEntriesAsc);
      for (let index = scopedEntries.length - 1; index >= 0; index--) {
        dirtyIds.delete(scopedEntries[index].id);
        unmountEntry(scopedEntries[index]);
      }
    },

    dispose() {
      dirtyIds.clear();
      const allEntries = Array.from(entries.values()).sort(compareEntriesAsc);
      for (let index = allEntries.length - 1; index >= 0; index--) {
        const entry = allEntries[index];
        unmountEntry(entry);
        unsubscribeAllKeysForEntry(entry);
      }
      entries.clear();
      keySubscribers.clear();
      keyListenerIds.forEach((listenerId) => {
        adapter.removeValueChangeListener(listenerId);
      });
      keyListenerIds.clear();
      activeRouteOverride = null;
      deferredRouteOverride = null;
      currentBeforeUrl = null;
      started = false;
    },

    getDiagnostics(): FeatureDiagnostic[] {
      return Array.from(entries.values())
        .sort(compareEntriesAsc)
        .map((entry) => ({
          id: entry.id,
          scope: entry.definition.scope,
          order: entry.definition.order ?? 0,
          active: entry.active,
          waitingDomReady: entry.waitingDomReady,
          stateKey: entry.stateKey,
          generation: entry.generation,
          leaseCount: entry.leases.size,
          mountCount: entry.mountCount,
          unmountCount: entry.unmountCount,
          activeCleanupCount: entry.cleanups.length,
          lastError: entry.lastError,
        }));
    },

    getActiveIds(): string[] {
      return Array.from(entries.values())
        .filter((entry) => entry.active)
        .sort(compareEntriesAsc)
        .map((entry) => entry.id);
    },

    isStarted() {
      return started;
    },

    getCurrentRoute,
  };

  return runtime;
};

export type MenuFeatureMountContext<T> = FeatureContext & {
  readonly keys: readonly string[];
  readonly value: T;
  readonly values: readonly unknown[];
};

export type MenuFeatureOptions<T = any> = {
  id: string;
  scope?: FeatureScope;
  order?: number;
  keys: string | readonly string[];
  mode?: "and" | "or";
  reverse?: boolean;
  /**
   * Include setting values in `stateKey` so non-boolean option changes (select,
   * color, rate) automatically remount the feature. Default: `true`.
   */
  trackValues?: boolean;
  matchRoute?: (route: DouYinRouteSnapshot) => boolean;
  remountOnRouteChange?: boolean;
  reconcileOnRouteChange?: boolean;
  waitDomReady?: boolean;
  isEnabled?: (input: FeatureResolveInput & { values: readonly unknown[] }) => boolean;
  mount: (ctx: MenuFeatureMountContext<T>) => FeatureCleanupResult;
};

/**
 * Ergonomic builder replacing `Panel.execMenuOnce` / `Panel.execMenu` / `Panel.exec`.
 */
export const defineMenuFeature = <T = any>(options: MenuFeatureOptions<T>): FeatureDefinition => {
  const isArrayKey = Array.isArray(options.keys);
  const keyList: readonly string[] = isArrayKey ? [...(options.keys as readonly string[])] : [options.keys as string];
  const mode = options.mode ?? "and";
  const reverse = options.reverse ?? false;
  const trackValues = options.trackValues ?? true;

  const readValues = (settings: FeatureSettingSnapshot): unknown[] => {
    return keyList.map((key) => settings.get(key));
  };

  return {
    id: options.id,
    scope: options.scope ?? "route",
    order: options.order,
    settings: keyList,
    matchRoute: options.matchRoute,
    remountOnRouteChange: options.remountOnRouteChange,
    reconcileOnRouteChange: options.reconcileOnRouteChange,
    waitDomReady: options.waitDomReady,
    resolveStateKey(input) {
      const values = readValues(input.settings);
      let enabled: boolean;
      if (options.isEnabled) {
        enabled = options.isEnabled({
          ...input,
          values,
        });
      } else if (mode === "or") {
        enabled = keyList.some((key) => input.settings.isEnabled(key, reverse));
      } else {
        enabled = keyList.every((key) => input.settings.isEnabled(key, reverse));
      }
      if (!enabled) {
        return null;
      }
      if (!trackValues) {
        return "enabled";
      }
      return serializeFeatureStateKey(isArrayKey ? values : values[0]);
    },
    mount(ctx) {
      const values = readValues(ctx.settings);
      const value = (isArrayKey ? values : values[0]) as T;
      return options.mount({
        ...ctx,
        keys: keyList,
        value,
        values,
      });
    },
  };
};

export type ActionFeatureOptions = {
  id: string;
  scope?: FeatureScope;
  order?: number;
  matchRoute?: (route: DouYinRouteSnapshot) => boolean;
  remountOnRouteChange?: boolean;
  reconcileOnRouteChange?: boolean;
  waitDomReady?: boolean;
  mount: (ctx: FeatureContext) => FeatureCleanupResult;
};

/**
 * Ergonomic builder for unconditional global or route-scoped runtime features
 * (replaces `DouYinLifecycle.register` / `Panel.onceExec`).
 */
export const defineActionFeature = (options: ActionFeatureOptions): FeatureDefinition => {
  return {
    id: options.id,
    scope: options.scope ?? "route",
    order: options.order,
    matchRoute: options.matchRoute,
    remountOnRouteChange: options.remountOnRouteChange,
    reconcileOnRouteChange: options.reconcileOnRouteChange,
    waitDomReady: options.waitDomReady,
    resolveStateKey() {
      return "active";
    },
    mount: options.mount,
  };
};

export const isDouYinNonLiveIndexRoute = (route: DouYinRouteSnapshot) => route.isIndex && !route.isLive;

export const isDouYinActiveLiveRoute = (route: DouYinRouteSnapshot) => route.isLive && !route.isLiveUCenter;

export const getDouYinVideoSubRouteVariant = (route: DouYinRouteSnapshot): string => {
  if (route.isSearch || route.isDiscover) {
    return "search-discover";
  }
  if (route.isUser) {
    return "user";
  }
  if (route.isVideo) {
    return "video";
  }
  if (route.isNote) {
    return "note";
  }
  if (route.isJingXuan || route.isHot) {
    return "jingxuan-hot";
  }
  return "default";
};

export const douYinFeatureRuntime = createFeatureRuntime({
  name: "douyin",
  autoStart: true,
});

export const mDouYinFeatureRuntime = createFeatureRuntime({
  name: "m-douyin",
  autoStart: true,
});

if (import.meta.env.DEV) {
  Reflect.set(unsafeWindow, "DouYinFeatureRuntime", douYinFeatureRuntime);
  Reflect.set(unsafeWindow, "MDouYinFeatureRuntime", mDouYinFeatureRuntime);
}
