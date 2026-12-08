/**
 * Executes video filter rules against transformed aweme data and owns rule function caches.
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
import type { DouYinVideoFilterRule, DouYinVideoFilterRuleDynamicOption } from "./DouYinVideoFilterTypes";
import { AwemeInfoTransformer } from "./AwemeInfoTransformer";
import { FilterDiagnosticsStore, filterDiagnosticsStore, type FilterRuleDiagnostic } from "./FilterDiagnosticsStore";

export type CompiledStringMatcher =
  | { kind: "regexp"; regexp: RegExp }
  | { kind: "literal"; text: string }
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
  transformAwemeInfo: DouYinVideoConversionInfo;
  /** 当前的规则 */
  rule: DouYinVideoFilterRule;
  /** 当前规则执行作用域 */
  scopeName: string;
};

export type FilterBatchPerfMetrics = {
  scopeName: string;
  ruleCount: number;
  itemCount: number;
  evaluatedAwemeCount: number;
  ruleAttemptCount: number;
  dynamicConditionAttemptCount: number;
  customFunctionAttemptCount: number;
  itemAwaitCount: number;
  customFunctionAwaitCount: number;
  awaitCount: number;
  sliceCount: number;
  ruleCpuMs: number;
  maxRuleSliceMs: number;
  lastRuleSliceMs: number;
  slowRuleSliceCount: number;
};

export type FilterAwemeCheckResult<T extends boolean = false> = {
  /** 是否允许过滤 */
  isFilter: boolean;
  /** 命中的过滤规则 */
  matchedFilterRule: T extends true ? DouYinVideoFilterRule[] : DouYinVideoFilterRule | null;
  /** 未命中的过滤规则 */
  notMatchedFilterRule: T extends true ? DouYinVideoFilterRule[] : null;
  /** 解析出的视频信息 */
  transformAwemeInfo: DouYinVideoConversionInfo;
  /** 原始视频信息 */
  awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork;
};

export const createFilterBatchPerfMetrics = (
  scopeName: string,
  ruleCount: number,
  itemCount: number
): FilterBatchPerfMetrics => ({
  scopeName,
  ruleCount,
  itemCount,
  evaluatedAwemeCount: 0,
  ruleAttemptCount: 0,
  dynamicConditionAttemptCount: 0,
  customFunctionAttemptCount: 0,
  itemAwaitCount: 0,
  customFunctionAwaitCount: 0,
  awaitCount: 0,
  sliceCount: 0,
  ruleCpuMs: 0,
  maxRuleSliceMs: 0,
  lastRuleSliceMs: 0,
  slowRuleSliceCount: 0,
});

const FILTER_RULE_SLOW_THRESHOLD_MS = 16;
const DEFAULT_NETWORK_CUSTOM_FUNCTION_TIMEOUT_MS = 3000;
const DEFAULT_DOM_CUSTOM_FUNCTION_TIMEOUT_MS = 10000;

export type FilterRuleEngineOptions = {
  customFunctionTimeoutMs?: {
    network?: number;
    dom?: number;
  };
};

const computeCpuPerAttemptMs = (ruleCpuMs: number, ruleAttemptCount: number) => {
  if (ruleAttemptCount <= 0) {
    return 0;
  }
  return Number((ruleCpuMs / ruleAttemptCount).toFixed(4));
};

const runWithTimeout = async <T>(promise: Promise<T>, timeoutMs: number, errorMessage: string): Promise<T> => {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          reject(new Error(errorMessage));
        }, timeoutMs);
      }),
    ]);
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
  const cpuPerAttemptMs = computeCpuPerAttemptMs(metrics.ruleCpuMs, metrics.ruleAttemptCount);
  if (metrics.ruleAttemptCount > 0) {
    DouYinPerformance.increment("filter.rule.attempts", metrics.ruleAttemptCount, {
      scopeName: metrics.scopeName,
      ruleCount: metrics.ruleCount,
      itemCount: metrics.itemCount,
      evaluatedAwemeCount: metrics.evaluatedAwemeCount,
      cpuPerAttemptMs,
    });
  }
  if (metrics.sliceCount > 0) {
    DouYinPerformance.recordAggregate(
      "filter.rule.cpuSlice",
      {
        count: metrics.sliceCount,
        totalMs: metrics.ruleCpuMs,
        maxMs: metrics.maxRuleSliceMs,
        lastMs: metrics.lastRuleSliceMs,
        slowCount: metrics.slowRuleSliceCount,
      },
      {
        scopeName: metrics.scopeName,
        ruleCount: metrics.ruleCount,
        itemCount: metrics.itemCount,
        evaluatedAwemeCount: metrics.evaluatedAwemeCount,
        ruleAttemptCount: metrics.ruleAttemptCount,
        cpuPerAttemptMs,
        dynamicConditionAttemptCount: metrics.dynamicConditionAttemptCount,
        customFunctionAttemptCount: metrics.customFunctionAttemptCount,
        itemAwaitCount: metrics.itemAwaitCount,
        customFunctionAwaitCount: metrics.customFunctionAwaitCount,
        awaitCount: metrics.awaitCount,
      }
    );
  }
};

