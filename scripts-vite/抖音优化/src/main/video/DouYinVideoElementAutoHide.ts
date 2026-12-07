import { addStyle, DOMUtils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";

export const DouYinVideoElementAutoHideInjectAttr = "data-is-inject-mouse-hide";

const createElementAutoHideTaskId = (delayTimeKey: string, selectors: string[]) => {
  const text = `${delayTimeKey}:${selectors.join("|")}`;
  let hash = 0;
  for (let index = 0; index < text.length; index++) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0;
  }
  return `player.elementAutoHide.${delayTimeKey}.${Math.abs(hash).toString(36)}`;
};

/**
 * 自动隐藏元素
 * @param delayTimeKey 延迟时间
 * @param selectors 选择器
 * @param opacityIsImportant 是否强制应用透明度
 */
export const DouYinVideoElementAutoHide = (
  delayTimeKey: string,
  selectors: string[],
  opacityIsImportant: boolean = true
) => {
  const opacityShowAttrName = "data-opacity-show";
  const opacityHideAttrName = "data-opacity-hide";
  const result: any[] = [];
  const delayTime = Panel.getDynamicValue<number>(delayTimeKey, Panel.getDefaultValue(delayTimeKey));
  result.push(delayTime.destory);

  const hideCSSText = (__delayTime__ = delayTime.value) => {
    const importantCSSText = opacityIsImportant ? " !important" : "";
    if (__delayTime__ === 0) {
      // 直接隐藏
      return /*css*/ `
            ${selectors.join(",")}{
                opacity: 0${importantCSSText};
                transition: ${__delayTime__ === 0 ? "none !important;" : "opacity .3s linear !important;"}

                &[${opacityHideAttrName}]{
                    opacity: 0${importantCSSText};
                }
                &[${opacityShowAttrName}],
                &:hover{
                    opacity: 1${importantCSSText};
                }
            }
            `;
    } else {
      // 主动添加隐藏属性才会隐藏
      return /*css*/ `
            ${selectors.join(",")}{
                transition: opacity .3s linear !important;

                &[${opacityHideAttrName}]{
                    opacity: 0${importantCSSText};
                }
                &[${opacityShowAttrName}]{
                    opacity: 1${importantCSSText};
                }
                &:hover{
                    opacity: 1${importantCSSText};
                }
            }
            `;
    }
  };
  const $style = addStyle(hideCSSText());
  result.push($style);
  const listenerId = Panel.addValueChangeListener(delayTimeKey, (key, newValue) => {
    DOMUtils.html($style, hideCSSText(newValue));
  });
  result.push(() => {
    Panel.removeValueChangeListener(listenerId);
  });
  type ElementAutoHideState = {
    timerId?: ReturnType<typeof setTimeout>;
    show: () => void;
    hide: (isEnableDelayTime?: boolean) => void;
    cleanup: () => void;
  };
  const elementStates = new Map<HTMLElement, ElementAutoHideState>();
  const sharedInterObserver = new IntersectionObserver(
    (entries) => {
      DouYinPerformance.measure("player.observer.elementAutoHide.intersection", () => {
        for (let index = 0; index < entries.length; index++) {
          const entry = entries[index];
          if (!entry.isIntersecting) {
            continue;
          }
          const state = elementStates.get(entry.target as HTMLElement);
          if (!state) {
            continue;
          }
          // 进入视图 强制显示，然后延迟隐藏
          state.show();
          state.hide(true);
        }
      });
    },
    {
      root: null,
      rootMargin: "50px",
      threshold: 0.1,
    }
  );
  const cleanupDisconnectedElements = () => {
    elementStates.forEach((state, $el) => {
      if (!$el.isConnected) {
        state.cleanup();
      }
    });
  };
  const observerTarget = document.body || document.documentElement;
  const uninjectedSelectors = selectors.map(
    (selector) => `${selector.trim()}:not([${DouYinVideoElementAutoHideInjectAttr}])`
  );
  const scanAutoHideElements = (batch: DouYinMutationBatch) => {
    let candidateCount = 0;
    DouYinPerformance.measure(
      "player.observer.elementAutoHide.scan",
      () => {
        if (DouYinRouter.isLive()) {
          return;
        }
        cleanupDisconnectedElements();
        const $elements = DouYinMutationScheduler.collectElements<HTMLElement>(batch, uninjectedSelectors, {
          root: observerTarget,
        });
        candidateCount = $elements.length;
        $elements.forEach(($el) => {
          if ($el.hasAttribute(DouYinVideoElementAutoHideInjectAttr)) return;
          const existingState = elementStates.get($el);
          if (existingState) {
            // Reused element whose injected attribute was stripped by React re-render.
            $el.setAttribute(DouYinVideoElementAutoHideInjectAttr, "");
            existingState.show();
            existingState.hide(true);
            return;
          }
          if ($el.querySelector(`[${DouYinVideoElementAutoHideInjectAttr}]`)) return;
          if ($el.closest(`[${DouYinVideoElementAutoHideInjectAttr}]`)) return;
          $el.setAttribute(DouYinVideoElementAutoHideInjectAttr, "");

          const state: ElementAutoHideState = {
            timerId: undefined,
            show() {
              clearTimeout(state.timerId);
              if (delayTime.value === 0) {
                // 默认隐藏的，强制显示
                $el.setAttribute(opacityShowAttrName, "");
              } else {
                // 移除隐藏
                $el.removeAttribute(opacityHideAttrName);
                // 添加强制显示
                $el.setAttribute(opacityShowAttrName, "");
              }
            },
            hide(isEnableDelayTime: boolean = false) {
              clearTimeout(state.timerId);
              if (isEnableDelayTime) {
                state.timerId = setTimeout(() => {
                  state.hide(!isEnableDelayTime);
                }, delayTime.value);
                return;
              }
              if (delayTime.value === 0) {
                // 这个是默认隐藏，移除显示的
                $el.removeAttribute(opacityShowAttrName);
              } else {
                // 隐藏
                $el.setAttribute(opacityHideAttrName, "");
                // 移除强制显示
                $el.removeAttribute(opacityShowAttrName);
              }
            },
            cleanup() {
              clearTimeout(state.timerId);
              sharedInterObserver.unobserve($el);
              $el.removeAttribute(DouYinVideoElementAutoHideInjectAttr);
              $el.removeAttribute(opacityShowAttrName);
              $el.removeAttribute(opacityHideAttrName);
              elementStates.delete($el);
            },
          };
          elementStates.set($el, state);
          sharedInterObserver.observe($el);
        });
      },
      () => ({
        selectorCount: selectors.length,
        candidateCount,
        isFullScan: batch.isFullScan,
      })
    );
  };
  const stopObserver = DouYinMutationScheduler.register({
    id: createElementAutoHideTaskId(delayTimeKey, selectors),
    scope: "player",
    target: observerTarget,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: selectors,
    immediate: true,
    minIntervalMs: 100,
    priority: "idle",
    run: scanAutoHideElements,
    meta: () => ({
      selectorCount: selectors.length,
    }),
  });

  result.push(() => {
    stopObserver();
    [...elementStates.values()].forEach((state) => {
      state.cleanup();
    });
    elementStates.clear();
    sharedInterObserver.disconnect();
  });

  return result;
};
