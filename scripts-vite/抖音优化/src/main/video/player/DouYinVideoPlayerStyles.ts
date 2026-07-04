/**
 * Style and layout commands for the video player feature.
 */
import { DOMUtils, addStyle, log } from "@/env";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { addBlockCSS } from "@components/env.base";
import { Panel } from "@components/setting/panel";
import { DouYin } from "../../DouYin";
import MobileCSS from "../css/mobile.css?raw";
import { DouYinVideoElementAutoHide } from "../DouYinVideoElementAutoHide";
import { DouYinVideoPlayerSettingRegistry } from "./DouYinVideoPlayerSettingsRegistry";

/**
 * 评论区移到中间
 */
export function changeCommentToBottom() {
  log.info("评论区移到中间");
  return [
    /* 2024.5.27 dy更名videoSideBar=>videoSideCard */
    addStyle(/*css*/ `
      /* 竖屏样式 */
      @media screen and (orientation: portrait) {
        #sliderVideo[data-e2e="feed-video"] #videoSideBar #relatedVideoCard,
        #sliderVideo[data-e2e="feed-video"] #videoSideCard #relatedVideoCard{
          display: none !important;
        }
        /* 左侧的视频宽度撑满 */
        #sliderVideo[data-e2e] .playerContainer,
        #slideMode[data-e2e] .playerContainer{
          width: 100% !important;
        }
        /* 右侧的评论区宽度撑满，position使用absolute */
        #sliderVideo[data-e2e="feed-active-video"] #videoSideBar:has(#relatedVideoCard),
        #slideMode[data-e2e="feed-active-video"] #videoSideBar:has(#relatedVideoCard),
        #sliderVideo[data-e2e="feed-active-video"] #videoSideCard:has(#relatedVideoCard),
        #slideMode[data-e2e="feed-active-video"] #videoSideCard:has(#relatedVideoCard){
          width: 100%;
          height: 75%;
          left: 0;
          right: 0;
          bottom: 0;
          background-color: rgba(0, 0, 0, 0.9);
          transition: height .15s linear !important;
          position: absolute;
        }
      }
		`),
  ];
}

/**
 * 手机模式
 */
export function mobileMode() {
  log.info("启用手机模式");
  const result: HTMLStyleElement[] = [];
  DouYin.initialScale();
  /* 屏蔽底部视频工具栏右侧的?帮助反馈按钮 */
  result.push(addBlockCSS("img#douyin-temp-sidebar")!, addStyle(MobileCSS));
  Panel.onceExec(DouYinVideoPlayerSettingRegistry.repairProgressBar.key, () => {
    result.push(...repairVideoProgressBar());
  });
  return result;
}

/**
 * 修复进度条按钮
 */
