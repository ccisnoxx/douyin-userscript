/**
 * Internal lifecycle registry for resources that outlive a single function call.
 *
 * Scopes:
 * - global: registered once for the whole userscript runtime.
 * - route: cleared and recreated on Douyin SPA URL changes.
 * - feature: cleared when a menu-controlled feature is reloaded or disabled.
 */
import { log } from "@/env";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter, type DouYinRouteSnapshot } from "@/router/DouYinRouter";
import { unsafeWindow } from "ViteGM";

export type DouYinLifecycleScope = "global" | "route" | "feature";
export type DouYinLifecycleCleanup = () => void;

export type DouYinLifecycleSyncCleanupResult =
  | DouYinLifecycleCleanup
  | Element
  | null
  | undefined
  | void
  | (DouYinLifecycleCleanup | Element | null | undefined | void)[];

export type DouYinLifecycleCleanupResult = DouYinLifecycleSyncCleanupResult | Promise<DouYinLifecycleSyncCleanupResult>;

export type DouYinLifecycleContext = {
  readonly signal: AbortSignal;
  readonly route: DouYinRouteSnapshot;
  readonly generation: number;
};

type DouYinLifecycleEntry = {
  id: string;
  scope: DouYinLifecycleScope;
  cleanups: DouYinLifecycleCleanup[];
  abortController: AbortController | null;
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

const isThenable = (value: unknown): value is PromiseLike<DouYinLifecycleSyncCleanupResult> => {
  return typeof value === "object" && value != null && typeof Reflect.get(value, "then") === "function";
};

const toCleanupList = (result: DouYinLifecycleSyncCleanupResult): DouYinLifecycleCleanup[] => {
  const cleanupList: DouYinLifecycleCleanup[] = [];
  const append = (value: DouYinLifecycleSyncCleanupResult) => {
    if (value == null) {
      return;
    }
    if (typeof value === "function") {
      cleanupList.push(value);
      return;
    }
    if (typeof Element !== "undefined" && value instanceof Element) {
      cleanupList.push(() => {
        value.remove();
      });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => append(item));
    }
  };

  append(result);
  return cleanupList;
};

const runCleanupList = (entry: DouYinLifecycleEntry, cleanups: DouYinLifecycleCleanup[]) => {
  for (let index = cleanups.length - 1; index >= 0; index--) {
    const cleanup = cleanups[index];
    try {
      cleanup();
    } catch (error) {
      entry.lastError = error;
      log.error("[DouYinLifecycle] cleanup failed", {
        id: entry.id,
        scope: entry.scope,
        error,
      });
    }
  }
};

const cleanupEntry = (entry: DouYinLifecycleEntry) => {
  if (!entry.active) {
    return;
  }
  entry.active = false;
  entry.generation++;
  entry.cleanupCount++;

  const pendingCleanups = entry.cleanups;
  entry.cleanups = [];

  const controller = entry.abortController;
  entry.abortController = null;
  if (controller && !controller.signal.aborted) {
    try {
      controller.abort();
    } catch (error) {
      entry.lastError = error;
      log.error("[DouYinLifecycle] abort failed", {
        id: entry.id,
        scope: entry.scope,
        error,
      });
    }
  }

  DouYinPerformance.measure(
    `douyin.lifecycle.cleanup.${entry.scope}`,
    () => {
      runCleanupList(entry, pendingCleanups);
    },
    {
      id: entry.id,
      scope: entry.scope,
      cleanupCount: pendingCleanups.length,
    }
  );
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
        cleanups: [],
        abortController: null,
        generation: 0,
        registerCount: 0,
        cleanupCount: 0,
        active: false,
      };
      entryMap.set(key, entry);
    }

    entry.registerCount++;
    if (entry.active && option.singleton) {
      return entry;
    }
    if (entry.active) {
      cleanupEntry(entry);
    }

    const abortController = new AbortController();
    const currentGeneration = ++entry.generation;
    const context: DouYinLifecycleContext = {
      signal: abortController.signal,
      route: DouYinRouter.getSnapshot(),
      generation: currentGeneration,
    };

    entry.abortController = abortController;
    entry.cleanups = [];
    entry.active = true;
    entry.lastError = undefined;

    try {
      const rawResult = DouYinPerformance.measure(
        `douyin.lifecycle.register.${scope}`,
        () => run(context),
        () => ({
          id,
          scope,
          activeCleanupCount: entry!.cleanups.length,
        })
      );

      if (isThenable(rawResult)) {
        Promise.resolve(rawResult).then(
          (resolvedResult) => {
            const resolvedCleanups = toCleanupList(resolvedResult);
            if (!resolvedCleanups.length) {
              return;
            }
            if (!entry!.active || entry!.generation !== currentGeneration || abortController.signal.aborted) {
              // Mount settled after cleanup/re-register: tear down leaked resources immediately.
              runCleanupList(entry!, resolvedCleanups);
              return;
            }
            entry!.cleanups.push(...resolvedCleanups);
          },
          (error) => {
            if (entry!.generation === currentGeneration) {
              entry!.lastError = error;
              entry!.active = false;
              entry!.abortController = null;
              if (!abortController.signal.aborted) {
                abortController.abort();
              }
            }
            log.error("[DouYinLifecycle] async register failed", {
              id,
              scope,
              error,
            });
          }
        );
      } else {
        const syncCleanups = toCleanupList(rawResult);
        if (!entry.active || entry.generation !== currentGeneration || abortController.signal.aborted) {
          runCleanupList(entry, syncCleanups);
        } else {
          entry.cleanups.push(...syncCleanups);
        }
      }
    } catch (error) {
      entry.lastError = error;
      entry.cleanups = [];
      entry.active = false;
      entry.abortController = null;
      if (!abortController.signal.aborted) {
        abortController.abort();
      }
      log.error("[DouYinLifecycle] register failed", {
        id,
        scope,
        error,
      });
      throw error;
    }

    return entry;
  },

  getActiveSignal(id: string, scope: DouYinLifecycleScope): AbortSignal | undefined {
    const entry = entryMap.get(getEntryKey(id, scope));
    return entry?.active ? entry.abortController?.signal : undefined;
  },

  cleanup(id: string, scope?: DouYinLifecycleScope) {
    const entries = scope
      ? [entryMap.get(getEntryKey(id, scope))]
      : Array.from(entryMap.values()).filter((entry) => entry.id === id);
    entries.forEach((entry) => {
      if (entry) {
        cleanupEntry(entry);
      }
    });
  },

  cleanupScope(scope: DouYinLifecycleScope) {
    entryMap.forEach((entry) => {
      if (entry.scope === scope) {
        cleanupEntry(entry);
      }
    });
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
