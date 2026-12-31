/**
 * Fullscreen, immersion, and double-click commands.
 */
import { $, DOMUtils, addStyle, log } from "@/env";
import { DouYinElement } from "@/main/DouYinElement";
import { DouYinRouter } from "@/router/DouYinRouter";
import { onDomReady } from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";
import { ReactUtils } from "@components/utils/ReactUtils";
import { DouYinVideoBlock } from "../block/DouYinVideoBlock";
import { DouYinVideoBlock_BottomToolbar_PlayerComponents } from "../block/DouYinVideoBlock_BottomToolbar_PlayerComponents";
import { DouYinVideoBlock_BottomToolbar_videoInfo } from "../block/DouYinVideoBlock_BottomToolbar_videoInfo";
import { DouYinVideoBlock_RightToolbar } from "../block/DouYinVideoBlock_RightToolbar";
import { DouYinVideoPlayerState } from "./DouYinVideoPlayerState";
import {
  feedTrack,
  findPlaybackVideo,
  isFeedTrackMoving,
  isLivePreview,
  PLAYER_CONTROLS_SELECTOR,
} from "@/utils/PlayerMedia";
import { PLAYER_INACTIVE_ATTR, POINTER_IDLE_ATTR, startPlayerInactiveStateSync } from "./PlayerStateAttributeSync";
import type { VideoPlayerDoubleClickAction, VideoPlayerFullScreenMode } from "./DouYinVideoPlayerTypes";

/**
 * 沉浸模式
 */
export function fullScreen(mode: VideoPlayerFullScreenMode) {
  log.info("沉浸模式：" + mode);
  const result = [];
  if (typeof mode === "boolean" && mode) {
    // 全部
    result.push(
      addBlockCSS(
        /* 中间底部的视频控制工具栏 */
        "xg-controls.xgplayer-controls"
      )
    );
    // 左上角搜索框
    result.push(...DouYinVideoBlock.blockSearchFloatingBar());
    // 右侧工具栏
    result.push(DouYinVideoBlock_RightToolbar.blockToolBar());
    // 底部视频信息
    result.push(...DouYinVideoBlock_BottomToolbar_videoInfo.blockVideoInfoWrap());
    // 底部播放器组件
    result.push(...DouYinVideoBlock_BottomToolbar_PlayerComponents.blockBottomVideoToolBar());
    // 右上角的消息
    result.push(DouYinVideoBlock.blockMessage());
    result.push(
      addStyle(/*css*/ `
			/* 视频全屏 */
			xg-video-container.xg-video-container{
				bottom: 0px !important;
			}
			/* 图文的图片全屏 */
			.basePlayerContainer  .focusPanel .dySwiperSlide img[src]{
        height: 100%;
        object-fit: contain;
        transform: translateY(-50%);
        top: 50%;
        position: relative;
			}
      /* 修复有时候背景为全黑的问题 */
      .isCssFullScreen .basePlayerContainer video{
        height: calc(100% - 2px) !important;
      }
      `)
    );
  } else if (mode === "mouseEnterShow") {
    const stopInactiveAttrSync = startPlayerInactiveStateSync();
    const overlay =
      ':is([id="video-info-wrap"], .player-position-box-bottom, xg-controls, .douyin-player-controls, .positionBox, .xgplayer-recommend-tag, .douyin-player-recommend-tag)';
    result.push(
      stopInactiveAttrSync,
      addStyle(/*css*/ `
        [${PLAYER_INACTIVE_ATTR}] ${overlay} {
          opacity: 0 !important;
        }
        [${PLAYER_INACTIVE_ATTR}="false"]:not([${POINTER_IDLE_ATTR}]):hover ${overlay} {
          opacity: 1 !important;
        }
        [${POINTER_IDLE_ATTR}]:hover :is(video, xg-video-container, .xgplayer, .douyin-player) {
          cursor: none !important;
        }
        ${[
          // 直播
          '[data-e2e="feed-live"] .douyin-player > div:has([aria-label*="直播"])',
          `[data-e2e="feed-live"] .douyin-player-controls`,
          // 直播
          '[data-e2e="feed-live"] .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"])',
        ].join(",")}{
          opacity: 0 !important;
        }
        ${[
          // 直播
          '[data-e2e="feed-live"]:hover [data-e2e="basicPlayer"] > div:has([aria-label*="直播"])',
          '[data-e2e="feed-live"]:hover .douyin-player > div:has([aria-label*="直播"])',
          '[data-e2e="feed-live"]:hover .douyin-player-controls',
          // 直播
          '[data-e2e="feed-live"]:hover .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"])',
        ].join(",")}{
          opacity: 1 !important;
        }
      `)
    );
  } else if (mode === "bottomInfoWrap-rightToolBar") {
    // 隐藏底部信息区域和右侧工具栏
    // 左上角搜索框
    result.push(...DouYinVideoBlock.blockSearchFloatingBar());
    // 右侧工具栏
    result.push(DouYinVideoBlock_RightToolbar.blockToolBar());
    // 底部视频信息
    result.push(...DouYinVideoBlock_BottomToolbar_videoInfo.blockVideoInfoWrap());
  } else {
    log.warn("未知mode参数: " + mode);
  }
  return result;
}

