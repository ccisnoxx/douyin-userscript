import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createViteTestRuntime, ensureBrowserGlobals } from "./helpers/testRuntime.mjs";

ensureBrowserGlobals("https://www.douyin.com/user/self?showTab=favorite_collection&showSubTab=music");
let runtime, mountCollectedMusic;
before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ mountCollectedMusic } = await runtime.load("/src/main/user/DouYinUserMusic.ts"));
});
after(async () => runtime?.close());

const sample = (id) => ({
  idStr: id,
  title: "test/" + id,
  author: "sample",
  album: "A",
  duration: 2,
  playUrl: { urlList: ["https://test.douyinvod.com/" + id + ".wav"] },
});
async function setup(t, download) {
  const { utils, pops } = await runtime.load("/src/env.ts");
  const { default: Qmsg } = await import("qmsg");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { DouYinMutationScheduler: scheduler } = await runtime.load("/src/observer/DouYinMutationScheduler.ts");
  const messages = [],
    requests = [],
    dialogs = [];
  const stopped = t.mock.fn(),
    aborted = t.mock.fn(),
    closed = t.mock.fn();
  let job;
  t.mock.method(scheduler, "register", (config) => {
    job = config;
    return stopped;
  });
  t.mock.method(scheduler, "collectElements", (batch) => batch.cards);
  t.mock.method(utils, "getReactInstance", (card) => ({
    reactFiber: card.fiber ?? { stateNode: card, memoizedProps: { musicInfo: card.info } },
  }));
  t.mock.method(Panel, "getValue", (key) => (key.endsWith("downloadFileName") ? "{title}-{album}-{duration}" : false));
  t.mock.method(Qmsg, "warning", (msg) => messages.push(msg));
  t.mock.method(Qmsg, "error", (msg) => messages.push(msg));
  t.mock.method(Qmsg, "success", (msg) => messages.push(msg));
  t.mock.method(pops, "alert", (config) => {
    dialogs.push(config);
    return { close: closed };
  });
  const create = document.createElement;
  t.mock.method(document, "createElement", (tag) => {
    if (tag !== "button") return create.call(document, tag);
    const listeners = new Map();
    return {
      listeners,
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name, fn) => {
        if (listeners.get(name) === fn) listeners.delete(name);
      },
      remove() {
        this.parentElement.children.delete(this);
        this.parentElement = null;
      },
      click(type = "click", isTrusted = true) {
        return listeners.get(type)({ type, isTrusted, preventDefault() {}, stopPropagation() {} });
      },
    };
  });
  const cardFor = (id) => ({
    info: sample(id),
    isConnected: true,
    matches: () => true,
    children: new Set(),
    appendChild(btn) {
      btn.parentElement = this;
      this.children.add(btn);
    },
    get button() {
      assert.equal(this.children.size, 1);
      return [...this.children][0];
    },
  });
  const heads = [];
  const controller = new AbortController();
  const [, dispose] = mountCollectedMusic(
    controller.signal,
    download === undefined
      ? (request) => {
          requests.push(request);
          return { abort: aborted };
        }
      : download,
    (options) => {
      const abort = t.mock.fn(() => options.onabort());
      heads.push({ options, abort });
      return { abort };
    }
  );
  const scan = (...cards) => job.run({ cards, mayHaveRemoval: true });
  const card = cardFor("1");
  scan(card);
  return {
    card,
    cardFor,
    requests,
    messages,
    dialogs,
    aborted,
    closed,
    stopped,
    scan,
    heads,
    stop() {
      controller.abort();
      dispose();
    },
  };
}

it("keeps one trusted control per card, closes details and drops late callbacks on reuse, removal and disable", async (t) => {
  const { card, cardFor, requests, messages, dialogs, aborted, closed, stopped, scan, stop } = await setup(t);
  const second = cardFor("2");
  const old = card.button;
  scan(card, second);
  scan(card);
  assert.equal(card.button, old);
  await old.click("click", false);
  await old.click("contextmenu");
  assert.equal(requests.length, 0);
  assert.equal(dialogs[0].content.html, false);
  assert.match(dialogs[0].content.text, /test\/1/);
  await Promise.all([old.click(), old.click()]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].name, "test_1-A-2.wav");
  card.info = sample("3");
  scan(card);
  assert.equal(old.listeners.size, 0);
  assert.equal(closed.mock.callCount(), 1);
  assert.equal(aborted.mock.callCount(), 1);
  requests[0].onload();
  assert.deepEqual(messages, []);
  await card.button.click();
  assert.equal(requests[1].url, card.info.playUrl.urlList[0]);
  requests[1].onload();
  requests[1].ontimeout();
  assert.deepEqual(messages, ["音乐下载完成"]);
  card.isConnected = false;
  scan(second);
  assert.equal(card.children.size, 0);
  await second.button.click();
  stop();
  requests[2].onload();
  assert.equal(stopped.mock.callCount(), 1);
  assert.equal(second.children.size, 0);
  assert.equal(aborted.mock.callCount(), 2);
  assert.equal(messages.length, 1);
});

