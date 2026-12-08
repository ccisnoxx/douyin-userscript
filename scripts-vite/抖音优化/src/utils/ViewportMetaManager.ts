/**
 * Unified ref-counted owner for `<meta name="viewport">` scaling overrides.
 *
 * Shared by global `dy-initialScale` and route-scoped `mobileMode` so unmounting
 * `mobileMode` on route navigation never removes the viewport meta while
 * `dy-initialScale` is still active, and disabling the last active owner
 * restores any original host viewport meta tags cleanly.
 */
import { $$, DOMUtils, log } from "@/env";
import { onDomReady } from "@/runtime/FeatureRuntime";

export const MANAGED_VIEWPORT_META_ATTR = "data-dy-managed-viewport";
export const MANAGED_VIEWPORT_CONTENT = "width=device-width,initial-scale=1,user-scalable=no,viewport-fit=cover";

const activeLeases = new Set<string>();
let leaseSequence = 0;
let managedMeta: HTMLMetaElement | null = null;
let savedHostViewportContents: string[] | null = null;
let cancelPendingDomReady: (() => void) | undefined;
let installInFlight = false;
let installGeneration = 0;

const applyManagedViewportToHead = () => {
  if (activeLeases.size === 0 || !document.head) {
    return;
  }
  if (managedMeta?.isConnected) {
    return;
  }
  const existingMetas = Array.from($$<HTMLMetaElement>('meta[name="viewport"]'));
  const hostMetas = existingMetas.filter(($meta) => !$meta.hasAttribute(MANAGED_VIEWPORT_META_ATTR));
  if (savedHostViewportContents === null) {
    savedHostViewportContents = hostMetas.map(($meta) => $meta.getAttribute("content") ?? "");
  }
  hostMetas.forEach(($meta) => $meta.remove());

  const $meta = DOMUtils.createElement(
    "meta",
    {},
    {
      name: "viewport",
      content: MANAGED_VIEWPORT_CONTENT,
      [MANAGED_VIEWPORT_META_ATTR]: "true",
    }
  );
  document.head.appendChild($meta);
  managedMeta = $meta;
};

const installManagedViewport = async () => {
  if (activeLeases.size === 0 || managedMeta?.isConnected) {
    return;
  }
  if (typeof document !== "undefined" && document.readyState !== "loading" && document.head) {
    applyManagedViewportToHead();
    return;
  }
  if (installInFlight) {
    return;
  }
  const myGeneration = ++installGeneration;
  installInFlight = true;
  try {
    await new Promise<void>((resolve) => {
      if (activeLeases.size === 0 || myGeneration !== installGeneration) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) {
          return;
        }
        settled = true;
        cancelPendingDomReady = undefined;
        resolve();
      };
      const unsubscribeDomReady = onDomReady(done);
      cancelPendingDomReady = () => {
        unsubscribeDomReady();
        done();
      };
    });
    if (myGeneration !== installGeneration || activeLeases.size === 0) {
      return;
    }
    if (!document.head) {
      await DOMUtils.waitNode("head", 5000);
    }
    if (myGeneration !== installGeneration || activeLeases.size === 0) {
      return;
    }
    applyManagedViewportToHead();
  } finally {
    if (myGeneration === installGeneration) {
      installInFlight = false;
    }
    if (!installInFlight && activeLeases.size > 0 && !managedMeta?.isConnected) {
      void installManagedViewport();
    }
  }
};

const teardownIfUnused = () => {
  if (activeLeases.size > 0) {
    return;
  }
  installGeneration++;
  installInFlight = false;
  cancelPendingDomReady?.();
  cancelPendingDomReady = undefined;
  if (managedMeta) {
    managedMeta.remove();
    managedMeta = null;
  }
  $$<HTMLMetaElement>(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).forEach(($meta) => {
    $meta.remove();
  });
  const hostViewportExists = $$<HTMLMetaElement>('meta[name="viewport"]').length > 0;
  if (!hostViewportExists && savedHostViewportContents && savedHostViewportContents.length > 0 && document.head) {
    savedHostViewportContents.forEach((content) => {
      const $restored = DOMUtils.createElement(
        "meta",
        {},
        {
          name: "viewport",
          content,
        }
      );
      document.head.appendChild($restored);
    });
  }
  savedHostViewportContents = null;
};

export const ViewportMetaManager = {
  acquire(owner: string, signal?: AbortSignal): () => void {
    if (signal?.aborted) {
      return () => {};
    }
    const leaseId = `${owner}#${++leaseSequence}`;
    activeLeases.add(leaseId);
    if (activeLeases.size === 1) {
      log.info(`设置<meta>的viewport固定缩放倍率为1（owner=${owner}）`);
    }
    void installManagedViewport();

    let released = false;
    const release = () => {
      if (released) {
        return;
      }
      released = true;
      signal?.removeEventListener("abort", release);
      activeLeases.delete(leaseId);
      teardownIfUnused();
    };
    signal?.addEventListener("abort", release, { once: true });
    return release;
  },
  getActiveOwnerCount(): number {
    return activeLeases.size;
  },
  resetForTest() {
    activeLeases.clear();
    teardownIfUnused();
  },
};
