import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");
const repoRoot = path.resolve(projectRoot, "../..");

export async function runFilterResponse(runtime, { url, rules, payload, originResponse }) {
  const { AwemeStore, createAwemeStoreLegacyAdapter } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
  const { registerVideoFilterNetworkHook } = await runtime.load("/src/main/video/filter/DouYinVideoFilterNetwork.ts");
  const awemeStore = new AwemeStore();
  const filterBase = new DouYinVideoFilterBase();
  const state = {
    filterBase,
    enable: { value: true },
    onlyShowFilteredVideo: { value: false },
    networkAwemeInfoMap: createAwemeStoreLegacyAdapter(awemeStore),
    getCompiledPlan: () => (rules.length ? filterBase.compileRulePlan(rules) : null),
  };
  let hook;
  const cleanup = registerVideoFilterNetworkHook(
    state,
    {
      hook(cb) {
        hook = cb;
        return { remove() {} };
      },
    },
    awemeStore
  );
  try {
    const request = { url, response: originResponse };
    hook(request);
    assert.equal(typeof request.response, "function");
    const initialText = JSON.stringify(payload);
    const response = { finalUrl: url, responseText: initialText };
    await request.response(response);
    return {
      initialText,
      responseText: response.responseText,
      parsed: JSON.parse(response.responseText),
      state,
      awemeStore,
    };
  } finally {
    cleanup();
  }
}

export class MemoryStorage {
  #map = new Map();

  get length() {
    return this.#map.size;
  }

