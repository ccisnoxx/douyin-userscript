import { utils } from "@/env";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import type { DouYinVideoAwemeInfoWithNetWork } from "../../../../types/DouYinVideoType";
import type { DouYinVideoFilterRuleOptionScope } from "./DouYinVideoFilterTypes";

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

export const isObjectRecord = (value: unknown): value is Record<string, any> => {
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

type FilterResponseRoute = {
  scopeName: DouYinVideoFilterRuleOptionScope;
  pathPrefixes: string[];
  adapter: FilterResponseAdapter;
};

export const USER_POST_PATH = "/aweme/v1/web/aweme/post/";

export const RESPONSE_ROUTE_LIST: FilterResponseRoute[] = [
  {
    scopeName: "xhr-tab",
    pathPrefixes: ["/aweme/v1/web/tab/feed"],
    adapter: awemeListAdapter,
  },
  {
    scopeName: "xhr-userHome",
    pathPrefixes: [USER_POST_PATH],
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
