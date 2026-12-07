/**
 * Style and layout commands for the video player feature.
 */
import { DOMUtils, addStyle, log } from "@/env";
import { DouYinVideoElementAutoHide, DouYinVideoElementAutoHideInjectAttr } from "../DouYinVideoElementAutoHide";
import { DouYinVideoPlayerSettingRegistry } from "./DouYinVideoPlayerSettingsRegistry";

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
		.basePlayerContainer .dySwiperSlide img+div,
    /* 直播间背景色 */
    [data-e2e="feed-live"] .douyin-player-dynamic-background > div[style*="background"]{
			background: ${color}  !important;
		}
		`);
}

// 一个锚点可能位于嵌套播放器中；保留原选择器可命中的全部父容器。
const getPlayerChildContainers = ($anchor: Element): HTMLElement[] => {
  const containers: HTMLElement[] = [];
  let $container = $anchor.closest<HTMLElement>(".douyin-player > div");
  while ($container) {
    containers.push($container);
    $container = $container.parentElement?.closest<HTMLElement>(".douyin-player > div") ?? null;
  }
  return containers;
};

/**
 * 自动隐藏视频底部的控件
 */
export function autoHideBottomControls(value: "info" | "controls" | "info-controls") {
  log.info(`自动隐藏视频底部的控件`);
  const delayTimeKey = DouYinVideoPlayerSettingRegistry.autoHideBottomControlsDelayTime.key;
  const hideConfig = {
    info: () =>
      DouYinVideoElementAutoHide(
        delayTimeKey,
        [
          "div:has(>#video-info-wrap)",
          ".player-position-box-bottom",
          // 直播
          '.douyin-player > div:has([aria-label*="直播"])',
        ],
        false,
        {
          selectors: ["#video-info-wrap", ".player-position-box-bottom", '.douyin-player [aria-label*="直播"]'],
          resolveTargets: ($anchor) => {
            if ($anchor.id === "video-info-wrap") {
              return [$anchor.parentElement];
            }
            if ($anchor.matches(".player-position-box-bottom")) {
              return [$anchor as HTMLElement];
            }
            return getPlayerChildContainers($anchor);
          },
        }
      ),
    controls: () =>
      DouYinVideoElementAutoHide(delayTimeKey, [
        "xg-controls.xgplayer-controls",
        // 搜索页面的视频控件
        ".douyin-player-controls",
      ]),
  };
  if (value === "info") {
    return hideConfig.info();
  } else if (value === "controls") {
    return hideConfig.controls();
  } else if (value === "info-controls") {
    return [
      ...hideConfig.info(),
      ...hideConfig.controls(),
      addStyle(/*css*/ `
        div:has(div[${DouYinVideoElementAutoHideInjectAttr}]:hover #video-info-wrap) xg-controls.xgplayer-controls,
        div:has(xg-controls.xgplayer-controls:hover) div:has(>#video-info-wrap)[data-opacity-hide],
        div:has(.player-position-box-bottom:hover) xg-controls.xgplayer-controls,
        div:has(xg-controls.xgplayer-controls:hover) .player-position-box-bottom{
            opacity: 1 !important;
        }
        /* 直播 */
        .douyin-player:has([${DouYinVideoElementAutoHideInjectAttr}]:hover [aria-label*="直播"]) .douyin-player-controls,
        div:has(.douyin-player-controls:hover) .douyin-player > div:has([aria-label*="直播"]){
          opacity: 1 !important;
        }
      `),
    ];
  }
}

/**
 * 自动隐藏右侧工具栏
 */
export function rightToolBarAutoHide() {
  log.info(`自动隐藏右侧工具栏`);
  const liveToolbarIconSelector =
    'svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"]';
  const result = DouYinVideoElementAutoHide(
    DouYinVideoPlayerSettingRegistry.rightToolBarAutoHideDelayTime.key,
    [".positionBox", `[data-e2e="feed-live"] .douyin-player > div:has(${liveToolbarIconSelector})`],
    true,
    {
      selectors: [".positionBox", `[data-e2e="feed-live"] .douyin-player ${liveToolbarIconSelector}`],
      resolveTargets: ($anchor) =>
        $anchor.matches(".positionBox") ? [$anchor as HTMLElement] : getPlayerChildContainers($anchor),
    }
  );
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
			xg-video-container.xg-video-container,
      .douyin-player-video-container{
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
