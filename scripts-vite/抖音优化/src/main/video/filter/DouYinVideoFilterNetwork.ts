/**
 * Network response hook boundary for the video filter feature.
 *
 * All five Douyin feed/search/detail payload shapes run through a single
 * adapter-driven pipeline with in-place write-pointer compaction so filter
 * semantics, caching, and performance metrics stay unified.
 */
import { awemeBody, awemeResponseStages } from "@/hook/AwemeResponse";
import { hookFetchBody } from "./FetchResponseBody";
import { isThenable } from "@/utils/isThenable";
import { log, utils } from "@/env";
import { DouYinNetWorkHook } from "@/hook/DouYinNetWorkHook";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { CommonUtil } from "@components/utils/CommonUtil";
import type { DouYinVideoAwemeInfoWithNetWork, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilterBase } from "./DouYinVideoFilterBase";
import { DouYinVideoFilterState } from "./DouYinVideoFilterState";
import {
  AwemeStore,
  type AwemeResponse,
  DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP,
  DEFAULT_COLD_AWEME_CACHE_MAX_MOBILE,
  DEFAULT_HOT_AWEME_CACHE_MAX,
  douYinAwemeStore,
} from "../aweme/AwemeStore";
import {
  createFilterBatchPerfMetrics,
  flushFilterBatchPerfMetrics,
  type CompiledRulePlan,
  type FilterRuleExecOptions,
} from "./FilterRuleEngine";
import type { DouYinVideoFilterRuleOptionScope, FilterResponseProcessResult } from "./DouYinVideoFilterTypes";

import {
  FILTER_RESPONSE_ADAPTERS,
  isObjectRecord,
  RESPONSE_ROUTE_LIST,
  type FilterResponseAdapter,
  type FilterResponseEntrySpec,
} from "./FilterResponseAdapters";
import { NetworkAwemeConsumers, type NetworkAwemeConsumerNeed, type NetworkFilterEpoch } from "./NetworkAwemeConsumers";
export {
  FILTER_RESPONSE_ADAPTERS,
  type FilterResponseAdapter,
  type FilterResponseEntrySpec,
} from "./FilterResponseAdapters";
export { DEFAULT_RESPONSE_FILTER_BUDGET_MS, type NetworkAwemeConsumerNeed } from "./NetworkAwemeConsumers";

type AjaxHookerLike = Pick<typeof DouYinNetWorkHook.ajaxHooker, "hook">;

type NetworkAwemePipelineHost = {
  consumers: NetworkAwemeConsumers;
  readonly awemeStore: AwemeStore;
  readonly lifetime: AbortController;
  hookResult: { remove: () => void } | null;
  stopFetchBody?: () => void;
};

const pipelineHostsByHooker = new WeakMap<AjaxHookerLike, NetworkAwemePipelineHost>();

const getNetworkAwemeInfoMaxLength = () =>
  window.innerWidth > 768 ? DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP : DEFAULT_COLD_AWEME_CACHE_MAX_MOBILE;

type FilterResult = Awaited<ReturnType<typeof DouYinVideoFilterBase.prototype.checkAwemeInfoIsFilter<false>>>;

function* iterateAwemes(specs: FilterResponseEntrySpec[]) {
  for (const spec of specs) {
    if (spec.kind === "aweme") yield spec.aweme;
    if (spec.kind === "mix") for (const item of spec.mixItems) if (isObjectRecord(item)) yield item;
  }
}

/** 与计算顺序一致，保留未知条目和原本为空的合集。 */
function compactEntries(
  entries: unknown[],
  specs: FilterResponseEntrySpec[],
  mutate: boolean,
  remove: (aweme: DouYinVideoAwemeInfoWithNetWork) => boolean
) {
  let write = 0;
  for (const [index, spec] of specs.entries()) {
    let drop = false;
    if (spec.kind === "aweme") drop = remove(spec.aweme);
    if (spec.kind === "mix") {
      const items = spec.mixItems;
      let kept = 0;
      for (const item of items) {
        if (isObjectRecord(item) && remove(item)) continue;
        if (mutate) items[kept++] = item;
      }
      if (mutate) {
        drop = items.length > 0 && kept === 0;
        items.length = kept;
      }
    }
    if (mutate && !drop) entries[write++] = entries[index];
  }
  if (mutate) entries.length = write;
}

