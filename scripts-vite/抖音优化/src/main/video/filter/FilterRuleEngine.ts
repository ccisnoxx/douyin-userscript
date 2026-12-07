/**
 * Executes video filter rules against transformed aweme data and owns rule function caches.
 */
import { httpx, log, pops, utils } from "@/env";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import DOMUtils from "@whitesev/domutils";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import type { DouYinVideoAwemeInfoWithNetWork, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import type { DouYinVideoFilterRule, DouYinVideoFilterRuleDynamicOption } from "./DouYinVideoFilterTypes";
import { AwemeInfoTransformer } from "./AwemeInfoTransformer";
import { FilterDiagnosticsStore, filterDiagnosticsStore, type FilterRuleDiagnostic } from "./FilterDiagnosticsStore";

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
  awaitCount: number;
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
  awemeInfo: DouYinVideoAwemeInfoWithNetWork;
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
  awaitCount: 0,
  ruleCpuMs: 0,
  maxRuleSliceMs: 0,
  lastRuleSliceMs: 0,
  slowRuleSliceCount: 0,
});

const FILTER_RULE_SLOW_THRESHOLD_MS = 16;

const commitRuleMatchAggregate = (metrics: FilterBatchPerfMetrics) => {
  if (metrics.ruleAttemptCount <= 0) {
    return;
  }
  DouYinPerformance.recordAggregate(
    "filter.rule.match",
    {
      count: metrics.ruleAttemptCount,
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
      dynamicConditionAttemptCount: metrics.dynamicConditionAttemptCount,
      customFunctionAttemptCount: metrics.customFunctionAttemptCount,
      awaitCount: metrics.awaitCount,
    }
  );
};

