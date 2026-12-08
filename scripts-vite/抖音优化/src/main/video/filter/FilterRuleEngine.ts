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

export type FilterRuleEngineOptions = {
  customFunctionTimeoutMs?: {
    network?: number;
    dom?: number;
  };
  /** 连续超时达到阈值后在当前会话暂停该规则，默认 3 次 */
  maxConsecutiveTimeouts?: number;
};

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
  | { status: "timeout"; error: CustomFunctionTimeoutError };

const runWithAbortableTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage: string,
  controller: AbortController,
  onLateAbortAcknowledged?: () => void
): Promise<TimeoutExecutionOutcome<T>> => {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return {
      status: "resolved",
      value: await promise,
    };
  }
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let timeoutError: CustomFunctionTimeoutError | undefined;

  // Attach late-settlement observer so post-timeout rejections never become unhandled rejections
  // and abort-acknowledging functions are accounted separately from silent timeouts.
  promise.then(
    () => {},
    (lateError) => {
      if (timedOut && (lateError === timeoutError || isAbortError(lateError))) {
        onLateAbortAcknowledged?.();
      }
    }
  );

  try {
    const value = await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          timedOut = true;
          timeoutError = new CustomFunctionTimeoutError(errorMessage);
          try {
            controller.abort(timeoutError);
          } catch {
            // Ignore abort listener errors from user-supplied rules.
          }
          reject(timeoutError);
        }, timeoutMs);
      }),
    ]);
    return {
      status: "resolved",
      value,
    };
  } catch (error) {
    if (timedOut && timeoutError && error === timeoutError) {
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

type PreparedRulePlan = {
  fingerprint: string;
  rules: PreparedFilterRule[];
  hasAsyncHandler: boolean;
  requiredFields: ReadonlySet<FilterField>;
  requiresFullProjection: boolean;
};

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
    return matcher.regexp.test(value);
  }
  if (matcher.kind === "equals") {
    return value === matcher.text;
  }
  return value.includes(matcher.text);
};

