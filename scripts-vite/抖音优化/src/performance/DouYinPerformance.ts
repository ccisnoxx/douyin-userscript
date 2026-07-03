/**
 * In-memory performance diagnostics for the Douyin userscript.
 *
 * Diagnostics are disabled by default and never write to GM storage. High
 * frequency paths only update aggregate counters while enabled; callers should
 * use `table()` or `snapshot()` manually instead of logging every event.
 */
import { unsafeWindow } from "ViteGM";

export type DouYinPerformanceMeta = Record<string, unknown>;

type MetaInput = DouYinPerformanceMeta | (() => DouYinPerformanceMeta | undefined) | undefined;

type DurationEntry = {
  key: string;
  count: number;
  totalMs: number;
  maxMs: number;
  lastMs: number;
  slowCount: number;
  lastTime: string;
  lastMeta?: DouYinPerformanceMeta;
};

type CounterEntry = {
  key: string;
  count: number;
  total: number;
  last: number;
  lastTime: string;
  lastMeta?: DouYinPerformanceMeta;
};

type GaugeEntry = {
  key: string;
  value: number;
  max: number;
  min: number;
  count: number;
  lastTime: string;
  lastMeta?: DouYinPerformanceMeta;
};

type SlowCallEntry = {
  key: string;
  durationMs: number;
  time: string;
  meta?: DouYinPerformanceMeta;
};

type LongTaskEntry = {
  name: string;
  durationMs: number;
  startTime: number;
  time: string;
};

type FormattedDurationEntry = DurationEntry & {
  avgMs: number;
};

const SLOW_THRESHOLD_MS = 16;
const MAX_RECENT_SLOW_CALLS = 30;
const MAX_LONG_TASKS = 30;

const durationMap = new Map<string, DurationEntry>();
const counterMap = new Map<string, CounterEntry>();
const gaugeMap = new Map<string, GaugeEntry>();
const recentSlowCalls: SlowCallEntry[] = [];
const longTasks: LongTaskEntry[] = [];

let enabled = false;
let longTaskObserver: PerformanceObserver | undefined;
let longTaskSupported: boolean | undefined;
let longTaskUnavailableReason: string | undefined;

const nowTime = () => new Date().toISOString();

const roundMs = (value: number) => Math.round(value * 100) / 100;

const pushBounded = <T>(list: T[], value: T, maxLength: number) => {
  list.push(value);
  if (list.length > maxLength) {
    list.splice(0, list.length - maxLength);
  }
};

const resolveMeta = (meta: MetaInput): DouYinPerformanceMeta | undefined => {
  if (typeof meta !== "function") {
    return meta;
  }
  try {
    return meta();
  } catch {
    return {
      metaError: "meta resolver failed",
    };
  }
};

const formatDurationEntry = (entry: DurationEntry): FormattedDurationEntry => ({
  ...entry,
  totalMs: roundMs(entry.totalMs),
  avgMs: roundMs(entry.count ? entry.totalMs / entry.count : 0),
  maxMs: roundMs(entry.maxMs),
  lastMs: roundMs(entry.lastMs),
});

const isThenable = <T>(value: T | PromiseLike<T>): value is PromiseLike<T> => {
  return typeof value === "object" && value != null && typeof Reflect.get(value, "then") === "function";
};

const detectLongTaskSupport = () => {
  if (typeof longTaskSupported === "boolean") {
    return longTaskSupported;
  }
  if (typeof PerformanceObserver === "undefined") {
    longTaskSupported = false;
    longTaskUnavailableReason = "PerformanceObserver unavailable";
    return false;
  }
  const supportedEntryTypes = PerformanceObserver.supportedEntryTypes;
  longTaskSupported = Array.isArray(supportedEntryTypes) && supportedEntryTypes.includes("longtask");
  if (!longTaskSupported) {
    longTaskUnavailableReason = "longtask entry type unavailable";
  }
  return longTaskSupported;
};

const stopLongTaskObserver = () => {
  if (!longTaskObserver) {
    return;
  }
  longTaskObserver.disconnect();
  longTaskObserver = undefined;
};

const startLongTaskObserver = () => {
  if (longTaskObserver || !detectLongTaskSupport()) {
    return;
  }
  try {
    longTaskObserver = new PerformanceObserver((list) => {
      if (!enabled) {
        return;
      }
      list.getEntries().forEach((entry) => {
        if (entry.duration < 50) {
          return;
        }
        pushBounded(
          longTasks,
          {
            name: entry.name,
            durationMs: roundMs(entry.duration),
            startTime: roundMs(entry.startTime),
            time: nowTime(),
          },
          MAX_LONG_TASKS
        );
      });
    });
    longTaskObserver.observe({
      entryTypes: ["longtask"],
    });
    longTaskUnavailableReason = undefined;
  } catch (error) {
    longTaskSupported = false;
    longTaskUnavailableReason = error instanceof Error ? error.message : "longtask observer failed";
    stopLongTaskObserver();
  }
};

