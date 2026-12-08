import { log, utils } from "@/env";
import { DouYinShortCut } from "@/main/DouYinShortCut";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { Panel } from "@components/setting/panel";
import type { ShortCutOption } from "@components/utils/ShortCut";
import Qmsg from "qmsg";
import { unsafeWindow } from "ViteGM";
import { DouYinVideoPlayerCommands } from "./DouYinVideoPlayerCommands";
import { DouYinVideoPlayerSettingRegistry } from "./DouYinVideoPlayerSettingsRegistry";
import { DouYinVideoPlayerShortcutRegistry } from "./DouYinVideoPlayerShortcutRegistry";

export const DouYinVideoPlayerShortCut = {
  shortCut: DouYinVideoPlayerShortcutRegistry.shortCut,
  $data: {
    rateMap: DouYinVideoPlayerShortcutRegistry.rateMap,
  },
  init() {
    return this.shortCut.initGlobalKeyboardListener(this.shorCutMapOption(), {
      capture: true,
      beforeCallBack() {
        if (DouYinRouter.isLive() || DouYinUtils.isIgnoreKeyboardTarget()) {
          // 不允许在直播或输入框焦点下执行
          return false;
        }
        return {
          onlyStopPropagation: true,
        };
      },
    });
  },
  /**
   * 快捷键配置
   */
  shorCutMapOption(): ShortCutOption {
    return {
      "dy-video-rate-low": {
        callback() {
          log.info("触发快捷键 ==> 调用倍速：小");
          const currentRate = unsafeWindow.sessionStorage.getItem("player_playbackratio") ?? "1";
          const findIndex = DouYinVideoPlayerShortCut.$data.rateMap.findIndex((rate) => {
            return rate === currentRate;
          });
          if (findIndex <= 0) {
            log.warn("触发快捷键 ==> 已是最小倍速: " + currentRate);
            return;
          }
          const prevRate = DouYinVideoPlayerShortCut.$data.rateMap[findIndex - 1];
          log.info("触发快捷键 ==> 设置倍速: " + prevRate);
          DouYinVideoPlayerCommands.setRate(prevRate);
        },
      },
      "dy-video-rate-up": {
        callback() {
          log.info("触发快捷键 ==> 调用倍速：大");
          const currentRate = unsafeWindow.sessionStorage.getItem("player_playbackratio") ?? "1";
          const findIndex = DouYinVideoPlayerShortCut.$data.rateMap.findIndex((rate) => {
            return rate === currentRate;
          });
          if (findIndex === -1 || findIndex === DouYinVideoPlayerShortCut.$data.rateMap.length - 1) {
            log.warn("触发快捷键 ==> 已是最大倍速: " + currentRate);
            return;
          }
          const nextRate = DouYinVideoPlayerShortCut.$data.rateMap[findIndex + 1];
          log.info("触发快捷键 ==> 设置倍速: " + nextRate);
          DouYinVideoPlayerCommands.setRate(nextRate);
        },
      },
      "dy-video-shortcut-immersionMode": {
        callback() {
          let value = Panel.getValue(
            DouYinVideoPlayerSettingRegistry.fullScreen.key,
            DouYinVideoPlayerSettingRegistry.fullScreen.defaultValue
          );
          if (typeof value === "boolean") {
            // 开 => 关
            // 关 => 开
            value = !value;
          } else {
            // 开
            value = true;
          }
          log.info("触发快捷键 ==> 沉浸模式：" + value);
          Panel.setValue(DouYinVideoPlayerSettingRegistry.fullScreen.key, value);
        },
      },
      "dy-video-shortcut-immersionMode-bottomInfoWrap-rightToolBar": {
        callback() {
          let value = Panel.getValue(
            DouYinVideoPlayerSettingRegistry.fullScreen.key,
            DouYinVideoPlayerSettingRegistry.fullScreen.defaultValue
          );
          const defaultValue = "bottomInfoWrap-rightToolBar";
          if (value === defaultValue) {
            // 开 => 关
            value = false;
          } else {
            // 开
            value = defaultValue;
          }
          log.info("触发快捷键 ==> 沉浸模式：" + value);
          Panel.setValue(DouYinVideoPlayerSettingRegistry.fullScreen.key, value);
        },
      },
      "dy-video-shortcut-changeVideoMuted": {
        callback() {
          log.info(`触发快捷键 ==> 切换静音状态`);
          DouYinVideoPlayerCommands.toggleMute();
        },
      },
      "dy-video-shortcut-parseVideo": {
        callback() {
          log.info(`触发快捷键 ==> 视频解析`);
          DouYinVideoPlayerCommands.openDownloader();
        },
      },
      "dy-video-shortcut-playbackRate": {
        callback() {
          log.info("触发快捷键 ==> 倍速播放");
          const enable = !Panel.getValue(
            DouYinVideoPlayerSettingRegistry.playbackRateEnabled.key,
            DouYinVideoPlayerSettingRegistry.playbackRateEnabled.defaultValue
          );
          const rate = Panel.getValue(
            DouYinVideoPlayerSettingRegistry.playbackRateValue.key,
            DouYinVideoPlayerSettingRegistry.playbackRateValue.defaultValue
          );
          if (enable) {
            if (utils.isNull(rate)) {
              Qmsg.error("请先选择固定倍速");
              return;
            }
            Qmsg.success("开启倍速：" + rate);
          } else {
            Qmsg.info("关闭倍速");
          }
          Panel.setValue(DouYinVideoPlayerSettingRegistry.playbackRateEnabled.key, enable);
        },
      },
      "dy-video-shortcut-nextChapter": {
        callback() {
          log.info("触发快捷键 ==> 下一章");
          DouYinVideoPlayerCommands.nextChapter();
        },
      },
    };
  },
};

DouYinShortCut.shortCut.addOtherShortCutInstance(DouYinVideoPlayerShortCut.shortCut);
DouYinVideoPlayerShortCut.shortCut.addOtherShortCutInstance(DouYinShortCut.shortCut);