const prepareFilterRuleOption = (option: DouYinVideoFilterRuleDynamicOption): PreparedFilterRuleOption => {
  const isFunctionHandler = Boolean(option.isFunctionHandler) && typeof option.ruleValue === "string";
  const ruleValue = option.ruleValue;
  const declaredRequiredFields =
    isFunctionHandler && Array.isArray(option.requiredFields) && option.requiredFields.length > 0
      ? option.requiredFields
      : undefined;
  return {
    option,
    fields: normalizeRuleNameList(option.ruleName),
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
  private readonly handlerFunctionMap = new Map<string, FilterRuleHandler>();
  private readonly preparedRulePlanByFingerprint = new Map<string, PreparedRulePlan>();
  private readonly reportedInvalidRegexKeys = new Set<string>();
  private readonly circuitBrokenRuleUuids = new Set<string>();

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
  }

  invalidateRule(ruleUuid?: string) {
    if (!ruleUuid) {
      this.invalidateAll();
      return;
    }
    this.preparedRulePlanByFingerprint.clear();
    this.circuitBrokenRuleUuids.delete(ruleUuid);
    const keyPrefix = ruleUuid + ":";
    Array.from(this.handlerFunctionMap.keys()).forEach((key) => {
      if (key.startsWith(keyPrefix)) {
        this.handlerFunctionMap.delete(key);
      }
    });
    Array.from(this.reportedInvalidRegexKeys).forEach((key) => {
      if (key.startsWith(keyPrefix)) {
        this.reportedInvalidRegexKeys.delete(key);
      }
    });
    this.diagnosticsStore.clearRule(ruleUuid);
  }

  invalidateAll() {
    this.handlerFunctionMap.clear();
    this.preparedRulePlanByFingerprint.clear();
    this.reportedInvalidRegexKeys.clear();
    this.circuitBrokenRuleUuids.clear();
    this.diagnosticsStore.clearAll();
  }

  clearDiagnostics() {
    this.diagnosticsStore.clearAll();
    this.reportedInvalidRegexKeys.clear();
    this.circuitBrokenRuleUuids.clear();
  }

  isRuleDisabled(ruleUuid: string): boolean {
    return this.circuitBrokenRuleUuids.has(ruleUuid);
  }

  private prepareRulePlan(rules: DouYinVideoFilterRule[]): PreparedRulePlan {
    const fingerprint = computeRulePlanFingerprint(rules);
    const cachedPlan = this.preparedRulePlanByFingerprint.get(fingerprint);
    if (cachedPlan) {
      this.preparedRulePlanByFingerprint.delete(fingerprint);
      this.preparedRulePlanByFingerprint.set(fingerprint, cachedPlan);
      return cachedPlan;
    }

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

    const plan: PreparedRulePlan = {
      fingerprint,
      rules: preparedRules,
      hasAsyncHandler,
      requiredFields,
      requiresFullProjection: planRequiresFullProjection,
    };

    this.preparedRulePlanByFingerprint.set(fingerprint, plan);
    while (this.preparedRulePlanByFingerprint.size > MAX_PREPARED_RULE_PLAN_CACHE) {
      const oldestKey = this.preparedRulePlanByFingerprint.keys().next();
      if (oldestKey.done) {
        break;
      }
      this.preparedRulePlanByFingerprint.delete(oldestKey.value);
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

  getDiagnostics(ruleUuid: string): FilterRuleDiagnostic | undefined;
  getDiagnostics(): FilterRuleDiagnostic[];
  getDiagnostics(ruleUuid?: string) {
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
   * 异步自定义函数规则匹配（带 AbortSignal、严格超时与连续超时熔断）。
   */
  private async checkFunctionRule(
    config: FilterRuleCheckConfig,
    ruleDynamicOption: DouYinVideoFilterRuleDynamicOption,
    metrics?: FilterBatchPerfMetrics
  ): Promise<boolean> {
    if (this.circuitBrokenRuleUuids.has(config.rule.uuid)) {
      return false;
    }
    if (config.videoInfoValue == null || config.ruleValue == null) {
      return false;
    }
    if (metrics) {
      metrics.customFunctionAttemptCount++;
      metrics.customFunctionAwaitCount++;
      metrics.awaitCount++;
    }
    const controller = new AbortController();
    const data: FilterRuleHandlerData = {
      ruleKey: config.ruleKey,
      transformAwemeInfo: config.transformAwemeInfo,
      awemeInfo: config.awemeInfo,
      signal: controller.signal,
    };
    const functionCacheKey = `${config.rule.uuid}:${ruleDynamicOption.ruleValue}`;
    const timeoutMs =
      config.scopeName === "dom" ? this.domCustomFunctionTimeoutMs : this.networkCustomFunctionTimeoutMs;
    const diagnosticContext = {
      scope: config.scopeName ?? "unknown",
      awemeId: config.transformAwemeInfo?.awemeId,
    };
    let handlerFunction: FilterRuleHandler;
    let handlerResult: unknown;
    try {
      if (this.handlerFunctionMap.has(functionCacheKey)) {
        handlerFunction = this.handlerFunctionMap.get(functionCacheKey)!;
      } else {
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
        this.handlerFunctionMap.set(functionCacheKey, handlerFunction);
      }
      const outcome = await DouYinPerformance.measure(
        "filter.rule.customFunction",
        () =>
          runWithAbortableTimeout(
            Promise.resolve().then(() => handlerFunction(data)),
            timeoutMs,
            `视频过滤器规则: 自定义函数执行超时 (${timeoutMs}ms)`,
            controller,
            () => {
              this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
            }
          ),
        {
          scopeName: config.scopeName,
          ruleUuid: config.rule.uuid,
          ruleName: config.rule.name,
          ruleKey: config.ruleKey,
        }
      );
      if (outcome.status === "timeout") {
        const consecutive = this.diagnosticsStore.recordTimeout(config.rule, diagnosticContext, outcome.error);
        log.error("视频过滤器规则: 自定义函数执行超时", {
          ruleUuid: config.rule.uuid,
          ruleName: config.rule.name,
          ruleKey: config.ruleKey,
          scope: diagnosticContext.scope,
          awemeId: diagnosticContext.awemeId,
          timeoutMs,
          consecutiveTimeouts: consecutive,
        });
        if (consecutive >= this.maxConsecutiveTimeouts) {
          const reason = `连续超时 ${consecutive} 次，已在当前会话暂停执行`;
          this.circuitBrokenRuleUuids.add(config.rule.uuid);
          this.diagnosticsStore.recordDisabled(config.rule, reason);
          log.warn("视频过滤器规则: 连续超时已熔断禁用", {
            ruleUuid: config.rule.uuid,
            ruleName: config.rule.name,
            reason,
          });
        }
        return false;
      }
      handlerResult = outcome.value;
      this.diagnosticsStore.resetConsecutiveTimeouts(config.rule.uuid);
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        this.diagnosticsStore.recordAborted(config.rule, diagnosticContext);
      }
      this.recordFunctionRuleError(config, ruleDynamicOption, error);
      return false;
    }
    if (typeof handlerResult !== "boolean") {
      const error = new TypeError("视频过滤器规则: 函数返回值类型必须为boolean类型");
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
        return await this.checkFunctionRule(config, ruleDynamicOption);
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
    metrics?: FilterBatchPerfMetrics
  ): EvaluatedOptionMatch {
    const fields = preparedOption.fields;
    for (let fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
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
    metrics?: FilterBatchPerfMetrics
  ): Promise<EvaluatedOptionMatch> {
    if (this.circuitBrokenRuleUuids.has(filterRule.uuid)) {
      return { matched: false };
    }
    const transformAwemeInfo = getProjectionForOption(preparedOption);
    const fields = preparedOption.fields;
    for (let fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
      if (this.circuitBrokenRuleUuids.has(filterRule.uuid)) {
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
      const matched = await this.checkFunctionRule(config, preparedOption.option, metrics);
      resumeSyncSlice();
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
    metrics?: FilterBatchPerfMetrics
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
      metrics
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
          metrics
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

  private checkAwemeWithPlanSync<T extends boolean = false>(
    plan: PreparedRulePlan,
    rules: readonly DouYinVideoFilterRule[],
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics
  ): FilterAwemeCheckResult<T> {
    const transformAwemeInfo = DouYinPerformance.measure(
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
    const matchedRuleUuids = isQueryAllMatchedFilterRules ? new Set<string>() : undefined;
    const notMatchedRuleUuids = isQueryAllMatchedFilterRules ? new Set<string>() : undefined;
    const preparedRules = plan.rules;
    let sliceStartedAt: number | undefined;
    if (metrics) {
      metrics.evaluatedAwemeCount++;
      sliceStartedAt = performance.now();
    }
    try {
      for (let index = 0; index < preparedRules.length; index++) {
        const preparedRule = preparedRules[index];
        const filterRule = rules[index] ?? preparedRule.rule;
        const {
          matched: ruleMatched,
          mainMatch,
          matchedDynamicDetails,
        } = this.evaluateSyncRule(preparedRule, filterRule, awemeInfo, transformAwemeInfo, scopeName, metrics);
        if (ruleMatched) {
          this.logMatchedRule(
            filterRule,
            mainMatch.matchedField!,
            mainMatch.matchedValue,
            preparedRule.mainOption,
            matchedDynamicDetails,
            awemeInfo,
            transformAwemeInfo,
            scopeName
          );
          this.diagnosticsStore.recordMatch(filterRule, {
            scope: scopeName,
            awemeId: transformAwemeInfo.awemeId,
            durationMs: sliceStartedAt != null ? performance.now() - sliceStartedAt : undefined,
          });
          if (isQueryAllMatchedFilterRules) {
            if (!matchedRuleUuids!.has(filterRule.uuid)) {
              matchedRuleUuids!.add(filterRule.uuid);
              matchedFilterOptionList.push(filterRule);
            }
          } else {
            matchedFilterOption = filterRule;
            break;
          }
        } else if (isQueryAllMatchedFilterRules) {
          if (!matchedRuleUuids!.has(filterRule.uuid) && !notMatchedRuleUuids!.has(filterRule.uuid)) {
            notMatchedRuleUuids!.add(filterRule.uuid);
            notMatchedFilterRule.push(filterRule);
          }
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
    rules: readonly DouYinVideoFilterRule[],
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics
  ): Promise<FilterAwemeCheckResult<T>> {
    // Always start with cheap sparse projection; materialize full conversion lazily ONLY when
    // an async custom function without explicit `requiredFields` actually executes.
    const sparseProjection = DouYinPerformance.measure(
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
        fullProjection = DouYinPerformance.measure(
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
    const matchedRuleUuids = isQueryAllMatchedFilterRules ? new Set<string>() : undefined;
    const notMatchedRuleUuids = isQueryAllMatchedFilterRules ? new Set<string>() : undefined;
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
        const preparedRule = preparedRules[index];
        const filterRule = rules[index] ?? preparedRule.rule;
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
            metrics
          );
          ruleMatched = syncEval.matched;
          mainMatch = syncEval.mainMatch;
          matchedDynamicDetails = syncEval.matchedDynamicDetails;
        } else if (this.circuitBrokenRuleUuids.has(filterRule.uuid)) {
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
                metrics
              )
            : this.evaluateDeclarativeOptionSync(
                mainOption,
                filterRule,
                awemeInfo,
                fullProjection ?? sparseProjection,
                scopeName,
                false,
                metrics
              );
          ruleMatched = mainMatch.matched;
          matchedDynamicDetails = [];
          if (ruleMatched && dynamicOptions.length > 0) {
            for (let dynamicIndex = 0; dynamicIndex < dynamicOptions.length; dynamicIndex++) {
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
                    metrics
                  )
                : this.evaluateDeclarativeOptionSync(
                    dynamicPreparedOption,
                    filterRule,
                    awemeInfo,
                    fullProjection ?? sparseProjection,
                    scopeName,
                    true,
                    metrics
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

        if (ruleMatched) {
          const effectiveTransform = fullProjection ?? sparseProjection;
          this.logMatchedRule(
            filterRule,
            mainMatch.matchedField!,
            mainMatch.matchedValue,
            preparedRule.mainOption,
            matchedDynamicDetails,
            awemeInfo,
            effectiveTransform,
            scopeName
          );
          this.diagnosticsStore.recordMatch(filterRule, {
            scope: scopeName,
            awemeId: effectiveTransform.awemeId,
            durationMs: sliceStartedAt != null ? performance.now() - sliceStartedAt : undefined,
          });
          if (isQueryAllMatchedFilterRules) {
            if (!matchedRuleUuids!.has(filterRule.uuid)) {
              matchedRuleUuids!.add(filterRule.uuid);
              matchedFilterOptionList.push(filterRule);
            }
          } else {
            matchedFilterOption = filterRule;
            break;
          }
        } else if (isQueryAllMatchedFilterRules) {
          if (!matchedRuleUuids!.has(filterRule.uuid) && !notMatchedRuleUuids!.has(filterRule.uuid)) {
            notMatchedRuleUuids!.add(filterRule.uuid);
            notMatchedFilterRule.push(filterRule);
          }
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
    if (plan.hasAsyncHandler) {
      throw new Error("checkAwemeInfoIsFilterSync cannot run rule plans containing async function handlers");
    }
    const localMetrics =
      batchMetrics ??
      (DouYinPerformance.isEnabled() ? createFilterBatchPerfMetrics(scopeName, rules.length, 1) : undefined);
    const result = this.checkAwemeWithPlanSync(
      plan,
      rules,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      localMetrics
    );
    if (!batchMetrics && localMetrics) {
      commitRuleMatchAggregate(localMetrics);
    }
    return result;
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
    batchMetrics?: FilterBatchPerfMetrics
  ): Promise<FilterAwemeCheckResult<T>> {
    const plan = this.prepareRulePlan(rules);
    const localMetrics =
      batchMetrics ??
      (DouYinPerformance.isEnabled() ? createFilterBatchPerfMetrics(scopeName, rules.length, 1) : undefined);
    const result = plan.hasAsyncHandler
      ? await this.checkAwemeWithPlanAsync(
          plan,
          rules,
          awemeInfo,
          from,
          isQueryAllMatchedFilterRules,
          scopeName,
          localMetrics
        )
      : this.checkAwemeWithPlanSync(
          plan,
          rules,
          awemeInfo,
          from,
          isQueryAllMatchedFilterRules,
          scopeName,
          localMetrics
        );
    if (!batchMetrics && localMetrics) {
      commitRuleMatchAggregate(localMetrics);
    }
    return result;
  }
}
