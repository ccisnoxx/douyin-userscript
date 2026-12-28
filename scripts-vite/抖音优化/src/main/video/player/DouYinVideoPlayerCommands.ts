/**
 * Direct command layer for video player actions.
 *
 * Shortcuts and UI handlers invoke commands here instead of importing the
 * `DouYinVideoPlayer` facade, eliminating circular module dependencies.
 */
import { $$, DOMUtils, log } from "@/env";
import { DouYinElementUtil } from "@/utils/DouYinElementUtil";
import { DouYinUtils } from "@/utils/DouYinUtils";
import Qmsg from "qmsg";
import { douYinPlayerRuntime, isPlayerPreview } from "./DouYinPlayerRuntime";
import { supportVideoDownloader } from "./DouYinVideoPlayerDownloader";
import { autoEnterElementFullScreen } from "./DouYinVideoPlayerFullscreen";
import { chooseVideoRate } from "./DouYinVideoPlayerPlayback";
import type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

export const DouYinVideoPlayerCommands = {
  setRate(rate: VideoPlayerRate = "1") {
    return chooseVideoRate(rate);
  },
  openDownloader($parseNode?: Element) {
    if ($parseNode) {
      return supportVideoDownloader($parseNode);
    }
    const activeContext = douYinPlayerRuntime.resolveCurrent();
    if (activeContext?.root) {
      return supportVideoDownloader(activeContext.root);
    }
    const videosInViewVideoList = DouYinElementUtil.getInViewVideo();
    const $shareList = $$('[data-e2e="video-player-share"]');
    const playerShareInViewList = DouYinElementUtil.getInViewNode($shareList);
    if (!videosInViewVideoList.length && !playerShareInViewList.length) {
      log.error("未找到在可视区域内的视频/图文");
      return;
    }
    const $el = videosInViewVideoList?.[0]?.$el || playerShareInViewList?.[0]?.$el;
    return supportVideoDownloader($el);
  },
  toggleMute() {
    const activeVideo = douYinPlayerRuntime.resolveCurrent()?.video;
    if (activeVideo && activeVideo.isConnected && !DouYinUtils.isVideoEmptySrc(activeVideo)) {
      const muted = !activeVideo.muted;
      log.success(`切换当前活动video标签的静音状态为 ${muted}`);
      activeVideo.muted = muted;
      return;
    }
    const $videos = $$<HTMLVideoElement>("video[src]");
    $videos.forEach(($video) => {
      if (isPlayerPreview($video) || DouYinUtils.isVideoEmptySrc($video)) return;
      const muted = !$video.muted;
      log.success(`切换video标签的静音状态为 ${muted}`);
      $video.muted = muted;
    });
  },
  enterFullscreen(userKeyBoard = false, isWebSiteFullScreen = true, options?: { signal?: AbortSignal }) {
    return autoEnterElementFullScreen(userKeyBoard, isWebSiteFullScreen, options);
  },
  nextChapter() {
    const activeContext = douYinPlayerRuntime.resolveCurrent();
    let $container: HTMLElement | null = activeContext?.root ?? null;
    if (!$container) {
      const videosInViewVideoList = DouYinElementUtil.getInViewVideo();
      const $video = videosInViewVideoList[0]?.$el;
      if (!$video) {
        Qmsg.error("未找到在可视区域内的视频");
        return;
      }
      $container =
        $video.closest<HTMLElement>(".xgplayer, .douyin-player") || $video.closest<HTMLElement>(".basePlayerContainer");
    }
    if (!$container) {
      Qmsg.error("未找到视频容器");
      return;
    }
    const $nextChapter = DOMUtils?.selector<HTMLElement>(
      '[data-e2e="chapter-container"] span:contains("下一章")',
      $container
    );
    if (!$nextChapter) {
      Qmsg.error("未找到【下一章】");
      return;
    }
    $nextChapter.click();
  },
};
