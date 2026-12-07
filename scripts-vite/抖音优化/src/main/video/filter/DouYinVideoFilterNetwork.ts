/**
 * Network response hook boundary for the video filter feature.
 */
import { log, utils } from "@/env";
import { DouYinNetWorkHook } from "@/hook/DouYinNetWorkHook";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { CommonUtil } from "@components/utils/CommonUtil";
import type { UtilsAjaxHookRequestOptions } from "@whitesev/utils/dist/types/src/types/ajaxHooker.js";
import type { DouYinVideoAwemeInfoWithNetWork } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilterBase } from "./DouYinVideoFilterBase";
import { DouYinVideoFilterState } from "./DouYinVideoFilterState";
import type {
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleOptionScope,
  FilterResponseProcessResult,
} from "./DouYinVideoFilterTypes";

export function registerVideoFilterNetworkHook(state: typeof DouYinVideoFilterState = DouYinVideoFilterState) {
  const filterBase = state.filterBase;
  type NetworkAwemeInfoBatch = {
    recordedCount: number;
  };
  type FilterResponseRoute = {
    scopeName: DouYinVideoFilterRuleOptionScope;
    pathPrefixes: string[];
    registerResponse: (scopeName: DouYinVideoFilterRuleOptionScope, request: UtilsAjaxHookRequestOptions) => void;
  };
  const createNetworkAwemeInfoBatch = (): NetworkAwemeInfoBatch => ({
    recordedCount: 0,
  });
  const getNetworkAwemeInfoMaxLength = () => (window.innerWidth > 768 ? 500 : 250);
  const flushNetworkAwemeInfoBatch = (batch: NetworkAwemeInfoBatch) => {
    if (batch.recordedCount === 0) {
      return;
    }
    const maxLength = getNetworkAwemeInfoMaxLength();
    state.trimNetworkAwemeInfoMap(maxLength);
    DouYinPerformance.gauge("filter.cache.networkAwemeInfoMap.size", state.networkAwemeInfoMap.length, {
      maxLength,
      recordedCount: batch.recordedCount,
    });
  };
  /** 获取接口信息后的回调 */
  const checkFilterCallBack = (
    awemeFilterInfoResult: Awaited<ReturnType<typeof DouYinVideoFilterBase.prototype.checkAwemeInfoIsFilter<false>>>,
    batch: NetworkAwemeInfoBatch
  ) => {
    // 当命中过滤规则，如果开启了仅显示被过滤的视频，则修改isFilter值
    // 并添加记录
    if (state.onlyShowFilteredVideo!.value) {
      // 这时候需要过滤掉非命中规则的视频
      awemeFilterInfoResult.isFilter = !awemeFilterInfoResult.isFilter;
      // 添加过滤信息记录
      if (
        typeof awemeFilterInfoResult.transformAwemeInfo.awemeId === "string" &&
        awemeFilterInfoResult.matchedFilterRule
      ) {
        const filterOptionList: DouYinVideoFilterRule[] =
          state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.get(awemeFilterInfoResult.transformAwemeInfo.awemeId) ||
          [];
        filterOptionList.push(awemeFilterInfoResult.matchedFilterRule);
        state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.set(
          awemeFilterInfoResult.transformAwemeInfo.awemeId,
          filterOptionList
        );
      }
    }
    // 添加网络接口的视频信息字典映射
    if (typeof awemeFilterInfoResult.transformAwemeInfo.awemeId === "string") {
      state.networkAwemeInfoMap.set(awemeFilterInfoResult.transformAwemeInfo.awemeId, {
        awemeInfo: awemeFilterInfoResult.awemeInfo,
        transformAwemeInfo: awemeFilterInfoResult.transformAwemeInfo,
        index: performance.now(),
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
  /**
   * 类型1接口结果的hook
   */
  const xhr_hook_callback_1 = (scopeName: DouYinVideoFilterRuleOptionScope, request: UtilsAjaxHookRequestOptions) => {
    const originResponse = request.response;
    request.response = async (response) => {
      if (typeof originResponse === "function") {
        await originResponse(response);
      }
      return DouYinPerformance.measure(
        `filter.response.${scopeName}.total`,
        async () => {
          const filterRules = state.getFilterRules(scopeName);
          if (!filterRules.length) {
            return;
          }
          // if (isVisitor && scopeName === "xhr-tab") {
          //   const urlInst = new URL(CommonUtil.fixUrl(response.finalUrl));
          //   const fullUrl = urlInst.toString();
          //   const monkeyRequest = await httpx.get(fullUrl, {
          //     fetch: false,
          //     headers: {
          //       referer: "https://www.douyin.com/?recommend=1",
          //       "sec-fetch-site": "same-origin",
          //       Cookie: "uid_tt=; uid_tt_ss=; ttwid=; sid_guard=; sid_tt=; sid_ucp_v1=; ssid_ucp_v1=;",
          //     },
          //   });
          //   response.responseText = monkeyRequest.data.responseText;
          // }
          const data = parseResponseData(scopeName, response);
          const aweme_list = data.aweme_list;
          if (Array.isArray(aweme_list)) {
            const batch = createNetworkAwemeInfoBatch();
            const filterInfo = {
              filter: 0,
              count: aweme_list.length,
            };
            await DouYinPerformance.measure(
              `filter.response.${scopeName}.awemeLoop`,
              async () => {
                for (let index = 0; index < aweme_list.length; index++) {
                  const awemeInfo: DouYinVideoAwemeInfoWithNetWork = aweme_list[index] || {};
                  const filterResult = await filterBase.checkAwemeInfoIsFilter(
                    filterRules,
                    awemeInfo,
                    "network",
                    false,
                    scopeName
                  );
                  checkFilterCallBack(filterResult, batch);
                  if (filterResult.isFilter) {
                    filterInfo.filter++;
                    filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, awemeInfo);
                    filterBase.removeAweme(aweme_list, index--);
                  }
                }
              },
              {
                count: filterInfo.count,
              }
            );
            if (filterInfo.filter) {
              log.info(
                `xhr_hook_callback_1 ${scopeName}: 本次请求共计${filterInfo.count}个视频，成功过滤${filterInfo.filter}个`
              );
            }
            flushNetworkAwemeInfoBatch(batch);
            recordFilterResponseResult(scopeName, filterInfo);
            writeResponseDataIfChanged(scopeName, response, data, filterInfo.filter > 0);
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
    };
  };

  /**
   * 类型2接口结果的hook
   */
  const xhr_hook_callback_2 = (scopeName: DouYinVideoFilterRuleOptionScope, request: UtilsAjaxHookRequestOptions) => {
    request.response = (response) =>
      DouYinPerformance.measure(
        `filter.response.${scopeName}.total`,
        async () => {
          const filterRules = state.getFilterRules(scopeName);
          if (!filterRules.length) {
            return;
          }
          const data = parseResponseData(scopeName, response);
          const aweme_list = data.data;
          if (Array.isArray(aweme_list)) {
            const batch = createNetworkAwemeInfoBatch();
            const filterInfo = {
              filter: 0,
              count: aweme_list.length,
            };
            await DouYinPerformance.measure(
              `filter.response.${scopeName}.awemeLoop`,
              async () => {
                for (let index = 0; index < aweme_list.length; index++) {
                  const awemeItem = aweme_list[index];
                  const awemeInfo: DouYinVideoAwemeInfoWithNetWork = awemeItem["aweme"] || {};
                  // 如果cell_room不为空，这时候aweme是空的
                  if (typeof awemeItem?.["cell_room"] === "object" && awemeItem?.["cell_room"] != null) {
                    (awemeInfo as any)["cell_room"] = awemeItem?.["cell_room"];
                  }
                  const filterResult = await filterBase.checkAwemeInfoIsFilter(
                    filterRules,
                    awemeInfo,
                    "network",
                    false,
                    scopeName
                  );
                  checkFilterCallBack(filterResult, batch);
                  if (filterResult.isFilter) {
                    filterInfo.filter++;
                    filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, awemeInfo);
                    filterBase.removeAweme(aweme_list, index--);
                  }
                }
              },
              {
                count: filterInfo.count,
              }
            );
            if (filterInfo.filter) {
              log.info(
                `xhr_hook_callback_2 ${scopeName}: 本次请求共计${filterInfo.count}个视频，成功过滤${filterInfo.filter}个`
              );
            }
            flushNetworkAwemeInfoBatch(batch);
            recordFilterResponseResult(scopeName, filterInfo);
            writeResponseDataIfChanged(scopeName, response, data, filterInfo.filter > 0);
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
  };

  /**
   * 类型3接口结果的hook
   */
  const xhr_hook_callback_3 = (scopeName: DouYinVideoFilterRuleOptionScope, request: UtilsAjaxHookRequestOptions) => {
    request.response = (response) =>
      DouYinPerformance.measure(
        `filter.response.${scopeName}.total`,
        async () => {
          const filterRules = state.getFilterRules(scopeName);
          if (!filterRules.length) {
            return;
          }
          const data = parseResponseData(scopeName, response);
          const cards = data["cards"];
          if (Array.isArray(cards)) {
            const batch = createNetworkAwemeInfoBatch();
            const filterInfo = {
              filter: 0,
              count: cards.length,
            };
            await DouYinPerformance.measure(
              `filter.response.${scopeName}.awemeLoop`,
              async () => {
                for (let index = 0; index < cards.length; index++) {
                  const awemeItem = cards[index];
                  const awemeInfo: DouYinVideoAwemeInfoWithNetWork = DouYinPerformance.measure(
                    `filter.response.${scopeName}.jsonParse`,
                    () => utils.toJSON(awemeItem?.["aweme"] || "{}"),
                    {
                      nestedField: "cards.aweme",
                    }
                  );
                  const filterResult = await filterBase.checkAwemeInfoIsFilter(
                    filterRules,
                    awemeInfo,
                    "network",
                    false,
                    scopeName
                  );
                  checkFilterCallBack(filterResult, batch);
                  if (filterResult.isFilter) {
                    filterInfo.filter++;
                    filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, awemeInfo);
                    filterBase.removeAweme(cards, index--);
                  }
                }
              },
              {
                count: filterInfo.count,
              }
            );
            if (filterInfo.filter) {
              log.info(
                `xhr_hook_callback_3 ${scopeName}: 本次请求共计${filterInfo.count}个视频，成功过滤${filterInfo.filter}个`
              );
            }
            flushNetworkAwemeInfoBatch(batch);
            recordFilterResponseResult(scopeName, filterInfo);
            writeResponseDataIfChanged(scopeName, response, data, filterInfo.filter > 0);
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
  };

  /**
   * 类型4接口结果的hook
   */
  const xhr_hook_callback_4 = (scopeName: DouYinVideoFilterRuleOptionScope, request: UtilsAjaxHookRequestOptions) => {
    request.response = (response) =>
      DouYinPerformance.measure(
        `filter.response.${scopeName}.total`,
        async () => {
          const filterRules = state.getFilterRules(scopeName);
          if (!filterRules.length) {
            return;
          }
          const data = parseResponseData(scopeName, response);
          const aweme_list = data["data"];
          if (Array.isArray(aweme_list)) {
            const batch = createNetworkAwemeInfoBatch();
            const filterInfo = {
              filter: 0,
              count: aweme_list.length,
            };
            await DouYinPerformance.measure(
              `filter.response.${scopeName}.awemeLoop`,
              async () => {
                for (let index = 0; index < aweme_list.length; index++) {
                  const awemeItem = aweme_list[index];
                  const awemeInfo: DouYinVideoAwemeInfoWithNetWork = awemeItem["aweme_info"] || {};
                  const awemeMixInfo = awemeItem?.["aweme_mix_info"];
                  if (awemeInfo == null && typeof awemeMixInfo && awemeMixInfo != null) {
                    // 对混合的信息进行过滤
                    const awemeMixInfoItems = awemeMixInfo?.["mix_items"];
                    if (Array.isArray(awemeMixInfoItems)) {
                      for (let mixIndex = 0; mixIndex < awemeMixInfoItems.length; mixIndex++) {
                        const mixItem: DouYinVideoAwemeInfoWithNetWork = awemeMixInfoItems[mixIndex];
                        const filterResult = await filterBase.checkAwemeInfoIsFilter(
                          filterRules,
                          mixItem,
                          "network",
                          false,
                          scopeName
                        );
                        checkFilterCallBack(filterResult, batch);
                        if (filterResult.isFilter) {
                          filterInfo.filter++;
                          filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, mixItem);
                          filterBase.removeAweme(awemeMixInfoItems, mixIndex--);
                        }
                      }
                      // 混合的信息都被过滤掉了
                      if (awemeMixInfoItems.length === 0) {
                        // 移除整个
                        filterBase.removeAweme(aweme_list, index--);
                      }
                    }
                  } else {
                    const filterResult = await filterBase.checkAwemeInfoIsFilter(
                      filterRules,
                      awemeInfo,
                      "network",
                      false,
                      scopeName
                    );
                    checkFilterCallBack(filterResult, batch);
                    if (filterResult.isFilter) {
                      filterInfo.filter++;
                      filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, awemeInfo);
                      filterBase.removeAweme(aweme_list, index--);
                    }
                  }
                }
              },
              {
                count: filterInfo.count,
              }
            );
            if (filterInfo.filter) {
              log.info(
                `xhr_hook_callback_4 ${scopeName}: 本次请求共计${filterInfo.count}个视频，成功过滤${filterInfo.filter}个`
              );
            }
            flushNetworkAwemeInfoBatch(batch);
            recordFilterResponseResult(scopeName, filterInfo);
            writeResponseDataIfChanged(scopeName, response, data, filterInfo.filter > 0);
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
  };
  /**
   * 类型5接口结果的hook
   *
   * 不会过滤
   *
   * 此回调不会对请求数据进行过滤，因为它的结果是单个aweme，而不是数组
   */
  const xhr_hook_callback_5 = (scopeName: DouYinVideoFilterRuleOptionScope, request: UtilsAjaxHookRequestOptions) => {
    request.response = (response) =>
      DouYinPerformance.measure(
        `filter.response.${scopeName}.total`,
        async () => {
          const filterRules = state.getFilterRules(scopeName);
          if (!filterRules.length) {
            return;
          }
          const data = parseResponseData(scopeName, response);
          // 单个记录
          const awemeInfo: DouYinVideoAwemeInfoWithNetWork = data["aweme_detail"];
          if (typeof awemeInfo === "object" && awemeInfo != null) {
            const batch = createNetworkAwemeInfoBatch();
            const filterResult = await DouYinPerformance.measure(
              `filter.response.${scopeName}.awemeLoop`,
              () => filterBase.checkAwemeInfoIsFilter(filterRules, awemeInfo, "network", false, scopeName),
              {
                count: 1,
              }
            );
            checkFilterCallBack(filterResult, batch);
            if (filterResult.isFilter) {
              // 只记录，不移除
              filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, awemeInfo);
            }
            flushNetworkAwemeInfoBatch(batch);
            recordFilterResponseResult(scopeName, {
              count: 1,
              filter: filterResult.isFilter ? 1 : 0,
            });
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
  };
  const responseRouteList: FilterResponseRoute[] = [
    {
      scopeName: "xhr-tab",
      pathPrefixes: ["/aweme/v1/web/tab/feed"],
      registerResponse: xhr_hook_callback_1,
    },
    {
      scopeName: "xhr-userHome",
      pathPrefixes: ["/aweme/v1/web/aweme/post/"],
      registerResponse: xhr_hook_callback_1,
    },
    {
      scopeName: "xhr-mix",
      pathPrefixes: ["/aweme/v1/web/mix/aweme/"],
      registerResponse: xhr_hook_callback_1,
    },
    {
      scopeName: "xhr-related",
      pathPrefixes: ["/aweme/v1/web/aweme/related/"],
      registerResponse: xhr_hook_callback_1,
    },
    {
      scopeName: "xhr-follow",
      pathPrefixes: ["/aweme/v1/web/follow/feed"],
      registerResponse: xhr_hook_callback_2,
    },
    {
      scopeName: "xhr-familiar",
      pathPrefixes: ["/aweme/v1/web/familiar/feed"],
      registerResponse: xhr_hook_callback_2,
    },
    {
      scopeName: "xhr-module",
      pathPrefixes: ["/aweme/v1/web/module/feed"],
      registerResponse: xhr_hook_callback_3,
    },
    {
      scopeName: "xhr-module",
      pathPrefixes: ["/aweme/v2/web/module/feed"],
      registerResponse: xhr_hook_callback_1,
    },
    {
      scopeName: "xhr-search",
      pathPrefixes: ["/aweme/v1/web/general/search/single/", "/aweme/v1/web/search/item/"],
      registerResponse: xhr_hook_callback_4,
    },
    {
      scopeName: "xhr-video",
      pathPrefixes: ["/aweme/v1/web/aweme/detail/"],
      registerResponse: xhr_hook_callback_5,
    },
  ];
  // xhr hook
  const hookResult = DouYinNetWorkHook.ajaxHooker.hook((request) => {
    const url = CommonUtil.fixUrl(request.url);
    const urlInst = new URL(url);
    const responseRoute = responseRouteList.find((route) =>
      route.pathPrefixes.some((pathPrefix) => urlInst.pathname.startsWith(pathPrefix))
    );
    if (!responseRoute) {
      return;
    }
    responseRoute.registerResponse(responseRoute.scopeName, request);
  });
  return () => {
    hookResult.remove();
  };
}
