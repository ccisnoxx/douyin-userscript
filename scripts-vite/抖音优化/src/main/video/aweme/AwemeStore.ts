/**
 * Shared Aweme data store decoupled from the video filter feature.
 *
 * Uses a two-tier LRU cache with optional active-item pinning:
 * - Hot cache (default 64): retains full raw network aweme payloads and lazily
 *   materializes heavy resource projections (bitrates, pictures, music) on demand.
 * - Cold cache (default 500 desktop / 250 mobile): retains only lightweight
 *   identity, interaction stats, and boolean flags for counts/lookup without
 *   retaining large media arrays in memory.
 */
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import type { DouYinVideoAwemeInfoWithNetWork, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import type { DouYinVideoFilterRuleOptionScope } from "../filter/DouYinVideoFilterTypes";
import {
  AwemeInfoTransformer,
  coldRuleFlags,
  knownRuleCounts,
  observedCount,
  isColdRuleField,
  isNetworkAwemeAds,
} from "../filter/AwemeInfoTransformer";

export type AwemeStatsProjection = {
  collectCount?: number;
  commentCount?: number;
  diggCount?: number;
  shareCount?: number;
};

export type AwemeResourceProjection = Readonly<
  Pick<DouYinVideoConversionInfo, "awemeId" | "uid" | "nickname" | "desc" | "originDesc">
> & {
  readonly videoBitRateList: readonly DouYinVideoConversionInfo["videoBitRateList"][number][];
  readonly pictureList: readonly DouYinVideoConversionInfo["pictureList"][number][];
  readonly musicUrl?: string;
  readonly musicBackUrlList: readonly string[];
  readonly musicAlbum?: string;
  readonly musicAuthor?: string;
  readonly musicTitle?: string;
  readonly musicDuration?: number;
};

export type AwemeHotEntry = {
  awemeInfo: DouYinVideoAwemeInfoWithNetWork;
  transformAwemeInfo: DouYinVideoConversionInfo;
};

export type AwemeLegacyEntry = AwemeHotEntry & {
  index: number;
};

export type AwemeStoreReadOptions = {
  /** Whether reading this entry should promote it to most-recently-used. */
  touch?: boolean;
};

type Snapshot = Readonly<{
  arrival: number;
  scope?: DouYinVideoFilterRuleOptionScope;
  observedFlags: readonly (keyof typeof flagSources)[];
  awemeType?: number | null;
  nullCounts?: readonly string[];
  author?: "present" | null;
  statistics?: "present" | null;
  invalidCounts?: readonly string[];
  discardedContent: boolean;
  incompleteRaw: boolean;
}>;
// 上游可能永不结算。Promise 的延续只持有这两个可撤销回调，不能直接捕获仓库、正文或事务。
type ResponseCallbacks = {
  resume?: () => void | Promise<void>;
  finish?: () => void;
};
const awaitUpstream = async (upstream: PromiseLike<unknown>, callbacks: ResponseCallbacks) => {
  await upstream;
  return callbacks.resume?.();
};
const finishResponse = (result: Promise<void>, callbacks: ResponseCallbacks) =>
  result.finally(() => callbacks.finish?.());

// 只跟踪尚未结束的响应。后到的写入即使被 LRU 淘汰，也不能由旧响应复活。
export type AwemeResponse = {
  readonly order: number;
  readonly detach: () => void;
  readonly callbacks: ResponseCallbacks;
  relevantIds?: ReadonlySet<string>;
  // 内容替换与每项统计独立。null 表示已越过淘汰边界，禁止补全。
  readonly superseded: Map<string, { content: boolean; fields: Set<string>; rawOnlyFields?: Set<string> } | null>;
  readonly stats: Map<
    string,
    {
      local: AwemeStatsProjection;
      lost?: "hot" | "both";
      inheritedReads: Set<string>;
      localRawKeys?: Set<string>;
      rawBeforeChange?: Map<string, unknown>;
      initialNulls?: readonly string[];
      initial: AwemeStatsProjection;
      latest: AwemeStatsProjection;
      view: DouYinVideoAwemeInfoWithNetWork;
      contentChanged: boolean;
      usingStoredContent: boolean;
    }
  >;
  readonly changedStats: Set<string>;
};
type StoredColdRecord = ColdAwemeRecord & { snapshot: Snapshot };
type HotAwemeRecord = {
  snapshot: Snapshot;
  awemeId: string;
  rawAweme: DouYinVideoAwemeInfoWithNetWork;
  statsProjection: AwemeStatsProjection;
  fullConversion?: DouYinVideoConversionInfo;
  seq: number;
};

export type ColdAwemeRecord = {
  awemeId: string;
  statsProjection: AwemeStatsProjection;
  nickname?: string;
  desc?: string;
  isLive: boolean;
  isAds: boolean;
  isPicture: boolean;
  isMixInfo: boolean;
  isSeriesInfo: boolean;
  isProduct: boolean;
};

export type AwemeStoreTrimResult = {
  hotRemoved: number;
  coldRemoved: number;
};

export type AwemeSummaryEntry = Readonly<{
  awemeId: string;
  index: number;
  statsProjection: Readonly<AwemeStatsProjection>;
  nickname?: string;
  desc?: string;
  isLive: boolean;
  isAds: boolean;
  isPicture: boolean;
  isMixInfo: boolean;
  isSeriesInfo: boolean;
  isProduct: boolean;
}>;

export interface ReadonlyAwemeRepository {
  readonly hotSize: number;
  readonly coldSize: number;
  has(awemeId: string): boolean;
  hasHot(awemeId: string): boolean;
  getHotIds(): string[];
  getRawSnapshot(
    awemeId: string,
    options?: AwemeStoreReadOptions
  ): Readonly<DouYinVideoAwemeInfoWithNetWork> | undefined;
  getStats(awemeId: string, options?: AwemeStoreReadOptions): Readonly<AwemeStatsProjection> | undefined;
  getResources(awemeId: string, options?: AwemeStoreReadOptions): Readonly<AwemeResourceProjection> | undefined;
  getColdRecord(awemeId: string, options?: AwemeStoreReadOptions): Readonly<ColdAwemeRecord> | undefined;
  getSummary(awemeId: string, options?: AwemeStoreReadOptions): AwemeSummaryEntry | undefined;
  materializeFull(awemeId: string, options?: AwemeStoreReadOptions): Readonly<DouYinVideoConversionInfo> | undefined;
}

export interface AwemeRepositoryWriter {
  recordNetworkAweme(
    rawAweme: DouYinVideoAwemeInfoWithNetWork,
    options?: {
      awemeId?: string;
      projection?: Partial<DouYinVideoConversionInfo>;
      isFullProjection?: boolean;
      fullConversion?: DouYinVideoConversionInfo;
      recordMode?: "hot" | "cold";
      response?: AwemeResponse;
      scope?: DouYinVideoFilterRuleOptionScope;
    }
  ): boolean;
  touch(awemeId: string): boolean;
  pin(awemeId: string): boolean;
  unpin(awemeId: string): boolean;
  setPinnedIds(awemeIds: Iterable<string>): void;
  trim(coldMaxLength?: number, hotMaxLength?: number): AwemeStoreTrimResult;
}

export interface AwemeRepositoryAdmin {
  delete(awemeId: string): boolean;
  clearAll(): void;
}

export type AwemeLegacyDictionaryAdapter = {
  readonly length: number;
  has(awemeId: string): boolean;
  get(awemeId: string): Readonly<AwemeLegacyEntry> | undefined;
  materializeFull(awemeId: string): Readonly<DouYinVideoConversionInfo> | undefined;
  set(awemeId: string, value: Omit<AwemeLegacyEntry, "index"> & { index?: number }): void;
  delete(awemeId: string): boolean;
  keys(): string[];
  /** Lightweight summaries only — does NOT eagerly materialize full conversions. */
  values(): AwemeSummaryEntry[];
  entries(): [string, AwemeSummaryEntry][];
  forEach(callback: (value: AwemeSummaryEntry, key: string) => void): void;
  getItems(): Map<string, AwemeSummaryEntry>;
};

export const DEFAULT_HOT_AWEME_CACHE_MAX = 64;
export const DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP = 500;
export const DEFAULT_COLD_AWEME_CACHE_MAX_MOBILE = 250;

const cloneAndOptionallyFreeze = <T>(input: T, freeze: boolean): T => {
  const seen = new WeakMap<object, unknown>();
  const visit = (value: unknown): unknown => {
    if (value === null || value === undefined || typeof value !== "object") {
      return value;
    }
    const obj = value as object;
    if (seen.has(obj)) {
      return seen.get(obj);
    }
    if (value instanceof Date) {
      return new Date(value.getTime());
    }
    if (Array.isArray(value)) {
      const cloned = new Array(value.length);
      seen.set(obj, cloned);
      for (let index = 0; index < value.length; index++) {
        cloned[index] = visit(value[index]);
      }
      return freeze ? Object.freeze(cloned) : cloned;
    }
    const out: Record<string, unknown> = {};
    seen.set(obj, out);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      out[key] = visit((value as Record<string, unknown>)[key]);
    }
    return freeze ? Object.freeze(out) : out;
  };
  return visit(input) as T;
};

