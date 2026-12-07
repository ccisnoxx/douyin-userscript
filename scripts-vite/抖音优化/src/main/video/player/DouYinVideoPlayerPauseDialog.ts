/**
 * Pause-dialog auto-close behavior for inactive video playback.
 */
import { $$, DOMUtils, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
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
  const hasPauseDialogKeyword = ($el: Element) => {
    const text = $el.textContent;
    return Boolean(text && (text.includes("长时间无操作") || text.includes("暂停播放")));
  };
  const collectAffectedPlayerContainers = (batch: DouYinMutationBatch) => {
    const affected = new Set<HTMLElement>();
    const inspectNode = ($el: Element) => {
      if (!hasPauseDialogKeyword($el)) {
        return;
      }
      const $container = $el.closest<HTMLElement>(".basePlayerContainer");
      if ($container) {
        affected.add($container);
        return;
      }
      $el.querySelectorAll<HTMLElement>(".basePlayerContainer").forEach(($childContainer) => {
        affected.add($childContainer);
      });
    };
    batch.addedElements.forEach(inspectNode);
    batch.mutationTargets.forEach(inspectNode);
    return affected;
  };
  const collectDialogCandidates = (batch: DouYinMutationBatch) => {
    const candidates = new Set<HTMLElement>();
    if (batch.isFullScan) {
      $$<HTMLDivElement>(`.basePlayerContainer xg-bar.xg-right-bar + div`).forEach(($el) => {
        candidates.add($el);
      });
      $$<HTMLElement>(`.basePlayerContainer div:has(>div):contains("长时间无操作")`).forEach(($el) => {
        candidates.add($el);
      });
      return candidates;
    }
    const affectedContainers = collectAffectedPlayerContainers(batch);
    affectedContainers.forEach(($container) => {
      $container.querySelectorAll<HTMLDivElement>("xg-bar.xg-right-bar + div").forEach(($el) => {
        candidates.add($el);
      });
      $$<HTMLElement>(`div:has(>div):contains("长时间无操作")`, $container).forEach(($el) => {
        candidates.add($el);
      });
    });
    return candidates;
  };
  const scanPauseDialog = (batch: DouYinMutationBatch) => {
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
        const candidates = collectDialogCandidates(batch);
        candidateCount = candidates.size;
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
        isFullScan: batch.isFullScan,
      })
    );
  };
  const stopObserver = DouYinMutationScheduler.register({
    id: "player.pauseDialog",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: [".basePlayerContainer"],
    immediate: true,
    minIntervalMs: 100,
    priority: "idle",
    run: scanPauseDialog,
  });
  return [
    () => {
      stopObserver();
    },
    waitToRemovePauseDialog.destory,
  ];
}
