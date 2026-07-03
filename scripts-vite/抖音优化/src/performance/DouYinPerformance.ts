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

type PerfEventKind = "duration" | "counter" | "gauge" | "manual";

type PerfEvent = {
  key: string;
  kind: PerfEventKind;
  time: string;
  timeOriginOffsetMs: number;
  durationMs?: number;
  meta?: DouYinPerformanceMeta;
};

type LongTaskEntry = {
  name: string;
  durationMs: number;
  startTime: number;
  time: string;
};

type PerfEventWithDelta = PerfEvent & {
  deltaMsFromLongTaskStart: number;
};

type LongTaskEventEdge = PerfEventWithDelta | undefined;

type FormattedLongTaskEntry = LongTaskEntry & {
  nearbyEventCount: number;
  nearbyEvents: PerfEventWithDelta[];
  nearestBeforeEvent?: LongTaskEventEdge;
  nearestAfterEvent?: LongTaskEventEdge;
};

type FormattedDurationEntry = DurationEntry & {
  avgMs: number;
};

const SLOW_THRESHOLD_MS = 16;
const MAX_RECENT_SLOW_CALLS = 30;
const MAX_LONG_TASKS = 30;
const MAX_RECENT_EVENTS = 400;
const SNAPSHOT_RECENT_EVENT_COUNT = 50;
const LONG_TASK_EVENT_BEFORE_WINDOW_MS = 2000;
const LONG_TASK_EVENT_AFTER_WINDOW_MS = 500;
const MAX_META_DEPTH = 3;
const MAX_META_OBJECT_KEYS = 20;
const MAX_META_ARRAY_LENGTH = 20;
const MAX_META_STRING_LENGTH = 200;

const URL_META_KEY_PATTERN = /(url|href)$/i;
const SENSITIVE_META_KEYS = new Set(["webid", "uifid", "verifyfp", "fp", "mstoken", "a_bogus", "cookie"]);

const durationMap = new Map<string, DurationEntry>();
const counterMap = new Map<string, CounterEntry>();
const gaugeMap = new Map<string, GaugeEntry>();
const recentSlowCalls: SlowCallEntry[] = [];
const longTasks: LongTaskEntry[] = [];
const recentEvents: PerfEvent[] = [];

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

const isObjectLike = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value != null;
};

const isSensitiveMetaKey = (key: string) => {
  const normalizedKey = key.toLowerCase();
  return SENSITIVE_META_KEYS.has(normalizedKey) || normalizedKey.includes("token");
};

const isUrlMetaKey = (key: string) => URL_META_KEY_PATTERN.test(key);

const summarizeUrl = (value: string): DouYinPerformanceMeta | undefined => {
  try {
    const baseUrl = typeof globalThis.location === "object" ? globalThis.location.origin : undefined;
    const url = new URL(value, baseUrl);
    return {
      origin: url.origin,
      pathname: url.pathname,
    };
  } catch {
    return undefined;
  }
};

