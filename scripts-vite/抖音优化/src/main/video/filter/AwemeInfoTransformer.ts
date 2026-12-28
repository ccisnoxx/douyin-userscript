/**
 * Converts Douyin DOM/network aweme payloads into either a full
 * `DouYinVideoConversionInfo` or a sparse `FilterProjection` whose unprojected
 * fields remain explicitly absent rather than masquerading as default values.
 */
import { log, utils } from "@/env";
import type {
  DouYinVideoAwemeInfoWithDOM,
  DouYinVideoAwemeInfoWithNetWork,
  DouYinVideoConversionInfo,
} from "../../../../types/DouYinVideoType";
import type { FilterField, FilterProjection } from "./DouYinVideoFilterTypes";

export type { FilterField, FilterProjection };

type VideoBitRateItem = DouYinVideoConversionInfo["videoBitRateList"][number];

const LIVE_RAWDATA_FIELDS: readonly FilterField[] = [
  "liveStreamRoomId",
  "liveStreamRoomTitle",
  "liveStreamNickName",
  "liveStreamRoomUserCount",
  "liveStreamRoomDynamicSpliceLabel",
];

const VIDEO_TAG_FIELDS: readonly FilterField[] = ["videoTag", "videoTagId"];
const SERIES_FIELDS: readonly FilterField[] = ["isSeriesInfo", "seriesInfoName", "seriesInfoContentTypes"];
const MIX_FIELDS: readonly FilterField[] = ["isMixInfo", "mixInfoName", "mixInfoDesc"];
const PRODUCT_FIELDS: readonly FilterField[] = ["isProduct", "productId", "productTitle"];
const MUSIC_PLAY_FIELDS: readonly FilterField[] = ["musicUrl", "musicBackUrlList"];

export const isFilterProjection = (value: unknown): value is FilterProjection => {
  return (
    typeof value === "object" &&
    value != null &&
    "projectedFields" in value &&
    (value as { projectedFields?: unknown }).projectedFields instanceof Set
  );
};

const needsField = (requiredFields: ReadonlySet<FilterField> | undefined, field: FilterField) => {
  return requiredFields == null || requiredFields.has(field);
};

const needsAnyField = (requiredFields: ReadonlySet<FilterField> | undefined, fields: readonly FilterField[]) => {
  if (requiredFields == null) {
    return true;
  }
  for (let index = 0; index < fields.length; index++) {
    if (requiredFields.has(fields[index])) {
      return true;
    }
  }
  return false;
};

const isNonEmptyObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value != null && !Array.isArray(value) && Object.keys(value).length > 0;
};

const getVideoBitRateDedupKey = (item: VideoBitRateItem) => {
  return [
    item.width ?? "",
    item.height ?? "",
    item.fps ?? "",
    item.format ?? "",
    item.isH265 ?? "",
    item.qualityType ?? "",
  ].join(":");
};

const shouldReplaceVideoBitRateItem = (existing: VideoBitRateItem, candidate: VideoBitRateItem) => {
  if (candidate.dataSize !== existing.dataSize) {
    return candidate.dataSize > existing.dataSize;
  }
  return (candidate.bitRate ?? 0) > (existing.bitRate ?? 0);
};

const finalizeVideoBitRateList = (items: VideoBitRateItem[]): VideoBitRateItem[] => {
  const dedupMap = new Map<string, VideoBitRateItem>();
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const key = getVideoBitRateDedupKey(item);
    const existing = dedupMap.get(key);
    if (!existing || shouldReplaceVideoBitRateItem(existing, item)) {
      dedupMap.set(key, item);
    }
  }
  const result = Array.from(dedupMap.values(), (item) => {
    if (typeof item.url === "string" && item.url.startsWith("http:")) {
      item.url = item.url.replace("http:", "");
    }
    return item;
  });
  // 按视频宽度（再按高度与体积）降序排序
  result.sort((a, b) => {
    const widthDiff = (b.width ?? 0) - (a.width ?? 0);
    if (widthDiff !== 0) return widthDiff;
    const heightDiff = (b.height ?? 0) - (a.height ?? 0);
    if (heightDiff !== 0) return heightDiff;
    return (b.dataSize ?? 0) - (a.dataSize ?? 0);
  });
  return result;
};

export const isNetworkAwemeAds = (
  awemeInfoWithNetWork: DouYinVideoAwemeInfoWithNetWork | null | undefined,
  showLog: boolean = false
): boolean => {
  if (!awemeInfoWithNetWork || typeof awemeInfoWithNetWork !== "object") {
    return false;
  }
  if (awemeInfoWithNetWork.is_ads) {
    if (showLog) {
      log.success("广告: is_ads is true");
    }
    return true;
  }
  if (typeof awemeInfoWithNetWork.raw_ad_data === "string" && utils.isNotNull(awemeInfoWithNetWork.raw_ad_data)) {
    if (showLog) {
      log.success("广告: raw_ad_data is not null");
    }
    return true;
  }
  if (typeof awemeInfoWithNetWork.web_raw_data === "string") {
    const web_raw_data = utils.toJSON<{
      brand_ad: string;
      recommend_score: {
        is_ad: number;
      };
    }>(awemeInfoWithNetWork.web_raw_data);
    if (typeof web_raw_data?.brand_ad === "string") {
      const brand_ad = utils.toJSON<{
        is_ad: number;
      }>(web_raw_data.brand_ad);
      const is_ad = brand_ad?.is_ad;
      if (is_ad) {
        if (showLog) {
          log.success("广告: web_raw_data.brand_ad.is_ad is " + is_ad);
        }
        return true;
      }
    }
  }
  return false;
};

