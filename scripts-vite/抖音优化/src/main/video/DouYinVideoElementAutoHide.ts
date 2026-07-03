import { $, addStyle, DOMUtils, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { Panel } from "@components/setting/panel";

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
 */
export const DouYinVideoElementAutoHide = (delayTimeKey: string, selectors: string[]) => {
  const isInjectAttrName = "data-is-inject-mouse-hide";
  const opacityShowAttrName = "data-opacity-show";
  const opacityHideAttrName = "data-opacity-hide";
  const result: any[] = [];
  const delayTime = () => Panel.getValue<number>(delayTimeKey);

  const hideStyle = (__delayTime__ = delayTime()) => {
    if (__delayTime__ === 0) {
      // 直接隐藏
      return /*css*/ `
            ${selectors.join(",")}{
                opacity: 0 !important;
                
                &:hover,
                &[${opacityShowAttrName}]{
                    opacity: 1 !important;
                }
                ${__delayTime__ === 0 ? "transition: none !important;" : ""}
            }
            `;
    } else {
      // 主动添加隐藏属性才会隐藏
      return /*css*/ `
            ${selectors.join(",")}{
                &[${opacityHideAttrName}]{
                    opacity: 0 !important;
                }
                &:hover{
                    opacity: 1 !important;
                }
            }
            `;
    }
  };
  const $style = addStyle(hideStyle());
  result.push($style);
  const listenerId = Panel.addValueChangeListener(delayTimeKey, (key, newValue, oldValue) => {
    DOMUtils.html($style, hideStyle(newValue));
  });
  result.push(() => {
    Panel.removeValueChangeListener(listenerId);
  });
  const lockFn = new utils.LockFunction(() => {
    DouYinPerformance.measure(
      "player.observer.elementAutoHide.scan",
      () => {
        /** 视频信息列表 */
        selectors.forEach((selector) => {
          const $el = $<HTMLElement>(`${selector.trim()}:not([${isInjectAttrName}])`);
          if (!$el) {
            return;
          }

          $el.setAttribute(isInjectAttrName, "");
          let timeId: number | undefined = 0;
          /**
           * 显示
           */
          const show = () => {
            utils.workerClearTimeout(timeId);
            if (delayTime() === 0) {
              // 默认隐藏的，强制显示
              $el.setAttribute(opacityShowAttrName, "");
            } else {
              // 移除隐藏的
              $el.removeAttribute(opacityHideAttrName);
            }
          };
          /**
           * 隐藏
           */
          const hide = (enableDelayTime: boolean = false) => {
            utils.workerClearTimeout(timeId);
            if (enableDelayTime) {
              timeId = utils.workerSetTimeout(() => {
                hide(false);
              }, delayTime());
              return;
            }
            if (delayTime() === 0) {
              // 这个是默认隐藏，移除显示的
              $el.removeAttribute(opacityShowAttrName);
            } else {
              // 隐藏
              $el.setAttribute(opacityHideAttrName, "");
            }
          };
          const showListener = DOMUtils.on($el, ["mouseenter", "touchstart"], (event) => {
            show();
          });
          const hideListener = DOMUtils.on($el, ["mouseleave", "touchend", "touchcancel"], (event) => {
            hide();
          });
          const interObserver = new IntersectionObserver(
            (entries) => {
              DouYinPerformance.measure("player.observer.elementAutoHide.intersection", () => {
                const intersection = entries[0];
                const intersectionObserverInfo = Reflect.get($el, "data-intersection-observer") || [];
                if (intersection.isIntersecting) {
                  // 进入视图 强制显示，然后延迟隐藏
                  show();
                  hide(true);
                  intersectionObserverInfo.push({
                    time: utils.formatTime(),
                    message: "进入视图",
                    isIntersecting: intersection.isIntersecting,
                  });
                } else {
                  // 离开视图 直接显示吧，下次显示就不用强制过渡显示了
                  // show();
                  intersectionObserverInfo.push({
                    time: utils.formatTime(),
                    message: "离开视图",
                    isIntersecting: intersection.isIntersecting,
                  });
                }
                Reflect.set($el, "data-intersection-observer", intersectionObserverInfo);
              });
            },
            {
              root: null,
              rootMargin: "0px",
              threshold: 0.03,
            }
          );
          interObserver.observe($el);

          result.push(() => {
            showListener.off();
            hideListener.off();
            interObserver.unobserve($el);
            interObserver.disconnect();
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
  });

  return result;
};
