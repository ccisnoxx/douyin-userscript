/**
 * Fullscreen, immersion, and double-click commands.
 */
import { $, DOMUtils, addStyle, log } from "@/env";
import { DouYinElement } from "@/main/DouYinElement";
import { DouYinRouter } from "@/router/DouYinRouter";
import { onDomReady } from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";
import { ReactUtils } from "@components/utils/ReactUtils";
import Qmsg from "qmsg";
import { DouYinVideoBlock } from "../block/DouYinVideoBlock";
import { DouYinVideoBlock_BottomToolbar_PlayerComponents } from "../block/DouYinVideoBlock_BottomToolbar_PlayerComponents";
import { DouYinVideoBlock_BottomToolbar_videoInfo } from "../block/DouYinVideoBlock_BottomToolbar_videoInfo";
import { DouYinVideoBlock_RightToolbar } from "../block/DouYinVideoBlock_RightToolbar";
import { DouYinVideoPlayerState } from "./DouYinVideoPlayerState";
import { PLAYER_INACTIVE_ATTR, startPlayerInactiveStateSync } from "./PlayerStateAttributeSync";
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
    result.push(
      stopInactiveAttrSync,
      addStyle(/*css*/ `
        ${[
          // 自动隐藏
          // 视频信息
          "#video-info-wrap",
          // 播放器底部的信息，如：点击推荐
          ".basePlayerContainer .player-position-box-bottom",
          // 直播
          '[data-e2e="feed-live"] .douyin-player > div:has([aria-label*="直播"])',
          // 视频控件
          `xg-controls.xgplayer-controls`,
          // 右侧工具栏
          `[data-e2e="feed-live"] .douyin-player-controls`,
          ".positionBox",
          // 直播
          '[data-e2e="feed-live"] .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"])',
        ].join(",")}{
          opacity: 0 !important;
        }
        ${[
          // 鼠标移入显示（通过 PlayerStateAttributeSync 同步 data-dy-player-inactive，避免高频 :has(.xgplayer-inactive)）
          // 视频信息
          `.playerContainer:not([${PLAYER_INACTIVE_ATTR}="true"]):hover #video-info-wrap`,
          // 播放器底部的信息，如：点击推荐
          `.playerContainer:not([${PLAYER_INACTIVE_ATTR}="true"]):hover .basePlayerContainer .player-position-box-bottom`,
          // 直播
          '[data-e2e="feed-live"]:hover [data-e2e="basicPlayer"] > div:has([aria-label*="直播"])',
          '[data-e2e="feed-live"]:hover .douyin-player > div:has([aria-label*="直播"])',
          // 视频控件
          `.playerContainer:not([${PLAYER_INACTIVE_ATTR}="true"]):hover xg-controls.xgplayer-controls`,
          // 右侧工具栏
          '[data-e2e="feed-live"]:hover .douyin-player-controls',
          `.playerContainer:not([${PLAYER_INACTIVE_ATTR}="true"]):hover .positionBox`,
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
    // 使用键盘事件触发全屏（同步触发，不受异步按钮等待锁阻塞）
    // 优点：只要抖音不修改触发全屏的快捷键，则此方案可以一直使用
    const keyboardEventDict: KeyboardEventInit = isWebSiteFullScreen
      ? {
          bubbles: true,
          cancelable: true,
          key: "Y",
          code: "KeyY",
        }
      : {
          bubbles: true,
          cancelable: true,
          key: "H",
          code: "KeyH",
        };
    const keydownEvent = new KeyboardEvent("keydown", keyboardEventDict);
    DOMUtils.emit(document.body || document, keydownEvent, {
      disableHook: true,
    });
    log.success(`成功自动进入${isWebSiteFullScreen ? "网页" : ""}全屏:使用快捷键触发的方式`);
    return () => {};
  }
  if (DouYinVideoPlayerState.isWaitEnterFullScreen) {
    log.warn(`已存在等待进入全屏...`);
    return () => {};
  }
  DouYinVideoPlayerState.isWaitEnterFullScreen = true;

  const controller = new AbortController();
  const externalSignal = options?.signal;
  const startRouteSnapshot = DouYinRouter.getSnapshot();
  let ownsWaitFlag = true;

  const releaseWaitFlag = () => {
    if (!ownsWaitFlag) {
      return;
    }
    ownsWaitFlag = false;
    DouYinVideoPlayerState.isWaitEnterFullScreen = false;
  };

  const onExternalAbort = () => {
    cancel();
  };

  const cancel = () => {
    externalSignal?.removeEventListener("abort", onExternalAbort);
    if (!controller.signal.aborted) {
      controller.abort();
    }
    releaseWaitFlag();
  };

  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  // 点击全屏按钮来触发全屏
  onDomReady(() => {
    if (controller.signal.aborted) {
      releaseWaitFlag();
      return;
    }
    void ReactUtils.waitReactPropsToSet(
      () => {
        if (controller.signal.aborted) {
          return null;
        }
        if (isWebSiteFullScreen) {
          if (DouYinRouter.isLive()) {
            // 直播的网页全屏按钮
            return $(DouYinElement.liveWebsiteFullScreen());
          } else {
            return (
              // 普通视频的网页全屏按钮
              $(DouYinElement.videoFullScreen()) ||
              // 搜索页面的网页全屏按钮↓
              $(DouYinElement.searchPageActiveVideoFullScreen())
            );
          }
        } else {
          if (DouYinRouter.isLive()) {
            // 直播的进入全屏按钮
            return (
              $(DouYinElement.liveFullScreen()) ||
              // 直播的退出全屏按钮
              $(DouYinElement.liveQuitFullScreen())
            );
          } else {
            // 普通视频的全屏按钮
            return $(DouYinElement.activeVideoFullScreen());
          }
        }
      },
      "reactProps",
      {
        check(reactInstance) {
          return typeof reactInstance?.onClick === "function";
        },
        set: (_reactInstance, $target) => {
          externalSignal?.removeEventListener("abort", onExternalAbort);
          releaseWaitFlag();
          if (controller.signal.aborted || !$target.isConnected) {
            return;
          }
          const currentSnapshot = DouYinRouter.getSnapshot();
          if (
            currentSnapshot.href !== startRouteSnapshot.href ||
            currentSnapshot.isLive !== startRouteSnapshot.isLive
          ) {
            return;
          }
          const $targetPlayerRoot = $target.closest<HTMLElement>(".basePlayerContainer, .xgplayer, .douyin-player");
          if ($targetPlayerRoot && !$targetPlayerRoot.isConnected) {
            return;
          }
          log.success(`成功自动进入${isWebSiteFullScreen ? "网页" : ""}全屏：通过点击按钮触发的方式`);
          $target.click();
        },
        failWait: () => {
          externalSignal?.removeEventListener("abort", onExternalAbort);
          releaseWaitFlag();
        },
      },
      {
        signal: controller.signal,
      }
    )
      .catch((error) => {
        log.error("自动进入全屏等待失败", error);
      })
      .finally(() => {
        externalSignal?.removeEventListener("abort", onExternalAbort);
        releaseWaitFlag();
      });
  }, controller.signal);

  return cancel;
}