it("refreshes props-only changes, including replacements during format detection, without stale filenames", async (t) => {
  const { card, heads, requests, messages, stop, dialogs } = await setup(t);
  card.info.playUrl.urlList[0] = "https://test.douyinvod.com/audio";
  await card.button.click();
  assert.match(messages.at(-1), /变化/);
  const pending = card.button.click();
  card.info = sample("4");
  heads.at(-1).options.onload({ status: 200, responseHeaders: "Content-Type: audio/mp4" });
  await pending;
  assert.equal(requests.length, 0);
  assert.ok(!card.button.disabled);
  card.info.duration = 8;
  card.info.album = "B";
  await card.button.click();
  await card.button.click("contextmenu");
  assert.match(dialogs.at(-1).content.text, /专辑 B\n时长 8/);
  await card.button.click();
  assert.equal(requests[0].name, "test_4-B-8.wav");
  card.info.allowDownload = false;
  requests[0].onload();
  await card.button.click();
  assert.match(messages.at(-1), /受限/);
  assert.ok(!messages.includes("音乐下载完成"));
  stop();
});

it("rejects missing or untrusted media, handles download errors and retries with an inferred extension", async (t) => {
  const { card, heads, requests, messages, stop, scan } = await setup(t);
  for (const url of [
    null,
    "https://douyin.com.example.org/a.mp3",
    "javascript:alert(1)",
    "http://www.douyin.com/a.wav",
  ]) {
    card.info.playUrl.urlList = [url];
    scan(card);
    await card.button.click();
    assert.match(messages.at(-1), /未找到/);
  }
  assert.equal(requests.length, 0);
  const load = (mime) => {
    const pending = card.button.click();
    heads.at(-1).options.onload({ status: 200, responseHeaders: "Content-Type: " + mime + "; charset=UTF-8" });
    return pending;
  };
  card.info.playUrl.urlList = ["https://test.douyinvod.com/audio"];
  scan(card);
  await load("text/html");
  assert.match(messages.at(-1), /格式/);
  for (const [cb, reason, expected] of [
    ["onerror", "not_permitted", /权限/],
    ["onerror", "network", /失败/],
    ["ontimeout", null, /超时/],
  ]) {
    await load("audio/mp4");
    const request = requests.at(-1);
    assert.equal(request.name, "test_1-A-2.m4a");
    request[cb]({ error: reason });
    assert.match(messages.at(-1), expected);
    assert.equal(card.button.disabled, false);
  }
  assert.ok(!messages.includes("音乐下载完成"));
  stop();
});

for (const download of [
  null,
  () => {
    throw new Error("blocked");
  },
]) {
  it("reports " + (download ? "a throwing" : "an unavailable") + " download API", async (t) => {
    const { card, messages, stop } = await setup(t, download);
    await card.button.click();
    assert.match(messages[0], /权限/);
    assert.ok(!card.button.disabled);
    stop();
  });
}

it("releases a busy button when the same node is detached during a callback and reinserted before the scheduler runs", async (t) => {
  const { card, heads, requests, messages, scan, stop } = await setup(t);
  card.info.playUrl.urlList = ["https://test.douyinvod.com/audio"];
  scan(card);
  const pending = card.button.click();
  card.isConnected = false;
  heads.at(-1).options.onload({ status: 200, responseHeaders: "Content-Type: audio/mp4" });
  await pending;
  assert.equal(requests.length, 0);
  card.isConnected = true;
  scan(card);
  const retry = card.button.click();
  heads.at(-1).options.onload({ status: 200, responseHeaders: "Content-Type: audio/mp4" });
  await retry;
  assert.equal(requests.length, 1);
  card.isConnected = false;
  requests[0].onload();
  card.isConnected = true;
  scan(card);
  assert.deepEqual(messages, []);
  const finalRetry = card.button.click();
  heads.at(-1).options.onload({ status: 200, responseHeaders: "Content-Type: audio/mp4" });
  await finalRetry;
  assert.equal(requests.length, 2);
  requests[1].onload();
  assert.deepEqual(messages, ["音乐下载完成"]);
  stop();
});