const cloneConversionReadView = (
  conversion: DouYinVideoConversionInfo,
  deepFreeze: boolean
): DouYinVideoConversionInfo => {
  const cloned = cloneAndOptionallyFreeze(conversion, deepFreeze);
  if (!deepFreeze) {
    // Even in production mode, keep resource arrays frozen so external mutations fail fast.
    if (Array.isArray(cloned.videoBitRateList)) {
      Object.freeze(cloned.videoBitRateList);
    }
    if (Array.isArray(cloned.pictureList)) {
      Object.freeze(cloned.pictureList);
    }
    if (Array.isArray(cloned.musicBackUrlList)) {
      Object.freeze(cloned.musicBackUrlList);
    }
    Object.freeze(cloned);
  }
  return cloned;
};

type NetworkVideo = DouYinVideoAwemeInfoWithNetWork;
const projectedCounts = ["collectCount", "commentCount", "diggCount", "shareCount"] as const;
const isProjectedCount = (key: string): key is keyof AwemeStatsProjection =>
  projectedCounts.some((field) => field === key);
const countNames = {
  collectCount: "collect_count",
  commentCount: "comment_count",
  diggCount: "digg_count",
  shareCount: "share_count",
} as const;
const countKeys = new Set<string>(Object.values(countNames));
// 布尔转换默认 false。单独保留哪些字段确实来自网络，供解析时逐项决定是否沿用 DOM。
const flagSources = {
  isLive: ["cell_room"],
  isAds: ["is_ads", "raw_ad_data", "web_raw_data"],
  isPicture: ["aweme_type"],
  isMixInfo: ["mix_info"],
  isSeriesInfo: ["series_info"],
  isProduct: ["entertainment_product_info"],
} as const;
export const summaryFlags = Object.keys(flagSources) as (keyof typeof flagSources)[];
const retainedKeys = new Set(["aweme_id", "desc", "aweme_type", "author", "statistics"]);
const hasUnretainedStats = (keys: Iterable<string>) => {
  for (const key of keys) if (!countKeys.has(key)) return true;
  return false;
};
const invalidCount = (value: unknown) => value != null && observedCount(value) === undefined;
// 四项计数已有有效值和 null 校验，只需额外区分异常原文。其他原始字段按值比较。
const rawStatValue = (key: string, value: unknown) => (countKeys.has(key) && !invalidCount(value) ? undefined : value);
const needsInheritedCounts = (stats: NonNullable<NetworkVideo["statistics"]>) =>
  projectedCounts.some((field) => {
    const key = countNames[field];
    return Object.hasOwn(stats, key) && observedCount(stats[key]) === undefined;
  });

// 只保留异常或空值的键名，冷层不复制未知载荷。局部更新不能抹去其他键的观测。
function observedCountKeys(
  raw: NetworkVideo,
  matches: (value: unknown) => boolean,
  previous: readonly string[] | undefined,
  patch: boolean,
  preserve?: ReadonlySet<string>
) {
  const stats = raw.statistics;
  if (!stats) return;
  let keys: string[] | undefined;
  for (const key of countKeys) {
    const inherits = preserve?.has(key) || (patch && !Object.hasOwn(stats, key));
    if (inherits ? previous?.includes(key) : matches(Reflect.get(stats, key))) (keys ??= []).push(key);
  }
  if (keys) return Object.freeze(keys);
}
const isStatsUpdate = (raw: NetworkVideo) =>
  raw.statistics != null && Object.keys(raw).every((key) => key === "aweme_id" || key === "statistics");

