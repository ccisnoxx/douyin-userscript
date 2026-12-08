/**
 * Shared MutationObserver scheduler for high-frequency Douyin UI enhancement scans.
 *
 * The scheduler intentionally reuses observers only by identical target/config
 * groups instead of owning one global observer, so unrelated page lifecycles
 * remain independently removable.
 *
 * Tasks receive a coalesced `DouYinMutationBatch` on each run while remaining
 * backward-compatible with zero-argument callbacks. Incremental node lists are
 * extracted lazily so legacy callers pay no extraction overhead.
 */
import { log } from "@/env";
import { DouYinPerformance, type DouYinPerformanceMeta } from "@/performance/DouYinPerformance";

export type DouYinMutationSchedulerScope = "player" | "filter" | "live" | "recommend" | "search" | "account" | "common";

export type DouYinMutationSchedulerPriority = "frame" | "idle";

export type DouYinMutationBatchReason = "immediate" | "mutation" | "dirty" | "overflow";

export type DouYinMutationGateBypassReason = "recordCount" | "timeBudget";

export type DouYinMutationSchedulerErrorPolicy = "log" | "disable-task" | "retry-with-backoff" | "rethrow-dev-only";

export type DouYinMutationSchedulerTaskDiagnostic = {
  id: string;
  scope: DouYinMutationSchedulerScope;
  active: boolean;
  disabled: boolean;
  disabledReason?: string;
  consecutiveErrorCount: number;
  totalErrorCount: number;
  lastError?: unknown;
  lastSuccessfulRun?: number;
};

export type DouYinMutationBatch = {
  /**
   * True when the task should scan its target root instead of relying only on
   * incremental nodes (e.g. `immediate: true` initial scan or overflow cap).
   */
  readonly isFullScan: boolean;
  /**
   * Primary trigger reason for this run.
   */
  readonly reason: DouYinMutationBatchReason;
  /**
   * Total raw MutationRecord count coalesced into this run (including records
   * dropped when downgraded to an overflow full scan).
   */
  readonly recordCount: number;
  /**
   * Coalesced raw MutationRecords for this run (empty when `isFullScan` is true).
   */
  readonly records: readonly MutationRecord[];
  /**
   * Deduplicated, still-relevant Element nodes added in this batch.
   */
  readonly addedElements: readonly Element[];
  /**
   * Deduplicated, still-relevant Element targets whose childList, attributes,
   * or characterData changed (non-Element targets resolve to `parentElement`).
   */
  readonly mutationTargets: readonly Element[];
  /**
   * Deduplicated, still-relevant Element targets from `attributes` mutations.
   */
  readonly attributeTargets: readonly Element[];
};

export type DouYinMutationCollectOptions = {
  /**
   * Root container used for full scans and ancestor containment checks.
   * Defaults to `document`.
   */
  root?: ParentNode;
  /**
   * Whether to also resolve `batch.mutationTargets` via `matches` / `closest`.
   * Keep enabled when child mutations inside an already-mounted container must
   * re-check that container (e.g. control bars or dialogs). Defaults to `true`.
   */
  includeTargets?: boolean;
  /**
   * Whether `root` itself is eligible to match `selectors` when `root` is an
   * `Element`. Defaults to `true` so full scans and incremental scans have
   * identical semantics when the observer target itself matches the selector.
   */
  includeRoot?: boolean;
};

export type DouYinMutationSchedulerTask = {
  id: string;
  scope: DouYinMutationSchedulerScope;
  target: Node | Document;
  config: MutationObserverInit;
  /**
   * Native CSS selectors that can wake this task. Empty means every mutation in
   * the observer group is relevant.
   */
  mutationSelectors?: string[];
  /**
   * Alias for `mutationSelectors`, explicitly distinguishing lightweight wake
   * selectors from task-internal collect selectors.
   */
  wakeSelectors?: string[];
  immediate?: boolean;
  minIntervalMs?: number;
  /**
   * Scheduling lane for this task:
   * - `"frame"` (default): runs in `requestAnimationFrame`
   * - `"idle"`: runs in `requestIdleCallback` with a bounded timeout fallback
   */
  priority?: DouYinMutationSchedulerPriority;
  /** Structured failure policy (default `"disable-task"` — never pollutes `window.onerror`). */
  errorPolicy?: DouYinMutationSchedulerErrorPolicy;
  /** Consecutive error threshold before circuit-breaking under `"disable-task"`. Default: 3. */
  maxConsecutiveErrors?: number;
  onError?: (error: unknown, diagnostic: DouYinMutationSchedulerTaskDiagnostic) => void;
  run: (batch: DouYinMutationBatch) => void | Promise<void>;
  meta?: () => DouYinPerformanceMeta | undefined;
};

export type DouYinMutationSchedulerCleanup = () => void;

type IdleDeadlineLike = {
  readonly didTimeout: boolean;
  timeRemaining: () => number;
};

type RequestIdleCallbackFn = (callback: (deadline: IdleDeadlineLike) => void, options?: { timeout?: number }) => number;

type CancelIdleCallbackFn = (handle: number) => void;

type QueueFlushState = {
  callbackId?: number;
  timerId?: ReturnType<typeof setTimeout>;
  timerDueAt?: number;
};

type ScheduledTask = DouYinMutationSchedulerTask & {
  token: symbol;
  group: ObserverGroup;
  cleanup: DouYinMutationSchedulerCleanup;
  effectiveWakeSelectors: readonly string[] | undefined;
  errorPolicy: DouYinMutationSchedulerErrorPolicy;
  maxConsecutiveErrors: number;
  cleaned: boolean;
  disabled: boolean;
  disabledReason?: string;
  consecutiveErrorCount: number;
  totalErrorCount: number;
  lastError?: unknown;
  lastSuccessfulRun?: number;
  backoffUntil: number;
  pending: boolean;
  running: boolean;
  dirty: boolean;
  lastRunAt: number;
  minIntervalMs: number;
  priority: DouYinMutationSchedulerPriority;
  pendingFullScan: boolean;
  pendingReason?: DouYinMutationBatchReason;
  pendingChunks: (readonly MutationRecord[])[];
  pendingChunkRecordTotal: number;
  pendingRecordCount: number;
};

type ObserverGroup = {
  target: Node | Document;
  configKey: string;
  observer: MutationObserver;
  tasks: Map<string, ScheduledTask>;
  cachedTasks: ScheduledTask[];
  cachedScopes: DouYinMutationSchedulerScope[];
  cachedScopesJoined: string;
  cachedCallbackKey: string;
  cachedSingleScope: DouYinMutationSchedulerScope | "common";
  gateCursor: number;
  frameCursor: number;
  idleCursor: number;
  frameFlush: QueueFlushState;
  idleFlush: QueueFlushState;
};

type GateRecordEntry = {
  record: MutationRecord;
  targetElement: Element | null;
  addedContainers: (Element | DocumentFragment)[];
};

