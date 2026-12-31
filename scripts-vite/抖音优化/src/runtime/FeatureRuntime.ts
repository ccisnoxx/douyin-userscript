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
import { MountResources, type Cleanup, type MountResult, type SyncMountResult } from "./MountResources";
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

export type FeatureCleanup = Cleanup;
export type FeatureSyncCleanupResult = SyncMountResult;
export type FeatureCleanupResult = MountResult;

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
  onCleanup(fn: FeatureCleanup): void;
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
  skipRouteTransition(route: DouYinRouteSnapshot): void;
  reconcileRoute(nextRoute: DouYinRouteSnapshot, beforeUrl?: string | null): void;
  reconcileFeature(id: string): void;
  reconcileAll(): void;
  batch<T>(fn: () => T): T;
  cleanupScope(scope: FeatureScope): void;
  dispose(): void;
  getDiagnostics(): FeatureDiagnostic[];
  getActiveIds(): string[];
  isStarted(): boolean;
  isRoutePending(): boolean;
  getCurrentRoute(): DouYinRouteSnapshot;
};

type RouteListener = Parameters<FeatureContext["onRouteChange"]>[0];

type FeatureInstance = {
  resources: MountResources;
  listeners: Set<RouteListener>;
  stateKey: string;
  waitingDomReady: boolean;
};

type FeatureEntry = {
  id: string;
  seq: number;
  definition: FeatureDefinition;
  leases: Set<symbol>;
  subscribedKeys: Set<string>;
  instance: FeatureInstance | null;
  generation: number;
  mountCount: number;
  unmountCount: number;
  lastError?: unknown;
};

type RouteWork =
  | { phase: "prepare"; route: DouYinRouteSnapshot }
  | { phase: "commit"; route: DouYinRouteSnapshot; survivors?: Map<FeatureEntry, FeatureInstance> };

type WaitDomOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
  root?: ParentNode;
  /** 仅在已有节点可能通过属性变化匹配时，指定相关属性。 */
  attributeFilter?: string[];
};

function waitForDom<T>(query: () => T | null, options?: WaitDomOptions): Promise<T | null> {
  const signal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? 10000;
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
        ...(options?.attributeFilter?.length ? { attributeFilter: options.attributeFilter } : {}),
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
}

export const waitNodeWithSignal = <T extends Element = HTMLElement>(
  selectorOrFinder: string | (() => T | null | undefined),
  options?: WaitDomOptions
) =>
  waitForDom(() => {
    if (typeof selectorOrFinder === "function") return selectorOrFinder() ?? null;
    const root = options?.root ?? (typeof document !== "undefined" ? document : null);
    return root?.querySelector?.<T>(selectorOrFinder) ?? null;
  }, options);

