/**
 * Internal lifecycle registry for resources that outlive a single function call.
 *
 * Scopes:
 * - global: registered once for the whole userscript runtime.
 * - route: cleared and recreated on Douyin SPA URL changes.
 * - feature: cleared when a menu-controlled feature is reloaded or disabled.
 */
import { MountResources, type Cleanup, type MountResult, type SyncMountResult } from "@/runtime/MountResources";
import { log } from "@/env";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter, type DouYinRouteSnapshot } from "@/router/DouYinRouter";
import { unsafeWindow } from "ViteGM";

export type DouYinLifecycleScope = "global" | "route" | "feature";
export type DouYinLifecycleCleanup = Cleanup;
export type DouYinLifecycleSyncCleanupResult = SyncMountResult;
export type DouYinLifecycleCleanupResult = MountResult;

export type DouYinLifecycleContext = {
  readonly signal: AbortSignal;
  readonly route: DouYinRouteSnapshot;
  readonly generation: number;
};

type DouYinLifecycleEntry = {
  id: string;
  scope: DouYinLifecycleScope;
  mount: MountResources | null;
  readonly cleanups: DouYinLifecycleCleanup[];
  readonly abortController: AbortController | null;
  generation: number;
  registerCount: number;
  cleanupCount: number;
  active: boolean;
  lastError?: unknown;
};

type DouYinLifecycleRegisterOption = {
  /**
   * Keep the currently active entry and skip `run` on later registrations.
   * This is intended for global singleton resources.
   */
  singleton?: boolean;
};

type DouYinLifecycleDiagnostic = {
  id: string;
  scope: DouYinLifecycleScope;
  registerCount: number;
  cleanupCount: number;
  active: boolean;
  activeCleanupCount: number;
  lastError?: unknown;
};

const entryMap = new Map<string, DouYinLifecycleEntry>();

const getEntryKey = (id: string, scope: DouYinLifecycleScope) => `${scope}:${id}`;

const cleanupEntry = (entry: DouYinLifecycleEntry) => {
  const mount = entry.mount;
  if (!mount) return;
  entry.mount = null;
  entry.generation++;
  entry.cleanupCount++;
  DouYinPerformance.measure(`douyin.lifecycle.cleanup.${entry.scope}`, () => mount.release(), {
    id: entry.id,
    scope: entry.scope,
    cleanupCount: mount.cleanups.length,
  });
};

const cleanupMatching = (matches: (entry: DouYinLifecycleEntry) => boolean) => {
  const snapshot = new Map<DouYinLifecycleEntry, MountResources>();
  for (const entry of entryMap.values()) {
    if (entry.mount && matches(entry)) snapshot.set(entry, entry.mount);
  }
  for (const [entry, mount] of snapshot) {
    if (entry.mount === mount) cleanupEntry(entry);
  }
};

export const DouYinLifecycle = {
  register(
    id: string,
    scope: DouYinLifecycleScope,
    run: (context: DouYinLifecycleContext) => DouYinLifecycleCleanupResult,
    option: DouYinLifecycleRegisterOption = {}
  ) {
    const key = getEntryKey(id, scope);
    let entry = entryMap.get(key);
    if (!entry) {
      entry = {
        id,
        scope,
        mount: null,
        get active() {
          return this.mount !== null;
        },
        get abortController() {
          return this.mount?.controller ?? null;
        },
        get cleanups() {
          return this.mount?.cleanups ?? [];
        },
        generation: 0,
        registerCount: 0,
        cleanupCount: 0,
      };
      entryMap.set(key, entry);
    }

    entry.registerCount++;
    if (entry.active && option.singleton) {
      return entry;
    }
    if (entry.mount) {
      const previousGeneration = entry.generation;
      cleanupEntry(entry);
      // 清理期间若有更新的注册，即便它又卸载了，本次注册也不再接管。
      if (entry.generation !== previousGeneration + 1) return entry;
    }

    const current = entry;
    const generation = ++current.generation;
    const mount = new MountResources((phase, error) => {
      if (!current.mount || current.mount === mount) current.lastError = error;
      log.error(`[DouYinLifecycle] ${phase} failed`, { id, scope, error });
    });
    current.mount = mount;
    current.lastError = undefined;
    const fail = (error: unknown) => {
      if (current.mount === mount) {
        current.lastError = error;
        current.mount = null;
        mount.release();
      }
      log.error("[DouYinLifecycle] register failed", { id, scope, error });
    };
    try {
      const context = { signal: mount.signal, route: DouYinRouter.getSnapshot(), generation };
      const result = DouYinPerformance.measure(
        `douyin.lifecycle.register.${scope}`,
        () => run(context),
        () => ({ id, scope, activeCleanupCount: mount.cleanups.length })
      );
      mount.adopt(result, fail);
    } catch (error) {
      fail(error);
      throw error;
    }

    return entry;
  },

  getActiveSignal(id: string, scope: DouYinLifecycleScope): AbortSignal | undefined {
    const entry = entryMap.get(getEntryKey(id, scope));
    return entry?.mount?.signal;
  },

  cleanup(id: string, scope?: DouYinLifecycleScope) {
    if (scope) {
      const entry = entryMap.get(getEntryKey(id, scope));
      if (entry) cleanupEntry(entry);
    } else {
      cleanupMatching((entry) => entry.id === id);
    }
  },

  cleanupScope(scope: DouYinLifecycleScope) {
    cleanupMatching((entry) => entry.scope === scope);
  },

  getDiagnostics(): DouYinLifecycleDiagnostic[] {
    return Array.from(entryMap.values()).map((entry) => ({
      id: entry.id,
      scope: entry.scope,
      registerCount: entry.registerCount,
      cleanupCount: entry.cleanupCount,
      active: entry.active,
      activeCleanupCount: entry.cleanups.length,
      lastError: entry.lastError,
    }));
  },
};

if (import.meta.env.DEV) {
  Reflect.set(unsafeWindow, "DouYinLifecycle", DouYinLifecycle);
}