export const flushFilterBatchPerfMetrics = (metrics: FilterBatchPerfMetrics | undefined) => {
  if (!metrics || !DouYinPerformance.isEnabled()) {
    return;
  }
  const cpuPerAttemptMs = computeCpuPerAttemptMs(metrics.ruleCpuMs, metrics.ruleAttemptCount);
  commitRuleMatchAggregate(metrics);
  DouYinPerformance.record(`filter.response.${metrics.scopeName}.ruleCpu`, metrics.ruleCpuMs, {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    itemCount: metrics.itemCount,
    evaluatedAwemeCount: metrics.evaluatedAwemeCount,
    sliceCount: metrics.sliceCount,
    ruleAttemptCount: metrics.ruleAttemptCount,
    cpuPerAttemptMs,
    dynamicConditionAttemptCount: metrics.dynamicConditionAttemptCount,
    customFunctionAttemptCount: metrics.customFunctionAttemptCount,
    itemAwaitCount: metrics.itemAwaitCount,
    customFunctionAwaitCount: metrics.customFunctionAwaitCount,
    awaitCount: metrics.awaitCount,
  });
  DouYinPerformance.increment(`filter.response.${metrics.scopeName}.ruleAttempts`, metrics.ruleAttemptCount, {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    evaluatedAwemeCount: metrics.evaluatedAwemeCount,
    cpuPerAttemptMs,
  });
  if (metrics.dynamicConditionAttemptCount > 0) {
    DouYinPerformance.increment(
      `filter.response.${metrics.scopeName}.dynamicAttempts`,
      metrics.dynamicConditionAttemptCount,
      {
        scopeName: metrics.scopeName,
      }
    );
  }
  if (metrics.customFunctionAttemptCount > 0) {
    DouYinPerformance.increment(
      `filter.response.${metrics.scopeName}.customFunctionAttempts`,
      metrics.customFunctionAttemptCount,
      {
        scopeName: metrics.scopeName,
      }
    );
  }
  if (metrics.itemAwaitCount > 0) {
    DouYinPerformance.increment(`filter.response.${metrics.scopeName}.itemAwaitCount`, metrics.itemAwaitCount, {
      scopeName: metrics.scopeName,
      ruleCount: metrics.ruleCount,
    });
  }
  if (metrics.customFunctionAwaitCount > 0) {
    DouYinPerformance.increment(
      `filter.response.${metrics.scopeName}.customFunctionAwaitCount`,
      metrics.customFunctionAwaitCount,
      {
        scopeName: metrics.scopeName,
        ruleCount: metrics.ruleCount,
      }
    );
  }
  DouYinPerformance.increment(`filter.response.${metrics.scopeName}.awaitCount`, metrics.awaitCount, {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    itemAwaitCount: metrics.itemAwaitCount,
    customFunctionAwaitCount: metrics.customFunctionAwaitCount,
  });
};

const recordRuleCpuSlice = (metrics: FilterBatchPerfMetrics, sliceStartedAt: number) => {
  const elapsedMs = performance.now() - sliceStartedAt;
  metrics.sliceCount++;
  metrics.ruleCpuMs += elapsedMs;
  metrics.lastRuleSliceMs = elapsedMs;
  if (elapsedMs > metrics.maxRuleSliceMs) {
    metrics.maxRuleSliceMs = elapsedMs;
  }
  if (elapsedMs >= FILTER_RULE_SLOW_THRESHOLD_MS) {
    metrics.slowRuleSliceCount++;
  }
};

