import { addStyle, log } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { addBlockCSS } from "@components/env.base";
import { Panel } from "@components/setting/panel";
import { removeStyleBottom } from "../player/DouYinVideoPlayerStyles";

/**
 * 底部工具栏 - 播放器组件
 */
export const DouYinVideoBlock_BottomToolbar_PlayerComponents = {
  init() {
    Panel.execMenuOnce(
      "shieldBottomVideoToolBar",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.blockBottomVideoToolBar();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolBar-play",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.blockPlay();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolBar-refresh",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.blockRefresh();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolBar-time",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.blockTime();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-blockChapterContainer",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.blockChapterContainer();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbarDanmuContainer",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.blockBottomVideoToolbarDanmuContainer();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-autoPlay",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.autoPlay();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-aiNotes",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.aiNotes();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-clearScreen",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.clearScreen();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-playclarity",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.playclarity();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-playback",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.playback();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-watchLater",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.watchLater();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-miniMode",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.miniMode();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-volume",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.volume();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-pageFullScreen",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.pageFullScreen();
      },
      void 0,
      true
    );
    Panel.execMenuOnce(
      "shieldBottomVideoToolbar-fullScreen",
      () => {
        if (DouYinRouter.isLive()) return;
        return this.fullScreen();
      },
      void 0,
      true
    );
  },
  /**
   * 【屏蔽】播放器组件
   */
  blockBottomVideoToolBar() {
    log.info("【屏蔽】播放器组件");
    return [
      addBlockCSS("xg-controls.xgplayer-controls", ".douyin-player-controls"),
      // 修复屏蔽后视频信息区域未沉底
      removeStyleBottom(),
      addStyle(/*css*/ `
        /* 视频信息往下移 */
			  #sliderVideo[data-e2e="feed-active-video"] div:has( > div > #video-info-wrap),
        div:has(> #video-info-wrap),
        /* 右侧的 点赞、评论、收藏、分享下移 */
        .positionBox,
        /* 直播间的信息往下移 */
        [data-e2e="feed-live"] .douyin-player > div:has([aria-label*="直播中"]),
        /* 直播间的最右侧的更多按钮往下移 */
        [data-e2e="feed-live"] .douyin-player > div:has(svg path[d="M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z"]){
            bottom: 0px !important;
        }
      `),
    ];
  },
  /**
   * 【屏蔽】播放
   */
  blockPlay() {
    log.info(`【屏蔽】播放`);
    return addBlockCSS(
      ".xgplayer-play",
      // 推荐视频中刷出的直播
      ".douyin-player-controls .douyin-player-play"
    );
  },
  /**
   * 【屏蔽】刷新
   */
  blockRefresh() {
    log.info(`【屏蔽】刷新`);
    return addBlockCSS(
      // 推荐视频中刷出的直播或者搜索结果的直播
      ".douyin-player-controls .douyin-player-play+slot:has(svg)"
    );
  },
  /**
   * 【屏蔽】播放时长
   */
  blockTime() {
    log.info(`【屏蔽】播放时长`);
    return addBlockCSS(
      ".xgplayer-time",
      // 在搜索页面下它会被强制flex !important
      // 这里要提高优先级
      ".search-result-card .xgplayer[id^='oK_'] xg-controls.xgplayer-controls xg-left-grid.xg-left-grid .xgplayer-play+xg-icon.xgplayer-time",
      ".douyin-player-controls .douyin-player-time"
    );
  },
  /**
   * 【屏蔽】章节要点
   */
  blockChapterContainer() {
    log.info(`【屏蔽】章节要点`);
    return addBlockCSS('.chapterContainer[data-e2e="chapter-container"]');
  },
  /**
   * 【屏蔽】底部视频工具栏的弹幕容器
   */
  blockBottomVideoToolbarDanmuContainer() {
    // 弹幕
    // .basePlayerContainer > div.danmu
    log.info("【屏蔽】底部视频工具栏的弹幕容器");
    return addBlockCSS(
      'xg-controls xg-inner-controls .danmakuContainer[data-e2e="danmaku-container"]',
      ".douyin-player-controls .danmakuContainer"
    );
  },
  /**
   * 【屏蔽】AI笔记
   */
  aiNotes() {
    log.info(`【屏蔽】AI笔记`);
    return addBlockCSS('.ai-note-container[data-e2e="ai-note-container"]');
  },
  /**
   * 【屏蔽】连播
   */
  autoPlay() {
    log.info(`【屏蔽】连播`);
    return addBlockCSS(
      ".xgplayer-autoplay-setting",
      // 直播视频的
      '[data-e2e="feed-live"] xg-controls xg-right-grid .pluginContainer',
      ".douyin-player-controls .douyin-player-controls-right slot:last-child:not([data-index])",
      ".douyin-player-autoplay-setting"
    );
  },
  /**
   * 【屏蔽】清屏
   */
  clearScreen() {
    log.info(`【屏蔽】清屏`);
    return addBlockCSS(".xgplayer-immersive-switch-setting", ".douyin-player-immersive-switch-setting");
  },
  /**
   * 【屏蔽】清晰度
   */
  playclarity() {
    log.info(`【屏蔽】清晰度`);
    return addBlockCSS(".xgplayer-playclarity-setting", ".douyin-player-playclarity-setting");
  },
  /**
   * 【屏蔽】倍速
   */
  playback() {
    log.info(`【屏蔽】倍速`);
    return addBlockCSS(".xgplayer-playback-setting", ".douyin-player-playback-setting");
  },
  /**
   * 【屏蔽】稍后再看
   */
  watchLater() {
    log.info(`【屏蔽】稍后再看`);
    return addBlockCSS(".xgplayer-watch-later", ".douyin-player-watch-later");
  },
  /**
   * 【屏蔽】小窗模式
   */
  miniMode() {
    log.info(`【屏蔽】小窗模式`);
    return addBlockCSS(".xgplayer-pip", ".douyin-player-inpicture");
  },
  /**
   * 【屏蔽】音量
   */
  volume() {
    log.info(`【屏蔽】音量`);
    return addBlockCSS(".xgplayer-volume", ".douyin-player-controls .douyin-player-volume");
  },
  /**
   * 【屏蔽】网页全屏
   */
  pageFullScreen() {
    log.info(`【屏蔽】网页全屏`);
    return addBlockCSS(".xgplayer-page-full-screen", ".douyin-player-page-full-screen");
  },
  /**
   * 【屏蔽】进入全屏
   */
  fullScreen() {
    log.info(`【屏蔽】进入全屏`);
    return addBlockCSS(".xgplayer-fullscreen", ".douyin-player-fullscreen");
  },
};