const mergeStatsUpdate = (base: NetworkVideo, update: NetworkVideo): NetworkVideo => ({
  ...base,
  statistics: { ...base.statistics, ...update.statistics } as NetworkVideo["statistics"],
});

// 迟到的完整视频只能补足增量没有替换的部分。明确返回的零值也受保护。
const retainNewerStats = (raw: NetworkVideo, newer: Set<string>, current?: NetworkVideo): NetworkVideo => {
  const stats = Object.fromEntries([
    ...Object.entries(raw.statistics ?? {}).filter(([key]) => !newer.has(key)),
    ...Object.entries(current?.statistics ?? {}).filter(([key]) => newer.has(key)),
  ]);
  return { ...raw, statistics: stats as NetworkVideo["statistics"] };
};

const extractStatsProjection = (
  rawAweme: DouYinVideoAwemeInfoWithNetWork,
  previous?: AwemeStatsProjection
): AwemeStatsProjection => {
  // 完整转换会用 0 填充缺失项，不能据此推断接口明确返回了零。
  const stats = rawAweme?.statistics;
  return {
    collectCount: observedCount(stats?.collect_count) ?? previous?.collectCount,
    commentCount: observedCount(stats?.comment_count) ?? previous?.commentCount,
    diggCount: observedCount(stats?.digg_count) ?? previous?.diggCount,
    shareCount: observedCount(stats?.share_count) ?? previous?.shareCount,
  };
};

// 规则和解析使用已知统计。保留从未观测到的缺失字段，不改原始响应或缓存原文。
const withKnownStats = (raw: DouYinVideoAwemeInfoWithNetWork, known?: AwemeStatsProjection) => {
  if (!known || raw.statistics === null) return raw;
  const stats = raw.statistics;
  const patch: Partial<NonNullable<typeof stats>> = {};
  if (stats?.collect_count === undefined && known.collectCount != null) patch.collect_count = known.collectCount;
  if (stats?.comment_count === undefined && known.commentCount != null) patch.comment_count = known.commentCount;
  if (stats?.digg_count === undefined && known.diggCount != null) patch.digg_count = known.diggCount;
  if (stats?.share_count === undefined && known.shareCount != null) patch.share_count = known.shareCount;
  if (!Object.keys(patch).length) return raw;
  return { ...raw, statistics: { ...stats, ...patch } as NonNullable<typeof stats> };
};

/** 只提供真实保留的网络字段，不把转换默认值写回函数原始输入。 */
export function coldNetworkFields(summary: Readonly<ColdAwemeRecord>, snapshot: Snapshot) {
  const raw = {
    aweme_id: summary.awemeId,
    ...(summary.desc !== undefined && { desc: summary.desc }),
    ...(snapshot.author !== undefined && {
      author: snapshot.author === null ? null : summary.nickname !== undefined ? { nickname: summary.nickname } : {},
    }),
    ...(snapshot.statistics !== undefined && {
      statistics:
        snapshot.statistics === null ? null : Object.fromEntries((snapshot.nullCounts ?? []).map((key) => [key, null])),
    }),
    ...(snapshot.awemeType !== undefined && { aweme_type: snapshot.awemeType }),
  };
  const { statistics } = withKnownStats(raw as NetworkVideo, summary.statsProjection);
  return { ...raw, ...(statistics && { statistics }) };
}

const extractColdRecord = (
  awemeId: string,
  rawAweme: DouYinVideoAwemeInfoWithNetWork,
  statsProjection: AwemeStatsProjection,
  fullConversion?: DouYinVideoConversionInfo
): ColdAwemeRecord => ({
  awemeId,
  statsProjection,
  nickname: rawAweme?.author?.nickname,
  desc: rawAweme?.desc,
  isLive: fullConversion?.isLive ?? (typeof rawAweme?.cell_room === "object" && rawAweme.cell_room != null),
  isAds: fullConversion?.isAds ?? isNetworkAwemeAds(rawAweme),
  isPicture: fullConversion?.isPicture ?? rawAweme?.aweme_type === 68,
  isMixInfo:
    fullConversion?.isMixInfo ??
    (typeof rawAweme?.mix_info === "object" && rawAweme.mix_info != null && Object.keys(rawAweme.mix_info).length > 0),
  isSeriesInfo:
    fullConversion?.isSeriesInfo ??
    (typeof rawAweme?.series_info === "object" &&
      rawAweme.series_info != null &&
      typeof rawAweme.series_info.series_name === "string" &&
      rawAweme.series_info.series_content_types != null),
  isProduct:
    fullConversion?.isProduct ??
    (typeof rawAweme?.entertainment_product_info?.buy_schema === "string" ||
      typeof rawAweme?.entertainment_product_info?.buy_panel_schema === "string"),
});

function createSnapshot(
  input: NetworkVideo,
  patch: boolean,
  previous: Snapshot | undefined,
  locked: { fields: Set<string>; rawOnlyFields?: Set<string> } | undefined,
  arrival: number,
  scope?: DouYinVideoFilterRuleOptionScope
): Snapshot {
  const discardedContent =
    hasUnretainedStats(Object.keys(input.statistics ?? {})) ||
    (!!locked && !patch && hasUnretainedStats(locked.fields)) ||
    (patch
      ? !!previous?.discardedContent
      : Object.keys(input).some((key) => !retainedKeys.has(key)) ||
        Object.keys(input.author ?? {}).some((key) => key !== "nickname"));
  const invalidCounts = observedCountKeys(input, invalidCount, previous?.invalidCounts, patch, locked?.rawOnlyFields);
  return Object.freeze({
    arrival: locked && previous ? previous.arrival : arrival,
    scope: locked && previous ? previous.scope : scope,
    observedFlags:
      patch && previous
        ? previous.observedFlags
        : Object.freeze(summaryFlags.filter((field) => flagSources[field].some((key) => Object.hasOwn(input, key)))),
    nullCounts: observedCountKeys(input, (value) => value === null, previous?.nullCounts, patch, locked?.rawOnlyFields),
    awemeType: patch ? previous?.awemeType : input.aweme_type,
    author: patch ? previous?.author : input.author == null ? input.author : "present",
    statistics: input.statistics == null ? input.statistics : "present",
    invalidCounts,
    discardedContent,
    incompleteRaw: discardedContent || !!invalidCounts,
  });
}

