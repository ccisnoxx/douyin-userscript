import assert from "node:assert/strict";
import { before, after, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime, registerFilter, register, hooks, AwemeStore, Base;
before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ registerNetworkAwemeConsumer: register, registerVideoFilterNetworkHook: registerFilter } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterNetwork.ts"
  ));
  ({ DouYinNetWorkHook: hooks } = await runtime.load("/src/hook/DouYinNetWorkHook.ts"));
  ({ AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ DouYinVideoFilterBase: Base } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts"));
});
after(async () => runtime.close());

const url = "https://www.douyin.com/aweme/v1/web/general/search/stream/?keyword=test";
const frame = (data) => {
  const text = JSON.stringify(data);
  return Buffer.byteLength(text).toString(16) + "\r\n" + text + "\r\n";
};
const end = "0\r\n\r\n";
const row = (aweme_id, desc) => ({ aweme_info: { aweme_id, desc } });
const drop = row("A", "隐藏🌄"),
  keep = row("B", "保留山川"),
  control = frame({ ack: 0 });
const batch = (...data) => frame({ status_code: 0, data, cursor: 10, has_more: 1 });
const post = "https://www-hj.douyin.com/aweme/v1/web/aweme/post/";
function setup(t, target = url, utils) {
  const scopeName = target === post ? "xhr-userHome" : "xhr-search";
  const old = hooks.__ajaxHooker;
  const oldFetch = window.fetch;
  let hooker = {
    hook() {
      return { remove() {} };
    },
  };
  const store = new AwemeStore();
  const base = new Base();
  const plan = base.compileRulePlan([
    {
      uuid: "filter",
      name: "filter",
      enable: true,
      data: { scope: [scopeName], ruleName: "desc", ruleValue: "隐藏", remarks: "" },
    },
  ]);
  let controller;
  const cancel = t.mock.fn();
  let request;
  const original = (window.fetch = async (...args) => {
    request = args;
    const response = new Response(
      new ReadableStream({
        start(c) {
          controller = c;
        },
        cancel,
      }),
      { headers: { "content-type": "application/json", "content-length": "999" } }
    );
    Object.defineProperty(response, "url", { value: target });
    return response;
  });
  if (utils) {
    const saved = Object.getOwnPropertyDescriptor(window, "unsafeWindow");
    const win = { Response, XMLHttpRequest: class {}, fetch: original };
    Object.defineProperty(window, "unsafeWindow", { configurable: true, value: win });
    hooker = utils.ajaxHooker();
    window.fetch = win.fetch;
    t.after(() => {
      hooker.unhook();
      if (saved) Object.defineProperty(window, "unsafeWindow", saved);
      else delete window.unsafeWindow;
    });
  }
  hooks.__ajaxHooker = hooker;
  const state = {
    filterBase: base,
    ruleVersion: 1,
    getCompiledPlan(scope) {
      assert.equal(scope, scopeName);
      return plan;
    },
  };
  const release = registerFilter(state, undefined, store);
  t.after(() => {
    release();
    hooks.__ajaxHooker = old;
    window.fetch = oldFetch;
  });
  return {
    state,
    release,
    original,
    request: () => request,
    store,
    cancel,
    send(text) {
      controller.enqueue(Buffer.from(text));
    },
    end() {
      controller.close();
    },
  };
}
it("搜索流按 UTF-8 字节分帧，跨块、同块、控制帧与克隆共享一次过滤", async (t) => {
  const h = setup(t);
  const count = t.mock.method(h.state.filterBase, "evaluateAwemeWithPlanSync");
  const r = await window.fetch(url);
  const clone = r.clone();
  const first = batch(drop, keep);
  for (const byte of Buffer.from(first)) h.send([byte]);
  h.send(control + batch(drop) + end);
  h.end();
  const expected = batch(keep) + control + batch() + end;
  assert.deepEqual(await Promise.all([r.text(), clone.text()]), [expected, expected]);
  assert.equal(r.url, url);
  assert.equal(r.headers.has("content-length"), false);
  assert.equal(count.mock.callCount(), 3);
  assert.deepEqual(h.store.getHotIds(), ["B", "A"]);
  assert.equal(h.store.getHotSnapshot("B").scope, "xhr-search");
});
it("不等流结束就交付首批，规则换代后尾帧不追溯过滤", async (t) => {
  const h = setup(t);
  const r = await window.fetch(new Request(url));
  const reader = r.body.getReader();
  h.send(batch(drop, keep));
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), batch(keep));
  h.state.ruleVersion++;
  h.send(batch(drop) + end);
  h.end();
  let rest = "";
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    rest += new TextDecoder().decode(part.value);
  }
  assert.equal(rest, batch(drop) + end);
});
it("释放后不接管旧响应，不改变其他路由的 fetch，最后一个消费者退出时还原", async (t) => {
  const h = setup(t);
  const stop = register("counts", { awemeStore: h.store });
  const r = await window.fetch(url);
  h.release();
  h.send(batch(drop) + end);
  h.end();
  assert.equal(await r.text(), batch(drop) + end);
  assert.ok(h.store.has("A"));
  assert.equal(h.store.hasHot("A"), false);
  const other = await window.fetch(url.replace("/stream/", "/single/"));
  h.send(batch(drop) + end);
  h.end();
  assert.equal(await other.text(), batch(drop) + end);
  assert.equal(other.headers.get("content-length"), "999");
  stop();
  assert.equal(window.fetch, h.original);
});
it("损坏或不完整帧逐字节放行，不误过滤后面的未知数据", async (t) => {
  const h = setup(t);
  for (const input of [
    "no-header\r\n" + batch(drop),
    "4\r\nabc\r\n" + batch(drop),
    batch(drop).slice(0, -4),
    "ff000000\r\nabc",
    end,
  ]) {
    const r = await window.fetch(url);
    h.send(input);
    h.end();
    assert.equal(await r.text(), input);
  }
  assert.equal(h.store.hotSize, 0);
});

