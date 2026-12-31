import { log } from "@/env";

/** httpx 在异步初始化后才绑定底层 abort。先结束本地等待，迟到的结果仍由原 Promise 接收。 */
export function waitForRequest<T>(request: Promise<T> & { abort?: () => void }, signal: AbortSignal) {
  let cancel: () => void;
  const result = new Promise<T | undefined>((resolve, reject) => {
    cancel = () => {
      resolve(undefined);
      try {
        request.abort?.();
      } catch (error) {
        log.error("取消网络请求失败", error);
      }
    };
    request.then(resolve, reject);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  return result.finally(() => signal.removeEventListener("abort", cancel));
}
