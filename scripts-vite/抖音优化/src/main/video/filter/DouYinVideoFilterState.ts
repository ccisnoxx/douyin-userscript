/**
 * Runtime state boundary for the video filter feature.
 *
 * The public `DouYinVideoFilter.$data` facade points at this singleton so
 * existing setting-panel callers can keep using the old access path while the
 * entry module sheds storage, cache, and dynamic-setting ownership.
 *
 * Legacy `networkAwemeInfoMap` is a thin compatibility adapter backed directly
 * by `douYinAwemeStore` so hot network aweme data is never stored twice or
 * exposed as sparse projections pretending to be full conversions.
 */
import { Panel } from "@components/setting/panel";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import {
  type AwemeStore,
  createAwemeStoreLegacyAdapter,
  DEFAULT_HOT_AWEME_CACHE_MAX,
  douYinAwemeStore,
} from "../aweme/AwemeStore";
import { DouYinVideoFilterBase } from "./DouYinVideoFilterBase";
import { DouYinVideoFilterSettingRegistry } from "./DouYinVideoFilterSettingsRegistry";
import { getFilterRuleCostRank, type CompiledRulePlan } from "./FilterRuleEngine";
import { FilterRuleRepository } from "./FilterRuleRepository";
import type {
  DouYinVideoFilterNetworkAwemeInfo,
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleOptionScope,
} from "./DouYinVideoFilterTypes";

export const DOUYIN_VIDEO_FILTER_ENABLE_KEY = DouYinVideoFilterSettingRegistry.networkEnable.key;

// 历史接口仍按 ID 返回规则列表。网络命中只在对应作用域的那份热快照存活期间有效。
class SnapshotRuleMatches {
  private prefixes = new WeakMap<object, { miss: boolean; fields?: ReadonlySet<string> }>();
  remember(snapshot: object, miss: boolean, fields?: ReadonlySet<string>) {
    this.prefixes.set(snapshot, { miss, fields });
  }
  prefix(snapshot: object) {
    return this.prefixes.get(snapshot);
  }
  private readonly entries = new Map<
    string,
    {
      rules: DouYinVideoFilterRule[];
      store?: AwemeStore;
      snapshot?: ReturnType<AwemeStore["getHotSnapshot"]>;
    }
  >();

  set(id: string, rules: DouYinVideoFilterRule[], store?: AwemeStore) {
    this.entries.set(id, { rules, store, snapshot: store?.getHotSnapshot(id) });
  }

  get(id: string) {
    const entry = this.entries.get(id);
    if (entry?.store && (!entry.snapshot || entry.store.getHotSnapshot(id) !== entry.snapshot)) {
      this.entries.delete(id);
      return undefined;
    }
    return entry?.rules;
  }

  has(id: string) {
    return this.get(id) != null;
  }
  keys() {
    return Array.from(this.entries.keys()).filter((id) => this.has(id));
  }
  size() {
    return this.keys().length;
  }
  delete(id: string) {
    return this.entries.delete(id);
  }
  clear() {
    this.entries.clear();
    this.prefixes = new WeakMap();
  }
}

// 规则替换和完整重置会撤销旧求值。单独清空诊断只隔离旧统计。
let workController = new AbortController();

function abortPendingWork() {
  const previous = workController;
  workController = new AbortController();
  previous.abort();
}

const selectionKey = (scope: DouYinVideoFilterRuleOptionScope | undefined, enabledOnly: boolean) =>
  `${enabledOnly ? "enabled" : "all"}:${scope ?? "*"}`;