/**
 * 双击video动作
 * @param action 动作
 */
export function doubleClickAction(action: VideoPlayerDoubleClickAction) {
  const isWebSiteFullScreen = action === "website-fullscreen";
  log.info("双击video动作：" + action);
  const pausedBeforeClick = new WeakMap<HTMLVideoElement, boolean>();
  const listener = DOMUtils.onOneOrDouble(
    document,
    [".newVideoPlayer", ".slider-video"],
    (evt, $selector, options) => {
      if (options.isDouble) {
        // 双击
        DOMUtils.preventEvent(evt);
        autoEnterElementFullScreen(true, isWebSiteFullScreen);
      }
      const $video = $selector.querySelector("video");
      if (!$video) {
        Qmsg.error("未找到video元素");
        return;
      }
      if (options.isDouble) {
        // 按当前 video 自身双击前的播放状态恢复，避免跨视频/多播放器互相串状态
        const wasPaused = pausedBeforeClick.get($video) ?? false;
        if (wasPaused) {
          log.info(`双击动作：${$video.paused ? "保持暂停" : "由播放恢复到双击前的暂停"}`);
          $video.pause();
        } else {
          log.info(`双击动作：${$video.paused ? "由暂停恢复到双击前的播放" : "保持播放"}`);
          $video.play();
        }
      } else {
        // 单击
        pausedBeforeClick.set($video, $video.paused);
      }
    },
    {
      eventType: "click",
      checkClickTime: 288,
      capture: true,
      overrideTarget: false,
    }
  );
  return listener.off;
}