export class AwemeStore implements ReadonlyAwemeRepository, AwemeRepositoryWriter, AwemeRepositoryAdmin {
  private readonly hotCache = new Map<string, HotAwemeRecord>();
  private readonly coldCache = new Map<string, StoredColdRecord>();
  private readonly pinnedAwemeIds = new Set<string>();
  private resolvePins?: () => ReadonlySet<string>;
  private readonly transformer: AwemeInfoTransformer;
  private recordSeq = 0;
  private responseSeq = 0;

  private readonly pending = new Set<AwemeResponse>();

  // 上游回调未结束时，尚不能知道其最终响应包含哪些 ID。所有等待者共享冷层的跟踪预算。
  private readonly waiting = new Map<AwemeResponse, number>();
  private waitingConflicts = 0;

  private endWait(response: AwemeResponse) {
    if (!this.waiting.delete(response)) return false;
    response.callbacks.resume = undefined;
    this.waitingConflicts -= response.superseded.size;
    return true;
  }

  private trimWaiting() {
    while (this.waiting.size) {
      const [oldest, limit] = this.waiting.entries().next().value!;
      if (this.waitingConflicts <= limit && this.waiting.size <= limit) return;
      // 丢掉部分冲突会允许旧值复活。撤销整个旧事务，保留外部回调的完成和拒绝语义。
      // 先出队，detach 就不会递归重算容量。
      this.endWait(oldest);
      oldest.detach();
      DouYinPerformance.increment("aweme.store.upstreamExpired", 1, { limit });
    }
  }

  waitForUpstream(
    response: AwemeResponse,
    upstream: PromiseLike<unknown>,
    limit: number,
    resume: () => void | Promise<void>
  ) {
    if (this.pending.has(response)) {
      response.callbacks.resume = () => {
        this.endWait(response);
        this.trimWaiting();
        return resume();
      };
      this.waiting.set(response, limit);
      this.waitingConflicts += response.superseded.size;
      this.trimWaiting();
    }
    return awaitUpstream(upstream, response.callbacks);
  }

  isResponseActive(response: AwemeResponse) {
    return this.pending.has(response);
  }

  processResponse(run: (response: AwemeResponse) => void | Promise<void>, lifetime: AbortSignal) {
    const detach = () => {
      lifetime.removeEventListener("abort", detach);
      if (this.pending.delete(response)) {
        response.callbacks.finish = undefined;
        if (this.endWait(response)) this.trimWaiting();
        response.superseded.clear();
        response.stats.clear();
        response.changedStats.clear();
        response.relevantIds = undefined;
      }
    };
    const response: AwemeResponse = {
      order: ++this.responseSeq,
      detach,
      callbacks: {},
      superseded: new Map(),
      stats: new Map(),
      changedStats: new Set(),
    };
    if (!lifetime.aborted) {
      response.callbacks.finish = detach;
      this.pending.add(response);
      lifetime.addEventListener("abort", detach, { once: true });
    }
    let result: void | Promise<void> = undefined;
    try {
      result = run(response);
    } finally {
      if (!result) detach();
    }
    if (result) return finishResponse(result, response.callbacks);
  }

  getHotSnapshot(awemeId: string) {
    return this.hotCache.get(awemeId)?.snapshot;
  }

  getSnapshot(awemeId: string) {
    return this.getHotSnapshot(awemeId) ?? this.coldCache.get(awemeId)?.snapshot;
  }

  constructor(transformer = new AwemeInfoTransformer()) {
    this.transformer = transformer;
  }

  getRuleInput(raw: DouYinVideoAwemeInfoWithNetWork, response: AwemeResponse) {
    const id = raw.aweme_id;
    if (!id) return raw;
    const staged = response.stats.get(id);
    const previous =
      staged?.latest ?? this.coldCache.get(id)?.statsProjection ?? this.hotCache.get(id)?.statsProjection;
    const effective = extractStatsProjection(raw, previous);
    let view = raw;
    const patch = isStatsUpdate(raw);
    if (patch) {
      const base = staged?.view ?? this.hotCache.get(id)?.rawAweme;
      if (base) view = mergeStatsUpdate(staged ? base : cloneAndOptionallyFreeze(base, false), raw);
      else {
        // 规则可以保留输入，不能把冷层内部可变对象交给调用方。
        const summary = this.getColdRecord(id);
        const snapshot = this.coldCache.get(id)?.snapshot;
        if (summary && snapshot)
          view = {
            ...mergeStatsUpdate(coldNetworkFields(summary, snapshot) as NetworkVideo, raw),
            [coldRuleFlags]: summary,
          } as NetworkVideo;
      }
    }
    if (staged) {
      // 批内首份完整内容切断后续增量对外部内容的依赖，已完成的读取仍保留。
      if (!patch) staged.usingStoredContent = false;
      staged.local = extractStatsProjection(raw, staged.local);
      staged.latest = effective;
      staged.view = view;
    } else {
      response.stats.set(id, {
        initialNulls: this.getSnapshot(id)?.nullCounts,
        local: extractStatsProjection(raw),
        inheritedReads: new Set(),
        initial: effective,
        latest: effective,
        view,
        contentChanged: false,
        usingStoredContent: patch,
      });
    }
    // 首次读取原文后，不再允许同批后续覆盖撤销此前的依赖。
    if (patch) {
      const input = response.stats.get(id)!;
      if (input.usingStoredContent && !input.inheritedReads.has("*")) {
        for (const key of Object.keys(raw.statistics!)) {
          (input.localRawKeys ??= new Set()).add(key);
          input.rawBeforeChange?.delete(key);
        }
      }
    }
    const input = withKnownStats(view, effective);
    // 函数收到的 JSON 保持显式 null，规则转换仍然使用已有的有效计数。
    if (input.statistics === null || (input.statistics && needsInheritedCounts(input.statistics)))
      return { ...input, [knownRuleCounts]: effective };
    return input;
  }

