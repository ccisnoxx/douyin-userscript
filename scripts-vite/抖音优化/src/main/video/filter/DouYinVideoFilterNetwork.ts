/**
 * Network response hook boundary for the video filter feature.
 *
 * All five Douyin feed/search/detail payload shapes run through a single
 * adapter-driven pipeline with in-place write-pointer compaction so filter
 * semantics, caching, and performance metrics stay unified.
 */
import { log, utils } from "@/env";
import { DouYinNetWorkHook } from "@/hook/DouYinNetWorkHook";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { CommonUtil } from "@components/utils/CommonUtil";
import type { UtilsAjaxHookRequestOptions } from "@components/types/compat";
import type { DouYinVideoAwemeInfoWithNetWork, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilterBase } from "./DouYinVideoFilterBase";
import { DouYinVideoFilterState } from "./DouYinVideoFilterState";
import {
  AwemeStore,
  DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP,
  DEFAULT_COLD_AWEME_CACHE_MAX_MOBILE,
  DEFAULT_HOT_AWEME_CACHE_MAX,
  douYinAwemeStore,
} from "../aweme/AwemeStore";
import {
  createFilterBatchPerfMetrics,
  flushFilterBatchPerfMetrics,
  type CompiledRulePlan,
  type FilterBatchPerfMetrics,
} from "./FilterRuleEngine";
import type {
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleOptionScope,
  FilterResponseProcessResult,
} from "./DouYinVideoFilterTypes";

export type FilterResponseEntrySpec =
  | { kind: "aweme"; aweme: DouYinVideoAwemeInfoWithNetWork }
  | { kind: "mix"; mixItems: DouYinVideoAwemeInfoWithNetWork[] }
  | { kind: "skip" };

