import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, MemoryStorage } from "./helpers/testRuntime.mjs";

let runtime;
let PatchScope;
let DouYinNetWorkHook;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ PatchScope } = await runtime.load("/src/utils/PatchScope.ts"));
  ({ DouYinNetWorkHook } = await runtime.load("/src/hook/DouYinNetWorkHook.ts"));
});

after(async () => {
  await runtime?.close();
});

const createMockVideoQualityEnv = () => {
  const origDecodingInfo = async function decodingInfo() {
    return { supported: false, smooth: false, powerEfficient: false };
  };
  let getExtensionCalls = 0;
  const origWebglGetParameter = function getParameter(pname) {
    return `orig-webgl1:${pname}`;
  };
  const origWebgl2GetParameter = function getParameter(pname) {
    return `orig-webgl2:${pname}`;
  };
  const origCanPlayType = function canPlayType() {
    return "";
  };
  const origIsTypeSupported = function isTypeSupported() {
    return false;
  };

  class MockMediaCapabilities {}
  MockMediaCapabilities.prototype.decodingInfo = origDecodingInfo;

  class MockWebGLRenderingContext {
    getExtension() {
      getExtensionCalls++;
      return { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 };
    }
  }
  MockWebGLRenderingContext.prototype.getParameter = origWebglGetParameter;

  class MockWebGL2RenderingContext {
    getExtension() {
      getExtensionCalls++;
      return { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 };
    }
  }
  MockWebGL2RenderingContext.prototype.getParameter = origWebgl2GetParameter;

  class MockHTMLMediaElement {}
  MockHTMLMediaElement.prototype.canPlayType = origCanPlayType;

  const MockMediaSource = {
    isTypeSupported: origIsTypeSupported,
  };

  const navProto = {};
  Object.defineProperty(navProto, "hardwareConcurrency", {
    configurable: true,
    get: () => 4,
  });
  Object.defineProperty(navProto, "deviceMemory", {
    configurable: true,
    get: () => 8,
  });
  const mockNavigator = Object.create(navProto);

  const localStorage = new MemoryStorage();
  const abKey = "__tea_sdk_ab_version_test";
  const initialAbValue = JSON.stringify({
    data: {
      has_2k: { val: 0, vid: "orig" },
      has_hdr: { val: 0, vid: "orig" },
      other_flag: { val: 1, vid: "keep" },
    },
  });
  localStorage.setItem(abKey, initialAbValue);

  let activeHookCount = 0;
  const mockAjaxHooker = {
    hook() {
      activeHookCount++;
      let removed = false;
      return {
        remove() {
          if (!removed) {
            removed = true;
            activeHookCount--;
          }
        },
      };
    },
  };

  return {
    win: {
      MediaCapabilities: MockMediaCapabilities,
      WebGLRenderingContext: MockWebGLRenderingContext,
      WebGL2RenderingContext: MockWebGL2RenderingContext,
      HTMLMediaElement: MockHTMLMediaElement,
      MediaSource: MockMediaSource,
      navigator: mockNavigator,
      localStorage,
    },
    mockAjaxHooker,
    abKey,
    initialAbValue,
    originals: {
      origDecodingInfo,
      origWebglGetParameter,
      origWebgl2GetParameter,
      origCanPlayType,
      origIsTypeSupported,
    },
    getActiveHookCount: () => activeHookCount,
    getExtensionCalls: () => getExtensionCalls,
  };
};

