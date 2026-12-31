import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime, MemoryStorage } from "./helpers/testRuntime.mjs";

let runtime;
let PatchScope;
let PatchManager;
let DouYinNetWorkHook;

before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ PatchScope, PatchManager } = await runtime.load("/src/utils/PatchScope.ts"));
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
  it("full → menu-only → off 释放能力补丁，保留站点检测结果与后写的能力方法", async () => {
    const env = createMockVideoQualityEnv();
    const { win, mockAjaxHooker, originals, abKey, initialAbValue } = env;
    const key = "IS_SUPPORT_HEVC_TEST_1";
    const unsupported = JSON.stringify({ has_detect: true, is_support: false, pure_support: false });
    win.localStorage.setItem(key, unsupported);
    const change = (mode) =>
      DouYinNetWorkHook.hookVideoQuality({ mode, targetWindow: win, ajaxHooker: mockAjaxHooker });
    const releaseFull = change("full");
    const siteCheck = () => false;
    win.MediaSource.isTypeSupported = siteCheck;
    const releaseMenu = change("menu-only");
    releaseFull();
    assert.equal(env.getActiveHookCount(), 1);
    assert.equal(win.MediaSource.isTypeSupported, siteCheck);
    assert.equal(win.HTMLMediaElement.prototype.canPlayType, originals.origCanPlayType);
    assert.equal(
      (await win.MediaCapabilities.prototype.decodingInfo({ video: { contentType: "video/mp4" } })).supported,
      false
    );
    change("off")();
    releaseMenu();
    assert.equal(env.getActiveHookCount(), 0);
    assert.equal(win.MediaSource.isTypeSupported, siteCheck);
    assert.equal(win.localStorage.getItem(key), unsupported);
    assert.equal(win.localStorage.getItem(abKey), initialAbValue);
  });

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

  it("PatchManager composes A -> Patch1 -> Patch2 and rebuilds the chain cleanly under both forward and reverse cleanup", () => {
    const baseFn = (v) => `A(${v})`;

    // 1. Forward cleanup order (Patch1 removed BEFORE Patch2): A -> B -> C becomes A -> C, then A.
    const targetForward = { run: baseFn };
    const scope1 = new PatchScope({ owner: "p1" });
    const scope2 = new PatchScope({ owner: "p2" });
    scope1.patchMethod(targetForward, "run", (prev) => (v) => `B(${prev(v)})`);
    scope2.patchMethod(targetForward, "run", (prev) => (v) => `C(${prev(v)})`);
    assert.equal(targetForward.run("x"), "C(B(A(x)))");

    scope1.restore();
    assert.equal(targetForward.run("x"), "C(A(x))");

    scope2.restore();
    assert.equal(targetForward.run, baseFn);
    assert.equal(targetForward.run("x"), "A(x)");

    // 2. Reverse (LIFO) cleanup order (Patch2 removed BEFORE Patch1): A -> B -> C becomes A -> B, then A.
    const targetReverse = { run: baseFn };
    const unpatch1 = PatchManager.patchMethod({
      target: targetReverse,
      key: "run",
      owner: "p1",
      factory: (prev) => (v) => `B(${prev(v)})`,
    });
    const unpatch2 = PatchManager.patchMethod({
      target: targetReverse,
      key: "run",
      owner: "p2",
      factory: (prev) => (v) => `C(${prev(v)})`,
    });
    assert.equal(targetReverse.run("x"), "C(B(A(x)))");

    unpatch2();
    assert.equal(targetReverse.run("x"), "B(A(x))");

    unpatch1();
    assert.equal(targetReverse.run, baseFn);
    assert.equal(targetReverse.run("x"), "A(x)");

    // 3. Compare-and-swap protection: external mutations to method/descriptor/storage are NOT clobbered on restore.
    const extTarget = { run: baseFn };
    const extStorage = new MemoryStorage();
    extStorage.setItem("k", "initial");
    const extScope = new PatchScope({ owner: "cas" });
    extScope.patchMethod(extTarget, "run", (prev) => (v) => `B(${prev(v)})`);
    extScope.patchStorage(extStorage, "k", "patched");
    const externalFn = () => "EXTERNAL";
    extTarget.run = externalFn;
    extStorage.setItem("k", "page-newer");
    extScope.restore();
    assert.equal(extTarget.run, externalFn);
    assert.equal(extStorage.getItem("k"), "page-newer");
  });

  it("hookVideoQuality preserves unrelated page-added AB localStorage fields via sub-field CAS and chains existing abtest_config response hooks", () => {
    const env = createMockVideoQualityEnv();
    const { win, mockAjaxHooker, abKey } = env;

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

    // Simulate Douyin page adding a new unrelated AB field while higher-quality hook is active.
    const midAb = JSON.parse(win.localStorage.getItem(abKey));
    midAb.data.page_runtime_flag = { val: 42, vid: "live" };
    win.localStorage.setItem(abKey, JSON.stringify(midAb));

    // Simulate an earlier ajax hook already attached to `/service/2/abtest_config/`.
    let earlierHookCalled = false;
    const req = {
      url: "https://www.douyin.com/service/2/abtest_config/?aid=6383",
      response(resp) {
        earlierHookCalled = true;
        const parsed = JSON.parse(resp.responseText);
        parsed.data.from_earlier_hook = true;
        resp.responseText = JSON.stringify(parsed);
      },
    };
    capturedRequestHook(req);
    const resp = { responseText: JSON.stringify({ data: { has_2k: { val: 0 }, has_hdr: { val: 0 } } }) };
    req.response(resp);
    const rewritten = JSON.parse(resp.responseText);
    assert.equal(earlierHookCalled, true);
    assert.equal(rewritten.data.from_earlier_hook, true);
    assert.equal(rewritten.data.has_2k.val, 1);
    assert.equal(rewritten.data.has_hdr.val, 1);

    // Cleanup must restore only our patched AB fields while preserving `page_runtime_flag`.
    cleanup();
    const restoredAb = JSON.parse(win.localStorage.getItem(abKey));
    assert.deepEqual(restoredAb.data.has_2k, { val: 0, vid: "orig" });
    assert.deepEqual(restoredAb.data.has_hdr, { val: 0, vid: "orig" });
    assert.equal("exposure_defination" in restoredAb.data, false);
    assert.deepEqual(restoredAb.data.page_runtime_flag, { val: 42, vid: "live" });
  });
});

