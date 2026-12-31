import { runRouteCallback } from "@components/setting/runRouteCallback";

/**
 * Latest-route-wins SPA route transition coordinator.
 *
 * Guarantees that a hanging or slow URL-change callback from an earlier route
 * can never permanently block later route initializations:
 * - Immediately aborts the previous transition's AbortController when a newer
 *   route arrives.
 * - Enforces a bounded timeout per transition independently of earlier routes.
 * - Discards stale generations if a newer transition superseded this one.
 */

export type RouteChangeContext = {
  beforeUrl: string;
  url: string;
  generation: number;
  signal: AbortSignal;
};

export type RouteCoordinatorOptions = {
  callbackTimeoutMs?: number;
  /**
   * Invoked once synchronously when a new route arrives to abort and tear down
   * leaving features immediately.
   */
  abortOldRoute?: (context: RouteChangeContext) => void;
  /**
   * Optional second-phase cleanup invoked once after `emitUrlChange` completes
   * and immediately before `initRoute` (only if this generation is still active).
   */
  finalizeOldRoute?: (context: RouteChangeContext) => void;
  /**
   * @deprecated Prefer explicit `abortOldRoute` / `finalizeOldRoute` phases.
   * When provided without `abortOldRoute`, invoked once on transition entry.
   */
  cleanupRoute?: (context: RouteChangeContext) => void;
  emitUrlChange: (context: RouteChangeContext & { callbackTimeoutMs: number }) => Promise<void> | void;
  initRoute: (context: RouteChangeContext) => void;
  onError?: (context: RouteChangeContext, error: unknown) => void;
};

export const DEFAULT_ROUTE_CALLBACK_TIMEOUT_MS = 1000;

export const createRouteTransitionCoordinator = (options: RouteCoordinatorOptions) => {
  const callbackTimeoutMs = options.callbackTimeoutMs ?? DEFAULT_ROUTE_CALLBACK_TIMEOUT_MS;
  let currentGeneration = 0;
  let activeController: AbortController | null = null;

  const transition = async (beforeUrl: string, url: string): Promise<boolean> => {
    const previous = activeController;
    const controller = new AbortController();
    const context: RouteChangeContext = { beforeUrl, url, generation: ++currentGeneration, signal: controller.signal };
    // abort 会同步调用监听器。先交接所有权，嵌套导航才能取消本轮而不会被外层覆盖。
    activeController = controller;
    previous?.abort();
    if (controller.signal.aborted) return false;

    try {
      (options.abortOldRoute ?? options.cleanupRoute)?.(context);
    } catch (error) {
      options.onError?.(context, error);
    }

    try {
      await runRouteCallback(
        controller.signal,
        callbackTimeoutMs,
        (signal) => options.emitUrlChange({ ...context, signal, callbackTimeoutMs }),
        () => new Error(`[DouYinRouteCoordinator] emitUrlChange timed out after ${callbackTimeoutMs}ms`)
      );
    } catch (error) {
      options.onError?.(context, error);
    }

    if (controller.signal.aborted) return false;
    try {
      options.finalizeOldRoute?.(context);
      if (controller.signal.aborted) return false;
      options.initRoute(context);
      return !controller.signal.aborted;
    } catch (error) {
      options.onError?.(context, error);
      return false;
    }
  };

  const dispose = () => {
    currentGeneration++;
    const previous = activeController;
    activeController = null;
    previous?.abort();
  };

  return {
    transition,
    dispose,
    getGeneration: () => currentGeneration,
  };
};
