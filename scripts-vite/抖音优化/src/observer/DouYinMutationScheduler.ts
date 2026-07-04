/**
 * Shared MutationObserver scheduler for high-frequency Douyin UI enhancement scans.
 *
 * The scheduler intentionally reuses observers only by identical target/config
 * groups instead of owning one global observer, so unrelated page lifecycles
 * remain independently removable.
 */
import { DouYinPerformance, type DouYinPerformanceMeta } from "@/performance/DouYinPerformance";

export type DouYinMutationSchedulerScope = "player" | "filter" | "live" | "recommend" | "search" | "account" | "common";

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
  run: () => void;
  meta?: () => DouYinPerformanceMeta | undefined;
};

export type DouYinMutationSchedulerCleanup = () => void;

type ScheduledTask = DouYinMutationSchedulerTask & {
  group: ObserverGroup;
  cleanup: DouYinMutationSchedulerCleanup;
  cleaned: boolean;
  pending: boolean;
  lastRunAt: number;
  minIntervalMs: number;
};

type ObserverGroup = {
  target: Node | Document;
  configKey: string;
  observer: MutationObserver;
  tasks: Map<string, ScheduledTask>;
  flushFrameId?: number;
  flushTimerId?: ReturnType<typeof setTimeout>;
};

type SchedulerCounterAggregate = {
  count: number;
  taskIdSample: string[];
};