type SelectorProbeResult =
  | {
      status: "matched";
      records: readonly MutationRecord[];
    }
  | {
      status: "timeBudgetExceeded";
    };

type SchedulerCounterAggregate = {
  count: number;
  taskIdSample: string[];
};

const DEFAULT_MIN_INTERVAL_MS = 100;
const DEFAULT_PRIORITY: DouYinMutationSchedulerPriority = "frame";
const DEFAULT_ERROR_POLICY: DouYinMutationSchedulerErrorPolicy = "disable-task";
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;
const MAX_RETRY_BACKOFF_MS = 30000;
// Selector checks can be more expensive than a coalesced UI scan during large
// Douyin DOM bursts, especially for player selectors containing :has().
const MAX_SELECTOR_GATE_MUTATION_RECORDS = 40;
// Hard time budget for synchronous selector-gate work inside MutationObserver
// callbacks; remaining tasks fall back to incremental coalesced batches.
const SELECTOR_GATE_BUDGET_MS = 2;
// Bound retained MutationRecords per pending task so large hydration bursts
// downgrade cleanly to one full scan instead of accumulating detached nodes.
const MAX_PENDING_RECORDS_PER_TASK = 300;
const FRAME_SLICE_BUDGET_MS = 5;
const IDLE_SLICE_BUDGET_MS = 4;
const IDLE_CALLBACK_TIMEOUT_MS = 150;
const IDLE_FALLBACK_DELAY_MS = 32;
const MAX_DIAGNOSTIC_TASK_ID_SAMPLE = 5;

const EMPTY_RECORDS: readonly MutationRecord[] = Object.freeze([]);
const EMPTY_ELEMENTS: readonly Element[] = Object.freeze([]);

const groupsByTarget = new WeakMap<Node | Document, Map<string, ObserverGroup>>();
const tasksById = new Map<string, ScheduledTask>();

const getMutationObserverCtor = (): typeof MutationObserver => {
  const mutationObserverCtor =
    globalThis.MutationObserver ??
    (globalThis as unknown as { webkitMutationObserver?: typeof MutationObserver }).webkitMutationObserver ??
    (globalThis as unknown as { MozMutationObserver?: typeof MutationObserver }).MozMutationObserver;
  if (!mutationObserverCtor) {
    throw new Error("MutationObserver is not available");
  }
  return mutationObserverCtor;
};

const getRequestIdleCallback = (): RequestIdleCallbackFn | undefined => {
  const fn = (globalThis as unknown as { requestIdleCallback?: RequestIdleCallbackFn }).requestIdleCallback;
  return typeof fn === "function" ? fn : undefined;
};

const getCancelIdleCallback = (): CancelIdleCallbackFn | undefined => {
  const fn = (globalThis as unknown as { cancelIdleCallback?: CancelIdleCallbackFn }).cancelIdleCallback;
  return typeof fn === "function" ? fn : undefined;
};

const isThenable = (value: unknown): value is PromiseLike<unknown> => {
  return typeof value === "object" && value != null && typeof Reflect.get(value, "then") === "function";
};

const isElement = (node: unknown): node is Element => {
  return typeof Element !== "undefined" && node instanceof Element;
};

const normalizeConfig = (config: MutationObserverInit) => ({
  childList: config.childList === true,
  subtree: config.subtree === true,
  attributes: config.attributes === true || config.attributeOldValue === true || config.attributeFilter != null,
  attributeOldValue: config.attributeOldValue === true,
  attributeFilter: config.attributeFilter ? [...config.attributeFilter].sort() : null,
  characterData: config.characterData === true || config.characterDataOldValue === true,
  characterDataOldValue: config.characterDataOldValue === true,
});

const createConfigKey = (config: MutationObserverInit) => JSON.stringify(normalizeConfig(config));

const describeTarget = (target: Node | Document) => {
  if (typeof document !== "undefined") {
    if (target === document) return "document";
    if (target === document.body) return "document.body";
    if (target === document.documentElement) return "document.documentElement";
  }
  if (isElement(target)) {
    return `element:${target.tagName.toLowerCase()}`;
  }
  return target.nodeName || "node";
};

const refreshGroupCache = (group: ObserverGroup) => {
  const tasks = Array.from(group.tasks.values());
  const scopeSet = new Set<DouYinMutationSchedulerScope>();
  for (let index = 0; index < tasks.length; index++) {
    scopeSet.add(tasks[index].scope);
  }
  const scopes = Array.from(scopeSet).sort();
  group.cachedTasks = tasks;
  group.cachedScopes = scopes;
  group.cachedScopesJoined = scopes.join(",");
  group.cachedSingleScope = scopes.length === 1 ? scopes[0] : "common";
  group.cachedCallbackKey = `observer.scheduler.${group.cachedSingleScope}.callback`;
  group.gateCursor = tasks.length > 0 ? group.gateCursor % tasks.length : 0;
};

const getCallbackKey = (group: ObserverGroup) => {
  return group.cachedCallbackKey;
};

const getGroupMeta = (group: ObserverGroup, mutations?: readonly MutationRecord[]): DouYinPerformanceMeta => ({
  target: describeTarget(group.target),
  configKey: group.configKey,
  taskCount: group.tasks.size,
  mutationCount: mutations?.length ?? 0,
  scopes: group.cachedScopesJoined,
});

const updateActiveTaskGauge = (group: ObserverGroup) => {
  DouYinPerformance.gauge("observer.scheduler.activeTaskCount", group.tasks.size, {
    target: describeTarget(group.target),
    configKey: group.configKey,
    scopes: group.cachedScopesJoined,
  });
};

const isElementStillRelevant = (element: Element, targetRoot: Node | Document) => {
  if (targetRoot.isConnected) {
    return element.isConnected;
  }
  return element === targetRoot || targetRoot.contains(element);
};

const extractAddedElements = (records: readonly MutationRecord[], targetRoot: Node | Document): readonly Element[] => {
  if (records.length === 0) {
    return EMPTY_ELEMENTS;
  }
  const seen = new Set<Element>();
  for (let recordIndex = 0; recordIndex < records.length; recordIndex++) {
    const addedNodes = records[recordIndex].addedNodes;
    for (let nodeIndex = 0; nodeIndex < addedNodes.length; nodeIndex++) {
      const node = addedNodes[nodeIndex];
      if (isElement(node) && isElementStillRelevant(node, targetRoot)) {
        seen.add(node);
      }
    }
  }
  return seen.size > 0 ? Array.from(seen) : EMPTY_ELEMENTS;
};