for (const mode of ["stop", "swap", "reject"])
  it("画质 Hook 释放后保留上游响应与拒绝结果 " + mode, async (t) => {
    const { win, mockAjaxHooker } = createMockVideoQualityEnv();
    let intercept;
    const options = {
      targetWindow: win,
      ajaxHooker: {
        hook(fn) {
          intercept = fn;
          return mockAjaxHooker.hook(fn);
        },
      },
    };
    const stop = DouYinNetWorkHook.hookVideoQuality(options);
    t.after(stop);
    const gate = Promise.withResolvers();
    const req = {
      url: "https://www.douyin.com/service/2/abtest_config/",
      async response(res) {
        await gate.promise;
        res.responseText = '{"data":{"fromUpstream":true}}';
      },
    };
    intercept(req);
    const res = { responseText: "{}" };
    if (mode === "stop") stop();
    const pending = req.response(res);
    if (mode === "swap") t.after(DouYinNetWorkHook.hookVideoQuality(options));
    else stop();
    if (mode === "reject") {
      const error = new Error("original");
      gate.reject(error);
      await assert.rejects(pending, error);
      assert.equal(res.responseText, "{}");
    } else {
      gate.resolve();
      await pending;
      assert.deepEqual(JSON.parse(res.responseText), { data: { fromUpstream: true } });
    }
  });

it("推荐替换只接受列表响应，异常结构不能覆盖原列表或阻断后续过滤", async (t) => {
  const { httpx } = await runtime.load("/src/env.ts");
  const { ApiConfig } = await runtime.load("/src/api/ApiConfig.ts");
  t.mock.method(ApiConfig, "getTtwid", async () => "fixture");
  let responseText;
  t.mock.method(httpx, "get", async () => ({ status: true, data: { responseText } }));
  let intercept;
  const original = DouYinNetWorkHook.__ajaxHooker;
  DouYinNetWorkHook.__ajaxHooker = {
    hook(fn) {
      intercept = fn;
      return { remove() {} };
    },
  };
  const stop = DouYinNetWorkHook.hookRecommendNoUserProfile();
  t.after(() => {
    stop();
    DouYinNetWorkHook.__ajaxHooker = original;
  });
  const originalText = JSON.stringify({ status_code: 0, aweme_list: [{ aweme_id: "original" }] });
  for (const list of [{}, "invalid", [], [{ aweme_id: "new" }]]) {
    responseText = JSON.stringify({ status_code: 0, aweme_list: list });
    const downstream = [];
    const req = {
      url: "https://www.douyin.com/aweme/v1/web/tab/feed/",
      response: (res) => downstream.push(res.responseText),
    };
    await intercept(req);
    await req.response({ responseText: originalText });
    assert.deepEqual(downstream, [Array.isArray(list) ? responseText : originalText]);
  }
});

for (const phase of ["queued", "opening", "pending", "late"])
  it("停用推荐替换后旧请求保留原响应，原回调仅执行一次 " + phase, async (t) => {
    const { httpx } = await runtime.load("/src/env.ts");
    const { ApiConfig } = await runtime.load("/src/api/ApiConfig.ts");
    const gate = Promise.withResolvers();
    const opening = Promise.withResolvers();
    const start = t.mock.method(ApiConfig, "getTtwid", () => opening.promise);
    const get = t.mock.method(httpx, "get", () => gate.promise);
    let intercept;
    const original = DouYinNetWorkHook.__ajaxHooker;
    DouYinNetWorkHook.__ajaxHooker = {
      hook(fn) {
        intercept = fn;
        return { remove() {} };
      },
    };
    const stop = DouYinNetWorkHook.hookRecommendNoUserProfile();
    t.after(() => {
      stop();
      DouYinNetWorkHook.__ajaxHooker = original;
    });
    const previous = t.mock.fn();
    const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/", response: previous };
    const response = { responseText: "original" };
    const prepare = intercept(req);
    const duringSetup = phase === "queued" || phase === "opening";
    if (duringSetup) {
      if (phase === "opening") await Promise.resolve();
      stop();
      // 只排空当前轮微任务，原请求不能依赖被取消的远端响应。
      const returned = await Promise.race([
        prepare.then(() => true),
        new Promise((resolve) => setImmediate(resolve, false)),
      ]);
      assert.equal(returned, true);
      assert.equal(start.mock.callCount(), Number(phase === "opening"));
    }
    opening.resolve("fixture");
    await prepare;
    if (phase === "late") stop();
    const work = req.response(response);
    if (phase === "pending") stop();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(previous.mock.callCount(), 1);
    gate.resolve({ status: true, data: { responseText: '{"status_code":0,"aweme_list":[]}' } });
    await work;
    assert.equal(get.mock.callCount(), Number(!duringSetup));
    assert.equal(response.responseText, "original");
    assert.equal(previous.mock.callCount(), 1);
  });
