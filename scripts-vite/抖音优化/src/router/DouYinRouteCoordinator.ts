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

  const transition = (beforeUrl: string, url: string): Promise<boolean> => {
    const generation = ++currentGeneration;
    if (activeController && !activeController.signal.aborted) {
      activeController.abort();
    }
    const controller = new AbortController();
    activeController = controller;

    const context: RouteChangeContext = {
      beforeUrl,
      url,
      generation,
      signal: controller.signal,
    };

    // Phase 1: Abort in-flight old-route async tasks immediately (invoked strictly once).
    const abortOldRoute = options.abortOldRoute ?? options.cleanupRoute;
    try {
      abortOldRoute?.(context);
    } catch (error) {
      options.onError?.(context, error);
    }

    return (async () => {
      const emitController = new AbortController();
      let timerId: ReturnType<typeof setTimeout> | undefined;
      let onRouteAbort: (() => void) | undefined;
      const abortEmit = (reason?: unknown) => {
        if (!emitController.signal.aborted) {
          emitController.abort(reason);
        }
      };
      if (controller.signal.aborted) {
        abortEmit(controller.signal.reason);
      } else {
        onRouteAbort = () => abortEmit(controller.signal.reason);
        controller.signal.addEventListener("abort", onRouteAbort, { once: true });
      }
      try {
        const emitPromise = Promise.resolve()
          .then(() => {
            if (generation !== currentGeneration || controller.signal.aborted || emitController.signal.aborted) {
              return;
            }
            return options.emitUrlChange({
              ...context,
              signal: emitController.signal,
              callbackTimeoutMs,
            });
          })
          .catch((error) => {
            options.onError?.(context, error);
          });

        const racers: Promise<unknown>[] = [emitPromise];
        if (Number.isFinite(callbackTimeoutMs) && callbackTimeoutMs > 0) {
          racers.push(
            new Promise<void>((resolve) => {
              timerId = setTimeout(() => {
                abortEmit(new Error(`[DouYinRouteCoordinator] emitUrlChange timed out after ${callbackTimeoutMs}ms`));
                resolve();
              }, callbackTimeoutMs);
            })
          );
        }
        racers.push(
          new Promise<void>((resolve) => {
            if (emitController.signal.aborted) {
              resolve();
              return;
            }
            emitController.signal.addEventListener("abort", () => resolve(), { once: true });
          })
        );

        await Promise.race(racers);
      } finally {
        if (timerId !== undefined) {
          clearTimeout(timerId);
        }
        if (onRouteAbort) {
          controller.signal.removeEventListener("abort", onRouteAbort);
        }
      }

      if (generation !== currentGeneration || controller.signal.aborted) {
        return false;
      }

      try {
        // Phase 2: Optional post-reload finalization (invoked strictly once before init).
        if (options.finalizeOldRoute) {
          options.finalizeOldRoute(context);
        }
        if (generation !== currentGeneration || controller.signal.aborted) {
          return false;
        }
        options.initRoute(context);
        return true;
      } catch (error) {
        options.onError?.(context, error);
        return false;
      }
    })();
  };

  const dispose = () => {
    currentGeneration++;
    if (activeController && !activeController.signal.aborted) {
      activeController.abort();
    }
    activeController = null;
  };

  return {
    transition,
    dispose,
    getGeneration: () => currentGeneration,
  };
};