const extractMutationTargets = (
  records: readonly MutationRecord[],
  targetRoot: Node | Document
): readonly Element[] => {
  if (records.length === 0) {
    return EMPTY_ELEMENTS;
  }
  const seen = new Set<Element>();
  for (let recordIndex = 0; recordIndex < records.length; recordIndex++) {
    const rawTarget = records[recordIndex].target;
    const element = isElement(rawTarget) ? rawTarget : rawTarget.parentElement;
    if (element && isElementStillRelevant(element, targetRoot)) {
      seen.add(element);
    }
  }
  return seen.size > 0 ? Array.from(seen) : EMPTY_ELEMENTS;
};

const extractAttributeTargets = (
  records: readonly MutationRecord[],
  targetRoot: Node | Document
): readonly Element[] => {
  if (records.length === 0) {
    return EMPTY_ELEMENTS;
  }
  const seen = new Set<Element>();
  for (let recordIndex = 0; recordIndex < records.length; recordIndex++) {
    const record = records[recordIndex];
    if (record.type === "attributes" && isElement(record.target) && isElementStillRelevant(record.target, targetRoot)) {
      seen.add(record.target);
    }
  }
  return seen.size > 0 ? Array.from(seen) : EMPTY_ELEMENTS;
};

const createMutationBatch = (
  isFullScan: boolean,
  reason: DouYinMutationBatchReason,
  recordCount: number,
  records: readonly MutationRecord[],
  targetRoot: Node | Document
): DouYinMutationBatch => {
  if (isFullScan || records.length === 0) {
    return {
      isFullScan,
      reason,
      recordCount,
      records: EMPTY_RECORDS,
      addedElements: EMPTY_ELEMENTS,
      mutationTargets: EMPTY_ELEMENTS,
      attributeTargets: EMPTY_ELEMENTS,
    };
  }

  let cachedAddedElements: readonly Element[] | undefined;
  let cachedMutationTargets: readonly Element[] | undefined;
  let cachedAttributeTargets: readonly Element[] | undefined;

  return {
    isFullScan: false,
    reason,
    recordCount,
    records,
    get addedElements() {
      if (cachedAddedElements === undefined) {
        cachedAddedElements = extractAddedElements(records, targetRoot);
      }
      return cachedAddedElements;
    },
    get mutationTargets() {
      if (cachedMutationTargets === undefined) {
        cachedMutationTargets = extractMutationTargets(records, targetRoot);
      }
      return cachedMutationTargets;
    },
    get attributeTargets() {
      if (cachedAttributeTargets === undefined) {
        cachedAttributeTargets = extractAttributeTargets(records, targetRoot);
      }
      return cachedAttributeTargets;
    },
  };
};

const clearTaskBatch = (task: ScheduledTask) => {
  task.pendingFullScan = false;
  task.pendingReason = undefined;
  task.pendingChunks = [];
  task.pendingChunkRecordTotal = 0;
  task.pendingRecordCount = 0;
};

const flattenRecordChunks = (chunks: readonly (readonly MutationRecord[])[]): readonly MutationRecord[] => {
  if (chunks.length === 0) {
    return EMPTY_RECORDS;
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  const merged: MutationRecord[] = [];
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    for (let recordIndex = 0; recordIndex < chunk.length; recordIndex++) {
      merged.push(chunk[recordIndex]);
    }
  }
  return merged;
};

const takeTaskBatch = (task: ScheduledTask): DouYinMutationBatch => {
  const isFullScan = task.pendingFullScan;
  const reason = task.pendingReason ?? (isFullScan ? "immediate" : "mutation");
  const recordCount = task.pendingRecordCount;
  const records = isFullScan ? EMPTY_RECORDS : flattenRecordChunks(task.pendingChunks);
  clearTaskBatch(task);
  return createMutationBatch(isFullScan, reason, recordCount, records, task.group.target);
};

const markTaskQueued = (task: ScheduledTask, reason: "immediate" | "mutation") => {
  if (task.cleaned || task.disabled) {
    return false;
  }
  if (task.running) {
    if (task.dirty) {
      DouYinPerformance.increment(`observer.scheduler.${task.scope}.coalesced`, 1, {
        taskId: task.id,
        priority: task.priority,
        reason,
      });
    } else {
      task.dirty = true;
    }
    if (reason === "immediate") {
      task.pendingFullScan = true;
      task.pendingReason = "immediate";
      task.pendingChunks = [];
      task.pendingChunkRecordTotal = 0;
    } else if (!task.pendingFullScan) {
      task.pendingReason = "dirty";
    }
    return false;
  }
  if (task.pending) {
    DouYinPerformance.increment(`observer.scheduler.${task.scope}.coalesced`, 1, {
      taskId: task.id,
      priority: task.priority,
      reason,
    });
  } else {
    task.pending = true;
  }
  if (reason === "immediate") {
    task.pendingFullScan = true;
    task.pendingReason = "immediate";
    task.pendingChunks = [];
    task.pendingChunkRecordTotal = 0;
  } else if (task.pendingReason == null) {
    task.pendingReason = "mutation";
  }
  return true;
};

const enqueueTaskMutations = (task: ScheduledTask, mutations: readonly MutationRecord[]) => {
  const shouldSchedule = markTaskQueued(task, "mutation");
  if (task.cleaned || mutations.length === 0) {
    return shouldSchedule;
  }
  task.pendingRecordCount += mutations.length;
  if (task.pendingFullScan) {
    return shouldSchedule;
  }
  if (task.pendingChunkRecordTotal + mutations.length > MAX_PENDING_RECORDS_PER_TASK) {
    task.pendingFullScan = true;
    task.pendingReason = "overflow";
    task.pendingChunks = [];
    task.pendingChunkRecordTotal = 0;
    return shouldSchedule;
  }
  // Store shared chunk reference instead of cloning MutationRecord entries per task.
  task.pendingChunks.push(mutations);
  task.pendingChunkRecordTotal += mutations.length;
  return shouldSchedule;
};

const incrementCounterAggregate = (
  aggregates: Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>,
  task: ScheduledTask,
  collectTaskIdSample: boolean
) => {
  const aggregate =
    aggregates.get(task.scope) ??
    ({
      count: 0,
      taskIdSample: [],
    } satisfies SchedulerCounterAggregate);
  aggregate.count++;
  if (collectTaskIdSample && aggregate.taskIdSample.length < MAX_DIAGNOSTIC_TASK_ID_SAMPLE) {
    aggregate.taskIdSample.push(task.id);
  }
  aggregates.set(task.scope, aggregate);
};

const recordCounterAggregates = (
  counterName: "gated" | "gateBypassed",
  aggregates: Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>,
  meta: DouYinPerformanceMeta,
  reasonSuffix?: DouYinMutationGateBypassReason
) => {
  aggregates.forEach((aggregate, scope) => {
    const counterMeta: DouYinPerformanceMeta = {
      ...meta,
      affectedTaskCount: aggregate.count,
      taskIdSample: aggregate.taskIdSample,
      truncatedTaskIdCount: Math.max(0, aggregate.count - aggregate.taskIdSample.length),
    };
    DouYinPerformance.increment(`observer.scheduler.${scope}.${counterName}`, aggregate.count, counterMeta);
    if (reasonSuffix) {
      DouYinPerformance.increment(
        `observer.scheduler.${scope}.${counterName}.${reasonSuffix}`,
        aggregate.count,
        counterMeta
      );
    }
  });
};

