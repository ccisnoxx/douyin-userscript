/**
 * Shared Aweme data store decoupled from the video filter feature.
 *
 * Uses a two-tier LRU cache:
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
  videoBitRateList: DouYinVideoConversionInfo["videoBitRateList"];
  pictureList: DouYinVideoConversionInfo["pictureList"];
  musicUrl?: string;
  musicBackUrlList: string[];
  musicAlbum?: string;
  musicAuthor?: string;
  musicTitle?: string;
  musicDuration?: number;
};

export type AwemeHotEntry = {
  awemeInfo: DouYinVideoAwemeInfoWithNetWork;
  transformAwemeInfo: DouYinVideoConversionInfo;
};

type HotAwemeRecord = {
  awemeId: string;
  rawAweme: DouYinVideoAwemeInfoWithNetWork;
  statsProjection: AwemeStatsProjection;
  fullConversion?: DouYinVideoConversionInfo;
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

export const DEFAULT_HOT_AWEME_CACHE_MAX = 64;
export const DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP = 500;
export const DEFAULT_COLD_AWEME_CACHE_MAX_MOBILE = 250;

const extractStatsProjection = (
  rawAweme: DouYinVideoAwemeInfoWithNetWork,
  projection?: Partial<DouYinVideoConversionInfo>
): AwemeStatsProjection => {
  const statistics = rawAweme?.statistics;
  return {
    collectCount: statistics?.collect_count ?? projection?.collectCount ?? 0,
    commentCount: statistics?.comment_count ?? projection?.commentCount ?? 0,
    diggCount: statistics?.digg_count ?? projection?.diggCount ?? 0,
    shareCount: statistics?.share_count ?? projection?.shareCount ?? 0,
  };
};

const extractColdRecord = (
  awemeId: string,
  rawAweme: DouYinVideoAwemeInfoWithNetWork,
  statsProjection: AwemeStatsProjection,
  projection?: Partial<DouYinVideoConversionInfo>
): ColdAwemeRecord => ({
  awemeId,
  statsProjection,
  nickname: projection?.nickname ?? rawAweme?.author?.nickname,
  desc: projection?.desc ?? rawAweme?.desc,
  isLive: projection?.isLive ?? (typeof rawAweme?.cell_room === "object" && rawAweme.cell_room != null),
  isAds: projection?.isAds ?? isNetworkAwemeAds(rawAweme),
  isPicture: projection?.isPicture ?? rawAweme?.aweme_type === 68,
  isMixInfo:
    projection?.isMixInfo ??
    (typeof rawAweme?.mix_info === "object" && rawAweme.mix_info != null && Object.keys(rawAweme.mix_info).length > 0),
  isSeriesInfo:
    projection?.isSeriesInfo ??
    (typeof rawAweme?.series_info === "object" &&
      rawAweme.series_info != null &&
      typeof rawAweme.series_info.series_name === "string" &&
      rawAweme.series_info.series_content_types != null),
  isProduct:
    projection?.isProduct ??
    (typeof rawAweme?.entertainment_product_info?.buy_schema === "string" ||
      typeof rawAweme?.entertainment_product_info?.buy_panel_schema === "string"),
});

export class AwemeStore {
  private readonly hotCache = new Map<string, HotAwemeRecord>();
  private readonly coldCache = new Map<string, ColdAwemeRecord>();
  private readonly transformer: AwemeInfoTransformer;

  constructor(transformer = new AwemeInfoTransformer()) {
    this.transformer = transformer;
  }

  recordNetworkAweme(
    rawAweme: DouYinVideoAwemeInfoWithNetWork,
    options?: {
      awemeId?: string;
      projection?: Partial<DouYinVideoConversionInfo>;
      isFullProjection?: boolean;
    }
  ): boolean {
    const awemeId = options?.awemeId ?? rawAweme?.aweme_id ?? options?.projection?.awemeId;
    if (typeof awemeId !== "string" || !awemeId) {
      return false;
    }
    const statsProjection = extractStatsProjection(rawAweme, options?.projection);
    const fullConversion = options?.isFullProjection
      ? (options.projection as DouYinVideoConversionInfo | undefined)
      : undefined;

    if (this.hotCache.has(awemeId)) {
      this.hotCache.delete(awemeId);
    }
    this.hotCache.set(awemeId, {
      awemeId,
      rawAweme,
      statsProjection,
      fullConversion,
    });

    if (this.coldCache.has(awemeId)) {
      this.coldCache.delete(awemeId);
    }
    // Only reuse projection for cold records when it is a full projection; partial declarative
    // projections leave unreferenced boolean flags at template `false` defaults.
    this.coldCache.set(awemeId, extractColdRecord(awemeId, rawAweme, statsProjection, fullConversion));
    return true;
  }

  trim(
    coldMaxLength: number = DEFAULT_COLD_AWEME_CACHE_MAX_DESKTOP,
    hotMaxLength: number = DEFAULT_HOT_AWEME_CACHE_MAX
  ): AwemeStoreTrimResult {
    const normalizedColdMax = Math.max(0, coldMaxLength);
    const normalizedHotMax = Math.max(0, Math.min(hotMaxLength, normalizedColdMax));
    const startedAt = DouYinPerformance.isEnabled() ? performance.now() : undefined;

    let hotRemoved = 0;
    while (this.hotCache.size > normalizedHotMax) {
      const oldest = this.hotCache.keys().next();
      if (oldest.done) break;
      this.hotCache.delete(oldest.value);
      hotRemoved++;
    }

    let coldRemoved = 0;
    while (this.coldCache.size > normalizedColdMax) {
      const oldest = this.coldCache.keys().next();
      if (oldest.done) break;
      this.coldCache.delete(oldest.value);
      coldRemoved++;
    }

    if (startedAt != null && (hotRemoved > 0 || coldRemoved > 0)) {
      DouYinPerformance.record("aweme.store.trim", performance.now() - startedAt, {
        hotMaxLength: normalizedHotMax,
        coldMaxLength: normalizedColdMax,
        hotRemoved,
        coldRemoved,
        hotRemaining: this.hotCache.size,
        coldRemaining: this.coldCache.size,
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

  getRawAweme(awemeId: string): DouYinVideoAwemeInfoWithNetWork | undefined {
    return this.hotCache.get(awemeId)?.rawAweme;
  }

  getStatsProjection(awemeId: string): AwemeStatsProjection | undefined {
    return this.hotCache.get(awemeId)?.statsProjection ?? this.coldCache.get(awemeId)?.statsProjection;
  }

  getColdRecord(awemeId: string): ColdAwemeRecord | undefined {
    return this.coldCache.get(awemeId);
  }

  getFullConversionInfo(awemeId: string): DouYinVideoConversionInfo | undefined {
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    if (!hot.fullConversion) {
      hot.fullConversion = this.transformer.parseAwemeInfoDictData(hot.rawAweme, "network", false);
    }
    return hot.fullConversion;
  }

  getResourceProjection(awemeId: string): AwemeResourceProjection | undefined {
    const conversion = this.getFullConversionInfo(awemeId);
    if (!conversion) {
      return undefined;
    }
    return {
      videoBitRateList: conversion.videoBitRateList,
      pictureList: conversion.pictureList,
      musicUrl: conversion.musicUrl,
      musicBackUrlList: conversion.musicBackUrlList,
      musicAlbum: conversion.musicAlbum,
      musicAuthor: conversion.musicAuthor,
      musicTitle: conversion.musicTitle,
      musicDuration: conversion.musicDuration,
    };
  }

  getHotEntry(awemeId: string): AwemeHotEntry | undefined {
    const hot = this.hotCache.get(awemeId);
    if (!hot) {
      return undefined;
    }
    const transformAwemeInfo = this.getFullConversionInfo(awemeId)!;
    return {
      awemeInfo: hot.rawAweme,
      transformAwemeInfo,
    };
  }

  get hotSize(): number {
    return this.hotCache.size;
  }

  get coldSize(): number {
    return this.coldCache.size;
  }

  clear() {
    this.hotCache.clear();
    this.coldCache.clear();
  }
}

export const douYinAwemeStore = new AwemeStore();

DouYinPerformance.registerBenchmarkReset("awemeStore", () => {
  douYinAwemeStore.clear();
});
