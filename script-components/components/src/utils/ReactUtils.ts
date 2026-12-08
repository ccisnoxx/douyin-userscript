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
   * 进行设置（支持同步或异步回调）
   * @param reactPropInst react实例的目标属性实例
   * @param $el 目标元素
   */
  set(reactPropInst: any, $el: HTMLElement): void | Promise<void>;
  /**
   * 当检测失败/超时触发该回调
   */
  failWait?: (
    /** 是否是检测超时 true超时，false未检测到react实例 */
    isTimeout: boolean
  ) => void;
};

type ReactWaitOptions = {
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
  /** Explicitly control attribute observation when waiting on a string selector. */
  observeAttributes?: boolean;
};

type ReactWaitResult = {
  status: "matched" | "timeout" | "aborted" | "no-react";
  option: ReactCheckPropOption;
  $el: HTMLElement | null | undefined;
  inst: any;
};

const selectorDependsOnAttributes = (selector: string): boolean => {
  return /\[[^\]]+\]/.test(selector);
};

const querySelectorCandidates = (selector: string): HTMLElement[] => {
  const list =
    typeof DOMUtils.selectorAll === "function" ? Array.from(DOMUtils.selectorAll<HTMLElement>(selector) ?? []) : [];
  if (list.length > 0) {
    return list;
  }
  const single = typeof DOMUtils.selector === "function" ? DOMUtils.selector<HTMLElement>(selector) : null;
  return single ? [single] : [];
};

const waitNodeWithAbort = (
  selector: string,
  timeoutMs: number,
  signal?: AbortSignal,
  observeAttributes?: boolean
): Promise<HTMLElement[] | null> => {
  if (signal?.aborted) {
    return Promise.resolve(null);
  }
  const existing = querySelectorCandidates(selector);
  if (existing.length > 0) {
    return Promise.resolve(existing);
  }
  if (timeoutMs <= 0 || typeof MutationObserver === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }
  const observeRoot = document.documentElement || document;
  const shouldObserveAttributes = observeAttributes ?? selectorDependsOnAttributes(selector);
  return new Promise<HTMLElement[] | null>((resolve) => {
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

    const finish = (value: HTMLElement[] | null) => {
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
      const found = querySelectorCandidates(selector);
      if (found.length > 0) {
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
      const observeConfig: MutationObserverInit = shouldObserveAttributes
        ? { childList: true, subtree: true, attributes: true }
        : { childList: true, subtree: true };
      observer.observe(observeRoot, observeConfig);
    } catch {
      const fallback = querySelectorCandidates(selector);
      finish(fallback.length > 0 ? fallback : null);
      return;
    }
    timeoutId = setTimeout(() => {
      const finalMatches = querySelectorCandidates(selector);
      finish(finalMatches.length > 0 ? finalMatches : null);
    }, timeoutMs);
    checkSelector();
  });
};

const sleepAbortable = (delayMs: number, signal?: AbortSignal): Promise<void> => {
  if (signal?.aborted || delayMs <= 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timerId);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timerId = setTimeout(finish, delayMs);
    signal?.addEventListener("abort", finish, { once: true });
  });
};

