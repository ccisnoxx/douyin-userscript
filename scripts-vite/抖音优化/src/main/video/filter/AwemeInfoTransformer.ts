/**
 * Converts Douyin DOM/network aweme payloads into the stable filter field model.
 */
import { log, utils } from "@/env";
import type {
  DouYinVideoAwemeInfoWithDOM,
  DouYinVideoAwemeInfoWithNetWork,
  DouYinVideoConversionInfo,
} from "../../../../types/DouYinVideoType";

type VideoBitRateItem = DouYinVideoConversionInfo["videoBitRateList"][number];
type ConversionField = keyof DouYinVideoConversionInfo;

const LIVE_RAWDATA_FIELDS: readonly ConversionField[] = [
  "liveStreamRoomId",
  "liveStreamRoomTitle",
  "liveStreamNickName",
  "liveStreamRoomUserCount",
  "liveStreamRoomDynamicSpliceLabel",
];

const VIDEO_TAG_FIELDS: readonly ConversionField[] = ["videoTag", "videoTagId"];
const SERIES_FIELDS: readonly ConversionField[] = ["isSeriesInfo", "seriesInfoName", "seriesInfoContentTypes"];
const MIX_FIELDS: readonly ConversionField[] = ["isMixInfo", "mixInfoName", "mixInfoDesc"];
const PRODUCT_FIELDS: readonly ConversionField[] = ["isProduct", "productId", "productTitle"];
const MUSIC_PLAY_FIELDS: readonly ConversionField[] = ["musicUrl", "musicBackUrlList"];

const needsField = (requiredFields: ReadonlySet<ConversionField> | undefined, field: ConversionField) => {
  return requiredFields == null || requiredFields.has(field);
};

