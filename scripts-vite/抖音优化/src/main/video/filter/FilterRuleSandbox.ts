/**
 * Execution sandbox for untrusted / imported custom filter function rules.
 *
 * Guarantees:
 * - Rules receive a deep-cloned, deeply frozen snapshot of `transformAwemeInfo`
 *   and `awemeInfo`, preventing mutation of shared filter/store/log objects.
 * - Sandboxed rules do NOT receive `window`, `unsafeWindow`, `httpx`, `DOMUtils`,
 *   `Qmsg`, `pops`, `log`, or `utils`.
 * - When a Worker runtime is available (browser Web Worker or injected test
 *   Worker factory), synchronous infinite loops (`while (true) {}`) and
 *   catastrophic backtracking are genuinely interrupted via `worker.terminate()`.
 */

import type { DouYinVideoFilterRule, FilterRuleTrustLevel } from "./DouYinVideoFilterTypes";

export const isFunctionHandlerRule = (rule: DouYinVideoFilterRule): boolean => {
  if (rule.data.isFunctionHandler) {
    return true;
  }
  return Array.isArray(rule.dynamicData) && rule.dynamicData.some((item) => Boolean(item.isFunctionHandler));
};

/**
 * Deterministic synchronous content hash over a rule's function handler source(s).
 * Used to detect post-authorization tampering for privileged local function rules.
 */