export interface FilterResponseAdapter<TData = any, TEntry = any> {
  readonly id: string;
  readonly mutateResponse: boolean;
  getEntries(data: TData): TEntry[] | null;
  inspectEntry(entry: TEntry, scopeName: DouYinVideoFilterRuleOptionScope): FilterResponseEntrySpec;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> => {
  return typeof value === "object" && value != null && typeof Reflect.get(value, "then") === "function";
};

const isObjectRecord = (value: unknown): value is Record<string, any> => {
  return typeof value === "object" && value != null && !Array.isArray(value);
};

/**
 * 类型1：顶层 `aweme_list: Aweme[]`（推荐/主页/合集/相关/v2精选）
 */
const awemeListAdapter: FilterResponseAdapter = {
  id: "xhr_hook_callback_1",
  mutateResponse: true,
  getEntries(data) {
    return Array.isArray(data?.aweme_list) ? data.aweme_list : null;
  },
  inspectEntry(entry) {
    if (!isObjectRecord(entry)) {
      return { kind: "skip" };
    }
    return { kind: "aweme", aweme: entry as DouYinVideoAwemeInfoWithNetWork };
  },
};

/**
 * 类型2：顶层 `data: Array<{ aweme?, cell_room? }>`（关注/朋友）
 * 规则计算使用浅拷贝合并 `cell_room`，不污染原始响应对象。
 */
const followDataAdapter: FilterResponseAdapter = {
  id: "xhr_hook_callback_2",
  mutateResponse: true,
  getEntries(data) {
    return Array.isArray(data?.data) ? data.data : null;
  },
  inspectEntry(entry) {
    if (!isObjectRecord(entry)) {
      return { kind: "skip" };
    }
    const rawAweme = isObjectRecord(entry["aweme"]) ? entry["aweme"] : null;
    const rawCellRoom = isObjectRecord(entry["cell_room"]) ? entry["cell_room"] : null;
    if (!rawAweme && !rawCellRoom) {
      return { kind: "skip" };
    }
    const aweme = rawCellRoom
      ? ({ ...(rawAweme ?? {}), cell_room: rawCellRoom } as DouYinVideoAwemeInfoWithNetWork)
      : (rawAweme as DouYinVideoAwemeInfoWithNetWork);
    return { kind: "aweme", aweme };
  },
};

/**
 * 类型3：顶层 `cards: Array<{ aweme: string }>`（v1 精选）
 */
const moduleCardsAdapter: FilterResponseAdapter = {
  id: "xhr_hook_callback_3",
  mutateResponse: true,
  getEntries(data) {
    return Array.isArray(data?.cards) ? data.cards : null;
  },
  inspectEntry(entry, scopeName) {
    if (!isObjectRecord(entry)) {
      return { kind: "skip" };
    }
    const rawAwemeField = entry["aweme"];
    if (typeof rawAwemeField === "string") {
      if (rawAwemeField.trim() === "") {
        return { kind: "skip" };
      }
      const parsed = DouYinPerformance.measure(
        `filter.response.${scopeName}.jsonParse`,
        () => utils.toJSON(rawAwemeField),
        {
          nestedField: "cards.aweme",
        }
      );
      if (!isObjectRecord(parsed) || Object.keys(parsed).length === 0) {
        return { kind: "skip" };
      }
      return { kind: "aweme", aweme: parsed as DouYinVideoAwemeInfoWithNetWork };
    }
    if (isObjectRecord(rawAwemeField) && Object.keys(rawAwemeField).length > 0) {
      return { kind: "aweme", aweme: rawAwemeField as DouYinVideoAwemeInfoWithNetWork };
    }
    return { kind: "skip" };
  },
};

/**
 * 类型4：顶层 `data: Array<{ aweme_info?, aweme_mix_info?: { mix_items?: Aweme[] } }>`（搜索）
 */
const searchDataAdapter: FilterResponseAdapter = {
  id: "xhr_hook_callback_4",
  mutateResponse: true,
  getEntries(data) {
    return Array.isArray(data?.data) ? data.data : null;
  },
  inspectEntry(entry) {
    if (!isObjectRecord(entry)) {
      return { kind: "skip" };
    }
    const rawAwemeInfo = entry["aweme_info"];
    if (isObjectRecord(rawAwemeInfo)) {
      return { kind: "aweme", aweme: rawAwemeInfo as DouYinVideoAwemeInfoWithNetWork };
    }
    const rawMixInfo = entry["aweme_mix_info"];
    if (isObjectRecord(rawMixInfo) && Array.isArray(rawMixInfo["mix_items"])) {
      return { kind: "mix", mixItems: rawMixInfo["mix_items"] as DouYinVideoAwemeInfoWithNetWork[] };
    }
    return { kind: "skip" };
  },
};

/**
 * 类型5：顶层 `aweme_detail: Aweme`（单视频详情，仅评估与缓存，不移除也不重写响应）
 */
const awemeDetailAdapter: FilterResponseAdapter = {
  id: "xhr_hook_callback_5",
  mutateResponse: false,
  getEntries(data) {
    const detail = data?.["aweme_detail"];
    return isObjectRecord(detail) ? [detail] : null;
  },
  inspectEntry(entry) {
    return { kind: "aweme", aweme: entry as DouYinVideoAwemeInfoWithNetWork };
  },
};

export const FILTER_RESPONSE_ADAPTERS = {
  awemeList: awemeListAdapter,
  followData: followDataAdapter,
  moduleCards: moduleCardsAdapter,
  searchData: searchDataAdapter,
  awemeDetail: awemeDetailAdapter,
} as const;

type AjaxHookerLike = Pick<typeof DouYinNetWorkHook.ajaxHooker, "hook">;

export type NetworkAwemeConsumerNeed = "raw" | "stats" | "resources";

export const DEFAULT_RESPONSE_FILTER_BUDGET_MS = 250;

type NetworkAwemeConsumerRecord = {
  token: symbol;
  consumerId: string;
  generation: number;
  controller: AbortController;
  filterState?: typeof DouYinVideoFilterState;
  responseBudgetMs?: number;
  needs: ReadonlySet<NetworkAwemeConsumerNeed>;
};

type NetworkFilterEpoch = {
  generation: number;
  signal: AbortSignal;
  responseBudgetMs: number;
};

type NetworkAwemePipelineHost = {
  consumers: Map<symbol, NetworkAwemeConsumerRecord>;
  filterState: typeof DouYinVideoFilterState | null;
  filterGeneration: number;
  filterAbortController: AbortController | null;
  responseBudgetMs: number;
  readonly awemeStore: AwemeStore;
  hookResult: { remove: () => void } | null;
};

type FilterResponseRoute = {
  scopeName: DouYinVideoFilterRuleOptionScope;
  pathPrefixes: string[];
  adapter: FilterResponseAdapter;
};

const RESPONSE_ROUTE_LIST: FilterResponseRoute[] = [
  {
    scopeName: "xhr-tab",
    pathPrefixes: ["/aweme/v1/web/tab/feed"],
    adapter: awemeListAdapter,
  },
  {
    scopeName: "xhr-userHome",
    pathPrefixes: ["/aweme/v1/web/aweme/post/"],
    adapter: awemeListAdapter,
  },
  {
    scopeName: "xhr-mix",
    pathPrefixes: ["/aweme/v1/web/mix/aweme/"],
    adapter: awemeListAdapter,
  },
  {
    scopeName: "xhr-related",
    pathPrefixes: ["/aweme/v1/web/aweme/related/"],
    adapter: awemeListAdapter,
  },
  {
    scopeName: "xhr-follow",
    pathPrefixes: ["/aweme/v1/web/follow/feed"],
    adapter: followDataAdapter,
  },
  {
    scopeName: "xhr-familiar",
    pathPrefixes: ["/aweme/v1/web/familiar/feed"],
    adapter: followDataAdapter,
  },
  {
    scopeName: "xhr-module",
    pathPrefixes: ["/aweme/v1/web/module/feed"],
    adapter: moduleCardsAdapter,
  },
  {
    scopeName: "xhr-module",
    pathPrefixes: ["/aweme/v2/web/module/feed"],
    adapter: awemeListAdapter,
  },
  {
    scopeName: "xhr-search",
    pathPrefixes: ["/aweme/v1/web/general/search/single/", "/aweme/v1/web/search/item/"],
    adapter: searchDataAdapter,
  },
  {
    scopeName: "xhr-video",
    pathPrefixes: ["/aweme/v1/web/aweme/detail/"],
    adapter: awemeDetailAdapter,
  },
];

const pipelineHostsByHooker = new WeakMap<AjaxHookerLike, NetworkAwemePipelineHost>();

const getNetworkAwemeInfoMaxLength = () =>
  window.innerWidth > 768 ? DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP : DEFAULT_COLD_AWEME_CACHE_MAX_MOBILE;

const createPipelineRunner = (host: NetworkAwemePipelineHost) => {
  type NetworkAwemeInfoBatch = {
    recordedCount: number;
  };
  const createNetworkAwemeInfoBatch = (): NetworkAwemeInfoBatch => ({
    recordedCount: 0,
  });
  const hasRawConsumer = () => {
    for (const record of host.consumers.values()) {
      if (record.needs.has("raw") || record.needs.has("resources")) {
        return true;
      }
    }
    return false;
  };
  const flushNetworkAwemeInfoBatch = (batch: NetworkAwemeInfoBatch) => {
    if (batch.recordedCount === 0) {
      return;
    }
    const maxLength = getNetworkAwemeInfoMaxLength();
    host.awemeStore.trim(maxLength, DEFAULT_HOT_AWEME_CACHE_MAX);
    DouYinPerformance.gauge("filter.cache.networkAwemeInfoMap.size", host.awemeStore.coldSize, {
      maxLength,
      hotSize: host.awemeStore.hotSize,
      recordedCount: batch.recordedCount,
    });
  };
  /** 获取接口信息后的回调 */
  const checkFilterCallBack = (
    filterState: typeof DouYinVideoFilterState,
    rawAweme: DouYinVideoAwemeInfoWithNetWork,
    awemeFilterInfoResult: Awaited<ReturnType<typeof DouYinVideoFilterBase.prototype.checkAwemeInfoIsFilter<false>>>,
    batch: NetworkAwemeInfoBatch
  ) => {
    // 当命中过滤规则，如果开启了仅显示被过滤的视频，则修改isFilter值
    // 并添加记录
    if (Boolean(filterState.onlyShowFilteredVideo?.value)) {
      // 这时候需要过滤掉非命中规则的视频
      awemeFilterInfoResult.isFilter = !awemeFilterInfoResult.isFilter;
      // 添加过滤信息记录
      if (
        typeof awemeFilterInfoResult.transformAwemeInfo.awemeId === "string" &&
        awemeFilterInfoResult.matchedFilterRule
      ) {
        filterState.recordOnlyShowFilteredRule(
          awemeFilterInfoResult.transformAwemeInfo.awemeId,
          awemeFilterInfoResult.matchedFilterRule
        );
      }
    }
    // 单一真相写入独立 AwemeStore（热/冷两级缓存，资源投影惰性物化；旧 networkAwemeInfoMap 已改为只读适配器）
    const awemeId = awemeFilterInfoResult.transformAwemeInfo.awemeId ?? rawAweme?.aweme_id;
    if (typeof awemeId === "string" && awemeId) {
      host.awemeStore.recordNetworkAweme(rawAweme, {
        awemeId,
        fullConversion: awemeFilterInfoResult.isFullProjection
          ? (awemeFilterInfoResult.transformAwemeInfo as DouYinVideoConversionInfo)
          : undefined,
        recordMode: hasRawConsumer() ? "hot" : "cold",
      });
      batch.recordedCount++;
    }
  };
  const parseResponseData = (scopeName: DouYinVideoFilterRuleOptionScope, response: { responseText: string }) => {
    return DouYinPerformance.measure(
      `filter.response.${scopeName}.jsonParse`,
      () => utils.toJSON(response.responseText),
      {
        responseLength: typeof response.responseText === "string" ? response.responseText.length : 0,
      }
    );
  };
  const stringifyResponseData = (scopeName: DouYinVideoFilterRuleOptionScope, data: unknown) => {
    return DouYinPerformance.measure(`filter.response.${scopeName}.jsonStringify`, () => JSON.stringify(data));
  };
  const writeResponseDataIfChanged = (
    scopeName: DouYinVideoFilterRuleOptionScope,
    response: { responseText: string },
    data: unknown,
    changed: boolean
  ) => {
    if (changed) {
      response.responseText = stringifyResponseData(scopeName, data);
    }
  };
  const getSafeResponseMeta = (scopeName: DouYinVideoFilterRuleOptionScope, finalUrl: string | undefined) => {
    // Performance snapshots are copied from DevTools, so response URLs
    // are reduced to origin/pathname and never include Douyin query tokens.
    if (typeof finalUrl !== "string") {
      return {
        scopeName,
        responseUrlAvailable: false,
      };
    }
    try {
      const urlInst = new URL(CommonUtil.fixUrl(finalUrl));
      return {
        scopeName,
        responseOrigin: urlInst.origin,
        responsePathname: urlInst.pathname,
      };
    } catch {
      return {
        scopeName,
        responseUrlParseError: true,
      };
    }
  };
  const recordFilterResponseResult = (
    scopeName: DouYinVideoFilterRuleOptionScope,
    result: FilterResponseProcessResult
  ) => {
    DouYinPerformance.increment(`filter.response.${scopeName}.items`, result.count, {
      filtered: result.filter,
    });
    DouYinPerformance.increment(`filter.response.${scopeName}.filtered`, result.filter, {
      count: result.count,
    });
  };
  const finalizeResponseBatch = (
    scopeName: DouYinVideoFilterRuleOptionScope,
    response: { responseText: string },
    data: unknown,
    batch: NetworkAwemeInfoBatch,
    filterInfo: FilterResponseProcessResult,
    batchPerfMetrics: FilterBatchPerfMetrics | undefined,
    logPrefix?: string,
    shouldWriteResponse: boolean = true
  ) => {
    flushFilterBatchPerfMetrics(batchPerfMetrics);
    if (logPrefix && filterInfo.filter) {
      log.info(`${logPrefix} ${scopeName}: 本次请求共计${filterInfo.count}个视频，成功过滤${filterInfo.filter}个`);
    }
    flushNetworkAwemeInfoBatch(batch);
    recordFilterResponseResult(scopeName, filterInfo);
    if (shouldWriteResponse) {
      writeResponseDataIfChanged(scopeName, response, data, filterInfo.filter > 0);
    }
  };

  /**
   * 仅采集模式：过滤关闭或当前作用域无启用规则时，仍为下载器/完整计数/解析按钮填充 AwemeStore，不修改响应体。
   */
  const collectEntriesToAwemeStore = (
    adapter: FilterResponseAdapter,
    scopeName: DouYinVideoFilterRuleOptionScope,
    entries: any[]
  ) => {
    const batch = createNetworkAwemeInfoBatch();
    const recordMode = hasRawConsumer() ? "hot" : "cold";
    for (let index = 0; index < entries.length; index++) {
      const spec = adapter.inspectEntry(entries[index], scopeName);
      if (spec.kind === "aweme") {
        if (host.awemeStore.recordNetworkAweme(spec.aweme, { recordMode })) {
          batch.recordedCount++;
        }
      } else if (spec.kind === "mix") {
        for (let mixIndex = 0; mixIndex < spec.mixItems.length; mixIndex++) {
          const mixItem = spec.mixItems[mixIndex];
          if (isObjectRecord(mixItem) && host.awemeStore.recordNetworkAweme(mixItem, { recordMode })) {
            batch.recordedCount++;
          }
        }
      }
    }
    flushNetworkAwemeInfoBatch(batch);
  };

  const getActiveFilterEpoch = (): NetworkFilterEpoch | null => {
    if (!host.filterState || !host.filterAbortController || host.filterAbortController.signal.aborted) {
      return null;
    }
    return {
      generation: host.filterGeneration,
      signal: host.filterAbortController.signal,
      responseBudgetMs: host.responseBudgetMs,
    };
  };

  const isFilterEpochStale = (epoch: NetworkFilterEpoch): boolean => {
    return epoch.signal.aborted || epoch.generation !== host.filterGeneration || host.filterState == null;
  };

  const processAdapterResponse = (
    filterState: typeof DouYinVideoFilterState,
    adapter: FilterResponseAdapter,
    scopeName: DouYinVideoFilterRuleOptionScope,
    response: { responseText: string },
    data: unknown,
    entries: any[],
    filterRules: DouYinVideoFilterRule[],
    compiledPlan: CompiledRulePlan,
    epoch: NetworkFilterEpoch
  ): void | Promise<void> => {
    const filterBase = filterState.filterBase;
    const batch = createNetworkAwemeInfoBatch();
    const filterInfo: FilterResponseProcessResult = {
      filter: 0,
      count: 0,
    };
    const batchPerfMetrics = DouYinPerformance.isEnabled()
      ? createFilterBatchPerfMetrics(scopeName, filterRules.length, entries.length)
      : undefined;
    const hasAsyncRules = compiledPlan.hasAsyncHandler;
    const logPrefix = adapter.mutateResponse ? adapter.id : undefined;

    if (!hasAsyncRules) {
      DouYinPerformance.measure(
        `filter.response.${scopeName}.awemeLoop`,
        () => {
          let write = 0;
          for (let read = 0; read < entries.length; read++) {
            const entry = entries[read];
            const spec = adapter.inspectEntry(entry, scopeName);
            let removeEntry = false;
            if (spec.kind === "aweme") {
              filterInfo.count++;
              const filterResult = filterBase.evaluateAwemeWithPlanSync(
                compiledPlan,
                spec.aweme,
                "network",
                false,
                scopeName,
                batchPerfMetrics
              );
              checkFilterCallBack(filterState, spec.aweme, filterResult, batch);
              if (filterResult.isFilter) {
                filterInfo.filter++;
                filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, spec.aweme);
                removeEntry = adapter.mutateResponse;
              }
            } else if (spec.kind === "mix") {
              const mixItems = spec.mixItems;
              let mixWrite = 0;
              let mixFilteredCount = 0;
              for (let mixRead = 0; mixRead < mixItems.length; mixRead++) {
                const mixItem = mixItems[mixRead];
                if (!isObjectRecord(mixItem)) {
                  mixItems[mixWrite++] = mixItem;
                  continue;
                }
                filterInfo.count++;
                const filterResult = filterBase.evaluateAwemeWithPlanSync(
                  compiledPlan,
                  mixItem,
                  "network",
                  false,
                  scopeName,
                  batchPerfMetrics
                );
                checkFilterCallBack(filterState, mixItem, filterResult, batch);
                if (filterResult.isFilter) {
                  mixFilteredCount++;
                  filterInfo.filter++;
                  filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, mixItem);
                } else {
                  mixItems[mixWrite++] = mixItem;
                }
              }
              if (adapter.mutateResponse) {
                mixItems.length = mixWrite;
                if (mixFilteredCount > 0 && mixItems.length === 0) {
                  removeEntry = true;
                }
              }
            }
            if (!removeEntry) {
              entries[write++] = entry;
            }
          }
          if (adapter.mutateResponse) {
            entries.length = write;
          }
        },
        () => ({
          count: filterInfo.count,
        })
      );
      finalizeResponseBatch(
        scopeName,
        response,
        data,
        batch,
        filterInfo,
        batchPerfMetrics,
        logPrefix,
        adapter.mutateResponse
      );
      return;
    }