  // 批内显式提供的字段切断后续的外部依赖，但不会撤销前一条已经发生的读取。
  recordRuleReads(response: AwemeResponse, id: string, reads: ReadonlySet<string>) {
    const input = response.stats.get(id);
    if (!input) return;
    const inherited = input.inheritedReads;
    if (!reads.size || reads.has("*")) {
      // 自定义函数可以查看原文。无字段跟踪的调用方同样按完整输入处理。
      if (input.usingStoredContent) inherited.add("*");
      for (const key of projectedCounts)
        if (input.local[key] == null) {
          inherited.add(key);
          // 原始计数与有效值独立。局部 null 只遮住原文，数值仍可能依赖缓存。
          const rawKey = countNames[key];
          if (input.usingStoredContent && !input.localRawKeys?.has(rawKey)) inherited.add(rawKey);
        }
    } else {
      for (const field of reads) {
        if (isProjectedCount(field) ? input.local[field] == null : input.usingStoredContent && field !== "awemeId") {
          inherited.add(field);
        }
      }
    }
    this.checkRuleReads(response, id);
  }

  // 写入通知发生在提交前，使用即将落库的值。异步读取返回后直接核对仓库，无须给每个事务再留副本。
  private checkRuleReads(
    response: AwemeResponse,
    id: string,
    current: Pick<HotAwemeRecord, "statsProjection" | "snapshot"> | undefined = this.coldCache.get(id) ??
      this.hotCache.get(id)
  ) {
    const input = response.stats.get(id)!;
    for (const field of input.inheritedReads) {
      const changed = countKeys.has(field)
        ? current && !!input.initialNulls?.includes(field) !== !!current.snapshot.nullCounts?.includes(field)
        : isProjectedCount(field)
          ? (input.lost === "both" && input.initial[field] != null) ||
            (current && current.statsProjection[field] !== input.initial[field])
          : input.contentChanged ||
            input.lost === "both" ||
            (input.lost === "hot" && !isColdRuleField(field)) ||
            (field === "*" && input.rawBeforeChange?.size);
      if (changed) {
        response.changedStats.add(id);
        return;
      }
    }
    response.changedStats.delete(id);
  }

  private noteWrite(
    id: string,
    source: AwemeResponse | undefined,
    stats: AwemeStatsProjection,
    written: NetworkVideo["statistics"],
    rawPatch: NetworkVideo["statistics"] | undefined,
    replacesContent: boolean,
    snapshot: Snapshot
  ) {
    for (const pending of this.pending) {
      if (source === pending || (pending.relevantIds && !pending.relevantIds.has(id))) continue;
      if (!source || source.order > pending.order) {
        const locked = pending.superseded.get(id);
        if (locked !== null) {
          if (!locked && this.waiting.has(pending)) this.waitingConflicts++;
          const newer: NonNullable<typeof locked> = locked ?? { content: false, fields: new Set<string>() };
          newer.content ||= replacesContent;
          for (const [key, value] of Object.entries(written ?? {})) {
            // 四项计数的空值和异常值只占用原文，不能阻止较早数值补齐。
            if (countKeys.has(key) && observedCount(value) === undefined) (newer.rawOnlyFields ??= new Set()).add(key);
            else newer.fields.add(key);
          }
          pending.superseded.set(id, newer);
        }
      }
      // 写入优先级只约束缓存。无论谁先到达，都要核对尚未交付的判断所依赖的值。
      const input = pending.stats.get(id);
      if (!input) continue;
      input.contentChanged ||= replacesContent;
      if (rawPatch) {
        const previous = this.hotCache.get(id)?.rawAweme.statistics;
        for (const [key, value] of Object.entries(rawPatch)) {
          if (input.localRawKeys?.has(key)) continue;
          const before = rawStatValue(key, previous?.[key as keyof typeof previous]);
          const after = rawStatValue(key, value);
          if (Object.is(before, after)) continue;
          // 只保存有差异的键，恢复首读值后撤销冲突。缺失、null 和零不能互换。
          const changes = (input.rawBeforeChange ??= new Map());
          if (!changes.has(key)) changes.set(key, before);
          else if (Object.is(changes.get(key), after)) changes.delete(key);
        }
      }
      this.checkRuleReads(pending, id, { statsProjection: stats, snapshot });
    }
    if (this.waiting.size) this.trimWaiting();
  }

  private touchHotRecord(awemeId: string, record: HotAwemeRecord) {
    this.hotCache.delete(awemeId);
    this.hotCache.set(awemeId, record);
  }

  private touchColdRecord(awemeId: string, record: StoredColdRecord) {
    this.coldCache.delete(awemeId);
    this.coldCache.set(awemeId, record);
  }