describe("PatchScope & DouYinNetWorkHook.hookVideoQuality", () => {
  it("restores methods, descriptors, storage, and ajax hooks cleanly after 10 enable/disable cycles", async () => {
    const env = createMockVideoQualityEnv();
    const { win, mockAjaxHooker, abKey, initialAbValue, originals } = env;

    for (let cycle = 0; cycle < 10; cycle++) {
      const cleanup = DouYinNetWorkHook.hookVideoQuality({
        targetWindow: win,
        ajaxHooker: mockAjaxHooker,
      });

      assert.equal(env.getActiveHookCount(), 1);
      assert.equal(win.navigator.hardwareConcurrency, 16);
      assert.equal(win.navigator.deviceMemory, 64);
      assert.equal(win.HTMLMediaElement.prototype.canPlayType("video/mp4; codecs=hvc1"), "probably");
      assert.equal(win.MediaSource.isTypeSupported("video/mp4; codecs=av01"), true);

      const decoding = await win.MediaCapabilities.prototype.decodingInfo({ video: { contentType: "video/mp4" } });
      assert.deepEqual(decoding, { supported: true, smooth: true, powerEfficient: true });

      const gl = new win.WebGLRenderingContext();
      assert.equal(gl.getParameter(0x1f01), "NVIDIA GeForce RTX 4080/PCIe/SSE2");
      assert.equal(gl.getParameter(0x9246), "NVIDIA GeForce RTX 4080/PCIe/SSE2");
      assert.equal(gl.getParameter(0x1f00), "NVIDIA Corporation");
      assert.equal(gl.getParameter(0x9245), "NVIDIA Corporation");
      assert.equal(gl.getParameter(0x0d33), "orig-webgl1:3379");
      assert.equal(env.getExtensionCalls(), 0);

      const abWhileActive = JSON.parse(win.localStorage.getItem(abKey));
      assert.equal(abWhileActive.data.has_2k.val, 1);
      assert.equal(abWhileActive.data.has_hdr.val, 1);
      assert.equal(abWhileActive.data.exposure_defination.val, 1);

      cleanup();
      // Calling cleanup twice must be idempotent.
      cleanup();

      assert.equal(env.getActiveHookCount(), 0);
      assert.equal(win.MediaCapabilities.prototype.decodingInfo, originals.origDecodingInfo);
      assert.equal(win.WebGLRenderingContext.prototype.getParameter, originals.origWebglGetParameter);
      assert.equal(win.WebGL2RenderingContext.prototype.getParameter, originals.origWebgl2GetParameter);
      assert.equal(win.HTMLMediaElement.prototype.canPlayType, originals.origCanPlayType);
      assert.equal(win.MediaSource.isTypeSupported, originals.origIsTypeSupported);
      assert.equal(Object.prototype.hasOwnProperty.call(win.navigator, "hardwareConcurrency"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(win.navigator, "deviceMemory"), false);
      assert.equal(win.navigator.hardwareConcurrency, 4);
      assert.equal(win.navigator.deviceMemory, 8);
      assert.equal(win.localStorage.getItem(abKey), initialAbValue);
    }
  });

  it("prevents wrapper stacking even if hookVideoQuality is called twice without intermediate cleanup", () => {
    const env = createMockVideoQualityEnv();
    const { win, mockAjaxHooker, originals } = env;

    const cleanup1 = DouYinNetWorkHook.hookVideoQuality({
      targetWindow: win,
      ajaxHooker: mockAjaxHooker,
    });
    const cleanup2 = DouYinNetWorkHook.hookVideoQuality({
      targetWindow: win,
      ajaxHooker: mockAjaxHooker,
    });

    assert.equal(env.getActiveHookCount(), 1);
    cleanup1();
    assert.equal(env.getActiveHookCount(), 1);
    cleanup2();
    assert.equal(env.getActiveHookCount(), 0);
    assert.equal(win.MediaCapabilities.prototype.decodingInfo, originals.origDecodingInfo);
    assert.equal(win.WebGLRenderingContext.prototype.getParameter, originals.origWebglGetParameter);
  });

  it("PatchScope removes newly created storage keys on restore", () => {
    const storage = new MemoryStorage();
    const scope = new PatchScope();
    scope.patchStorage(storage, "temp-key", "temp-val");
    assert.equal(storage.getItem("temp-key"), "temp-val");
    scope.restore();
    assert.equal(storage.getItem("temp-key"), null);
  });

  it("PatchScope.patchMethod safely patches configurable accessors and skips non-configurable read-only properties", () => {
    const scope = new PatchScope();
    const origGetterFn = () => "orig-accessor";
    const obj = {};
    Object.defineProperty(obj, "accessorMethod", {
      configurable: true,
      enumerable: true,
      get: () => origGetterFn,
    });
    Object.defineProperty(obj, "lockedMethod", {
      configurable: false,
      writable: false,
      enumerable: true,
      value: () => "locked",
    });

    assert.equal(
      scope.patchMethod(obj, "accessorMethod", (orig) => () => `${orig()}:patched`),
      true
    );
    assert.equal(obj.accessorMethod(), "orig-accessor:patched");

    // Non-configurable read-only property must return false cleanly without throwing.
    assert.equal(
      scope.patchMethod(obj, "lockedMethod", () => () => "should-not-apply"),
      false
    );
    assert.equal(obj.lockedMethod(), "locked");

    scope.restore();
    const restoredDesc = Object.getOwnPropertyDescriptor(obj, "accessorMethod");
    assert.equal(typeof restoredDesc?.get, "function");
    assert.equal(obj.accessorMethod(), "orig-accessor");
  });

  it("hookVideoQuality isolates locked prototype methods and ignores blob URLs without leaking partial patches", () => {
    const env = createMockVideoQualityEnv();
    const { win, mockAjaxHooker, abKey, initialAbValue } = env;
    Object.defineProperty(win.WebGLRenderingContext.prototype, "getParameter", {
      configurable: false,
      writable: false,
      value: env.originals.origWebglGetParameter,
    });

    let capturedRequestHook;
    const hookedAjax = {
      hook(cb) {
        capturedRequestHook = cb;
        return mockAjaxHooker.hook(cb);
      },
    };

    const cleanup = DouYinNetWorkHook.hookVideoQuality({
      targetWindow: win,
      ajaxHooker: hookedAjax,
    });

    // AB config and ajax hook must still succeed even though WebGLRenderingContext.getParameter is locked.
    assert.equal(env.getActiveHookCount(), 1);
    assert.equal(JSON.parse(win.localStorage.getItem(abKey)).data.has_2k.val, 1);

    // Blob URL must not throw inside the ajaxHooker request hook.
    assert.doesNotThrow(() => {
      capturedRequestHook({ url: "blob:https://www.douyin.com/abc-123" });
    });

    cleanup();
    assert.equal(env.getActiveHookCount(), 0);
    assert.equal(win.localStorage.getItem(abKey), initialAbValue);
  });
});