const DEFAULT_MIN_INTERVAL_MS = 100;
// Selector checks can be more expensive than a coalesced UI scan during large
// Douyin DOM bursts, especially for player selectors containing :has().
const MAX_SELECTOR_GATE_MUTATION_RECORDS = 40;
const MAX_DIAGNOSTIC_TASK_ID_SAMPLE = 5;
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
  if (typeof Element !== "undefined" && target instanceof Element) {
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

const markPending = (task: ScheduledTask, reason: "immediate" | "mutation") => {
  if (task.cleaned) {
    return;
  }
  if (task.pending) {
    DouYinPerformance.increment(`observer.scheduler.${task.scope}.coalesced`, 1, {
      taskId: task.id,
      reason,
    });
    return;
  }
  task.pending = true;
};

const incrementCounterAggregate = (
  aggregates: Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>,
  task: ScheduledTask
) => {
  const aggregate =
    aggregates.get(task.scope) ??
    ({
      count: 0,
      taskIdSample: [],
    } satisfies SchedulerCounterAggregate);
  aggregate.count++;
  if (aggregate.taskIdSample.length < MAX_DIAGNOSTIC_TASK_ID_SAMPLE) {
    aggregate.taskIdSample.push(task.id);
  }
  aggregates.set(task.scope, aggregate);
};

const recordCounterAggregates = (
  counterName: "gated" | "gateBypassed",
  aggregates: Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>,
  meta: DouYinPerformanceMeta
) => {
  aggregates.forEach((aggregate, scope) => {
    DouYinPerformance.increment(`observer.scheduler.${scope}.${counterName}`, aggregate.count, {
      ...meta,
      affectedTaskCount: aggregate.count,
      taskIdSample: aggregate.taskIdSample,
      truncatedTaskIdCount: Math.max(0, aggregate.count - aggregate.taskIdSample.length),
    });
  });
};

const cancelFlush = (group: ObserverGroup) => {
  if (group.flushFrameId != null) {
    cancelAnimationFrame(group.flushFrameId);
    group.flushFrameId = undefined;
  }
  if (group.flushTimerId != null) {
    clearTimeout(group.flushTimerId);
    group.flushTimerId = undefined;
  }
};

const hasPendingTasks = (group: ObserverGroup) =>
  [...group.tasks.values()].some((task) => task.pending && !task.cleaned);

const reportTaskError = (error: unknown) => {
  // Keep sibling tasks isolated while still surfacing the original failure.
  setTimeout(() => {
    throw error;
  }, 0);
};

const getTaskRunMeta = (task: ScheduledTask, pendingTaskCount: number): DouYinPerformanceMeta => ({
  target: describeTarget(task.group.target),
  configKey: task.group.configKey,
  taskId: task.id,
  pendingTaskCount,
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
  if (typeof Element !== "undefined" && node instanceof Element) {
    return elementMatchesSelfOrAncestor(node, selector);
  }
  return node.parentElement != null && elementMatchesSelfOrAncestor(node.parentElement, selector);
};

const addedNodeMatchesMutationSelector = (node: Node, selector: string) => {
  if (typeof Element !== "undefined" && node instanceof Element) {
    return node.matches(selector) || node.querySelector(selector) != null;
  }
  return (
    typeof DocumentFragment !== "undefined" && node instanceof DocumentFragment && node.querySelector(selector) != null
  );
};

const mutationMatchesSelectors = (mutation: MutationRecord, selectors: string[]) => {
  const addedNodes = mutation.addedNodes.length > 0 ? Array.from(mutation.addedNodes) : [];
  return selectors.some((selector) => {
    if (targetNodeMatchesMutationSelector(mutation.target, selector)) {
      return true;
    }
    return addedNodes.some((node) => addedNodeMatchesMutationSelector(node, selector));
  });
};

const taskMatchesMutations = (task: ScheduledTask, mutations: MutationRecord[], bypassSelectorGate: boolean) => {
  const selectors = task.mutationSelectors;
  if (!selectors?.length) {
    return true;
  }
  if (bypassSelectorGate) {
    return true;
  }
  return mutations.some((mutation) => mutationMatchesSelectors(mutation, selectors));
};

const scheduleFlush = (group: ObserverGroup, delayMs: number = 0) => {
  if (group.tasks.size === 0 || !hasPendingTasks(group)) {
    return;
  }
  if (delayMs <= 0 && group.flushTimerId != null) {
    clearTimeout(group.flushTimerId);
    group.flushTimerId = undefined;
  }
  if (group.flushFrameId != null || group.flushTimerId != null) {
    return;
  }
  if (delayMs > 0) {
    group.flushTimerId = setTimeout(() => {
      group.flushTimerId = undefined;
      scheduleFlush(group);
    }, delayMs);
    return;
  }
  if (typeof requestAnimationFrame === "function") {
    group.flushFrameId = requestAnimationFrame(() => {
      group.flushFrameId = undefined;
      flushGroup(group);
    });
    return;
  }
  group.flushTimerId = setTimeout(() => {
    group.flushTimerId = undefined;
    flushGroup(group);
  }, 16);
};

const flushGroup = (group: ObserverGroup) => {
  const now = performance.now();
  const pendingTaskCount = [...group.tasks.values()].filter((task) => task.pending && !task.cleaned).length;
  let nextDelayMs: number | undefined;

  [...group.tasks.values()].forEach((task) => {
    if (!task.pending || task.cleaned) {
      return;
    }
    const waitMs = task.lastRunAt + task.minIntervalMs - now;
    if (waitMs > 0) {
      DouYinPerformance.increment(`observer.scheduler.${task.scope}.skipped`, 1, {
        taskId: task.id,
        reason: "minInterval",
        waitMs: Math.ceil(waitMs),
      });
      nextDelayMs = nextDelayMs == null ? waitMs : Math.min(nextDelayMs, waitMs);
      return;
    }

    task.pending = false;
    task.lastRunAt = performance.now();
    try {
      DouYinPerformance.measure(
        `observer.scheduler.${task.scope}.taskRun`,
        () => {
          task.run();
        },
        () => getTaskRunMeta(task, pendingTaskCount)
      );
    } catch (error) {
      reportTaskError(error);
    }
  });

  if (nextDelayMs != null) {
    scheduleFlush(group, Math.max(1, nextDelayMs));
    return;
  }
  if (hasPendingTasks(group)) {
    scheduleFlush(group);
  }
};

const handleMutationRecords = (group: ObserverGroup, mutations: MutationRecord[]) => {
  let matchedTaskCount = 0;
  let gatedTaskCount = 0;
  let bypassedTaskCount = 0;
  const bypassSelectorGate = mutations.length > MAX_SELECTOR_GATE_MUTATION_RECORDS;
  const diagnosticsEnabled = DouYinPerformance.isEnabled();
  const gatedCounterAggregates = diagnosticsEnabled
    ? new Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>()
    : undefined;
  const bypassedCounterAggregates = diagnosticsEnabled
    ? new Map<DouYinMutationSchedulerScope, SchedulerCounterAggregate>()
    : undefined;
  DouYinPerformance.measure(
    getCallbackKey(group),
    () => {
      group.tasks.forEach((task) => {
        if (bypassSelectorGate && task.mutationSelectors?.length) {
          if (bypassedCounterAggregates) {
            bypassedTaskCount++;
            incrementCounterAggregate(bypassedCounterAggregates, task);
          }
        } else if (!taskMatchesMutations(task, mutations, bypassSelectorGate)) {
          if (gatedCounterAggregates) {
            gatedTaskCount++;
            incrementCounterAggregate(gatedCounterAggregates, task);
          }
          return;
        }
        matchedTaskCount++;
        markPending(task, "mutation");
      });
      if (bypassedCounterAggregates) {
        recordCounterAggregates("gateBypassed", bypassedCounterAggregates, {
          reason: "largeMutationBatch",
          mutationCount: mutations.length,
        });
      }
      if (gatedCounterAggregates) {
        recordCounterAggregates("gated", gatedCounterAggregates, {
          reason: "selector",
        });
      }
      scheduleFlush(group);
    },
    () => ({
      ...getGroupMeta(group, mutations),
      matchedTaskCount,
      gatedTaskCount,
      bypassedTaskCount,
      selectorGateMode: bypassSelectorGate ? "bypassed-large-batch" : "selector",
      selectorGateThreshold: MAX_SELECTOR_GATE_MUTATION_RECORDS,
    })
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
  }
};

const register = (task: DouYinMutationSchedulerTask): DouYinMutationSchedulerCleanup => {
  if (!task.id.trim()) {
    throw new Error("DouYinMutationScheduler task id is required");
  }

  validateMutationSelectors(task.id, task.mutationSelectors);
  tasksById.get(task.id)?.cleanup();
  const group = getOrCreateGroup(task.target, task.config);
  const scheduledTask: ScheduledTask = {
    ...task,
    group,
    cleaned: false,
    pending: false,
    lastRunAt: Number.NEGATIVE_INFINITY,
    minIntervalMs: Math.max(0, task.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS),
    cleanup: () => removeTask(scheduledTask),
  };

  group.tasks.set(task.id, scheduledTask);
  tasksById.set(task.id, scheduledTask);
  updateActiveTaskGauge(group);

  if (task.immediate) {
    markPending(scheduledTask, "immediate");
    scheduleFlush(group);
  }

  return scheduledTask.cleanup;
};

export const DouYinMutationScheduler = {
  register,
};