const getQueueFlushState = (group: ObserverGroup, priority: DouYinMutationSchedulerPriority) => {
  return priority === "idle" ? group.idleFlush : group.frameFlush;
};

const cancelQueueFlush = (group: ObserverGroup, priority: DouYinMutationSchedulerPriority) => {
  const state = getQueueFlushState(group, priority);
  if (state.callbackId != null) {
    if (priority === "idle") {
      const cancelIdle = getCancelIdleCallback();
      if (cancelIdle) {
        cancelIdle(state.callbackId);
      }
    } else if (typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(state.callbackId);
    }
    state.callbackId = undefined;
  }
  if (state.timerId != null) {
    clearTimeout(state.timerId);
    state.timerId = undefined;
    state.timerDueAt = undefined;
  }
};

const cancelFlush = (group: ObserverGroup) => {
  cancelQueueFlush(group, "frame");
  cancelQueueFlush(group, "idle");
};

const hasPendingTasks = (group: ObserverGroup, priority: DouYinMutationSchedulerPriority) => {
  for (const task of group.tasks.values()) {
    if (task.priority === priority && task.pending && !task.cleaned && !task.disabled && !task.running) {
      return true;
    }
  }
  return false;
};

const toTaskDiagnostic = (task: ScheduledTask): DouYinMutationSchedulerTaskDiagnostic => ({
  id: task.id,
  scope: task.scope,
  active: !task.cleaned && !task.disabled,
  disabled: task.disabled,
  disabledReason: task.disabledReason,
  consecutiveErrorCount: task.consecutiveErrorCount,
  totalErrorCount: task.totalErrorCount,
  lastError: task.lastError,
  lastSuccessfulRun: task.lastSuccessfulRun,
});

const handleTaskSuccess = (task: ScheduledTask) => {
  task.consecutiveErrorCount = 0;
  task.backoffUntil = 0;
  task.lastSuccessfulRun = Date.now();
};

const reportTaskError = (task: ScheduledTask, error: unknown) => {
  task.consecutiveErrorCount++;
  task.totalErrorCount++;
  task.lastError = error;

  DouYinPerformance.increment(`observer.scheduler.${task.scope}.taskError`, 1, {
    taskId: task.id,
    consecutiveErrorCount: task.consecutiveErrorCount,
    errorPolicy: task.errorPolicy,
  });

  const policy = task.errorPolicy;
  if (policy === "disable-task" && task.consecutiveErrorCount >= task.maxConsecutiveErrors) {
    task.disabled = true;
    task.disabledReason = `连续失败 ${task.consecutiveErrorCount} 次，已熔断暂停`;
    task.pending = false;
    task.dirty = false;
    clearTaskBatch(task);
    log.warn(`[DouYinMutationScheduler] task "${task.id}" circuit-broken`, {
      scope: task.scope,
      consecutiveErrorCount: task.consecutiveErrorCount,
      reason: task.disabledReason,
      error,
    });
  } else if (policy === "retry-with-backoff") {
    const baseMs = Math.max(task.minIntervalMs, 100);
    const delayMs = Math.min(MAX_RETRY_BACKOFF_MS, baseMs * 2 ** (task.consecutiveErrorCount - 1));
    task.backoffUntil = performance.now() + delayMs;
    if (task.consecutiveErrorCount >= task.maxConsecutiveErrors * 2) {
      task.disabled = true;
      task.disabledReason = `退避重试连续失败 ${task.consecutiveErrorCount} 次，已熔断暂停`;
      task.pending = false;
      task.dirty = false;
      clearTaskBatch(task);
    }
    log.error(`[DouYinMutationScheduler] task "${task.id}" failed (backoff ${delayMs}ms)`, {
      scope: task.scope,
      consecutiveErrorCount: task.consecutiveErrorCount,
      error,
    });
  } else {
    log.error(`[DouYinMutationScheduler] task "${task.id}" failed`, {
      scope: task.scope,
      consecutiveErrorCount: task.consecutiveErrorCount,
      error,
    });
  }

  try {
    task.onError?.(error, toTaskDiagnostic(task));
  } catch (callbackError) {
    log.error(`[DouYinMutationScheduler] task "${task.id}" onError handler failed`, callbackError);
  }

  if (policy === "rethrow-dev-only" && import.meta.env.DEV) {
    setTimeout(() => {
      throw error;
    }, 0);
  }
};

const getTaskRunMeta = (
  task: ScheduledTask,
  pendingTaskCount: number,
  batch: DouYinMutationBatch
): DouYinPerformanceMeta => ({
  target: describeTarget(task.group.target),
  configKey: task.group.configKey,
  taskId: task.id,
  priority: task.priority,
  pendingTaskCount,
  batchReason: batch.reason,
  isFullScan: batch.isFullScan,
  batchRecordCount: batch.recordCount,
  ...(task.meta?.() ?? {}),
});

const validateMutationSelectors = (taskId: string, selectors: readonly string[] | undefined) => {
  if (!selectors?.length || typeof document === "undefined") {
    return;
  }
  const validationElement = document.documentElement;
  selectors.forEach((selector) => {
    try {
      validationElement.matches(selector);
      validationElement.querySelector(selector);
    } catch (error) {
      throw new Error(`Invalid mutation selector for ${taskId}: ${selector}`, {
        cause: error,
      });
    }
    if (import.meta.env.DEV && typeof console !== "undefined") {
      if (selector.includes(":has(")) {
        console.warn(`[DouYinMutationScheduler] wakeSelector for "${taskId}" contains expensive ":has()": ${selector}`);
      } else if (selector.trim().split(/\s+/).length >= 5) {
        console.warn(`[DouYinMutationScheduler] wakeSelector for "${taskId}" has a deep descendant chain: ${selector}`);
      }
    }
  });
};

const isDocumentFragment = (node: unknown): node is DocumentFragment => {
  return typeof DocumentFragment !== "undefined" && node instanceof DocumentFragment;
};

const elementMatchesSelfOrAncestor = (element: Element, selector: string) => {
  return element.matches(selector) || element.closest(selector) != null;
};

const addedContainerMatchesSelector = (container: Element | DocumentFragment, selector: string) => {
  if (isElement(container)) {
    return container.matches(selector) || container.querySelector(selector) != null;
  }
  return container.querySelector(selector) != null;
};