    return (async () => {
      const budgetMs = epoch.responseBudgetMs;
      const deadlineMs = Number.isFinite(budgetMs) && budgetMs > 0 ? performance.now() + budgetMs : undefined;
      const isBudgetExceeded = () => deadlineMs !== undefined && performance.now() >= deadlineMs;
      let aborted = false;
      let budgetExceeded = false;

      // Buffer entry/mix mutations until async evaluation finishes without cancellation or budget exhaustion,
      // guaranteeing strict fail-open semantics and preventing partial mutation on consumer teardown.
      const keptEntries: any[] = [];
      const pendingMixCompactions: {
        mixItems: DouYinVideoAwemeInfoWithNetWork[];
        kept: DouYinVideoAwemeInfoWithNetWork[];
      }[] = [];

      await DouYinPerformance.measure(
        `filter.response.${scopeName}.awemeLoop`,
        async () => {
          for (let read = 0; read < entries.length; read++) {
            if (isFilterEpochStale(epoch)) {
              aborted = true;
              return;
            }
            if (isBudgetExceeded()) {
              budgetExceeded = true;
              return;
            }
            const entry = entries[read];
            const spec = adapter.inspectEntry(entry, scopeName);
            let removeEntry = false;
            if (spec.kind === "aweme") {
              filterInfo.count++;
              if (batchPerfMetrics) {
                batchPerfMetrics.itemAwaitCount++;
                batchPerfMetrics.awaitCount++;
              }
              const filterResult = await filterBase.evaluateAwemeWithPlan(
                compiledPlan,
                spec.aweme,
                "network",
                false,
                scopeName,
                batchPerfMetrics,
                {
                  signal: epoch.signal,
                  deadlineMs,
                }
              );
              if (isFilterEpochStale(epoch)) {
                aborted = true;
                return;
              }
              if (isBudgetExceeded()) {
                budgetExceeded = true;
                return;
              }
              checkFilterCallBack(filterState, spec.aweme, filterResult, batch);
              if (filterResult.isFilter) {
                filterInfo.filter++;
                filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, spec.aweme);
                removeEntry = adapter.mutateResponse;
              }
            } else if (spec.kind === "mix") {
              const mixItems = spec.mixItems;
              const keptMixItems: DouYinVideoAwemeInfoWithNetWork[] = [];
              let mixFilteredCount = 0;
              for (let mixRead = 0; mixRead < mixItems.length; mixRead++) {
                if (isFilterEpochStale(epoch)) {
                  aborted = true;
                  return;
                }
                if (isBudgetExceeded()) {
                  budgetExceeded = true;
                  return;
                }
                const mixItem = mixItems[mixRead];
                if (!isObjectRecord(mixItem)) {
                  keptMixItems.push(mixItem);
                  continue;
                }
                filterInfo.count++;
                if (batchPerfMetrics) {
                  batchPerfMetrics.itemAwaitCount++;
                  batchPerfMetrics.awaitCount++;
                }
                const filterResult = await filterBase.evaluateAwemeWithPlan(
                  compiledPlan,
                  mixItem,
                  "network",
                  false,
                  scopeName,
                  batchPerfMetrics,
                  {
                    signal: epoch.signal,
                    deadlineMs,
                  }
                );
                if (isFilterEpochStale(epoch)) {
                  aborted = true;
                  return;
                }
                if (isBudgetExceeded()) {
                  budgetExceeded = true;
                  return;
                }
                checkFilterCallBack(filterState, mixItem, filterResult, batch);
                if (filterResult.isFilter) {
                  mixFilteredCount++;
                  filterInfo.filter++;
                  filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, mixItem);
                } else {
                  keptMixItems.push(mixItem);
                }
              }
              if (adapter.mutateResponse) {
                pendingMixCompactions.push({ mixItems, kept: keptMixItems });
                if (mixFilteredCount > 0 && keptMixItems.length === 0) {
                  removeEntry = true;
                }
              }
            }
            if (!removeEntry) {
              keptEntries.push(entry);
            }
          }
        },
        () => ({
          count: filterInfo.count,
        })
      );

