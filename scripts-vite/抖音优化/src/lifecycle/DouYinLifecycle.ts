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
import { unsafeWindow } from "ViteGM";

export type DouYinLifecycleScope = "global" | "route" | "feature";
export type DouYinLifecycleCleanup = () => void;

export type DouYinLifecycleCleanupResult =
  | DouYinLifecycleCleanup
  | Element
  | null
  | undefined
  | void
  | (DouYinLifecycleCleanup | Element | null | undefined | void)[];

type DouYinLifecycleEntry = {
  id: string;
  scope: DouYinLifecycleScope;
  cleanups: DouYinLifecycleCleanup[];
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

const toCleanupList = (result: DouYinLifecycleCleanupResult): DouYinLifecycleCleanup[] => {
  const cleanupList: DouYinLifecycleCleanup[] = [];
  const append = (value: DouYinLifecycleCleanupResult) => {
    if (value == null) {
      return;
    }
    if (typeof value === "function") {
      cleanupList.push(value);
      return;
    }
    if (value instanceof Element) {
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

const cleanupEntry = (entry: DouYinLifecycleEntry) => {
  if (!entry.active) {
    return;
  }
  entry.active = false;
  entry.cleanupCount++;

  DouYinPerformance.measure(
    `douyin.lifecycle.cleanup.${entry.scope}`,
    () => {
      for (let index = entry.cleanups.length - 1; index >= 0; index--) {
        const cleanup = entry.cleanups[index];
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
    },
    {
      id: entry.id,
      scope: entry.scope,
      cleanupCount: entry.cleanups.length,
    }
  );
  entry.cleanups = [];
};

export const DouYinLifecycle = {
  register(
    id: string,
    scope: DouYinLifecycleScope,
    run: () => DouYinLifecycleCleanupResult,
    option: DouYinLifecycleRegisterOption = {}
  ) {
    const key = getEntryKey(id, scope);
    let entry = entryMap.get(key);
    if (!entry) {
      entry = {
        id,
        scope,
        cleanups: [],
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

    try {
      entry.cleanups = toCleanupList(
        DouYinPerformance.measure(`douyin.lifecycle.register.${scope}`, run, () => ({
          id,
          scope,
          activeCleanupCount: entry.cleanups.length,
        }))
      );
      entry.active = true;
      entry.lastError = undefined;
    } catch (error) {
      entry.lastError = error;
      entry.cleanups = [];
      entry.active = false;
      log.error("[DouYinLifecycle] register failed", {
        id,
        scope,
        error,
      });
      throw error;
    }

    return entry;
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