const buildGateBatch = (mutations: readonly MutationRecord[]): GateRecordEntry[] => {
  const entries: GateRecordEntry[] = new Array(mutations.length);
  for (let recordIndex = 0; recordIndex < mutations.length; recordIndex++) {
    const record = mutations[recordIndex];
    const targetElement = isElement(record.target) ? record.target : record.target.parentElement;
    const addedContainers: (Element | DocumentFragment)[] = [];
    const addedNodes = record.addedNodes;
    if (addedNodes) {
      for (let nodeIndex = 0; nodeIndex < addedNodes.length; nodeIndex++) {
        const node = addedNodes[nodeIndex];
        if (isElement(node) || isDocumentFragment(node)) {
          addedContainers.push(node);
        }
      }
    }
    const removedNodes = record.removedNodes;
    if (removedNodes) {
      for (let nodeIndex = 0; nodeIndex < removedNodes.length; nodeIndex++) {
        const node = removedNodes[nodeIndex];
        if (isElement(node) || isDocumentFragment(node)) {
          addedContainers.push(node);
        }
      }
    }
    entries[recordIndex] = {
      record,
      targetElement,
      addedContainers,
    };
  }
  return entries;
};

const matchSelectorOnce = (
  selector: string,
  gateBatch: readonly GateRecordEntry[],
  gateStartedAt: number
): SelectorProbeResult => {
  let matched: MutationRecord[] | undefined;
  for (let index = 0; index < gateBatch.length; index++) {
    if (index > 0 && performance.now() - gateStartedAt >= SELECTOR_GATE_BUDGET_MS) {
      return {
        status: "timeBudgetExceeded",
      };
    }
    const entry = gateBatch[index];
    let hit = false;
    if (entry.targetElement != null && elementMatchesSelfOrAncestor(entry.targetElement, selector)) {
      hit = true;
    } else {
      const addedContainers = entry.addedContainers;
      for (let containerIndex = 0; containerIndex < addedContainers.length; containerIndex++) {
        if (addedContainerMatchesSelector(addedContainers[containerIndex], selector)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) {
      if (matched === undefined) {
        matched = [entry.record];
      } else {
        matched.push(entry.record);
      }
    }
  }
  return {
    status: "matched",
    records: matched ?? EMPTY_RECORDS,
  };
};

const mergeMatchedSelectorRecords = (
  recordLists: readonly (readonly MutationRecord[])[],
  allMutations: readonly MutationRecord[]
): readonly MutationRecord[] => {
  let nonEmptyCount = 0;
  let lastNonEmpty: readonly MutationRecord[] = EMPTY_RECORDS;
  for (let index = 0; index < recordLists.length; index++) {
    if (recordLists[index].length > 0) {
      nonEmptyCount++;
      lastNonEmpty = recordLists[index];
    }
  }
  if (nonEmptyCount === 0) {
    return EMPTY_RECORDS;
  }
  if (nonEmptyCount === 1) {
    return lastNonEmpty;
  }
  const matchedSet = new Set<MutationRecord>();
  for (let listIndex = 0; listIndex < recordLists.length; listIndex++) {
    const list = recordLists[listIndex];
    for (let itemIndex = 0; itemIndex < list.length; itemIndex++) {
      matchedSet.add(list[itemIndex]);
    }
  }
  if (matchedSet.size === allMutations.length) {
    return allMutations;
  }
  const ordered: MutationRecord[] = [];
  for (let index = 0; index < allMutations.length; index++) {
    const record = allMutations[index];
    if (matchedSet.has(record)) {
      ordered.push(record);
    }
  }
  return ordered;
};

const scheduleFlush = (group: ObserverGroup, priority: DouYinMutationSchedulerPriority, delayMs: number = 0) => {
  if (group.tasks.size === 0 || !hasPendingTasks(group, priority)) {
    return;
  }
  const state = getQueueFlushState(group, priority);
  if (delayMs <= 0) {
    if (state.timerId != null) {
      clearTimeout(state.timerId);
      state.timerId = undefined;
      state.timerDueAt = undefined;
    }
    if (state.callbackId != null) {
      return;
    }
    if (priority === "idle") {
      const requestIdle = getRequestIdleCallback();
      if (requestIdle) {
        state.callbackId = requestIdle(
          (deadline) => {
            state.callbackId = undefined;
            flushQueue(group, "idle", deadline);
          },
          { timeout: IDLE_CALLBACK_TIMEOUT_MS }
        );
        return;
      }
      state.timerDueAt = performance.now() + IDLE_FALLBACK_DELAY_MS;
      state.timerId = setTimeout(() => {
        state.timerId = undefined;
        state.timerDueAt = undefined;
        flushQueue(group, "idle");
      }, IDLE_FALLBACK_DELAY_MS);
      return;
    }
    if (typeof requestAnimationFrame === "function") {
      state.callbackId = requestAnimationFrame(() => {
        state.callbackId = undefined;
        flushQueue(group, "frame");
      });
      return;
    }
    state.timerDueAt = performance.now() + 16;
    state.timerId = setTimeout(() => {
      state.timerId = undefined;
      state.timerDueAt = undefined;
      flushQueue(group, "frame");
    }, 16);
    return;
  }

  if (state.callbackId != null) {
    return;
  }
  const dueAt = performance.now() + delayMs;
  if (state.timerId != null) {
    if (state.timerDueAt != null && state.timerDueAt <= dueAt) {
      return;
    }
    clearTimeout(state.timerId);
    state.timerId = undefined;
    state.timerDueAt = undefined;
  }
  state.timerDueAt = dueAt;
  state.timerId = setTimeout(() => {
    state.timerId = undefined;
    state.timerDueAt = undefined;
    scheduleFlush(group, priority);
  }, delayMs);
};

const finishTaskRun = (task: ScheduledTask) => {
  task.running = false;
  if (task.cleaned || task.disabled) {
    task.dirty = false;
    task.pending = false;
    clearTaskBatch(task);
    return;
  }
  if (!task.dirty) {
    return;
  }
  task.dirty = false;
  task.pending = true;
  if (task.pendingReason == null) {
    task.pendingReason = task.pendingFullScan ? "overflow" : "dirty";
  }
  const now = performance.now();
  const minIntervalWait = task.lastRunAt + task.minIntervalMs - now;
  const backoffWait = task.backoffUntil - now;
  const remainingWaitMs = Math.max(minIntervalWait, backoffWait);
  scheduleFlush(task.group, task.priority, remainingWaitMs > 0 ? Math.ceil(remainingWaitMs) : 0);
};

const executeTask = (task: ScheduledTask, pendingTaskCount: number) => {
  const batch = takeTaskBatch(task);
  task.pending = false;
  task.running = true;
  task.lastRunAt = performance.now();

  try {
    const result = DouYinPerformance.measure(
      `observer.scheduler.${task.scope}.taskRun`,
      () => task.run(batch),
      () => getTaskRunMeta(task, pendingTaskCount, batch)
    );
    if (isThenable(result)) {
      result.then(
        () => {
          handleTaskSuccess(task);
          finishTaskRun(task);
        },
        (error) => {
          reportTaskError(task, error);
          finishTaskRun(task);
        }
      );
      return;
    }
    handleTaskSuccess(task);
    finishTaskRun(task);
  } catch (error) {
    reportTaskError(task, error);
    finishTaskRun(task);
  }
};

const shouldYieldSlice = (sliceStartedAt: number, sliceBudgetMs: number, deadline?: IdleDeadlineLike) => {
  if (deadline && !deadline.didTimeout && deadline.timeRemaining() <= 1) {
    return true;
  }
  return performance.now() - sliceStartedAt >= sliceBudgetMs;
};

const rescheduleQueueAfterFlush = (
  group: ObserverGroup,
  priority: DouYinMutationSchedulerPriority,
  yielded: boolean
) => {
  if (yielded) {
    scheduleFlush(group, priority, 0);
    return;
  }
  const now = performance.now();
  let minWaitMs: number | undefined;
  for (const task of group.tasks.values()) {
    if (task.priority !== priority || !task.pending || task.cleaned || task.disabled || task.running) {
      continue;
    }
    const waitMs = Math.max(task.lastRunAt + task.minIntervalMs - now, task.backoffUntil - now);
    if (waitMs <= 0) {
      scheduleFlush(group, priority, 0);
      return;
    }
    minWaitMs = minWaitMs == null ? waitMs : Math.min(minWaitMs, waitMs);
  }
  if (minWaitMs != null) {
    scheduleFlush(group, priority, Math.max(1, Math.ceil(minWaitMs)));
  }
};

const flushQueue = (group: ObserverGroup, priority: DouYinMutationSchedulerPriority, deadline?: IdleDeadlineLike) => {
  const sliceStartedAt = performance.now();
  const sliceBudgetMs = priority === "idle" ? IDLE_SLICE_BUDGET_MS : FRAME_SLICE_BUDGET_MS;
  const tasksSnapshot = Array.from(group.tasks.values());
  const taskCount = tasksSnapshot.length;
  let pendingTaskCount = 0;
  for (let index = 0; index < taskCount; index++) {
    const task = tasksSnapshot[index];
    if (task.priority === priority && task.pending && !task.cleaned && !task.disabled && !task.running) {
      pendingTaskCount++;
    }
  }
  if (pendingTaskCount === 0) {
    return;
  }

  const startCursor = (priority === "idle" ? group.idleCursor : group.frameCursor) % taskCount;
  let nextCursor = startCursor;
  let executedCount = 0;
  let yielded = false;

  for (let offset = 0; offset < taskCount; offset++) {
    const index = (startCursor + offset) % taskCount;
    const task = tasksSnapshot[index];
    if (task.priority !== priority || !task.pending || task.cleaned || task.disabled || task.running) {
      continue;
    }
    const now = performance.now();
    const waitMs = Math.max(task.lastRunAt + task.minIntervalMs - now, task.backoffUntil - now);
    if (waitMs > 0) {
      DouYinPerformance.increment(`observer.scheduler.${task.scope}.skipped`, 1, {
        taskId: task.id,
        priority,
        reason: "minInterval",
        waitMs: Math.ceil(waitMs),
      });
      continue;
    }
    if (executedCount > 0 && shouldYieldSlice(sliceStartedAt, sliceBudgetMs, deadline)) {
      yielded = true;
      nextCursor = index;
      DouYinPerformance.increment(`observer.scheduler.${task.scope}.yielded`, 1, {
        taskId: task.id,
        priority,
        executedCount,
      });
      break;
    }
    executedCount++;
    nextCursor = (index + 1) % taskCount;
    executeTask(task, pendingTaskCount);
  }

  if (priority === "idle") {
    group.idleCursor = nextCursor;
  } else {
    group.frameCursor = nextCursor;
  }

  rescheduleQueueAfterFlush(group, priority, yielded);
};

const handleMutationRecords = (group: ObserverGroup, mutations: MutationRecord[]) => {
  const tasks = group.cachedTasks;
  const taskCount = tasks.length;
  if (taskCount === 0) {
    return;
  }
  let checkedTaskCount = 0;
  let matchedTaskCount = 0;
  let gatedTaskCount = 0;
  let bypassedTaskCount = 0;
  let uniqueSelectorProbeCount = 0;
  let selectorCacheHitCount = 0;
  let selectorProbeMs = 0;
  let enqueueMs = 0;
  let shouldScheduleFrame = false;
  let shouldScheduleIdle = false;
  const bypassByRecordCount = mutations.length > MAX_SELECTOR_GATE_MUTATION_RECORDS;
  let bypassRemainingTasks = bypassByRecordCount;
  let bypassReason: DouYinMutationGateBypassReason | undefined = bypassByRecordCount ? "recordCount" : undefined;
  const diagnosticsEnabled = DouYinPerformance.isEnabled();
  const traceEnabled = diagnosticsEnabled && DouYinPerformance.isTraceEnabled();
  const gatedCounterAggregates = diagnosticsEnabled
    ? new Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>()
    : undefined;
  const bypassedCounterAggregates = diagnosticsEnabled
    ? new Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>()
    : undefined;
  const gateStartIndex = group.gateCursor % taskCount;
  let firstBypassedTaskIndex = -1;
  let gateElapsedMs = 0;

  DouYinPerformance.measure(
    getCallbackKey(group),
    () => {
      const gateStartedAt = bypassByRecordCount ? 0 : performance.now();
      let gateBatch: GateRecordEntry[] | undefined;
      const selectorResultCache = bypassByRecordCount ? undefined : new Map<string, readonly MutationRecord[]>();

      for (let offset = 0; offset < taskCount; offset++) {
        const taskIndex = (gateStartIndex + offset) % taskCount;
        const task = tasks[taskIndex];
        if (task.cleaned || task.disabled) {
          continue;
        }
        let taskMutations: readonly MutationRecord[];
        const selectors = task.effectiveWakeSelectors;
        const hasSelectorGate = Boolean(selectors?.length);

        if (!hasSelectorGate) {
          taskMutations = mutations;
        } else {
          if (
            !bypassRemainingTasks &&
            checkedTaskCount > 0 &&
            performance.now() - gateStartedAt >= SELECTOR_GATE_BUDGET_MS
          ) {
            bypassRemainingTasks = true;
            bypassReason = "timeBudget";
            if (firstBypassedTaskIndex === -1) {
              firstBypassedTaskIndex = taskIndex;
            }
          }

          if (bypassRemainingTasks) {
            taskMutations = mutations;
            bypassedTaskCount++;
            if (bypassedCounterAggregates) {
              incrementCounterAggregate(bypassedCounterAggregates, task, traceEnabled);
            }
          } else {
            checkedTaskCount++;
            if (gateBatch === undefined) {
              gateBatch = buildGateBatch(mutations);
            }
            const selectorMatchedLists: (readonly MutationRecord[])[] = [];
            let budgetExceeded = false;
            for (let selectorIndex = 0; selectorIndex < selectors!.length; selectorIndex++) {
              const selector = selectors![selectorIndex];
              const cachedRecords = selectorResultCache!.get(selector);
              if (cachedRecords !== undefined) {
                selectorCacheHitCount++;
                selectorMatchedLists.push(cachedRecords);
                continue;
              }
              if (uniqueSelectorProbeCount > 0 && performance.now() - gateStartedAt >= SELECTOR_GATE_BUDGET_MS) {
                budgetExceeded = true;
                break;
              }
              const probeStartedAt = performance.now();
              const probeResult = matchSelectorOnce(selector, gateBatch, gateStartedAt);
              selectorProbeMs += performance.now() - probeStartedAt;
              uniqueSelectorProbeCount++;
              if (probeResult.status === "timeBudgetExceeded") {
                budgetExceeded = true;
                break;
              }
              selectorResultCache!.set(selector, probeResult.records);
              selectorMatchedLists.push(probeResult.records);
            }

            if (budgetExceeded) {
              bypassRemainingTasks = true;
              bypassReason = "timeBudget";
              if (firstBypassedTaskIndex === -1) {
                firstBypassedTaskIndex = taskIndex;
              }
              taskMutations = mutations;
              bypassedTaskCount++;
              if (bypassedCounterAggregates) {
                incrementCounterAggregate(bypassedCounterAggregates, task, traceEnabled);
              }
            } else {
              const mergedMutations = mergeMatchedSelectorRecords(selectorMatchedLists, mutations);
              if (mergedMutations.length === 0) {
                gatedTaskCount++;
                if (gatedCounterAggregates) {
                  incrementCounterAggregate(gatedCounterAggregates, task, traceEnabled);
                }
                continue;
              }
              taskMutations = mergedMutations;
            }
          }
        }

        const enqueueStartedAt = diagnosticsEnabled ? performance.now() : 0;
        matchedTaskCount++;
        if (enqueueTaskMutations(task, taskMutations)) {
          if (task.priority === "idle") {
            shouldScheduleIdle = true;
          } else {
            shouldScheduleFrame = true;
          }
        }
        if (diagnosticsEnabled) {
          enqueueMs += performance.now() - enqueueStartedAt;
        }
      }

      if (firstBypassedTaskIndex !== -1) {
        // Start next burst from the first task that missed exact gating due to the 2ms budget;
        // if the starting task itself exhausted the budget, advance past it to avoid permanent starvation.
        group.gateCursor =
          firstBypassedTaskIndex === gateStartIndex && taskCount > 1
            ? (gateStartIndex + 1) % taskCount
            : firstBypassedTaskIndex;
      } else if (taskCount > 1) {
        group.gateCursor = (gateStartIndex + 1) % taskCount;
      }

      gateElapsedMs = bypassByRecordCount ? 0 : Math.round((performance.now() - gateStartedAt) * 100) / 100;

      const flushScheduleStartedAt = diagnosticsEnabled ? performance.now() : 0;
      if (shouldScheduleFrame) {
        scheduleFlush(group, "frame");
      }
      if (shouldScheduleIdle) {
        scheduleFlush(group, "idle");
      }
      if (diagnosticsEnabled) {
        enqueueMs += performance.now() - flushScheduleStartedAt;
      }

      if (diagnosticsEnabled) {
        const scopeKey = group.cachedSingleScope;
        if (uniqueSelectorProbeCount > 0 || selectorCacheHitCount > 0 || selectorProbeMs > 0) {
          DouYinPerformance.record(`observer.scheduler.${scopeKey}.selectorProbe`, selectorProbeMs, {
            uniqueSelectorProbeCount,
            selectorCacheHitCount,
            mutationCount: mutations.length,
            checkedTaskCount,
          });
        }
        if (matchedTaskCount > 0) {
          DouYinPerformance.record(`observer.scheduler.${scopeKey}.enqueue`, enqueueMs, {
            matchedTaskCount,
            mutationCount: mutations.length,
          });
        }
      }

      if (bypassedCounterAggregates && bypassedCounterAggregates.size > 0 && bypassReason) {
        recordCounterAggregates(
          "gateBypassed",
          bypassedCounterAggregates,
          {
            reason: bypassReason,
            mutationCount: mutations.length,
            gateBudgetMs: SELECTOR_GATE_BUDGET_MS,
            gateElapsedMs,
          },
          bypassReason
        );
      }
      if (gatedCounterAggregates && gatedCounterAggregates.size > 0) {
        recordCounterAggregates("gated", gatedCounterAggregates, {
          reason: "selector",
        });
      }
    },
    () => {
      const effectiveBypassReason = bypassedTaskCount > 0 ? bypassReason : undefined;
      return {
        ...getGroupMeta(group, mutations),
        checkedTaskCount,
        matchedTaskCount,
        gatedTaskCount,
        bypassedTaskCount,
        gateStartIndex,
        uniqueSelectorProbeCount,
        selectorCacheHitCount,
        selectorProbeMs: Math.round(selectorProbeMs * 100) / 100,
        enqueueMs: Math.round(enqueueMs * 100) / 100,
        selectorGateMode:
          effectiveBypassReason === "recordCount"
            ? "bypassed-record-count"
            : effectiveBypassReason === "timeBudget"
              ? "bypassed-time-budget"
              : "selector",
        selectorGateBypassReason: effectiveBypassReason,
        selectorGateThreshold: MAX_SELECTOR_GATE_MUTATION_RECORDS,
        selectorGateBudgetMs: SELECTOR_GATE_BUDGET_MS,
        selectorGateElapsedMs: gateElapsedMs,
      };
    }
  );
};

const getOrCreateGroup = (target: Node | Document, config: MutationObserverInit) => {
  const configKey = createConfigKey(config);
  let targetGroups = groupsByTarget.get(target);
  if (!targetGroups) {
    targetGroups = new Map<string, ObserverGroup>();
    groupsByTarget.set(target, targetGroups);
  }

  const existingGroup = targetGroups.get(configKey);
  if (existingGroup) {
    return existingGroup;
  }

  let group!: ObserverGroup;
  const MutationObserverCtor = getMutationObserverCtor();
  const observer = new MutationObserverCtor((mutations) => {
    handleMutationRecords(group, mutations);
  });
  observer.observe(target, config);
  group = {
    target,
    configKey,
    observer,
    tasks: new Map<string, ScheduledTask>(),
    cachedTasks: [],
    cachedScopes: [],
    cachedScopesJoined: "",
    cachedCallbackKey: "observer.scheduler.common.callback",
    cachedSingleScope: "common",
    gateCursor: 0,
    frameCursor: 0,
    idleCursor: 0,
    frameFlush: {},
    idleFlush: {},
  };
  targetGroups.set(configKey, group);
  return group;
};

const removeTask = (task: ScheduledTask) => {
  if (task.cleaned) {
    return;
  }
  task.cleaned = true;
  task.pending = false;
  task.dirty = false;
  clearTaskBatch(task);
  if (tasksById.get(task.id) === task) {
    tasksById.delete(task.id);
  }
  const group = task.group;
  if (group.tasks.get(task.id) === task) {
    group.tasks.delete(task.id);
  }
  refreshGroupCache(group);
  updateActiveTaskGauge(group);

  if (group.tasks.size === 0) {
    group.observer.disconnect();
    cancelFlush(group);
    const targetGroups = groupsByTarget.get(group.target);
    targetGroups?.delete(group.configKey);
    if (targetGroups?.size === 0) {
      groupsByTarget.delete(group.target);
    }
  } else if (!hasPendingTasks(group, task.priority)) {
    cancelQueueFlush(group, task.priority);
  }
};

const register = (task: DouYinMutationSchedulerTask): DouYinMutationSchedulerCleanup => {
  if (!task.id.trim()) {
    throw new Error("DouYinMutationScheduler task id is required");
  }

  const effectiveWakeSelectors = task.wakeSelectors ?? task.mutationSelectors;
  validateMutationSelectors(task.id, effectiveWakeSelectors);
  tasksById.get(task.id)?.cleanup();
  const group = getOrCreateGroup(task.target, task.config);
  const priority = task.priority ?? DEFAULT_PRIORITY;
  const token = Symbol(task.id);
  const scheduledTask: ScheduledTask = {
    ...task,
    token,
    group,
    effectiveWakeSelectors,
    errorPolicy: task.errorPolicy ?? DEFAULT_ERROR_POLICY,
    maxConsecutiveErrors: Math.max(1, task.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS),
    priority,
    cleaned: false,
    disabled: false,
    disabledReason: undefined,
    consecutiveErrorCount: 0,
    totalErrorCount: 0,
    lastError: undefined,
    lastSuccessfulRun: undefined,
    backoffUntil: 0,
    pending: false,
    running: false,
    dirty: false,
    lastRunAt: Number.NEGATIVE_INFINITY,
    minIntervalMs: Math.max(0, task.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS),
    pendingFullScan: false,
    pendingReason: undefined,
    pendingChunks: [],
    pendingChunkRecordTotal: 0,
    pendingRecordCount: 0,
    cleanup: () => {
      if (scheduledTask.token === token) {
        removeTask(scheduledTask);
      }
    },
  };

  group.tasks.set(task.id, scheduledTask);
  tasksById.set(task.id, scheduledTask);
  refreshGroupCache(group);
  updateActiveTaskGauge(group);

  if (task.immediate) {
    if (markTaskQueued(scheduledTask, "immediate")) {
      scheduleFlush(group, priority);
    }
  }

  return scheduledTask.cleanup;
};

const isWithinRoot = (element: Element, root: ParentNode, includeRoot: boolean = true) => {
  if (typeof document !== "undefined" && root === document) {
    return true;
  }
  if (element === root) {
    return includeRoot;
  }
  return root.contains(element);
};

const normalizeCombinedSelector = (selectors: string | readonly string[]) => {
  if (typeof selectors === "string") {
    return selectors.trim();
  }
  const parts: string[] = [];
  for (let index = 0; index < selectors.length; index++) {
    const trimmed = selectors[index].trim();
    if (trimmed) {
      parts.push(trimmed);
    }
  }
  return parts.join(", ");
};

const pruneNestedElements = (
  elements: readonly Element[],
  root: ParentNode,
  includeRoot: boolean = true
): Element[] => {
  if (elements.length === 0) {
    return [];
  }
  if (elements.length === 1) {
    return isWithinRoot(elements[0], root, includeRoot) ? [elements[0]] : [];
  }
  const elementSet = new Set<Element>();
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    if (isWithinRoot(element, root, includeRoot)) {
      elementSet.add(element);
    }
  }
  if (elementSet.size <= 1) {
    return Array.from(elementSet);
  }
  const topLevel: Element[] = [];
  elementSet.forEach((element) => {
    let parent = element.parentElement;
    while (parent) {
      if (elementSet.has(parent)) {
        return;
      }
      if (parent === root) {
        break;
      }
      parent = parent.parentElement;
    }
    topLevel.push(element);
  });
  return topLevel;
};

/**
 * Collect native CSS selector matches from an incremental `DouYinMutationBatch`.
 *
 * Falls back to a single `root.querySelectorAll` when `batch.isFullScan` is true;
 * otherwise inspects only top-level added subtrees and (optionally) mutated target
 * ancestors bounded to `root`.
 */
const collectElements = <T extends Element = Element>(
  batch: DouYinMutationBatch,
  selectors: string | readonly string[],
  options: DouYinMutationCollectOptions = {}
): T[] => {
  const combinedSelector = normalizeCombinedSelector(selectors);
  if (!combinedSelector) {
    return [];
  }
  const root = options.root ?? (typeof document !== "undefined" ? document : undefined);
  if (!root) {
    return [];
  }
  const includeRoot = options.includeRoot !== false;
  if (batch.isFullScan) {
    const descendants = Array.from(root.querySelectorAll<T>(combinedSelector));
    if (includeRoot && isElement(root) && root.matches(combinedSelector)) {
      return [root as unknown as T, ...descendants];
    }
    return descendants;
  }

  const matched = new Set<T>();
  // Keep `root` itself in `topLevelAdded` so its descendants are still scanned even when `includeRoot` is false.
  const topLevelAdded = pruneNestedElements(batch.addedElements, root, true);
  for (let index = 0; index < topLevelAdded.length; index++) {
    const element = topLevelAdded[index];
    if ((includeRoot || element !== root) && element.matches(combinedSelector)) {
      matched.add(element as T);
    }
    const descendants = element.querySelectorAll<T>(combinedSelector);
    for (let childIndex = 0; childIndex < descendants.length; childIndex++) {
      matched.add(descendants[childIndex]);
    }
  }

  if (options.includeTargets !== false) {
    const targets = batch.mutationTargets;
    for (let index = 0; index < targets.length; index++) {
      const target = targets[index];
      if (!isWithinRoot(target, root, true)) {
        continue;
      }
      const match = target.matches(combinedSelector) ? target : target.closest(combinedSelector);
      if (match && isWithinRoot(match, root, includeRoot)) {
        matched.add(match as T);
      }
    }
  }

  return Array.from(matched);
};

const getTaskDiagnostics = (taskId?: string): DouYinMutationSchedulerTaskDiagnostic[] => {
  if (taskId) {
    const found = tasksById.get(taskId);
    return found ? [toTaskDiagnostic(found)] : [];
  }
  return Array.from(tasksById.values()).map(toTaskDiagnostic);
};

export const DouYinMutationScheduler = {
  register,
  collectElements,
  getTaskDiagnostics,
};