      if (aborted || isFilterEpochStale(epoch)) {
        DouYinPerformance.increment(`filter.response.${scopeName}.aborted`, 1, {
          processedCount: filterInfo.count,
          totalEntries: entries.length,
        });
        return;
      }

      if (budgetExceeded) {
        // Fail-open: preserve original response entries without rewriting responseText.
        flushFilterBatchPerfMetrics(batchPerfMetrics);
        flushNetworkAwemeInfoBatch(batch);
        DouYinPerformance.increment(`filter.response.${scopeName}.budgetExceeded`, 1, {
          budgetMs,
          processedCount: filterInfo.count,
          totalEntries: entries.length,
        });
        log.warn(`视频过滤器 ${scopeName}: 响应级过滤预算(${budgetMs}ms)已耗尽，fail-open 保留原始响应`, {
          processedCount: filterInfo.count,
          totalEntries: entries.length,
        });
        return;
      }

      if (adapter.mutateResponse) {
        for (let index = 0; index < pendingMixCompactions.length; index++) {
          const item = pendingMixCompactions[index];
          item.mixItems.length = 0;
          for (let keepIndex = 0; keepIndex < item.kept.length; keepIndex++) {
            item.mixItems.push(item.kept[keepIndex]);
          }
        }
        entries.length = 0;
        for (let index = 0; index < keptEntries.length; index++) {
          entries.push(keptEntries[index]);
        }
      }

