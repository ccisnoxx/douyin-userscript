import { addStyle, DOMUtils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";

export const DouYinVideoElementAutoHideInjectAttr = "data-is-inject-mouse-hide";
export const DouYinVideoElementAutoHideRoleAttr = "data-dy-autohide-role";

export type DouYinVideoElementAutoHideHoverGroup = {
  attr: string;
  resolveHost: (el: HTMLElement) => HTMLElement | null;
};

export type DouYinVideoElementAutoHideOptions = {
  /** Optional role tag stamped on tracked targets (`data-dy-autohide-role`). */
  role?: string;
  /**
   * Optional CSS selectors used when `delayTime > 0` (e.g. role-attribute
   * selectors) to avoid `:has()` in dynamic opacity styles with zero FOUC.
   */
  delayedCssSelectors?: string[];
  /**
   * Optional shared hover-group sync that toggles `hoverGroup.attr="true"` on
   * the enclosing player container while any member in the group is hovered.
   */
  hoverGroup?: DouYinVideoElementAutoHideHoverGroup;
};

type SharedHoverSlot = {
  members: Set<HTMLElement>;
  detachHostListeners: () => void;
};

const sharedHoverHosts = new WeakMap<HTMLElement, Map<string, SharedHoverSlot>>();

const releaseHoverHostSlotIfEmpty = (
  host: HTMLElement,
  attr: string,
  attrMap: Map<string, SharedHoverSlot>,
  slot: SharedHoverSlot
) => {
  if (slot.members.size > 0) {
    return;
  }
  slot.detachHostListeners();
  attrMap.delete(attr);
  if (host.hasAttribute(attr)) {
    host.removeAttribute(attr);
  }
  if (attrMap.size === 0) {
    sharedHoverHosts.delete(host);
  }
};

const addHoverHostMember = (host: HTMLElement, attr: string, member: HTMLElement) => {
  let attrMap = sharedHoverHosts.get(host);
  if (!attrMap) {
    attrMap = new Map<string, SharedHoverSlot>();
    sharedHoverHosts.set(host, attrMap);
  }
  let slot = attrMap.get(attr);
  if (!slot) {
    const members = new Set<HTMLElement>();
    const onHostMouseLeave = () => {
      members.clear();
      const currentAttrMap = sharedHoverHosts.get(host);
      const currentSlot = currentAttrMap?.get(attr);
      if (currentAttrMap && currentSlot) {
        releaseHoverHostSlotIfEmpty(host, attr, currentAttrMap, currentSlot);
      }
    };
    const onHostMouseOver = () => {
      let changed = false;
      members.forEach((tracked) => {
        if (!tracked.isConnected || (typeof host.contains === "function" && !host.contains(tracked))) {
          members.delete(tracked);
          changed = true;
        }
      });
      if (changed) {
        const currentAttrMap = sharedHoverHosts.get(host);
        const currentSlot = currentAttrMap?.get(attr);
        if (currentAttrMap && currentSlot) {
          releaseHoverHostSlotIfEmpty(host, attr, currentAttrMap, currentSlot);
        }
      }
    };
    host.addEventListener("mouseleave", onHostMouseLeave);
    host.addEventListener("mouseover", onHostMouseOver);
    slot = {
      members,
      detachHostListeners() {
        host.removeEventListener("mouseleave", onHostMouseLeave);
        host.removeEventListener("mouseover", onHostMouseOver);
      },
    };
    attrMap.set(attr, slot);
  }
  slot.members.add(member);
  if (host.getAttribute(attr) !== "true") {
    host.setAttribute(attr, "true");
  }
};

const removeHoverHostMember = (host: HTMLElement | null | undefined, attr: string, member: HTMLElement) => {
  if (!host) {
    return;
  }
  const attrMap = sharedHoverHosts.get(host);
  const slot = attrMap?.get(attr);
  if (!attrMap || !slot) {
    return;
  }
  slot.members.delete(member);
  releaseHoverHostSlotIfEmpty(host, attr, attrMap, slot);
};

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
 * @param candidateScan 用简单锚点定位含 :has() 的隐藏容器，避免逐层执行关系选择器
 */
export const DouYinVideoElementAutoHide = (
  delayTimeKey: string,
  selectors: string[],
  opacityIsImportant: boolean = true,
  candidateScan?: {
    selectors: string[];
    resolveTargets: (anchor: Element) => (HTMLElement | null)[];
  },
  extraOptions?: DouYinVideoElementAutoHideOptions
) => {
  const opacityShowAttrName = "data-opacity-show";
  const opacityHideAttrName = "data-opacity-hide";
  const roleValue = extraOptions?.role;
  const delayedCssSelectors =
    extraOptions?.delayedCssSelectors && extraOptions.delayedCssSelectors.length > 0
      ? extraOptions.delayedCssSelectors
      : selectors;
  const hoverGroup = extraOptions?.hoverGroup;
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
            ${delayedCssSelectors.join(",")}{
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
  type ElementAutoHideState = {
    timerId?: ReturnType<typeof setTimeout>;
    pendingHide: boolean;
    show: () => void;
    hide: (isEnableDelayTime?: boolean, overrideDelayTime?: number) => void;
    reschedule: (nextDelayTime: number) => void;
    cleanup: () => void;
  };
  const elementStates = new Map<HTMLElement, ElementAutoHideState>();
  const listenerId = Panel.addValueChangeListener(delayTimeKey, (_key, newValue) => {
    const normalizedDelay =
      typeof newValue === "number" && Number.isFinite(newValue) ? Math.max(0, newValue) : (delayTime.value ?? 0);
    DOMUtils.html($style, hideCSSText(normalizedDelay));
    [...elementStates.values()].forEach((state) => {
      state.reschedule(normalizedDelay);
    });
  });
  result.push(() => {
    Panel.removeValueChangeListener(listenerId);
  });
  const observerTarget = document.body || document.documentElement;
  const uninjectedSelectors = selectors.map(
    (selector) => `${selector.trim()}:not([${DouYinVideoElementAutoHideInjectAttr}])`
  );
  const uninjectedSelector = uninjectedSelectors.join(", ");
  // When candidateScan narrows childList gating to inner anchors, observe tracked containers directly
  // for attribute stripping by React re-renders so restoration never depends on anchor childList mutations.
  const attrRestoreObserver =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver((records) => {
          if (DouYinRouter.isLive()) {
            return;
          }
          for (let index = 0; index < records.length; index++) {
            const target = records[index].target as HTMLElement;
            const state = elementStates.get(target);
            if (!state) {
              continue;
            }
            if (!target.isConnected) {
              state.cleanup();
              continue;
            }
            if (!target.hasAttribute(DouYinVideoElementAutoHideInjectAttr) && target.matches(uninjectedSelector)) {
              target.setAttribute(DouYinVideoElementAutoHideInjectAttr, "");
              if (roleValue && target.getAttribute(DouYinVideoElementAutoHideRoleAttr) !== roleValue) {
                target.setAttribute(DouYinVideoElementAutoHideRoleAttr, roleValue);
              }
              state.show();
              state.hide(true);
            } else if (roleValue && target.getAttribute(DouYinVideoElementAutoHideRoleAttr) !== roleValue) {
              target.setAttribute(DouYinVideoElementAutoHideRoleAttr, roleValue);
            }
          }
        })
      : null;
  const sharedInterObserver = new IntersectionObserver(
    (entries) => {
      DouYinPerformance.measure("player.observer.elementAutoHide.intersection", () => {
        for (let index = 0; index < entries.length; index++) {
          const entry = entries[index];
          const target = entry.target as HTMLElement;
          if (!entry.isIntersecting) {
            if (!target.isConnected) {
              elementStates.get(target)?.cleanup();
            }
            continue;
          }
          const state = elementStates.get(target);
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
  const collectAutoHideElements = (batch: DouYinMutationBatch) => {
    if (!candidateScan) {
      return DouYinMutationScheduler.collectElements<HTMLElement>(batch, uninjectedSelectors, {
        root: observerTarget,
      });
    }
    const anchors = DouYinMutationScheduler.collectElements(batch, candidateScan.selectors, {
      root: observerTarget,
    });
    const targets = new Set<HTMLElement>();
    anchors.forEach(($anchor) => {
      candidateScan.resolveTargets($anchor).forEach(($target) => {
        if ($target) {
          targets.add($target);
        }
      });
    });
    // React 可能只重建容器属性而保留锚点；此时仍需恢复已有的隐藏状态。
    elementStates.forEach((_, $el) => {
      if (!$el.hasAttribute(DouYinVideoElementAutoHideInjectAttr)) {
        targets.add($el);
      }
    });
    return (
      Array.from(targets)
        .filter(($el) => $el.matches(uninjectedSelector))
        // 与原 querySelectorAll 的父容器优先顺序一致，保留嵌套元素去重行为。
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    );
  };
  const scanAutoHideElements = (batch: DouYinMutationBatch) => {
    let candidateCount = 0;
    DouYinPerformance.measure(
      "player.observer.elementAutoHide.scan",
      () => {
        if (DouYinRouter.isLive()) {
          return;
        }
        DouYinPerformance.measure(
          "player.observer.elementAutoHide.cleanupDisconnectedElements",
          cleanupDisconnectedElements
        );
        const $elements = DouYinPerformance.measure(
          "player.observer.elementAutoHide.collectElements",
          () => collectAutoHideElements(batch),
          () => ({ selectorCount: selectors.length, isFullScan: batch.isFullScan, recordCount: batch.recordCount })
        );
        candidateCount = $elements.length;
        $elements.forEach(($el) => {
          if ($el.hasAttribute(DouYinVideoElementAutoHideInjectAttr)) return;
          const existingState = elementStates.get($el);
          if (existingState) {
            // Reused element whose injected attribute was stripped by React re-render.
            $el.setAttribute(DouYinVideoElementAutoHideInjectAttr, "");
            if (roleValue && $el.getAttribute(DouYinVideoElementAutoHideRoleAttr) !== roleValue) {
              $el.setAttribute(DouYinVideoElementAutoHideRoleAttr, roleValue);
            }
            existingState.show();
            existingState.hide(true);
            return;
          }
          if ($el.querySelector(`[${DouYinVideoElementAutoHideInjectAttr}]`)) return;
          if ($el.closest(`[${DouYinVideoElementAutoHideInjectAttr}]`)) return;
          $el.setAttribute(DouYinVideoElementAutoHideInjectAttr, "");
          if (roleValue && $el.getAttribute(DouYinVideoElementAutoHideRoleAttr) !== roleValue) {
            $el.setAttribute(DouYinVideoElementAutoHideRoleAttr, roleValue);
          }

          let activeHoverHost: HTMLElement | null = null;
          let onMouseEnter: (() => void) | undefined;
          let onMouseLeave: (() => void) | undefined;
          if (hoverGroup) {
            onMouseEnter = () => {
              if (!$el.isConnected) {
                return;
              }
              const nextHost = hoverGroup.resolveHost($el);
              if (activeHoverHost && activeHoverHost !== nextHost) {
                removeHoverHostMember(activeHoverHost, hoverGroup.attr, $el);
              }
              activeHoverHost = nextHost;
              if (nextHost) {
                addHoverHostMember(nextHost, hoverGroup.attr, $el);
              }
            };
            onMouseLeave = () => {
              if (activeHoverHost) {
                removeHoverHostMember(activeHoverHost, hoverGroup.attr, $el);
                activeHoverHost = null;
              }
            };
            $el.addEventListener("mouseenter", onMouseEnter);
            $el.addEventListener("mouseleave", onMouseLeave);
          }

          const state: ElementAutoHideState = {
            timerId: undefined,
            pendingHide: false,
            show() {
              clearTimeout(state.timerId);
              state.timerId = undefined;
              state.pendingHide = false;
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
            hide(isEnableDelayTime: boolean = false, overrideDelayTime?: number) {
              clearTimeout(state.timerId);
              state.timerId = undefined;
              const effectiveDelay = overrideDelayTime ?? delayTime.value ?? 0;
              if (isEnableDelayTime && effectiveDelay > 0) {
                state.pendingHide = true;
                state.timerId = setTimeout(() => {
                  state.timerId = undefined;
                  state.pendingHide = false;
                  state.hide(false, delayTime.value ?? 0);
                }, effectiveDelay);
                return;
              }
              state.pendingHide = false;
              if (effectiveDelay <= 0) {
                // 这个是默认隐藏，移除显示的
                $el.removeAttribute(opacityShowAttrName);
                $el.removeAttribute(opacityHideAttrName);
              } else {
                // 隐藏
                $el.setAttribute(opacityHideAttrName, "");
                // 移除强制显示
                $el.removeAttribute(opacityShowAttrName);
              }
            },
            reschedule(nextDelayTime: number) {
              if (!$el.isConnected) {
                state.cleanup();
                return;
              }
              if (state.pendingHide) {
                state.hide(nextDelayTime > 0, nextDelayTime);
              } else if (!$el.hasAttribute(opacityShowAttrName)) {
                if (nextDelayTime <= 0) {
                  $el.removeAttribute(opacityHideAttrName);
                } else {
                  $el.setAttribute(opacityHideAttrName, "");
                }
              }
            },
            cleanup() {
              clearTimeout(state.timerId);
              state.timerId = undefined;
              state.pendingHide = false;
              if (hoverGroup) {
                if (onMouseEnter) {
                  $el.removeEventListener("mouseenter", onMouseEnter);
                }
                if (onMouseLeave) {
                  $el.removeEventListener("mouseleave", onMouseLeave);
                }
                if (activeHoverHost) {
                  removeHoverHostMember(activeHoverHost, hoverGroup.attr, $el);
                  activeHoverHost = null;
                }
              }
              sharedInterObserver.unobserve($el);
              $el.removeAttribute(DouYinVideoElementAutoHideInjectAttr);
              if (roleValue) {
                $el.removeAttribute(DouYinVideoElementAutoHideRoleAttr);
              }
              $el.removeAttribute(opacityShowAttrName);
              $el.removeAttribute(opacityHideAttrName);
              elementStates.delete($el);
            },
          };
          elementStates.set($el, state);
          sharedInterObserver.observe($el);
          attrRestoreObserver?.observe($el, {
            attributes: true,
            attributeFilter: roleValue
              ? [DouYinVideoElementAutoHideInjectAttr, DouYinVideoElementAutoHideRoleAttr]
              : [DouYinVideoElementAutoHideInjectAttr],
          });
        });
      },
      () => ({
        selectorCount: selectors.length,
        candidateCount,
        isFullScan: batch.isFullScan,
      })
    );
  };
  const gateSelectors = candidateScan?.selectors ?? selectors;
  const stopObserver = DouYinMutationScheduler.register({
    id: createElementAutoHideTaskId(delayTimeKey, selectors),
    scope: "player",
    target: observerTarget,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: gateSelectors,
    immediate: true,
    minIntervalMs: 100,
    priority: "idle",
    run: scanAutoHideElements,
    meta: () => ({
      selectorCount: selectors.length,
      gateSelectorCount: gateSelectors.length,
    }),
  });

  result.push(() => {
    stopObserver();
    attrRestoreObserver?.disconnect();
    [...elementStates.values()].forEach((state) => {
      state.cleanup();
    });
    elementStates.clear();
    sharedInterObserver.disconnect();
  });

  return result;
};
