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
import { AwemeInfoTransformer, isNetworkAwemeAds } from "../filter/AwemeInfoTransformer";

export type AwemeStatsProjection = {
  collectCount: number;
  commentCount: number;
  diggCount: number;
  shareCount: number;
};

export type AwemeResourceProjection = {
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

type HotAwemeRecord = {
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

const cloneAndOptionallyFreeze = <T>(input: T, freeze: boolean, maxDepth: number = 10): T => {
  const seen = new WeakMap<object, unknown>();
  const visit = (value: unknown, depth: number): unknown => {
    if (value === null || value === undefined || typeof value !== "object") {
      return value;
    }
    if (depth >= maxDepth) {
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
        cloned[index] = visit(value[index], depth + 1);
      }
      return freeze ? Object.freeze(cloned) : cloned;
    }
    const out: Record<string, unknown> = {};
    seen.set(obj, out);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      out[key] = visit((value as Record<string, unknown>)[key], depth + 1);
    }
    return freeze ? Object.freeze(out) : out;
  };
  return visit(input, 0) as T;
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

const extractStatsProjection = (
  rawAweme: DouYinVideoAwemeInfoWithNetWork,
  fullConversion?: DouYinVideoConversionInfo
): AwemeStatsProjection => {
  const statistics = rawAweme?.statistics;
  return {
    collectCount: statistics?.collect_count ?? fullConversion?.collectCount ?? 0,
    commentCount: statistics?.comment_count ?? fullConversion?.commentCount ?? 0,
    diggCount: statistics?.digg_count ?? fullConversion?.diggCount ?? 0,
    shareCount: statistics?.share_count ?? fullConversion?.shareCount ?? 0,
  };
};

const extractColdRecord = (
  awemeId: string,
  rawAweme: DouYinVideoAwemeInfoWithNetWork,
  statsProjection: AwemeStatsProjection,
  fullConversion?: DouYinVideoConversionInfo
): ColdAwemeRecord => ({
  awemeId,
  statsProjection,
  nickname: fullConversion?.nickname ?? rawAweme?.author?.nickname,
  desc: fullConversion?.desc ?? rawAweme?.desc,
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

export class AwemeStore implements ReadonlyAwemeRepository, AwemeRepositoryWriter, AwemeRepositoryAdmin {
  private readonly hotCache = new Map<string, HotAwemeRecord>();
  private readonly coldCache = new Map<string, ColdAwemeRecord>();
  private readonly pinnedAwemeIds = new Set<string>();
  private readonly transformer: AwemeInfoTransformer;
  private recordSeq = 0;

  constructor(transformer = new AwemeInfoTransformer()) {
    this.transformer = transformer;
  }

  private touchHotRecord(awemeId: string, record: HotAwemeRecord) {
    this.hotCache.delete(awemeId);
    this.hotCache.set(awemeId, record);
  }

  private touchColdRecord(awemeId: string, record: ColdAwemeRecord) {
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
    }
  ): boolean {
    const awemeId =
      options?.awemeId ?? rawAweme?.aweme_id ?? options?.fullConversion?.awemeId ?? options?.projection?.awemeId;
    if (typeof awemeId !== "string" || !awemeId) {
      return false;
    }
    const fullConversion =
      options?.fullConversion ??
      (options?.isFullProjection ? (options.projection as DouYinVideoConversionInfo | undefined) : undefined);
    const statsProjection = extractStatsProjection(rawAweme, fullConversion);
    const recordMode = options?.recordMode ?? "hot";

    if (recordMode === "hot") {
      if (this.hotCache.has(awemeId)) {
        this.hotCache.delete(awemeId);
      }
      this.hotCache.set(awemeId, {
        awemeId,
        rawAweme,
        statsProjection,
        fullConversion,
        seq: ++this.recordSeq,
      });
    } else {
      const existingHot = this.hotCache.get(awemeId);
      if (existingHot) {
        existingHot.statsProjection = statsProjection;
        existingHot.rawAweme = rawAweme;
        existingHot.fullConversion = fullConversion;
      }
    }

    if (this.coldCache.has(awemeId)) {
      this.coldCache.delete(awemeId);
    }
    // Only reuse fullConversion for cold records; sparse filter projections must never
    // mask true cold-layer boolean flags.
    this.coldCache.set(awemeId, extractColdRecord(awemeId, rawAweme, statsProjection, fullConversion));
    return true;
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
  setPinnedIds(awemeIds: Iterable<string>) {
    this.pinnedAwemeIds.clear();
    for (const awemeId of awemeIds) {
      if (typeof awemeId === "string" && awemeId) {
        this.pinnedAwemeIds.add(awemeId);
        this.touch(awemeId);
      }
    }
  }

  isPinned(awemeId: string): boolean {
    return this.pinnedAwemeIds.has(awemeId);
  }

  getPinnedIds(): string[] {
    return Array.from(this.pinnedAwemeIds);
  }

  trim(
    coldMaxLength: number = DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP,
    hotMaxLength: number = DEFAULT_HOT_AWEME_CACHE_MAX
  ): AwemeStoreTrimResult {
    const normalizedColdMax = Math.max(0, coldMaxLength);
    const normalizedHotMax = Math.max(0, Math.min(hotMaxLength, normalizedColdMax));
    const startedAt = DouYinPerformance.isEnabled() ? performance.now() : undefined;

    let hotRemoved = 0;
    if (normalizedHotMax === 0) {
      hotRemoved = this.hotCache.size;
      this.hotCache.clear();
    } else if (this.hotCache.size > normalizedHotMax) {
      for (const key of this.hotCache.keys()) {
        if (this.hotCache.size <= normalizedHotMax) {
          break;
        }
        if (this.pinnedAwemeIds.has(key)) {
          continue;
        }
        this.hotCache.delete(key);
        hotRemoved++;
      }
    }

    let coldRemoved = 0;
    if (normalizedColdMax === 0) {
      coldRemoved = this.coldCache.size;
      this.coldCache.clear();
    } else if (this.coldCache.size > normalizedColdMax) {
      for (const key of this.coldCache.keys()) {
        if (this.coldCache.size <= normalizedColdMax) {
          break;
        }
        if (this.pinnedAwemeIds.has(key)) {
          continue;
        }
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
        pinnedCount: this.pinnedAwemeIds.size,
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
    return Object.freeze({
      ...cold,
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
    return hot.fullConversion;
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
    const awemeInfo = cloneAndOptionallyFreeze(hot.rawAweme, Boolean(import.meta.env.DEV));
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
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    const transformAwemeInfo = this.getFullConversionInfo(awemeId, options)!;
    const awemeInfo = cloneAndOptionallyFreeze(hot.rawAweme, Boolean(import.meta.env.DEV));
    return Object.freeze({
      awemeInfo,
      transformAwemeInfo,
      index: hot.seq,
    });
  }

  get hotSize(): number {
    return this.hotCache.size;
  }

  get coldSize(): number {
    return this.coldCache.size;
  }

  clearAll() {
    this.hotCache.clear();
    this.coldCache.clear();
    this.pinnedAwemeIds.clear();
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
  douYinAwemeStore.clear();
});