export const flushFilterBatchPerfMetrics = (metrics: FilterBatchPerfMetrics | undefined) => {
  if (!metrics || !DouYinPerformance.isEnabled()) {
    return;
  }
  commitRuleMatchAggregate(metrics);
  DouYinPerformance.record(`filter.response.${metrics.scopeName}.ruleCpu`, metrics.ruleCpuMs, {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    itemCount: metrics.itemCount,
    evaluatedAwemeCount: metrics.evaluatedAwemeCount,
    ruleAttemptCount: metrics.ruleAttemptCount,
    dynamicConditionAttemptCount: metrics.dynamicConditionAttemptCount,
    customFunctionAttemptCount: metrics.customFunctionAttemptCount,
    awaitCount: metrics.awaitCount,
  });
  DouYinPerformance.increment(`filter.response.${metrics.scopeName}.ruleAttempts`, metrics.ruleAttemptCount, {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
    evaluatedAwemeCount: metrics.evaluatedAwemeCount,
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
  DouYinPerformance.increment(`filter.response.${metrics.scopeName}.awaitCount`, metrics.awaitCount, {
    scopeName: metrics.scopeName,
    ruleCount: metrics.ruleCount,
  });
};

const recordRuleCpuSlice = (metrics: FilterBatchPerfMetrics, sliceStartedAt: number) => {
  const elapsedMs = performance.now() - sliceStartedAt;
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
  isFunctionHandler: boolean;
  rawRuleValue: RegExp | string | undefined | null;
  stringRuleValue: RegExp | string | undefined | null;
  numberComparator: FilterRuleNumberComparator | null;
  booleanRuleValue: string | undefined;
};

type PreparedFilterRule = {
  rule: DouYinVideoFilterRule;
  ruleNameList: (keyof DouYinVideoConversionInfo)[];
  mainOption: PreparedFilterRuleOption;
  dynamicOptions: PreparedFilterRuleOption[];
  hasAsyncHandler: boolean;
};

type PreparedRulePlan = {
  rules: PreparedFilterRule[];
  hasAsyncHandler: boolean;
};

const normalizeRuleNameList = (
  ruleName: DouYinVideoFilterRuleDynamicOption["ruleName"]
): (keyof DouYinVideoConversionInfo)[] => (Array.isArray(ruleName) ? ruleName : [ruleName]);

const parseNumberComparator = (ruleValue: string): FilterRuleNumberComparator | null => {
  const trimRuleValue = ruleValue.trim();
  const compareNumberMatch = trimRuleValue.match(/(\d+)/);
  if (!compareNumberMatch) {
    return null;
  }
  const compareNumber = Number(compareNumberMatch[1]);
  if (trimRuleValue.startsWith(">=")) {
    return { operator: ">=", value: compareNumber };
  }
  if (trimRuleValue.startsWith(">")) {
    return { operator: ">", value: compareNumber };
  }
  if (trimRuleValue.startsWith("<=")) {
    return { operator: "<=", value: compareNumber };
  }
  if (trimRuleValue.startsWith("<")) {
    return { operator: "<", value: compareNumber };
  }
  if (trimRuleValue.startsWith("=")) {
    return { operator: "=", value: compareNumber };
  }
  return null;
};

const createStringRuleValue = (
  ruleValue: string,
  isFunctionHandler: boolean | undefined
): RegExp | string | undefined | null => {
  if (isFunctionHandler) {
    return ruleValue;
  }
  try {
    return new RegExp(ruleValue);
  } catch {
    // Preserve legacy behavior: String.match(string) will still parse and throw at match time for invalid regex text.
    return ruleValue;
  }
};

const prepareFilterRuleOption = (option: DouYinVideoFilterRuleDynamicOption): PreparedFilterRuleOption => {
  const isFunctionHandler = Boolean(option.isFunctionHandler) && typeof option.ruleValue === "string";
  const ruleValue = option.ruleValue;
  return {
    option,
    isFunctionHandler,
    rawRuleValue: ruleValue,
    stringRuleValue: createStringRuleValue(ruleValue, isFunctionHandler),
    numberComparator: isFunctionHandler ? null : parseNumberComparator(ruleValue),
    booleanRuleValue: isFunctionHandler ? undefined : ruleValue.trim(),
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
  private readonly handlerFunctionMap = new Map<string, FilterRuleHandler>();
  private readonly preparedRulePlanMap = new Map<DouYinVideoFilterRule[], PreparedRulePlan>();

  constructor(transformer = new AwemeInfoTransformer(), diagnosticsStore = filterDiagnosticsStore) {
    this.transformer = transformer;
    this.diagnosticsStore = diagnosticsStore;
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
  }

  invalidateAll() {
    this.handlerFunctionMap.clear();
    this.preparedRulePlanMap.clear();
  }

  clearDiagnostics() {
    this.diagnosticsStore.clearAll();
  }

  private prepareRulePlan(rules: DouYinVideoFilterRule[]): PreparedRulePlan {
    const cachedPlan = this.preparedRulePlanMap.get(rules);
    if (cachedPlan) {
      return cachedPlan;
    }
    let hasAsyncHandler = false;
    const preparedRules: PreparedFilterRule[] = rules.map((rule) => {
      const mainOption = prepareFilterRuleOption(rule.data);
      const dynamicOptions = Array.isArray(rule.dynamicData)
        ? rule.dynamicData.map((option) => prepareFilterRuleOption(option))
        : [];
      const ruleHasAsyncHandler =
        mainOption.isFunctionHandler || dynamicOptions.some((dynamicOption) => dynamicOption.isFunctionHandler);
      if (ruleHasAsyncHandler) {
        hasAsyncHandler = true;
      }
      return {
        rule,
        ruleNameList: normalizeRuleNameList(rule.data.ruleName),
        mainOption,
        dynamicOptions,
        hasAsyncHandler: ruleHasAsyncHandler,
      };
    });
    const plan: PreparedRulePlan = {
      rules: preparedRules,
      hasAsyncHandler,
    };
    this.preparedRulePlanMap.set(rules, plan);
    return plan;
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

  private buildRuleCheckConfig(
    videoInfoKey: string,
    videoInfoValue: unknown,
    preparedOption: PreparedFilterRuleOption,
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
    transformAwemeInfo: DouYinVideoConversionInfo,
    rule: DouYinVideoFilterRule,
    scopeName: string
  ): FilterRuleCheckConfig {
    return {
      videoInfoKey,
      videoInfoValue,
      ruleKey: preparedOption.option.ruleName as string,
      ruleValue: preparedOption.rawRuleValue,
      stringRuleValue: preparedOption.stringRuleValue,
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
    createLazyConfig?: () => FilterRuleCheckConfig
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
      const ruleValue = prepared.stringRuleValue ?? rawRuleValue;
      if (ruleValue instanceof RegExp) {
        return ruleValue.test(videoInfoValue);
      }
      return Boolean(videoInfoValue.match(ruleValue));
    }
    if (typeof videoInfoValue === "object") {
      if (Array.isArray(videoInfoValue)) {
        const ruleValue = prepared.stringRuleValue ?? rawRuleValue;
        if (ruleValue instanceof RegExp) {
          for (let index = 0; index < videoInfoValue.length; index++) {
            const awemeInfoDictValue = videoInfoValue[index];
            if (
              typeof awemeInfoDictValue === "string" &&
              awemeInfoDictValue.length > 0 &&
              ruleValue.test(awemeInfoDictValue)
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
              awemeInfoDictValue.match(ruleValue)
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
        const compareNumberMatch = ruleValue.match(/(\d+)/);
        if (!compareNumberMatch) {
          log.warn(
            "过滤器-解析比较大小的数字失败: ",
            createLazyConfig?.() ?? { videoInfoValue, ruleValue: rawRuleValue }
          );
          return false;
        }
        // parseNumberComparator already handled >=, >, <=, <, = when digits exist;
        // reaching here means an unsupported operator prefix.
        log.warn(
          "视频过滤器-未经允许的比较符号: ",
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
      metrics.awaitCount++;
    }
    const data = {
      ruleKey: config.ruleKey,
      transformAwemeInfo: config.transformAwemeInfo,
      awemeInfo: config.awemeInfo,
    };
    const functionCacheKey = `${config.rule.uuid}:${ruleDynamicOption.ruleValue}`;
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
      handlerResult = await DouYinPerformance.measure("filter.rule.customFunction", () => handlerFunction(data), {
        scopeName: config.scopeName,
        ruleUuid: config.rule.uuid,
        ruleName: config.rule.name,
        ruleKey: config.ruleKey,
      });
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
        isFunctionHandler: false,
        rawRuleValue: config.ruleValue,
        stringRuleValue:
          config.stringRuleValue !== undefined
            ? config.stringRuleValue
            : config.ruleValue instanceof RegExp
              ? config.ruleValue
              : createStringRuleValue(config.ruleValue, false),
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
      return this.checkDeclarativeRule(config.videoInfoValue, preparedOption, () => config);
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
    dynamicOptions: PreparedFilterRuleOption[],
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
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
    if (dynamicOptions.length > 0) {
      const dynamicConfigList = dynamicOptions.map((dynamicPreparedOption) => {
        const dynamicTagKey = dynamicPreparedOption.option.ruleName;
        const dynamicTagValue = transformAwemeInfo[dynamicTagKey as keyof typeof transformAwemeInfo];
        return this.buildRuleCheckConfig(
          dynamicTagKey as string,
          dynamicTagValue,
          dynamicPreparedOption,
          awemeInfo,
          transformAwemeInfo,
          filterRule,
          scopeName
        );
      });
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

  private checkAwemeWithPlanSync<T extends boolean = false>(
    plan: PreparedRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics
  ): FilterAwemeCheckResult<T> {
    const transformAwemeInfo = DouYinPerformance.measure(
      `filter.transform.${from}`,
      () => this.transformer.parseAwemeInfoDictData(awemeInfo, from, false),
      {
        scopeName,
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
      outerLoop: for (let index = 0; index < preparedRules.length; index++) {
        const preparedRule = preparedRules[index];
        const filterRule = preparedRule.rule;
        const ruleNameList = preparedRule.ruleNameList;
        const mainOption = preparedRule.mainOption;
        const dynamicOptions = preparedRule.dynamicOptions;
        for (let ruleNameIndex = 0; ruleNameIndex < ruleNameList.length; ruleNameIndex++) {
          const ruleName = ruleNameList[ruleNameIndex];
          if (!Reflect.has(transformAwemeInfo, ruleName)) {
            continue;
          }
          const tagValue = transformAwemeInfo[ruleName];
          if (metrics) {
            metrics.ruleAttemptCount++;
          }
          let flag = this.checkDeclarativeRule(tagValue, mainOption, () =>
            this.buildRuleCheckConfig(
              ruleName,
              tagValue,
              mainOption,
              awemeInfo,
              transformAwemeInfo,
              filterRule,
              scopeName
            )
          );
          if (flag && dynamicOptions.length > 0) {
            for (let dynamicIndex = 0; dynamicIndex < dynamicOptions.length; dynamicIndex++) {
              const dynamicPreparedOption = dynamicOptions[dynamicIndex];
              const dynamicTagKey = dynamicPreparedOption.option.ruleName;
              const dynamicTagValue = transformAwemeInfo[dynamicTagKey as keyof typeof transformAwemeInfo];
              if (metrics) {
                metrics.ruleAttemptCount++;
                metrics.dynamicConditionAttemptCount++;
              }
              flag = this.checkDeclarativeRule(dynamicTagValue, dynamicPreparedOption, () =>
                this.buildRuleCheckConfig(
                  dynamicTagKey as string,
                  dynamicTagValue,
                  dynamicPreparedOption,
                  awemeInfo,
                  transformAwemeInfo,
                  filterRule,
                  scopeName
                )
              );
              if (!flag) {
                break;
              }
            }
          }
          if (flag) {
            this.logMatchedRule(
              filterRule,
              ruleName,
              tagValue,
              mainOption,
              dynamicOptions,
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
              matchedFilterOptionList.push(filterRule);
            } else {
              matchedFilterOption = filterRule;
              break outerLoop;
            }
          } else if (isQueryAllMatchedFilterRules) {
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
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules: T | undefined,
    scopeName: string,
    metrics?: FilterBatchPerfMetrics
  ): Promise<FilterAwemeCheckResult<T>> {
    const transformAwemeInfo = DouYinPerformance.measure(
      `filter.transform.${from}`,
      () => this.transformer.parseAwemeInfoDictData(awemeInfo, from, false),
      {
        scopeName,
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
      outerLoop: for (let index = 0; index < preparedRules.length; index++) {
        const preparedRule = preparedRules[index];
        const filterRule = preparedRule.rule;
        const ruleNameList = preparedRule.ruleNameList;
        const mainOption = preparedRule.mainOption;
        const dynamicOptions = preparedRule.dynamicOptions;
        for (let ruleNameIndex = 0; ruleNameIndex < ruleNameList.length; ruleNameIndex++) {
          const ruleName = ruleNameList[ruleNameIndex];
          if (!Reflect.has(transformAwemeInfo, ruleName)) {
            continue;
          }
          const tagValue = transformAwemeInfo[ruleName];
          if (metrics) {
            metrics.ruleAttemptCount++;
          }
          let flag: boolean;
          if (mainOption.isFunctionHandler) {
            const config = this.buildRuleCheckConfig(
              ruleName,
              tagValue,
              mainOption,
              awemeInfo,
              transformAwemeInfo,
              filterRule,
              scopeName
            );
            flushSyncSlice();
            flag = await this.checkFunctionRule(config, mainOption.option, metrics);
            resumeSyncSlice();
          } else {
            flag = this.checkDeclarativeRule(tagValue, mainOption, () =>
              this.buildRuleCheckConfig(
                ruleName,
                tagValue,
                mainOption,
                awemeInfo,
                transformAwemeInfo,
                filterRule,
                scopeName
              )
            );
          }
          if (flag && dynamicOptions.length > 0) {
            for (let dynamicIndex = 0; dynamicIndex < dynamicOptions.length; dynamicIndex++) {
              const dynamicPreparedOption = dynamicOptions[dynamicIndex];
              const dynamicTagKey = dynamicPreparedOption.option.ruleName;
              const dynamicTagValue = transformAwemeInfo[dynamicTagKey as keyof typeof transformAwemeInfo];
              if (metrics) {
                metrics.ruleAttemptCount++;
                metrics.dynamicConditionAttemptCount++;
              }
              if (dynamicPreparedOption.isFunctionHandler) {
                const dynamicConfig = this.buildRuleCheckConfig(
                  dynamicTagKey as string,
                  dynamicTagValue,
                  dynamicPreparedOption,
                  awemeInfo,
                  transformAwemeInfo,
                  filterRule,
                  scopeName
                );
                flushSyncSlice();
                flag = await this.checkFunctionRule(dynamicConfig, dynamicPreparedOption.option, metrics);
                resumeSyncSlice();
              } else {
                flag = this.checkDeclarativeRule(dynamicTagValue, dynamicPreparedOption, () =>
                  this.buildRuleCheckConfig(
                    dynamicTagKey as string,
                    dynamicTagValue,
                    dynamicPreparedOption,
                    awemeInfo,
                    transformAwemeInfo,
                    filterRule,
                    scopeName
                  )
                );
              }
              if (!flag) {
                break;
              }
            }
          }
          if (flag) {
            this.logMatchedRule(
              filterRule,
              ruleName,
              tagValue,
              mainOption,
              dynamicOptions,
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
              matchedFilterOptionList.push(filterRule);
            } else {
              matchedFilterOption = filterRule;
              break outerLoop;
            }
          } else if (isQueryAllMatchedFilterRules) {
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
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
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
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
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