const createPipelineRunner = (host: NetworkAwemePipelineHost) => {
  const finishCollection = (recordedCount: number) => {
    if (!recordedCount) return;
    const maxLength = getNetworkAwemeInfoMaxLength();
    host.awemeStore.trim(maxLength, DEFAULT_HOT_AWEME_CACHE_MAX);
    DouYinPerformance.gauge("filter.cache.networkAwemeInfoMap.size", host.awemeStore.coldSize, {
      maxLength,
      hotSize: host.awemeStore.hotSize,
      recordedCount,
    });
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
  const collect = (
    specs: FilterResponseEntrySpec[],
    transaction: AwemeResponse,
    scope: DouYinVideoFilterRuleOptionScope
  ) => {
    let recordedCount = 0;
    const recordMode = host.consumers.recordMode;
    for (const aweme of iterateAwemes(specs)) {
      if (host.awemeStore.recordNetworkAweme(aweme, { recordMode, response: transaction, scope })) recordedCount++;
    }
    finishCollection(recordedCount);
  };

  const processAdapterResponse = (
    onlyMatched: boolean,
    version: number | undefined,
    adapter: FilterResponseAdapter,
    scopeName: DouYinVideoFilterRuleOptionScope,
    writeText: ((text: string) => void) | undefined,
    data: unknown,
    entries: any[],
    compiledPlan: CompiledRulePlan,
    epoch: NetworkFilterEpoch,
    transaction: AwemeResponse,
    startedAt: number,
    streamSignal?: AbortSignal
  ): void | Promise<void> => {
    const filterState = epoch.state;
    const filterBase = filterState.filterBase;
    const diagnosticRevision = filterBase.diagnosticRevision;
    const budgetMs = epoch.responseBudgetMs;
    const deadlineMs =
      compiledPlan.hasAsyncHandler && Number.isFinite(budgetMs) && budgetMs > 0 ? startedAt + budgetMs : undefined;
    const budget = deadlineMs === undefined ? undefined : { expired: false };
    const expired = () => budget?.expired || (deadlineMs !== undefined && performance.now() >= deadlineMs);
    const specs: FilterResponseEntrySpec[] = [];
    // 卡片可能含嵌套 JSON，预算用尽时仅独立采集者需要解析余下条目。
    const inspectRemaining = (forCollection: boolean) => {
      while (specs.length < entries.length && (forCollection || !expired())) {
        specs.push(adapter.inspectEntry(entries[specs.length], scopeName));
      }
    };
    inspectRemaining(false);
    const results: FilterResult[] = [];
    // 同一顺序保存首命中之前实际观察的字段。完整函数可以读取全部补齐值。
    const prefixReads = onlyMatched ? new Array<ReadonlySet<string> | undefined>() : undefined;
    const batchPerfMetrics = DouYinPerformance.isEnabled()
      ? createFilterBatchPerfMetrics(scopeName, compiledPlan.sourceRules.length, entries.length)
      : undefined;
    const commit = () => {
      let recordedCount = 0;
      const recordMode = host.consumers.recordMode;
      let cursor = 0;
      let filtered = 0;
      compactEntries(entries, specs, adapter.mutateResponse, (aweme) => {
        const result = results[cursor++];
        const { matchedFilterRule, transformAwemeInfo } = result;
        const awemeId = transformAwemeInfo.awemeId ?? aweme.aweme_id;
        if (typeof awemeId === "string" && awemeId) {
          const accepted = host.awemeStore.recordNetworkAweme(aweme, {
            response: transaction,
            scope: scopeName,
            awemeId,
            recordMode,
            fullConversion: result.isFullProjection ? (transformAwemeInfo as DouYinVideoConversionInfo) : undefined,
          });
          if (accepted) {
            recordedCount++;
            if (onlyMatched) {
              filterState.recordOnlyShowFilteredRule(
                awemeId,
                matchedFilterRule,
                DEFAULT_HOT_AWEME_CACHE_MAX,
                host.awemeStore,
                prefixReads?.[cursor - 1]
              );
            }
          }
        }
        const remove = onlyMatched ? !result.isFilter : result.isFilter;
        if (adapter.mutateResponse && remove) {
          filtered++;
          if (matchedFilterRule) filterBase.sendDislikeVideo(matchedFilterRule, aweme);
        }
        return remove;
      });
      flushFilterBatchPerfMetrics(batchPerfMetrics);
      finishCollection(recordedCount);
      recordFilterResponseResult(scopeName, { count: results.length, filter: filtered });
      if (filtered) {
        log.info(`${adapter.id} ${scopeName}: 本次请求共计${results.length}个视频，成功过滤${filtered}个`);
        writeText?.(
          DouYinPerformance.measure(`filter.response.${scopeName}.jsonStringify`, () => JSON.stringify(data))
        );
      }
    };

    // 计算阶段不发布命中、缓存或列表变化。同步规则保持无 Promise 路径。
    const metric = `filter.response.${scopeName}.awemeLoop`;
    const info = () => ({ count: results.length });
    const discard = (collectCurrent = false) => {
      flushFilterBatchPerfMetrics(batchPerfMetrics);
      if (host.awemeStore.isResponseActive(transaction) && (collectCurrent || host.consumers.hasCollector)) {
        inspectRemaining(true);
        collect(specs, transaction, scopeName);
      }
    };
    let signal = epoch.controller.signal;
    if (compiledPlan.hasAsyncHandler) {
      const signals = [signal];
      if (filterState.resetSignal) signals.push(filterState.resetSignal);
      if (streamSignal) signals.push(streamSignal);
      if (signals.length > 1) signal = AbortSignal.any(signals);
    }
    const stale = () =>
      !host.awemeStore.isResponseActive(transaction) ||
      transaction.changedStats.size > 0 ||
      signal.aborted ||
      filterState.ruleVersion !== version;
    if (!compiledPlan.hasAsyncHandler) {
      try {
        DouYinPerformance.measure(
          metric,
          () => {
            for (const aweme of iterateAwemes(specs)) {
              const reads: FilterRuleExecOptions["reads"] = prefixReads ? new Set() : undefined;
              prefixReads?.push(reads);
              results.push(
                filterBase.evaluateAwemeWithPlanSync(
                  compiledPlan,
                  host.awemeStore.getRuleInput(aweme, transaction),
                  "network",
                  false,
                  scopeName,
                  batchPerfMetrics,
                  reads
                )
              );
            }
          },
          info
        );
      } catch (error) {
        discard();
        throw error;
      }
      if (stale()) return discard();
      return commit();
    }

    // 已适配的异步批次只需保留自身 ID 的写入冲突，同步快速路径不构造集合。
    // 预算中途耗尽时，独立采集仍会解析尾部，必须保留尚未看到的 ID 的保护。
    if (specs.length === entries.length) {
      const relevantIds = new Set<string>();
      for (const item of iterateAwemes(specs)) if (item.aweme_id) relevantIds.add(item.aweme_id);
      transaction.relevantIds = relevantIds;
      for (const id of transaction.superseded.keys()) if (!relevantIds.has(id)) transaction.superseded.delete(id);
    }
    return (async () => {
      let completed: boolean;
      try {
        completed = await DouYinPerformance.measure(
          metric,
          async () => {
            for (const aweme of iterateAwemes(specs)) {
              if (stale() || expired()) return false;
              if (batchPerfMetrics) {
                batchPerfMetrics.itemAwaitCount++;
                batchPerfMetrics.awaitCount++;
              }
              const reads: NonNullable<FilterRuleExecOptions["reads"]> = new Set();
              const result = await filterBase.evaluateAwemeWithPlan(
                compiledPlan,
                host.awemeStore.getRuleInput(aweme, transaction),
                "network",
                false,
                scopeName,
                batchPerfMetrics,
                { signal, deadlineMs, budget, reads, diagnosticRevision }
              );
              results.push(result);
              prefixReads?.push(
                result.isFullProjection ? undefined : reads.has("*") ? compiledPlan.requiredFields : reads
              );
              host.awemeStore.recordRuleReads(transaction, aweme.aweme_id, reads);
            }
            return true;
          },
          info
        );
      } catch (error) {
        discard();
        throw error;
      }
      // 跨 await 后统计可能恢复原值，但已经提前结束的遍历仍然缺少结果。
      if (!completed || stale() || expired()) {
        const reason = expired() ? "budgetExceeded" : "aborted";
        const meta = { budgetMs, processedCount: results.length, totalEntries: entries.length };
        DouYinPerformance.increment(`filter.response.${scopeName}.${reason}`, 1, meta);
        if (reason === "budgetExceeded")
          log.warn(`视频过滤器 ${scopeName}: 响应级过滤预算(${budgetMs}ms)已耗尽，保留原始响应`, meta);
        // 数据依赖改变只废弃判断。过滤器仍有效时整批采集，以免丢失新的统计增量。
        return discard(
          transaction.changedStats.size > 0 && !expired() && !signal.aborted && filterState.ruleVersion === version
        );
      }
      commit();
    })();
  };

  // 同一条搜索流的多个数据帧共享到达时的过滤归属，逐帧建立事务，不等待整条流结束。
  return (
    adapter: FilterResponseAdapter,
    scopeName: DouYinVideoFilterRuleOptionScope,
    finalUrl?: string,
    streamSignal?: AbortSignal
  ) => {
    const initial = host.consumers.filter;
    const activation = initial?.controller.signal;
    const version = initial?.state.ruleVersion;
    const onlyMatched = Boolean(initial?.state.onlyShowFilteredVideo?.value);
    const lifetime = streamSignal ? AbortSignal.any([host.lifetime.signal, streamSignal]) : host.lifetime.signal;
    return (readBody: () => { value: unknown; write?: (text: string) => void } | undefined, upstream?: () => unknown) =>
      host.awemeStore.processResponse((transaction) => {
        const processResponse = () =>
          DouYinPerformance.measure(
            `filter.response.${scopeName}.total`,
            () => {
              if (!host.awemeStore.isResponseActive(transaction)) return;
              const startedAt = performance.now();
              const filterEpoch = host.consumers.filter;
              const compiledPlan =
                filterEpoch && filterEpoch.controller.signal === activation && filterEpoch.state.ruleVersion === version
                  ? filterEpoch.state.getCompiledPlan(scopeName)
                  : null;
              if (!compiledPlan && !host.consumers.hasCollector) return;
              const body = readBody();
              if (!body) return;
              const { value } = body;
              const data =
                typeof value === "string"
                  ? DouYinPerformance.measure(`filter.response.${scopeName}.jsonParse`, () => utils.toJSON(value), {
                      responseLength: value.length,
                    })
                  : value;
              const entries = adapter.getEntries(data);
              if (!entries) {
                return;
              }
              if (filterEpoch && compiledPlan) {
                return processAdapterResponse(
                  onlyMatched,
                  version,
                  adapter,
                  scopeName,
                  body.write,
                  data,
                  entries,
                  compiledPlan,
                  filterEpoch,
                  transaction,
                  startedAt,
                  streamSignal
                );
              }
              collect(
                entries.map((entry) => adapter.inspectEntry(entry, scopeName)),
                transaction,
                scopeName
              );
            },
            () => getSafeResponseMeta(scopeName, finalUrl)
          );

        if (upstream) {
          const originResult = upstream();
          if (isThenable(originResult)) {
            return host.awemeStore.waitForUpstream(
              transaction,
              originResult,
              getNetworkAwemeInfoMaxLength(),
              processResponse
            );
          }
        }
        return processResponse();
      }, lifetime);
  };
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
      consumers: new NetworkAwemeConsumers(),
      lifetime: new AbortController(),
      awemeStore: options?.awemeStore ?? douYinAwemeStore,
      hookResult: null,
    };
    const onArrival = createPipelineRunner(host);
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
      awemeResponseStages(request).filter = (response, upstream) => {
        const process = onArrival(responseRoute.adapter, responseRoute.scopeName, response.finalUrl);
        return process(() => awemeBody(response), upstream ? () => upstream(response) : undefined);
      };
    });
    if (ajaxHooker === DouYinNetWorkHook.__ajaxHooker) {
      host.stopFetchBody = hookFetchBody((scope, url, signal) => {
        const adapter =
          scope === "xhr-search" ? FILTER_RESPONSE_ADAPTERS.searchData : FILTER_RESPONSE_ADAPTERS.awemeList;
        const processFrame = onArrival(adapter, scope, url, signal);
        return async (text) => {
          let changed: string | undefined;
          await processFrame(() => ({
            value: text,
            write: (value) => {
              changed = value;
            },
          }));
          return changed;
        };
      });
    }
    pipelineHostsByHooker.set(ajaxHooker, host);
  } else if (options?.awemeStore && options.awemeStore !== host.awemeStore) {
    throw new Error(`NetworkAwemePipelineHost already bound to a different AwemeStore (consumer: ${consumerId})`);
  }

  const release = host.consumers.register(consumerId, options);
  return () =>
    release(() => {
      if (pipelineHostsByHooker.get(ajaxHooker) !== host) return;
      pipelineHostsByHooker.delete(ajaxHooker);
      host.lifetime.abort();
      host.hookResult?.remove();
      host.stopFetchBody?.();
    });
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