const isDomAwemeAds = (awemeInfoWithDOM: DouYinVideoAwemeInfoWithDOM, showLog: boolean = false): boolean => {
  if (awemeInfoWithDOM.isAds) {
    if (showLog) {
      log.success("广告: isAds is true");
    }
    return true;
  }
  if (typeof awemeInfoWithDOM?.rawAdData === "string" && utils.isNotNull(awemeInfoWithDOM.rawAdData)) {
    if (showLog) {
      log.success("广告: rawAdData is not null");
    }
    return true;
  }
  if (awemeInfoWithDOM?.webRawData) {
    if (awemeInfoWithDOM.webRawData?.brandAd?.is_ad) {
      if (showLog) {
        log.success("广告: webRawData.brandAd.is_ad is 1");
      }
      return true;
    }
    if (awemeInfoWithDOM?.webRawData?.insertInfo?.is_ad) {
      if (showLog) {
        log.success("广告: webRawData.insertInfo.is_ad is true");
      }
      return true;
    }
  }
  return false;
};

const parseNetworkVideoBitRateList = (
  bitRateList: NonNullable<DouYinVideoAwemeInfoWithNetWork["video"]>["bit_rate"],
  cover: string
) => {
  const list: DouYinVideoConversionInfo["videoBitRateList"] = [];
  if (!Array.isArray(bitRateList)) return list;
  bitRateList.forEach((item) => {
    let url = "";
    const backUrl: string[] = [];
    const url_list = item?.play_addr?.url_list;
    if (Array.isArray(url_list)) {
      for (let index = 0; index < url_list.length; index++) {
        const candidateUrl = url_list[index];
        if (typeof candidateUrl !== "string" || !utils.isNotNull(candidateUrl)) {
          continue;
        }
        if (!url) {
          url = candidateUrl;
        } else if (candidateUrl !== url && !backUrl.includes(candidateUrl)) {
          backUrl.push(candidateUrl);
        }
      }
    }

    const videoBitRateListItem: VideoBitRateItem = {
      cover,
      bitRate: item.bit_rate,
      dataSize: item?.play_addr?.data_size ?? 0,
      format: item.format,
      isH265: item.is_h265,
      fps: item.FPS,
      gearName: item.gear_name,
      qualityType: item.quality_type,
      width: item?.play_addr?.width,
      height: item?.play_addr?.height,
      url,
      backUrl,
    };
    list.push(videoBitRateListItem);
  });
  return finalizeVideoBitRateList(list);
};

const parseDomVideoBitRateList = (bitRateList: DouYinVideoAwemeInfoWithDOM["video"]["bitRateList"], cover: string) => {
  const list: DouYinVideoConversionInfo["videoBitRateList"] = [];
  if (!Array.isArray(bitRateList)) return list;
  bitRateList.forEach((item) => {
    let url = typeof item?.playApi === "string" && utils.isNotNull(item.playApi) ? item.playApi : "";
    const backUrl: string[] = [];
    const url_list = item?.playAddr;
    if (Array.isArray(url_list)) {
      for (let index = 0; index < url_list.length; index++) {
        const entry = url_list[index] as { src?: unknown } | string | null | undefined;
        const candidateUrl = typeof entry === "string" ? entry : entry?.src;
        if (typeof candidateUrl === "string" && utils.isNotNull(candidateUrl)) {
          if (!url) {
            url = candidateUrl;
          } else if (candidateUrl !== url && !backUrl.includes(candidateUrl)) {
            backUrl.push(candidateUrl);
          }
        }
      }
    }
    const videoBitRateListItem: VideoBitRateItem = {
      cover,
      bitRate: item.bitRate,
      dataSize: item.dataSize ?? 0,
      format: item.format,
      isH265: item.isH265,
      fps: item.fps,
      gearName: item.gearName,
      qualityType: item.qualityType,
      width: item.width,
      height: item.height,
      url,
      backUrl,
    };
    list.push(videoBitRateListItem);
  });
  return finalizeVideoBitRateList(list);
};

// 仅用于规则输入的轻量摘要。用独立标记保留已知属性，避免构造不存在的媒体字段。
const summaryFlags = ["isLive", "isAds", "isPicture", "isMixInfo", "isSeriesInfo", "isProduct"] as const;
// 只有数值观测能替换已知计数。函数原文仍可以包含 null 或异常类型。
export const observedCount = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

export const knownRuleCounts = Symbol("knownRuleCounts");
export const coldRuleFlags = Symbol("coldRuleFlags");
const coldFields = new Set<string>(["desc", "originDesc", "nickname", ...summaryFlags]);
export const isColdRuleField = (field: string) => coldFields.has(field);
type RuleInput = DouYinVideoAwemeInfoWithNetWork & {
  [knownRuleCounts]?: Partial<
    Pick<DouYinVideoConversionInfo, "commentCount" | "diggCount" | "shareCount" | "collectCount">
  >;
  [coldRuleFlags]?: Pick<DouYinVideoConversionInfo, (typeof summaryFlags)[number]>;
};

