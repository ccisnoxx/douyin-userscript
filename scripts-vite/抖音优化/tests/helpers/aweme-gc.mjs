import assert from "node:assert/strict";
import { createViteTestRuntime } from "./testRuntime.mjs";
import { setImmediate } from "node:timers/promises";

const runtime = await createViteTestRuntime();
await runtime.silenceLogs();
const { AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
const { registerNetworkAwemeConsumer } = await runtime.load("/src/main/video/filter/DouYinVideoFilterNetwork.ts");
const upstream = Promise.withResolvers();
const refs = [];
function start() {
  let hook;
  const store = new AwemeStore();
  const ajaxHooker = {
    hook(f) {
      hook = f;
      return {
        remove() {
          hook = undefined;
        },
      };
    },
  };
  const stop = registerNetworkAwemeConsumer("counts", { ajaxHooker, awemeStore: store });
  for (let i = 0; i < 1500; i++) {
    const req = {
      type: i % 2 ? "fetch" : "xhr",
      url: "https://www.douyin.com/aweme/v1/web/tab/feed/",
      response: () => upstream.promise,
    };
    hook(req);
    const response = req.type === "fetch" ? { json: { aweme_list: [] } } : { responseText: '{"aweme_list":[]}' };
    refs.push(new WeakRef(response.json ?? response));
    req.response(response);
  }
  assert.equal(store.waiting.size, 250);
  return { stop, store: new WeakRef(store) };
}
async function retained() {
  // WeakRef 在同一任务内保活目标，跨事件循环回收后再读取。
  for (let i = 0; i < 5; i++) {
    await setImmediate();
    globalThis.gc();
  }
  return refs.filter((ref) => ref.deref()).length;
}
window.innerWidth = 768;
let active = start();
const store = active.store;
try {
  const live = await retained();
  active.stop();
  active = null;
  const released = await retained();
  assert.deepEqual({ live, released, store: !!store.deref() }, { live: 250, released: 0, store: false });
} finally {
  active?.stop();
  upstream.resolve();
  await setImmediate();
  await runtime.close();
}
