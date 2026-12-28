/**
 * Executes video filter rules against transformed aweme data and owns rule function caches.
 *
 * Supports hybrid sync/async plans where declarative rules and declarative options run
 * synchronously without per-condition awaits and full conversions are materialized lazily
 * only when an async custom function rule actually executes without declared `requiredFields`.
 */
import { httpx, log, pops, utils } from "@/env";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import DOMUtils from "@whitesev/domutils";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import type {
  DouYinVideoAwemeInfoWithDOM,
  DouYinVideoAwemeInfoWithNetWork,
  DouYinVideoConversionInfo,
} from "../../../../types/DouYinVideoType";
import type {
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleDynamicOption,
  FilterField,
  FilterProjection,
  FilterRuleStringMatchMode,
} from "./DouYinVideoFilterTypes";
import { AwemeInfoTransformer } from "./AwemeInfoTransformer";
import { FilterDiagnosticsStore, filterDiagnosticsStore, type FilterRuleDiagnostic } from "./FilterDiagnosticsStore";
import {
  cloneAndFreezeSnapshot,
  compileStrictInProcessSandboxFunction,
  invokeStrictInProcessSandboxFunction,
  isFunctionHandlerRule,
  resolveRuleTrustLevel,
  runSandboxedRuleInWorkerIfAvailable,
  type SandboxWorkerFactory,
} from "./FilterRuleSandbox";

export type CompiledStringMatcher =
  | { kind: "regexp"; regexp: RegExp }
  | { kind: "includes"; text: string }
  | { kind: "equals"; text: string }
  | { kind: "invalid"; error: Error };

export type FilterRuleCheckConfig = {
  /** 视频信息的键（awemeInfo） */
  videoInfoKey: string;
  /** 视频信息的值（awemeInfo） */
  videoInfoValue: any;
  /** 自定义规则的键 */
  ruleKey: string;
  /** 自定义规则的值 */
  ruleValue: RegExp | string | undefined | null;
  /** 字符串或字符串数组匹配用的预编译规则值 */
  stringRuleValue?: RegExp | string | undefined | null;
  /** 字符串或字符串数组匹配用的编译态匹配器 */
  stringMatcher?: CompiledStringMatcher | null;
  /** 数字比较用的预解析规则值 */
  numberComparator?: FilterRuleNumberComparator | null;
  /** 布尔比较用的预裁剪规则值 */
  booleanRuleValue?: string;
  /** 原始的awemeInfo */
  awemeInfo: any;
  /** 对awemeInfo转换后的信息 */
  transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection;
  /** 当前的规则 */
  rule: DouYinVideoFilterRule;
  /** 当前匹配作用域（用于错误诊断） */
  scopeName?: string;
};

export type FilterBatchPerfMetrics = {
  scopeName: string;
  ruleCount: number;
  awemeCount: number;
  evaluatedAwemeCount: number;
  ruleAttemptCount: number;
  dynamicConditionAttemptCount: number;
  customFunctionAttemptCount: number;
  itemAwaitCount: number;
  customFunctionAwaitCount: number;
  awaitCount: number;
  ruleCpuMs: number;
  maxRuleSliceMs: number;
  sliceCount: number;
  slowRuleSliceCount: number;
};

export type FilterAwemeCheckResult<T extends boolean = false> = {
  /** 是否允许过滤 */
  isFilter: boolean;
  /** 命中的规则 */
  matchedFilterRule: T extends true ? DouYinVideoFilterRule[] : DouYinVideoFilterRule | null;
  /** 未命中的规则 */
  notMatchedFilterRule: T extends true ? DouYinVideoFilterRule[] : null;
  /** 转换后的视频信息（按需为稀疏 `FilterProjection` 或完整 `DouYinVideoConversionInfo`） */
  transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection;
  /** `transformAwemeInfo` 是否已物化为完整转换对象 */
  isFullProjection: boolean;
  /** 原始视频信息 */
  awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork;
};

export const createFilterBatchPerfMetrics = (
  scopeName: string,
  ruleCount: number,
  awemeCount: number
): FilterBatchPerfMetrics => ({
  scopeName,
  ruleCount,
  awemeCount,
  evaluatedAwemeCount: 0,
  ruleAttemptCount: 0,
  dynamicConditionAttemptCount: 0,
  customFunctionAttemptCount: 0,
  itemAwaitCount: 0,
  customFunctionAwaitCount: 0,
  awaitCount: 0,
  ruleCpuMs: 0,
  maxRuleSliceMs: 0,
  sliceCount: 0,
  slowRuleSliceCount: 0,
});

const FILTER_RULE_SLOW_THRESHOLD_MS = 16;
const DEFAULT_NETWORK_CUSTOM_FUNCTION_TIMEOUT_MS = 1500;
const DEFAULT_DOM_CUSTOM_FUNCTION_TIMEOUT_MS = 10000;
const DEFAULT_MAX_CONSECUTIVE_TIMEOUTS = 3;
const MAX_PREPARED_RULE_PLAN_CACHE = 32;
export const MAX_REGEX_PATTERN_LENGTH = 512;
export const MAX_REGEX_INPUT_LENGTH = 8192;

export type FilterRuleEngineOptions = {
  customFunctionTimeoutMs?: {
    network?: number;
    dom?: number;
  };
  /** 连续超时达到阈值后在当前会话暂停该规则，默认 3 次 */
  maxConsecutiveTimeouts?: number;
  /** 可选沙箱 Worker 工厂（浏览器默认使用 Web Worker，测试可注入 worker_threads 适配器） */
  sandboxWorkerFactory?: SandboxWorkerFactory;
  /** 禁用自动创建浏览器 Blob Worker（仅用于特殊 CSP/测试环境） */
  disableBrowserWorker?: boolean;
};

export type FilterRuleExecOptions = {
  /** 由评估入口指定，作用域只负责规则选择和诊断。 */
  inputSource?: "dom" | "network";
  /** 清空诊断只撤销旧写入，保留原批次的匹配结果。 */
  diagnosticRevision?: number;
  /** 仅异步网络批次及记录命中前缀需要。* 表示函数规则还可读取原始对象。 */
  reads?: Set<FilterField | "*">;
  signal?: AbortSignal;
  deadlineMs?: number;
  /** 定时器可能早于下一次单调时钟采样触发，整个响应共享到期结果。 */
  budget?: { expired: boolean };
  /** 解析弹窗使用的有效值。原始函数输入仍保持其来源结构。 */
  parseProjection?: DouYinVideoConversionInfo;
};

function budgetExpired(options?: FilterRuleExecOptions) {
  if (options?.budget?.expired) return true;
  if (options?.deadlineMs === undefined || performance.now() < options.deadlineMs) return false;
  if (options.budget) options.budget.expired = true;
  return true;
}

function projectParsedFields(info: DouYinVideoConversionInfo, fields: ReadonlySet<FilterField>): FilterProjection {
  const projectedFields = new Set(fields).add("awemeId");
  const projection: FilterProjection = { projectedFields };
  for (const field of projectedFields) Reflect.set(projection, field, info[field]);
  return projection;
}

const computeCpuPerAttemptMs = (ruleCpuMs: number, ruleAttemptCount: number) => {
  if (ruleAttemptCount <= 0) {
    return 0;
  }
  return Number((ruleCpuMs / ruleAttemptCount).toFixed(4));
};

const isAbortError = (error: unknown): boolean => {
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  return false;
};

class CustomFunctionTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomFunctionTimeoutError";
  }
}

type TimeoutExecutionOutcome<T> =
  | { status: "resolved"; value: T }
  | { status: "timeout"; error: CustomFunctionTimeoutError }
  | { status: "aborted" };

// 挂起的函数可能一直不结算。迟到回调不能与响应、信号和定时器共享闭包。
function observeLateAbort(promise: Promise<unknown>, acknowledge?: () => void) {
  const state: { error?: WeakRef<Error>; aborted?: boolean } = {};
  promise.catch((error) => {
    if (
      (state.error && error instanceof Error && error === state.error.deref()) ||
      (state.error && isAbortError(error))
    )
      acknowledge?.();
  });
  return state;
}

function abortRule(controller: AbortController, reason: unknown) {
  // 规则可以在挂起期间持有自己的 signal。V8 延迟格式化的错误栈会连带保留取消时的仓库和注册实例。
  // 读取栈以释放调用帧，保持 reason 身份及错误内容不变。
  try {
    if (reason instanceof Error || (typeof DOMException !== "undefined" && reason instanceof DOMException))
      void reason.stack;
  } catch {
    // 自定义错误可能没有可读的 stack，仍须中止并处理用户函数的迟到拒绝。
  }
  controller.abort(reason);
}

const runWithAbortableTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage: string,
  controller: AbortController,
  onLateAbortAcknowledged?: () => void,
  externalSignal?: AbortSignal
): Promise<TimeoutExecutionOutcome<T>> => {
  if (externalSignal?.aborted) {
    promise.catch(() => {});
    if (!controller.signal.aborted) {
      abortRule(controller, externalSignal.reason);
    }
    return { status: "aborted" };
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    if (!externalSignal) {
      return {
        status: "resolved",
        value: await promise,
      };
    }
  }
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const cancellation = observeLateAbort(promise, onLateAbortAcknowledged);
  let abortSentinel: symbol | undefined;
  const timeoutSentinel = Symbol("timeout");
  let timeoutError: CustomFunctionTimeoutError | undefined;
  let onExternalAbort: (() => void) | undefined;

  try {
    const racers: Promise<T>[] = [promise];
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      racers.push(
        new Promise<never>((_, reject) => {
          timerId = setTimeout(() => {
            timeoutError = new CustomFunctionTimeoutError(errorMessage);
            cancellation.error = new WeakRef(timeoutError);
            // 先确定竞速结果，再触发可能同步取消外层的回调。挂起的 Promise 只保留哨兵。
            reject(timeoutSentinel);
            try {
              abortRule(controller, timeoutError);
            } catch {
              // Ignore abort listener errors from user-supplied rules.
            }
          }, timeoutMs);
        })
      );
    }
    if (externalSignal) {
      abortSentinel = Symbol("external-abort");
      racers.push(
        new Promise<never>((_, reject) => {
          onExternalAbort = () => {
            if (cancellation.error) return;
            cancellation.aborted = true;
            try {
              if (!controller.signal.aborted) {
                abortRule(controller, externalSignal.reason);
              }
            } catch {
              // Ignore abort listener errors from user-supplied rules.
            }
            reject(abortSentinel);
          };
          externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        })
      );
    }
    const value = await Promise.race(racers);
    return {
      status: "resolved",
      value,
    };
  } catch (error) {
    if (cancellation.aborted && abortSentinel && error === abortSentinel) {
      return {
        status: "aborted",
      };
    }
    if (timeoutError && error === timeoutSentinel) {
      return {
        status: "timeout",
        error: timeoutError,
      };
    }
    throw error;
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
};

const commitRuleMatchAggregate = (metrics: FilterBatchPerfMetrics) => {
  if (metrics.ruleAttemptCount <= 0 && metrics.sliceCount <= 0) {
    return;
  }
  const roundedCpuMs = Math.round(metrics.ruleCpuMs * 100) / 100;
  const roundedMaxSliceMs = Math.round(metrics.maxRuleSliceMs * 100) / 100;
  const meta = {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    awemeCount: metrics.awemeCount,
    evaluatedAwemeCount: metrics.evaluatedAwemeCount,
    ruleAttemptCount: metrics.ruleAttemptCount,
    dynamicConditionAttemptCount: metrics.dynamicConditionAttemptCount,
    customFunctionAttemptCount: metrics.customFunctionAttemptCount,
    itemAwaitCount: metrics.itemAwaitCount,
    customFunctionAwaitCount: metrics.customFunctionAwaitCount,
    awaitCount: metrics.awaitCount,
    sliceCount: metrics.sliceCount,
    cpuPerAttemptMs: computeCpuPerAttemptMs(metrics.ruleCpuMs, metrics.ruleAttemptCount),
  };

  // Report true CPU slice duration & slice count (`filter.rule.cpuSlice`) separately
  // from rule attempt volume (`filter.rule.attempts`) so attempt counts never masquerade
  // as timing samples.
  if (metrics.sliceCount > 0) {
    DouYinPerformance.recordAggregate(
      "filter.rule.cpuSlice",
      {
        count: metrics.sliceCount,
        totalMs: roundedCpuMs,
        maxMs: roundedMaxSliceMs,
        slowCount: metrics.slowRuleSliceCount,
      },
      meta
    );
  }
  if (metrics.ruleAttemptCount > 0) {
    DouYinPerformance.increment("filter.rule.attempts", metrics.ruleAttemptCount, meta);
  }
};

export const flushFilterBatchPerfMetrics = (metrics: FilterBatchPerfMetrics | undefined) => {
  if (!metrics || !DouYinPerformance.isEnabled()) {
    return;
  }
  commitRuleMatchAggregate(metrics);
  const scopePrefix = `filter.response.${metrics.scopeName}`;
  const meta = {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    awemeCount: metrics.awemeCount,
    evaluatedAwemeCount: metrics.evaluatedAwemeCount,
    ruleAttemptCount: metrics.ruleAttemptCount,
    dynamicConditionAttemptCount: metrics.dynamicConditionAttemptCount,
    customFunctionAttemptCount: metrics.customFunctionAttemptCount,
    itemAwaitCount: metrics.itemAwaitCount,
    customFunctionAwaitCount: metrics.customFunctionAwaitCount,
    awaitCount: metrics.awaitCount,
    sliceCount: metrics.sliceCount,
    cpuPerAttemptMs: computeCpuPerAttemptMs(metrics.ruleCpuMs, metrics.ruleAttemptCount),
  };
  if (metrics.ruleAttemptCount > 0) {
    DouYinPerformance.increment(`${scopePrefix}.ruleAttemptCount`, metrics.ruleAttemptCount, meta);
  }
  if (metrics.dynamicConditionAttemptCount > 0) {
    DouYinPerformance.increment(
      `${scopePrefix}.dynamicConditionAttemptCount`,
      metrics.dynamicConditionAttemptCount,
      meta
    );
  }
  if (metrics.customFunctionAttemptCount > 0) {
    DouYinPerformance.increment(`${scopePrefix}.customFunctionAttemptCount`, metrics.customFunctionAttemptCount, meta);
  }
  if (metrics.itemAwaitCount > 0) {
    DouYinPerformance.increment(`${scopePrefix}.itemAwaitCount`, metrics.itemAwaitCount, meta);
  }
  if (metrics.customFunctionAwaitCount > 0) {
    DouYinPerformance.increment(`${scopePrefix}.customFunctionAwaitCount`, metrics.customFunctionAwaitCount, meta);
  }
  if (metrics.awaitCount > 0) {
    DouYinPerformance.increment(`${scopePrefix}.awaitCount`, metrics.awaitCount, meta);
  }
  if (metrics.ruleCpuMs > 0) {
    DouYinPerformance.record(`${scopePrefix}.ruleCpuMs`, Math.round(metrics.ruleCpuMs * 100) / 100, meta);
  }
  if (metrics.sliceCount > 0) {
    DouYinPerformance.recordAggregate(
      `${scopePrefix}.ruleCpuSlice`,
      {
        count: metrics.sliceCount,
        totalMs: Math.round(metrics.ruleCpuMs * 100) / 100,
        maxMs: Math.round(metrics.maxRuleSliceMs * 100) / 100,
        slowCount: metrics.slowRuleSliceCount,
      },
      meta
    );
  }
};

const recordRuleCpuSlice = (metrics: FilterBatchPerfMetrics, sliceStartedAt: number) => {
  const durationMs = performance.now() - sliceStartedAt;
  metrics.ruleCpuMs += durationMs;
  metrics.sliceCount++;
  if (durationMs > metrics.maxRuleSliceMs) {
    metrics.maxRuleSliceMs = durationMs;
  }
  if (durationMs >= FILTER_RULE_SLOW_THRESHOLD_MS) {
    metrics.slowRuleSliceCount++;
  }
};

type FilterRuleHandlerData = {
  ruleKey: string;
  transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection;
  awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork;
  signal: AbortSignal;
};

type FilterRuleHandler = (data: FilterRuleHandlerData) => unknown;

type FilterRuleNumberComparatorOperator = ">=" | ">" | "<=" | "<" | "=";

type FilterRuleNumberComparator = {
  operator: FilterRuleNumberComparatorOperator;
  value: number;
};

type PreparedFilterRuleOption = {
  option: DouYinVideoFilterRuleDynamicOption;
  fields: FilterField[];
  isFunctionHandler: boolean;
  declaredRequiredFields?: readonly FilterField[];
  rawRuleValue: RegExp | string | undefined | null;
  stringMatcher: CompiledStringMatcher | null;
  numberComparator: FilterRuleNumberComparator | null;
  booleanRuleValue: string | undefined;
};

type PreparedFilterRule = {
  rule: DouYinVideoFilterRule;
  kind: "sync" | "async";
  mainOption: PreparedFilterRuleOption;
  dynamicOptions: PreparedFilterRuleOption[];
  hasAsyncHandler: boolean;
  requiresFullProjection: boolean;
};

export type PreparedRulePlan = {
  fingerprint: string;
  cacheKey?: string;
  rules: PreparedFilterRule[];
  sourceRules: readonly DouYinVideoFilterRule[];
  hasAsyncHandler: boolean;
  requiredFields: ReadonlySet<FilterField>;
  requiresFullProjection: boolean;
};

export type CompiledRulePlan = PreparedRulePlan;

type EvaluatedOptionMatch = {
  matched: boolean;
  matchedField?: FilterField;
  matchedValue?: unknown;
};

type MatchedDynamicDetail = {
  preparedOption: PreparedFilterRuleOption;
  field: FilterField;
  value: unknown;
};

const NUMBER_COMPARATOR_REGEXP = /^\s*(>=|>|<=|<|=)\s*(-?\d+(?:\.\d+)?)\s*$/;

const normalizeRuleNameList = (ruleName: DouYinVideoFilterRuleDynamicOption["ruleName"]): FilterField[] => {
  if (Array.isArray(ruleName)) {
    return ruleName;
  }
  return ruleName ? [ruleName] : [];
};

const parseNumberComparator = (ruleValue: string): FilterRuleNumberComparator | null => {
  const match = NUMBER_COMPARATOR_REGEXP.exec(ruleValue);
  if (!match) {
    return null;
  }
  const operator = match[1] as FilterRuleNumberComparatorOperator;
  const compareNumber = Number(match[2]);
  if (!Number.isFinite(compareNumber)) {
    return null;
  }
  return { operator, value: compareNumber };
};