it("页面取消读取时终止异步规则和上游，不向其他采集者发布旧帧", async (t) => {
  const h = setup(t);
  t.after(register("parseButton", { awemeStore: h.store }));
  const started = Promise.withResolvers();
  h.state.getCompiledPlan = () => ({ hasAsyncHandler: true, sourceRules: [] });
  h.state.filterBase.evaluateAwemeWithPlan = async (...args) => {
    const { signal } = args.at(-1);
    started.resolve(signal);
    await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    return { isFilter: true, transformAwemeInfo: { awemeId: "A" } };
  };
  const r = await window.fetch(url);
  const reader = r.body.getReader();
  const work = reader.read();
  h.send(batch(drop));
  const signal = await Promise.race([started.promise, new Promise((resolve) => setImmediate(resolve))]);
  assert.ok(signal, "异步规则应已开始执行");
  await reader.cancel("leaving-page");
  assert.equal(signal.aborted, true);
  assert.equal((await work).done, true);
  assert.equal(h.cancel.mock.callCount(), 1);
  assert.equal(h.store.hotSize, 0);
});

for (const phase of ["buffered", "evaluating"])
  it("请求中止立即丢弃同块尾帧和待交付结果 " + phase, async (t) => {
    const h = setup(t);
    const ac = new AbortController();
    const started = Promise.withResolvers();
    if (phase === "evaluating") {
      h.state.getCompiledPlan = () => ({ hasAsyncHandler: true, sourceRules: [] });
      h.state.filterBase.evaluateAwemeWithPlan = async (...args) => {
        const { signal } = args.at(-1);
        started.resolve(signal);
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        return { isFilter: true, transformAwemeInfo: { awemeId: "A" } };
      };
    }
    const r = await window.fetch(url, { signal: ac.signal });
    const reader = r.body.getReader();
    const first = reader.read();
    h.send(batch(drop, keep) + batch(row("C", "晚到")));
    if (phase === "buffered") await first;
    else assert.ok(await Promise.race([started.promise, new Promise((resolve) => setImmediate(resolve))]));
    ac.abort();
    await assert.rejects(phase === "buffered" ? reader.read() : first, (err) => err === ac.signal.reason);
    assert.equal(h.store.has("C"), false);
    if (phase === "evaluating") assert.equal(h.store.hotSize, 0);
  });

