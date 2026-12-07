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
import { DouYinPerformance, type DouYinPerformanceMeta } from "@/performance/DouYinPerformance";

export type DouYinMutationSchedulerScope = "player" | "filter" | "live" | "recommend" | "search" | "account" | "common";

export type DouYinMutationSchedulerPriority = "frame" | "idle";

export type DouYinMutationBatchReason = "immediate" | "mutation" | "dirty" | "overflow";

export type DouYinMutationGateBypassReason = "recordCount" | "timeBudget";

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
  immediate?: boolean;
  minIntervalMs?: number;
  /**
   * Scheduling lane for this task:
   * - `"frame"` (default): runs in `requestAnimationFrame`
   * - `"idle"`: runs in `requestIdleCallback` with a bounded timeout fallback
   */
  priority?: DouYinMutationSchedulerPriority;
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
  group: ObserverGroup;
  cleanup: DouYinMutationSchedulerCleanup;
  cleaned: boolean;
  pending: boolean;
  running: boolean;
  dirty: boolean;
  lastRunAt: number;
  minIntervalMs: number;
  priority: DouYinMutationSchedulerPriority;
  pendingFullScan: boolean;
  pendingReason?: DouYinMutationBatchReason;
  pendingRecords: MutationRecord[];
  pendingRecordCount: number;
};

type ObserverGroup = {
  target: Node | Document;
  configKey: string;
  observer: MutationObserver;
  tasks: Map<string, ScheduledTask>;
  frameFlush: QueueFlushState;
  idleFlush: QueueFlushState;
};

type SchedulerCounterAggregate = {
  count: number;
  taskIdSample: string[];
};

const DEFAULT_MIN_INTERVAL_MS = 100;
const DEFAULT_PRIORITY: DouYinMutationSchedulerPriority = "frame";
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

const getGroupScopes = (group: ObserverGroup) => {
  return [...new Set([...group.tasks.values()].map((task) => task.scope))].sort();
};

const getCallbackKey = (group: ObserverGroup) => {
  const scopes = getGroupScopes(group);
  return scopes.length === 1 ? `observer.scheduler.${scopes[0]}.callback` : "observer.scheduler.common.callback";
};

const getGroupMeta = (group: ObserverGroup, mutations?: MutationRecord[]): DouYinPerformanceMeta => ({
  target: describeTarget(group.target),
  configKey: group.configKey,
  taskCount: group.tasks.size,
  mutationCount: mutations?.length ?? 0,
  scopes: getGroupScopes(group).join(","),
});

const updateActiveTaskGauge = (group: ObserverGroup) => {
  DouYinPerformance.gauge("observer.scheduler.activeTaskCount", group.tasks.size, {
    target: describeTarget(group.target),
    configKey: group.configKey,
    scopes: getGroupScopes(group).join(","),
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
  task.pendingRecords = [];
  task.pendingRecordCount = 0;
};

const takeTaskBatch = (task: ScheduledTask): DouYinMutationBatch => {
  const isFullScan = task.pendingFullScan;
  const reason = task.pendingReason ?? (isFullScan ? "immediate" : "mutation");
  const recordCount = task.pendingRecordCount;
  const records = isFullScan ? EMPTY_RECORDS : task.pendingRecords;
  clearTaskBatch(task);
  return createMutationBatch(isFullScan, reason, recordCount, records, task.group.target);
};

const markTaskQueued = (task: ScheduledTask, reason: "immediate" | "mutation") => {
  if (task.cleaned) {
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
      task.pendingRecords = [];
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
    task.pendingRecords = [];
  } else if (task.pendingReason == null) {
    task.pendingReason = "mutation";
  }
  return true;
};

const enqueueTaskMutations = (task: ScheduledTask, mutations: MutationRecord[]) => {
  const shouldSchedule = markTaskQueued(task, "mutation");
  if (task.cleaned || mutations.length === 0) {
    return shouldSchedule;
  }
  task.pendingRecordCount += mutations.length;
  if (task.pendingFullScan) {
    return shouldSchedule;
  }
  if (task.pendingRecords.length + mutations.length > MAX_PENDING_RECORDS_PER_TASK) {
    task.pendingFullScan = true;
    task.pendingReason = "overflow";
    task.pendingRecords = [];
    return shouldSchedule;
  }
  for (let index = 0; index < mutations.length; index++) {
    task.pendingRecords.push(mutations[index]);
  }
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
    if (task.priority === priority && task.pending && !task.cleaned && !task.running) {
      return true;
    }
  }
  return false;
};

const reportTaskError = (error: unknown) => {
  // Keep sibling tasks isolated while still surfacing the original failure.
  setTimeout(() => {
    throw error;
  }, 0);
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

const validateMutationSelectors = (taskId: string, selectors: string[] | undefined) => {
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
  });
};