const BOOLEAN_FILTER_FIELDS = new Set<string>([
  "isLive",
  "isAds",
  "isPicture",
  "isMixInfo",
  "isSeriesInfo",
  "isProduct",
  "isPrivate",
  "isFollow",
]);

/**
 * Estimates relative evaluation cost for stable rule ordering:
 * 0 = boolean, 1 = numeric comparator, 2 = literal equals/includes,
 * 3 = regexp, 4 = custom function (main or dynamic).
 */
export const getFilterRuleCostRank = (rule: DouYinVideoFilterRule): number => {
  if (isFunctionHandlerRule(rule)) {
    return 4;
  }
  const fields = normalizeRuleNameList(rule.data.ruleName);
  const rawValue = typeof rule.data.ruleValue === "string" ? rule.data.ruleValue.trim() : "";
  if (
    fields.length > 0 &&
    fields.every((field) => BOOLEAN_FILTER_FIELDS.has(field)) &&
    (rawValue === "true" || rawValue === "false")
  ) {
    return 0;
  }
  if (rawValue && parseNumberComparator(rawValue) !== null) {
    return 1;
  }
  if (rule.data.matchMode === "equals" || rule.data.matchMode === "includes") {
    return 2;
  }
  return 3;
};

/**
 * Detects catastrophic backtracking (ReDoS) constructs such as nested quantifiers
 * (`(a+)+`, `(a*)*`, `(\w+){2,}`) and overly long regex patterns.
 */
export const detectUnsafeRegexPattern = (pattern: string): string | null => {
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return `正则表达式长度超过上限 (${MAX_REGEX_PATTERN_LENGTH})`;
  }
  const isRepeatingQuantifierAt = (index: number): { matched: boolean; nextIndex: number } => {
    const ch = pattern[index];
    if (ch === "+" || ch === "*") {
      return { matched: true, nextIndex: index + 1 };
    }
    if (ch === "{") {
      const rest = pattern.slice(index);
      const braceMatch = /^\{(\d+)(?:,(\d*))?\}/.exec(rest);
      if (braceMatch) {
        const min = Number(braceMatch[1]);
        const maxStr = braceMatch[2];
        const isRepeatable = maxStr === "" || (maxStr !== undefined ? Number(maxStr) > 1 : min > 1);
        return { matched: isRepeatable, nextIndex: index + braceMatch[0].length };
      }
    }
    return { matched: false, nextIndex: index };
  };

  let inCharClass = false;
  let escaped = false;
  const groupStack: { hasRepeatableQuantifier: boolean }[] = [];

  for (let index = 0; index < pattern.length; index++) {
    const ch = pattern[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
      }
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      groupStack.push({ hasRepeatableQuantifier: false });
      continue;
    }
    if (ch === ")") {
      const frame = groupStack.pop();
      if (!frame) {
        continue;
      }
      const quant = isRepeatingQuantifierAt(index + 1);
      if (quant.matched) {
        if (frame.hasRepeatableQuantifier) {
          return "检测到嵌套量词，存在正则回溯风险 (ReDoS)";
        }
        for (let stackIdx = 0; stackIdx < groupStack.length; stackIdx++) {
          groupStack[stackIdx].hasRepeatableQuantifier = true;
        }
        index = quant.nextIndex - 1;
      } else if (frame.hasRepeatableQuantifier && groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasRepeatableQuantifier = true;
      }
      continue;
    }
    if (groupStack.length > 0) {
      const quant = isRepeatingQuantifierAt(index);
      if (quant.matched) {
        groupStack[groupStack.length - 1].hasRepeatableQuantifier = true;
        index = quant.nextIndex - 1;
      }
    }
  }
  return null;
};