const needsAnyField = (
  requiredFields: ReadonlySet<ConversionField> | undefined,
  fields: readonly ConversionField[]
) => {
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
   * 解析awemeInfo转为规则过滤的字典
   * @param awemeInfo 视频信息结构
   * @param from awemeInfo是否来自页面上的，否则就是来自网络的
   * @param showLog 是否显示日志输出
   * @param requiredFields 可选字段投影集合；传入后仅解析规则实际引用的字段，跳过未使用的码率/图文/嵌套 JSON 解析
   */
  parseAwemeInfoDictData(
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    showLog: boolean = false,
    requiredFields?: ReadonlySet<ConversionField>
  ): DouYinVideoConversionInfo {
    const data = this.getTemplateData();

    if (from === "network") {
      // 从网络上获取的（主要）
      const awemeInfoWithNetWork = awemeInfo as DouYinVideoAwemeInfoWithNetWork;
      const authorInfo = awemeInfoWithNetWork?.author;
      const statistics = awemeInfoWithNetWork?.statistics;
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
          data.originDesc = descText.replace(/ #(.+) /g, "").replace(/#(.+)/g, "");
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
        data.collectCount = statistics?.collect_count ?? 0;
      }
      if (needsField(requiredFields, "commentCount")) {
        data.commentCount = statistics?.comment_count ?? 0;
      }
      if (needsField(requiredFields, "diggCount")) {
        data.diggCount = statistics?.digg_count ?? 0;
      }
      if (needsField(requiredFields, "shareCount")) {
        data.shareCount = statistics?.share_count ?? 0;
      }
      if (needsField(requiredFields, "duration")) {
        data.duration = video?.duration;
      }
      if (needsField(requiredFields, "authorCustomVerify")) {
        data.authorCustomVerify = authorInfo?.custom_verify || "";
      }
      if (needsField(requiredFields, "authorEnterpriseVerifyReason")) {
        data.authorEnterpriseVerifyReason = authorInfo?.enterprise_verify_reason || "";
      }
      data.isPicture = awemeInfoWithNetWork.aweme_type === 68;
      if (needsField(requiredFields, "isFollow")) {
        data.isFollow = Boolean(authorInfo?.follow_status);
      }

      // 获取发布时间
      if (needsField(requiredFields, "createTime") && typeof awemeInfoWithNetWork.create_time === "number") {
        data.createTime = awemeInfoWithNetWork.create_time;
        if (data.createTime > 0 && data.createTime < 1000000000000) {
          data.createTime = data.createTime * 1000;
        }
      }

      // 判断是否是广告
      if (needsField(requiredFields, "isAds")) {
        data.isAds = isNetworkAwemeAds(awemeInfoWithNetWork, showLog);
      }

      // 直播间
      if (
        (needsField(requiredFields, "isLive") || needsAnyField(requiredFields, LIVE_RAWDATA_FIELDS)) &&
        typeof awemeInfoWithNetWork?.cell_room === "object" &&
        awemeInfoWithNetWork?.cell_room != null
      ) {
        data.isLive = true;
        if (showLog) {
          log.success("直播间: cell_room is not null");
        }
        if (needsAnyField(requiredFields, LIVE_RAWDATA_FIELDS)) {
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
            data.liveStreamRoomId = rawdata?.owner?.web_rid;
            data.liveStreamRoomTitle = rawdata?.title;
            data.liveStreamNickName = rawdata?.owner?.nickname;
            data.liveStreamRoomUserCount = rawdata?.user_count;
            data.liveStreamRoomDynamicSpliceLabel = rawdata?.dynamic_label?.splice_label?.text;

            if (typeof data.liveStreamRoomId !== "string") {
              data.liveStreamRoomId = void 0;
            }
            if (typeof data.liveStreamRoomTitle !== "string") {
              data.liveStreamRoomTitle = void 0;
            }
            if (typeof data.liveStreamNickName !== "string") {
              data.liveStreamNickName = void 0;
            }
            if (typeof data.liveStreamRoomUserCount !== "number") {
              data.liveStreamRoomUserCount = void 0;
            }
            if (typeof data.liveStreamRoomDynamicSpliceLabel !== "string") {
              data.liveStreamRoomDynamicSpliceLabel = void 0;
            }
          }
        }
      }

      // 文案标签
      if (needsField(requiredFields, "textExtra") && Array.isArray(awemeInfoWithNetWork?.text_extra)) {
        awemeInfoWithNetWork.text_extra.forEach((item) => {
          const tagName = item?.hashtag_name;
          if (typeof tagName === "string" && tagName.trim() != "") {
            data.textExtra.push(tagName);
          }
        });
      }

      // 视频标签
      if (needsAnyField(requiredFields, VIDEO_TAG_FIELDS) && Array.isArray(awemeInfoWithNetWork.video_tag)) {
        awemeInfoWithNetWork.video_tag.forEach((item) => {
          const tagName = item?.tag_name;
          const tagId = item?.tag_id;
          if (typeof tagName === "string" && tagName.trim() != "") {
            data.videoTag.push(tagName);
          }
          if (typeof tagId === "number" || typeof tagId === "string") {
            const tagTdStr = tagId.toString();
            if (tagTdStr.trim() != "" && tagTdStr != "0") {
              data.videoTagId.push(tagTdStr);
            }
          }
        });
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
        const series_info = awemeInfoWithNetWork?.series_info;
        if (typeof series_info === "object" && series_info != null) {
          if (typeof series_info?.series_name === "string") {
            data.seriesInfoName = series_info?.series_name;
          }
          const series_content_types = series_info?.series_content_types;
          if (Array.isArray(series_content_types)) {
            series_content_types.forEach((it) => {
              const __seriesInfoName = it.name;
              data.seriesInfoContentTypes.push(__seriesInfoName);
            });
          }
          if (data.seriesInfoName != null && series_content_types != null) {
            data.isSeriesInfo = true;
          }
        }
      }

      /** 混合信息 */
      if (needsAnyField(requiredFields, MIX_FIELDS)) {
        const mixInfo = awemeInfoWithNetWork?.mix_info;
        if (isNonEmptyObject(mixInfo)) {
          data.isMixInfo = true;
          data.mixInfoName = mixInfo.mix_name;
          data.mixInfoDesc = mixInfo.desc;
        }
      }

      /**
       * 解析bitRateList
       */
      const parseVideoBitRateList = (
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

      // 判断是否是图文
      if (data.isPicture) {
        // 视频时长则需设置为空
        data.duration = void 0;
        if (needsField(requiredFields, "pictureList")) {
          const images = awemeInfoWithNetWork?.images;
          if (Array.isArray(images)) {
            data.pictureList = images.map((it) => {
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
              const videoBitRateList: (typeof data.pictureList)["0"]["videoBitRateList"] = parseVideoBitRateList(
                videoBitRateListData!,
                cover!
              );

              return {
                width: it.width,
                height: it.height,
                url: url,
                videoBitRateList: videoBitRateList,
              } as (typeof data.pictureList)[0];
            });
          }
        }
      }

      if (needsField(requiredFields, "suggestWord")) {
        const suggestWords = awemeInfoWithNetWork?.["suggest_words"]?.suggest_words;
        if (Array.isArray(suggestWords)) {
          suggestWords.forEach((item) => {
            let words = item?.words;
            if (Array.isArray(words)) {
              words.forEach((wordItem) => {
                let word = wordItem?.word;
                if (typeof word === "string" && word.trim() !== "") {
                  data.suggestWord.push(word);
                }
              });
            }
          });
        }
        // 去重
        data.suggestWord = [...new Set(data.suggestWord)];
      }

      if (needsField(requiredFields, "authorAccountCertInfo")) {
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
        const entertainmentProductInfo = awemeInfoWithNetWork?.entertainment_product_info;
        if (typeof entertainmentProductInfo === "object" && entertainmentProductInfo != null) {
          if (typeof entertainmentProductInfo.product_id === "number") {
            data.productId = entertainmentProductInfo.product_id.toString();
          } else if (typeof entertainmentProductInfo.product_id_str === "string") {
            data.productId = entertainmentProductInfo.product_id_str;
          }
          if (typeof entertainmentProductInfo.title === "string") {
            data.productTitle = entertainmentProductInfo.title;
          }
          if (
            typeof entertainmentProductInfo?.buy_schema === "string" ||
            typeof entertainmentProductInfo?.buy_panel_schema === "string"
          ) {
            data.isProduct = true;
          }
        }
      }

      if (needsField(requiredFields, "videoBitRateList")) {
        /** 封面 */
        let cover = "";
        const coverUrlList = awemeInfoWithNetWork?.video?.cover?.url_list;
        if (typeof cover !== "string" || utils.isNull(cover)) {
          if (Array.isArray(coverUrlList) && typeof coverUrlList[0] === "string" && utils.isNotNull(coverUrlList[0])) {
            cover = coverUrlList[0];
          }
        }
        /** 视频数据 */
        const videoBitRateListData = awemeInfoWithNetWork?.video?.bit_rate;
        if (Array.isArray(videoBitRateListData)) {
          data.videoBitRateList = parseVideoBitRateList(videoBitRateListData, cover);
        }
      }

      /** 背景音乐播放信息 */
      if (needsAnyField(requiredFields, MUSIC_PLAY_FIELDS)) {
        const musicPlayData = awemeInfoWithNetWork?.music?.play_url;
        data.musicUrl = musicPlayData?.uri;
        if (Array.isArray(musicPlayData?.url_list)) {
          musicPlayData.url_list.forEach((it) => {
            if (it === data.musicUrl) return;
            data.musicBackUrlList.push(it);
          });
        }
      }
    } else if (from === "dom") {
      // 从页面上获取的awemeInfo，该对象是已经进行过处理的，字段什么的命名存在差异
      const awemeInfoWithDOM = awemeInfo as DouYinVideoAwemeInfoWithDOM;
      // 如果是直播间，那么没有该信息
      const authorInfo = awemeInfoWithDOM.authorInfo;
      const video = awemeInfoWithDOM?.video;
      data.nickname = String(authorInfo?.nickname ?? "");
      data.uid = String(authorInfo?.uid ?? "");
      data.desc = String(awemeInfoWithDOM.desc ?? "");
      data.originDesc = data.desc.replace(/ #(.+) /g, "").replace(/#(.+)/g, "");
      data.width = typeof video?.width === "number" ? video?.width : 0;
      data.height = typeof video?.height === "number" ? video?.height : 0;
      data.musicAlbum = awemeInfoWithDOM?.music?.album;
      data.musicAuthor = awemeInfoWithDOM?.music?.author;
      data.musicDuration = awemeInfoWithDOM?.music?.duration ?? 0;
      data.musicTitle = awemeInfoWithDOM?.music?.title;
      data.collectCount = awemeInfoWithDOM?.stats?.collectCount ?? 0;
      data.commentCount = awemeInfoWithDOM?.stats?.commentCount ?? 0;
      data.diggCount = awemeInfoWithDOM?.stats?.diggCount ?? 0;
      data.shareCount = awemeInfoWithDOM?.stats?.shareCount ?? 0;
      data.duration = video?.duration;
      data.awemeId = awemeInfoWithDOM.awemeId;
      data.authorCustomVerify = authorInfo?.customVerify || "";
      data.authorEnterpriseVerifyReason = authorInfo?.enterpriseVerifyReason || "";
      data.isPicture = awemeInfoWithDOM.awemeType === 68;
      data.isFollow = Boolean(authorInfo?.followStatus);

      // 获取发布时间
      if (typeof awemeInfoWithDOM.createTime === "number") {
        data.createTime = awemeInfoWithDOM.createTime;
        if (data.createTime > 0 && data.createTime < 1000000000000) {
          data.createTime = data.createTime * 1000;
        }
      }

      // 判断是否是广告
      data.isAds = [
        () => {
          if (awemeInfoWithDOM.isAds) {
            if (showLog) {
              log.success("广告: isAds is true");
            }
            return true;
          }
        },
        () => {
          if (typeof awemeInfoWithDOM?.rawAdData === "string" && utils.isNotNull(awemeInfoWithDOM.rawAdData)) {
            if (showLog) {
              log.success("广告: rawAdData is not null");
            }
            return true;
          }
        },
        () => {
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
        },
      ].some((it) => it());

      // 直播间
      if (typeof awemeInfoWithDOM?.cellRoom === "object" && awemeInfoWithDOM?.cellRoom != null) {
        data.isLive = true;
        if (showLog) {
          log.success("直播间: cellRoom is not null");
        }
        let rawdata = awemeInfoWithDOM.cellRoom?.rawdata;
        if (typeof rawdata == "object" && rawdata != null) {
          data.liveStreamRoomId = rawdata?.owner?.web_rid;
          data.liveStreamRoomTitle = rawdata?.title;
          data.liveStreamNickName = rawdata?.owner?.nickname;
          data.liveStreamRoomUserCount = rawdata?.user_count;
          data.liveStreamRoomDynamicSpliceLabel = rawdata?.dynamic_label?.splice_label?.text;

          if (typeof data.liveStreamRoomId !== "string") {
            data.liveStreamRoomId = void 0;
          }
          if (typeof data.liveStreamRoomTitle !== "string") {
            data.liveStreamRoomTitle = void 0;
          }
          if (typeof data.liveStreamNickName !== "string") {
            data.liveStreamNickName = void 0;
          }
          if (typeof data.liveStreamRoomUserCount !== "number") {
            data.liveStreamRoomUserCount = void 0;
          }
          if (typeof data.liveStreamRoomDynamicSpliceLabel !== "string") {
            data.liveStreamRoomDynamicSpliceLabel = void 0;
          }
        }
      }

      // 文案标签
      if (Array.isArray(awemeInfoWithDOM.textExtra)) {
        awemeInfoWithDOM.textExtra.forEach((item) => {
          const tagName = item?.hashtagName;
          if (typeof tagName === "string" && tagName.trim() != "") {
            data.textExtra.push(tagName);
          }
        });
      }

      // 视频标签
      if (Array.isArray(awemeInfoWithDOM.videoTag)) {
        awemeInfoWithDOM.videoTag.forEach((item) => {
          const tagName = item?.tagName;
          const tagId = item?.tagId;
          if (typeof tagName === "string" && tagName.trim() != "") {
            data.videoTag.push(tagName);
          }
          if (typeof tagId === "number" || typeof tagId === "string") {
            const tagTdStr = tagId.toString();
            if (tagTdStr.trim() != "" && tagTdStr != "0") {
              data.videoTagId.push(tagTdStr);
            }
          }
        });
      }

      // 如果风险提示内容是空的，赋值为undefined
      const riskInfos = awemeInfoWithDOM?.riskInfos;
      if (
        (typeof riskInfos?.content === "string" && riskInfos?.content.trim() === "") ||
        typeof riskInfos?.content !== "string"
      ) {
        data.riskInfoContent = void 0;
      } else {
        data.riskInfoContent = riskInfos?.content;
      }

      /** 短剧信息 */
      let seriesInfo = awemeInfoWithDOM?.seriesInfo;
      if (typeof seriesInfo === "object" && seriesInfo != null) {
        if (typeof seriesInfo?.seriesName === "string") {
          data.seriesInfoName = seriesInfo?.seriesName;
        }
        const seriesContentTypes = seriesInfo?.seriesContentTypes;
        if (Array.isArray(seriesContentTypes)) {
          seriesContentTypes.forEach((it) => {
            const __seriesInfoName = it.name;
            data.seriesInfoContentTypes.push(__seriesInfoName);
          });
        }
        if (data.seriesInfoName != null && seriesContentTypes != null) {
          data.isSeriesInfo = true;
        }
      }

      /** 混合信息 */
      const mixInfo = awemeInfoWithDOM?.mixInfo;
      if (isNonEmptyObject(mixInfo)) {
        data.isMixInfo = true;
        data.mixInfoName = mixInfo.mixName;
        data.mixInfoDesc = mixInfo.desc;
      }

      /**
       * 解析bitRateList
       */
      const parseVideoBitRateList = (
        bitRateList: DouYinVideoAwemeInfoWithDOM["video"]["bitRateList"],
        cover: string
      ) => {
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

      // 判断是否是图文
      if (data.isPicture) {
        // 视频时长则需设置为空
        data.duration = void 0;
        const images = awemeInfoWithDOM?.images;
        if (Array.isArray(images)) {
          data.pictureList = images.map((it) => {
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
            const videoBitRateList: (typeof data.pictureList)["0"]["videoBitRateList"] = parseVideoBitRateList(
              videoBitRateListData!,
              cover!
            );

            return {
              width: it.width,
              height: it.height,
              url: url,
              videoBitRateList: videoBitRateList,
            } as (typeof data.pictureList)[0];
          });
        }
      }

      let suggestWords = awemeInfoWithDOM?.suggestWords;
      if (Array.isArray(suggestWords)) {
        suggestWords.forEach((item) => {
          let words = item?.words;
          if (Array.isArray(words)) {
            words.forEach((wordItem) => {
              let word = wordItem?.word;
              if (typeof word === "string" && word.trim() !== "") {
                data.suggestWord.push(word);
              }
            });
          }
        });
      }
      // 去重
      data.suggestWord = [...new Set(data.suggestWord)];

      if (typeof authorInfo?.accountCertInfo?.labelText === "string") {
        data.authorAccountCertInfo = authorInfo?.accountCertInfo?.labelText;
      }

      /** 产品信息 */
      const entertainmentProductInfo = awemeInfoWithDOM?.entertainmentProductInfo;
      if (typeof entertainmentProductInfo === "object" && entertainmentProductInfo != null) {
        if (typeof entertainmentProductInfo.product_id === "number") {
          data.productId = entertainmentProductInfo.product_id.toString();
        } else if (typeof entertainmentProductInfo.product_id_str === "string") {
          data.productId = entertainmentProductInfo.product_id_str;
        }
        if (typeof entertainmentProductInfo.title === "string") {
          data.productTitle = entertainmentProductInfo.title;
        }
        if (
          typeof entertainmentProductInfo?.buy_schema === "string" ||
          typeof entertainmentProductInfo?.buy_panel_schema === "string"
        ) {
          data.isProduct = true;
        }
      }

      /** 封面 */
      let cover = "";
      const coverUrlList = awemeInfoWithDOM?.video?.coverUrlList;
      if (typeof cover !== "string" || utils.isNull(cover)) {
        if (Array.isArray(coverUrlList) && typeof coverUrlList[0] === "string" && utils.isNotNull(coverUrlList[0])) {
          cover = coverUrlList[0];
        }
      }
      /** 视频数据 */
      const videoBitRateListData = awemeInfoWithDOM?.video?.bitRateList;
      if (Array.isArray(videoBitRateListData)) {
        data.videoBitRateList = parseVideoBitRateList(videoBitRateListData, cover);
      }

      const musicPlayData = awemeInfoWithDOM?.music?.playUrl;
      data.musicUrl = musicPlayData?.uri;
      if (Array.isArray(musicPlayData?.urlList)) {
        musicPlayData.urlList.forEach((it) => {
          if (it === data.musicUrl) return;
          data.musicBackUrlList.push(it);
        });
      }
    } else {
      throw new Error("from参数错误");
    }

    return data;
  }
}