const elementMatchesSelfOrAncestor = (element: Element, selector: string) => {
  return element.matches(selector) || element.closest(selector) != null;
};

const targetNodeMatchesMutationSelector = (node: Node, selector: string) => {
  if (isElement(node)) {
    return elementMatchesSelfOrAncestor(node, selector);
  }
  return node.parentElement != null && elementMatchesSelfOrAncestor(node.parentElement, selector);
};

const addedNodeMatchesMutationSelector = (node: Node, selector: string) => {
  if (isElement(node)) {
    return node.matches(selector) || node.querySelector(selector) != null;
  }
  return (
    typeof DocumentFragment !== "undefined" && node instanceof DocumentFragment && node.querySelector(selector) != null
  );
};

const mutationMatchesSelectors = (mutation: MutationRecord, selectors: string[]) => {
  const { addedNodes, target } = mutation;
  for (let selectorIndex = 0; selectorIndex < selectors.length; selectorIndex++) {
    const selector = selectors[selectorIndex];
    if (targetNodeMatchesMutationSelector(target, selector)) {
      return true;
    }
    for (let nodeIndex = 0; nodeIndex < addedNodes.length; nodeIndex++) {
      if (addedNodeMatchesMutationSelector(addedNodes[nodeIndex], selector)) {
        return true;
      }
    }
  }
  return false;
};

type SelectorGateMatchResult =
  | {
      status: "matched";
      mutations: MutationRecord[];
    }
  | {
      status: "gated";
    }
  | {
      status: "timeBudgetExceeded";
    };

const collectMatchingMutations = (
  task: ScheduledTask,
  mutations: MutationRecord[],
  gateStartedAt: number
): SelectorGateMatchResult => {
  const selectors = task.mutationSelectors;
  if (!selectors?.length) {
    return {
      status: "matched",
      mutations,
    };
  }
  let matched: MutationRecord[] | undefined;
  for (let index = 0; index < mutations.length; index++) {
    if (index > 0 && performance.now() - gateStartedAt >= SELECTOR_GATE_BUDGET_MS) {
      return {
        status: "timeBudgetExceeded",
      };
    }
    const mutation = mutations[index];
    if (mutationMatchesSelectors(mutation, selectors)) {
      if (matched === undefined) {
        matched = [mutation];
      } else {
        matched.push(mutation);
      }
    }
  }
  if (!matched) {
    return {
      status: "gated",
    };
  }
  return {
    status: "matched",
    mutations: matched,
  };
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
  if (task.cleaned) {
    task.dirty = false;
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
  const remainingWaitMs = task.lastRunAt + task.minIntervalMs - performance.now();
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
          finishTaskRun(task);
        },
        (error) => {
          reportTaskError(error);
          finishTaskRun(task);
        }
      );
      return;
    }
    finishTaskRun(task);
  } catch (error) {
    reportTaskError(error);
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
    if (task.priority !== priority || !task.pending || task.cleaned || task.running) {
      continue;
    }
    const waitMs = task.lastRunAt + task.minIntervalMs - now;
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
  let pendingTaskCount = 0;
  for (let index = 0; index < tasksSnapshot.length; index++) {
    const task = tasksSnapshot[index];
    if (task.priority === priority && task.pending && !task.cleaned && !task.running) {
      pendingTaskCount++;
    }
  }
  if (pendingTaskCount === 0) {
    return;
  }

  let executedCount = 0;
  let yielded = false;

  for (let index = 0; index < tasksSnapshot.length; index++) {
    const task = tasksSnapshot[index];
    if (task.priority !== priority || !task.pending || task.cleaned || task.running) {
      continue;
    }
    const now = performance.now();
    const waitMs = task.lastRunAt + task.minIntervalMs - now;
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
      DouYinPerformance.increment(`observer.scheduler.${task.scope}.yielded`, 1, {
        taskId: task.id,
        priority,
        executedCount,
      });
      break;
    }
    executedCount++;
    executeTask(task, pendingTaskCount);
  }

  rescheduleQueueAfterFlush(group, priority, yielded);
};

