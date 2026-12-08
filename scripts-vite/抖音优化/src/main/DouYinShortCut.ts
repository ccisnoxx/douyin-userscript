import { log } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { Panel } from "@components/setting/panel";
import { ShortCut, type ShortCutOption } from "@components/utils/ShortCut";

export const DouYinShortCut = {
  shortCut: new ShortCut("general-short-cut"),
  $data: {},
  init() {
    return this.shortCut.initGlobalKeyboardListener(this.shorCutMapOption(), {
      capture: true,
      beforeCallBack() {
        if (DouYinRouter.isLiveUCenter() || DouYinUtils.isIgnoreKeyboardTarget()) {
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
      "shortcut-shieldLeftNavigator": {
        callback() {
          log.info("触发快捷键 ==> 【屏蔽】左侧导航栏");
          const KEY = "shieldLeftNavigator";
          const enable = Panel.getValue(KEY);
          Panel.setValue(KEY, !enable);
        },
      },
      // "shortcut-shieldTopNavigator": {
      //   callback() {
      //     log.info("触发快捷键 ==> 【屏蔽】顶部导航栏");
      //     const KEY = "shieldTopNavigator";
      //     const enable = Panel.getValue(KEY);
      //     Panel.setValue(KEY, !enable);
      //   },
      // },
    };
  },
};
