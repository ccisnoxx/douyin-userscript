import { $$, addStyle, DOMUtils, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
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
  const elementCleanups = new Map<HTMLElement, () => void>();
  const cleanupDisconnectedElements = () => {
    elementCleanups.forEach((cleanup, $el) => {
      if (!$el.isConnected) {
        cleanup();
      }
    });
  };
  const lockFn = new utils.LockFunction(() => {
    DouYinPerformance.measure(
      "player.observer.elementAutoHide.scan",
      () => {
        if (DouYinRouter.isLive()) {
          return;
        }
        cleanupDisconnectedElements();
        /** 视频信息列表 */
        selectors.forEach((selector) => {
          $$<HTMLElement>(`${selector.trim()}:not([${DouYinVideoElementAutoHideInjectAttr}])`).forEach(($el) => {
            if ($el.querySelector(`[${DouYinVideoElementAutoHideInjectAttr}]`)) return;
            if ($el.closest(`[${DouYinVideoElementAutoHideInjectAttr}]`)) return;
            $el.setAttribute(DouYinVideoElementAutoHideInjectAttr, "");

            let timeId: ReturnType<typeof setTimeout> | undefined;
            /**
             * 显示
             */
            const show = () => {
              clearTimeout(timeId);
              if (delayTime.value === 0) {
                // 默认隐藏的，强制显示
                $el.setAttribute(opacityShowAttrName, "");
              } else {
                // 移除隐藏
                $el.removeAttribute(opacityHideAttrName);
                // 添加强制显示
                $el.setAttribute(opacityShowAttrName, "");
              }
            };
            /**
             * 隐藏
             */
            const hide = (isEnableDelayTime: boolean = false) => {
              clearTimeout(timeId);
              if (isEnableDelayTime) {
                timeId = setTimeout(() => {
                  hide(!isEnableDelayTime);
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
            };
            const interObserver = new IntersectionObserver(
              (entries) => {
                DouYinPerformance.measure("player.observer.elementAutoHide.intersection", () => {
                  const intersection = entries[0];
                  if (intersection.isIntersecting) {
                    // 进入视图 强制显示，然后延迟隐藏
                    show();
                    hide(true);
                  }
                });
              },
              {
                root: null,
                rootMargin: "50px",
                threshold: 0.1,
              }
            );
            interObserver.observe($el);

            const cleanupElement = () => {
              clearTimeout(timeId);
              interObserver.unobserve($el);
              interObserver.disconnect();
              $el.removeAttribute(DouYinVideoElementAutoHideInjectAttr);
              $el.removeAttribute(opacityShowAttrName);
              $el.removeAttribute(opacityHideAttrName);
              elementCleanups.delete($el);
            };
            elementCleanups.set($el, cleanupElement);
          });
        });
      },
      {
        selectorCount: selectors.length,
      }
    );
  });
  const stopObserver = DouYinMutationScheduler.register({
    id: createElementAutoHideTaskId(delayTimeKey, selectors),
    scope: "player",
    target: document.body || document.documentElement,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: selectors,
    immediate: true,
    minIntervalMs: 100,
    run: () => {
      lockFn.run();
    },
    meta: () => ({
      selectorCount: selectors.length,
    }),
  });

  result.push(() => {
    stopObserver();
    [...elementCleanups.values()].forEach((cleanup) => {
      cleanup();
    });
    elementCleanups.clear();
  });

  return result;
};