export const originalCaption = (text: string) => text.replace(/ #(.+) /g, "").replace(/#(.+)/g, "");

const populateAwemeFields = (
  data: Partial<DouYinVideoConversionInfo>,
  awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
  from: "dom" | "network",
  showLog: boolean,
  requiredFields?: ReadonlySet<FilterField>
) => {
  if (from === "network") {
    const awemeInfoWithNetWork = awemeInfo as RuleInput;
    const authorInfo = awemeInfoWithNetWork?.author;
    const statistics = awemeInfoWithNetWork?.statistics;
    const inherited = awemeInfoWithNetWork[knownRuleCounts];
    const video = awemeInfoWithNetWork?.video;
    data.awemeId = awemeInfoWithNetWork.aweme_id;
    if (needsField(requiredFields, "nickname")) {
      data.nickname = String(authorInfo?.nickname ?? "");
    }
    if (needsField(requiredFields, "uid")) {
      data.uid = String(authorInfo?.uid ?? "");
    }
    const needDesc = needsField(requiredFields, "desc");
    const needOriginDesc = needsField(requiredFields, "originDesc");
    if (needDesc || needOriginDesc) {
      const descText = String(awemeInfoWithNetWork.desc ?? "");
      if (needDesc) {
        data.desc = descText;
      }
      if (needOriginDesc) {
        data.originDesc = originalCaption(descText);
      }
    }
    if (needsField(requiredFields, "width")) {
      data.width = typeof video?.width === "number" ? video.width : 0;
    }
    if (needsField(requiredFields, "height")) {
      data.height = typeof video?.height === "number" ? video.height : 0;
    }
    if (needsField(requiredFields, "musicAlbum")) {
      data.musicAlbum = awemeInfoWithNetWork?.music?.album;
    }
    if (needsField(requiredFields, "musicAuthor")) {
      data.musicAuthor = awemeInfoWithNetWork?.music?.author;
    }
    if (needsField(requiredFields, "musicDuration")) {
      data.musicDuration = awemeInfoWithNetWork?.music?.duration ?? 0;
    }
    if (needsField(requiredFields, "musicTitle")) {
      data.musicTitle = awemeInfoWithNetWork?.music?.title;
    }
    if (needsField(requiredFields, "collectCount")) {
      data.collectCount = observedCount(statistics?.collect_count) ?? inherited?.collectCount ?? 0;
    }
    if (needsField(requiredFields, "commentCount")) {
      data.commentCount = observedCount(statistics?.comment_count) ?? inherited?.commentCount ?? 0;
    }
    if (needsField(requiredFields, "diggCount")) {
      data.diggCount = observedCount(statistics?.digg_count) ?? inherited?.diggCount ?? 0;
    }
    if (needsField(requiredFields, "shareCount")) {
      data.shareCount = observedCount(statistics?.share_count) ?? inherited?.shareCount ?? 0;
    }
    const isPicture = awemeInfoWithNetWork.aweme_type === 68;
    if (needsField(requiredFields, "isPicture")) {
      data.isPicture = isPicture;
    }
    if (needsField(requiredFields, "duration")) {
      data.duration = isPicture ? void 0 : video?.duration;
    }
    if (needsField(requiredFields, "authorCustomVerify")) {
      data.authorCustomVerify = authorInfo?.custom_verify || "";
    }
    if (needsField(requiredFields, "authorEnterpriseVerifyReason")) {
      data.authorEnterpriseVerifyReason = authorInfo?.enterprise_verify_reason || "";
    }
    if (needsField(requiredFields, "isFollow")) {
      data.isFollow = Boolean(authorInfo?.follow_status);
    }

    // 获取发布时间
    if (needsField(requiredFields, "createTime")) {
      if (typeof awemeInfoWithNetWork.create_time === "number") {
        let createTime = awemeInfoWithNetWork.create_time;
        if (createTime > 0 && createTime < 1000000000000) {
          createTime = createTime * 1000;
        }
        data.createTime = createTime;
      } else {
        data.createTime = void 0;
      }
    }

    // 判断是否是广告
    if (needsField(requiredFields, "isAds")) {
      data.isAds = isNetworkAwemeAds(awemeInfoWithNetWork, showLog);
    }

    // 直播间
    const needIsLive = needsField(requiredFields, "isLive");
    const needLiveRaw = needsAnyField(requiredFields, LIVE_RAWDATA_FIELDS);
    if (needIsLive) {
      data.isLive = false;
    }
    if (
      (needIsLive || needLiveRaw) &&
      typeof awemeInfoWithNetWork?.cell_room === "object" &&
      awemeInfoWithNetWork?.cell_room != null
    ) {
      if (needIsLive) {
        data.isLive = true;
      }
      if (showLog) {
        log.success("直播间: cell_room is not null");
      }
      if (needLiveRaw) {
        let rawdata;
        if (typeof awemeInfoWithNetWork.cell_room.rawdata === "string") {
          rawdata = utils.toJSON<{
            id_str: string;
            title: string;
            user_count: number;
            owner: {
              avatar_thumb: {
                uri: string;
                url_list: string[];
              };
              id_str: string;
              sec_uid: string;
              web_rid: string;
              nickname: string;
            };
            dynamic_label: {
              splice_label: {
                text: string;
              };
            };
          }>(awemeInfoWithNetWork.cell_room.rawdata);
        }
        if (typeof rawdata == "object" && rawdata != null) {
          if (needsField(requiredFields, "liveStreamRoomId")) {
            data.liveStreamRoomId = typeof rawdata?.owner?.web_rid === "string" ? rawdata.owner.web_rid : void 0;
          }
          if (needsField(requiredFields, "liveStreamRoomTitle")) {
            data.liveStreamRoomTitle = typeof rawdata?.title === "string" ? rawdata.title : void 0;
          }
          if (needsField(requiredFields, "liveStreamNickName")) {
            data.liveStreamNickName = typeof rawdata?.owner?.nickname === "string" ? rawdata.owner.nickname : void 0;
          }
          if (needsField(requiredFields, "liveStreamRoomUserCount")) {
            data.liveStreamRoomUserCount = typeof rawdata?.user_count === "number" ? rawdata.user_count : void 0;
          }
          if (needsField(requiredFields, "liveStreamRoomDynamicSpliceLabel")) {
            const label = rawdata?.dynamic_label?.splice_label?.text;
            data.liveStreamRoomDynamicSpliceLabel = typeof label === "string" ? label : void 0;
          }
        }
      }
    }

    // 文案标签
    if (needsField(requiredFields, "textExtra")) {
      const textExtra: string[] = [];
      if (Array.isArray(awemeInfoWithNetWork?.text_extra)) {
        awemeInfoWithNetWork.text_extra.forEach((item) => {
          const tagName = item?.hashtag_name;
          if (typeof tagName === "string" && tagName.trim() != "") {
            textExtra.push(tagName);
          }
        });
      }
      data.textExtra = textExtra;
    }

    // 视频标签
    if (needsAnyField(requiredFields, VIDEO_TAG_FIELDS)) {
      const needTag = needsField(requiredFields, "videoTag");
      const needTagId = needsField(requiredFields, "videoTagId");
      const videoTag: string[] = [];
      const videoTagId: string[] = [];
      if (Array.isArray(awemeInfoWithNetWork.video_tag)) {
        awemeInfoWithNetWork.video_tag.forEach((item) => {
          const tagName = item?.tag_name;
          const tagId = item?.tag_id;
          if (needTag && typeof tagName === "string" && tagName.trim() != "") {
            videoTag.push(tagName);
          }
          if (needTagId && (typeof tagId === "number" || typeof tagId === "string")) {
            const tagTdStr = tagId.toString();
            if (tagTdStr.trim() != "" && tagTdStr != "0") {
              videoTagId.push(tagTdStr);
            }
          }
        });
      }
      if (needTag) {
        data.videoTag = videoTag;
      }
      if (needTagId) {
        data.videoTagId = videoTagId;
      }
    }

    // 如果风险提示内容是空的，赋值为undefined
    if (needsField(requiredFields, "riskInfoContent")) {
      const risk_infos = awemeInfoWithNetWork?.risk_infos;
      if (
        (typeof risk_infos?.content === "string" && risk_infos?.content.trim() === "") ||
        typeof risk_infos?.content !== "string"
      ) {
        data.riskInfoContent = void 0;
      } else {
        data.riskInfoContent = risk_infos?.content;
      }
    }

    /** 短剧信息 */
    if (needsAnyField(requiredFields, SERIES_FIELDS)) {
      const needIsSeries = needsField(requiredFields, "isSeriesInfo");
      const needSeriesName = needsField(requiredFields, "seriesInfoName");
      const needSeriesTypes = needsField(requiredFields, "seriesInfoContentTypes");
      if (needIsSeries) {
        data.isSeriesInfo = false;
      }
      if (needSeriesTypes) {
        data.seriesInfoContentTypes = [];
      }
      const series_info = awemeInfoWithNetWork?.series_info;
      if (typeof series_info === "object" && series_info != null) {
        const seriesName = typeof series_info?.series_name === "string" ? series_info.series_name : void 0;
        if (needSeriesName) {
          data.seriesInfoName = seriesName;
        }
        const series_content_types = series_info?.series_content_types;
        if (needSeriesTypes && Array.isArray(series_content_types)) {
          series_content_types.forEach((it) => {
            data.seriesInfoContentTypes!.push(it.name);
          });
        }
        if (needIsSeries && seriesName != null && series_content_types != null) {
          data.isSeriesInfo = true;
        }
      }
    }

    /** 混合信息 */
    if (needsAnyField(requiredFields, MIX_FIELDS)) {
      const needIsMix = needsField(requiredFields, "isMixInfo");
      if (needIsMix) {
        data.isMixInfo = false;
      }
      const mixInfo = awemeInfoWithNetWork?.mix_info;
      if (isNonEmptyObject(mixInfo)) {
        if (needIsMix) {
          data.isMixInfo = true;
        }
        if (needsField(requiredFields, "mixInfoName")) {
          data.mixInfoName = mixInfo.mix_name as string | undefined;
        }
        if (needsField(requiredFields, "mixInfoDesc")) {
          data.mixInfoDesc = mixInfo.desc as string | undefined;
        }
      }
    }

    // 判断是否是图文
    if (needsField(requiredFields, "pictureList")) {
      const pictureList: DouYinVideoConversionInfo["pictureList"] = [];
      if (isPicture) {
        const images = awemeInfoWithNetWork?.images;
        if (Array.isArray(images)) {
          images.forEach((it) => {
            let url;
            if (Array.isArray(it.url_list) && it.url_list.length) {
              // 无水印图片（默认）
              url = it.url_list[0];
            } else if (Array.isArray(it.download_url_list) && it.download_url_list.length) {
              // 有水印图片
              url = it.download_url_list[0];
            }
            const coverUrlList: string[] | undefined = it?.video?.cover?.url_list;
            let cover = url;
            if (
              coverUrlList != null &&
              Array.isArray(coverUrlList) &&
              typeof coverUrlList[0] === "string" &&
              utils.isNotNull(coverUrlList[0])
            ) {
              cover = coverUrlList[0];
            }
            const videoBitRateListData = it?.video?.bit_rate;
            const videoBitRateList = parseNetworkVideoBitRateList(videoBitRateListData!, cover!);

            pictureList.push({
              width: it.width,
              height: it.height,
              url: url,
              videoBitRateList: videoBitRateList,
            } as (typeof pictureList)[0]);
          });
        }
      }
      data.pictureList = pictureList;
    }

    if (needsField(requiredFields, "suggestWord")) {
      const suggestWord: string[] = [];
      const suggestWords = awemeInfoWithNetWork?.["suggest_words"]?.suggest_words;
      if (Array.isArray(suggestWords)) {
        suggestWords.forEach((item) => {
          const words = item?.words;
          if (Array.isArray(words)) {
            words.forEach((wordItem) => {
              const word = wordItem?.word;
              if (typeof word === "string" && word.trim() !== "") {
                suggestWord.push(word);
              }
            });
          }
        });
      }
      data.suggestWord = [...new Set(suggestWord)];
    }

    if (needsField(requiredFields, "authorAccountCertInfo")) {
      data.authorAccountCertInfo = "";
      const authorAccountCertInfoInsStr = authorInfo?.account_cert_info;
      if (typeof authorAccountCertInfoInsStr === "string") {
        const authorAccountCertInfoJSON = utils.toJSON<{
          label_text: string;
          label_style: number;
          is_biz_account: number;
        }>(authorAccountCertInfoInsStr);
        if (typeof authorAccountCertInfoJSON?.label_text === "string") {
          data.authorAccountCertInfo = authorAccountCertInfoJSON.label_text;
        }
      }
    }

    /** 产品信息 */
    if (needsAnyField(requiredFields, PRODUCT_FIELDS)) {
      const needIsProduct = needsField(requiredFields, "isProduct");
      if (needIsProduct) {
        data.isProduct = false;
      }
      const entertainmentProductInfo = awemeInfoWithNetWork?.entertainment_product_info;
      if (typeof entertainmentProductInfo === "object" && entertainmentProductInfo != null) {
        if (needsField(requiredFields, "productId")) {
          if (typeof entertainmentProductInfo.product_id === "number") {
            data.productId = entertainmentProductInfo.product_id.toString();
          } else if (typeof entertainmentProductInfo.product_id_str === "string") {
            data.productId = entertainmentProductInfo.product_id_str;
          }
        }
        if (needsField(requiredFields, "productTitle") && typeof entertainmentProductInfo.title === "string") {
          data.productTitle = entertainmentProductInfo.title;
        }
        if (
          needIsProduct &&
          (typeof entertainmentProductInfo?.buy_schema === "string" ||
            typeof entertainmentProductInfo?.buy_panel_schema === "string")
        ) {
          data.isProduct = true;
        }
      }
    }

    if (needsField(requiredFields, "videoBitRateList")) {
      let cover = "";
      const coverUrlList = awemeInfoWithNetWork?.video?.cover?.url_list;
      if (Array.isArray(coverUrlList) && typeof coverUrlList[0] === "string" && utils.isNotNull(coverUrlList[0])) {
        cover = coverUrlList[0];
      }
      const videoBitRateListData = awemeInfoWithNetWork?.video?.bit_rate;
      data.videoBitRateList = Array.isArray(videoBitRateListData)
        ? parseNetworkVideoBitRateList(videoBitRateListData, cover)
        : [];
    }

    /** 背景音乐播放信息 */
    if (needsAnyField(requiredFields, MUSIC_PLAY_FIELDS)) {
      const musicPlayData = awemeInfoWithNetWork?.music?.play_url;
      const musicUrl = musicPlayData?.uri;
      if (needsField(requiredFields, "musicUrl")) {
        data.musicUrl = musicUrl;
      }
      if (needsField(requiredFields, "musicBackUrlList")) {
        const musicBackUrlList: string[] = [];
        if (Array.isArray(musicPlayData?.url_list)) {
          musicPlayData.url_list.forEach((it) => {
            if (it === musicUrl) return;
            musicBackUrlList.push(it);
          });
        }
        data.musicBackUrlList = musicBackUrlList;
      }
    }
  } else if (from === "dom") {
    const awemeInfoWithDOM = awemeInfo as DouYinVideoAwemeInfoWithDOM;
    const authorInfo = awemeInfoWithDOM.authorInfo;
    const video = awemeInfoWithDOM?.video;
    data.awemeId = awemeInfoWithDOM.awemeId;
    if (needsField(requiredFields, "nickname")) {
      data.nickname = String(authorInfo?.nickname ?? "");
    }
    if (needsField(requiredFields, "uid")) {
      data.uid = String(authorInfo?.uid ?? "");
    }
    const needDesc = needsField(requiredFields, "desc");
    const needOriginDesc = needsField(requiredFields, "originDesc");
    if (needDesc || needOriginDesc) {
      const descText = String(awemeInfoWithDOM.desc ?? "");
      if (needDesc) {
        data.desc = descText;
      }
      if (needOriginDesc) {
        data.originDesc = originalCaption(descText);
      }
    }
    if (needsField(requiredFields, "width")) {
      data.width = typeof video?.width === "number" ? video.width : 0;
    }
    if (needsField(requiredFields, "height")) {
      data.height = typeof video?.height === "number" ? video.height : 0;
    }
    if (needsField(requiredFields, "musicAlbum")) {
      data.musicAlbum = awemeInfoWithDOM?.music?.album;
    }
    if (needsField(requiredFields, "musicAuthor")) {
      data.musicAuthor = awemeInfoWithDOM?.music?.author;
    }
    if (needsField(requiredFields, "musicDuration")) {
      data.musicDuration = awemeInfoWithDOM?.music?.duration ?? 0;
    }
    if (needsField(requiredFields, "musicTitle")) {
      data.musicTitle = awemeInfoWithDOM?.music?.title;
    }
    if (needsField(requiredFields, "collectCount")) {
      data.collectCount = awemeInfoWithDOM?.stats?.collectCount ?? 0;
    }
    if (needsField(requiredFields, "commentCount")) {
      data.commentCount = awemeInfoWithDOM?.stats?.commentCount ?? 0;
    }
    if (needsField(requiredFields, "diggCount")) {
      data.diggCount = awemeInfoWithDOM?.stats?.diggCount ?? 0;
    }
    if (needsField(requiredFields, "shareCount")) {
      data.shareCount = awemeInfoWithDOM?.stats?.shareCount ?? 0;
    }
    const isPicture = awemeInfoWithDOM.awemeType === 68;
    if (needsField(requiredFields, "isPicture")) {
      data.isPicture = isPicture;
    }
    if (needsField(requiredFields, "duration")) {
      data.duration = isPicture ? void 0 : video?.duration;
    }
    if (needsField(requiredFields, "authorCustomVerify")) {
      data.authorCustomVerify = authorInfo?.customVerify || "";
    }
    if (needsField(requiredFields, "authorEnterpriseVerifyReason")) {
      data.authorEnterpriseVerifyReason = authorInfo?.enterpriseVerifyReason || "";
    }
    if (needsField(requiredFields, "isFollow")) {
      data.isFollow = Boolean(authorInfo?.followStatus);
    }

    // 获取发布时间
    if (needsField(requiredFields, "createTime")) {
      if (typeof awemeInfoWithDOM.createTime === "number") {
        let createTime = awemeInfoWithDOM.createTime;
        if (createTime > 0 && createTime < 1000000000000) {
          createTime = createTime * 1000;
        }
        data.createTime = createTime;
      } else {
        data.createTime = void 0;
      }
    }

    // 判断是否是广告
    if (needsField(requiredFields, "isAds")) {
      data.isAds = isDomAwemeAds(awemeInfoWithDOM, showLog);
    }

    // 直播间
    const needIsLive = needsField(requiredFields, "isLive");
    const needLiveRaw = needsAnyField(requiredFields, LIVE_RAWDATA_FIELDS);
    if (needIsLive) {
      data.isLive = false;
    }
    if (
      (needIsLive || needLiveRaw) &&
      typeof awemeInfoWithDOM?.cellRoom === "object" &&
      awemeInfoWithDOM?.cellRoom != null
    ) {
      if (needIsLive) {
        data.isLive = true;
      }
      if (showLog) {
        log.success("直播间: cellRoom is not null");
      }
      if (needLiveRaw) {
        const rawdata = awemeInfoWithDOM.cellRoom?.rawdata;
        if (typeof rawdata == "object" && rawdata != null) {
          if (needsField(requiredFields, "liveStreamRoomId")) {
            data.liveStreamRoomId = typeof rawdata?.owner?.web_rid === "string" ? rawdata.owner.web_rid : void 0;
          }
          if (needsField(requiredFields, "liveStreamRoomTitle")) {
            data.liveStreamRoomTitle = typeof rawdata?.title === "string" ? rawdata.title : void 0;
          }
          if (needsField(requiredFields, "liveStreamNickName")) {
            data.liveStreamNickName = typeof rawdata?.owner?.nickname === "string" ? rawdata.owner.nickname : void 0;
          }
          if (needsField(requiredFields, "liveStreamRoomUserCount")) {
            data.liveStreamRoomUserCount = typeof rawdata?.user_count === "number" ? rawdata.user_count : void 0;
          }
          if (needsField(requiredFields, "liveStreamRoomDynamicSpliceLabel")) {
            const label = rawdata?.dynamic_label?.splice_label?.text;
            data.liveStreamRoomDynamicSpliceLabel = typeof label === "string" ? label : void 0;
          }
        }
      }
    }

    // 文案标签
    if (needsField(requiredFields, "textExtra")) {
      const textExtra: string[] = [];
      if (Array.isArray(awemeInfoWithDOM.textExtra)) {
        awemeInfoWithDOM.textExtra.forEach((item) => {
          const tagName = item?.hashtagName;
          if (typeof tagName === "string" && tagName.trim() != "") {
            textExtra.push(tagName);
          }
        });
      }
      data.textExtra = textExtra;
    }

    // 视频标签
    if (needsAnyField(requiredFields, VIDEO_TAG_FIELDS)) {
      const needTag = needsField(requiredFields, "videoTag");
      const needTagId = needsField(requiredFields, "videoTagId");
      const videoTag: string[] = [];
      const videoTagId: string[] = [];
      if (Array.isArray(awemeInfoWithDOM.videoTag)) {
        awemeInfoWithDOM.videoTag.forEach((item) => {
          const tagName = item?.tagName;
          const tagId = item?.tagId;
          if (needTag && typeof tagName === "string" && tagName.trim() != "") {
            videoTag.push(tagName);
          }
          if (needTagId && (typeof tagId === "number" || typeof tagId === "string")) {
            const tagTdStr = tagId.toString();
            if (tagTdStr.trim() != "" && tagTdStr != "0") {
              videoTagId.push(tagTdStr);
            }
          }
        });
      }
      if (needTag) {
        data.videoTag = videoTag;
      }
      if (needTagId) {
        data.videoTagId = videoTagId;
      }
    }

    // 如果风险提示内容是空的，赋值为undefined
    if (needsField(requiredFields, "riskInfoContent")) {
      const riskInfos = awemeInfoWithDOM?.riskInfos;
      if (
        (typeof riskInfos?.content === "string" && riskInfos?.content.trim() === "") ||
        typeof riskInfos?.content !== "string"
      ) {
        data.riskInfoContent = void 0;
      } else {
        data.riskInfoContent = riskInfos?.content;
      }
    }

    /** 短剧信息 */
    if (needsAnyField(requiredFields, SERIES_FIELDS)) {
      const needIsSeries = needsField(requiredFields, "isSeriesInfo");
      const needSeriesName = needsField(requiredFields, "seriesInfoName");
      const needSeriesTypes = needsField(requiredFields, "seriesInfoContentTypes");
      if (needIsSeries) {
        data.isSeriesInfo = false;
      }
      if (needSeriesTypes) {
        data.seriesInfoContentTypes = [];
      }
      const seriesInfo = awemeInfoWithDOM?.seriesInfo;
      if (typeof seriesInfo === "object" && seriesInfo != null) {
        const seriesName = typeof seriesInfo?.seriesName === "string" ? seriesInfo.seriesName : void 0;
        if (needSeriesName) {
          data.seriesInfoName = seriesName;
        }
        const seriesContentTypes = seriesInfo?.seriesContentTypes;
        if (needSeriesTypes && Array.isArray(seriesContentTypes)) {
          seriesContentTypes.forEach((it) => {
            data.seriesInfoContentTypes!.push(it.name);
          });
        }
        if (needIsSeries && seriesName != null && seriesContentTypes != null) {
          data.isSeriesInfo = true;
        }
      }
    }

    /** 混合信息 */
    if (needsAnyField(requiredFields, MIX_FIELDS)) {
      const needIsMix = needsField(requiredFields, "isMixInfo");
      if (needIsMix) {
        data.isMixInfo = false;
      }
      const mixInfo = awemeInfoWithDOM?.mixInfo;
      if (isNonEmptyObject(mixInfo)) {
        if (needIsMix) {
          data.isMixInfo = true;
        }
        if (needsField(requiredFields, "mixInfoName")) {
          data.mixInfoName = mixInfo.mixName as string | undefined;
        }
        if (needsField(requiredFields, "mixInfoDesc")) {
          data.mixInfoDesc = mixInfo.desc as string | undefined;
        }
      }
    }

    // 判断是否是图文
    if (needsField(requiredFields, "pictureList")) {
      const pictureList: DouYinVideoConversionInfo["pictureList"] = [];
      if (isPicture) {
        const images = awemeInfoWithDOM?.images;
        if (Array.isArray(images)) {
          images.forEach((it) => {
            let url;
            if (Array.isArray(it.urlList) && it.urlList.length) {
              // 无水印图片（默认）
              url = it.urlList[0];
            } else if (Array.isArray(it.downloadUrlList) && it.downloadUrlList.length) {
              // 有水印图片
              url = it.downloadUrlList[0];
            }
            const coverUrlList: string[] | undefined = it?.video?.coverUrlList;
            let cover = url;
            if (
              coverUrlList != null &&
              Array.isArray(coverUrlList) &&
              typeof coverUrlList[0] === "string" &&
              utils.isNotNull(coverUrlList[0])
            ) {
              cover = coverUrlList[0];
            }
            const videoBitRateListData = it?.video?.bitRateList;
            const videoBitRateList = parseDomVideoBitRateList(videoBitRateListData!, cover!);

            pictureList.push({
              width: it.width,
              height: it.height,
              url: url,
              videoBitRateList: videoBitRateList,
            } as (typeof pictureList)[0]);
          });
        }
      }
      data.pictureList = pictureList;
    }

    if (needsField(requiredFields, "suggestWord")) {
      const suggestWord: string[] = [];
      const suggestWords = awemeInfoWithDOM?.suggestWords;
      if (Array.isArray(suggestWords)) {
        suggestWords.forEach((item) => {
          const words = item?.words;
          if (Array.isArray(words)) {
            words.forEach((wordItem) => {
              const word = wordItem?.word;
              if (typeof word === "string" && word.trim() !== "") {
                suggestWord.push(word);
              }
            });
          }
        });
      }
      data.suggestWord = [...new Set(suggestWord)];
    }

    if (needsField(requiredFields, "authorAccountCertInfo")) {
      data.authorAccountCertInfo =
        typeof authorInfo?.accountCertInfo?.labelText === "string" ? authorInfo.accountCertInfo.labelText : "";
    }

    /** 产品信息 */
    if (needsAnyField(requiredFields, PRODUCT_FIELDS)) {
      const needIsProduct = needsField(requiredFields, "isProduct");
      if (needIsProduct) {
        data.isProduct = false;
      }
      const entertainmentProductInfo = awemeInfoWithDOM?.entertainmentProductInfo;
      if (typeof entertainmentProductInfo === "object" && entertainmentProductInfo != null) {
        if (needsField(requiredFields, "productId")) {
          if (typeof entertainmentProductInfo.product_id === "number") {
            data.productId = entertainmentProductInfo.product_id.toString();
          } else if (typeof entertainmentProductInfo.product_id_str === "string") {
            data.productId = entertainmentProductInfo.product_id_str;
          }
        }
        if (needsField(requiredFields, "productTitle") && typeof entertainmentProductInfo.title === "string") {
          data.productTitle = entertainmentProductInfo.title;
        }
        if (
          needIsProduct &&
          (typeof entertainmentProductInfo?.buy_schema === "string" ||
            typeof entertainmentProductInfo?.buy_panel_schema === "string")
        ) {
          data.isProduct = true;
        }
      }
    }

    if (needsField(requiredFields, "videoBitRateList")) {
      let cover = "";
      const coverUrlList = awemeInfoWithDOM?.video?.coverUrlList;
      if (Array.isArray(coverUrlList) && typeof coverUrlList[0] === "string" && utils.isNotNull(coverUrlList[0])) {
        cover = coverUrlList[0];
      }
      const videoBitRateListData = awemeInfoWithDOM?.video?.bitRateList;
      data.videoBitRateList = Array.isArray(videoBitRateListData)
        ? parseDomVideoBitRateList(videoBitRateListData, cover)
        : [];
    }

    if (needsAnyField(requiredFields, MUSIC_PLAY_FIELDS)) {
      const musicPlayData = awemeInfoWithDOM?.music?.playUrl;
      const musicUrl = musicPlayData?.uri;
      if (needsField(requiredFields, "musicUrl")) {
        data.musicUrl = musicUrl;
      }
      if (needsField(requiredFields, "musicBackUrlList")) {
        const musicBackUrlList: string[] = [];
        if (Array.isArray(musicPlayData?.urlList)) {
          musicPlayData.urlList.forEach((it) => {
            if (it === musicUrl) return;
            musicBackUrlList.push(it);
          });
        }
        data.musicBackUrlList = musicBackUrlList;
      }
    }
  } else {
    throw new Error("from参数错误");
  }
  const flags = (awemeInfo as RuleInput)[coldRuleFlags];
  if (flags)
    for (const field of summaryFlags) {
      if (needsField(requiredFields, field)) data[field] = flags[field];
    }
};

export class AwemeInfoTransformer {
  /**
   * 获取模板数据
   */
  getTemplateData(): DouYinVideoConversionInfo {
    return {
      isFollow: false,
      isLive: false,
      isAds: false,
      isSeriesInfo: false,
      isMixInfo: false,
      isPicture: false,
      isProduct: false,
      awemeId: void 0,
      nickname: void 0,
      createTime: void 0,
      uid: void 0,
      desc: void 0,
      originDesc: void 0,
      width: 0,
      height: 0,
      textExtra: [],
      videoTag: [],
      videoTagId: [],
      suggestWord: [],
      musicAlbum: void 0,
      musicAuthor: void 0,
      musicDuration: void 0,
      musicTitle: void 0,
      musicUrl: void 0,
      musicBackUrlList: [],
      authorAccountCertInfo: "",
      authorCustomVerify: "",
      authorEnterpriseVerifyReason: "",
      riskInfoContent: void 0,
      seriesInfoName: void 0,
      seriesInfoContentTypes: [],
      mixInfoName: void 0,
      mixInfoDesc: void 0,
      collectCount: 0,
      commentCount: 0,
      diggCount: 0,
      shareCount: 0,
      duration: void 0,
      liveStreamRoomId: void 0,
      liveStreamRoomTitle: void 0,
      liveStreamNickName: void 0,
      liveStreamRoomUserCount: void 0,
      liveStreamRoomDynamicSpliceLabel: void 0,
      productId: void 0,
      productTitle: void 0,
      videoBitRateList: [],
      pictureList: [],
    };
  }

  /**
   * 仅按规则所需字段构造稀疏投影（`FilterProjection`），未投影字段保持缺失（`undefined`），
   * 绝不伪装成完整的 `DouYinVideoConversionInfo` 假默认值。
   */
  parseFilterProjection(
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    requiredFields: ReadonlySet<FilterField>,
    showLog: boolean = false
  ): FilterProjection {
    const projectedFields = new Set<FilterField>(requiredFields);
    projectedFields.add("awemeId");
    const data: FilterProjection = {
      projectedFields,
    };
    populateAwemeFields(data, awemeInfo, from, showLog, projectedFields);
    return data;
  }

  /**
   * 完整解析 awemeInfo 转为规则过滤的完整字典（`DouYinVideoConversionInfo`）。
   */
  parseAwemeInfoDictData(
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    showLog: boolean = false
  ): DouYinVideoConversionInfo {
    const data = this.getTemplateData();
    populateAwemeFields(data, awemeInfo, from, showLog, undefined);
    return data;
  }
}