type FilterRuleHandlerData = {
  ruleKey: string;
  transformAwemeInfo: DouYinVideoConversionInfo;
  awemeInfo: any;
};

type FilterRuleHandler = (data: FilterRuleHandlerData) => unknown | Promise<unknown>;

type FilterRuleNumberComparatorOperator = ">" | ">=" | "<" | "<=" | "=";

type FilterRuleNumberComparator = {
  operator: FilterRuleNumberComparatorOperator;
  value: number;
};

type PreparedFilterRuleOption = {
  option: DouYinVideoFilterRuleDynamicOption;
  fields: (keyof DouYinVideoConversionInfo)[];
  isFunctionHandler: boolean;
  rawRuleValue: RegExp | string | undefined | null;
  stringMatcher: CompiledStringMatcher | null;
  numberComparator: FilterRuleNumberComparator | null;
  booleanRuleValue: string | undefined;
};

type PreparedFilterRule = {
  rule: DouYinVideoFilterRule;
  mainOption: PreparedFilterRuleOption;
  dynamicOptions: PreparedFilterRuleOption[];
  hasAsyncHandler: boolean;
};

export type PreparedRulePlan = {
  rules: PreparedFilterRule[];
  hasAsyncHandler: boolean;
  requiredFields: ReadonlySet<keyof DouYinVideoConversionInfo>;
  requiresFullProjection: boolean;
};

type EvaluatedOptionMatch = {
  matched: boolean;
  matchedField?: keyof DouYinVideoConversionInfo;
  matchedValue?: unknown;
};

type MatchedDynamicDetail = {
  preparedOption: PreparedFilterRuleOption;
  field: keyof DouYinVideoConversionInfo;
  value: unknown;
};

const NUMBER_COMPARATOR_REGEXP = /^\s*(>=|>|<=|<|=)\s*(-?\d+(?:\.\d+)?)\s*$/;

