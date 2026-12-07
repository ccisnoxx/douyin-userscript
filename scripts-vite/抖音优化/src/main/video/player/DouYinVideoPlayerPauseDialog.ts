/**
 * Pause-dialog auto-close behavior for inactive video playback.
 */
import { $$, DOMUtils, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";
import Qmsg from "qmsg";
import { DouYinVideoPlayerSettingRegistry } from "./DouYinVideoPlayerSettingsRegistry";

/**
 * 信息区域
 *
 * 长时间无操作，已暂停播放
 */
export function waitToRemovePauseDialog() {
  log.info("监听信息区域【长时间无操作，已暂停播放】弹窗");
  /**
   * 检测并关闭弹窗
   * @param $ele
   */
  const checkDialogToClose = ($ele: HTMLElement) => {
    const eleText = DOMUtils.text($ele);
    if (eleText.includes("长时间无操作") && eleText.includes("暂停播放")) {
      Qmsg.info(`出现【长时间无操作，已暂停播放】弹窗`);
      const $rect = utils.getReactInstance($ele);
      if (typeof $rect.reactProps === "object" && $rect.reactProps != null) {
        const closeDialogFn = utils.queryProperty($rect.reactProps, (obj) => {
          if (typeof obj?.["props"]?.["onClose"] === "function") {
            return {
              isFind: true,
              data: obj["props"]["onClose"],
            };
          } else {
            // 未找到，进入下一层
            const children = obj?.["props"]?.["children"] ?? obj?.["children"];
            return {
              isFind: false,
              data: Array.isArray(children) ? children[0] : children,
            };
          }
        });
        if (typeof closeDialogFn === "function") {
          closeDialogFn();
          Qmsg.success(`调用函数关闭【长时间无操作，已暂停播放】弹窗`);
          return true;
        }
      }
    }
    return false;
  };
  const waitToRemovePauseDialog = Panel.getDynamicValue(DouYinVideoPlayerSettingRegistry.waitToRemovePauseDialog.key);
  const lockFn = new utils.LockFunction(() => {
    let candidateCount = 0;
    let closedCount = 0;
    DouYinPerformance.measure(
      "player.pauseDialog.scan",
      () => {
        if (DouYinRouter.isLive()) {
          return;
        }
        if (!waitToRemovePauseDialog.value) {
          return;
        }
        const candidates = [
          ...Array.from($$<HTMLDivElement>(`.basePlayerContainer xg-bar.xg-right-bar + div`)),
          ...Array.from($$<HTMLElement>(`.basePlayerContainer div:has(>div):contains("长时间无操作")`)),
        ];
        candidateCount = candidates.length;
        candidates.forEach(($elementTiming) => {
          if (checkDialogToClose($elementTiming)) {
            closedCount++;
          }
        });
      },
      () => ({
        pathname: window.location.pathname,
        enabled: Boolean(waitToRemovePauseDialog.value),
        candidateCount,
        closedCount,
      })
    );
  });
  const stopObserver = DouYinMutationScheduler.register({
    id: "player.pauseDialog",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: [".basePlayerContainer xg-bar.xg-right-bar + div", ".basePlayerContainer div:has(> div)"],
    immediate: true,
    minIntervalMs: 100,
    run: () => {
      lockFn.run();
    },
  });
  return [
    () => {
      stopObserver();
    },
    waitToRemovePauseDialog.destory,
  ];
}
