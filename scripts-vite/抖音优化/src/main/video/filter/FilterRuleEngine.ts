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
  stringRuleValue: RegExp | string | undefined | null;
  numberComparator: FilterRuleNumberComparator | null;
  booleanRuleValue: string | undefined;
};

type PreparedFilterRule = {
  rule: DouYinVideoFilterRule;
  ruleNameList: (keyof DouYinVideoConversionInfo)[];
  mainOption: PreparedFilterRuleOption;
  dynamicOptions: PreparedFilterRuleOption[];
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
  const isFunctionHandler = Boolean(option.isFunctionHandler);
  const ruleValue = option.ruleValue;
  return {
    option,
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
  private readonly preparedRuleArrayMap = new Map<DouYinVideoFilterRule[], PreparedFilterRule[]>();

  constructor(transformer = new AwemeInfoTransformer(), diagnosticsStore = filterDiagnosticsStore) {
    this.transformer = transformer;
    this.diagnosticsStore = diagnosticsStore;
  }

  invalidateRule(ruleUuid?: string) {
    if (!ruleUuid) {
      this.invalidateAll();
      return;
    }
    this.preparedRuleArrayMap.clear();
    const keyPrefix = ruleUuid + ":";
    Array.from(this.handlerFunctionMap.keys()).forEach((key) => {
      if (key.startsWith(keyPrefix)) {
        this.handlerFunctionMap.delete(key);
      }
    });
  }

  invalidateAll() {
    this.handlerFunctionMap.clear();
    this.preparedRuleArrayMap.clear();
  }

  private prepareRules(rules: DouYinVideoFilterRule[]) {
    const cachedRules = this.preparedRuleArrayMap.get(rules);
    if (cachedRules) {
      return cachedRules;
    }
    const preparedRules = rules.map((rule) => ({
      rule,
      ruleNameList: normalizeRuleNameList(rule.data.ruleName),
      mainOption: prepareFilterRuleOption(rule.data),
      dynamicOptions: Array.isArray(rule.dynamicData)
        ? rule.dynamicData.map((option) => prepareFilterRuleOption(option))
        : [],
    }));
    this.preparedRuleArrayMap.set(rules, preparedRules);
    return preparedRules;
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
      if (config.videoInfoValue == null) {
        // awemeInfo的值为空
        return false;
      }
      if (config.ruleValue == null) {
        // 自定义规则的值为空
        return false;
      }
      // 判断是否是使用自定义函数处理
      const isFunctionHandler = Boolean(ruleDynamicOption.isFunctionHandler);
      if (isFunctionHandler && typeof config.ruleValue === "string") {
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
      if (typeof config.videoInfoValue === "string") {
        // awemeInfo的值是string
        // 使用自定义规则的值进行匹配
        const ruleValue = config.stringRuleValue ?? config.ruleValue;
        if (config.videoInfoValue.match(ruleValue)) {
          return true;
        }
      } else if (typeof config.videoInfoValue === "object") {
        if (Array.isArray(config.videoInfoValue)) {
          // awemeInfo的值是string[]
          // 使用自定义规则的值进行遍历匹配
          const findValue = config.videoInfoValue.find((awemeInfoDictValue) => {
            if (typeof awemeInfoDictValue === "string" && config.ruleValue != null) {
              const ruleValue = config.stringRuleValue ?? config.ruleValue;
              return Boolean(awemeInfoDictValue.match(ruleValue));
            } else {
              return false;
            }
          });
          if (findValue) {
            return true;
          }
        }
      } else if (typeof config.videoInfoValue === "number") {
        if (config.numberComparator) {
          return compareNumberValue(config.videoInfoValue, config.numberComparator);
        }
        if (typeof config.ruleValue === "string") {
          // awemeInfo的值是number类型，用于比较
          // 自定义规则的值是number类型，用于比较
          const ruleValue = config.ruleValue.trim();
          const compareNumberMatch = ruleValue.match(/(\d+)/);
          if (!compareNumberMatch) {
            log.warn("过滤器-解析比较大小的数字失败: ", config);
            return false;
          }
          const compareNumber = Number(compareNumberMatch[1]);
          // tag的值是number类型，用于比较
          if (ruleValue.startsWith(">")) {
            if (ruleValue.startsWith(">=")) {
              // >=
              if (config.videoInfoValue >= compareNumber) {
                return true;
              }
            } else {
              // >
              if (config.videoInfoValue > compareNumber) {
                return true;
              }
            }
          } else if (ruleValue.startsWith("<")) {
            if (ruleValue.startsWith("<=")) {
              // <=
              if (config.videoInfoValue <= compareNumber) {
                return true;
              }
            } else {
              // <
              if (config.videoInfoValue < compareNumber) {
                return true;
              }
            }
          } else if (ruleValue.startsWith("=")) {
            // =
            if (config.videoInfoValue === compareNumber) {
              return true;
            }
          } else {
            // 未经允许的比较符号
            log.warn("视频过滤器-未经允许的比较符号: ", config);
            return false;
          }
        }
      } else if (typeof config.videoInfoValue === "boolean") {
        if (typeof config.ruleValue === "string") {
          /* awemeInfo的值是boolean */
          const trimRuleValue = config.booleanRuleValue ?? config.ruleValue.trim();
          return config.videoInfoValue.toString() === trimRuleValue;
        }
      }
      return false;
    } finally {
      if (matchStartedAt != null) {
        DouYinPerformance.record("filter.rule.match", performance.now() - matchStartedAt, {
          scopeName: config.scopeName,
          ruleUuid: config.rule.uuid,
          ruleName: config.rule.name,
          ruleKey: config.ruleKey,
          isFunctionHandler: Boolean(ruleDynamicOption.isFunctionHandler),
        });
      }
    }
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
    scopeName: string = from
  ): Promise<{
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
  }> {
    const transformAwemeInfo = DouYinPerformance.measure(
      `filter.transform.${from}`,
      () => this.transformer.parseAwemeInfoDictData(awemeInfo, from, false),
      {
        scopeName,
      }
    );
    let flag = false;
    let matchedFilterOption: DouYinVideoFilterRule | null = null;
    const matchedFilterOptionList: DouYinVideoFilterRule[] = [];
    const notMatchedFilterRule: DouYinVideoFilterRule[] = [];
    const preparedRules = this.prepareRules(rules);
    outerLoop: for (let index = 0; index < preparedRules.length; index++) {
      const preparedRule = preparedRules[index];
      const filterRule = preparedRule.rule;
      const ruleStartTime = performance.now();
      const ruleNameList = preparedRule.ruleNameList;
      for (let ruleNameIndex = 0; ruleNameIndex < ruleNameList.length; ruleNameIndex++) {
        // 属性名
        const ruleName = ruleNameList[ruleNameIndex];
        if (!Reflect.has(transformAwemeInfo, ruleName)) {
          continue;
        }
        /** 解析出的标签的名字 */
        const tagKey = ruleName;
        /** 解析出的标签的值 */
        const tagValue = transformAwemeInfo[tagKey as keyof typeof transformAwemeInfo];
        /** 配置 */
        const config: FilterRuleCheckConfig = {
          videoInfoKey: tagKey,
          videoInfoValue: tagValue,
          ruleKey: filterRule.data.ruleName as string,
          ruleValue: filterRule.data.ruleValue,
          stringRuleValue: preparedRule.mainOption.stringRuleValue,
          numberComparator: preparedRule.mainOption.numberComparator,
          booleanRuleValue: preparedRule.mainOption.booleanRuleValue,
          awemeInfo: awemeInfo,
          transformAwemeInfo: transformAwemeInfo,
          rule: filterRule,
          scopeName,
        };
        flag = await this.checkFilterWithRule(config, filterRule.data);
        if (flag) {
          if (Array.isArray(filterRule.dynamicData) && filterRule.dynamicData.length) {
            // & 动态规则
            const dynamicConfigList: FilterRuleCheckConfig[] = [];
            for (let dynamicIndex = 0; dynamicIndex < filterRule.dynamicData.length; dynamicIndex++) {
              const dynamicPreparedOption = preparedRule.dynamicOptions[dynamicIndex];
              const dynamicOption = dynamicPreparedOption.option;
              /** 解析出的标签的名字 */
              const dynamicTagKey = dynamicOption.ruleName;
              /** 解析出的标签的值 */
              const dynamicTagValue = transformAwemeInfo[dynamicTagKey as keyof typeof transformAwemeInfo];
              /** 配置 */
              const dynamicConfig: FilterRuleCheckConfig = {
                videoInfoKey: dynamicTagKey as string,
                videoInfoValue: dynamicTagValue,
                ruleKey: dynamicOption.ruleName as string,
                ruleValue: dynamicOption.ruleValue,
                stringRuleValue: dynamicPreparedOption.stringRuleValue,
                numberComparator: dynamicPreparedOption.numberComparator,
                booleanRuleValue: dynamicPreparedOption.booleanRuleValue,
                awemeInfo: awemeInfo,
                transformAwemeInfo: transformAwemeInfo,
                rule: filterRule,
                scopeName,
              };
              dynamicConfigList.push(dynamicConfig);
              const dynamicCheckFlag = await this.checkFilterWithRule(dynamicConfig, dynamicOption);
              flag = flag && dynamicCheckFlag;
              if (!flag) {
                // 多组的话有一个不成立就退出
                break;
              }
            }
            if (flag) {
              log.success(`视频过滤器-多组 ==> ${filterRule.name}`, {
                transformAwemeInfo,
                config,
                awemeInfo,
                filterRule,
                dynamicConfigList,
              });
            }
          } else {
            log.success(`视频过滤器 ==> ${filterRule.name}`, {
              transformAwemeInfo,
              config,
              awemeInfo,
              filterRule,
            });
          }
        }
        if (flag) {
          this.diagnosticsStore.recordMatch(filterRule, {
            scope: scopeName,
            awemeId: transformAwemeInfo.awemeId,
            durationMs: performance.now() - ruleStartTime,
          });
          // 存在命中屏蔽规则
          if (isQueryAllMatchedFilterRules) {
            // 获取所有命中的规则
            matchedFilterOptionList.push(filterRule);
          } else {
            // 退出循环
            matchedFilterOption = filterRule;
            break outerLoop;
          }
        } else {
          if (isQueryAllMatchedFilterRules) {
            // 获取所有非命中的规则
            notMatchedFilterRule.push(filterRule);
          }
        }
      }
    }

    return {
      isFilter: flag,
      matchedFilterRule: isQueryAllMatchedFilterRules ? (matchedFilterOptionList as any) : matchedFilterOption,
      notMatchedFilterRule: isQueryAllMatchedFilterRules ? (notMatchedFilterRule as any) : null,
      transformAwemeInfo,
      awemeInfo,
    };
  }
}