  recordNetworkAweme(
    rawAweme: DouYinVideoAwemeInfoWithNetWork,
    options?: {
      awemeId?: string;
      projection?: Partial<DouYinVideoConversionInfo>;
      isFullProjection?: boolean;
      fullConversion?: DouYinVideoConversionInfo;
      recordMode?: "hot" | "cold";
      response?: AwemeResponse;
      scope?: DouYinVideoFilterRuleOptionScope;
    }
  ): boolean {
    const awemeId =
      options?.awemeId ?? rawAweme?.aweme_id ?? options?.fullConversion?.awemeId ?? options?.projection?.awemeId;
    if (typeof awemeId !== "string" || !awemeId) {
      return false;
    }
    const existingHot = this.hotCache.get(awemeId);
    const existingCold = this.coldCache.get(awemeId);
    const response = options?.response;
    if (response && !this.pending.has(response)) return false;
    const locked = response?.superseded.get(awemeId);
    if (locked === null || (locked && !existingHot && !existingCold)) return false;
    const patch = isStatsUpdate(rawAweme) || Boolean(locked?.content);
    let input = rawAweme;
    let projectionOnly = !!locked?.content;
    if (locked && patch) {
      // 已被后到完整内容替换时，旧视频仅能贡献未被覆盖的真实计数。
      const fields = Object.entries(rawAweme.statistics ?? {}).filter(
        ([key, value]) =>
          !locked.fields.has(key) && (!locked.content || (observedCount(value) !== undefined && countKeys.has(key)))
      );
      if (!fields.length) return false;
      projectionOnly ||= fields.every(([key, value]) => {
        if (locked.rawOnlyFields?.has(key)) return true;
        if (existingHot) {
          const raw = existingHot.rawAweme.statistics;
          return raw != null && Object.hasOwn(raw, key) && Object.is(Reflect.get(raw, key), value);
        }
        // 冷层只保留计数与缺失标记。有效数值在合并之后比较。
        const previous = existingCold!.snapshot;
        if (!countKeys.has(key)) return previous.discardedContent;
        return (
          !!previous.nullCounts?.includes(key) === (value === null) &&
          !!previous.invalidCounts?.includes(key) === invalidCount(value)
        );
      });
      input = { aweme_id: awemeId, statistics: Object.fromEntries(fields) } as NetworkVideo;
    } else if (locked) {
      input = retainNewerStats(rawAweme, locked.fields, existingHot?.rawAweme);
    }
    const previousSnapshot = existingHot?.snapshot ?? existingCold?.snapshot;
    const written = input.statistics;
    const previousStats = existingCold?.statsProjection ?? existingHot?.statsProjection;
    const statsProjection = extractStatsProjection(input, previousStats);
    // 迟到的增量不能覆盖较新原文。同值仍需登记写入顺序以约束更早响应，但不撤销已有命中。
    if (!projectionOnly && locked?.rawOnlyFields)
      input = retainNewerStats(input, locked.rawOnlyFields, existingHot?.rawAweme);
    const snapshot: Snapshot =
      projectionOnly && previousSnapshot
        ? projectedCounts.every((key) => previousStats?.[key] === statsProjection[key])
          ? previousSnapshot
          : Object.freeze({ ...previousSnapshot })
        : createSnapshot(input, patch, previousSnapshot, locked, response?.order ?? ++this.responseSeq, options?.scope);
    // 补全不提升 LRU，不重建已被淘汰的热层，也不让旧响应发布命中。
    const recordMode = locked ? "cold" : (options?.recordMode ?? "hot");
    // 冷层不会保留额外的原始字段，实际可读的计数及 null 始终单独校验。
    const writesRaw = patch && !projectionOnly && (existingHot || (!existingCold && recordMode === "hot"));
    const rawPatch = writesRaw ? input.statistics : undefined;
    this.noteWrite(awemeId, response, statsProjection, written, rawPatch, !patch, snapshot);
    if ((existingCold || existingHot) && patch) {
      if (existingHot) {
        existingHot.snapshot = snapshot;
        existingHot.statsProjection = statsProjection;
        if (rawPatch)
          existingHot.rawAweme = mergeStatsUpdate(existingHot.rawAweme, cloneAndOptionallyFreeze(input, false));
        if (recordMode === "hot") {
          existingHot.seq = ++this.recordSeq;
          this.touchHotRecord(awemeId, existingHot);
        }
      }
      if (existingCold) {
        existingCold.snapshot = snapshot;
        existingCold.statsProjection = statsProjection;
        if (!locked) this.touchColdRecord(awemeId, existingCold);
      }
      return !locked;
    }
    const fullConversion = locked
      ? undefined
      : (options?.fullConversion ??
        (options?.isFullProjection ? (options.projection as DouYinVideoConversionInfo | undefined) : undefined));
    // 仅热层持有对象。冷层单独采集计数时不复制媒体数组。
    if (recordMode === "hot" || existingHot) {
      const record: HotAwemeRecord = {
        snapshot,
        awemeId,
        rawAweme: cloneAndOptionallyFreeze(input, false),
        statsProjection,
        fullConversion: fullConversion && cloneAndOptionallyFreeze(fullConversion, false),
        seq: recordMode === "cold" && existingHot ? existingHot.seq : ++this.recordSeq,
      };
      if (recordMode === "hot") this.hotCache.delete(awemeId);
      this.hotCache.set(awemeId, record);
    }

    if (!locked && existingCold) {
      this.coldCache.delete(awemeId);
    }
    // 统计更新不覆盖已有内容。新摘要中的文本只采用原始观测值。
    if (!locked || existingCold) {
      const summary = extractColdRecord(awemeId, input, statsProjection, patch ? undefined : fullConversion);
      this.coldCache.set(awemeId, { ...summary, snapshot });
    }
    return !locked;
  }

  /**
   * Promote an existing aweme entry to the most-recently-used position.
   */
  touch(awemeId: string): boolean {
    let touched = false;
    const hot = this.hotCache.get(awemeId);
    if (hot) {
      this.touchHotRecord(awemeId, hot);
      touched = true;
    }
    const cold = this.coldCache.get(awemeId);
    if (cold) {
      this.touchColdRecord(awemeId, cold);
      touched = true;
    }
    return touched;
  }

  /**
   * Pin an awemeId so hot/cold eviction skips it while the user is viewing it.
   */
  pin(awemeId: string): boolean {
    if (typeof awemeId !== "string" || !awemeId) {
      return false;
    }
    this.pinnedAwemeIds.add(awemeId);
    this.touch(awemeId);
    return true;
  }

  unpin(awemeId: string): boolean {
    return this.pinnedAwemeIds.delete(awemeId);
  }

  /**
   * Replace the active pinned set (e.g. current + adjacent slides from PlayerRuntime).
   */
  setPinnedIds(awemeIds: Iterable<string> | (() => ReadonlySet<string>)) {
    this.pinnedAwemeIds.clear();
    this.resolvePins = typeof awemeIds === "function" ? awemeIds : undefined;
    if (typeof awemeIds === "function") return;
    for (const awemeId of awemeIds) {
      if (typeof awemeId === "string" && awemeId) {
        this.pinnedAwemeIds.add(awemeId);
        this.touch(awemeId);
      }
    }
  }

  // 完整清空会释放动态解析器。原播放器再次活动时保留新加的手动固定项。
  resumePlayerPins(resolve: () => ReadonlySet<string>) {
    this.resolvePins ??= resolve;
  }

  isPinned(awemeId: string): boolean {
    return this.pinnedAwemeIds.has(awemeId) || Boolean(this.resolvePins?.().has(awemeId));
  }

  getPinnedIds(): string[] {
    return Array.from(new Set([...this.pinnedAwemeIds, ...(this.resolvePins?.() ?? [])]));
  }

  // 淘汰截断原快照的补全链。同 ID 重新入场也不能接收上一次的媒体与命中。
  private invalidateEvicted(id: string, lastCopy = true) {
    for (const pending of this.pending) {
      if (lastCopy && pending.superseded.has(id)) pending.superseded.set(id, null);
      const input = pending.stats.get(id);
      if (!input) continue;
      // 淘汰可能发生在求值返回前。这里只登记丢失的输入，等实际读取集合确定后再判断。
      if (lastCopy) input.lost = "both";
      else input.lost ??= "hot";
      this.checkRuleReads(pending, id);
    }
  }

