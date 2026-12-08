import { DOMUtils, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import { defineMenuFeature, douYinFeatureRuntime, isDouYinActiveLiveRoute } from "@/runtime/FeatureRuntime";
import { ReactUtils } from "@components/utils/ReactUtils";

let settingPanelQueue: Promise<void> = Promise.resolve();

const enqueueSettingPanelTask = (task: () => Promise<void>): Promise<void> => {
  const next = settingPanelQueue.then(task, task);
  settingPanelQueue = next.catch(() => {});
  return next;
};

const waitDanmakuOptionNode = (
  label: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<HTMLElement | null | undefined> => {
  const queryOption = () =>
    DOMUtils.selector<HTMLElement>(
      `xpath://div[@data-e2e="danmaku-setting-icon"]/following::span[contains(text(),"${label}")]`
    );
  if (signal?.aborted) {
    return Promise.resolve(null);
  }
  const existing = queryOption();
  if (existing) {
    return Promise.resolve(existing);
  }
  return new Promise<HTMLElement | null | undefined>((resolve) => {
    let settled = false;
    let stopObserver: (() => void) | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const finish = (el: HTMLElement | null | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timerId != null) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      signal?.removeEventListener("abort", onAbort);
      stopObserver?.();
      stopObserver = undefined;
      resolve(el);
    };
    const onAbort = () => {
      finish(null);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    stopObserver = DouYinMutationScheduler.register({
      id: `live.danmakuOptionWait.${label}`,
      scope: "live",
      target: document,
      config: {
        childList: true,
        subtree: true,
      },
      immediate: true,
      minIntervalMs: 50,
      priority: "frame",
      run: () => {
        if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
          finish(null);
          return;
        }
        const $found = queryOption();
        if ($found) {
          finish($found);
        }
      },
    });
    if (settled) {
      stopObserver();
      stopObserver = undefined;
      return;
    }
    timerId = setTimeout(() => {
      finish(null);
    }, timeoutMs);
  });
};

const closeDanmakuOptions = (labels: string[], signal?: AbortSignal) => {
  if (labels.length === 0 || signal?.aborted) {
    return;
  }
  log.info(`【屏蔽】弹幕设置项：${labels.join("、")}`);
  ReactUtils.waitReactPropsToSet(
    '[data-e2e="danmaku-setting-icon"]',
    "reactProps",
    {
      check(reactPropInst) {
        return typeof reactPropInst?.onMouseEnter === "function" && typeof reactPropInst?.onMouseLeave === "function";
      },
      set(reactPropInst) {
        if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
          return;
        }
        void enqueueSettingPanelTask(async () => {
          if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
            return;
          }
          const onMouseEnter = reactPropInst.onMouseEnter;
          const onMouseLeave = reactPropInst.onMouseLeave;
          log.info(`【屏蔽】弹出弹幕设置面板（${labels.join("、")}）`);
          onMouseEnter();
          try {
            for (const label of labels) {
              if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
                return;
              }
              const $el = await waitDanmakuOptionNode(label, 2000, signal);
              if (signal?.aborted || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
                return;
              }
              if (!$el) {
                log.error(`【屏蔽】${label}-未找到目标选项`);
                continue;
              }
              const $next = DOMUtils.next($el);
              if (!$next) {
                log.error(`【屏蔽】${label}-未找到 Checkbox 按钮`);
                continue;
              }
              const rect = utils.getReactInstance($next);
              const onClick = rect?.reactFiber?.child?.child?.memoizedProps?.onClick;
              const checked = rect?.reactFiber?.child?.memoizedProps?.checked;
              if (typeof checked === "boolean" && checked && typeof onClick === "function") {
                log.success(`点击关闭 ${label}`);
                onClick();
              }
            }
          } catch (error) {
            log.error(error);
          } finally {
            // Always close the popover immediately even when aborted mid-wait or on lookup failure.
            try {
              onMouseLeave();
            } catch (error) {
              log.error(error);
            }
          }
        });
      },
    },
    { signal }
  );
};

export const DouYinLiveDanmaku = {
  init() {
    douYinFeatureRuntime.register(
      defineMenuFeature<[boolean, boolean]>({
        id: "dy-live-danmaku-block-settings",
        scope: "route",
        keys: ["dy-live-danmaku-block-gift", "dy-live-danmaku-block-lucky-bag"],
        mode: "or",
        matchRoute: isDouYinActiveLiveRoute,
        remountOnRouteChange: true,
        mount: ({ settings, signal }) => {
          const labels: string[] = [];
          if (settings.isEnabled("dy-live-danmaku-block-gift")) {
            labels.push("送礼信息");
          }
          if (settings.isEnabled("dy-live-danmaku-block-lucky-bag")) {
            labels.push("福袋口令");
          }
          closeDanmakuOptions(labels, signal);
        },
      })
    );
  },
  /**
   * 【屏蔽】送礼信息
   */
  blockGift(signal?: AbortSignal) {
    closeDanmakuOptions(["送礼信息"], signal);
  },
  /**
   * 【屏蔽】福袋口令
   */
  blockLuckyBag(signal?: AbortSignal) {
    closeDanmakuOptions(["福袋口令"], signal);
  },
};