      finalizeResponseBatch(
        scopeName,
        response,
        data,
        batch,
        filterInfo,
        batchPerfMetrics,
        logPrefix,
        adapter.mutateResponse
      );
    })();
  };

  const hasNonFilterConsumers = () => {
    for (const { consumerId } of host.consumers.values()) {
      if (consumerId !== "filter") {
        return true;
      }
    }
    return false;
  };

  return (
    adapter: FilterResponseAdapter,
    scopeName: DouYinVideoFilterRuleOptionScope,
    request: UtilsAjaxHookRequestOptions
  ) => {
    const originResponse = request.response;
    request.response = (response) => {
      const processResponse = () =>
        DouYinPerformance.measure(
          `filter.response.${scopeName}.total`,
          () => {
            const filterState = host.filterState;
            const filterEpoch = getActiveFilterEpoch();
            const filterRules = filterState && filterEpoch ? filterState.getFilterRules(scopeName) : [];
            const shouldCollectOnly = filterRules.length === 0 && hasNonFilterConsumers();
            if (!filterRules.length && !shouldCollectOnly) {
              return;
            }
            const data = parseResponseData(scopeName, response);
            const entries = adapter.getEntries(data);
            if (!entries) {
              return;
            }
            if (filterState && filterEpoch && filterRules.length > 0) {
              const compiledPlan =
                typeof filterState.getCompiledPlan === "function"
                  ? filterState.getCompiledPlan(scopeName)
                  : filterState.filterBase.compileRulePlan(filterRules);
              if (compiledPlan) {
                return processAdapterResponse(
                  filterState,
                  adapter,
                  scopeName,
                  response,
                  data,
                  entries,
                  filterRules,
                  compiledPlan,
                  filterEpoch
                );
              }
            }
            collectEntriesToAwemeStore(adapter, scopeName, entries);
          },
          () => getSafeResponseMeta(scopeName, response.finalUrl)
        );

      if (typeof originResponse === "function") {
        const originResult = originResponse(response) as unknown;
        if (isThenable(originResult)) {
          return originResult.then(() => processResponse()) as unknown as void;
        }
      }
      return processResponse() as unknown as void;
    };
  };
};