  trim(
    coldMaxLength: number = DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP,
    hotMaxLength: number = DEFAULT_HOT_AWEME_CACHE_MAX
  ): AwemeStoreTrimResult {
    const normalizedColdMax = Math.max(0, coldMaxLength);
    const normalizedHotMax = Math.max(0, Math.min(hotMaxLength, normalizedColdMax));
    const startedAt = DouYinPerformance.isEnabled() ? performance.now() : undefined;

    // 只在真正淘汰前解析一次动态邻居，两层使用同一份集合。节点重排无需依赖挂载事件。
    const needsPins =
      (normalizedHotMax > 0 && this.hotSize > normalizedHotMax) ||
      (normalizedColdMax > 0 && this.coldSize > normalizedColdMax);
    const active = needsPins ? this.resolvePins?.() : undefined;
    let hotRemoved = 0;
    if (normalizedHotMax === 0) {
      for (const key of this.hotCache.keys()) this.invalidateEvicted(key, !this.coldCache.has(key));
      hotRemoved = this.hotCache.size;
      this.hotCache.clear();
    } else if (this.hotCache.size > normalizedHotMax) {
      for (const key of this.hotCache.keys()) {
        if (this.hotCache.size <= normalizedHotMax) {
          break;
        }
        if (this.pinnedAwemeIds.has(key) || active?.has(key)) {
          continue;
        }
        this.invalidateEvicted(key, !this.coldCache.has(key));
        this.hotCache.delete(key);
        hotRemoved++;
      }
    }

    let coldRemoved = 0;
    if (normalizedColdMax === 0) {
      for (const key of this.coldCache.keys()) if (!this.hotCache.has(key)) this.invalidateEvicted(key);
      coldRemoved = this.coldCache.size;
      this.coldCache.clear();
    } else if (this.coldCache.size > normalizedColdMax) {
      for (const key of this.coldCache.keys()) {
        if (this.coldCache.size <= normalizedColdMax) {
          break;
        }
        if (this.pinnedAwemeIds.has(key) || active?.has(key)) {
          continue;
        }
        if (!this.hotCache.has(key)) this.invalidateEvicted(key);
        this.coldCache.delete(key);
        coldRemoved++;
      }
    }

    if (startedAt != null && (hotRemoved > 0 || coldRemoved > 0)) {
      DouYinPerformance.record("aweme.store.trim", performance.now() - startedAt, {
        hotMaxLength: normalizedHotMax,
        coldMaxLength: normalizedColdMax,
        hotRemoved,
        coldRemoved,
        hotRemaining: this.hotCache.size,
        coldRemaining: this.coldCache.size,
        pinnedCount: active ? new Set([...this.pinnedAwemeIds, ...active]).size : this.pinnedAwemeIds.size,
      });
    }

    return {
      hotRemoved,
      coldRemoved,
    };
  }

  has(awemeId: string): boolean {
    return this.hotCache.has(awemeId) || this.coldCache.has(awemeId);
  }

  hasHot(awemeId: string): boolean {
    return this.hotCache.has(awemeId);
  }

  delete(awemeId: string): boolean {
    this.invalidateEvicted(awemeId);
    const deletedHot = this.hotCache.delete(awemeId);
    const deletedCold = this.coldCache.delete(awemeId);
    this.pinnedAwemeIds.delete(awemeId);
    return deletedHot || deletedCold;
  }

  getHotIds(): string[] {
    return Array.from(this.hotCache.keys());
  }

  getRawAweme(awemeId: string, options?: AwemeStoreReadOptions): DouYinVideoAwemeInfoWithNetWork | undefined {
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    if (options?.touch) {
      this.touchHotRecord(awemeId, hot);
    }
    return cloneAndOptionallyFreeze(hot.rawAweme, Boolean(import.meta.env.DEV));
  }

  getRawSnapshot(
    awemeId: string,
    options?: AwemeStoreReadOptions
  ): Readonly<DouYinVideoAwemeInfoWithNetWork> | undefined {
    return this.getRawAweme(awemeId, options);
  }

  getStatsProjection(awemeId: string, options?: AwemeStoreReadOptions): AwemeStatsProjection | undefined {
    const cold = this.coldCache.get(awemeId);
    const hot = this.hotCache.get(awemeId);
    if (cold) {
      if (options?.touch) {
        this.touchColdRecord(awemeId, cold);
        if (hot) {
          this.touchHotRecord(awemeId, hot);
        }
      }
      return Object.freeze({ ...cold.statsProjection });
    }
    if (hot) {
      if (options?.touch) {
        this.touchHotRecord(awemeId, hot);
      }
      return Object.freeze({ ...hot.statsProjection });
    }
    return undefined;
  }

  getStats(awemeId: string, options?: AwemeStoreReadOptions): Readonly<AwemeStatsProjection> | undefined {
    return this.getStatsProjection(awemeId, options);
  }

  getColdRecord(awemeId: string, options?: AwemeStoreReadOptions): ColdAwemeRecord | undefined {
    const cold = this.coldCache.get(awemeId);
    if (!cold) {
      return undefined;
    }
    if (options?.touch) {
      this.touchColdRecord(awemeId, cold);
    }
    const { snapshot, ...summary } = cold;
    return Object.freeze({
      ...summary,
      statsProjection: Object.freeze({ ...cold.statsProjection }),
    });
  }

  getSummary(awemeId: string, options?: AwemeStoreReadOptions): AwemeSummaryEntry | undefined {
    const hot = this.hotCache.get(awemeId);
    const cold = this.coldCache.get(awemeId);
    if (!hot && !cold) {
      return undefined;
    }
    if (options?.touch) {
      if (hot) {
        this.touchHotRecord(awemeId, hot);
      }
      if (cold) {
        this.touchColdRecord(awemeId, cold);
      }
    }
    const baseCold = cold ?? extractColdRecord(awemeId, hot!.rawAweme, hot!.statsProjection, hot!.fullConversion);
    return Object.freeze({
      awemeId,
      index: hot?.seq ?? 0,
      statsProjection: Object.freeze({ ...baseCold.statsProjection }),
      nickname: baseCold.nickname,
      desc: baseCold.desc,
      isLive: baseCold.isLive,
      isAds: baseCold.isAds,
      isPicture: baseCold.isPicture,
      isMixInfo: baseCold.isMixInfo,
      isSeriesInfo: baseCold.isSeriesInfo,
      isProduct: baseCold.isProduct,
    });
  }

