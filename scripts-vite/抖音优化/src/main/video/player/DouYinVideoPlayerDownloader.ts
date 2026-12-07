/**
 * Video downloader parse button, popup, and GM_download flow.
 */
import { $$, DOMUtils, log, pops, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { Panel } from "@components/setting/panel";
import type { ReactFiberNode } from "@whitesev/utils/dist/types/src/types/React.js";
import Qmsg from "qmsg";
import { GM_download } from "ViteGM";
import type { DouYinVideoAwemeInfoWithDOM, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilter } from "../filter/DouYinVideoFilter";
import { DouYinVideoFilterBase } from "../filter/DouYinVideoFilterBase";
import { DouYinVideoPlayerSettingRegistry } from "./DouYinVideoPlayerSettingsRegistry";
import { DouYinVideoPlayerShortCut } from "./DouYinVideoPlayerShortCut";

type ParseVideoDownloadInfo = {
  /**
   * 视频宽度
   */
  width: number;
  /**
   * 视频高度
   */
  height: number;
  /**
   * 视频帧率
   */
  fps: number;
  /**
   * 视频格式
   * @example
   * "mp4"
   * @example
   * "dash"
   */
  format: string;
  /**
   * 视频大小
   */
  dataSize: number;
  /**
   * 视频链接
   */
  url: string;
  /**
   * 视频链接（备用）
   */
  backUrl: string[];
};
type ParseMusicDownloadInfo = {
  /** 专辑名，一般情况下是空字符串 */
  album: string;
  /** 作者名 */
  author: string;
  /** 音乐名 */
  title: string;
  /** 播放时长 */
  duration: number;
  /** 播放链接 */
  url: string;
  /** 播放链接（备用） */
  backUrl: string[];
};
type ParsePictureDownloadInfo = {
  /**
   * 图片链接
   */
  url: string;
  /**
   * 图片宽度
   */
  width: number;
  /**
   * 图片高度
   */
  height: number;
  /**
   * 图文视频
   */
  video?: ParseVideoDownloadInfo[];
};

/**
 * 视频下载支持
 * @param $parseNode 需要解析的元素
 */
export function supportVideoDownloader($parseNode?: Element) {
  log.info("视频下载支持");
  /**
   * 显示弹窗
   * @param data
   */
  const showParseInfoDialog = (data: {
    isFromNetWork: boolean;
    videoInfo?: {
      author: string;
      desc: string;
    };
    musicDownloadInfo?: {
      fileName: string;
      urlInfoList: ParseMusicDownloadInfo[];
    };
    videoDownloadInfo?: {
      fileName: string;
      urlInfoList: ParseVideoDownloadInfo[];
    };
    pictureDownloadInfo?: {
      fileName: string;
      urlInfoList: ParsePictureDownloadInfo[];
    };
  }) => {
    let showHTML = "";
    let showParseVideoInfoHTML = "";
    let showParseMusicInfoHTML = "";
    let showParsePictureInfoHTML = "";
    if (data.videoInfo) {
      showHTML += /*html*/ `
        <div class="dy-link-info-wrapper dy-link-item">
          <div class="dy-info-name">
            <span>作者：</span>
            <span>${data.videoInfo.author}</span>
          </div>
          <div class="dy-info-desc">
            <span>文案：</span>
            <span>${data.videoInfo.desc}</span>
          </div>
        </div>
        `;
    }
    // 显示视频信息
    if (data.videoDownloadInfo) {
      data.videoDownloadInfo.urlInfoList.forEach((downloadInfo) => {
        const { width: videoWidth, height: videoHeight } = downloadInfo;
        // 画质+帧率
        const videoQualityInfo = `${videoWidth}x${videoHeight} @${downloadInfo.fps}`;
        // 画质(转换后的名称)
        let videoQualityTransform: string = videoWidth.toString();
        const qualityMax = Math.max(videoWidth, videoHeight);
        const qualityMin = Math.min(videoWidth, videoHeight);
        if (qualityMax > 1920 && qualityMin > 1080) {
          // 1080p以上
          // 2k 4K 8k
          // 1960x1200 这算2k
          if (qualityMax > 7000 && qualityMax < 9000) {
            videoQualityTransform = "8K";
          } else if (qualityMax > 3500) {
            videoQualityTransform = "4K";
          } else if (qualityMax > 2000) {
            videoQualityTransform = "2K";
          } else {
            // 假2k
            videoQualityTransform = `${qualityMin}P`;
          }
        } else {
          // 1080P 720P 540P 360P
          // 576P
          videoQualityTransform = `${qualityMin}P`;
        }
        let downloadFileName = data.videoDownloadInfo!.fileName;
        // 占位符替换
        downloadFileName = transformDownloadFileName(
          {
            quality: videoQualityInfo,
            "quality-t": videoQualityTransform,
          },
          downloadFileName
        );
        // 文件名加上格式
        downloadFileName = downloadFileName + "." + downloadInfo.format;
        showParseVideoInfoHTML += /*html*/ `
          <div class="dy-link-item">
            <div class="dy-link-item-name">
              <span>清晰度信息：</span>
              <span>${videoQualityInfo} - ${videoQualityTransform}</span>
            </div>
            <div class="dy-link-item-size">
              <span>视频大小：</span>
              <span>${downloadInfo.dataSize ? utils.formatByteToSize(downloadInfo.dataSize) : "未知大小"}</span>
            </div>
            <div class="dy-link-item-download-uri">
              <span>下载地址：</span>
              <a href="${downloadInfo.url}" data-format="mp4" data-file-name="${downloadFileName}" download="${downloadFileName}">${downloadInfo.url}</a>
            </div>
            ${
              downloadInfo.backUrl.length
                ? /*html*/ `
              <div class="dy-link-item-back-uri">
                <span>备用地址：</span>
                ${downloadInfo.backUrl
                  .map((url, index) => {
                    return /*html*/ `
                    <a href="${url}" data-format="mp4" data-file-name="${downloadFileName}" download="${downloadFileName}">地址${index + 1}</a>
                  `;
                  })
                  .join("，")}
              </div>
            `
                : ""
            }
          </div>`;
      });

      if (utils.isNotNull(showParseVideoInfoHTML)) {
        showHTML += /*html*/ `<div class="dy-link-download-wrapper">${showParseVideoInfoHTML}</div>`;
      }
    }
    // 显示背景音乐信息
    if (data.musicDownloadInfo) {
      data.musicDownloadInfo.urlInfoList.forEach((downloadInfo) => {
        let downloadFileName = data.musicDownloadInfo!.fileName;
        // 占位符替换
        downloadFileName = transformDownloadFileName({}, downloadFileName);
        // 文件名加上格式
        downloadFileName = downloadFileName + ".mp3";
        showParseMusicInfoHTML += /*html*/ `
          <div class="dy-link-item">
            ${
              utils.isNotNull(downloadInfo.album)
                ? /*html*/ `
            <div class="dy-link-item-name">
              <span>专辑：</span><span>${downloadInfo.album}</span>
            </div>`
                : ""
            }
            <div class="dy-link-item-name">
              <span>音乐人：</span>
              <span>${downloadInfo.author}</span>
            </div>
            <div class="dy-link-item-title">
              <span>音乐名称：</span>
              <span>${downloadInfo.title}</span>
            </div>
            <div class="dy-link-item-title">
              <span>播放时长：</span>
              <span>${downloadInfo.duration ? DouYinUtils.parseDuration(downloadInfo.duration) : "未知时长"}</span>
            </div>
            <div class="dy-link-item-download-uri">
              <span>下载地址：</span>
              <a href="${downloadInfo.url}" data-format="mp3" data-file-name="${downloadFileName}" download="${downloadFileName}">${downloadInfo.url}</a>
            </div>
            ${
              downloadInfo.backUrl.length
                ? /*html*/ `
              <div class="dy-link-item-back-uri">
                <span>备用地址：</span>
                ${downloadInfo.backUrl
                  .map((url, index) => {
                    return /*html*/ `
                    <a href="${url}" data-format="mp3" data-file-name="${downloadFileName}" download="${downloadFileName}">地址${index + 1}</a>
                  `;
                  })
                  .join("，")}
              </div>
            `
                : ""
            }
          </div>
          `;
      });
      if (utils.isNotNull(showParseMusicInfoHTML)) {
        showHTML += /*html*/ `<div class="dy-link-download-wrapper">${showParseMusicInfoHTML}</div>`;
      }
    }
    // 显示图片信息
    if (data.pictureDownloadInfo) {
      data.pictureDownloadInfo?.urlInfoList.forEach((downloadInfo, index) => {
        const pictureSizeInfo = `${downloadInfo.width}x${downloadInfo.height}`;
        let downloadFileName = data.pictureDownloadInfo!.fileName;
        // 占位符替换
        downloadFileName = transformDownloadFileName(
          {
            quality: pictureSizeInfo,
            "quality-t": pictureSizeInfo,
          },
          downloadFileName
        );
        // 文件名加上格式
        downloadFileName = downloadFileName + ".png";
        showParsePictureInfoHTML += /*html*/ `
          <div class="dy-link-item">
            <div class="dy-card-wrapper">
              <div class="dy-img-wrapper">
                <a class="dy-cover-link" href="${downloadInfo.url}" data-format="png" data-file-name="${downloadFileName}" download="${downloadFileName}">
                  <img src="${downloadInfo.url}" loading="lazy" />
                </a>
              </div>
              <div class="dy-card_stats" data-size-info>
                <span>${pictureSizeInfo}</span>
              </div>
              ${
                downloadInfo.video?.length
                  ? /*html*/ `
              <div class="dy-card_stats" data-video="true" data-index="${index}">
                <span>视频</span>
              </div>  
              `
                  : ""
              }
            </div>
          </div>`;
      });

      if (utils.isNotNull(showParsePictureInfoHTML)) {
        showHTML += /*html*/ `<div class="dy-link-download-wrapper">${showParsePictureInfoHTML}</div>`;
      }
    }
    const $dialog = pops.alert({
      title: {
        text: `视频解析（${data.isFromNetWork ? "NetWork" : "DOM"}）`,
        position: "center",
      },
      content: {
        text: showHTML,
        html: true,
      },
      mask: {
        enable: true,
        clickEvent: {
          toClose: true,
        },
      },
      btn: {
        ok: {
          enable: false,
        },
      },
      width: window.innerWidth > 550 ? "550px" : "88vw",
      height: window.innerHeight > 550 ? "550px" : "80vh",
      drag: true,
      dragLimit: true,
      only: true,
      style: /*css*/ `
          .dy-link-info-wrapper,
          .dy-link-download-wrapper{
            border: 1px solid #000000;
            border-radius: 5px;
            margin: 10px;
          }
          .dy-link-item > div{
            display: flex;
          }
          .dy-link-info-wrapper > div > span{
            white-space: normal;
          }
          .dy-link-info-wrapper > div > span:first-child{
            white-space: nowrap;
          }
          .dy-link-item,
          .dy-link-download-wrapper a{
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .dy-link-info-wrapper > div,
          .dy-link-download-wrapper > div{
            margin: 10px;
          }
          .dy-link-download-wrapper:has(.dy-img-wrapper){
            display: flex;
            flex-wrap: wrap;
          }
          .dy-card-wrapper{
            position: relative;
            overflow: hidden;
            width: 220px;
            height: 220px;
          }
          .dy-img-wrapper{
            width: 100%;
            height: 100%;
          }
          .dy-card_stats{
            position: absolute;
            z-index: 2;
            width: 100%;
            font-size: .8em;
            color: #fff;
            display: flex;
            justify-content: space-around;
            align-items: center;
            flex-direction: row;
            cursor: pointer;
          }
          .dy-card_stats[data-video]{
            background: linear-gradient(180deg, rgba(0, 0, 0, .85), transparent);
            top: 0px;
            padding-top: 2px;
          }
          .dy-card_stats[data-size-info]{ 
            background: linear-gradient(0deg, rgba(0, 0, 0, .85), transparent);
            bottom: 0px;
            padding-bottom: 2px;
          }
          .dy-card_stats span{

          }
          .dy-cover-link{

          }
          .dy-cover-link img{
            object-fit: cover;
            width: 100%;
            height: 100%;
          }
          `,
    });
    DOMUtils.on(
      $dialog.$pops,
      "click",
      `.dy-card-wrapper:has(.dy-card_stats[data-video][data-index])`,
      (evt, $click) => {
        DOMUtils.preventEvent(evt);
        const $cardStats = $click.querySelector<HTMLElement>(".dy-card_stats[data-video][data-index]")!;
        const index = Number($cardStats.getAttribute("data-index"));
        if (isNaN(index)) {
          Qmsg.error("未获取到index");
          return;
        }
        const pictureInfo = data.pictureDownloadInfo!.urlInfoList[index];
        if (pictureInfo == null) {
          Qmsg.error("未获取到图片信息");
          return;
        }
        const clonePictureInfo = structuredClone(pictureInfo);
        const video = clonePictureInfo.video!;
        clonePictureInfo.video = [];
        showParseInfoDialog({
          isFromNetWork: data.isFromNetWork,
          videoInfo: data.videoInfo,
          videoDownloadInfo: {
            fileName: data.videoDownloadInfo?.fileName!,
            urlInfoList: video,
          },
          pictureDownloadInfo: {
            fileName: data.pictureDownloadInfo?.fileName!,
            urlInfoList: [clonePictureInfo],
          },
        });
      },
      { capture: true, overrideTarget: false }
    );
    DOMUtils.on(
      $dialog.$pops,
      "click",
      "a",
      (evt, $click) => {
        DOMUtils.preventEvent(evt);
        const url = $click.getAttribute("href")!;
        // const format = $click.getAttribute("data-format");
        let fileName = $click.getAttribute("data-file-name")!;
        /**
         * 测试是否支持GM_download
         */
        const isSupport_GM_download = function () {
          try {
            return typeof GM_download === "function";
          } catch (error) {
            log.error(error);
            return false;
          }
        };
        const popupDownloadRenameFileName = Panel.getValue("dy-video-popupDownloadRenameFileName");
        if (popupDownloadRenameFileName) {
          const renameFileName = globalThis.prompt("请确认下载的文件名", fileName);
          if (typeof renameFileName === "string") {
            log.info(`重命名下载的文件名：${fileName} -> ${renameFileName}`);
            fileName = renameFileName;
          } else {
            log.info("取消下载");
            return;
          }
        }
        if (!isSupport_GM_download()) {
          log.error("当前脚本环境不支持API 【GM_download】");
          window.open(url, "_blank");
          return;
        }
        /** 取消下载函数 */
        let abortDownload: null | Function = null;
        /** 是否成功下载 */
        let isSuccessDownload = false;
        /** 是否下载完成 */
        let isDownloadEnd = false;
        let downloadingQmsg = Qmsg.loading("下载中...", {
          showClose: true,
          onClose() {
            if (!isSuccessDownload && typeof abortDownload === "function") {
              abortDownload();
            }
          },
        });
        let result = GM_download({
          url: url,
          name: fileName,
          headers: {
            Referer: window.location.href,
          },
          onload() {
            isSuccessDownload = true;
            downloadingQmsg.close();
            Qmsg.success(`下载 ${fileName} 已完成`);
          },
          onprogress(details) {
            if (typeof details === "object" && "loaded" in details && "total" in details && !isDownloadEnd) {
              const progressNum = details.loaded / details.total;
              const formatProgressNum = (progressNum * 100).toFixed(2);
              downloadingQmsg.setText(`下载中...${formatProgressNum}%`);
              if (details.loaded === details.total) {
                isDownloadEnd = true;
              }
            }
          },
          onerror(error) {
            downloadingQmsg.close();
            log.error("下载失败error👉", error);
            if (typeof error === "object" && error["error"]) {
              Qmsg.error(`下载 ${fileName} 失败或已取消 原因：${error["error"]}`, {
                timeout: 6000,
              });
            } else {
              Qmsg.error(`下载 ${fileName} 失败或已取消`);
            }
          },
          ontimeout() {
            downloadingQmsg.close();
            Qmsg.error(`下载 ${fileName} 请求超时`);
          },
        });
        if (typeof result === "object" && result != null && "abort" in result) {
          abortDownload = result.abort;
        }
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
  };
  /**
   * 转换下载的文件名
   */
  const transformDownloadFileName = (
    data:
      // 视频、图片
      | {
          uid?: string;
          nickname?: string;
          awemeId?: string;
          desc?: string;
          originDesc?: string;
          downloadTime?: string;
          quality?: string;
          "quality-t"?: string | number;
        }
      // 背景音乐
      | {
          album?: string;
          author?: string;
          title?: string;
          duration?: number;
          downloadTime?: string;
        },
    fileNameTemplate: string = Panel.getValue<string>("dy-video-parseVideo-downloadFileName")
  ): string => {
    for (const key in data) {
      if (!Reflect.has(data, key)) continue;
      const value = data[key as keyof typeof data] as unknown;
      if (value == null) continue;
      const valueStr = value?.toString();
      fileNameTemplate = fileNameTemplate.replace(`{${key}}`, valueStr);
    }
    // 转换不符合windows文件名的字符
    fileNameTemplate = fileNameTemplate.replaceAll(
      /[:?"*<>|~/\\\u{1}-\u{1f}\u{7f}\u{80}-\u{9f}\p{Cf}\p{Cn}]|^[.\u{0}\p{Zl}\p{Zp}\p{Zs}]|[.\u{0}\p{Zl}\p{Zp}\p{Zs}]$|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?=\.|$)/giu,
      "_"
    );
    return fileNameTemplate;
  };
  /**
   * 添加下载按钮
   */
  const addDownloadButton = () => {
    const downloadButtonClassName = "gm-video-download-btn";
    const createButton = (isDyPlayer: boolean) => {
      const $btn = DOMUtils.createElement(isDyPlayer ? "dy-icon" : "xg-icon", {
        className: downloadButtonClassName,
        innerHTML: /*html*/ `
          <div class="xgplayer-icon ${isDyPlayer ? "douyin-player-icon" : ""}" style="display: flex;">
            <span role="img" class="semi-icon semi-icon-default">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="1em" height="1em" style="font-size: 1.2em;">
                <path fill="currentColor" d="M28,22v6H4v-6H2v8h28V22H28z M17,19.33L17,5h-2v14.33L11.59,15.91l-1.41,1.41l6,6 l6-6l-1.41-1.41L17,19.33z"/>
              </svg>
            </span>
          </div>
          <div class="xg-tips">下载${
            DouYinVideoPlayerShortCut.shortCut.hasOption("dy-video-shortcut-parseVideo")
              ? /*html*/ `<span class="shortcutKey" style="
              vertical-align: baseline;
              color: var(--color-bg-toast);
              background: #fff;
              border: 1px solid #fff;
              border-radius: 3px;
              justify-content: center;
              align-items: center;
              padding: 0 3px;
              margin: 0 5px;
              font-family: PingFang SC, DFPKingGothicGB-Medium, sans-serif;
              font-size: 13px;
              font-weight: 500;
              line-height: 21px;
              display: inline-flex;">${DouYinVideoPlayerShortCut.shortCut.getShowText("dy-video-shortcut-parseVideo", "")}</span>`
              : ""
          }</div>
				`,
      });
      if (isDyPlayer) {
        const $tips = $btn.querySelector<HTMLElement>(".xg-tips");
        $tips?.remove();
        const $icon = $btn.querySelector<HTMLElement>(".xgplayer-icon");
        $btn.style.display = "flex";
        $btn.style.alignItems = "center";
        if ($icon) {
          $icon.style.height = "auto";
          $icon.style.lineHeight = "unset";
        }
      }
      return $btn;
    };

    const ensureDownloadButton = ($rightGrid: HTMLElement, isDyPlayer: boolean) => {
      let $btn = $rightGrid.querySelector<HTMLElement>("." + downloadButtonClassName);
      if (!$btn) {
        $btn = createButton(isDyPlayer);
        DOMUtils.on($btn, "click", async (event) => {
          DOMUtils.preventEvent(event);
          await onClick($btn!);
        });
      }
      if ($rightGrid.firstElementChild !== $btn) {
        DOMUtils.prepend($rightGrid, $btn);
        return true;
      }
      return false;
    };

    const lockFn = new utils.LockFunction(() => {
      let candidateCount = 0;
      let insertedCount = 0;
      DouYinPerformance.measure(
        "player.downloadButton.scan",
        () => {
          if (DouYinRouter.isLive()) {
            return;
          }
          // 普通视频
          const xgRightGrids = $$<HTMLElement>(".basePlayerContainer xg-right-grid");
          const dyRightGrids = $$<HTMLElement>(".basePlayerContainer .douyin-player-controls-right");
          candidateCount = xgRightGrids.length + dyRightGrids.length;
          xgRightGrids.forEach(($xgRightGrid) => {
            if (ensureDownloadButton($xgRightGrid, false)) {
              insertedCount++;
            }
          });
          // 新版
          dyRightGrids.forEach(($playerControlsRight) => {
            if (ensureDownloadButton($playerControlsRight, true)) {
              insertedCount++;
            }
          });
        },
        () => ({
          pathname: window.location.pathname,
          candidateCount,
          insertedCount,
        })
      );
    });
    const stopObserver = DouYinMutationScheduler.register({
      id: "player.downloadButton",
      scope: "player",
      target: document,
      config: {
        subtree: true,
        childList: true,
      },
      mutationSelectors: [".basePlayerContainer xg-right-grid", ".basePlayerContainer .douyin-player-controls-right"],
      immediate: true,
      minIntervalMs: 100,
      run: () => {
        lockFn.run();
      },
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });
    return {
      off() {
        stopObserver();
        DOMUtils.remove(`.${downloadButtonClassName}`);
      },
    };
  };
  /**
   * 点击回调
   */
  const onClick = ($click: Element) => {
    if ($click.closest('[data-e2e="feed-live"]')) {
      Qmsg.error("无法解析直播video的下载信息");
      return;
    }
    const parentReactFilber = utils.getReactInstance($click?.parentElement as HTMLElement)?.reactFiber;
    const $basePlayerContainer = $click.closest<HTMLElement>(".basePlayerContainer");
    const basePlayerContainerReactFiber = utils.getReactInstance($basePlayerContainer!)?.reactFiber;
    if (!parentReactFilber && !basePlayerContainerReactFiber) {
      log.error($click, parentReactFilber, $basePlayerContainer, basePlayerContainerReactFiber);
      Qmsg.error("获取rectFiber属性失败");
      return;
    }
    try {
      const awemeInfo = utils.queryProperty<ReactFiberNode, DouYinVideoAwemeInfoWithDOM>(
        parentReactFilber || basePlayerContainerReactFiber,
        (target) => {
          if (typeof target.memoizedProps === "object" && target.memoizedProps != null) {
            if (typeof target.memoizedProps.awemeInfo === "object" && target.memoizedProps.awemeInfo != null) {
              return {
                isFind: true,
                data: target.memoizedProps.awemeInfo,
              };
            } else {
              if (typeof target.return === "object" && target.return != null) {
                return {
                  isFind: false,
                  data: target.return,
                };
              } else {
                return {
                  isFind: false,
                  data: null,
                };
              }
            }
          } else {
            return {
              isFind: false,
              data: null,
            };
          }
        }
      );
      if (!awemeInfo) {
        log.error($click, parentReactFilber, basePlayerContainerReactFiber);
        Qmsg.error("获取awemeInfo属性失败");
        return;
      }
      log.info("DOM上的的awemeInfo：", awemeInfo);
      let transformAwemeInfo: Required<DouYinVideoConversionInfo>;
      let isFromNetWork = false;
      const filterBase = new DouYinVideoFilterBase();
      const transformAwemeInfoWithDOM = filterBase.parseAwemeInfoDictData(
        awemeInfo,
        "dom",
        true
      ) as Required<DouYinVideoConversionInfo>;
      log.info("DOM上解析出的transformAwemeInfo：", transformAwemeInfoWithDOM);
      if (
        typeof transformAwemeInfoWithDOM.awemeId === "string" &&
        DouYinVideoFilter.$data.networkAwemeInfoMap.has(transformAwemeInfoWithDOM.awemeId)
      ) {
        isFromNetWork = true;
        const awemeInfoMapData = DouYinVideoFilter.$data.networkAwemeInfoMap.get(transformAwemeInfoWithDOM.awemeId);
        transformAwemeInfo = awemeInfoMapData.transformAwemeInfo as Required<DouYinVideoConversionInfo>;
        log.info(`网络请求的awemeInfo: `, awemeInfoMapData.awemeInfo);
        log.info(`网络请求解析出的transformAwemeInfo: `, awemeInfoMapData.transformAwemeInfo);
      } else {
        transformAwemeInfo = transformAwemeInfoWithDOM;
      }
      if (transformAwemeInfo.nickname == null) {
        transformAwemeInfo.nickname = "未知作者";
      }
      if (transformAwemeInfo.desc == null) {
        transformAwemeInfo.desc = "未知视频文案";
      }
      // 收集到的全部的下载地址
      let videoDownloadUrlList: ParseVideoDownloadInfo[] = [];
      let musicDownloadUrlList: ParseMusicDownloadInfo[] = [];
      let pictureDownloadUrlList: ParsePictureDownloadInfo[] = [];

      videoDownloadUrlList = videoDownloadUrlList.concat(
        transformAwemeInfo.videoBitRateList.map((it) => {
          return it;
        })
      );
      if (typeof transformAwemeInfo.musicUrl === "string" && utils.isNotNull(transformAwemeInfo.musicUrl)) {
        musicDownloadUrlList.push({
          url: transformAwemeInfo.musicUrl,
          author: transformAwemeInfo.musicAuthor,
          album: transformAwemeInfo.musicAlbum,
          title: transformAwemeInfo.musicTitle,
          duration: transformAwemeInfo.musicDuration,
          backUrl: transformAwemeInfo.musicBackUrlList,
        });
      }
      if (Array.isArray(transformAwemeInfo?.pictureList) && transformAwemeInfo.pictureList.length) {
        // 图文
        // 图文内有时候存在Live实况
        pictureDownloadUrlList = pictureDownloadUrlList.concat(
          transformAwemeInfo.pictureList.map((item) => {
            return {
              url: item.url,
              width: item.width,
              height: item.height,
              video: item.videoBitRateList,
            };
          })
        );
      }
      if (!videoDownloadUrlList.length && !pictureDownloadUrlList.length) {
        Qmsg.error("未解析出有效的资源信息");
        return;
      }
      const downloadTime = utils.formatTime(void 0, "yyyy-MM-dd_HH:mm:ss");
      // 视频下载的文件名
      const videoOrPictureTransformOption: Parameters<typeof transformDownloadFileName>["0"] = {
        downloadTime: downloadTime,
        uid: transformAwemeInfo.uid,
        nickname: transformAwemeInfo.nickname,
        desc: transformAwemeInfo.desc,
        awemeId: transformAwemeInfo.awemeId,
        originDesc: transformAwemeInfo.originDesc,
      };
      const videoDownloadFileName = transformDownloadFileName(videoOrPictureTransformOption);
      // 图片下载的文件名
      const pictureDownloadFileName = transformDownloadFileName(videoOrPictureTransformOption);
      // 音乐下载的文件名
      const musicDownloadFileName = transformDownloadFileName(
        {
          album: transformAwemeInfo.musicAlbum,
          author: transformAwemeInfo.musicAuthor,
          title: transformAwemeInfo.musicTitle,
          duration: transformAwemeInfo.musicDuration,
          downloadTime: downloadTime,
        },
        Panel.getValue<string>("dy-video-parseVideoMusic-downloadFileName")
      );
      showParseInfoDialog({
        isFromNetWork,
        videoInfo: {
          author: transformAwemeInfo.nickname,
          desc: transformAwemeInfo.desc,
        },
        videoDownloadInfo: {
          fileName: videoDownloadFileName,
          urlInfoList: videoDownloadUrlList,
        },
        musicDownloadInfo: {
          fileName: musicDownloadFileName,
          urlInfoList: musicDownloadUrlList,
        },
        pictureDownloadInfo: {
          fileName: pictureDownloadFileName,
          urlInfoList: pictureDownloadUrlList,
        },
      });
    } catch (error) {
      log.error(error);
      Qmsg.error("解析视频失败：" + (<Error>error).message);
    }
  };
  if ($parseNode) {
    onClick($parseNode);
  } else {
    const listener = DOMUtils.on<MouseEvent | PointerEvent>(
      document,
      "click",
      'div[data-e2e="video-share-container"] div[data-inuser="false"] button + div',
      (evt, $click) => {
        DOMUtils.preventEvent(evt);
        onClick($click);
      },
      {
        capture: true,
      }
    );
    Panel.execMenuOnce(
      [DouYinVideoPlayerSettingRegistry.parseVideo.key, "dy-video-downloader-addDownloadButton"],
      () => {
        const { off } = addDownloadButton();
        return [
          () => {
            off();
          },
        ];
      }
    );
    return [listener.off];
  }
}