const resolveDefaultConsumerNeeds = (
  consumerId: string,
  explicitNeeds?: readonly NetworkAwemeConsumerNeed[]
): ReadonlySet<NetworkAwemeConsumerNeed> => {
  if (explicitNeeds && explicitNeeds.length > 0) {
    return new Set(explicitNeeds);
  }
  if (consumerId === "counts") {
    return new Set<NetworkAwemeConsumerNeed>(["stats"]);
  }
  if (consumerId === "downloader" || consumerId === "parseButton") {
    return new Set<NetworkAwemeConsumerNeed>(["raw", "resources"]);
  }
  return new Set<NetworkAwemeConsumerNeed>(["raw"]);
};

/**
 * 注册共享网络 Aweme 采集/过滤消费者（按引用计数复用单一 ajaxHooker 钩子，避免重复 JSON.parse）。
 *
 * Host 创建后固定绑定其 `awemeStore`，后续同 hooker 上注册不同 `awemeStore` 时直接抛错，
 * 避免静默篡改其他消费者的数据去向。
 */
export function registerNetworkAwemeConsumer(
  consumerId: string,
  options?: {
    filterState?: typeof DouYinVideoFilterState;
    awemeStore?: AwemeStore;
    ajaxHooker?: AjaxHookerLike;
    needs?: readonly NetworkAwemeConsumerNeed[];
    responseBudgetMs?: number;
  }
) {
  const ajaxHooker = options?.ajaxHooker ?? DouYinNetWorkHook.ajaxHooker;
  let host = pipelineHostsByHooker.get(ajaxHooker);
  if (!host) {
    host = {
      consumers: new Map<symbol, NetworkAwemeConsumerRecord>(),
      filterState: null,
      filterGeneration: 0,
      filterAbortController: null,
      responseBudgetMs: options?.responseBudgetMs ?? DEFAULT_RESPONSE_FILTER_BUDGET_MS,
      awemeStore: options?.awemeStore ?? douYinAwemeStore,
      hookResult: null,
    };
    const registerAdapterResponse = createPipelineRunner(host);
    host.hookResult = ajaxHooker.hook((request) => {
      if (host!.consumers.size === 0) {
        return;
      }
      let urlInst: URL;
      try {
        urlInst = new URL(CommonUtil.fixUrl(request.url));
      } catch {
        return;
      }
      const responseRoute = RESPONSE_ROUTE_LIST.find((route) =>
        route.pathPrefixes.some((pathPrefix) => urlInst.pathname.startsWith(pathPrefix))
      );
      if (!responseRoute) {
        return;
      }
      registerAdapterResponse(responseRoute.adapter, responseRoute.scopeName, request);
    });
    pipelineHostsByHooker.set(ajaxHooker, host);
  } else if (options?.awemeStore && options.awemeStore !== host.awemeStore) {
    throw new Error(`NetworkAwemePipelineHost already bound to a different AwemeStore (consumer: ${consumerId})`);
  }

  const consumerController = new AbortController();
  const token = Symbol(consumerId);
  const nextGeneration = ++host.filterGeneration;
  if (options?.filterState) {
    if (host.filterAbortController && !host.filterAbortController.signal.aborted) {
      host.filterAbortController.abort();
    }
    host.filterState = options.filterState;
    host.filterAbortController = consumerController;
    if (options.responseBudgetMs !== undefined) {
      host.responseBudgetMs = options.responseBudgetMs;
    }
  }
  host.consumers.set(token, {
    token,
    consumerId,
    generation: nextGeneration,
    controller: consumerController,
    filterState: options?.filterState,
    responseBudgetMs: options?.responseBudgetMs,
    needs: resolveDefaultConsumerNeeds(consumerId, options?.needs),
  });

  let cleaned = false;
  return () => {
    if (cleaned) {
      return;
    }
    cleaned = true;
    const removedRecord = host!.consumers.get(token);
    host!.consumers.delete(token);
    if (!consumerController.signal.aborted) {
      consumerController.abort();
    }
    if (consumerId === "filter" || removedRecord?.filterState) {
      host!.filterGeneration++;
      if (host!.filterAbortController && !host!.filterAbortController.signal.aborted) {
        host!.filterAbortController.abort();
      }
      let nextFilterRecord: NetworkAwemeConsumerRecord | null = null;
      host!.consumers.forEach((record) => {
        if ((record.consumerId === "filter" || record.filterState) && record.filterState) {
          nextFilterRecord = record;
        }
      });
      if (nextFilterRecord) {
        host!.filterState = (nextFilterRecord as NetworkAwemeConsumerRecord).filterState!;
        host!.filterAbortController = (nextFilterRecord as NetworkAwemeConsumerRecord).controller;
        host!.responseBudgetMs =
          (nextFilterRecord as NetworkAwemeConsumerRecord).responseBudgetMs ?? DEFAULT_RESPONSE_FILTER_BUDGET_MS;
      } else {
        host!.filterState = null;
        host!.filterAbortController = null;
        host!.responseBudgetMs = DEFAULT_RESPONSE_FILTER_BUDGET_MS;
      }
    }
    if (host!.consumers.size === 0) {
      host!.hookResult?.remove();
      host!.hookResult = null;
      pipelineHostsByHooker.delete(ajaxHooker);
    }
  };
}

export function registerVideoFilterNetworkHook(
  state: typeof DouYinVideoFilterState = DouYinVideoFilterState,
  ajaxHooker: AjaxHookerLike = DouYinNetWorkHook.ajaxHooker,
  awemeStore: AwemeStore = douYinAwemeStore,
  options?: { responseBudgetMs?: number }
) {
  return registerNetworkAwemeConsumer("filter", {
    filterState: state,
    ajaxHooker,
    awemeStore,
    responseBudgetMs: options?.responseBudgetMs,
  });
}