export const computeRuleContentHash = (rule: DouYinVideoFilterRule): string => {
  const parts: string[] = [];
  if (rule.data.isFunctionHandler) {
    parts.push(`main:${String(rule.data.ruleValue ?? "")}`);
  }
  if (Array.isArray(rule.dynamicData)) {
    for (let index = 0; index < rule.dynamicData.length; index++) {
      const item = rule.dynamicData[index];
      if (item.isFunctionHandler) {
        parts.push(`dyn[${index}]:${String(item.ruleValue ?? "")}`);
      }
    }
  }
  const source = parts.join("\n---\n");
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + index;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fnv1a:${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
};

/**
 * Resolves the effective runtime trust level for a filter rule.
 * - Non-function rules are always `"declarative"`.
 * - `"privileged-local-function"` requires explicit authorization and a matching
 *   `provenance.contentHash` if one was recorded; otherwise downgrades to `"sandboxed-function"`.
 */
export const resolveRuleTrustLevel = (rule: DouYinVideoFilterRule): FilterRuleTrustLevel => {
  if (!isFunctionHandlerRule(rule)) {
    return "declarative";
  }
  if (rule.trustLevel === "privileged-local-function") {
    const recordedHash = rule.provenance?.contentHash;
    if (recordedHash && recordedHash !== computeRuleContentHash(rule)) {
      return "sandboxed-function";
    }
    return "privileged-local-function";
  }
  return "sandboxed-function";
};

export type SandboxWorkerMessageEvent = {
  data: unknown;
};

export type SandboxWorkerErrorEvent = {
  message?: string;
  error?: unknown;
};

export type SandboxWorkerLike = {
  postMessage(message: unknown): void;
  terminate(): void | Promise<unknown>;
  onmessage: ((event: SandboxWorkerMessageEvent) => void) | null;
  onerror: ((event: SandboxWorkerErrorEvent) => void) | null;
};

export type SandboxWorkerFactory = (scriptSource: string) => SandboxWorkerLike;

export type SandboxedFunctionPayload = {
  ruleKey: string;
  transformAwemeInfo: unknown;
  awemeInfo: unknown;
};

export type SandboxedExecutionOutcome =
  | { status: "resolved"; value: unknown }
  | { status: "timeout"; error: Error; terminated: boolean }
  | { status: "skipped" }
  | { status: "aborted"; terminated: boolean }
  | { status: "error"; error: unknown };

const isPlainDataRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * Produces a plain, structured-clone-friendly deep snapshot and freezes every
 * reachable object/array so custom functions cannot mutate shared runtime state.
 */
export const cloneAndFreezeSnapshot = <T>(input: T, maxDepth: number = 12): Readonly<T> => {
  const seen = new WeakMap<object, unknown>();

  const visit = (value: unknown, depth: number): unknown => {
    if (value === null || value === undefined) {
      return value;
    }
    const type = typeof value;
    if (type === "string" || type === "number" || type === "boolean") {
      return value;
    }
    if (type === "bigint") {
      return Number(value);
    }
    if (type !== "object") {
      // Functions, symbols, etc. are excluded from snapshots.
      return undefined;
    }
    const obj = value as object;
    if (seen.has(obj)) {
      return seen.get(obj);
    }
    if (depth >= maxDepth) {
      return undefined;
    }
    if (value instanceof Date) {
      return new Date(value.getTime());
    }
    if (value instanceof RegExp) {
      return new RegExp(value.source, value.flags);
    }
    if (value instanceof Set) {
      const clonedArr: unknown[] = [];
      seen.set(obj, clonedArr);
      value.forEach((item) => {
        const clonedItem = visit(item, depth + 1);
        if (clonedItem !== undefined) {
          clonedArr.push(clonedItem);
        }
      });
      return Object.freeze(clonedArr);
    }
    if (Array.isArray(value)) {
      const clonedArr: unknown[] = new Array(value.length);
      seen.set(obj, clonedArr);
      for (let index = 0; index < value.length; index++) {
        clonedArr[index] = visit(value[index], depth + 1);
      }
      return Object.freeze(clonedArr);
    }
    // Skip DOM/Node objects to avoid cloning host trees into rules or Workers.
    if (typeof Node !== "undefined" && value instanceof Node) {
      return undefined;
    }
    if (!isPlainDataRecord(value) && !(value instanceof Map)) {
      // Copy own enumerable data properties for class-like plain records.
      const out: Record<string, unknown> = {};
      seen.set(obj, out);
      for (const key of Object.keys(value as Record<string, unknown>)) {
        const cloned = visit((value as Record<string, unknown>)[key], depth + 1);
        if (cloned !== undefined || (value as Record<string, unknown>)[key] === undefined) {
          out[key] = cloned;
        }
      }
      return Object.freeze(out);
    }
    if (value instanceof Map) {
      const out: Record<string, unknown> = {};
      seen.set(obj, out);
      value.forEach((mapVal, mapKey) => {
        if (typeof mapKey === "string" || typeof mapKey === "number") {
          out[String(mapKey)] = visit(mapVal, depth + 1);
        }
      });
      return Object.freeze(out);
    }
    const out: Record<string, unknown> = {};
    seen.set(obj, out);
    for (const key of Object.keys(value)) {
      out[key] = visit((value as Record<string, unknown>)[key], depth + 1);
    }
    return Object.freeze(out);
  };

  return visit(input, 0) as Readonly<T>;
};

const WORKER_BOOTSTRAP_SOURCE = `
"use strict";
const deepFreeze = (obj, seen = new WeakSet()) => {
  if (!obj || typeof obj !== "object" || seen.has(obj)) return obj;
  seen.add(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key], seen);
  }
  return Object.freeze(obj);
};
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const sandboxThis = Object.freeze({});
const post = (msg) => {
  if (typeof self !== "undefined" && typeof self.postMessage === "function") {
    self.postMessage(msg);
  } else if (typeof globalThis.__sandboxPostMessage === "function") {
    globalThis.__sandboxPostMessage(msg);
  }
};
const handleMessage = async (msg) => {
  if (!msg || typeof msg !== "object") return;
  const { id, code, payload } = msg;
  const controller = new AbortController();
  const frozenData = Object.freeze({
    ruleKey: payload.ruleKey,
    transformAwemeInfo: deepFreeze(payload.transformAwemeInfo),
    awemeInfo: deepFreeze(payload.awemeInfo),
    signal: controller.signal,
  });
  try {
    const fn = new AsyncFunction(
      "data",
      "window",
      "unsafeWindow",
      "globalThis",
      "self",
      "document",
      "fetch",
      "XMLHttpRequest",
      "importScripts",
      "postMessage",
      "httpx",
      "DOMUtils",
      "Qmsg",
      "pops",
      "log",
      "utils",
      '"use strict";\\n' + String(code)
    );
    const value = await fn.call(
      sandboxThis,
      frozenData,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
    post({ id, status: "resolved", value });
  } catch (error) {
    post({
      id,
      status: "error",
      errorName: error && typeof error === "object" && "name" in error ? String(error.name) : "Error",
      errorMessage: error && typeof error === "object" && "message" in error ? String(error.message) : String(error),
    });
  }
};
if (typeof self !== "undefined" && "onmessage" in self) {
  self.onmessage = (event) => {
    void handleMessage(event ? event.data : undefined);
  };
}
`;

let browserWorkerBlockedByCsp = false;

const createBrowserSandboxWorker = (scriptSource: string): SandboxWorkerLike | null => {
  if (
    browserWorkerBlockedByCsp ||
    typeof Worker === "undefined" ||
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }
  let blobUrl: string | null = null;
  try {
    const blob = new Blob([scriptSource], { type: "application/javascript" });
    blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);
    const originalTerminate = worker.terminate.bind(worker);
    const revokedUrl = blobUrl;
    const wrapped: SandboxWorkerLike = {
      postMessage: (msg) => worker.postMessage(msg),
      terminate: () => {
        try {
          originalTerminate();
        } finally {
          URL.revokeObjectURL(revokedUrl);
        }
      },
      get onmessage() {
        return worker.onmessage as ((event: SandboxWorkerMessageEvent) => void) | null;
      },
      set onmessage(fn) {
        worker.onmessage = fn as ((this: Worker, ev: MessageEvent) => any) | null;
      },
      get onerror() {
        return worker.onerror as ((event: SandboxWorkerErrorEvent) => void) | null;
      },
      set onerror(fn) {
        worker.onerror = fn as ((this: AbstractWorker, ev: ErrorEvent) => any) | null;
      },
    };
    return wrapped;
  } catch {
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }
    // Host page CSP (e.g. strict worker-src) blocked blob Worker creation.
    browserWorkerBlockedByCsp = true;
    return null;
  }
};

