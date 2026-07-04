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
  /** 获取接口信息后的回调 */
  const checkFilterCallBack = (
    awemeFilterInfoResult: Awaited<ReturnType<typeof DouYinVideoFilterBase.prototype.checkAwemeInfoIsFilter<false>>>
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
      // mobile device has a limit of 250 items
      // PC has a limit of 500 items
      const MAX_LENGTH = window.innerWidth > 768 ? 500 : 250;
      state.trimNetworkAwemeInfoMap(MAX_LENGTH);
      DouYinPerformance.gauge("filter.cache.networkAwemeInfoMap.size", state.networkAwemeInfoMap.length, {
        maxLength: MAX_LENGTH,
      });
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
    request.response = (response) =>
      DouYinPerformance.measure(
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
                  checkFilterCallBack(filterResult);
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
            recordFilterResponseResult(scopeName, filterInfo);
            response.responseText = stringifyResponseData(scopeName, data);
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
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
                  checkFilterCallBack(filterResult);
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
            recordFilterResponseResult(scopeName, filterInfo);
            response.responseText = stringifyResponseData(scopeName, data);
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
                  checkFilterCallBack(filterResult);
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
            recordFilterResponseResult(scopeName, filterInfo);
            response.responseText = stringifyResponseData(scopeName, data);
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
                        checkFilterCallBack(filterResult);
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
                    checkFilterCallBack(filterResult);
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
            recordFilterResponseResult(scopeName, filterInfo);
            response.responseText = stringifyResponseData(scopeName, data);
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
            const filterResult = await DouYinPerformance.measure(
              `filter.response.${scopeName}.awemeLoop`,
              () => filterBase.checkAwemeInfoIsFilter(filterRules, awemeInfo, "network", false, scopeName),
              {
                count: 1,
              }
            );
            checkFilterCallBack(filterResult);
            if (filterResult.isFilter) {
              // 只记录，不移除
              filterBase.sendDislikeVideo(filterResult.matchedFilterRule!, awemeInfo);
            }
            recordFilterResponseResult(scopeName, {
              count: 1,
              filter: filterResult.isFilter ? 1 : 0,
            });
            response.responseText = stringifyResponseData(scopeName, data);
          }
        },
        () => getSafeResponseMeta(scopeName, response.finalUrl)
      );
  };
  // xhr hook
  const hookResult = DouYinNetWorkHook.ajaxHooker.hook((request) => {
    const url = CommonUtil.fixUrl(request.url);
    const urlInst = new URL(url);
    if (urlInst.pathname.startsWith("/aweme/v1/web/tab/feed")) {
      // 推荐
      xhr_hook_callback_1("xhr-tab", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/aweme/post/")) {
      // 用户主页视频
      xhr_hook_callback_1("xhr-userHome", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/mix/aweme/")) {
      // 混合信息
      xhr_hook_callback_1("xhr-mix", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/aweme/related/")) {
      // 相关推荐
      xhr_hook_callback_1("xhr-related", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/follow/feed")) {
      // 关注
      xhr_hook_callback_2("xhr-follow", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/familiar/feed")) {
      // 朋友
      xhr_hook_callback_2("xhr-familiar", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/module/feed")) {
      // 精选
      // 游戏、二次元、音乐、美食、知识、体育从左侧边栏迁移到了这里面
      xhr_hook_callback_3("xhr-module", request);
    } else if (urlInst.pathname.startsWith("/aweme/v2/web/module/feed")) {
      // 精选（2代接口）
      xhr_hook_callback_1("xhr-module", request);
    } else if (
      // 搜索-综合
      urlInst.pathname.startsWith("/aweme/v1/web/general/search/single/") ||
      // 搜索-视频
      urlInst.pathname.startsWith("/aweme/v1/web/search/item/")
    ) {
      xhr_hook_callback_4("xhr-search", request);
    } else if (urlInst.pathname.startsWith("/aweme/v1/web/aweme/detail/")) {
      // 单个视频页面
      // /video/xxx
      // 这里没有必要屏蔽，单纯的存储网络awemeinfo记录
      xhr_hook_callback_5("xhr-video", request);
    }
  });
  return () => {
    hookResult.remove();
  };
}