export const DouYinPerformance = {
  enable() {
    enabled = true;
    startLongTaskObserver();
    return this.snapshot();
  },

  disable() {
    enabled = false;
    stopLongTaskObserver();
    return this.snapshot();
  },

  isEnabled() {
    return enabled;
  },

  reset() {
    durationMap.clear();
    counterMap.clear();
    gaugeMap.clear();
    recentSlowCalls.length = 0;
    longTasks.length = 0;
    return this.snapshot();
  },

  record(key: string, durationMs: number, meta?: MetaInput) {
    if (!enabled || !Number.isFinite(durationMs)) {
      return;
    }
    const resolvedMeta = resolveMeta(meta);
    const entry =
      durationMap.get(key) ??
      ({
        key,
        count: 0,
        totalMs: 0,
        maxMs: 0,
        lastMs: 0,
        slowCount: 0,
        lastTime: "",
      } satisfies DurationEntry);
    entry.count++;
    entry.totalMs += durationMs;
    entry.maxMs = Math.max(entry.maxMs, durationMs);
    entry.lastMs = durationMs;
    entry.lastTime = nowTime();
    entry.lastMeta = resolvedMeta;
    if (durationMs >= SLOW_THRESHOLD_MS) {
      entry.slowCount++;
      pushBounded(
        recentSlowCalls,
        {
          key,
          durationMs: roundMs(durationMs),
          time: entry.lastTime,
          meta: resolvedMeta,
        },
        MAX_RECENT_SLOW_CALLS
      );
    }
    durationMap.set(key, entry);
  },

  measure<T>(key: string, fn: () => T, meta?: MetaInput): T {
    if (!enabled) {
      return fn();
    }
    const startedAt = performance.now();
    try {
      const result = fn();
      if (isThenable(result)) {
        return result.then(
          (value) => {
            this.record(key, performance.now() - startedAt, meta);
            return value;
          },
          (error) => {
            this.record(key, performance.now() - startedAt, () => ({
              ...resolveMeta(meta),
              errored: true,
            }));
            throw error;
          }
        ) as T;
      }
      this.record(key, performance.now() - startedAt, meta);
      return result;
    } catch (error) {
      this.record(key, performance.now() - startedAt, () => ({
        ...resolveMeta(meta),
        errored: true,
      }));
      throw error;
    }
  },

  increment(key: string, count: number = 1, meta?: MetaInput) {
    if (!enabled || !Number.isFinite(count)) {
      return;
    }
    const entry =
      counterMap.get(key) ??
      ({
        key,
        count: 0,
        total: 0,
        last: 0,
        lastTime: "",
      } satisfies CounterEntry);
    entry.count++;
    entry.total += count;
    entry.last = count;
    entry.lastTime = nowTime();
    entry.lastMeta = resolveMeta(meta);
    counterMap.set(key, entry);
  },

  gauge(key: string, value: number, meta?: MetaInput) {
    if (!enabled || !Number.isFinite(value)) {
      return;
    }
    const entry =
      gaugeMap.get(key) ??
      ({
        key,
        value,
        max: value,
        min: value,
        count: 0,
        lastTime: "",
      } satisfies GaugeEntry);
    entry.value = value;
    entry.max = Math.max(entry.max, value);
    entry.min = Math.min(entry.min, value);
    entry.count++;
    entry.lastTime = nowTime();
    entry.lastMeta = resolveMeta(meta);
    gaugeMap.set(key, entry);
  },

  snapshot() {
    const durations = Array.from(durationMap.values())
      .map((entry) => formatDurationEntry(entry))
      .sort((a, b) => b.totalMs - a.totalMs);
    const counters = Array.from(counterMap.values()).sort((a, b) => b.total - a.total);
    const gauges = Array.from(gaugeMap.values()).sort((a, b) => b.value - a.value);
    return {
      enabled,
      slowThresholdMs: SLOW_THRESHOLD_MS,
      durations,
      counters,
      gauges,
      recentSlowCalls: [...recentSlowCalls],
      longTask: {
        supported: detectLongTaskSupport(),
        active: Boolean(longTaskObserver),
        unavailableReason: longTaskUnavailableReason,
        count: longTasks.length,
        recent: [...longTasks],
      },
    };
  },

  table() {
    const snapshot = this.snapshot();
    console.table(snapshot.durations);
    if (snapshot.counters.length) {
      console.table(snapshot.counters);
    }
    if (snapshot.gauges.length) {
      console.table(snapshot.gauges);
    }
    return snapshot;
  },
};

Reflect.set(unsafeWindow, "__DY_PERF__", DouYinPerformance);
