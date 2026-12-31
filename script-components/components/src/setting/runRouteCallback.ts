/** 路由及面板各自限制等待时间。超时只中止本次回调，不中止父级导航。 */
export async function runRouteCallback(
  parent: AbortSignal | undefined,
  timeoutMs: number,
  run: (signal: AbortSignal) => void | PromiseLike<void>,
  onTimeout: () => Error
) {
  if (parent?.aborted) return;
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel!: (reason: unknown) => void;
  const cancelled = new Promise<void>((resolve) => {
    cancel = (reason) => {
      controller.abort(reason);
      resolve();
    };
  });
  const abort = () => cancel(parent?.reason);
  parent?.addEventListener("abort", abort, { once: true });
  try {
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => cancel(onTimeout()), timeoutMs);
    }
    const work = Promise.resolve().then(() => {
      if (!signal.aborted) return run(signal);
    });
    await Promise.race([work, cancelled]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}
