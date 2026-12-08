/**
 * Runtime state boundary for the video filter feature.
 *
 * The public `DouYinVideoFilter.$data` facade points at this singleton so
 * existing setting-panel callers can keep using the old access path while the
 * entry module sheds storage, cache, and dynamic-setting ownership.
 */
import { Panel } from "@components/setting/panel";
import Utils from "@whitesev/utils";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DEFAULT_HOT_AWEME_CACHE_MAX, douYinAwemeStore } from "../aweme/AwemeStore";
import { DouYinVideoFilterBase } from "./DouYinVideoFilterBase";
import { DouYinVideoFilterSettingRegistry } from "./DouYinVideoFilterSettingsRegistry";
import { FilterRuleRepository } from "./FilterRuleRepository";
import type {
  DouYinVideoFilterNetworkAwemeInfo,
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleOptionScope,
} from "./DouYinVideoFilterTypes";

export const DOUYIN_VIDEO_FILTER_ENABLE_KEY = DouYinVideoFilterSettingRegistry.networkEnable.key;

export const DouYinVideoFilterState = {
  /**
   * 是否启用
   */
  enable: void 0 as ReturnType<typeof Panel.getDynamicValue> | undefined,
  /**
   * 当命中过滤规则，如果开启了仅显示被过滤的视频，则修改isFilter值
   */
  onlyShowFilteredVideo: void 0 as ReturnType<typeof Panel.getDynamicValue> | undefined,
  /**
   * 已过滤的视频信息（仅显示被过滤的视频）
   */
  isFilterAwemeInfoListWithOnlyShowFilteredVideo: new Utils.Dictionary<string, DouYinVideoFilterRule[]>(),
  /**
   * 网络接口的视频信息字典
   */
  networkAwemeInfoMap: new Utils.Dictionary<string, DouYinVideoFilterNetworkAwemeInfo>(),
  /**
   * 是否添加解析按钮
   */
  addParseButton: undefined as ReturnType<typeof Panel.getDynamicValue<boolean>> | undefined,
  __videoFilterRuleStorage: null as null | FilterRuleRepository,
  __filterBase: null as null | DouYinVideoFilterBase,
  __filterRuleVersion: 0,
  __networkAwemeCacheSeq: 0,
  __filterRuleCache: null as null | {
    version: number;
    sortedRules: DouYinVideoFilterRule[];
    filteredRulesByCacheKey: Map<string, DouYinVideoFilterRule[]>;
  },
  get videoFilterRuleStorage() {
    if (this.__videoFilterRuleStorage == null) {
      this.__videoFilterRuleStorage = new FilterRuleRepository({
        onRulesChanged: (ruleUuid) => {
          this.__filterRuleVersion++;
          this.__filterRuleCache = null;
          if (ruleUuid) {
            this.filterBase.invalidateRule(ruleUuid);
          } else {
            this.filterBase.invalidateAllRules();
          }
        },
      });
    }
    return this.__videoFilterRuleStorage;
  },
  get filterBase() {
    if (this.__filterBase == null) {
      this.__filterBase = new DouYinVideoFilterBase();
    }
    return this.__filterBase;
  },
  /**
   * 视频过滤规则
   */
  videoFilterRules: <DouYinVideoFilterRule[]>[],
  ensureDynamicValues() {
    if (this.addParseButton == null) {
      this.addParseButton = Panel.getDynamicValue(DouYinVideoFilterSettingRegistry.addParseVideoInfoButton.key);
    }
    if (this.enable == null) {
      this.enable = Panel.getDynamicValue(DOUYIN_VIDEO_FILTER_ENABLE_KEY);
    }
    if (this.onlyShowFilteredVideo == null) {
      this.onlyShowFilteredVideo = Panel.getDynamicValue(DouYinVideoFilterSettingRegistry.onlyShowFilteredVideo.key);
    }
  },
  destroyDynamicValues() {
    if (this.addParseButton != null) {
      this.addParseButton.destory();
      this.addParseButton = undefined;
    }
    if (this.enable != null) {
      this.enable.destory();
      this.enable = undefined;
    }
    if (this.onlyShowFilteredVideo != null) {
      this.onlyShowFilteredVideo.destory();
      this.onlyShowFilteredVideo = undefined;
    }
  },
  setNetworkAwemeInfo(awemeId: string, info: Omit<DouYinVideoFilterNetworkAwemeInfo, "index"> & { index?: number }) {
    const items = this.networkAwemeInfoMap.getItems();
    if (items.has(awemeId)) {
      items.delete(awemeId);
    }
    items.set(awemeId, {
      awemeInfo: info.awemeInfo,
      transformAwemeInfo: info.transformAwemeInfo,
      index: info.index ?? ++this.__networkAwemeCacheSeq,
    });
  },
  trimNetworkAwemeInfoMap(maxLength: number): number {
    const items = this.networkAwemeInfoMap.getItems();
    const normalizedMaxLength = Math.max(0, Math.min(maxLength, DEFAULT_HOT_AWEME_CACHE_MAX));
    const overflowCount = items.size - normalizedMaxLength;
    if (overflowCount <= 0) {
      return 0;
    }
    const startedAt = DouYinPerformance.isEnabled() ? performance.now() : undefined;
    let removedCount = 0;
    while (items.size > normalizedMaxLength) {
      const oldest = items.keys().next();
      if (oldest.done) {
        break;
      }
      items.delete(oldest.value);
      removedCount++;
    }
    if (startedAt != null && removedCount > 0) {
      DouYinPerformance.record("filter.cache.trim", performance.now() - startedAt, {
        maxLength: normalizedMaxLength,
        removedCount,
        remainingSize: items.size,
      });
      DouYinPerformance.increment("filter.cache.trim.removedCount", removedCount, {
        maxLength: normalizedMaxLength,
        remainingSize: items.size,
      });
    }
    return removedCount;
  },
  resetDiagnosticsAndCaches() {
    this.networkAwemeInfoMap.clear();
    this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.clear();
    this.__networkAwemeCacheSeq = 0;
    douYinAwemeStore.clear();
    this.__filterBase?.clearRuleDiagnostics();
  },
  /**
   * 获取过滤规则（启用状态）
   * @param scopeName 作用域 不传入的话就是全部规则
   * @param [useEnableRule=true] 是否使用启用状态的规则，true：启用状态的规则，false：所有规则
   */
  getFilterRules(scopeName?: DouYinVideoFilterRuleOptionScope, useEnableRule: boolean = true) {
    const scopeKey = scopeName ?? "all";
    const rules = DouYinPerformance.measure(`filter.rules.${scopeKey}`, () => {
      if (!this.enable?.value) {
        return [];
      }
      let ruleCache = this.__filterRuleCache;
      if (!ruleCache || ruleCache.version !== this.__filterRuleVersion) {
        const videoFilterRules = this.videoFilterRuleStorage.getAllRule();
        // Use one cached sorted working copy so each response does not sort the
        // same rule array again or mutate storage/UI order as a side effect.
        const sortedRules = [...videoFilterRules].sort((a, b) => {
          if (a.data.isFunctionHandler && !b.data.isFunctionHandler) {
            return 1;
          }
          if (!a.data.isFunctionHandler && b.data.isFunctionHandler) {
            return -1;
          }
          return 0;
        });
        ruleCache = {
          version: this.__filterRuleVersion,
          sortedRules,
          filteredRulesByCacheKey: new Map(),
        };
        this.__filterRuleCache = ruleCache;
      }
      const videoFilterRules = ruleCache.sortedRules;
      const ruleCacheKey = `${useEnableRule ? "enabled" : "all"}:${scopeKey}`;
      const cachedRules = ruleCache.filteredRulesByCacheKey.get(ruleCacheKey);
      if (cachedRules) {
        return cachedRules;
      }
      if (!videoFilterRules.length) {
        // 无规则，不过滤
        const emptyRules: DouYinVideoFilterRule[] = [];
        ruleCache.filteredRulesByCacheKey.set(ruleCacheKey, emptyRules);
        return emptyRules;
      }
      let filteredRules: DouYinVideoFilterRule[];
      if (typeof scopeName === "string") {
        // 获取在作用域内的规则（该规则为启用状态）
        const scopeNameList: DouYinVideoFilterRuleOptionScope[] = Array.isArray(scopeName) ? scopeName : [scopeName];
        filteredRules = videoFilterRules.filter((it) => {
          if (typeof useEnableRule === "boolean" && useEnableRule) {
            if (!it.enable) {
              return false;
            }
          }
          return (
            it.data.scope.includes("all") || scopeNameList.findIndex((item) => it.data.scope.includes(item)) !== -1
          );
        });
      } else {
        filteredRules = videoFilterRules.filter((it) => {
          if (typeof useEnableRule === "boolean" && useEnableRule) {
            if (!it.enable) {
              return false;
            }
          }
          return true;
        });
      }
      ruleCache.filteredRulesByCacheKey.set(ruleCacheKey, filteredRules);
      return filteredRules;
    });
    DouYinPerformance.gauge(`filter.rules.${scopeKey}.count`, rules.length, {
      scopeName: scopeKey,
      version: this.__filterRuleVersion,
    });
    return rules;
  },
};

DouYinPerformance.registerBenchmarkReset("videoFilterState", () => {
  DouYinVideoFilterState.resetDiagnosticsAndCaches();
});
