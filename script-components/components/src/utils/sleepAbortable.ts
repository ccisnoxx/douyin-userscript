/** 中止时立即结束等待，调用方恢复执行后仍须核对当前归属。 */
export const sleepAbortable = (delayMs: number, signal?: AbortSignal): Promise<void> => {
  if (signal?.aborted || delayMs <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal?.addEventListener("abort", finish, { once: true });
  });
};
