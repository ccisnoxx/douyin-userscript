/**
 * Playback quality, rate, and video fit commands.
 */
import { $$, addStyle, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinElementUtil } from "@/utils/DouYinElementUtil";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

/**
 * 选择视频清晰度(画质)
 *
 * "Win32", "Windows" 限制hardwareConcurrency > 8 才有超清2k、4k的视频
 *
 * "Mac68K", "MacPPC", "Macintosh", "MacIntel" 限制hardwareConcurrency >= 8 才有超清2k、4k的视频
 *
 * @param [mode=0] 视频播放模式
 */
export function chooseQuality(mode = 0) {
  log.info("选择视频清晰度: " + mode);
  const QualitySessionKey = "MANUAL_SWITCH";

  const definition = [
    {
      done: 1,
      gearClarity: "20",
      qualityType: 72,
      gearName: "超清 4K",
      gearType: -2,
      clarityReal: [
        "adapt_lowest_4_1",
        "normal_1080_0",
        "adapt_lowest_1440_1",
        "low_720_0",
        "normal_720_0",
        "low_540_0",
        "normal_540_0",
        "adapt_lowest_1080_1",
        "lower_540_0",
        "adapt_low_540_0",
        "720_2_1",
        "540_2_1",
        "540_3_1",
      ],
    },
    {
      done: 1,
      gearClarity: "10",
      qualityType: 7,
      gearName: "超清 2K",
      gearType: -1,
      clarityReal: [
        "adapt_lowest_4_1",
        "normal_1080_0",
        "adapt_lowest_1440_1",
        "low_720_0",
        "normal_720_0",
        "low_540_0",
        "normal_540_0",
        "adapt_lowest_1080_1",
        "lower_540_0",
        "adapt_low_540_0",
        "720_2_1",
        "540_2_1",
        "540_3_1",
      ],
    },
    {
      done: 1,
      gearClarity: "5",
      gearName: "高清 1080P",
      gearType: 1,
      clarityReal: [
        "normal_1080_0",
        "normal_1080_0",
        "normal_720_0",
        "low_720_0",
        "normal_540_0",
        "low_720_0",
        "low_540_0",
        "low_540_0",
        "lower_540_0",
        "adapt_low_540_0",
        "adapt_low_540_0",
        "adapt_lowest_1080_1",
        "720_2_1",
        "720_2_1",
        "720_3_1",
        "540_2_1",
        "720_3_1",
        "540_2_1",
        "720_4_1",
        "720_4_1",
        "540_3_1",
        "540_3_1",
      ],
      qualityType: 1,
    },
    {
      done: 1,
      gearClarity: "4",
      gearName: "高清 720P",
      gearType: 2,
      clarityReal: [
        "normal_1080_0",
        "normal_1080_0",
        "normal_720_0",
        "low_720_0",
        "normal_540_0",
        "low_720_0",
        "low_540_0",
        "low_540_0",
        "lower_540_0",
        "adapt_low_540_0",
        "adapt_low_540_0",
        "adapt_lowest_1080_1",
        "720_2_1",
        "720_2_1",
        "720_3_1",
        "540_2_1",
        "720_3_1",
        "540_2_1",
        "720_4_1",
        "720_4_1",
        "540_3_1",
        "540_3_1",
      ],
      qualityType: 10,
    },
    {
      done: 1,
      gearClarity: "3",
      gearName: "标清 540P",
      gearType: 3,
      clarityReal: [
        "normal_1080_0",
        "normal_1080_0",
        "normal_720_0",
        "low_720_0",
        "normal_540_0",
        "low_720_0",
        "low_540_0",
        "low_540_0",
        "lower_540_0",
        "adapt_low_540_0",
        "adapt_low_540_0",
        "adapt_lowest_1080_1",
        "720_2_1",
        "720_2_1",
        "720_3_1",
        "540_2_1",
        "720_3_1",
        "540_2_1",
        "720_4_1",
        "720_4_1",
        "540_3_1",
        "540_3_1",
      ],
      qualityType: 20,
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
      done: 1,
      gearClarity: "0",
      gearName: "智能",
      gearType: 0,
      clarityReal: [
        "normal_1080_0",
        "normal_1080_0",
        "normal_720_0",
        "low_720_0",
        "normal_540_0",
        "low_720_0",
        "low_540_0",
        "low_540_0",
        "lower_540_0",
        "adapt_low_540_0",
        "adapt_low_540_0",
        "adapt_lowest_1080_1",
        "720_2_1",
        "720_2_1",
        "720_3_1",
        "540_2_1",
        "720_3_1",
        "540_2_1",
        "720_4_1",
        "720_4_1",
        "540_3_1",
        "540_3_1",
      ],
    },
    {
      done: -999,
      gearClarity: "-999",
      gearName: "无",
      gearType: -999,
    },
  ];
  const choose = definition.find((item) => item.gearType === mode);
  /**
   * 抖音清晰度读取是来自session的
   * @param value
   */
  const setVideoQuality = function (value: (typeof definition)[number], valueStr: string) {
    const localQualityStr = unsafeWindow.sessionStorage.getItem(QualitySessionKey);
    if (localQualityStr) {
      const localQualityConfig = utils.toJSON(localQualityStr);
      if (localQualityConfig?.["gearName"] === value.gearName) {
        // 已相同
        return;
      }
    }
    unsafeWindow.sessionStorage.setItem(QualitySessionKey, valueStr);
  };
  if (choose) {
    if (choose.gearName === "无") {
      return;
    }
    const chooseStr = JSON.stringify(choose);
    const intervalId = setInterval(() => {
      setVideoQuality(choose, chooseStr);
    }, 200);
    const timeoutId = setTimeout(() => {
      clearInterval(intervalId);
    }, 1 * 1000);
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
export function chooseVideoRate(rate: VideoPlayerRate = "1", options?: { silent?: boolean }) {
  const Definition_Key = "player_playbackratio";
  /**
   * 设置播放倍速
   *
   * 先设置session的值，再调用更新函数
   * @param value
   */
  const setRate = function (value: VideoPlayerRate = "1") {
    unsafeWindow.sessionStorage.setItem(Definition_Key, String(value));
    let isSuccess = false;
    const $$playbackSetting = [
      ...$$<HTMLLIElement>("xg-icon.xgplayer-playback-setting"),
      ...$$<HTMLElement>(".douyin-player-playback-setting"),
    ];
    if (!$$playbackSetting.length) {
      if (!options?.silent) {
        Qmsg.error("未找到倍速按钮元素");
      }
      return false;
    }
    $$playbackSetting.forEach(($playbackSetting) => {
      const $video = DouYinElementUtil.findUpward<HTMLVideoElement>($playbackSetting, "video");
      if ($video) {
        $video.playbackRate = Number(value);
      }
      const $container = utils.getReactInstance($playbackSetting).reactContainer;
      const updatePlayBackRatio = $container?.memoizedState?.element?.props?.xgCase?.updatePlayBackRatio;
      if (typeof updatePlayBackRatio === "function") {
        updatePlayBackRatio();
        isSuccess = true;
      }
    });
    if (!isSuccess) {
      if (!options?.silent) {
        Qmsg.error("设置倍速失败，原因：未找到更新播放倍速的函数");
      }
    } else {
      log.success("调用函数设置倍速成功");
    }
    return isSuccess;
  };
  return setRate(rate);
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
		.xgplayer video,
    .douyin-player video {
			object-fit: ${value};
		}
		`);
}

/**
 * 固定倍速
 * @param rate 速度
 */
export function playbackrate(rate: number | string) {
  const numericRate = Number(rate);
  if (utils.isNull(rate) || Number.isNaN(numericRate)) return;
  log.info(`自定义播放倍速：${rate}`);
  const rateStr = String(rate) as VideoPlayerRate;
  const lockFn = new utils.LockFunction(() => {
    let applied = false;
    DouYinPerformance.measure(
      "player.playbackRate.scan",
      () => {
        if (DouYinRouter.isLive()) return;
        applied = Boolean(chooseVideoRate(rateStr, { silent: true }));
        if (!applied) {
          $$<HTMLVideoElement>("video").forEach(($video) => {
            if ($video.closest('[data-e2e="feed-live"]')) return;
            $video.playbackRate = numericRate;
          });
        }
      },
      () => ({
        pathname: window.location.pathname,
        rate: numericRate,
        applied,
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
    mutationSelectors: ["video", "xg-icon.xgplayer-playback-setting", ".douyin-player-playback-setting"],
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
      if (!chooseVideoRate("1", { silent: true })) {
        $$<HTMLVideoElement>("video").forEach(($video) => {
          $video.playbackRate = 1;
        });
      }
    },
  ];
}