export const waitNodeListWithSignal = <T extends Element = HTMLElement>(selector: string, options?: WaitDomOptions) =>
  waitForDom(() => {
    const root = options?.root ?? (typeof document !== "undefined" ? document : null);
    const nodes = root?.querySelectorAll?.<T>(selector);
    return nodes?.length ? Array.from(nodes) : null;
  }, options);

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
  const subscriptions = new Map<string, { ids: Set<string>; listenerId: number }>();
  const dirtyIds = new Set<string>();
  let nextSeq = 0;
  let started = false;
  let batchDepth = 0;
  let reconciling = false;
  let routeWork: RouteWork | undefined;
  let currentBeforeUrl: string | null = null;

  const getCurrentRoute = () =>
    routeWork?.phase === "commit" ? routeWork.route : (options.getRouteSnapshot?.() ?? DouYinRouter.getSnapshot());

  const unmountEntry = (entry: FeatureEntry) => {
    const instance = entry.instance;
    if (!instance) return;
    // 先摘除实例，再执行可能同步重入的 abort 和业务清理。
    entry.instance = null;
    entry.generation++;
    entry.unmountCount++;
    instance.listeners.clear();
    DouYinPerformance.measure(`douyin.feature.unmount.${entry.definition.scope}`, () => instance.resources.release(), {
      id: entry.id,
      scope: entry.definition.scope,
      cleanupCount: instance.resources.cleanups.length,
    });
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

  const mountEntry = (entry: FeatureEntry, stateKey: string, route: DouYinRouteSnapshot, beforeUrl: string | null) => {
    const { id, definition } = entry;
    const { scope } = definition;
    const generation = ++entry.generation;
    const resources = new MountResources((phase, error) => {
      if (!entry.instance || entry.instance.resources === resources) entry.lastError = error;
      log.error(`[FeatureRuntime:${runtimeName}] ${phase} failed`, { id, scope, error });
    });
    const instance: FeatureInstance = {
      resources,
      listeners: new Set(),
      stateKey,
      waitingDomReady: Boolean(definition.waitDomReady),
    };
    entry.instance = instance;
    entry.lastError = undefined;
    entry.mountCount++;

    const fail = (error: unknown) => {
      if (entry.instance === instance) {
        entry.lastError = error;
        unmountEntry(entry);
      }
      log.error(`[FeatureRuntime:${runtimeName}] mount failed`, { id, scope, error });
    };
    const executeMount = () => {
      if (entry.instance !== instance) return;
      instance.waitingDomReady = false;
      const context: FeatureContext = {
        id,
        scope,
        route,
        beforeUrl,
        generation,
        signal: resources.signal,
        settings: settingsSnapshot,
        getRoute: getCurrentRoute,
        onRouteChange(callback) {
          if (typeof callback !== "function" || resources.signal.aborted) return () => {};
          instance.listeners.add(callback);
          return () => {
            instance.listeners.delete(callback);
          };
        },
        onCleanup(fn) {
          if (typeof fn === "function") resources.add(fn);
        },
      };
      try {
        const result = DouYinPerformance.measure(
          `douyin.feature.mount.${scope}`,
          () => definition.mount(context),
          () => ({ id, scope, activeCleanupCount: resources.cleanups.length })
        );
        resources.adopt(result, fail);
      } catch (error) {
        fail(error);
      }
    };

    if (!instance.waitingDomReady) {
      executeMount();
      return;
    }
    const ready = () => {
      if (instance.waitingDomReady) executeMount();
    };
    try {
      const cancel = customWaitDomReady
        ? customWaitDomReady(resources.signal, ready)
        : onDomReady(ready, resources.signal);
      if (cancel && instance.waitingDomReady) resources.add(cancel);
    } catch (error) {
      fail(error);
    }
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

  const reconcileDirtyEntries = () => {
    const work = routeWork;
    const route = getCurrentRoute();
    const beforeUrl = currentBeforeUrl;
    const targets: FeatureEntry[] = [];
    for (const id of dirtyIds) {
      const entry = entries.get(id);
      if (entry) targets.push(entry);
    }
    dirtyIds.clear();
    const changes = targets.sort(compareEntriesAsc).map((entry) => ({
      entry,
      desired: evaluateDesiredStateKey(entry, route, beforeUrl),
    }));

    // 逆序卸载、正序挂载。业务回调改写的定义或设置留到下一轮重新求值。
    const isCurrent = (entry: FeatureEntry) =>
      entries.get(entry.id) === entry &&
      !dirtyIds.has(entry.id) &&
      (routeWork === work || !isRouteAffectedEntry(entry));
    for (let index = changes.length - 1; index >= 0; index--) {
      const { entry, desired } = changes[index];
      if (isCurrent(entry) && entry.instance && entry.instance.stateKey !== desired) unmountEntry(entry);
    }
    for (const { entry, desired } of changes) {
      if (desired === null || entry.instance || !isCurrent(entry)) continue;
      if (work?.phase === "prepare" && isRouteAffectedEntry(entry)) continue;
      mountEntry(entry, desired, route, beforeUrl);
    }
  };

  const notifySurvivors = (work: Extract<RouteWork, { phase: "commit" }>) => {
    const { survivors } = work;
    if (!survivors) return;
    work.survivors = undefined;
    for (const [entry, instance] of survivors) {
      for (const listener of Array.from(instance.listeners)) {
        if (routeWork !== work) return;
        if (entry.instance !== instance || !instance.listeners.has(listener)) continue;
        try {
          listener(work.route, currentBeforeUrl);
        } catch (error) {
          if (entry.instance === instance) entry.lastError = error;
          log.error(`[FeatureRuntime:${runtimeName}] onRouteChange failed`, {
            id: entry.id,
            scope: entry.definition.scope,
            error,
          });
        }
      }
    }
  };

  const drainDirtyQueue = () => {
    if (batchDepth || !started || reconciling) return;
    reconciling = true;
    try {
      let guard = 0;
      while (dirtyIds.size || (routeWork?.phase === "commit" && routeWork.survivors)) {
        if (++guard > 32) {
          log.error(`[FeatureRuntime:${runtimeName}] reconciliation loop limit exceeded`, {
            pendingIds: Array.from(dirtyIds),
          });
          dirtyIds.clear();
          break;
        }
        if (dirtyIds.size) reconcileDirtyEntries();
        else if (routeWork?.phase === "commit") notifySurvivors(routeWork);
      }
    } finally {
      reconciling = false;
      if (routeWork?.phase === "commit") routeWork = undefined;
    }
  };

  const markDirty = (ids: Iterable<string>) => {
    for (const id of ids) {
      if (entries.has(id)) dirtyIds.add(id);
    }
    drainDirtyQueue();
  };

  const syncEntrySubscriptions = (entry: FeatureEntry, keys?: readonly string[]) => {
    const next = new Set(keys);
    for (const key of entry.subscribedKeys) {
      if (next.has(key)) continue;
      const subscription = subscriptions.get(key)!;
      subscription.ids.delete(entry.id);
      if (!subscription.ids.size) {
        subscriptions.delete(key);
        adapter.removeValueChangeListener(subscription.listenerId);
      }
    }
    for (const key of next) {
      if (entry.subscribedKeys.has(key)) continue;
      let subscription = subscriptions.get(key);
      if (!subscription) {
        const ids = new Set<string>();
        const listenerId = adapter.addValueChangeListener(key, () => markDirty(ids));
        subscription = { ids, listenerId };
        subscriptions.set(key, subscription);
      }
      subscription.ids.add(entry.id);
    }
    entry.subscribedKeys = next;
  };

  const prepareRoute = (route: DouYinRouteSnapshot, beforeUrl: string | null) => {
    currentBeforeUrl = beforeUrl;
    started = true;
    const work: RouteWork = { phase: "prepare", route };
    routeWork = work;
    const affected = Array.from(entries.values())
      .filter((entry) => entry.instance && isRouteAffectedEntry(entry))
      .sort(compareEntriesAsc);
    for (let i = affected.length - 1; i >= 0 && routeWork === work; i--) {
      const entry = affected[i];
      const instance = entry.instance;
      if (!instance) continue;
      const { scope, remountOnRouteChange } = entry.definition;
      if (
        scope === "route-instance" ||
        (isRouteScope(scope) && remountOnRouteChange) ||
        evaluateDesiredStateKey(entry, route, beforeUrl) !== instance.stateKey
      ) {
        if (entry.instance === instance && routeWork === work) unmountEntry(entry);
      }
    }
    return routeWork === work;
  };

  const runtime: FeatureRuntime = {
    register(definition: FeatureDefinition, registerOptions: RegisterFeatureOptions = {}) {
      const { id } = definition;
      const token = Symbol(id);
      const existing = entries.get(id);
      const entry: FeatureEntry = existing ?? {
        id,
        seq: ++nextSeq,
        definition,
        leases: new Set(),
        subscribedKeys: new Set(),
        instance: null,
        generation: 0,
        mountCount: 0,
        unmountCount: 0,
      };
      if (entry.instance && !registerOptions.replace && entry.definition !== definition) {
        if (options.strictDuplicateCheck) {
          throw new Error(
            `[FeatureRuntime:${runtimeName}] duplicate registration with different definition for active feature "${id}"`
          );
        }
        if (import.meta.env.DEV) {
          log.warn(`[FeatureRuntime:${runtimeName}] duplicate registration kept active definition`, { id });
        }
      }
      runtime.batch(() => {
        if (!existing) entries.set(id, entry);
        if (registerOptions.replace) entry.leases.clear();
        entry.leases.add(token);
        if (!entry.instance || registerOptions.replace) {
          syncEntrySubscriptions(entry, definition.settings);
          entry.definition = definition;
        }
        if (autoStart) started = true;
        if (started) dirtyIds.add(id);
        if (registerOptions.replace) unmountEntry(entry);
      });
      const release = () => {
        if (entry.leases.delete(token) && !entry.leases.size && entries.get(id) === entry) runtime.unregister(id);
      };
      return Object.assign(release, { token, featureId: id, release });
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
      if (!entry) return;
      entries.delete(id);
      entry.leases.clear();
      dirtyIds.delete(id);
      syncEntrySubscriptions(entry);
      runtime.batch(() => unmountEntry(entry));
    },

    start(startOptions = {}) {
      if (startOptions.beforeUrl !== undefined) currentBeforeUrl = startOptions.beforeUrl;
      if (startOptions.route) routeWork = { phase: "commit", route: startOptions.route };
      runtime.reconcileAll();
    },

    prepareRouteTransition(nextRoute, beforeUrl = null) {
      prepareRoute(nextRoute, beforeUrl);
    },

    skipRouteTransition(route) {
      if (routeWork?.phase === "prepare" && routeWork.route.href === route.href) routeWork = undefined;
    },

    commitRouteTransition(route, beforeUrl = null) {
      currentBeforeUrl = beforeUrl;
      started = true;
      const survivors = new Map<FeatureEntry, FeatureInstance>();
      for (const entry of entries.values()) {
        if (entry.instance?.listeners.size) survivors.set(entry, entry.instance);
        if (isRouteAffectedEntry(entry)) dirtyIds.add(entry.id);
      }
      routeWork = { phase: "commit", route, survivors };
      drainDirtyQueue();
    },

    reconcileRoute(nextRoute, beforeUrl = null) {
      if (prepareRoute(nextRoute, beforeUrl)) runtime.commitRouteTransition(nextRoute, beforeUrl);
    },

    reconcileFeature(id: string) {
      started = true;
      markDirty([id]);
    },

    reconcileAll() {
      started = true;
      markDirty(entries.keys());
    },

    batch<T>(fn: () => T): T {
      batchDepth++;
      try {
        return fn();
      } finally {
        batchDepth--;
        drainDirtyQueue();
      }
    },

    cleanupScope(scope: FeatureScope) {
      const scopedEntries = Array.from(entries.values())
        .filter((entry) =>
          scope === "route" ? isRouteScope(entry.definition.scope) : entry.definition.scope === scope
        )
        .sort(compareEntriesAsc);
      const oldLeases = new Set(scopedEntries.flatMap((entry) => Array.from(entry.leases)));
      runtime.batch(() => {
        for (let i = scopedEntries.length - 1; i >= 0; i--) unmountEntry(scopedEntries[i]);
        // 旧实例的清理写回不能使其复活，新注册取得的租期仍需协调。
        for (const entry of scopedEntries) {
          if (entries.get(entry.id) === entry && Array.from(entry.leases).every((token) => oldLeases.has(token))) {
            dirtyIds.delete(entry.id);
          }
        }
      });
    },

    dispose() {
      // 清理回调可能写设置或注册功能。保持批处理，退出前统一丢弃这些未挂载的请求。
      runtime.batch(() => {
        const allEntries = Array.from(entries.values()).sort(compareEntriesAsc);
        for (let i = allEntries.length - 1; i >= 0; i--) unmountEntry(allEntries[i]);
        for (const entry of entries.values()) {
          entry.leases.clear();
          syncEntrySubscriptions(entry);
        }
        entries.clear();
        dirtyIds.clear();
        routeWork = undefined;
        currentBeforeUrl = null;
        started = false;
      });
    },

    getDiagnostics(): FeatureDiagnostic[] {
      return Array.from(entries.values())
        .sort(compareEntriesAsc)
        .map((entry) => ({
          id: entry.id,
          scope: entry.definition.scope,
          order: entry.definition.order ?? 0,
          active: entry.instance !== null,
          waitingDomReady: entry.instance?.waitingDomReady ?? false,
          stateKey: entry.instance?.stateKey ?? null,
          generation: entry.generation,
          leaseCount: entry.leases.size,
          mountCount: entry.mountCount,
          unmountCount: entry.unmountCount,
          activeCleanupCount: entry.instance?.resources.cleanups.length ?? 0,
          lastError: entry.lastError,
        }));
    },

    getActiveIds(): string[] {
      return Array.from(entries.values())
        .filter((entry) => entry.instance)
        .sort(compareEntriesAsc)
        .map((entry) => entry.id);
    },

    isRoutePending() {
      return routeWork?.phase === "prepare";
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
      let values: unknown[] | undefined;
      let enabled: boolean;
      if (options.isEnabled) {
        values = readValues(input.settings);
        enabled = options.isEnabled({ ...input, values });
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
      values ??= readValues(input.settings);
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