const ReactUtils = {
  /**
   * 等待react某个属性并进行设置
   *
   * 改进特性：
   * - 字符串 selector 支持多候选匹配（`querySelectorAll`），首个元素缺少目标 Fiber 时自动检查后续候选元素；
   * - 所有 `checkOption` 共享单次采样循环与单次 `getReactInstance` 读取，避免为每个 option 重复创建定时器与重复读 Fiber；
   * - 支持同步与异步 `option.set`。
   *
   * @param $el 需要检测的元素对象、元素获取函数或 CSS 选择器
   * @param reactPropNameOrNameList react属性的名称
   * @param checkOption 检测的配置项
   * @param waitOptions 可选的取消信号与轮询配置
   */
  async waitReactPropsToSet(
    $el: HTMLElement | (() => HTMLElement | HTMLElement[] | NodeListOf<HTMLElement> | null | undefined) | string,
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

    const resolveCandidates = (): HTMLElement[] => {
      if (typeof $el === "string") {
        return querySelectorCandidates($el);
      }
      if (typeof $el === "function") {
        const res = $el();
        if (!res) {
          return [];
        }
        if (Array.isArray(res)) {
          return res.filter((item): item is HTMLElement => item != null);
        }
        if (typeof NodeList !== "undefined" && res instanceof NodeList) {
          return Array.from(res);
        }
        return [res as HTMLElement];
      }
      if ($el && typeof $el === "object") {
        return [$el];
      }
      return [];
    };

    if (typeof $el === "string") {
      const initialCandidates = await waitNodeWithAbort($el, timeoutMs, signal, waitOptions?.observeAttributes);
      if (signal?.aborted) {
        return optionList.map((option) => ({
          status: "aborted",
          option,
          $el: null,
          inst: null,
        }));
      }
      if (!initialCandidates || initialCandidates.length === 0) {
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

    for (let index = 0; index < optionList.length; index++) {
      const option = optionList[index];
      if (typeof option.msg === "string") {
        log.info(option.msg);
      }
    }

    const results: (ReactWaitResult | undefined)[] = new Array(optionList.length);
    const pendingIndices = new Set<number>(optionList.map((_, idx) => idx));

    const evaluateOnce = async (isFinalCheck: boolean): Promise<boolean> => {
      if (signal?.aborted) {
        for (const index of pendingIndices) {
          results[index] = {
            status: "aborted",
            option: optionList[index],
            $el: null,
            inst: null,
          };
        }
        pendingIndices.clear();
        return true;
      }

      const candidates = resolveCandidates();
      // Read React instance at most once per candidate element across all pending options.
      const reactInstances: { element: HTMLElement; reactInst: ReactInst | null }[] = candidates.map((element) => ({
        element,
        reactInst: utils.getReactInstance(element) ?? null,
      }));

      for (const index of Array.from(pendingIndices)) {
        if (signal?.aborted) {
          results[index] = {
            status: "aborted",
            option: optionList[index],
            $el: null,
            inst: null,
          };
          pendingIndices.delete(index);
          continue;
        }
        const option = optionList[index];
        let matchedElement: HTMLElement | null = null;
        let matchedPropInst: any = null;

        for (let candIdx = 0; candIdx < reactInstances.length; candIdx++) {
          const { element, reactInst } = reactInstances[candIdx];
          if (!reactInst) {
            continue;
          }
          for (let propIdx = 0; propIdx < propNameList.length; propIdx++) {
            const propName = propNameList[propIdx];
            const reactPropInst = reactInst[propName as keyof typeof reactInst];
            if (!reactPropInst) {
              continue;
            }
            if (Boolean(option.check(reactPropInst, element))) {
              matchedElement = element;
              matchedPropInst = reactPropInst;
              break;
            }
          }
          if (matchedElement) {
            break;
          }
        }

        if (matchedElement) {
          pendingIndices.delete(index);
          await option.set(matchedPropInst, matchedElement);
          results[index] = {
            status: "matched",
            option,
            $el: matchedElement,
            inst: matchedPropInst,
          };
        } else if (isFinalCheck) {
          pendingIndices.delete(index);
          const isTimeout = candidates.length === 0;
          if (typeof option.failWait === "function") {
            option.failWait(isTimeout);
          }
          results[index] = {
            status: isTimeout ? "timeout" : "no-react",
            option,
            $el: candidates[0] ?? null,
            inst: null,
          };
        }
      }

      return pendingIndices.size === 0;
    };

    while (pendingIndices.size > 0) {
      const remaining = deadline - Date.now();
      const isFinalCheck = remaining <= 0;
      const done = await evaluateOnce(isFinalCheck);
      if (done || isFinalCheck) {
        break;
      }
      const nextDelay = Math.min(intervalMs, Math.max(1, deadline - Date.now()));
      await sleepAbortable(nextDelay, signal);
    }

    return results.map(
      (res, idx) =>
        res ?? {
          status: signal?.aborted ? "aborted" : "timeout",
          option: optionList[idx],
          $el: null,
          inst: null,
        }
    );
  },
};

export { ReactUtils, type ReactCheckPropOption, type ReactInst, type ReactWaitOptions, type ReactWaitResult };