  key(index) {
    return Array.from(this.#map.keys())[index] ?? null;
  }

  getItem(key) {
    return this.#map.has(String(key)) ? this.#map.get(String(key)) : null;
  }

  setItem(key, value) {
    this.#map.set(String(key), String(value));
  }

  removeItem(key) {
    this.#map.delete(String(key));
  }

  clear() {
    this.#map.clear();
  }
}

const createNoopElement = (tagName = "div") => {
  const attrs = new Map();
  return {
    tagName: tagName.toUpperCase(),
    nodeName: tagName.toUpperCase(),
    nodeType: 1,
    isConnected: true,
    style: {},
    innerHTML: "",
    textContent: "",
    children: [],
    childNodes: [],
    parentElement: null,
    parentNode: null,
    appendChild(child) {
      this.children.push(child);
      this.childNodes.push(child);
      if (child && typeof child === "object") {
        child.parentElement = this;
        child.parentNode = this;
      }
      return child;
    },
    append(...children) {
      children.forEach((child) => this.appendChild(child));
    },
    remove() {},
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    matches() {
      return true;
    },
    closest() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    contains(node) {
      return node === this;
    },
  };
};

export function ensureBrowserGlobals(initialHref = "https://www.douyin.com/?recommend=1") {
  const parsed = new URL(initialHref);
  if (typeof globalThis.Node === "undefined") {
    globalThis.Node = class Node {
      static DOCUMENT_POSITION_DISCONNECTED = 1;
      static DOCUMENT_POSITION_FOLLOWING = 4;
    };
  }
  if (typeof globalThis.Element === "undefined") {
    globalThis.Element = class Element extends globalThis.Node {
      appendChild(child) {
        return child;
      }
    };
  }
  if (typeof globalThis.HTMLElement === "undefined") {
    globalThis.HTMLElement = class HTMLElement extends globalThis.Element {};
  }
  if (typeof globalThis.Document === "undefined") {
    globalThis.Document = class Document extends globalThis.Node {};
  }
  if (typeof globalThis.KeyboardEvent === "undefined") {
    globalThis.KeyboardEvent = class KeyboardEvent extends globalThis.Event {
      constructor(type, init = {}) {
        super(type, init);
        this.key = init.key ?? "";
        this.code = init.code ?? "";
      }
    };
  }
  if (typeof globalThis.DocumentFragment === "undefined") {
    globalThis.DocumentFragment = class DocumentFragment extends globalThis.Node {};
  }
  if (typeof globalThis.NodeList === "undefined") {
    globalThis.NodeList = class NodeList {};
  }
  if (typeof globalThis.HTMLCollection === "undefined") {
    globalThis.HTMLCollection = class HTMLCollection {};
  }
  if (typeof globalThis.MutationObserver === "undefined") {
    globalThis.MutationObserver = class MutationObserver {
      constructor(callback) {
        this.callback = callback;
      }
      observe() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    };
  }
  if (typeof globalThis.IntersectionObserver === "undefined") {
    globalThis.IntersectionObserver = class IntersectionObserver {
      constructor(callback) {
        this.callback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (typeof globalThis.localStorage === "undefined") {
    globalThis.localStorage = new MemoryStorage();
  }
  if (typeof globalThis.sessionStorage === "undefined") {
    globalThis.sessionStorage = new MemoryStorage();
  }
  if (typeof globalThis.location === "undefined") {
    globalThis.location = {
      href: parsed.href,
      origin: parsed.origin,
      protocol: parsed.protocol,
      host: parsed.host,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    };
  }
  if (typeof globalThis.document === "undefined") {
    const docEl = createNoopElement("html");
    const head = createNoopElement("head");
    const body = createNoopElement("body");
    docEl.appendChild(head);
    docEl.appendChild(body);
    globalThis.document = {
      nodeName: "#document",
      readyState: "complete",
      isConnected: true,
      documentElement: docEl,
      head,
      body,
      createElement(tag) {
        return createNoopElement(tag);
      },
      createDocumentFragment() {
        return createNoopElement("#document-fragment");
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
      contains() {
        return true;
      },
    };
  }
  if (typeof globalThis.window === "undefined") {
    globalThis.window = globalThis;
  }
  if (typeof globalThis.top === "undefined") {
    globalThis.top = globalThis;
  }
  if (typeof globalThis.parent === "undefined") {
    globalThis.parent = globalThis;
  }
  if (typeof globalThis.frames === "undefined") {
    globalThis.frames = globalThis;
  }
  if (typeof globalThis.innerWidth === "undefined") {
    globalThis.innerWidth = 1280;
  }
  if (typeof globalThis.innerHeight === "undefined") {
    globalThis.innerHeight = 720;
  }
  if (typeof globalThis.self === "undefined") {
    globalThis.self = globalThis;
  }
}

export function setTestLocation(href) {
  const parsed = new URL(href);
  globalThis.location.href = parsed.href;
  globalThis.location.origin = parsed.origin;
  globalThis.location.protocol = parsed.protocol;
  globalThis.location.host = parsed.host;
  globalThis.location.hostname = parsed.hostname;
  globalThis.location.pathname = parsed.pathname;
  globalThis.location.search = parsed.search;
  globalThis.location.hash = parsed.hash;
}

const VIRTUAL_VITE_GM_ID = "ViteGM";
const RESOLVED_VIRTUAL_VITE_GM_ID = "\0virtual:ViteGM";

const createVirtualViteGmCode = () => `
const store = globalThis.__TEST_GM_STORE__ || (globalThis.__TEST_GM_STORE__ = new Map());
export const unsafeWindow = globalThis;
export const monkeyWindow = globalThis;
export const GM_info = {
  script: {
    name: "抖音优化-test",
    version: "0.0.0-test",
  },
  scriptHandler: "test",
};
export const {GM_getTab, GM_saveTab, GM_getTabs} = globalThis.__TEST_GM_TABS__ ?? {};
export const GM_getValue = (key, defaultValue) => (store.has(key) ? store.get(key) : defaultValue);
export const GM_setValue = (key, value) => {
  const previous=store.get(key);
  store.set(key, value);
  for(const listener of listeners.values()) if(listener.key===key)listener.fn(key,previous,value,false);
};
export const GM_setValues = values => {
  for(const [key,value] of Object.entries(values)) GM_setValue(key,value);
};
export const GM_deleteValue = (key) => {
  const previous=store.get(key);
  store.delete(key);
  for(const listener of listeners.values()) if(listener.key===key)listener.fn(key,previous,undefined,false);
};
export const GM_listValues = () => Array.from(store.keys());
export const GM_registerMenuCommand = () => 1;
export const GM_unregisterMenuCommand = () => {};
export const GM_xmlhttpRequest = () => ({ abort() {} });
export const GM_download = () => ({ abort() {} });
export const GM_getResourceText = () => "";
export const GM_addStyle = () => null;
const listeners = new Map();
let nextListenerId = 0;
export const GM_addValueChangeListener = (key, fn) => {
  listeners.set(++nextListenerId, {key,fn});
  return nextListenerId;
};
export const GM_removeValueChangeListener = id => listeners.delete(id);
export const simulateRemoteChange = (key,value) => {
  const previous = store.get(key);
  store.set(key,value);
  for(const listener of listeners.values()) {
    if (key===listener.key) listener.fn(key,previous,value,true);
  }
};
`;

export async function createViteTestRuntime() {
  ensureBrowserGlobals();
  const server = await createServer({
    root: projectRoot,
    configFile: false,
    appType: "custom",
    logLevel: "error",
    server: {
      middlewareMode: true,
      ws: false,
      hmr: false,
    },
    optimizeDeps: {
      noDiscovery: true,
    },
    resolve: {
      alias: {
        "@": path.resolve(projectRoot, "src"),
        "@components": path.resolve(repoRoot, "script-components/components/src"),
      },
    },
    plugins: [
      {
        name: "test-virtual-vite-gm",
        enforce: "pre",
        resolveId(id) {
          if (id === VIRTUAL_VITE_GM_ID) {
            return RESOLVED_VIRTUAL_VITE_GM_ID;
          }
          return null;
        },
        load(id) {
          if (id === RESOLVED_VIRTUAL_VITE_GM_ID) {
            return createVirtualViteGmCode();
          }
          return null;
        },
      },
    ],
  });

  return {
    async load(modulePath) {
      return server.ssrLoadModule(modulePath);
    },
    async silenceLogs() {
      const { log } = await server.ssrLoadModule("/src/env.ts");
      log.disable();
    },
    async close() {
      await server.close();
    },
  };
}