const handleMutationRecords = (group: ObserverGroup, mutations: MutationRecord[]) => {
  let checkedTaskCount = 0;
  let matchedTaskCount = 0;
  let gatedTaskCount = 0;
  let bypassedTaskCount = 0;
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
  let gateElapsedMs = 0;
  DouYinPerformance.measure(
    getCallbackKey(group),
    () => {
      const gateStartedAt = bypassByRecordCount ? 0 : performance.now();
      group.tasks.forEach((task) => {
        let taskMutations: MutationRecord[];
        const hasSelectorGate = Boolean(task.mutationSelectors?.length);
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
          }

          if (bypassRemainingTasks) {
            taskMutations = mutations;
            bypassedTaskCount++;
            if (bypassedCounterAggregates) {
              incrementCounterAggregate(bypassedCounterAggregates, task, traceEnabled);
            }
          } else {
            checkedTaskCount++;
            const matchResult = collectMatchingMutations(task, mutations, gateStartedAt);
            if (matchResult.status === "timeBudgetExceeded") {
              bypassRemainingTasks = true;
              bypassReason = "timeBudget";
              taskMutations = mutations;
              bypassedTaskCount++;
              if (bypassedCounterAggregates) {
                incrementCounterAggregate(bypassedCounterAggregates, task, traceEnabled);
              }
            } else if (matchResult.status === "gated") {
              gatedTaskCount++;
              if (gatedCounterAggregates) {
                incrementCounterAggregate(gatedCounterAggregates, task, traceEnabled);
              }
              return;
            } else {
              taskMutations = matchResult.mutations;
            }
          }
        }
        matchedTaskCount++;
        if (enqueueTaskMutations(task, taskMutations)) {
          if (task.priority === "idle") {
            shouldScheduleIdle = true;
          } else {
            shouldScheduleFrame = true;
          }
        }
      });
      gateElapsedMs = bypassByRecordCount ? 0 : Math.round((performance.now() - gateStartedAt) * 100) / 100;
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
      if (shouldScheduleFrame) {
        scheduleFlush(group, "frame");
      }
      if (shouldScheduleIdle) {
        scheduleFlush(group, "idle");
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
  group.tasks.delete(task.id);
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

  validateMutationSelectors(task.id, task.mutationSelectors);
  tasksById.get(task.id)?.cleanup();
  const group = getOrCreateGroup(task.target, task.config);
  const priority = task.priority ?? DEFAULT_PRIORITY;
  const scheduledTask: ScheduledTask = {
    ...task,
    group,
    priority,
    cleaned: false,
    pending: false,
    running: false,
    dirty: false,
    lastRunAt: Number.NEGATIVE_INFINITY,
    minIntervalMs: Math.max(0, task.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS),
    pendingFullScan: false,
    pendingReason: undefined,
    pendingRecords: [],
    pendingRecordCount: 0,
    cleanup: () => removeTask(scheduledTask),
  };

  group.tasks.set(task.id, scheduledTask);
  tasksById.set(task.id, scheduledTask);
  updateActiveTaskGauge(group);

  if (task.immediate) {
    if (markTaskQueued(scheduledTask, "immediate")) {
      scheduleFlush(group, priority);
    }
  }

  return scheduledTask.cleanup;
};

const isWithinRoot = (element: Element, root: ParentNode) => {
  if (typeof document !== "undefined" && root === document) {
    return true;
  }
  return element === root || root.contains(element);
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

const pruneNestedElements = (elements: readonly Element[], root: ParentNode): Element[] => {
  if (elements.length === 0) {
    return [];
  }
  if (elements.length === 1) {
    return isWithinRoot(elements[0], root) ? [elements[0]] : [];
  }
  const elementSet = new Set<Element>();
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    if (isWithinRoot(element, root)) {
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
  if (batch.isFullScan) {
    return Array.from(root.querySelectorAll<T>(combinedSelector));
  }

  const matched = new Set<T>();
  const topLevelAdded = pruneNestedElements(batch.addedElements, root);
  for (let index = 0; index < topLevelAdded.length; index++) {
    const element = topLevelAdded[index];
    if (element.matches(combinedSelector)) {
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
      if (!isWithinRoot(target, root)) {
        continue;
      }
      const match = target.matches(combinedSelector) ? target : target.closest(combinedSelector);
      if (match && isWithinRoot(match, root)) {
        matched.add(match as T);
      }
    }
  }

  return Array.from(matched);
};

export const DouYinMutationScheduler = {
  register,
  collectElements,
};