export const DouYinVideoFilterState = {
  get resetSignal() {
    return workController.signal;
  },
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
  isFilterAwemeInfoListWithOnlyShowFilteredVideo: new SnapshotRuleMatches(),
  /**
   * 网络接口的视频信息兼容视图（由 `douYinAwemeStore` 直接支撑，不再重复缓存）
   */
  networkAwemeInfoMap: createAwemeStoreLegacyAdapter(douYinAwemeStore),
  __videoFilterRuleStorage: null as null | FilterRuleRepository,
  __filterBase: null as null | DouYinVideoFilterBase,
  __filterRuleVersion: 0,
  __stopRuleListener: undefined as (() => void) | undefined,
  get ruleVersion(): number {
    return this.__filterRuleVersion;
  },
  invalidateRules(changedIds: string[] = [], retained?: ReadonlySet<string>) {
    this.__filterRuleVersion++;
    this.__filterRuleCache = null;
    this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.clear();
    this.__filterBase?.invalidatePlans(changedIds, retained);
  },
  __filterRuleCache: null as null | {
    version: number;
    sortedRules: DouYinVideoFilterRule[];
    filteredRulesByCacheKey: Map<string, DouYinVideoFilterRule[]>;
  },
  get videoFilterRuleStorage() {
    if (this.__videoFilterRuleStorage == null) {
      this.__videoFilterRuleStorage = new FilterRuleRepository({
        onRulesChanged: (ids, retained) => {
          this.invalidateRules(ids, retained);
          // 先发布新版本与计划失效，再通知旧规则，中止回调可能马上开始下一批求值。
          abortPendingWork();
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
  ensureDynamicValues() {
    this.__stopRuleListener ??= this.videoFilterRuleStorage.listenForChanges();
    if (this.enable == null) {
      this.enable = Panel.getDynamicValue(DOUYIN_VIDEO_FILTER_ENABLE_KEY);
    }
    if (this.onlyShowFilteredVideo == null) {
      this.onlyShowFilteredVideo = Panel.getDynamicValue(DouYinVideoFilterSettingRegistry.onlyShowFilteredVideo.key);
    }
  },
  destroyDynamicValues() {
    if (this.__stopRuleListener) {
      this.__stopRuleListener();
      this.__stopRuleListener = undefined;
      this.invalidateRules();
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
    douYinAwemeStore.recordNetworkAweme(info.awemeInfo, {
      awemeId,
    });
  },
  recordOnlyShowFilteredRule(
    awemeId: string,
    rule: DouYinVideoFilterRule | null,
    maxLength: number = DEFAULT_HOT_AWEME_CACHE_MAX,
    store?: AwemeStore,
    fields?: ReadonlySet<string>
  ) {
    const snapshot = store?.getHotSnapshot(awemeId);
    if (snapshot) this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.remember(snapshot, !rule, fields);
    if (!rule) {
      this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.delete(awemeId);
      return;
    }
    const existing = this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.get(awemeId);
    const nextList = existing ? [...existing] : [];
    const existingIndex = nextList.findIndex((item) => item.uuid === rule.uuid);
    if (existingIndex === -1) {
      nextList.push(rule);
    } else {
      nextList[existingIndex] = rule;
    }
    // Refresh insertion order so trim evicts the oldest awemeIds first.
    if (existing) {
      this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.delete(awemeId);
    }
    this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.set(awemeId, nextList, store);
    this.trimOnlyShowFilteredMap(maxLength);
  },
  trimOnlyShowFilteredMap(maxLength: number): number {
    const normalizedLimit = Math.max(0, Math.floor(maxLength));
    const keys = this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.keys();
    const overflow = keys.length - normalizedLimit;
    if (overflow <= 0) {
      return 0;
    }
    for (let index = 0; index < overflow; index++) {
      this.isFilterAwemeInfoListWithOnlyShowFilteredVideo.delete(keys[index]);
    }
    return overflow;
  },
  trimNetworkAwemeInfoMap(maxLength: number): number {
    this.trimOnlyShowFilteredMap(maxLength);
    return douYinAwemeStore.trim(maxLength, DEFAULT_HOT_AWEME_CACHE_MAX).hotRemoved;
  },
  resetDiagnosticsAndCaches(options?: { clearSharedStore?: boolean }) {
    this.invalidateRules();
    this.__filterBase?.clearRuleDiagnostics();
    if (options?.clearSharedStore) {
      douYinAwemeStore.clearAll();
      abortPendingWork();
    }
  },
  /**
   * 获取按版本与作用域缓存的编译后规则计划（单次响应 O(1) 获取，避免逐视频 fingerprint）。
   */
  getCompiledPlan(
    scopeName?: DouYinVideoFilterRuleOptionScope,
    useEnableRule: boolean = true
  ): CompiledRulePlan | null {
    const rules = this.getFilterRules(scopeName, useEnableRule);
    if (!rules.length) {
      return null;
    }
    const ruleCacheKey = selectionKey(scopeName, useEnableRule);
    return this.filterBase.compileRulePlan(rules, `v${this.__filterRuleVersion}:${ruleCacheKey}`);
  },
  /**
   * 获取过滤规则（启用状态）
   * @param scopeName 作用域 不传入的话就是全部规则
   * @param [useEnableRule=true] 是否使用启用状态的规则，true：启用状态的规则，false：所有规则
   */
  getFilterRules(scopeName?: DouYinVideoFilterRuleOptionScope, useEnableRule: boolean = true) {
    const scopeKey = scopeName ?? "*";
    const rules = DouYinPerformance.measure(`filter.rules.${scopeKey}`, () => {
      if (!this.enable?.value) {
        return [];
      }
      let ruleCache = this.__filterRuleCache;
      if (!ruleCache || ruleCache.version !== this.__filterRuleVersion) {
        const videoFilterRules = this.videoFilterRuleStorage.getAllRule();
        // Sort rules by execution cost (boolean -> number -> equals/includes -> regexp -> function),
        // checking both primary and dynamic conditions via `isFunctionHandlerRule`.
        const sortedRules = [...videoFilterRules].sort((a, b) => getFilterRuleCostRank(a) - getFilterRuleCostRank(b));
        ruleCache = {
          version: this.__filterRuleVersion,
          sortedRules,
          filteredRulesByCacheKey: new Map(),
        };
        this.__filterRuleCache = ruleCache;
      }
      const videoFilterRules = ruleCache.sortedRules;
      const ruleCacheKey = selectionKey(scopeName, useEnableRule);
      const cachedRules = ruleCache.filteredRulesByCacheKey.get(ruleCacheKey);
      if (cachedRules) {
        return cachedRules;
      }
      const filteredRules = videoFilterRules.filter(
        (rule) =>
          (!useEnableRule || rule.enable) &&
          (scopeName === undefined || rule.data.scope.includes("all") || rule.data.scope.includes(scopeName))
      );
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
  // 共享仓库由 AwemeStore 自己的重置回调清空。
  DouYinVideoFilterState.resetDiagnosticsAndCaches();
  abortPendingWork();
});
