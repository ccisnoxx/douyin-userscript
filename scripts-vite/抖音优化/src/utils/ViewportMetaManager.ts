/**
 * Unified ref-counted owner for `<meta name="viewport">` scaling overrides.
 *
 * Preserves actual host `<meta name="viewport">` DOM nodes (object identity,
 * attributes, listeners, and exact DOM position via Comment placeholders)
 * instead of deleting and recreating meta tags from content strings.
 * Also observes `<head>` while leases are active to recover if the host page
 * removes our managed meta or injects a new viewport meta.
 */
import { $$, DOMUtils, log } from "@/env";
import { onDomReady } from "@/runtime/FeatureRuntime";

export const MANAGED_VIEWPORT_META_ATTR = "data-dy-managed-viewport";
export const MANAGED_VIEWPORT_CONTENT = "width=device-width,initial-scale=1,user-scalable=no,viewport-fit=cover";

type DetachedHostMeta = {
  node: HTMLMetaElement;
  parent: Node;
  placeholder: Comment | null;
};

const activeLeases = new Set<string>();
let leaseSequence = 0;
let managedMeta: HTMLMetaElement | null = null;
let detachedHostMetas: DetachedHostMeta[] = [];
let headObserver: MutationObserver | null = null;
let isSyncingHead = false;
let cancelPendingDomReady: (() => void) | undefined;
let installInFlight = false;
let installGeneration = 0;

const detachHostMeta = ($meta: HTMLMetaElement) => {
  if (detachedHostMetas.some((entry) => entry.node === $meta)) {
    if ($meta.parentNode) {
      $meta.remove();
    }
    return;
  }
  const parent = $meta.parentNode ?? document.head;
  if (!parent) {
    return;
  }
  let placeholder: Comment | null = null;
  if (typeof document.createComment === "function" && typeof parent.insertBefore === "function") {
    placeholder = document.createComment("dy-viewport-placeholder");
    try {
      parent.insertBefore(placeholder, $meta);
    } catch {
      placeholder = null;
    }
  }
  $meta.remove();
  detachedHostMetas.push({
    node: $meta,
    parent,
    placeholder,
  });
};

const restoreDetachedHostMetas = () => {
  if (detachedHostMetas.length === 0) {
    return;
  }
  const pending = detachedHostMetas;
  detachedHostMetas = [];
  for (let index = 0; index < pending.length; index++) {
    const entry = pending[index];
    const { node, parent, placeholder } = entry;
    if (placeholder && placeholder.parentNode && typeof placeholder.parentNode.insertBefore === "function") {
      try {
        placeholder.parentNode.insertBefore(node, placeholder);
        placeholder.remove();
        continue;
      } catch {
        // Fall through to head append if placeholder parent detached.
      }
    }
    if (placeholder) {
      try {
        placeholder.remove();
      } catch {
        // ignore
      }
    }
    const targetParent = parent.isConnected ? parent : document.head;
    if (targetParent && typeof targetParent.appendChild === "function") {
      targetParent.appendChild(node);
    }
  }
};

const stopHeadObserver = () => {
  if (headObserver) {
    headObserver.disconnect();
    headObserver = null;
  }
};

const ensureHeadObserver = () => {
  if (headObserver || activeLeases.size === 0 || !document.head || typeof MutationObserver === "undefined") {
    return;
  }
  headObserver = new MutationObserver(() => {
    if (isSyncingHead || activeLeases.size === 0 || !document.head) {
      return;
    }
    applyManagedViewportToHead();
  });
  try {
    headObserver.observe(document.head, {
      childList: true,
    });
  } catch {
    headObserver = null;
  }
};

const applyManagedViewportToHead = () => {
  if (activeLeases.size === 0 || !document.head) {
    return;
  }
  if (isSyncingHead) {
    return;
  }
  isSyncingHead = true;
  try {
    const existingMetas = Array.from($$<HTMLMetaElement>('meta[name="viewport"]'));
    const hostMetas = existingMetas.filter(($meta) => !$meta.hasAttribute(MANAGED_VIEWPORT_META_ATTR));
    for (let index = 0; index < hostMetas.length; index++) {
      detachHostMeta(hostMetas[index]);
    }

    if (!managedMeta || !managedMeta.isConnected || managedMeta.parentNode !== document.head) {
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
    }
    ensureHeadObserver();
  } finally {
    isSyncingHead = false;
  }
};

const installManagedViewport = async () => {
  if (activeLeases.size === 0) {
    return;
  }
  if (managedMeta?.isConnected && managedMeta.parentNode === document.head) {
    ensureHeadObserver();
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
  stopHeadObserver();
  isSyncingHead = true;
  try {
    if (managedMeta) {
      managedMeta.remove();
      managedMeta = null;
    }
    $$<HTMLMetaElement>(`meta[${MANAGED_VIEWPORT_META_ATTR}]`).forEach(($meta) => {
      $meta.remove();
    });
    restoreDetachedHostMetas();
  } finally {
    isSyncingHead = false;
  }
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