/**
 * 自动进入全屏
 * @param [userKeyBoard=false] 是否使用键盘触发
 * @param [isWebSiteFullScreen=true] 是否是网页全屏，默认（true），否则是全屏
 * @param options 可选取消信号，路由切换或生命周期清理时中止等待
 */
export function autoEnterElementFullScreen(
  userKeyBoard = false,
  isWebSiteFullScreen = true,
  options?: {
    signal?: AbortSignal;
  }
): () => void {
  if (options?.signal?.aborted) {
    return () => {};
  }
  if (userKeyBoard) {
    // 用户已主动切换，迟到的自动点击会把全屏再次关掉。
    DouYinVideoPlayerState.cancelFullscreenWait();
    const key = isWebSiteFullScreen ? "Y" : "H";
    const keydownEvent = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code: "Key" + key });
    DOMUtils.emit(document.body || document, keydownEvent, {
      disableHook: true,
    });
    log.success(`成功自动进入${isWebSiteFullScreen ? "网页" : ""}全屏:使用快捷键触发的方式`);
    return () => {};
  }
  if (document.fullscreenElement) return () => {};
  const wait = DouYinVideoPlayerState.beginFullscreenWait(options?.signal);
  if (!wait) {
    log.warn("已存在等待进入全屏...");
    return () => {};
  }
  const start = DouYinRouter.getSnapshot();
  const findButton = () => {
    if (start.isLive) {
      return isWebSiteFullScreen ? $(DouYinElement.liveWebsiteFullScreen()) : $(DouYinElement.liveFullScreen());
    }
    if (!isWebSiteFullScreen) return $(DouYinElement.activeVideoFullScreen());
    // 预加载的前一条视频可能仍然连在文档中，不能取整个列表的第一个按钮。
    const active = '[data-e2e="feed-active-video"]';
    const selector = DouYinElement.videoFullScreen();
    const button = $(active + " " + selector) || $(DouYinElement.searchPageActiveVideoFullScreen());
    if (button || $(active)) return button ?? null;
    // 推荐流处于直播卡片或正在换片时没有 active 标志，仍保留相邻视频的按钮。
    const standalone = $(selector);
    return standalone?.closest('[data-e2e="feed-video"], [data-e2e="feed-live"]') ? null : standalone;
  };
  onDomReady(() => {
    void ReactUtils.waitReactPropsToSet(
      findButton,
      "reactProps",
      {
        check: (props, target) => typeof props?.onClick === "function" && !isFeedTrackMoving(feedTrack(target)),
        set: (_, target) => {
          if (wait.signal.aborted || !target.isConnected) return;
          const current = DouYinRouter.getSnapshot();
          if (current.href !== start.href || current.isLive !== start.isLive) return;
          // 等待期间站点原生快捷键也可能已经完成切换。只检查目标所属的全屏容器。
          if (
            document.fullscreenElement ||
            (isWebSiteFullScreen && target.closest('.isCssFullScreen, #slidelist[class*="isCssFullScreen"]'))
          )
            return;
          target.click();
          log.success(`成功自动进入${isWebSiteFullScreen ? "网页" : ""}全屏：通过点击按钮触发的方式`);
        },
      },
      { signal: wait.signal }
    )
      .catch((error) => log.error("自动进入全屏等待失败", error))
      .finally(wait.finish);
  }, wait.signal);
  return wait.cancel;
}

/**
 * 双击video动作
 * @param action 动作
 */
export function doubleClickAction(action: VideoPlayerDoubleClickAction) {
  const isWebSiteFullScreen = action === "website-fullscreen";
  log.info("双击video动作：" + action);
  // 捕获第一次点击时的状态，站点随后就会切换播放。只合并同一个媒体源的相邻点击。
  let first:
    | { target: WeakRef<Element>; src?: string; currentSrc?: string; paused?: boolean; time: number }
    | undefined;
  const listener = DOMUtils.on(
    document,
    "click",
    [".newVideoPlayer", ".slider-video"],
    (evt, $selector) => {
      const previous = first;
      first = undefined;
      if (evt.target instanceof Element && (evt.target.closest(PLAYER_CONTROLS_SELECTOR) || isLivePreview(evt.target)))
        return;
      const video = findPlaybackVideo($selector);
      const target = video ?? $selector;
      const sameSource = () => previous?.src === video?.src && previous?.currentSrc === video?.currentSrc;
      if (previous?.target.deref() !== target || !sameSource() || evt.timeStamp - previous.time > 288) {
        first = {
          target: new WeakRef(target),
          src: video?.src,
          currentSrc: video?.currentSrc,
          paused: video?.paused,
          time: evt.timeStamp,
        };
        return;
      }
      DOMUtils.preventEvent(evt);
      autoEnterElementFullScreen(true, isWebSiteFullScreen);
      if (!video?.isConnected || !sameSource() || video.paused === previous.paused) return;
      if (previous.paused) video.pause();
      else
        void video.play().catch((error) => {
          if (error?.name !== "AbortError") log.error("双击全屏后恢复播放失败", error);
        });
    },
    {
      capture: true,
      overrideTarget: false,
    }
  );
  return listener.off;
}