const normalizeRuleNameList = (
  ruleName: DouYinVideoFilterRuleDynamicOption["ruleName"]
): (keyof DouYinVideoConversionInfo)[] => {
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
  option: Pick<DouYinVideoFilterRuleDynamicOption, "isFunctionHandler" | "ruleValue">
): Error | null => {
  if (option.isFunctionHandler) {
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
  isFunctionHandler: boolean | undefined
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

const prepareFilterRuleOption = (option: DouYinVideoFilterRuleDynamicOption): PreparedFilterRuleOption => {
  const isFunctionHandler = Boolean(option.isFunctionHandler) && typeof option.ruleValue === "string";
  const ruleValue = option.ruleValue;
  return {
    option,
    fields: normalizeRuleNameList(option.ruleName),
    isFunctionHandler,
    rawRuleValue: ruleValue,
    stringMatcher: compileStringMatcher(ruleValue, isFunctionHandler),
    numberComparator: !isFunctionHandler && typeof ruleValue === "string" ? parseNumberComparator(ruleValue) : null,
    booleanRuleValue: !isFunctionHandler && typeof ruleValue === "string" ? ruleValue.trim() : undefined,
  };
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
  private readonly handlerFunctionMap = new Map<string, FilterRuleHandler>();
  private readonly preparedRulePlanMap = new Map<DouYinVideoFilterRule[], PreparedRulePlan>();
  private readonly reportedInvalidRegexKeys = new Set<string>();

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
  }

  invalidateRule(ruleUuid?: string) {
    if (!ruleUuid) {
      this.invalidateAll();
      return;
    }
    this.preparedRulePlanMap.clear();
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
    this.preparedRulePlanMap.clear();
    this.reportedInvalidRegexKeys.clear();
    this.diagnosticsStore.clearAll();
  }

  clearDiagnostics() {
    this.diagnosticsStore.clearAll();
    this.reportedInvalidRegexKeys.clear();
  }

  private prepareRulePlan(rules: DouYinVideoFilterRule[]): PreparedRulePlan {
    const cachedPlan = this.preparedRulePlanMap.get(rules);
    if (cachedPlan) {
      return cachedPlan;
    }
    let hasAsyncHandler = false;
    const requiredFields = new Set<keyof DouYinVideoConversionInfo>();
    const preparedRules: PreparedFilterRule[] = rules.map((rule) => {
      const mainOption = prepareFilterRuleOption(rule.data);
      const dynamicOptions = Array.isArray(rule.dynamicData)
        ? rule.dynamicData.map((option) => prepareFilterRuleOption(option))
        : [];
      for (let index = 0; index < mainOption.fields.length; index++) {
        requiredFields.add(mainOption.fields[index]);
      }
      for (let dynIndex = 0; dynIndex < dynamicOptions.length; dynIndex++) {
        const dynFields = dynamicOptions[dynIndex].fields;
        for (let fieldIndex = 0; fieldIndex < dynFields.length; fieldIndex++) {
          requiredFields.add(dynFields[fieldIndex]);
        }
      }
      const ruleHasAsyncHandler =
        mainOption.isFunctionHandler || dynamicOptions.some((dynamicOption) => dynamicOption.isFunctionHandler);
      if (ruleHasAsyncHandler) {
        hasAsyncHandler = true;
      }
      return {
        rule,
        mainOption,
        dynamicOptions,
        hasAsyncHandler: ruleHasAsyncHandler,
      };
    });
    const plan: PreparedRulePlan = {
      rules: preparedRules,
      hasAsyncHandler,
      requiredFields,
      requiresFullProjection: hasAsyncHandler,
    };
    this.preparedRulePlanMap.set(rules, plan);
    return plan;
  }

  inspectRulePlan(
    rules: DouYinVideoFilterRule[]
  ): Pick<PreparedRulePlan, "hasAsyncHandler" | "requiredFields" | "requiresFullProjection"> {
    const plan = this.prepareRulePlan(rules);
    return {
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
        scope: config.scopeName,
        awemeId: config.transformAwemeInfo.awemeId,
      },
      error
    );
    log.error("视频过滤器规则: 自定义函数执行失败", {
      config,
      ruleDynamicOption,
      error,
      ...extraLogData,
    });
  }

  private recordDeclarativeRuleError(
    rule: DouYinVideoFilterRule,
    scopeName: string,
    awemeId: string | undefined,
    ruleValue: RegExp | string | undefined | null,
    error: Error
  ) {
    this.diagnosticsStore.recordError(
      rule,
      {
        scope: scopeName,
        awemeId,
      },
      error
    );
    const dedupKey = `${rule.uuid}:${String(ruleValue ?? "")}`;
    if (!this.reportedInvalidRegexKeys.has(dedupKey)) {
      this.reportedInvalidRegexKeys.add(dedupKey);
      log.error("视频过滤器规则: 正则表达式无效，已跳过该规则", {
        ruleUuid: rule.uuid,
        ruleName: rule.name,
        ruleValue,
        scopeName,
        error,
      });
    }
  }

  private buildRuleCheckConfig(
    videoInfoKey: string,
    videoInfoValue: unknown,
    preparedOption: PreparedFilterRuleOption,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo,
    rule: DouYinVideoFilterRule,
    scopeName: string
  ): FilterRuleCheckConfig {
    return {
      videoInfoKey,
      videoInfoValue,
      ruleKey: videoInfoKey,
      ruleValue: preparedOption.rawRuleValue,
      stringRuleValue:
        preparedOption.stringMatcher?.kind === "regexp"
          ? preparedOption.stringMatcher.regexp
          : preparedOption.rawRuleValue,
      stringMatcher: preparedOption.stringMatcher,
      numberComparator: preparedOption.numberComparator,
      booleanRuleValue: preparedOption.booleanRuleValue,
      awemeInfo,
      transformAwemeInfo,
      rule,
      scopeName,
    };
  }

  /**
   * 纯同步声明式规则匹配（字符串/数组/数字/布尔），避免热路径 Promise 与对象分配。
   */
  private checkDeclarativeRule(
    videoInfoValue: unknown,
    prepared: PreparedFilterRuleOption,
    createLazyConfig?: () => FilterRuleCheckConfig,
    onInvalidMatcher?: (error: Error) => void
  ): boolean {
    if (videoInfoValue == null) {
      // awemeInfo的值为空
      return false;
    }
    const rawRuleValue = prepared.rawRuleValue;
    if (rawRuleValue == null) {
      // 自定义规则的值为空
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
      if (matcher.kind === "regexp") {
        return matcher.regexp.test(videoInfoValue);
      }
      return videoInfoValue.includes(matcher.text);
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
        if (matcher.kind === "regexp") {
          for (let index = 0; index < videoInfoValue.length; index++) {
            const awemeInfoDictValue = videoInfoValue[index];
            if (
              typeof awemeInfoDictValue === "string" &&
              awemeInfoDictValue.length > 0 &&
              matcher.regexp.test(awemeInfoDictValue)
            ) {
              return true;
            }
          }
        } else {
          for (let index = 0; index < videoInfoValue.length; index++) {
            const awemeInfoDictValue = videoInfoValue[index];
            if (
              typeof awemeInfoDictValue === "string" &&
              awemeInfoDictValue.length > 0 &&
              awemeInfoDictValue.includes(matcher.text)
            ) {
              return true;
            }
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
   * 异步自定义函数规则匹配。
   */
  private async checkFunctionRule(
    config: FilterRuleCheckConfig,
    ruleDynamicOption: DouYinVideoFilterRuleDynamicOption,
    metrics?: FilterBatchPerfMetrics
  ): Promise<boolean> {
    if (config.videoInfoValue == null || config.ruleValue == null) {
      return false;
    }
    if (metrics) {
      metrics.customFunctionAttemptCount++;
      metrics.customFunctionAwaitCount++;
      metrics.awaitCount++;
    }
    const data = {
      ruleKey: config.ruleKey,
      transformAwemeInfo: config.transformAwemeInfo,
      awemeInfo: config.awemeInfo,
    };
    const functionCacheKey = `${config.rule.uuid}:${ruleDynamicOption.ruleValue}`;
    const timeoutMs =
      config.scopeName === "dom" ? this.domCustomFunctionTimeoutMs : this.networkCustomFunctionTimeoutMs;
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
      handlerResult = await DouYinPerformance.measure(
        "filter.rule.customFunction",
        () =>
          runWithTimeout(
            Promise.resolve(handlerFunction(data)),
            timeoutMs,
            `视频过滤器规则: 自定义函数执行超时 (${timeoutMs}ms)`
          ),
        {
          scopeName: config.scopeName,
          ruleUuid: config.rule.uuid,
          ruleName: config.rule.name,
          ruleKey: config.ruleKey,
        }
      );
    } catch (error) {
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
      if (Boolean(ruleDynamicOption.isFunctionHandler) && typeof config.ruleValue === "string") {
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
            : compileStringMatcher(
                config.stringRuleValue !== undefined ? config.stringRuleValue : config.ruleValue,
                false
              ),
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
            config.scopeName,
            config.transformAwemeInfo.awemeId,
            preparedOption.rawRuleValue,
            error
          )
      );
    } finally {
      if (matchStartedAt != null) {
        DouYinPerformance.recordHot("filter.rule.match", performance.now() - matchStartedAt);
      }
    }
  }

  private logMatchedRule(
    filterRule: DouYinVideoFilterRule,
    tagKey: string,
    tagValue: unknown,
    mainOption: PreparedFilterRuleOption,
    matchedDynamicDetails: MatchedDynamicDetail[],
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo,
    scopeName: string
  ) {
    const config = this.buildRuleCheckConfig(
      tagKey,
      tagValue,
      mainOption,
      awemeInfo,
      transformAwemeInfo,
      filterRule,
      scopeName
    );
    if (matchedDynamicDetails.length > 0) {
      const dynamicConfigList = matchedDynamicDetails.map(({ preparedOption, field, value }) =>
        this.buildRuleCheckConfig(field, value, preparedOption, awemeInfo, transformAwemeInfo, filterRule, scopeName)
      );
      log.success(`视频过滤器-多组 ==> ${filterRule.name}`, {
        transformAwemeInfo,
        config,
        awemeInfo,
        filterRule,
        dynamicConfigList,
      });
      return;
    }
    log.success(`视频过滤器 ==> ${filterRule.name}`, {
      transformAwemeInfo,
      config,
      awemeInfo,
      filterRule,
    });
  }

  private evaluateDeclarativeOptionSync(
    preparedOption: PreparedFilterRuleOption,
    filterRule: DouYinVideoFilterRule,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo,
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

  private async evaluateOptionAsync(
    preparedOption: PreparedFilterRuleOption,
    filterRule: DouYinVideoFilterRule,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo,
    scopeName: string,
    isDynamic: boolean,
    flushSyncSlice: () => void,
    resumeSyncSlice: () => void,
    metrics?: FilterBatchPerfMetrics
  ): Promise<EvaluatedOptionMatch> {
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
      let matched: boolean;
      if (preparedOption.isFunctionHandler) {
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
        matched = await this.checkFunctionRule(config, preparedOption.option, metrics);
        resumeSyncSlice();
      } else {
        matched = this.checkDeclarativeRule(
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
      }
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

  private checkAwemeWithPlanSync<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics
  ): FilterAwemeCheckResult<T> {
    const projectionFields =
      isQueryAllMatchedFilterRules || plan.requiresFullProjection ? undefined : plan.requiredFields;
    const transformAwemeInfo = DouYinPerformance.measure(
      `filter.transform.${from}`,
      () => this.transformer.parseAwemeInfoDictData(awemeInfo, from, false, projectionFields),
      {
        scopeName,
        projectedFieldCount: projectionFields ? projectionFields.size : 0,
        fullProjection: projectionFields == null,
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
        const filterRule = preparedRule.rule;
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
        if (ruleMatched) {
          this.logMatchedRule(
            filterRule,
            mainMatch.matchedField!,
            mainMatch.matchedValue,
            mainOption,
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
      awemeInfo,
    };
  }

  private async checkAwemeWithPlanAsync<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics
  ): Promise<FilterAwemeCheckResult<T>> {
    const projectionFields =
      isQueryAllMatchedFilterRules || plan.requiresFullProjection ? undefined : plan.requiredFields;
    const transformAwemeInfo = DouYinPerformance.measure(
      `filter.transform.${from}`,
      () => this.transformer.parseAwemeInfoDictData(awemeInfo, from, false, projectionFields),
      {
        scopeName,
        projectedFieldCount: projectionFields ? projectionFields.size : 0,
        fullProjection: projectionFields == null,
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
        const filterRule = preparedRule.rule;
        const mainOption = preparedRule.mainOption;
        const dynamicOptions = preparedRule.dynamicOptions;
        const mainMatch = await this.evaluateOptionAsync(
          mainOption,
          filterRule,
          awemeInfo,
          transformAwemeInfo,
          scopeName,
          false,
          flushSyncSlice,
          resumeSyncSlice,
          metrics
        );
        let ruleMatched = mainMatch.matched;
        const matchedDynamicDetails: MatchedDynamicDetail[] = [];
        if (ruleMatched && dynamicOptions.length > 0) {
          for (let dynamicIndex = 0; dynamicIndex < dynamicOptions.length; dynamicIndex++) {
            const dynamicPreparedOption = dynamicOptions[dynamicIndex];
            const dynamicMatch = await this.evaluateOptionAsync(
              dynamicPreparedOption,
              filterRule,
              awemeInfo,
              transformAwemeInfo,
              scopeName,
              true,
              flushSyncSlice,
              resumeSyncSlice,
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
        if (ruleMatched) {
          this.logMatchedRule(
            filterRule,
            mainMatch.matchedField!,
            mainMatch.matchedValue,
            mainOption,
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
      flushSyncSlice();
    }

    return {
      isFilter: isQueryAllMatchedFilterRules ? matchedFilterOptionList.length > 0 : matchedFilterOption !== null,
      matchedFilterRule: isQueryAllMatchedFilterRules ? (matchedFilterOptionList as any) : matchedFilterOption,
      notMatchedFilterRule: isQueryAllMatchedFilterRules ? (notMatchedFilterRule as any) : null,
      transformAwemeInfo,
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
      ? await this.checkAwemeWithPlanAsync(plan, awemeInfo, from, isQueryAllMatchedFilterRules, scopeName, localMetrics)
      : this.checkAwemeWithPlanSync(plan, awemeInfo, from, isQueryAllMatchedFilterRules, scopeName, localMetrics);
    if (!batchMetrics && localMetrics) {
      commitRuleMatchAggregate(localMetrics);
    }
    return result;
  }
}
