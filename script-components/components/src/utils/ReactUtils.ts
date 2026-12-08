import { DOMUtils, log, utils } from "../env.base";

/**
 * react在元素上储存的实例对象
 */
type ReactInst = ReturnType<typeof utils.getReactInstance>;

/**
 * 等待react实例的属性的配置
 */
type ReactCheckPropOption = {
  /**
   * 在检测前输出日志
   */
  msg?: string;
  /**
   * 检测属性的函数
   * @param reactPropInst react实例的目标属性实例
   * @param $el 目标元素
   */
  check(reactPropInst: any, $el: HTMLElement): boolean;
  /**
   * 进行设置
   * @param reactPropInst react实例的目标属性实例
   * @param $el 目标元素
   */
  set(reactPropInst: any, $el: HTMLElement): void;
  /**
   * 当检测失败/超时触发该回调
   */
  failWait?: (
    /** 是否是检测超时 true超时，false未检测到vue实例 */
    isTimeout: boolean
  ) => void;
};

type ReactWaitOptions = {
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
};

type ReactWaitResult = {
  status: "matched" | "timeout" | "aborted" | "no-react";
  option: ReactCheckPropOption;
  $el: HTMLElement | null | undefined;
  inst: any;
};

const waitNodeWithAbort = (selector: string, timeoutMs: number, signal?: AbortSignal): Promise<HTMLElement | null> => {
  if (signal?.aborted) {
    return Promise.resolve(null);
  }
  const existing = DOMUtils.selector<HTMLElement>(selector);
  if (existing) {
    return Promise.resolve(existing);
  }
  if (timeoutMs <= 0 || typeof MutationObserver === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }
  const observeRoot = document.documentElement || document;
  return new Promise<HTMLElement | null>((resolve) => {
    let settled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let rafId: number | undefined;
    let fallbackTimerId: ReturnType<typeof setTimeout> | undefined;
    let observer: MutationObserver | null = null;

    const cancelScheduledCheck = () => {
      if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      if (fallbackTimerId !== undefined) {
        clearTimeout(fallbackTimerId);
        fallbackTimerId = undefined;
      }
    };

    const finish = (value: HTMLElement | null) => {
      if (settled) {
        return;
      }
      settled = true;
      cancelScheduledCheck();
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };

    const onAbort = () => finish(null);

    const checkSelector = () => {
      if (settled) {
        return;
      }
      if (signal?.aborted) {
        finish(null);
        return;
      }
      const found = DOMUtils.selector<HTMLElement>(selector);
      if (found) {
        finish(found);
      }
    };

    const scheduleCheck = () => {
      if (settled || rafId !== undefined || fallbackTimerId !== undefined) {
        return;
      }
      const canUseRaf =
        typeof requestAnimationFrame === "function" && (typeof document === "undefined" || document.hidden !== true);
      if (canUseRaf) {
        rafId = requestAnimationFrame(() => {
          rafId = undefined;
          if (fallbackTimerId !== undefined) {
            clearTimeout(fallbackTimerId);
            fallbackTimerId = undefined;
          }
          checkSelector();
        });
        // Safety fallback in case the tab becomes hidden after rAF is already queued.
        fallbackTimerId = setTimeout(() => {
          fallbackTimerId = undefined;
          if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(rafId);
            rafId = undefined;
          }
          checkSelector();
        }, 100);
      } else {
        fallbackTimerId = setTimeout(() => {
          fallbackTimerId = undefined;
          checkSelector();
        }, 16);
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    observer = new MutationObserver(scheduleCheck);
    try {
      observer.observe(observeRoot, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    } catch {
      finish(DOMUtils.selector<HTMLElement>(selector) ?? null);
      return;
    }
    timeoutId = setTimeout(() => {
      finish(DOMUtils.selector<HTMLElement>(selector) ?? null);
    }, timeoutMs);
    checkSelector();
  });
};

const ReactUtils = {
  /**
   * 等待react某个属性并进行设置
   * @param $el 需要检测的元素对象
   * @param reactPropNameOrNameList react属性的名称
   * @param checkOption 检测的配置项
   * @param waitOptions 可选的取消信号与轮询配置
   */
  async waitReactPropsToSet(
    $el: HTMLElement | (() => HTMLElement | null | undefined) | string,
    reactPropNameOrNameList: keyof ReactInst | (keyof ReactInst)[],
    checkOption: ReactCheckPropOption[] | ReactCheckPropOption,
    waitOptions?: ReactWaitOptions
  ): Promise<ReactWaitResult[]> {
    const propNameList = Array.isArray(reactPropNameOrNameList) ? reactPropNameOrNameList : [reactPropNameOrNameList];
    const optionList = Array.isArray(checkOption) ? checkOption : [checkOption];
    const signal = waitOptions?.signal;
    const intervalMs = Math.max(10, waitOptions?.intervalMs ?? 250);
    const timeoutMs = Math.max(0, waitOptions?.timeoutMs ?? 10000);
    const deadline = Date.now() + timeoutMs;

    if (signal?.aborted) {
      return optionList.map((option) => ({
        status: "aborted",
        option,
        $el: null,
        inst: null,
      }));
    }

    /**
     * 获取检测的元素对象
     */
    function getTarget() {
      let __target__: HTMLElement | null | undefined = null;
      if (typeof $el === "string") {
        __target__ = DOMUtils.selector<HTMLElement>($el);
      } else if (typeof $el === "function") {
        __target__ = $el();
      } else if ($el instanceof HTMLElement) {
        __target__ = $el;
      }
      return __target__;
    }

    if (typeof $el === "string") {
      const __$el = await waitNodeWithAbort($el, timeoutMs, signal);
      if (signal?.aborted) {
        return optionList.map((option) => ({
          status: "aborted",
          option,
          $el: null,
          inst: null,
        }));
      }
      if (!__$el) {
        return optionList.map((option) => {
          if (typeof option.failWait === "function") {
            try {
              option.failWait(true);
            } catch (error) {
              log.error(error);
            }
          }
          return {
            status: "timeout",
            option,
            $el: null,
            inst: null,
          };
        });
      }
    }

    const batchController = new AbortController();
    const batchSignal = batchController.signal;
    const onExternalAbort = () => {
      if (!batchController.signal.aborted) {
        batchController.abort();
      }
    };
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    const waitOneOption = (option: ReactCheckPropOption): Promise<ReactWaitResult> => {
      if (signal?.aborted || batchSignal.aborted) {
        return Promise.resolve({
          status: "aborted",
          option,
          $el: null,
          inst: null,
        });
      }
      if (typeof option.msg === "string") {
        log.info(option.msg);
      }
      /**
       * 检测react实例的属性
       */
      const checkTarget = (): {
        /** 是否成功检测到目标属性 */
        status: boolean;
        /** 是否检测超时 */
        isTimeout: boolean;
        /** 实例 */
        inst: any;
        /** 目标元素 */
        $el: HTMLElement | null | undefined;
      } => {
        const $target = getTarget();
        if ($target == null) {
          return {
            status: false,
            isTimeout: true,
            inst: null,
            $el: $target,
          };
        }
        const reactInst = utils.getReactInstance($target);
        if (reactInst == null) {
          return {
            status: false,
            isTimeout: false,
            inst: null,
            $el: $target,
          };
        }
        const findPropNameIndex = propNameList.findIndex((__propName__) => {
          const reactPropInst = reactInst[__propName__ as keyof typeof reactInst];
          if (!reactPropInst) {
            // 属性不存在
            return false;
          }
          return Boolean(option.check(reactPropInst, $target));
        });
        const reactPropName = propNameList[findPropNameIndex] as keyof typeof reactInst;
        const reactPropInst = reactInst[reactPropName];
        return {
          status: findPropNameIndex !== -1,
          isTimeout: false,
          inst: reactPropInst,
          $el: $target,
        };
      };

      const remainingTimeoutMs = Math.max(0, deadline - Date.now());

      return new Promise<ReactWaitResult>((resolve, reject) => {
        let settled = false;
        let intervalId: ReturnType<typeof setInterval> | undefined;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;

        const clearTimers = () => {
          if (intervalId !== undefined) {
            clearInterval(intervalId);
            intervalId = undefined;
          }
          if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
            timeoutId = undefined;
          }
          batchSignal.removeEventListener("abort", onAbort);
        };

        const finishResolve = (result: ReactWaitResult) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimers();
          resolve(result);
        };

        const finishReject = (error: unknown) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimers();
          reject(error);
        };

        const onAbort = () => {
          finishResolve({
            status: "aborted",
            option,
            $el: null,
            inst: null,
          });
        };

        const tryMatch = (isFinalCheck: boolean) => {
          if (settled) {
            return;
          }
          if (signal?.aborted || batchSignal.aborted) {
            onAbort();
            return;
          }
          let result;
          try {
            result = checkTarget();
          } catch (error) {
            finishReject(error);
            return;
          }
          if (result.status) {
            settled = true;
            clearTimers();
            try {
              option.set(result.inst, result.$el!);
            } catch (error) {
              reject(error);
              return;
            }
            resolve({
              status: "matched",
              option,
              $el: result.$el,
              inst: result.inst,
            });
            return;
          }
          if (isFinalCheck) {
            settled = true;
            clearTimers();
            try {
              if (typeof option.failWait === "function") {
                option.failWait(result.isTimeout);
              }
            } catch (error) {
              reject(error);
              return;
            }
            resolve({
              status: result.isTimeout ? "timeout" : "no-react",
              option,
              $el: result.$el,
              inst: result.inst,
            });
          }
        };

        tryMatch(remainingTimeoutMs === 0);
        if (settled) {
          return;
        }

        batchSignal.addEventListener("abort", onAbort, { once: true });
        intervalId = setInterval(() => {
          tryMatch(false);
        }, intervalMs);
        timeoutId = setTimeout(() => {
          tryMatch(true);
        }, remainingTimeoutMs);
      });
    };

    try {
      return await Promise.all(optionList.map((option) => waitOneOption(option)));
    } catch (error) {
      if (!batchController.signal.aborted) {
        batchController.abort();
      }
      throw error;
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
    }
  },
};

export { ReactUtils, type ReactCheckPropOption, type ReactInst, type ReactWaitOptions, type ReactWaitResult };