export function repairVideoProgressBar() {
  log.info("修复进度条按钮");
  const result: any[] = [
    addStyle(/*css*/ `
			/* 禁止触发touch事件，因为会影响到按钮点击不到 */
      @media screen and (max-width: 600px) and (orientation: portrait),
        screen and (max-height: 600px) and (orientation: landscape) {
        xg-outer,
        xg-inners {
          pointer-events: none;
        }
      }
			`),
  ];
  const mobileMode = Panel.getDynamicValue(DouYinVideoPlayerSettingRegistry.mobileMode.key);
  const repairProgressBar = Panel.getDynamicValue(DouYinVideoPlayerSettingRegistry.repairProgressBar.key);
  result.push(mobileMode.destory, repairProgressBar.destory);
  let touchStartOff: (() => void) | undefined;
  let touchEndOff: (() => void) | undefined;
  result.push(() => {
    touchStartOff?.();
    touchEndOff?.();
  });
  /**
   * 检测是否启用
   */
  const checkEnable = () => {
    return mobileMode.value || repairProgressBar.value;
  };
  const isMobile = () => {
    if (DouYinUtils.isVerticalScreen()) {
      // 竖屏
      return window.innerWidth <= 600;
    } else {
      // 横屏
      return window.innerHeight <= 600;
    }
  };
  DOMUtils.onReady(() => {
    // 让拖拽进度条的按钮拖拽时修改进度条高度
    const touchStartListener = DOMUtils.on(
      document.body,
      "touchstart",
      "xg-progress",
      (event, $click) => {
        if (!checkEnable()) return;
        if (!isMobile()) return;
        const $xg_outer = $click.querySelector<HTMLElement>("xg-outer");
        if ($xg_outer) {
          $xg_outer.style.height = "6px";
        }
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    // 让拖拽进度条的按钮拖拽时修改进度条高度
    const touchEndListener = DOMUtils.on(
      document.body,
      "touchend",
      "xg-progress",
      (event, $click) => {
        if (!checkEnable()) return;
        if (!isMobile()) return;
        const $xg_outer = $click.querySelector<HTMLElement>("xg-outer");
        if ($xg_outer) {
          $xg_outer.style.height = "";
        }
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    touchStartOff = touchStartListener.off;
    touchEndOff = touchEndListener.off;
  });

  return result;
}

/**
 * 修改视频背景颜色
 * @param color 颜色
 */
export function changeBackgroundColor(color: string) {
  log.info("修改视频背景颜色");
  return addStyle(/*css*/ `
		/* 推荐的直播间背景 */
		xgmask,
		#sliderVideo > div,
		/* 用户主页的视频 */
		.basePlayerContainer .imgBackground,
		/* 搜索的图文视频 */
		.basePlayerContainer .dySwiperSlide img+div{
			background: ${color}  !important;
		}
		`);
}

/**
 * 自动隐藏视频信息
 */
export function titleInfoAutoHide() {
  log.info(`自动隐藏视频信息`);
  return DouYinVideoElementAutoHide(DouYinVideoPlayerSettingRegistry.titleInfoAutoHideDelayTime.key, [
    "#video-info-wrap",
    // 播放器底部的信息，如：点击推荐
    ".basePlayerContainer .player-position-box-bottom",
    // 直播
    '[data-e2e="feed-live"] .douyin-player > div:has([aria-label*="直播"])',
  ]);
}

/**
 * 自动隐藏视频控件
 */
export function videoControlsAutoHide() {
  log.info(`自动隐藏视频控件`);
  return DouYinVideoElementAutoHide(DouYinVideoPlayerSettingRegistry.videoControlsAutoHideDelayTime.key, [
    `xg-controls.xgplayer-controls`,
    // 直播
    `[data-e2e="feed-live"] .douyin-player-controls`,
  ]);
}

/**
 * 自动隐藏右侧工具栏
 */
export function rightToolBarAutoHide() {
  log.info(`自动隐藏右侧工具栏`);
  const result = DouYinVideoElementAutoHide(DouYinVideoPlayerSettingRegistry.titleInfoAutoHideDelayTime.key, [
    ".positionBox",
    // 直播
    '[data-e2e="feed-live"] .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"])',
  ]);
  result.push(
    addStyle(/*css*/ `
			.positionBox{
				transition: opacity 0.5s;
			}
		  `)
  );
  return result;
}

/**
 * 移除video的bottom偏移
 */
export function removeStyleBottom() {
  log.info(`移除video的bottom偏移`);
  return addStyle(/*css*/ `
			div:has( > div > pace-island > #video-info-wrap ),
			xg-video-container.xg-video-container{
				bottom: 0 !important;
			}
		`);
}

/**
 * 禁用右侧工具栏的transform
 */
export function disableRightToolbarTransform() {
  log.info(`禁用右侧工具栏的transform`);
  return addStyle(/*css*/ `
			.basePlayerContainer .positionBox{
				transform: unset !important;
			}
		`);
}

/**
 * 解除视频文案复制限制
 */
export function allowSelectTitleText() {
  log.info(`解除视频文案复制限制`);
  const listener = DOMUtils.on(
    document,
    ["pointerdown", "pointerup"],
    '.video-info-detail[data-e2e="video-info"] .title[data-e2e="video-desc"]',
    (evt) => {
      DOMUtils.preventEvent(evt, true);
    },
    { capture: true, overrideTarget: false }
  );

  return [
    addStyle(/*css*/ `
      .video-info-detail[data-e2e="video-info"] .title[data-e2e="video-desc"]{
        user-select: all !important;
        pointer-events: auto !important;
      }
      `),
    () => {
      listener.off();
    },
  ];
}

/**
 * 收藏夹显示滚动条
 */
export function playerCollectShowScroll() {
  log.info(`收藏夹显示滚动条`);
  return addStyle(/*css*/ `
      [data-e2e="video-player-collect"] + div div:has(>.semi-radioGroup),
      [data-e2e="video-player-collect"] + div div:has(>div>.semi-checkbox){
        scrollbar-width: thin !important;
      }
    `);
}