it("显式 signal:null 不继承 Request 的取消信号", async (t) => {
  const h = setup(t);
  const source = new AbortController();
  const request = new Request(url, { signal: source.signal });
  const response = await window.fetch(request, { signal: null });
  h.send(batch(drop, keep) + end);
  h.end();
  source.abort();
  assert.equal(await response.text(), batch(keep) + end);
});

it("主页 Fetch 通过正文重建 Response 后仍只过滤一次，保留原始请求参数", async (t) => {
  const { utils } = await runtime.load("/src/env.ts");
  const h = setup(t, post, utils);
  const calls = t.mock.method(h.state.filterBase, "evaluateAwemeWithPlanSync");
  const input = "/aweme/v1/web/aweme/post/?cursor=1";
  const init = { credentials: "include" };
  const response = await window.fetch(input, init);
  assert.equal(h.request()[0], input);
  assert.equal(h.request()[1].credentials, init.credentials);
  const rebuilt = new Response(response.body);
  const text = JSON.stringify({ aweme_list: [drop.aweme_info, keep.aweme_info], cursor: 2 });
  const bytes = Buffer.from(text);
  const cut = bytes.indexOf("🌄") + 1;
  h.send(bytes.subarray(0, cut));
  h.send(bytes.subarray(cut));
  h.end();
  const [a, b] = await Promise.all([rebuilt.clone().text(), rebuilt.json()]);
  assert.deepEqual(b, { aweme_list: [keep.aweme_info], cursor: 2 });
  assert.deepEqual(JSON.parse(a), b);
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(h.store.getHotSnapshot("B").scope, "xhr-userHome");
});

it("主页正文到达后换规则，保留原始字节且不写入过期命中", async (t) => {
  const h = setup(t, post);
  const response = await window.fetch(new Request(post));
  const raw = JSON.stringify({ aweme_list: [drop.aweme_info] }, null, 2);
  h.send(raw);
  h.state.ruleVersion++;
  h.end();
  assert.equal(await response.text(), raw);
  assert.equal(h.store.hotSize, 0);
});

it("主页 Fetch 跨标签换规则、清空和恢复时，未读响应不追用新规则", async (t) => {
  const { utils } = await runtime.load("/src/env.ts");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { simulateRemoteChange } = await runtime.load("ViteGM");
  const { DouYinVideoFilterState: state, DOUYIN_VIDEO_FILTER_ENABLE_KEY: key } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterState.ts"
  );
  Panel.setDefaultValue(key, true);
  state.ensureDynamicValues();
  t.after(() => state.destroyDynamicValues());
  const h = setup(t, post, utils);
  t.after(registerFilter(state, undefined, h.store));
  const change = (value) =>
    simulateRemoteChange(
      "dy-video-filter-rule",
      value
        ? [
            {
              uuid: "same",
              name: "主页",
              enable: true,
              data: { scope: ["xhr-userHome"], ruleName: "awemeId", ruleValue: value, remarks: "" },
            },
          ]
        : []
    );
  const all = [drop.aweme_info, keep.aweme_info];
  const check = async (expected, duringRead) => {
    const response = await window.fetch("/aweme/v1/web/aweme/post/?cursor=1", { credentials: "include" });
    const rebuilt = new Response(response.body);
    const reading = rebuilt.json();
    h.send(JSON.stringify({ aweme_list: all }));
    duringRead?.();
    h.end();
    assert.deepEqual((await reading).aweme_list, expected);
  };
  change("A");
  await check([keep.aweme_info]);
  await check(all, () => change("B"));
  await check([drop.aweme_info]);
  await check(all, () => change(null));
  await check(all);
  await check(all, () => change("A"));
  await check([keep.aweme_info]);
});
