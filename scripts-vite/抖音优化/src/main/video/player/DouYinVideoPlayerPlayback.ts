/**
 * Playback quality, rate, and video fit commands.
 */
import { $$, addStyle, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

/**
 * 选择视频清晰度
 * @param [mode=0] 视频播放模式
 */
export function chooseQuality(mode = 0) {
  log.info("选择视频清晰度: " + mode);
  const QualitySessionKey = "MANUAL_SWITCH";
  // const clarityReal = [
  //   "normal_720_0",
  //   "normal_1080_0",
  //   "normal_540_0",
  //   "low_720_0",
  //   "low_540_0",
  //   "adapt_lowest_1440_1",
  //   "lower_540_0",
  //   "adapt_low_540_0",
  //   "adapt_lowest_1080_1",
  //   "adapt_lowest_720_1",
  //   "adapt_540_1",
  //   "adapt_lower_540_1",
  //   "adapt_lowest_1440_1",
  //   "adapt_lowest_720_1",
  //   "adapt_540_1",
  //   "adapt_lower_540_1",
  //   "adapt_lowest_4_1",
  //   "adapt_lowest_hdr_4_1",
  // ];

  const definition = [
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "20",
      gearName: "超清 4K",
      gearType: -2,
      qualityType: 72,
    },
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "10",
      gearName: "超清 2K",
      gearType: -1,
      qualityType: 7,
    },
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "5",
      gearName: "高清 1080P",
      gearType: 1,
      qualityType: 2,
    },
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "4",
      gearName: "高清 720P",
      gearType: 2,
      qualityType: 15,
    },
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "3",
      gearName: "标清 540P",
      gearType: 3,
      qualityType: 21,
    },
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "2",
      gearName: "极速",
      gearType: 4,
      qualityType: 21,
    },
    {
      // clarityReal: clarityReal,
      done: 1,
      gearClarity: "0",
      gearName: "智能",
      gearType: 0,
    },
  ];
  const choose = definition.find((item) => item.gearType === mode);
  /**
   * 抖音清晰度读取是来自session的
   * @param value
   */
  function setVideoQuality(value: string) {
    unsafeWindow.sessionStorage.setItem(QualitySessionKey, value);
  }
  if (choose) {
    const chooseStr = JSON.stringify(choose);
    const intervalId = setInterval(() => {
      setVideoQuality(chooseStr);
    }, 250);
    const timeoutId = setTimeout(() => {
      clearInterval(intervalId);
    }, 10 * 1000);
    log.success("设置当前视频的清晰度: " + choose.gearName);
    return () => {
      clearInterval(intervalId);
      clearTimeout(timeoutId);
    };
  } else {
    log.error("该清晰度不存在: " + mode);
  }
}

/**
 * 选择视频倍速
 * @param [rate="1"] 倍速
 */
export function chooseVideoRate(rate: VideoPlayerRate = "1") {
  const Definition_Key = "player_playbackratio";
  /**
   * 设置播放倍速
   *
   * 先设置session的值，再调用更新函数
   * @param value
   */
  function setRate(value: VideoPlayerRate = "1") {
    unsafeWindow.sessionStorage.setItem(Definition_Key, value);
    $$<HTMLLIElement>("xg-icon.xgplayer-playback-setting").forEach(($playbackSetting) => {
      const $container = utils.getReactInstance($playbackSetting).reactContainer;
      const updatePlayBackRatio = $container?.memoizedState?.element?.props?.xgCase?.updatePlayBackRatio;
      if (typeof updatePlayBackRatio === "function") {
        updatePlayBackRatio();
      } else {
        Qmsg.error("设置倍速失败，原因：未找到更新播放倍速的函数");
      }
    });
  }
  setRate(rate);
}

/**
 * 自定义video object-fit
 * @param value
 */
export function objectFit(value: string) {
  const allowValue = ["fill", "contain", "cover", "none", "scale-down"];
  if (!allowValue.includes(value)) return;
  log.info(`自定义video object-fit`);
  return addStyle(/*css*/ `
		.xgplayer video {
			object-fit: ${value};
		}
		`);
}

/**
 * 自定义播放倍速
 * @param rate 速度
 */
export function playbackrate(rate: number) {
  log.info(`自定义播放倍速：${rate}`);
  const lockFn = new utils.LockFunction(() => {
    let candidateCount = 0;
    let appliedCount = 0;
    DouYinPerformance.measure(
      "player.playbackRate.scan",
      () => {
        if (DouYinRouter.isLive()) return;
        const videos = $$("video");
        candidateCount = videos.length;
        videos.forEach(($video) => {
          if ($video.closest('[data-e2e="feed-live"]')) return;
          $video.playbackRate = rate;
          appliedCount++;
        });
      },
      () => ({
        pathname: window.location.pathname,
        rate,
        candidateCount,
        appliedCount,
      })
    );
  });
  const stopObserver = DouYinMutationScheduler.register({
    id: "player.playbackRate",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: ["video"],
    immediate: true,
    minIntervalMs: 200,
    run: () => {
      lockFn.run();
    },
  });
  return [
    () => {
      stopObserver();
    },
    () => {
      $$("video").forEach(($video) => {
        $video.playbackRate = 1;
      });
    },
  ];
}