export const getSandboxWorkerScriptSource = (): string => WORKER_BOOTSTRAP_SOURCE;

const executeInWorker = (
  worker: SandboxWorkerLike,
  code: string,
  payload: SandboxedFunctionPayload,
  dispatchTimeout: () => number | undefined,
  signal?: AbortSignal
): Promise<SandboxedExecutionOutcome> => {
  return new Promise<SandboxedExecutionOutcome>((resolve) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const invocationId = 1;

    const cleanup = (terminateWorker: boolean) => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      if (terminateWorker) {
        try {
          void worker.terminate();
        } catch {
          // ignore
        }
      }
    };

    const finish = (outcome: SandboxedExecutionOutcome, terminateWorker: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup(terminateWorker);
      resolve(outcome);
    };

    const onAbort = () => {
      finish({ status: "aborted", terminated: true }, true);
    };

    if (signal?.aborted) {
      finish({ status: "aborted", terminated: true }, true);
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    worker.onmessage = (event) => {
      const msg = event?.data as
        | { id?: number; status?: string; value?: unknown; errorName?: string; errorMessage?: string }
        | undefined;
      if (!msg || msg.id !== invocationId) {
        return;
      }
      if (msg.status === "resolved") {
        finish({ status: "resolved", value: msg.value }, true);
        return;
      }
      const err = new Error(msg.errorMessage ?? "Sandboxed filter function failed");
      if (msg.errorName) {
        err.name = msg.errorName;
      }
      finish({ status: "error", error: err }, true);
    };

    worker.onerror = (event) => {
      const err =
        event?.error instanceof Error ? event.error : new Error(event?.message ?? "Sandboxed filter worker crashed");
      finish({ status: "error", error: err }, true);
    };

    const timeoutMs = dispatchTimeout();
    if (timeoutMs === undefined) {
      finish({ status: "skipped" }, true);
      return;
    }
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timerId = setTimeout(() => {
        const timeoutErr = new Error(`视频过滤器规则: 沙箱函数执行超时 (${timeoutMs}ms)`);
        timeoutErr.name = "CustomFunctionTimeoutError";
        finish({ status: "timeout", error: timeoutErr, terminated: true }, true);
      }, timeoutMs);
    }

    try {
      worker.postMessage({
        id: invocationId,
        code,
        payload,
      });
    } catch (error) {
      finish({ status: "error", error }, true);
    }
  });
};

type StrictSandboxedFn = (
  data: Readonly<{
    ruleKey: string;
    transformAwemeInfo: unknown;
    awemeInfo: unknown;
    signal: AbortSignal;
  }>,
  ...shadowedGlobals: undefined[]
) => Promise<unknown>;

const AsyncFunctionCtor = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => StrictSandboxedFn;

const SANDBOX_THIS = Object.freeze({});

export const compileStrictInProcessSandboxFunction = (code: string): StrictSandboxedFn => {
  return new AsyncFunctionCtor(
    "data",
    "window",
    "unsafeWindow",
    "globalThis",
    "self",
    "document",
    "fetch",
    "XMLHttpRequest",
    "httpx",
    "DOMUtils",
    "Qmsg",
    "pops",
    "log",
    "utils",
    `"use strict";\n${code}`
  );
};

export const runSandboxedRuleInWorkerIfAvailable = async (options: {
  code: string;
  payload: SandboxedFunctionPayload;
  dispatchTimeout: () => number | undefined;
  signal?: AbortSignal;
  workerFactory?: SandboxWorkerFactory;
  disableBrowserWorker?: boolean;
}): Promise<SandboxedExecutionOutcome | null> => {
  const { code, payload, dispatchTimeout, signal, workerFactory, disableBrowserWorker } = options;
  let worker: SandboxWorkerLike | null = null;
  if (workerFactory) {
    worker = workerFactory(WORKER_BOOTSTRAP_SOURCE);
  } else if (!disableBrowserWorker) {
    worker = createBrowserSandboxWorker(WORKER_BOOTSTRAP_SOURCE);
  }
  if (!worker) {
    return null;
  }
  return executeInWorker(worker, code, payload, dispatchTimeout, signal);
};

export const invokeStrictInProcessSandboxFunction = (
  fn: StrictSandboxedFn,
  data: Readonly<{
    ruleKey: string;
    transformAwemeInfo: unknown;
    awemeInfo: unknown;
    signal: AbortSignal;
  }>
): Promise<unknown> => {
  // 调度与调用前的有效性检查由引擎在同一个微任务中完成。
  return fn.call(
    SANDBOX_THIS,
    data,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined
  );
};