it("HEAD 在复用和卸载时取消，迟到超时不提示，当前请求报错后可重试", async (t) => {
  const { card, requests, messages, scan, stop, heads } = await setup(t);
  const begin = async () => {
    const result = card.button.click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(heads.at(-1).options.method, "HEAD");
    assert.equal(heads.at(-1).options.anonymous, true);
    return { result, ...heads.at(-1) };
  };
  card.info.playUrl.urlList = ["https://test.douyinvod.com/audio"];
  scan(card);
  const first = await begin();
  card.info.title = "新卡片";
  scan(card);
  first.options.ontimeout({});
  await first.result;
  assert.equal(first.abort.mock.callCount(), 1);
  assert.deepEqual(messages, []);
  const second = await begin();
  second.options.ontimeout({});
  await second.result;
  assert.equal(messages.length, 1);
  assert.match(messages.pop(), /超时/);
  assert.equal(card.button.disabled, false);
  const failed = await begin();
  failed.options.onerror({ status: 503 });
  await failed.result;
  assert.equal(messages.length, 1);
  assert.match(messages.pop(), /失败/);
  const last = await begin();
  stop();
  assert.equal(last.abort.mock.callCount(), 1);
  last.options.ontimeout({});
  await last.result;
  assert.deepEqual(messages, []);
  assert.equal(requests.length, 0);
});

it("音乐卡片只接收自身或直接归属的资料，拒绝外层、兄弟及错误归属", async (t) => {
  const { card, cardFor, scan, requests, messages, dialogs, stop } = await setup(t);
  const show = (title, author = "sample") => {
    card.textContent = title + " " + author;
    card.querySelectorAll = () =>
      [title, author, "2:00"].map((textContent) => ({ textContent, childElementCount: 0, closest: () => card }));
  };
  show("test/2");
  const own = { stateNode: card, memoizedProps: {} };
  card.fiber = own;
  const other = { stateNode: cardFor("2"), memoizedProps: { musicInfo: sample("2") } };
  const parent = { child: own, memoizedProps: {}, return: { memoizedProps: { musicInfo: sample("outer") } } };
  own.return = parent;
  const reject = async () => {
    scan(card);
    await card.button.click("contextmenu");
    await card.button.click();
    assert.equal(dialogs.length, 0);
    assert.equal(requests.length, 0);
    assert.match(messages.at(-1), /未找到/);
  };
  await reject();
  parent.memoizedProps.musicInfo = sample("2");
  parent.child = other;
  await reject();
  parent.child = own;
  own.sibling = other;
  await reject();
  own.sibling = null;
  parent.stateNode = new HTMLElement();
  await reject();
  parent.stateNode = null;
  own.memoizedProps.musicInfo = null;
  await reject();
  delete own.memoizedProps.musicInfo;
  show("test/1");
  await reject();
  parent.memoizedProps.musicInfo = sample("1");
  show("test/10");
  await reject();
  show("test/1", "sample2");
  await reject();
  show("test/1");
  parent.memoizedProps.musicInfo.author = "";
  await reject();
  parent.memoizedProps.musicInfo = sample("1");
  scan(card);
  await card.button.click("contextmenu");
  assert.match(dialogs[0].content.text, /test\/1/);
  await card.button.click();
  assert.equal(requests[0].url, sample("1").playUrl.urlList[0]);
  requests[0].onload();
  parent.memoizedProps = { itemInfo: sample("3") };
  show("test/3");
  scan(card);
  await card.button.click();
  assert.equal(requests[1].url, sample("3").playUrl.urlList[0]);
  stop();
});

it("HEAD 启动的同轮就卸载时也不会留下请求", async (t) => {
  const { card, scan, stop, heads, requests, messages } = await setup(t);
  card.info.playUrl.urlList = ["https://test.douyinvod.com/audio"];
  scan(card);
  const pending = card.button.click();
  stop();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(heads.length, 1);
  assert.equal(heads[0].abort.mock.callCount(), 1);
  heads[0].options.onload({ status: 200, responseHeaders: "content-type: audio/mp4" });
  await pending;
  assert.deepEqual([requests, messages], [[], []]);
});
