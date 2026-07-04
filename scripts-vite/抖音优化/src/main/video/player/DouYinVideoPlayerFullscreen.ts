/**
 * Fullscreen, immersion, double-click, and gesture-back commands.
 */
import { $, DOMUtils, addStyle, log, utils } from "@/env";
import { DouYinElement } from "@/main/DouYinElement";
import { DouYinRouter } from "@/router/DouYinRouter";
import { addBlockCSS } from "@components/env.base";
import { GestureBack } from "@components/utils/GestureBack";
import { ReactUtils } from "@components/utils/ReactUtils";
import Qmsg from "qmsg";
import { DouYinGestureBackHashConfig } from "../../DouYinGestureBackConfig";
import { DouYinVideoBlock } from "../block/DouYinVideoBlock";
import { DouYinVideoBlock_BottomToolbar_PlayerComponents } from "../block/DouYinVideoBlock_BottomToolbar_PlayerComponents";
import { DouYinVideoBlock_BottomToolbar_videoInfo } from "../block/DouYinVideoBlock_BottomToolbar_videoInfo";
import { DouYinVideoBlock_RightToolbar } from "../block/DouYinVideoBlock_RightToolbar";
import { DouYinVideoPlayerState } from "./DouYinVideoPlayerState";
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
    result.push(DouYinVideoBlock_BottomToolbar_videoInfo.blockVideoInfoWrap());
    // 底部播放器组件
    result.push(DouYinVideoBlock_BottomToolbar_PlayerComponents.blockBottomVideoToolBar());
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
    result.push(
      addStyle(/*css*/ `
        ${[
          // 自动隐藏视频信息
          ...[
            "#video-info-wrap",
            // 播放器底部的信息，如：点击推荐
            ".basePlayerContainer .player-position-box-bottom",
            // 直播
            '[data-e2e="feed-live"] .douyin-player > div:has([aria-label*="直播"])',
          ],
          // 自动隐藏视频控件
          ...[
            `xg-controls.xgplayer-controls`,
            // 直播
            `[data-e2e="feed-live"] .douyin-player-controls`,
          ],
          // 自动隐藏右侧工具栏
          ...[
            ".positionBox",
            // 直播
            '[data-e2e="feed-live"] .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"])',
          ],
        ].join(",")}{
          opacity: 0 !important;
        }
        ${[
          // 自动隐藏视频信息
          ...[
            ".playerContainer:not(:has(.xgplayer-inactive)):hover #video-info-wrap",
            ".playerContainer:not(:has(.xgplayer-inactive)):hover .basePlayerContainer .player-position-box-bottom",
            '[data-e2e="feed-live"]:hover [data-e2e="basicPlayer"] > div:has([aria-label*="直播"])',
          ],
          // 自动隐藏视频控件
          ...[
            ".playerContainer:not(:has(.xgplayer-inactive)):hover xg-controls.xgplayer-controls",
            '[data-e2e="feed-live"]:hover .douyin-player-controls',
          ],
          // 自动隐藏右侧工具栏
          ...[
            ".playerContainer:not(:has(.xgplayer-inactive)):hover .positionBox",
            '[data-e2e="feed-live"]:hover .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"])',
          ],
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
 */
export function autoEnterElementFullScreen(userKeyBoard = false, isWebSiteFullScreen = true) {
  if (DouYinVideoPlayerState.isWaitEnterFullScreen) {
    log.warn(`已存在等待进入全屏...`);
    return;
  }
  DouYinVideoPlayerState.isWaitEnterFullScreen = true;
  if (userKeyBoard) {
    // 使用键盘事件触发全屏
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
    DouYinVideoPlayerState.isWaitEnterFullScreen = false;
    log.success(`成功自动进入${isWebSiteFullScreen ? "网页" : ""}全屏:使用快捷键触发的方式`);
  } else {
    // 点击全屏按钮来触发全屏
    DOMUtils.onReady(() => {
      ReactUtils.waitReactPropsToSet(
        () => {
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
          set: (reactInstance, $target) => {
            DouYinVideoPlayerState.isWaitEnterFullScreen = false;
            log.success(`成功自动进入${isWebSiteFullScreen ? "网页" : ""}全屏：通过点击按钮触发的方式`);
            $target.click();
          },
        }
      );
    });
  }
}

/**
 * 双击video动作
 * @param action 动作
 */
export function doubleClickAction(action: VideoPlayerDoubleClickAction) {
  const isWebSiteFullScreen = action === "website-fullscreen";
  log.info("双击video动作：" + action);
  let videoPaused: boolean = false;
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
        // 恢复播放状态
        // 因为如果双击前是暂停状态，那双击后会导致video暂停，所以这里恢复播放状态
        if (videoPaused) {
          log.info(`双击动作：${$video.paused ? "由暂停恢复到双击前的播放" : "保持暂停"}`);
          $video.pause();
        } else {
          log.info(`双击动作：${$video.paused ? "保持播放" : "由播放恢复到双击前的暂停"}`);
          $video.play();
        }
      } else {
        // 单击
        videoPaused = $video.paused;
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

/**
 * 手势返回关闭评论区
 */
export function gestureBackCloseComment() {
  log.info(`手势返回关闭评论区`);
  const gestureback = new GestureBack({
    hash: DouYinGestureBackHashConfig.videoCommentDrawer,
    useUrl: true,
    beforeHistoryBackCallBack(isUrlChange) {
      if (isUrlChange) {
        closeComment();
      }
    },
  });

  const $closeSelector = `#relatedVideoCard .semi-tabs + div svg:has(path[d="M22.133 23.776a1.342 1.342 0 1 0 1.898-1.898l-4.112-4.113 4.112-4.112a1.342 1.342 0 0 0-1.898-1.898l-4.112 4.112-4.113-4.112a1.342 1.342 0 1 0-1.898 1.898l4.113 4.112-4.113 4.113a1.342 1.342 0 0 0 1.898 1.898l4.113-4.113 4.112 4.113z"])`;
  /**
   * 关闭评论区
   */
  function closeComment() {
    const $close = $<HTMLElement>($closeSelector);
    if ($close) {
      const rect = utils.getReactInstance($close);
      if (rect) {
        const fn = rect.reactProps?.onClick;
        if (typeof fn === "function") {
          fn();
        } else {
          Qmsg.error("调用关闭评论区按钮的onClick函数失败");
        }
      } else {
        Qmsg.error("获取关闭评论区按钮react信息失败");
      }
    } else {
      Qmsg.error("未找到关闭评论区的按钮");
    }
  }

  const result1 = DOMUtils.on(
    document,
    "click",
    `.xgplayer div[data-e2e="feed-comment-icon"]`,
    () => {
      log.info(`手势 => 打开评论区`);
      DOMUtils.waitNode($closeSelector, 10000).then(($el) => {
        if (!$el) {
          return;
        }
        log.info(`手势 => 评论区出现`);
        gestureback.enterGestureBackMode();
      });
    },
    {
      capture: true,
      overrideTarget: false,
    }
  );
  const result2 = DOMUtils.on(
    document,
    "click",
    $closeSelector,
    () => {
      log.info(`手势 => 关闭评论区`);
      gestureback.quitGestureBackMode();
    },
    {
      capture: true,
      overrideTarget: false,
    }
  );
  return [result1.off, result2.off];
}