export const validateDeclarativeRulePattern = (
  option: Pick<DouYinVideoFilterRuleDynamicOption, "isFunctionHandler" | "ruleValue" | "matchMode">
): Error | null => {
  if (option.isFunctionHandler) {
    return null;
  }
  if (option.matchMode === "includes" || option.matchMode === "equals") {
    return null;
  }
  if (typeof option.ruleValue !== "string") {
    return null;
  }
  const unsafeReason = detectUnsafeRegexPattern(option.ruleValue);
  if (unsafeReason) {
    return new Error(unsafeReason);
  }
  try {
    new RegExp(option.ruleValue);
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
};

const compileStringMatcher = (
  ruleValue: RegExp | string | undefined | null,
  isFunctionHandler: boolean | undefined,
  matchMode: FilterRuleStringMatchMode | undefined
): CompiledStringMatcher | null => {
  if (isFunctionHandler || ruleValue == null) {
    return null;
  }
  if (ruleValue instanceof RegExp) {
    const unsafeReason = detectUnsafeRegexPattern(ruleValue.source);
    if (unsafeReason) {
      return {
        kind: "invalid",
        error: new Error(unsafeReason),
      };
    }
    return {
      kind: "regexp",
      regexp: ruleValue,
    };
  }
  if (matchMode === "includes") {
    return {
      kind: "includes",
      text: String(ruleValue),
    };
  }
  if (matchMode === "equals") {
    return {
      kind: "equals",
      text: String(ruleValue),
    };
  }
  const unsafeReason = detectUnsafeRegexPattern(ruleValue);
  if (unsafeReason) {
    return {
      kind: "invalid",
      error: new Error(unsafeReason),
    };
  }
  try {
    return {
      kind: "regexp",
      regexp: new RegExp(ruleValue),
    };
  } catch (error) {
    return {
      kind: "invalid",
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
};

const testStringWithMatcher = (
  value: string,
  matcher: Exclude<CompiledStringMatcher, { kind: "invalid" }>
): boolean => {
  if (matcher.kind === "regexp") {
    if (matcher.regexp.global || matcher.regexp.sticky) {
      matcher.regexp.lastIndex = 0;
    }
    const bounded = value.length > MAX_REGEX_INPUT_LENGTH ? value.slice(0, MAX_REGEX_INPUT_LENGTH) : value;
    return matcher.regexp.test(bounded);
  }
  if (matcher.kind === "equals") {
    return value === matcher.text;
  }
  return value.includes(matcher.text);
};

const prepareFilterRuleOption = (option: DouYinVideoFilterRuleDynamicOption): PreparedFilterRuleOption => {
  const isFunctionHandler = Boolean(option.isFunctionHandler) && typeof option.ruleValue === "string";
  // 执行参数属于编译时快照，命中行仍从本次调用的 sourceRules 取。
  const fields = [...normalizeRuleNameList(option.ruleName)];
  const value = option.ruleValue as string | RegExp;
  const ruleValue = value instanceof RegExp ? new RegExp(value.source, value.flags) : value;
  const declaredRequiredFields =
    isFunctionHandler && Array.isArray(option.requiredFields) && option.requiredFields.length > 0
      ? [...option.requiredFields]
      : undefined;
  return {
    option: {
      ...option,
      ruleName: fields,
      requiredFields: declaredRequiredFields,
    },
    fields,
    isFunctionHandler,
    declaredRequiredFields,
    rawRuleValue: ruleValue,
    stringMatcher: compileStringMatcher(ruleValue, isFunctionHandler, option.matchMode),
    numberComparator: !isFunctionHandler && typeof ruleValue === "string" ? parseNumberComparator(ruleValue) : null,
    booleanRuleValue: !isFunctionHandler && typeof ruleValue === "string" ? ruleValue.trim() : undefined,
  };
};

const serializeOptionFingerprint = (option: DouYinVideoFilterRuleDynamicOption) => [
  Array.isArray(option.ruleName) ? option.ruleName : [option.ruleName ?? ""],
  Boolean(option.isFunctionHandler),
  option.matchMode ?? "regexp",
  Array.isArray(option.requiredFields) ? option.requiredFields : null,
  (option.ruleValue as unknown) instanceof RegExp
    ? ["RegExp", (option.ruleValue as unknown as RegExp).source, (option.ruleValue as unknown as RegExp).flags]
    : [typeof option.ruleValue, option.ruleValue ?? null],
];

const computeRulePlanFingerprint = (rules: readonly DouYinVideoFilterRule[]): string => {
  const payload = new Array(rules.length);
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index];
    payload[index] = [
      rule.uuid,
      rule.name,
      Boolean(rule.enable),
      serializeOptionFingerprint(rule.data),
      Array.isArray(rule.dynamicData) ? rule.dynamicData.map(serializeOptionFingerprint) : null,
    ];
  }
  return JSON.stringify(payload);
};

const compareNumberValue = (videoInfoValue: number, comparator: FilterRuleNumberComparator) => {
  switch (comparator.operator) {
    case ">=":
      return videoInfoValue >= comparator.value;
    case ">":
      return videoInfoValue > comparator.value;
    case "<=":
      return videoInfoValue <= comparator.value;
    case "<":
      return videoInfoValue < comparator.value;
    case "=":
      return videoInfoValue === comparator.value;
  }
};

export class FilterRuleEngine {
  private readonly transformer: AwemeInfoTransformer;
  private readonly diagnosticsStore: FilterDiagnosticsStore;
  private readonly networkCustomFunctionTimeoutMs: number;
  private readonly domCustomFunctionTimeoutMs: number;
  private readonly maxConsecutiveTimeouts: number;
  private readonly sandboxWorkerFactory?: SandboxWorkerFactory;
  private readonly disableBrowserWorker: boolean;
  private readonly privilegedHandlerFunctionMap = new Map<string, FilterRuleHandler>();
  private readonly sandboxedHandlerFunctionMap = new Map<
    string,
    ReturnType<typeof compileStrictInProcessSandboxFunction>
  >();
  private readonly preparedRulePlanByFingerprint = new Map<string, PreparedRulePlan>();
  private readonly preparedRulePlanByKey = new Map<string, PreparedRulePlan>();
  private readonly reportedInvalidRegexKeys = new Set<string>();
  // 覆盖或清空规则后，旧求值的迟到结果不能恢复已清除的超时计数和熔断状态。
  private ruleRevision = 0;
  private planCompileCount = 0;
  private planFingerprintCount = 0;

  constructor(
    transformer = new AwemeInfoTransformer(),
    diagnosticsStore = filterDiagnosticsStore,
    options: FilterRuleEngineOptions = {}
  ) {
    this.transformer = transformer;
    this.diagnosticsStore = diagnosticsStore;
    this.networkCustomFunctionTimeoutMs =
      options.customFunctionTimeoutMs?.network ?? DEFAULT_NETWORK_CUSTOM_FUNCTION_TIMEOUT_MS;
    this.domCustomFunctionTimeoutMs = options.customFunctionTimeoutMs?.dom ?? DEFAULT_DOM_CUSTOM_FUNCTION_TIMEOUT_MS;
    this.maxConsecutiveTimeouts = Math.max(1, options.maxConsecutiveTimeouts ?? DEFAULT_MAX_CONSECUTIVE_TIMEOUTS);
    this.sandboxWorkerFactory = options.sandboxWorkerFactory;
    this.disableBrowserWorker = options.disableBrowserWorker ?? false;
  }

  get diagnosticRevision() {
    return this.diagnosticsStore.revision;
  }

  private lateAbortObserver(
    diagnosticRevision: number,
    rule: DouYinVideoFilterRule,
    context: { scope: string; awemeId?: string }
  ) {
    const owner = new WeakRef(this);
    const revision = this.ruleRevision;
    return () => {
      const engine = owner.deref();
      if (engine?.ruleRevision === revision && engine.diagnosticRevision === diagnosticRevision)
        engine.diagnosticsStore.recordAborted(rule, context);
    };
  }

  invalidateRule(ruleUuid?: string) {
    if (!ruleUuid) {
      this.invalidateAll();
      return;
    }
    this.invalidatePlans([ruleUuid]);
  }

  invalidatePlans(changedIds: readonly string[], retained?: ReadonlySet<string>) {
    this.ruleRevision++;
    this.preparedRulePlanByFingerprint.clear();
    this.preparedRulePlanByKey.clear();
    if (!changedIds.length) return;
    // 重编译与恢复执行是两件事。只解除内容发生变化的规则的会话暂停。
    this.privilegedHandlerFunctionMap.clear();
    this.sandboxedHandlerFunctionMap.clear();
    this.reportedInvalidRegexKeys.clear();
    this.diagnosticsStore.clearChanged(changedIds, retained);
  }

  invalidateAll() {
    this.invalidatePlans([]);
    this.privilegedHandlerFunctionMap.clear();
    this.sandboxedHandlerFunctionMap.clear();
    this.reportedInvalidRegexKeys.clear();
    this.diagnosticsStore.clearAll();
  }

  getPlanCompileCount(): number {
    return this.planCompileCount;
  }

  getPlanFingerprintCount(): number {
    return this.planFingerprintCount;
  }

  clearDiagnostics() {
    this.diagnosticsStore.clearAll();
    this.reportedInvalidRegexKeys.clear();
  }

  isRuleDisabled(rule: string | DouYinVideoFilterRule): boolean {
    if (typeof rule === "string")
      return this.diagnosticsStore.getAll().some((row) => row.uuid === rule && !!row.disabledReason);
    return !!this.diagnosticsStore.getRuleDiagnostic(rule)?.disabledReason;
  }

  private buildRulePlan(
    rules: readonly DouYinVideoFilterRule[],
    fingerprint: string,
    cacheKey?: string
  ): PreparedRulePlan {
    this.planCompileCount++;
    let hasAsyncHandler = false;
    let planRequiresFullProjection = false;
    const requiredFields = new Set<FilterField>();

    const collectOptionFields = (preparedOption: PreparedFilterRuleOption) => {
      for (let index = 0; index < preparedOption.fields.length; index++) {
        requiredFields.add(preparedOption.fields[index]);
      }
      if (preparedOption.declaredRequiredFields) {
        for (let index = 0; index < preparedOption.declaredRequiredFields.length; index++) {
          requiredFields.add(preparedOption.declaredRequiredFields[index]);
        }
      }
    };

    const preparedRules: PreparedFilterRule[] = rules.map((rule) => {
      if (cacheKey) this.diagnosticsStore.bindVersionedRule(rule);
      const mainOption = prepareFilterRuleOption(rule.data);
      const dynamicOptions = Array.isArray(rule.dynamicData)
        ? rule.dynamicData.map((option) => prepareFilterRuleOption(option))
        : [];
      collectOptionFields(mainOption);
      for (let dynIndex = 0; dynIndex < dynamicOptions.length; dynIndex++) {
        collectOptionFields(dynamicOptions[dynIndex]);
      }
      const ruleHasAsyncHandler =
        mainOption.isFunctionHandler || dynamicOptions.some((dynamicOption) => dynamicOption.isFunctionHandler);
      const ruleRequiresFullProjection =
        (mainOption.isFunctionHandler && !mainOption.declaredRequiredFields) ||
        dynamicOptions.some(
          (dynamicOption) => dynamicOption.isFunctionHandler && !dynamicOption.declaredRequiredFields
        );
      if (ruleHasAsyncHandler) {
        hasAsyncHandler = true;
      }
      if (ruleRequiresFullProjection) {
        planRequiresFullProjection = true;
      }
      return {
        rule,
        kind: ruleHasAsyncHandler ? "async" : "sync",
        mainOption,
        dynamicOptions,
        hasAsyncHandler: ruleHasAsyncHandler,
        requiresFullProjection: ruleRequiresFullProjection,
      };
    });

    return {
      fingerprint,
      cacheKey,
      rules: preparedRules,
      sourceRules: rules,
      hasAsyncHandler,
      requiredFields,
      requiresFullProjection: planRequiresFullProjection,
    };
  }

  /**
   * Compiles or looks up a reusable `PreparedRulePlan`.
   *
   * When `cacheKey` (e.g. repository version + scope + enabledOnly) is supplied,
   * cache lookup is O(1) without computing or JSON-serializing a full rule fingerprint.
   */
  compileRulePlan(rules: readonly DouYinVideoFilterRule[], cacheKey?: string): PreparedRulePlan {
    if (cacheKey) {
      return this.cachedPlan(this.preparedRulePlanByKey, rules, cacheKey, cacheKey);
    }
    // 无版本的公开计划可由调用方跨次保存，执行条件和来源行必须同一时刻固定。
    return this.prepareRulePlan(structuredClone(rules));
  }

  private prepareRulePlan(rules: readonly DouYinVideoFilterRule[]): PreparedRulePlan {
    this.planFingerprintCount++;
    const plan = this.cachedPlan(this.preparedRulePlanByFingerprint, rules, computeRulePlanFingerprint(rules));
    // 指纹只描述执行条件，来源行仍属于本次调用。
    return plan.sourceRules === rules ? plan : { ...plan, sourceRules: rules };
  }

  private cachedPlan(
    cache: Map<string, PreparedRulePlan>,
    rules: readonly DouYinVideoFilterRule[],
    key: string,
    versionKey?: string
  ) {
    const hit = cache.get(key);
    if (hit) cache.delete(key);
    const plan = hit ?? this.buildRulePlan(rules, key, versionKey);
    cache.set(key, plan);
    if (cache.size > MAX_PREPARED_RULE_PLAN_CACHE) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    return plan;
  }

  inspectRulePlan(
    rules: DouYinVideoFilterRule[]
  ): Pick<PreparedRulePlan, "hasAsyncHandler" | "requiredFields" | "requiresFullProjection" | "fingerprint"> {
    const plan = this.prepareRulePlan(rules);
    return {
      fingerprint: plan.fingerprint,
      hasAsyncHandler: plan.hasAsyncHandler,
      requiredFields: plan.requiredFields,
      requiresFullProjection: plan.requiresFullProjection,
    };
  }

  hasAsyncHandler(rules: DouYinVideoFilterRule[]): boolean {
    if (!rules.length) {
      return false;
    }
    return this.prepareRulePlan(rules).hasAsyncHandler;
  }

  getDiagnostics(ruleUuid: string | DouYinVideoFilterRule): FilterRuleDiagnostic | undefined;
  getDiagnostics(): FilterRuleDiagnostic[];
  getDiagnostics(ruleUuid?: string | DouYinVideoFilterRule) {
    if (ruleUuid) {
      return this.diagnosticsStore.getRuleDiagnostic(ruleUuid);
    }
    return this.diagnosticsStore.getAll();
  }

  private recordFunctionRuleError(
    config: FilterRuleCheckConfig,
    ruleDynamicOption: DouYinVideoFilterRuleDynamicOption,
    error: unknown,
    extraLogData: Record<string, unknown> = {}
  ) {
    this.diagnosticsStore.recordError(
      config.rule,
      {
        scope: config.scopeName ?? "unknown",
        awemeId: config.transformAwemeInfo?.awemeId,
      },
      error
    );
    log.error("视频过滤器规则: 自定义函数执行失败", {
      ruleUuid: config.rule.uuid,
      ruleName: config.rule.name,
      ruleKey: config.ruleKey,
      scope: config.scopeName ?? "unknown",
      awemeId: config.transformAwemeInfo?.awemeId,
      ruleValue: ruleDynamicOption.ruleValue,
      error,
      ...extraLogData,
    });
  }

  private recordDeclarativeRuleError(
    rule: DouYinVideoFilterRule,
    scopeName: string,
    awemeId: string | undefined,
    ruleValue: unknown,
    error: Error
  ) {
    const reportKey = `${rule.uuid}:${String(ruleValue)}`;
    this.diagnosticsStore.recordError(
      rule,
      {
        scope: scopeName,
        awemeId,
      },
      error
    );
    if (this.reportedInvalidRegexKeys.has(reportKey)) {
      return;
    }
    this.reportedInvalidRegexKeys.add(reportKey);
    log.error("视频过滤器规则: 非法正则表达式已跳过", {
      ruleUuid: rule.uuid,
      ruleName: rule.name,
      scope: scopeName,
      awemeId,
      ruleValue,
      error,
    });
  }

  private buildRuleCheckConfig(
    field: FilterField,
    fieldValue: unknown,
    preparedOption: PreparedFilterRuleOption,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection,
    filterRule: DouYinVideoFilterRule,
    scopeName: string
  ): FilterRuleCheckConfig {
    return {
      videoInfoKey: field,
      videoInfoValue: fieldValue,
      ruleKey: field,
      ruleValue: preparedOption.rawRuleValue,
      stringRuleValue: preparedOption.rawRuleValue,
      stringMatcher: preparedOption.stringMatcher,
      numberComparator: preparedOption.numberComparator,
      booleanRuleValue: preparedOption.booleanRuleValue,
      awemeInfo,
      transformAwemeInfo,
      rule: filterRule,
      scopeName,
    };
  }

  /**
   * 同步声明式规则匹配（正则/包含/完全等于、数值比较、布尔、字符串数组）。
   */
  private checkDeclarativeRule(
    videoInfoValue: unknown,
    prepared: PreparedFilterRuleOption,
    createLazyConfig?: () => FilterRuleCheckConfig,
    onInvalidMatcher?: (error: Error) => void
  ): boolean {
    if (videoInfoValue == null) {
      return false;
    }
    const rawRuleValue = prepared.rawRuleValue;
    if (rawRuleValue == null) {
      return false;
    }
    if (typeof videoInfoValue === "string") {
      const matcher = prepared.stringMatcher;
      if (!matcher) {
        return false;
      }
      if (matcher.kind === "invalid") {
        onInvalidMatcher?.(matcher.error);
        return false;
      }
      return testStringWithMatcher(videoInfoValue, matcher);
    }
    if (typeof videoInfoValue === "object") {
      if (Array.isArray(videoInfoValue)) {
        const matcher = prepared.stringMatcher;
        if (!matcher) {
          return false;
        }
        if (matcher.kind === "invalid") {
          onInvalidMatcher?.(matcher.error);
          return false;
        }
        for (let index = 0; index < videoInfoValue.length; index++) {
          const awemeInfoDictValue = videoInfoValue[index];
          if (
            typeof awemeInfoDictValue === "string" &&
            awemeInfoDictValue.length > 0 &&
            testStringWithMatcher(awemeInfoDictValue, matcher)
          ) {
            return true;
          }
        }
      }
      return false;
    }
    if (typeof videoInfoValue === "number") {
      if (prepared.numberComparator) {
        return compareNumberValue(videoInfoValue, prepared.numberComparator);
      }
      if (typeof rawRuleValue === "string") {
        const ruleValue = rawRuleValue.trim();
        const hasValidOperator =
          ruleValue.startsWith(">=") ||
          ruleValue.startsWith(">") ||
          ruleValue.startsWith("<=") ||
          ruleValue.startsWith("<") ||
          ruleValue.startsWith("=");
        if (!hasValidOperator) {
          log.warn(
            "视频过滤器-未经允许的比较符号: ",
            createLazyConfig?.() ?? { videoInfoValue, ruleValue: rawRuleValue }
          );
          return false;
        }
        log.warn(
          "过滤器-解析比较大小的数字失败: ",
          createLazyConfig?.() ?? { videoInfoValue, ruleValue: rawRuleValue }
        );
        return false;
      }
      return false;
    }
    if (typeof videoInfoValue === "boolean") {
      if (typeof rawRuleValue === "string") {
        const trimRuleValue = prepared.booleanRuleValue ?? rawRuleValue.trim();
        return (videoInfoValue ? "true" : "false") === trimRuleValue;
      }
      return false;
    }
    return false;
  }

  /**
   * 异步自定义函数规则匹配（带沙箱分级隔离、冻结快照、AbortSignal、严格超时与连续超时熔断）。
   */
  private async checkFunctionRule(
    config: FilterRuleCheckConfig,
    ruleDynamicOption: DouYinVideoFilterRuleDynamicOption,
    metrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<boolean> {
    const revision = this.ruleRevision;
    const diagnosticRevision = execOptions?.diagnosticRevision ?? this.diagnosticRevision;
    const mayRecord = () => this.diagnosticRevision === diagnosticRevision;
    if (this.isRuleDisabled(config.rule)) {
      return false;
    }
    if (execOptions?.signal?.aborted) {
      return false;
    }
    if (config.videoInfoValue == null || config.ruleValue == null) {
      return false;
    }
    const baseTimeoutMs =
      execOptions?.inputSource === "dom" ? this.domCustomFunctionTimeoutMs : this.networkCustomFunctionTimeoutMs;
    let effectiveTimeoutMs = baseTimeoutMs;
    let limitedByBudget = false;
    // 快照复制、Worker 创建和本地编译都消耗响应预算，在实际派发前才决定计时长度。
    const dispatchTimeout = (): number | undefined => {
      // 外部取消由 Worker 或本地执行器结算，不能在这里当作预算耗尽而漏记。
      if (revision !== this.ruleRevision || execOptions?.budget?.expired) return;
      if (execOptions?.deadlineMs === undefined) return baseTimeoutMs;
      const remainingMs = execOptions.deadlineMs - performance.now();
      if (remainingMs <= 0) {
        if (execOptions.budget) execOptions.budget.expired = true;
        return;
      }
      limitedByBudget = !(baseTimeoutMs > 0) || remainingMs <= baseTimeoutMs;
      effectiveTimeoutMs = limitedByBudget ? remainingMs : baseTimeoutMs;
      return effectiveTimeoutMs;
    };
    if (metrics) {
      metrics.customFunctionAttemptCount++;
      metrics.customFunctionAwaitCount++;
      metrics.awaitCount++;
    }
    const controller = new AbortController();
    // Always pass deeply cloned & frozen snapshots so custom functions cannot mutate
    // shared transformAwemeInfo / awemeInfo seen by downstream rules, AwemeStore, or logs.
    const frozenTransform = cloneAndFreezeSnapshot(config.transformAwemeInfo);
    const frozenAweme = cloneAndFreezeSnapshot(config.awemeInfo);
    const data: FilterRuleHandlerData = Object.freeze({
      ruleKey: config.ruleKey,
      transformAwemeInfo: frozenTransform as DouYinVideoConversionInfo | FilterProjection,
      awemeInfo: frozenAweme as DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
      signal: controller.signal,
    });
    const trustLevel = resolveRuleTrustLevel(config.rule);
    const functionCacheKey = `${config.rule.uuid}:${trustLevel}:${ruleDynamicOption.ruleValue}`;
    const diagnosticContext = {
      scope: config.scopeName ?? "unknown",
      awemeId: config.transformAwemeInfo?.awemeId,
    };
    const handleTimeout = (timeoutError: Error) => {
      if (limitedByBudget) {
        if (execOptions?.budget) execOptions.budget.expired = true;
        return;
      }
      if (!mayRecord()) return;
      const consecutive = this.diagnosticsStore.recordTimeout(config.rule, diagnosticContext, timeoutError);
      log.error("视频过滤器规则: 自定义函数执行超时", {
        ruleUuid: config.rule.uuid,
        ruleName: config.rule.name,
        ruleKey: config.ruleKey,
        scope: diagnosticContext.scope,
        awemeId: diagnosticContext.awemeId,
        timeoutMs: effectiveTimeoutMs,
        consecutiveTimeouts: consecutive,
      });
      if (consecutive >= this.maxConsecutiveTimeouts) {
        const reason = `连续超时 ${consecutive} 次，已在当前会话暂停执行`;
        this.diagnosticsStore.recordDisabled(config.rule, reason);
        log.warn("视频过滤器规则: 连续超时已熔断禁用", {
          ruleUuid: config.rule.uuid,
          ruleName: config.rule.name,
          reason,
        });
      }
    };

    // Worker 不可用时仍会让出一次微任务。排队与真正调用之间可能取消、换代或到期。
    const skipped = Symbol("skipped");
    const schedule = (invoke: () => unknown) =>
      Promise.resolve().then(() =>
        revision !== this.ruleRevision ||
        controller.signal.aborted ||
        execOptions?.signal?.aborted ||
        budgetExpired(execOptions)
          ? skipped
          : invoke()
      );
    let handlerResult: unknown;
    try {
      if (trustLevel === "sandboxed-function") {
        const workerOutcome = await DouYinPerformance.measure(
          "filter.rule.customFunction",
          () =>
            runSandboxedRuleInWorkerIfAvailable({
              code: ruleDynamicOption.ruleValue,
              payload: {
                ruleKey: config.ruleKey,
                transformAwemeInfo: frozenTransform,
                awemeInfo: frozenAweme,
              },
              dispatchTimeout,
              signal: execOptions?.signal,
              workerFactory: this.sandboxWorkerFactory,
              disableBrowserWorker: this.disableBrowserWorker,
            }),
          {
            scopeName: config.scopeName,
            ruleUuid: config.rule.uuid,
            ruleName: config.rule.name,
            ruleKey: config.ruleKey,
            trustLevel,
          }
        );

        if (revision !== this.ruleRevision) return false;
        if (workerOutcome !== null) {
          if (workerOutcome.status === "skipped") return false;
          if (workerOutcome.status === "aborted") {
            if (mayRecord()) this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
            return false;
          }
          if (workerOutcome.status === "timeout") {
            handleTimeout(workerOutcome.error);
            return false;
          }
          if (workerOutcome.status === "error") {
            if (mayRecord()) this.recordFunctionRuleError(config, ruleDynamicOption, workerOutcome.error);
            return false;
          }
          handlerResult = workerOutcome.value;
          if (mayRecord()) this.diagnosticsStore.resetConsecutiveTimeouts(config.rule);
        } else {
          // 等待 Worker 可用性期间可能先取消后到期。此时尚无本地执行器负责结算。
          if (execOptions?.signal?.aborted) {
            if (mayRecord()) this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
            return false;
          }
          let sandboxedFn = this.sandboxedHandlerFunctionMap.get(functionCacheKey);
          if (!sandboxedFn) {
            sandboxedFn = compileStrictInProcessSandboxFunction(ruleDynamicOption.ruleValue);
            this.sandboxedHandlerFunctionMap.set(functionCacheKey, sandboxedFn);
          }
          if (dispatchTimeout() === undefined) return false;
          const outcome = await DouYinPerformance.measure(
            "filter.rule.customFunction",
            () =>
              runWithAbortableTimeout(
                schedule(() => invokeStrictInProcessSandboxFunction(sandboxedFn!, data)),
                effectiveTimeoutMs,
                `视频过滤器规则: 沙箱函数执行超时 (${effectiveTimeoutMs}ms)`,
                controller,
                this.lateAbortObserver(diagnosticRevision, config.rule, diagnosticContext),
                execOptions?.signal
              ),
            {
              scopeName: config.scopeName,
              ruleUuid: config.rule.uuid,
              ruleName: config.rule.name,
              ruleKey: config.ruleKey,
              trustLevel,
            }
          );
          if (revision !== this.ruleRevision) return false;
          if (outcome.status === "aborted") {
            if (mayRecord()) this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
            return false;
          }
          if (outcome.status === "timeout") {
            handleTimeout(outcome.error);
            return false;
          }
          if (outcome.value === skipped) return false;
          handlerResult = outcome.value;
          if (mayRecord()) this.diagnosticsStore.resetConsecutiveTimeouts(config.rule);
        }
      } else {
        // Privileged local function: explicitly authorized by local user with verified contentHash.
        let handlerFunction = this.privilegedHandlerFunctionMap.get(functionCacheKey);
        if (!handlerFunction) {
          handlerFunction = utils.createFunction("data", ruleDynamicOption.ruleValue, true).bind({
            utils: utils,
            DOMUtils: DOMUtils,
            httpx: httpx,
            Qmsg: Qmsg,
            pops: pops,
            log: log,
            window: window,
            unsafeWindow: unsafeWindow,
          }) as FilterRuleHandler;
          this.privilegedHandlerFunctionMap.set(functionCacheKey, handlerFunction);
        }
        if (dispatchTimeout() === undefined) return false;
        const outcome = await DouYinPerformance.measure(
          "filter.rule.customFunction",
          () =>
            runWithAbortableTimeout(
              schedule(() => handlerFunction!(data)),
              effectiveTimeoutMs,
              `视频过滤器规则: 自定义函数执行超时 (${effectiveTimeoutMs}ms)`,
              controller,
              this.lateAbortObserver(diagnosticRevision, config.rule, diagnosticContext),
              execOptions?.signal
            ),
          {
            scopeName: config.scopeName,
            ruleUuid: config.rule.uuid,
            ruleName: config.rule.name,
            ruleKey: config.ruleKey,
            trustLevel,
          }
        );
        if (revision !== this.ruleRevision) return false;
        if (outcome.status === "aborted") {
          if (mayRecord()) this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
          return false;
        }
        if (outcome.status === "timeout") {
          handleTimeout(outcome.error);
          return false;
        }
        if (outcome.value === skipped) return false;
        handlerResult = outcome.value;
        if (mayRecord()) this.diagnosticsStore.resetConsecutiveTimeouts(config.rule);
      }
    } catch (error) {
      if (revision !== this.ruleRevision) return false;
      if (controller.signal.aborted || execOptions?.signal?.aborted || isAbortError(error)) {
        if (mayRecord()) this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
      }
      if (mayRecord()) this.recordFunctionRuleError(config, ruleDynamicOption, error);
      return false;
    }
    if (typeof handlerResult !== "boolean") {
      const error = new TypeError("视频过滤器规则: 函数返回值类型必须为boolean类型");
      if (mayRecord())
        this.recordFunctionRuleError(config, ruleDynamicOption, error, {
          handlerResult,
        });
      return false;
    }
    return handlerResult;
  }

  /**
   * 根据视频信息，判断是否需要屏蔽
   * @param config 校验信息
   * @param ruleDynamicOption 动态规则的配置信息
   */
  async checkFilterWithRule(
    config: FilterRuleCheckConfig,
    ruleDynamicOption: DouYinVideoFilterRuleDynamicOption
  ): Promise<boolean> {
    const matchStartedAt = DouYinPerformance.isEnabled() ? performance.now() : undefined;
    try {
      if (config.videoInfoValue == null || config.ruleValue == null) {
        return false;
      }
      if (ruleDynamicOption.isFunctionHandler && typeof ruleDynamicOption.ruleValue === "string") {
        return await this.checkFunctionRule(
          { ...config, rule: structuredClone(config.rule) },
          { ...ruleDynamicOption },
          undefined,
          { inputSource: config.scopeName === "dom" ? "dom" : "network" }
        );
      }
      const preparedOption: PreparedFilterRuleOption = {
        option: ruleDynamicOption,
        fields: normalizeRuleNameList(ruleDynamicOption.ruleName),
        isFunctionHandler: false,
        rawRuleValue: config.ruleValue,
        stringMatcher:
          config.stringMatcher !== undefined
            ? config.stringMatcher
            : compileStringMatcher(config.stringRuleValue ?? config.ruleValue, false, ruleDynamicOption.matchMode),
        numberComparator:
          config.numberComparator !== undefined
            ? config.numberComparator
            : typeof config.ruleValue === "string"
              ? parseNumberComparator(config.ruleValue)
              : null,
        booleanRuleValue:
          config.booleanRuleValue !== undefined
            ? config.booleanRuleValue
            : typeof config.ruleValue === "string"
              ? config.ruleValue.trim()
              : undefined,
      };
      return this.checkDeclarativeRule(
        config.videoInfoValue,
        preparedOption,
        () => config,
        (error) =>
          this.recordDeclarativeRuleError(
            config.rule,
            config.scopeName ?? "unknown",
            config.transformAwemeInfo?.awemeId,
            config.ruleValue,
            error
          )
      );
    } finally {
      if (matchStartedAt != null) {
        DouYinPerformance.record("filter.rule.match", performance.now() - matchStartedAt, {
          scopeName: config.scopeName ?? "unknown",
          ruleUuid: config.rule.uuid,
          ruleKey: config.ruleKey,
        });
      }
    }
  }

  private logMatchedRule(
    filterRule: DouYinVideoFilterRule,
    mainField: FilterField,
    mainValue: unknown,
    mainOption: PreparedFilterRuleOption,
    matchedDynamicDetails: MatchedDynamicDetail[],
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection,
    scopeName: string
  ) {
    if (matchedDynamicDetails.length > 0) {
      log.success(`触发视频过滤规则`, {
        scopeName,
        rule: {
          ruleKey: mainField,
          ruleValue: mainOption.rawRuleValue,
          videoInfoKey: mainField,
          videoInfoValue: mainValue,
        },
        dynamicRule: matchedDynamicDetails.map((detail) => ({
          ruleKey: detail.field,
          ruleValue: detail.preparedOption.rawRuleValue,
          videoInfoKey: detail.field,
          videoInfoValue: detail.value,
        })),
        transformAwemeInfo,
        awemeInfo,
        filterRule,
      });
      return;
    }
    log.success(`触发视频过滤规则`, {
      scopeName,
      ruleKey: mainField,
      ruleValue: mainOption.rawRuleValue,
      videoInfoKey: mainField,
      videoInfoValue: mainValue,
      transformAwemeInfo,
      awemeInfo,
      filterRule,
    });
  }

  private evaluateDeclarativeOptionSync(
    preparedOption: PreparedFilterRuleOption,
    filterRule: DouYinVideoFilterRule,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection,
    scopeName: string,
    isDynamic: boolean,
    metrics?: FilterBatchPerfMetrics,
    reads?: FilterRuleExecOptions["reads"],
    diagnosticRevision = this.diagnosticRevision
  ): EvaluatedOptionMatch {
    const fields = preparedOption.fields;
    for (let fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
      const field = fields[fieldIndex];
      reads?.add(field);
      if (!Reflect.has(transformAwemeInfo, field)) {
        continue;
      }
      const fieldValue = transformAwemeInfo[field];
      if (metrics) {
        metrics.ruleAttemptCount++;
        if (isDynamic) {
          metrics.dynamicConditionAttemptCount++;
        }
      }
      const matched = this.checkDeclarativeRule(
        fieldValue,
        preparedOption,
        () =>
          this.buildRuleCheckConfig(
            field,
            fieldValue,
            preparedOption,
            awemeInfo,
            transformAwemeInfo,
            filterRule,
            scopeName
          ),
        (error) =>
          diagnosticRevision === this.diagnosticRevision &&
          this.recordDeclarativeRuleError(
            filterRule,
            scopeName,
            transformAwemeInfo.awemeId,
            preparedOption.rawRuleValue,
            error
          )
      );
      if (matched) {
        return {
          matched: true,
          matchedField: field,
          matchedValue: fieldValue,
        };
      }
    }
    return { matched: false };
  }

  private async evaluateFunctionOptionAsync(
    preparedOption: PreparedFilterRuleOption,
    filterRule: DouYinVideoFilterRule,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    getProjectionForOption: (option: PreparedFilterRuleOption) => DouYinVideoConversionInfo | FilterProjection,
    scopeName: string,
    isDynamic: boolean,
    flushSyncSlice: () => void,
    resumeSyncSlice: () => void,
    metrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<EvaluatedOptionMatch> {
    if (this.isRuleDisabled(filterRule) || execOptions?.signal?.aborted) {
      return { matched: false };
    }
    if (budgetExpired(execOptions)) {
      return { matched: false };
    }
    const transformAwemeInfo = getProjectionForOption(preparedOption);
    const revision = this.ruleRevision;
    const fields = preparedOption.fields;
    for (let fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
      if (this.isRuleDisabled(filterRule) || execOptions?.signal?.aborted) {
        return { matched: false };
      }
      if (budgetExpired(execOptions)) {
        return { matched: false };
      }
      const field = fields[fieldIndex];
      if (!Reflect.has(transformAwemeInfo, field)) {
        continue;
      }
      const fieldValue = transformAwemeInfo[field];
      if (metrics) {
        metrics.ruleAttemptCount++;
        if (isDynamic) {
          metrics.dynamicConditionAttemptCount++;
        }
      }
      const config = this.buildRuleCheckConfig(
        field,
        fieldValue,
        preparedOption,
        awemeInfo,
        transformAwemeInfo,
        filterRule,
        scopeName
      );
      flushSyncSlice();
      execOptions?.reads?.add("*");
      const matched = await this.checkFunctionRule(config, preparedOption.option, metrics, execOptions);
      resumeSyncSlice();
      if (revision !== this.ruleRevision) return { matched: false };
      if (matched) {
        return {
          matched: true,
          matchedField: field,
          matchedValue: fieldValue,
        };
      }
    }
    return { matched: false };
  }

  private evaluateSyncRule(
    preparedRule: PreparedFilterRule,
    filterRule: DouYinVideoFilterRule,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo | FilterProjection,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics,
    reads?: FilterRuleExecOptions["reads"],
    diagnosticRevision = this.diagnosticRevision
  ): { matched: boolean; mainMatch: EvaluatedOptionMatch; matchedDynamicDetails: MatchedDynamicDetail[] } {
    const mainOption = preparedRule.mainOption;
    const dynamicOptions = preparedRule.dynamicOptions;
    const mainMatch = this.evaluateDeclarativeOptionSync(
      mainOption,
      filterRule,
      awemeInfo,
      transformAwemeInfo,
      scopeName,
      false,
      metrics,
      reads,
      diagnosticRevision
    );
    let ruleMatched = mainMatch.matched;
    const matchedDynamicDetails: MatchedDynamicDetail[] = [];
    if (ruleMatched && dynamicOptions.length > 0) {
      for (let dynamicIndex = 0; dynamicIndex < dynamicOptions.length; dynamicIndex++) {
        const dynamicPreparedOption = dynamicOptions[dynamicIndex];
        const dynamicMatch = this.evaluateDeclarativeOptionSync(
          dynamicPreparedOption,
          filterRule,
          awemeInfo,
          transformAwemeInfo,
          scopeName,
          true,
          metrics,
          reads,
          diagnosticRevision
        );
        if (!dynamicMatch.matched) {
          ruleMatched = false;
          break;
        }
        matchedDynamicDetails.push({
          preparedOption: dynamicPreparedOption,
          field: dynamicMatch.matchedField!,
          value: dynamicMatch.matchedValue,
        });
      }
    }
    return { matched: ruleMatched, mainMatch, matchedDynamicDetails };
  }

  private recordMatchedRule(
    rule: DouYinVideoFilterRule,
    main: EvaluatedOptionMatch,
    option: PreparedFilterRuleOption,
    details: MatchedDynamicDetail[],
    aweme: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    projection: DouYinVideoConversionInfo | FilterProjection,
    scope: string,
    startedAt?: number,
    revision = this.diagnosticRevision
  ) {
    this.logMatchedRule(rule, main.matchedField!, main.matchedValue, option, details, aweme, projection, scope);
    if (revision === this.diagnosticRevision) {
      this.diagnosticsStore.recordMatch(rule, {
        scope,
        awemeId: projection.awemeId,
        durationMs: startedAt != null ? performance.now() - startedAt : undefined,
      });
    }
  }

  private checkAwemeWithPlanSync<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics,
    parseProjection?: DouYinVideoConversionInfo,
    reads?: FilterRuleExecOptions["reads"]
  ): FilterAwemeCheckResult<T> {
    const transformAwemeInfo =
      parseProjection ??
      DouYinPerformance.measure(
        `filter.transform.${from}`,
        () => this.transformer.parseFilterProjection(awemeInfo, from, plan.requiredFields, false),
        {
          scopeName,
          projectedFieldCount: plan.requiredFields.size,
          fullProjection: false,
        }
      );
    let matchedFilterOption: DouYinVideoFilterRule | null = null;
    const matchedFilterOptionList: DouYinVideoFilterRule[] = [];
    const notMatchedFilterRule: DouYinVideoFilterRule[] = [];
    const preparedRules = plan.rules;
    let sliceStartedAt: number | undefined;
    if (metrics) {
      metrics.evaluatedAwemeCount++;
      sliceStartedAt = performance.now();
    }
    try {
      for (let index = 0; index < preparedRules.length; index++) {
        const preparedRule = preparedRules[index];
        const filterRule = plan.sourceRules[index] ?? preparedRule.rule;
        const {
          matched: ruleMatched,
          mainMatch,
          matchedDynamicDetails,
        } = this.evaluateSyncRule(preparedRule, filterRule, awemeInfo, transformAwemeInfo, scopeName, metrics, reads);
        if (ruleMatched) {
          this.recordMatchedRule(
            filterRule,
            mainMatch,
            preparedRule.mainOption,
            matchedDynamicDetails,
            awemeInfo,
            transformAwemeInfo,
            scopeName,
            sliceStartedAt
          );
          if (isQueryAllMatchedFilterRules) {
            matchedFilterOptionList.push(filterRule);
          } else {
            matchedFilterOption = filterRule;
            break;
          }
        } else if (isQueryAllMatchedFilterRules) {
          notMatchedFilterRule.push(filterRule);
        }
      }
    } finally {
      if (metrics && sliceStartedAt != null) {
        recordRuleCpuSlice(metrics, sliceStartedAt);
      }
    }

    return {
      isFilter: isQueryAllMatchedFilterRules ? matchedFilterOptionList.length > 0 : matchedFilterOption !== null,
      matchedFilterRule: isQueryAllMatchedFilterRules ? (matchedFilterOptionList as any) : matchedFilterOption,
      notMatchedFilterRule: isQueryAllMatchedFilterRules ? (notMatchedFilterRule as any) : null,
      transformAwemeInfo,
      isFullProjection: false,
      awemeInfo,
    };
  }

  private async checkAwemeWithPlanAsync<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<FilterAwemeCheckResult<T>> {
    const revision = this.ruleRevision;
    const diagnosticRevision = execOptions?.diagnosticRevision ?? this.diagnosticRevision;
    execOptions = { ...execOptions, inputSource: from, diagnosticRevision };
    // Always start with cheap sparse projection; materialize full conversion lazily ONLY when
    // an async custom function without explicit `requiredFields` actually executes.
    const sparseProjection = execOptions?.parseProjection
      ? projectParsedFields(execOptions.parseProjection, plan.requiredFields)
      : DouYinPerformance.measure(
          `filter.transform.${from}`,
          () => this.transformer.parseFilterProjection(awemeInfo, from, plan.requiredFields, false),
          {
            scopeName,
            projectedFieldCount: plan.requiredFields.size,
            fullProjection: false,
          }
        );
    let fullProjection: DouYinVideoConversionInfo | undefined;
    const getFullProjection = (): DouYinVideoConversionInfo => {
      if (!fullProjection) {
        fullProjection =
          execOptions?.parseProjection ??
          DouYinPerformance.measure(
            `filter.transform.${from}`,
            () => this.transformer.parseAwemeInfoDictData(awemeInfo, from, false),
            {
              scopeName,
              projectedFieldCount: 0,
              fullProjection: true,
            }
          );
      }
      return fullProjection;
    };
    const getProjectionForFunctionOption = (
      option: PreparedFilterRuleOption
    ): DouYinVideoConversionInfo | FilterProjection => {
      if (option.declaredRequiredFields) {
        return fullProjection ?? sparseProjection;
      }
      return getFullProjection();
    };

    let matchedFilterOption: DouYinVideoFilterRule | null = null;
    const matchedFilterOptionList: DouYinVideoFilterRule[] = [];
    const notMatchedFilterRule: DouYinVideoFilterRule[] = [];
    const preparedRules = plan.rules;
    let sliceStartedAt: number | undefined;
    if (metrics) {
      metrics.evaluatedAwemeCount++;
      sliceStartedAt = performance.now();
    }
    const flushSyncSlice = () => {
      if (metrics && sliceStartedAt != null) {
        recordRuleCpuSlice(metrics, sliceStartedAt);
        sliceStartedAt = undefined;
      }
    };
    const resumeSyncSlice = () => {
      if (metrics) {
        sliceStartedAt = performance.now();
      }
    };
    try {
      for (let index = 0; index < preparedRules.length; index++) {
        if (revision !== this.ruleRevision || execOptions?.signal?.aborted) {
          break;
        }
        if (budgetExpired(execOptions)) {
          break;
        }
        const preparedRule = preparedRules[index];
        const filterRule = plan.sourceRules[index] ?? preparedRule.rule;
        let ruleMatched: boolean;
        let mainMatch: EvaluatedOptionMatch;
        let matchedDynamicDetails: MatchedDynamicDetail[];

        if (preparedRule.kind === "sync") {
          // Hybrid fast path: declarative rules run completely synchronously with zero awaits.
          const syncEval = this.evaluateSyncRule(
            preparedRule,
            filterRule,
            awemeInfo,
            fullProjection ?? sparseProjection,
            scopeName,
            metrics,
            execOptions?.reads,
            diagnosticRevision
          );
          ruleMatched = syncEval.matched;
          mainMatch = syncEval.mainMatch;
          matchedDynamicDetails = syncEval.matchedDynamicDetails;
        } else if (this.isRuleDisabled(filterRule)) {
          ruleMatched = false;
          mainMatch = { matched: false };
          matchedDynamicDetails = [];
        } else {
          const mainOption = preparedRule.mainOption;
          const dynamicOptions = preparedRule.dynamicOptions;
          mainMatch = mainOption.isFunctionHandler
            ? await this.evaluateFunctionOptionAsync(
                mainOption,
                filterRule,
                awemeInfo,
                getProjectionForFunctionOption,
                scopeName,
                false,
                flushSyncSlice,
                resumeSyncSlice,
                metrics,
                execOptions
              )
            : this.evaluateDeclarativeOptionSync(
                mainOption,
                filterRule,
                awemeInfo,
                fullProjection ?? sparseProjection,
                scopeName,
                false,
                metrics,
                execOptions?.reads,
                diagnosticRevision
              );
          ruleMatched = mainMatch.matched;
          matchedDynamicDetails = [];
          if (ruleMatched && dynamicOptions.length > 0) {
            for (let dynamicIndex = 0; dynamicIndex < dynamicOptions.length; dynamicIndex++) {
              if (revision !== this.ruleRevision || execOptions?.signal?.aborted) {
                ruleMatched = false;
                break;
              }
              const dynamicPreparedOption = dynamicOptions[dynamicIndex];
              const dynamicMatch = dynamicPreparedOption.isFunctionHandler
                ? await this.evaluateFunctionOptionAsync(
                    dynamicPreparedOption,
                    filterRule,
                    awemeInfo,
                    getProjectionForFunctionOption,
                    scopeName,
                    true,
                    flushSyncSlice,
                    resumeSyncSlice,
                    metrics,
                    execOptions
                  )
                : this.evaluateDeclarativeOptionSync(
                    dynamicPreparedOption,
                    filterRule,
                    awemeInfo,
                    fullProjection ?? sparseProjection,
                    scopeName,
                    true,
                    metrics,
                    execOptions?.reads,
                    diagnosticRevision
                  );
              if (!dynamicMatch.matched) {
                ruleMatched = false;
                break;
              }
              matchedDynamicDetails.push({
                preparedOption: dynamicPreparedOption,
                field: dynamicMatch.matchedField!,
                value: dynamicMatch.matchedValue,
              });
            }
          }
        }

        if (revision !== this.ruleRevision) break;
        if (ruleMatched) {
          this.recordMatchedRule(
            filterRule,
            mainMatch,
            preparedRule.mainOption,
            matchedDynamicDetails,
            awemeInfo,
            fullProjection ?? sparseProjection,
            scopeName,
            sliceStartedAt,
            diagnosticRevision
          );
          if (isQueryAllMatchedFilterRules) {
            matchedFilterOptionList.push(filterRule);
          } else {
            matchedFilterOption = filterRule;
            break;
          }
        } else if (isQueryAllMatchedFilterRules) {
          notMatchedFilterRule.push(filterRule);
        }
      }
    } finally {
      flushSyncSlice();
    }

    return {
      isFilter: isQueryAllMatchedFilterRules ? matchedFilterOptionList.length > 0 : matchedFilterOption !== null,
      matchedFilterRule: isQueryAllMatchedFilterRules ? (matchedFilterOptionList as any) : matchedFilterOption,
      notMatchedFilterRule: isQueryAllMatchedFilterRules ? (notMatchedFilterRule as any) : null,
      transformAwemeInfo: fullProjection ?? sparseProjection,
      isFullProjection: fullProjection != null,
      awemeInfo,
    };
  }

  /**
   * 使用已编译计划同步评估单个视频（零每视频 fingerprint 开销）。
   */
  evaluateAwemeWithPlanSync<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName: string = from,
    batchMetrics?: FilterBatchPerfMetrics,
    reads?: FilterRuleExecOptions["reads"]
  ): FilterAwemeCheckResult<T> {
    if (plan.hasAsyncHandler) {
      throw new Error("evaluateAwemeWithPlanSync cannot run rule plans containing async function handlers");
    }
    const localMetrics =
      batchMetrics ??
      (DouYinPerformance.isEnabled() ? createFilterBatchPerfMetrics(scopeName, plan.rules.length, 1) : undefined);
    const result = this.checkAwemeWithPlanSync(
      plan,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      localMetrics,
      undefined,
      reads
    );
    if (!batchMetrics && localMetrics) {
      commitRuleMatchAggregate(localMetrics);
    }
    return result;
  }

  /**
   * 使用已编译计划评估单个视频（支持同步/异步混合计划、AbortSignal 与响应预算截止时间）。
   */
  async evaluateAwemeWithPlan<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName: string = from,
    batchMetrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<FilterAwemeCheckResult<T>> {
    const localMetrics =
      batchMetrics ??
      (DouYinPerformance.isEnabled() ? createFilterBatchPerfMetrics(scopeName, plan.rules.length, 1) : undefined);
    const result = plan.hasAsyncHandler
      ? await this.checkAwemeWithPlanAsync(
          plan,
          awemeInfo,
          from,
          isQueryAllMatchedFilterRules,
          scopeName,
          localMetrics,
          execOptions
        )
      : this.checkAwemeWithPlanSync(
          plan,
          awemeInfo,
          from,
          isQueryAllMatchedFilterRules,
          scopeName,
          localMetrics,
          execOptions?.parseProjection,
          execOptions?.reads
        );
    if (!batchMetrics && localMetrics) {
      commitRuleMatchAggregate(localMetrics);
    }
    return result;
  }

  /**
   * 纯同步检测视频是否可以屏蔽（仅用于不含自定义函数规则的快路径）。
   */
  checkAwemeInfoIsFilterSync<T extends boolean = false>(
    rules: DouYinVideoFilterRule[],
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName: string = from,
    batchMetrics?: FilterBatchPerfMetrics
  ): FilterAwemeCheckResult<T> {
    const plan = this.prepareRulePlan(rules);
    return this.evaluateAwemeWithPlanSync(plan, awemeInfo, from, isQueryAllMatchedFilterRules, scopeName, batchMetrics);
  }

  /**
   * 检测视频是否可以屏蔽，可以屏蔽返回true
   * @param rules 规则
   * @param awemeInfo 视频信息结构
   * @param from awemeInfo是否来自页面上的，否则就是来自网络的
   * @param isQueryAllMatchedFilterRules 是否获取所有命中的规则，默认false
   */
  async checkAwemeInfoIsFilter<T extends boolean = false>(
    rules: DouYinVideoFilterRule[],
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName: string = from,
    batchMetrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<FilterAwemeCheckResult<T>> {
    const plan = this.compileRulePlan(rules);
    return this.evaluateAwemeWithPlan(
      plan,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      batchMetrics,
      execOptions
    );
  }
}