const sanitizeString = (value: string, key?: string): unknown => {
  const urlSummary = summarizeUrl(value);
  if (urlSummary && (isUrlMetaKey(key ?? "") || /https?:\/\//i.test(value))) {
    return urlSummary;
  }
  if (key != null && isUrlMetaKey(key)) {
    return "[redacted-url]";
  }
  if (/([?&](webid|uifid|verifyFp|fp|msToken|a_bogus|token)=)/i.test(value)) {
    return "[redacted-sensitive-string]";
  }
  return value.length > MAX_META_STRING_LENGTH ? `${value.slice(0, MAX_META_STRING_LENGTH)}...` : value;
};

const getObjectType = (value: object) => Object.prototype.toString.call(value).slice(8, -1);

const isReactLikeObject = (value: Record<string, unknown>) => {
  return (
    ("memoizedProps" in value && ("return" in value || "child" in value || "alternate" in value)) ||
    "reactFiber" in value ||
    "reactContainer" in value
  );
};

const sanitizeMetaValue = (value: unknown, key: string | undefined, depth: number, seen: WeakSet<object>): unknown => {
  if (value == null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return sanitizeString(value, key);
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "function") {
    return "[Function]";
  }
  if (!isObjectLike(value)) {
    return `[${typeof value}]`;
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  if (typeof URL !== "undefined" && value instanceof URL) {
    return {
      origin: value.origin,
      pathname: value.pathname,
    };
  }
  if (typeof Element !== "undefined" && value instanceof Element) {
    return {
      type: "Element",
      tagName: value.tagName,
    };
  }
  if (typeof Event !== "undefined" && value instanceof Event) {
    return {
      type: "Event",
      eventType: value.type,
    };
  }
  if (isReactLikeObject(value)) {
    return {
      type: "ReactObject",
    };
  }
  if (depth >= MAX_META_DEPTH) {
    return {
      type: getObjectType(value),
    };
  }

  seen.add(value);
  if (Array.isArray(value)) {
    const sanitizedArray = value
      .slice(0, MAX_META_ARRAY_LENGTH)
      .map((item) => sanitizeMetaValue(item, undefined, depth + 1, seen));
    if (value.length > MAX_META_ARRAY_LENGTH) {
      sanitizedArray.push(`[+${value.length - MAX_META_ARRAY_LENGTH} more]`);
    }
    return sanitizedArray;
  }

  const result: DouYinPerformanceMeta = {};
  Object.entries(value)
    .slice(0, MAX_META_OBJECT_KEYS)
    .forEach(([entryKey, entryValue]) => {
      if (isSensitiveMetaKey(entryKey)) {
        result[entryKey] = "[redacted]";
        return;
      }
      result[entryKey] = sanitizeMetaValue(entryValue, entryKey, depth + 1, seen);
    });
  const entryCount = Object.keys(value).length;
  if (entryCount > MAX_META_OBJECT_KEYS) {
    result.__truncatedKeys = entryCount - MAX_META_OBJECT_KEYS;
  }
  return result;
};

/**
 * Snapshot metadata must stay safe to copy from DevTools: URL query strings,
 * DOM nodes, React internals, functions, and large payloads are summarized
 * before they enter any aggregate or recent-event buffer.
 */
const sanitizeMeta = (meta: DouYinPerformanceMeta | undefined): DouYinPerformanceMeta | undefined => {
  if (!meta) {
    return undefined;
  }
  const sanitized = sanitizeMetaValue(meta, undefined, 0, new WeakSet<object>());
  if (!isObjectLike(sanitized) || Array.isArray(sanitized)) {
    return undefined;
  }
  return sanitized;
};

const resolveMeta = (meta: MetaInput): DouYinPerformanceMeta | undefined => {
  let resolvedMeta: DouYinPerformanceMeta | undefined;
  if (typeof meta !== "function") {
    resolvedMeta = meta;
  } else {
    try {
      resolvedMeta = meta();
    } catch {
      resolvedMeta = {
        metaError: "meta resolver failed",
      };
    }
  }
  return sanitizeMeta(resolvedMeta);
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

const pushPerfEvent = (kind: PerfEventKind, key: string, meta?: DouYinPerformanceMeta, durationMs?: number) => {
  if (!enabled) {
    return;
  }
  pushBounded(
    recentEvents,
    {
      key,
      kind,
      time: nowTime(),
      timeOriginOffsetMs: roundMs(performance.now()),
      durationMs: durationMs == null ? undefined : roundMs(durationMs),
      meta,
    },
    MAX_RECENT_EVENTS
  );
};

const withLongTaskDelta = (event: PerfEvent, longTaskStartTime: number): PerfEventWithDelta => ({
  ...event,
  deltaMsFromLongTaskStart: roundMs(event.timeOriginOffsetMs - longTaskStartTime),
});

const formatLongTaskEntry = (entry: LongTaskEntry): FormattedLongTaskEntry => {
  // Long-task attribution is an evidence window, not an automatic blame rule:
  // keep bounded plugin events from 2s before the task through 500ms after it.
  const windowStart = entry.startTime - LONG_TASK_EVENT_BEFORE_WINDOW_MS;
  const windowEnd = entry.startTime + entry.durationMs + LONG_TASK_EVENT_AFTER_WINDOW_MS;
  const nearbyEvents = recentEvents
    .filter((event) => event.timeOriginOffsetMs >= windowStart && event.timeOriginOffsetMs <= windowEnd)
    .map((event) => withLongTaskDelta(event, entry.startTime));
  const beforeEvent = [...recentEvents].reverse().find((event) => event.timeOriginOffsetMs <= entry.startTime);
  const afterEvent = recentEvents.find((event) => event.timeOriginOffsetMs >= entry.startTime);

  return {
    ...entry,
    nearbyEventCount: nearbyEvents.length,
    nearbyEvents,
    nearestBeforeEvent: beforeEvent ? withLongTaskDelta(beforeEvent, entry.startTime) : undefined,
    nearestAfterEvent: afterEvent ? withLongTaskDelta(afterEvent, entry.startTime) : undefined,
  };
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
    recentEvents.length = 0;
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
    pushPerfEvent("duration", key, resolvedMeta, durationMs);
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
    pushPerfEvent("counter", key, entry.lastMeta);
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
    pushPerfEvent("gauge", key, entry.lastMeta);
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
      events: recentEvents.slice(-SNAPSHOT_RECENT_EVENT_COUNT),
      longTask: {
        supported: detectLongTaskSupport(),
        active: Boolean(longTaskObserver),
        unavailableReason: longTaskUnavailableReason,
        count: longTasks.length,
        eventWindowMs: {
          before: LONG_TASK_EVENT_BEFORE_WINDOW_MS,
          after: LONG_TASK_EVENT_AFTER_WINDOW_MS,
        },
        recent: longTasks.map((entry) => formatLongTaskEntry(entry)),
      },
      privacy: {
        urlQueryRedacted: true,
        sensitiveMetaRedacted: true,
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
    if (snapshot.longTask.recent.length) {
      console.table(
        snapshot.longTask.recent.map((entry) => ({
          durationMs: entry.durationMs,
          startTime: entry.startTime,
          nearbyEventCount: entry.nearbyEventCount,
          nearestBeforeKey: entry.nearestBeforeEvent?.key,
          nearestBeforeDeltaMs: entry.nearestBeforeEvent?.deltaMsFromLongTaskStart,
          nearestAfterKey: entry.nearestAfterEvent?.key,
          nearestAfterDeltaMs: entry.nearestAfterEvent?.deltaMsFromLongTaskStart,
        }))
      );
    }
    return snapshot;
  },
};

Reflect.set(unsafeWindow, "__DY_PERF__", DouYinPerformance);