  private ensureFullConversionInternal(hot: HotAwemeRecord): DouYinVideoConversionInfo {
    if (!hot.fullConversion) {
      hot.fullConversion = this.transformer.parseAwemeInfoDictData(hot.rawAweme, "network", false);
    }
    const { collectCount, commentCount, diggCount, shareCount } = hot.statsProjection;
    const info = hot.fullConversion;
    info.collectCount = collectCount ?? info.collectCount;
    info.commentCount = commentCount ?? info.commentCount;
    info.diggCount = diggCount ?? info.diggCount;
    info.shareCount = shareCount ?? info.shareCount;
    return info;
  }

  getFullConversionInfo(awemeId: string, options?: AwemeStoreReadOptions): DouYinVideoConversionInfo | undefined {
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    if (options?.touch !== false) {
      this.touchHotRecord(awemeId, hot);
    }
    const conversion = this.ensureFullConversionInternal(hot);
    return cloneConversionReadView(conversion, Boolean(import.meta.env.DEV));
  }

  materializeFull(awemeId: string, options?: AwemeStoreReadOptions): Readonly<DouYinVideoConversionInfo> | undefined {
    return this.getFullConversionInfo(awemeId, options);
  }

  getResourceProjection(awemeId: string, options?: AwemeStoreReadOptions): AwemeResourceProjection | undefined {
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    if (options?.touch !== false) {
      this.touchHotRecord(awemeId, hot);
    }
    const conversion = this.ensureFullConversionInternal(hot);
    const freezeDeep = Boolean(import.meta.env.DEV);
    const videoBitRateList = cloneAndOptionallyFreeze(conversion.videoBitRateList ?? [], freezeDeep);
    const pictureList = cloneAndOptionallyFreeze(conversion.pictureList ?? [], freezeDeep);
    const musicBackUrlList = [...(conversion.musicBackUrlList ?? [])];
    return Object.freeze({
      awemeId,
      uid: conversion.uid,
      nickname: conversion.nickname,
      desc: conversion.desc,
      originDesc: conversion.originDesc,
      videoBitRateList: Object.freeze(videoBitRateList),
      pictureList: Object.freeze(pictureList),
      musicUrl: conversion.musicUrl,
      musicBackUrlList: Object.freeze(musicBackUrlList),
      musicAlbum: conversion.musicAlbum,
      musicAuthor: conversion.musicAuthor,
      musicTitle: conversion.musicTitle,
      musicDuration: conversion.musicDuration,
    });
  }

  getResources(awemeId: string, options?: AwemeStoreReadOptions): Readonly<AwemeResourceProjection> | undefined {
    return this.getResourceProjection(awemeId, options);
  }

  getHotEntry(awemeId: string, options?: AwemeStoreReadOptions): AwemeHotEntry | undefined {
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    const transformAwemeInfo = this.getFullConversionInfo(awemeId, options)!;
    const awemeInfo = cloneAndOptionallyFreeze(
      withKnownStats(hot.rawAweme, hot.statsProjection),
      Boolean(import.meta.env.DEV)
    );
    return Object.freeze({
      awemeInfo,
      transformAwemeInfo,
    });
  }

  /**
   * Read-only compatibility view returning a lazily materialized cloned conversion
   * entry for legacy `networkAwemeInfoMap` consumers without storing a second cache.
   */
  getLegacyView(awemeId: string, options?: AwemeStoreReadOptions): AwemeLegacyEntry | undefined {
    const entry = this.getHotEntry(awemeId, options);
    return entry && Object.freeze({ ...entry, index: this.hotCache.get(awemeId)!.seq });
  }

  get hotSize(): number {
    return this.hotCache.size;
  }

  get coldSize(): number {
    return this.coldCache.size;
  }

  clearAll() {
    // 先撤销旧事务，包括等待上游回调的响应，防止清空后被重新采集。
    for (const response of this.pending) response.detach();
    this.hotCache.clear();
    this.coldCache.clear();
    this.setPinnedIds([]);
    this.recordSeq = 0;
  }

  clear() {
    this.clearAll();
  }
}

/**
 * Compatibility adapter backing the legacy `DouYinVideoFilterState.networkAwemeInfoMap`
 * surface directly with `AwemeStore`:
 * - Does NOT expose global `clear()` so compatibility consumers cannot wipe shared store data.
 * - Enumeration (`values` / `entries` / `forEach` / `getItems`) returns lightweight summaries
 *   without triggering full conversion materialization across the hot cache.
 * - Full conversion requires explicit `materializeFull(id)` or single-item `get(id)`.
 */
export const createAwemeStoreLegacyAdapter = (store: AwemeStore): AwemeLegacyDictionaryAdapter => ({
  get length() {
    return store.hotSize;
  },
  has(awemeId: string) {
    return store.hasHot(awemeId);
  },
  get(awemeId: string) {
    return store.getLegacyView(awemeId);
  },
  materializeFull(awemeId: string) {
    return store.materializeFull(awemeId);
  },
  set(awemeId: string, value: Omit<AwemeLegacyEntry, "index"> & { index?: number }) {
    store.recordNetworkAweme(value.awemeInfo, {
      awemeId,
    });
  },
  delete(awemeId: string) {
    return store.delete(awemeId);
  },
  keys() {
    return store.getHotIds();
  },
  values() {
    const out: AwemeSummaryEntry[] = [];
    for (const id of store.getHotIds()) {
      const summary = store.getSummary(id, { touch: false });
      if (summary) {
        out.push(summary);
      }
    }
    return out;
  },
  entries() {
    const out: [string, AwemeSummaryEntry][] = [];
    for (const id of store.getHotIds()) {
      const summary = store.getSummary(id, { touch: false });
      if (summary) {
        out.push([id, summary]);
      }
    }
    return out;
  },
  forEach(callback: (value: AwemeSummaryEntry, key: string) => void) {
    for (const id of store.getHotIds()) {
      const summary = store.getSummary(id, { touch: false });
      if (summary) {
        callback(summary, id);
      }
    }
  },
  getItems() {
    const snapshot = new Map<string, AwemeSummaryEntry>();
    for (const id of store.getHotIds()) {
      const summary = store.getSummary(id, { touch: false });
      if (summary) {
        snapshot.set(id, summary);
      }
    }
    return snapshot;
  },
});

export const douYinAwemeStore = new AwemeStore();

DouYinPerformance.registerBenchmarkReset("awemeStore", () => {
  douYinAwemeStore.clearAll();
});
