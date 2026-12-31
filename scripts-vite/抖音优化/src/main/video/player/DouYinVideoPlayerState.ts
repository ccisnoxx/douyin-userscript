let pendingFullscreen: (() => void) | undefined;

export const DouYinVideoPlayerState = {
  get isWaitEnterFullScreen() {
    return pendingFullscreen !== undefined;
  },
  cancelFullscreenWait() {
    pendingFullscreen?.();
  },
  beginFullscreenWait(external?: AbortSignal) {
    if (pendingFullscreen || external?.aborted) return;
    const controller = new AbortController();
    const finish = () => {
      if (pendingFullscreen !== cancel) return;
      pendingFullscreen = undefined;
      external?.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      // 先腾出等待位置，中止回调可同步发起下一次等待。
      finish();
      controller.abort();
    };
    pendingFullscreen = cancel;
    external?.addEventListener("abort", cancel, { once: true });
    return { signal: controller.signal, finish, cancel };
  },
};
