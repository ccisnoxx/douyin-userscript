import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";
let runtime, AwemeStore, register;
before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  ({ AwemeStore } = await runtime.load("/src/main/video/aweme/AwemeStore.ts"));
  ({ registerNetworkAwemeConsumer: register } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterNetwork.ts"
  ));
});
after(async () => runtime.close());

const feed = "/aweme/v1/web/tab/feed/";
const search = "/aweme/v1/web/search/item/";
const awemes = (ids) => ids.map((aweme_id) => ({ aweme_id }));
function makeHost() {
  let cb;
  const ajaxHooker = {
    hook(f) {
      assert.equal(cb, undefined);
      cb = f;
      return {
        remove() {
          cb = undefined;
        },
      };
    },
  };
  const store = new AwemeStore();
  async function respond(data, path = feed, responseHook) {
    const request = { url: "https://www.douyin.com" + path, response: responseHook };
    cb(request);
    const response = { finalUrl: request.url, responseText: JSON.stringify(data) };
    await request.response(response);
    return JSON.parse(response.responseText);
  }
  function add(name, extra = {}) {
    const state = extra.filterState;
    if (state && !state.getCompiledPlan) {
      state.getCompiledPlan = (scope) => {
        const rules = state.getFilterRules(scope);
        return rules.length ? state.filterBase.compileRulePlan(rules) : null;
      };
    }
    return register(name, { ajaxHooker, awemeStore: store, ...extra });
  }
  return { respond, store, add, intercept: (request) => cb(request) };
}
function fakeFilter(wait) {
  const rule = { uuid: "r" };
  const hits = [],
    dislikes = [];
  return {
    hits,
    dislikes,
    onlyShowFilteredVideo: { value: false },
    getFilterRules: () => [rule],
    getCompiledPlan: () => ({ hasAsyncHandler: true }),
    recordOnlyShowFilteredRule(id) {
      hits.push(id);
    },
    filterBase: {
      async evaluateAwemeWithPlan(plan, item, ...args) {
        await wait?.(item.aweme_id, args.at(-1).signal);
        return {
          isFilter: true,
          transformAwemeInfo: { awemeId: item.aweme_id },
          isFullProjection: false,
          matchedFilterRule: rule,
        };
      },
      sendDislikeVideo(rule, item) {
        dislikes.push(item.aweme_id);
      },
    },
  };
}
it("单独计数只保留摘要，加入和退出采集者时按当前需求保存原文", async () => {
  const h = makeHost();
  const stop = h.add("counts");
  for (const [id, needs, hot] of [
    ["counts", ["resources"], true],
    ["parseButton", ["stats"], false],
    ["downloader", [], true],
  ]) {
    const release = h.add(id, { needs });
    await h.respond({ aweme_list: awemes([id]) });
    assert.equal(h.store.hasHot(id), hot);
    release();
  }
  await h.respond({ aweme_list: awemes(["last"]) });
  assert.ok(h.store.has("last"));
  assert.equal(h.store.hasHot("last"), false);
  stop();
});

const ids = ["A", "B", "C"];
const data = { aweme_list: awemes(ids) };
it("过滤注册回退获得新信号，释放非活动注册、增减计数和反转显示均不打断当前批次", async () => {
  for (const index of [0, 1]) {
    const h = makeHost();
    let signal;
    const a = fakeFilter((id, s) => {
      signal = s;
    });
    const b = fakeFilter((id) => {
      if (id !== "B") return;
      h.add("counts")();
      b.onlyShowFilteredVideo.value = true;
      if (index === 0) releaseA();
    });
    const releaseA = h.add("filter", { filterState: a });
    assert.deepEqual(await h.respond(data), { aweme_list: [] });
    const first = signal;
    const releaseB = h.add("filter", { filterState: b });
    assert.equal(first.aborted, true);
    assert.deepEqual(await h.respond(data), { aweme_list: [] });
    assert.deepEqual(b.dislikes, ids);
    assert.deepEqual(b.hits, []);
    if (index === 1) releaseB();
    assert.deepEqual(await h.respond(data), index ? { aweme_list: [] } : data);
    if (index === 1) assert.equal(signal.aborted, false);
    else assert.deepEqual(b.hits, ids);
    releaseA();
    releaseB();
  }
});
it("取消、预算耗尽、规则更换与求值异常不发布部分命中、过滤或缓存，独立采集仍完整", async (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  for (const path of [feed, search]) {
    const payload = path === feed ? data : { data: [{ aweme_mix_info: { mix_items: awemes(ids) } }] };
    for (const mode of ["cancel", "budget", "rule", "error"]) {
      for (const collect of [true, false]) {
        const h = makeHost();
        const state = fakeFilter((id) => {
          if (id !== "B") return;
          assert.equal(h.store.coldSize, 0);
          if (mode === "cancel") release();
          if (mode === "budget") clock += 10;
          if (mode === "rule") state.ruleVersion = 1;
          if (mode === "error") throw Error("failed B");
        });
        state.onlyShowFilteredVideo.value = path === search;
        const release = h.add("filter", { filterState: state, responseBudgetMs: 5 });
        const stop = collect ? h.add("downloader") : undefined;
        const pending = h.respond(payload, path);
        if (mode === "error") await assert.rejects(pending, /failed B/);
        else assert.deepEqual(await pending, payload);
        assert.deepEqual(state.hits, []);
        assert.deepEqual(state.dislikes, []);
        assert.deepEqual(h.store.getHotIds(), collect ? ids : []);
        release();
        stop?.();
      }
    }
  }
});
it("四批各 25 条中途取消仍裁剪缓存，下一批恢复过滤，详情保持原文", async () => {
  const h = makeHost();
  const stop = h.add("downloader");
  for (let i = 0; i < 4; i++) {
    const list = Array.from({ length: 25 }, (_, j) => String(i * 25 + j));
    const state = fakeFilter((id) => {
      if (id === list.at(-1)) release();
    });
    const release = h.add("filter", { filterState: state });
    const batch = { aweme_list: awemes(list) };
    assert.deepEqual(await h.respond(batch), batch);
    assert.ok(list.every((id) => h.store.has(id)));
    assert.equal(h.store.hotSize, Math.min(64, 25 * (i + 1)));
  }
  const release = h.add("filter", { filterState: fakeFilter() });
  const detail = { aweme_detail: { aweme_id: "detail" } };
  assert.deepEqual(await h.respond(detail, "/aweme/v1/web/aweme/detail/"), detail);
  assert.ok(h.store.has("detail"));
  assert.deepEqual(await h.respond(data), { aweme_list: [] });
  release();
  stop();
});
it("R-05 同一视频的命中只对应当前快照，未命中或仅采集清除旧记录", async (t) => {
  const { DouYinVideoFilterState: state } = await runtime.load("/src/main/video/filter/DouYinVideoFilterState.ts");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { DouYinVideoFilterSettingRegistry: keys } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterSettingsRegistry.ts"
  );
  for (const item of Object.values(keys)) Panel.setDefaultValue(item.key, item.defaultValue);
  Panel.setValue(keys.onlyShowFilteredVideo.key, true);
  state.ensureDynamicValues();
  const rule = (uuid, ruleValue) => ({
    uuid,
    enable: true,
    name: uuid,
    data: { scope: ["all"], ruleName: "desc", ruleValue, remarks: "" },
  });
  state.videoFilterRuleStorage.setAllRule([rule("A", "apple"), rule("B", "orange")]);
  const h = makeHost();
  const release = h.add("filter", { filterState: state }),
    stop = h.add("parseButton");
  t.after(() => {
    release();
    stop();
    state.destroyDynamicValues();
    Panel.setValue(keys.onlyShowFilteredVideo.key, false);
  });
  for (const [desc, expected] of [
    ["apple", ["A"]],
    ["orange", ["B"]],
    ["pear", []],
    ["apple", ["A"]],
    ["collector", []],
  ]) {
    if (desc === "collector") release();
    await h.respond({ aweme_detail: { aweme_id: "X", desc } }, detailPath);
    assert.equal(state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.size(), expected.length, desc);
    assert.deepEqual(state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.keys(), expected.length ? ["X"] : [], desc);
    assert.deepEqual(
      (state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.get("X") ?? []).map((r) => r.uuid),
      expected,
      desc
    );
  }
});

it("真实功能注册路径在第二条等待时收到 DOMContentLoaded 仍完成整批过滤", async (t) => {
  const { DouYinVideoFilter: facade } = await runtime.load("/src/main/video/filter/DouYinVideoFilter.ts");
  const { DouYinNetWorkHook: hooker } = await runtime.load("/src/hook/DouYinNetWorkHook.ts");
  const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  const { douYinFeatureRuntime: fr } = await runtime.load("/src/runtime/FeatureRuntime.ts");
  const { Panel } = await runtime.load("@components/setting/panel");
  const { DouYinVideoFilterSettingRegistry: keys } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterSettingsRegistry.ts"
  );
  for (const item of Object.values(keys)) Panel.setDefaultValue(item.key, item.defaultValue);
  document.readyState = "loading";
  const ev = new EventTarget();
  document.addEventListener = ev.addEventListener.bind(ev);
  document.removeEventListener = ev.removeEventListener.bind(ev);
  let cb;
  hooker.__ajaxHooker = {
    hook(f) {
      cb = f;
      return {
        remove() {
          cb = null;
        },
      };
    },
  };
  const state = facade.$data;
  state.videoFilterRuleStorage.setAllRule([
    { uuid: "r", name: "r", enable: true, data: { scope: ["all"], ruleName: "nickname", ruleValue: "a", remarks: "" } },
  ]);
  const pause = Promise.withResolvers(),
    entered = Promise.withResolvers();
  t.mock.method(state.filterBase, "compileRulePlan", () => ({ hasAsyncHandler: true }));
  t.mock.method(state.filterBase, "evaluateAwemeWithPlan", async (plan, item) => {
    if (item.aweme_id === "B") {
      entered.resolve();
      await pause.promise;
    }
    return {
      isFilter: true,
      transformAwemeInfo: { awemeId: item.aweme_id },
      isFullProjection: false,
      matchedFilterRule: { uuid: "r" },
    };
  });
  facade.init();
  async function simulate() {
    const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/" };
    cb(req);
    const response = {
      finalUrl: req.url,
      responseText: JSON.stringify({ aweme_list: ["A", "B", "C"].map((aweme_id) => ({ aweme_id })) }),
    };
    await req.response(response);
    return JSON.parse(response.responseText).aweme_list.map((x) => x.aweme_id);
  }
  try {
    const task = simulate();
    await Promise.race([
      entered.promise,
      task.then(() => {
        throw Error("early completion");
      }),
    ]);
    document.readyState = "interactive";
    ev.dispatchEvent(new Event("DOMContentLoaded"));
    pause.resolve();
    assert.deepEqual(await task, []);
    assert.deepEqual(store.getHotIds(), ["A", "B", "C"]);
    assert.deepEqual(await simulate(), []);
  } finally {
    fr.dispose();
    pause.resolve();
  }
});

const detailPath = "/aweme/v1/web/aweme/detail/";
for (const mode of ["commit", "cancel", "rule", "budget"]) {
  it("R-01 旧推荐不能覆盖新详情，仍采集其余视频 · " + mode, async (t) => {
    let clock = 0;
    t.mock.method(performance, "now", () => clock);
    const h = makeHost();
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const state = fakeFilter(async (id) => {
      if (id === "Y") {
        entered.resolve();
        await resume.promise;
      }
    });
    state.onlyShowFilteredVideo.value = true;
    const release = h.add("filter", { filterState: state, responseBudgetMs: 50 });
    const stop = h.add("parseButton");
    const video = (desc, digg_count) => ({ aweme_id: "X", desc, statistics: { digg_count } });
    const pending = h.respond({ aweme_list: [video("old", 10), { aweme_id: "Y" }] });
    try {
      await Promise.race([entered.promise, pending.then(() => assert.fail("未挂起"))]);
      await h.respond({ aweme_detail: video("new", 20) }, detailPath);
      assert.equal(h.store.getStats("X").diggCount, 20);
      if (mode === "rule") state.ruleVersion = 1;
      if (mode === "cancel") release();
      if (mode === "budget") clock = 55;
      resume.resolve();
      await pending;
      assert.equal(h.store.getStats("X").diggCount, 20);
      assert.equal(h.store.getSummary("X").desc, "new");
      assert.ok(h.store.has("Y"));
      assert.deepEqual(state.hits, mode === "commit" ? ["X", "Y"] : ["X"]);
    } finally {
      resume.resolve();
      release();
      stop();
    }
  });
}

it("R-06 异步预算覆盖嵌套卡片解析，超时只为独立采集继续解析", async (t) => {
  const { utils } = await runtime.load("/src/env.ts");
  let clock = 0,
    parsed = 0;
  const parse = utils.toJSON.bind(utils);
  t.mock.method(performance, "now", () => clock);
  t.mock.method(utils, "toJSON", (...args) => {
    const out = parse(...args);
    if (out?.aweme_id) {
      clock += 6;
      parsed++;
    }
    return out;
  });
  for (const collect of [false, true]) {
    parsed = 0;
    const h = makeHost();
    const state = fakeFilter();
    const stop = collect ? h.add("downloader") : undefined;
    const release = h.add("filter", { filterState: state, responseBudgetMs: 10 });
    const payload = { cards: awemes(ids).map((item) => ({ aweme: JSON.stringify(item) })) };
    try {
      assert.deepEqual(await h.respond(payload, "/aweme/v1/web/module/feed/"), payload);
      assert.equal(parsed, collect ? 3 : 2);
      assert.deepEqual(h.store.getHotIds(), collect ? ids : []);
      assert.deepEqual(state.dislikes, []);
    } finally {
      release();
      stop?.();
    }
  }
});

it("R-03 同一条部分更新在过滤与解析时使用相同统计，响应不补写字段", async () => {
  const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
  const filterBase = new DouYinVideoFilterBase();
  const rule = {
    uuid: "comments",
    enable: true,
    name: "评论",
    data: { scope: ["all"], ruleName: "commentCount", ruleValue: ">10", remarks: "" },
  };
  const h = makeHost();
  h.store.recordNetworkAweme({ aweme_id: "x", statistics: { comment_count: 30 } });
  const filterState = { onlyShowFilteredVideo: { value: false }, filterBase, getFilterRules: () => [rule] };
  const stop = h.add("filter", { filterState });
  try {
    const item = { aweme_id: "x", desc: "new", statistics: { digg_count: 57 } };
    assert.deepEqual(await h.respond({ aweme_list: [item] }), { aweme_list: [] });
    assert.deepEqual(h.store.getRawSnapshot("x"), item);
    const reset = { aweme_list: [{ ...item, statistics: { comment_count: 0 } }] };
    assert.deepEqual(await h.respond(reset), reset);
  } finally {
    stop();
  }
});

for (const cancel of [false, true]) {
  it("R-01 旧响应跨两层淘汰也不能复活旧快照 · " + (cancel ? "取消" : "提交"), async () => {
    const h = makeHost(),
      entered = Promise.withResolvers(),
      go = Promise.withResolvers();
    const state = fakeFilter(async (id) => {
      if (id === "Y") {
        entered.resolve();
        await go.promise;
      }
    });
    state.onlyShowFilteredVideo.value = true;
    const release = h.add("filter", { filterState: state, responseBudgetMs: 0 }),
      stop = h.add("parseButton");
    const first = h.respond({ aweme_list: awemes(["X", "Y"]) });
    try {
      await entered.promise;
      await h.respond({ aweme_list: awemes(["X", ...Array.from({ length: 501 }, (_, i) => "new" + i)]) });
      assert.equal(h.store.has("X"), false);
      state.hits.length = 0;
      if (cancel) release();
      go.resolve();
      await first;
      assert.equal(h.store.has("X"), false);
      assert.equal(h.store.has("Y"), true);
      assert.deepEqual(state.hits, cancel ? [] : ["Y"]);
    } finally {
      go.resolve();
      release();
      stop();
    }
  });
}

it("R-03 同批重复 ID 和部分更新的规则输入与最终有效计数一致", async () => {
  const h = makeHost(),
    state = fakeFilter(),
    seen = [];
  const evaluate = state.filterBase.evaluateAwemeWithPlan;
  state.filterBase.evaluateAwemeWithPlan = (plan, item, ...args) => {
    seen.push(item.statistics.comment_count);
    return evaluate(plan, item, ...args);
  };
  const release = h.add("filter", { filterState: state });
  try {
    await h.respond({
      aweme_list: [
        { aweme_id: "X", statistics: { comment_count: 30 } },
        { aweme_id: "X", desc: "partial", statistics: { digg_count: 5 } },
        { aweme_id: "X", statistics: { comment_count: 0 } },
      ],
    });
    assert.deepEqual(seen, [30, 30, 0]);
    assert.equal(h.store.getStats("X").commentCount, 0);
  } finally {
    release();
  }
});

for (const restored of [false, true]) {
  it("R-03 提交时按最终统计决定是否放弃过期判断 · " + (restored ? "恢复原值" : "统计变化"), async () => {
    const h = makeHost(),
      enteredA = Promise.withResolvers(),
      enteredB = Promise.withResolvers(),
      goA = Promise.withResolvers(),
      goB = Promise.withResolvers();
    h.store.recordNetworkAweme({ aweme_id: "X", statistics: { comment_count: 0 } });
    const state = fakeFilter(async (id) => {
      if (id === "A") {
        enteredA.resolve();
        await goA.promise;
      }
      if (id === "B") {
        enteredB.resolve();
        await goB.promise;
      }
    });
    const release = h.add("filter", { filterState: state, responseBudgetMs: 0 }),
      stop = h.add("parseButton");
    try {
      const first = h.respond({
        aweme_list: [
          { aweme_id: "X", statistics: { comment_count: 30 } },
          ...(restored ? [{ aweme_id: "X", statistics: { comment_count: 0 } }] : []),
          { aweme_id: "A" },
        ],
      });
      await enteredA.promise;
      const partial = {
        aweme_list: [{ aweme_id: "X", desc: "partial", statistics: { digg_count: 4 } }, { aweme_id: "B" }],
      };
      const second = h.respond(partial);
      await enteredB.promise;
      goA.resolve();
      await first;
      state.dislikes.length = 0;
      goB.resolve();
      assert.deepEqual(await second, restored ? { aweme_list: [] } : partial);
      assert.deepEqual(state.dislikes, restored ? ["X", "B"] : []);
      assert.equal(h.store.getStats("X").commentCount, restored ? 0 : 30);
      assert.equal(h.store.getSummary("X").desc, "partial");
      assert.ok(h.store.has("B"));
    } finally {
      goA.resolve();
      goB.resolve();
      release();
      stop();
    }
  });
}

const statsItem = (aweme_id, comment_count) => ({ aweme_id, statistics: { comment_count } });
for (const path of [feed, search])
  for (const collect of [true, false]) {
    it("N P1-01 三批交错时提前停止不能恢复提交 " + path + collect, async (t) => {
      const h = makeHost(),
        gates = new Map(),
        started = new Map(),
        visited = [];
      for (const id of ["A", "B", "C"]) {
        gates.set(id, Promise.withResolvers());
        started.set(id, Promise.withResolvers());
      }
      const filterState = fakeFilter((id) => {
        visited.push(id);
        started.get(id)?.resolve();
        return gates.get(id)?.promise;
      });
      filterState.onlyShowFilteredVideo.value = true;
      const end = h.add("filter", { filterState }),
        stop = collect ? h.add("parseButton") : undefined;
      t.after(() => {
        for (const g of gates.values()) g.resolve();
        stop?.();
        end();
      });
      h.store.recordNetworkAweme(statsItem("X", 0));
      const first = h.respond({ aweme_list: [statsItem("X", 30), { aweme_id: "A" }] });
      await started.get("A").promise;
      const entries = [
        { aweme_id: "X", desc: "partial", statistics: { digg_count: 4 } },
        { aweme_id: "B" },
        { aweme_id: "Z" },
      ];
      const payload = path === feed ? { aweme_list: entries } : { data: [{ aweme_mix_info: { mix_items: entries } }] };
      const middle = h.respond(payload, path);
      await started.get("B").promise;
      const last = h.respond({ aweme_list: [{ ...statsItem("X", 0), desc: "latest" }, { aweme_id: "C" }] });
      await started.get("C").promise;
      // A 先提交，B 在 Z 前停止，C 在 B 的外层 await 恢复前提交。
      gates.get("A").resolve();
      await Promise.resolve();
      gates.get("C").resolve();
      gates.get("B").resolve();
      const [, body] = await Promise.all([first, middle, last]);
      assert.deepEqual(body, payload);
      assert.ok(!visited.includes("Z"));
      assert.deepEqual(filterState.hits, ["X", "A", "X", "C"]);
      assert.equal(h.store.getSummary("X").desc, "latest");
      for (const id of ["B", "Z"]) assert.equal(h.store.has(id), collect);
    });
  }

const descRule = (uuid, ruleValue) => ({
  uuid,
  enable: true,
  name: uuid,
  data: { scope: ["all"], ruleName: "desc", ruleValue, remarks: "" },
});
for (const replace of [false, true])
  for (const duplicate of [false, true])
    it("O P2-01 较新写入不能使缺省统计丢失 " + replace + " " + duplicate, async (t) => {
      const h = makeHost(),
        entered = Promise.withResolvers(),
        go = Promise.withResolvers();
      const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
      const base = new DouYinVideoFilterBase(),
        evaluate = base.evaluateAwemeWithPlan.bind(base);
      const rule = descRule("comments", ">10");
      rule.data.ruleName = "commentCount";
      const other = descRule("later", "return false;");
      other.data.isFunctionHandler = true;
      const filterState = {
        filterBase: base,
        onlyShowFilteredVideo: { value: false },
        getFilterRules: () => [rule, other],
      };
      t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...args) => {
        if (item.aweme_id === "A") {
          entered.resolve();
          await go.promise;
        }
        return evaluate(plan, item, ...args);
      });
      const stop = h.add("filter", { filterState });
      t.after(() => {
        go.resolve();
        stop();
      });
      const full = statsItem("X", 30),
        wait = { aweme_id: "A", desc: "wait" };
      h.store.recordNetworkAweme(full);
      const first = h.respond({
        aweme_list: [
          ...(duplicate ? [full] : []),
          wait,
          { aweme_id: "X", desc: "partial", statistics: { digg_count: 5 } },
        ],
      });
      await entered.promise;
      await h.respond({ aweme_detail: replace ? { ...full, desc: "latest" } : full }, detailPath);
      go.resolve();
      assert.deepEqual(await first, { aweme_list: [wait] });
      // ARCH-01 新详情替换文案，未提供的点赞依旧按字段补全。
      assert.equal(h.store.getStats("X").diggCount, 5);
      if (replace) assert.equal(h.store.getSummary("X").desc, "latest");
      assert.equal(h.store.getStats("X").commentCount, 30);
    });

for (const sameBatch of [true, false])
  it("O P2-02 纯统计按有效文案命中 " + sameBatch, async (t) => {
    const h = makeHost();
    const { DouYinVideoFilterState: state } = await runtime.load("/src/main/video/filter/DouYinVideoFilterState.ts");
    const { Panel } = await runtime.load("@components/setting/panel");
    const { DouYinVideoFilterSettingRegistry: keys } = await runtime.load(
      "/src/main/video/filter/DouYinVideoFilterSettingsRegistry.ts"
    );
    for (const item of Object.values(keys)) Panel.setDefaultValue(item.key, item.defaultValue);
    Panel.setValue(keys.onlyShowFilteredVideo.key, true);
    state.ensureDynamicValues();
    state.videoFilterRuleStorage.setAllRule([descRule("apple", "apple"), descRule("empty", "^$")]);
    const release = h.add("filter", { filterState: state });
    t.after(() => {
      release();
      state.destroyDynamicValues();
      Panel.setValue(keys.onlyShowFilteredVideo.key, false);
    });
    const full = { aweme_id: "X", desc: "apple" },
      patch = statsItem("X", 10);
    if (!sameBatch) await h.respond({ aweme_detail: full }, detailPath);
    const payload = { aweme_list: sameBatch ? [full, patch] : [patch] };
    assert.deepEqual(await h.respond(payload), payload);
    assert.equal(h.store.getHotEntry("X").awemeInfo.desc, "apple");
    assert.deepEqual(
      state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.get("X").map((r) => r.uuid),
      ["apple"]
    );
  });

it("O 边界2 完整响应迟到只补统计增量未写入的字段", async (t) => {
  const h = makeHost(),
    go = Promise.withResolvers(),
    stop = h.add("parseButton");
  t.after(() => {
    go.resolve();
    stop();
  });
  const full = { aweme_id: "X", desc: "full", statistics: { comment_count: 30, digg_count: 1, share_count: 5 } };
  const first = h.respond({ aweme_detail: full }, detailPath, () => go.promise);
  await h.respond({
    aweme_list: [
      { aweme_id: "X", statistics: { digg_count: 20 } },
      { aweme_id: "X", statistics: { share_count: 0 } },
    ],
  });
  go.resolve();
  await first;
  const saved = h.store.getHotEntry("X");
  assert.equal(saved.awemeInfo.desc, "full");
  assert.equal(saved.transformAwemeInfo.commentCount, 30);
  assert.equal(saved.transformAwemeInfo.diggCount, 20);
  assert.equal(saved.transformAwemeInfo.shareCount, 0);
});
it("O 边界2 完整清空和淘汰均不可被旧响应复活", async () => {
  for (const evict of [false, true]) {
    const h = makeHost(),
      go = Promise.withResolvers(),
      stop = h.add("parseButton");
    try {
      const first = h.respond(
        { aweme_detail: { aweme_id: "X", desc: "full", video: { duration: 43 } } },
        detailPath,
        () => go.promise
      );
      if (!evict) await h.respond({ aweme_detail: { aweme_id: "X", desc: "clear" } }, detailPath);
      await h.respond({ aweme_list: [statsItem("X", 0)] });
      if (evict) h.store.trim(0, 0);
      go.resolve();
      await first;
      assert.equal(h.store.getRawSnapshot("X")?.desc, evict ? undefined : "clear");
      assert.equal(h.store.getRawSnapshot("X")?.video, undefined);
    } finally {
      go.resolve();
      stop();
    }
  }
});
it("P P2-04 前序挂起时最后释放应停止跟踪，重挂不积累旧事务", async () => {
  const h = makeHost(),
    go = Promise.withResolvers(),
    blocked = [];
  for (let i = 0; i < 4; i++) {
    const stop = h.add("parseButton");
    blocked.push(h.respond({ aweme_list: [{ aweme_id: "old" + i }] }, feed, () => go.promise));
    stop();
  }
  const release = h.add("counts");
  try {
    for (let i = 0; i < 20; i++)
      await h.respond({ aweme_list: awemes(Array.from({ length: 100 }, (_, j) => "id" + (i * 100 + j))) });
    assert.equal(h.store.coldSize, 500);
    assert.equal(h.store.pending.size, 0);
  } finally {
    go.resolve();
    await Promise.all(blocked);
    release();
  }
  assert.ok(!h.store.has("old0"));
});
it("O P2-02 等待时依赖的文案被较早响应替换，禁止把过期命中绑定到新文案", async (t) => {
  const h = makeHost(),
    old = Promise.withResolvers(),
    entered = Promise.withResolvers(),
    resume = Promise.withResolvers();
  h.store.recordNetworkAweme({ aweme_id: "X", desc: "apple" });
  const filterState = fakeFilter((id) => {
    if (id === "B") {
      entered.resolve();
      return resume.promise;
    }
  });
  filterState.onlyShowFilteredVideo.value = true;
  const end = h.add("filter", { filterState }),
    stop = h.add("parseButton");
  t.after(() => {
    old.resolve();
    resume.resolve();
    end();
    stop();
  });
  const first = h.respond({ aweme_detail: { aweme_id: "X", desc: "other" } }, detailPath, () => old.promise);
  const second = h.respond({ aweme_list: [statsItem("X", 17), { aweme_id: "B" }] });
  await entered.promise;
  old.resolve();
  await first;
  filterState.hits.length = 0;
  resume.resolve();
  await second;
  assert.deepEqual(filterState.hits, []);
  assert.equal(h.store.getSummary("X").desc, "other");
  assert.equal(h.store.getStats("X").commentCount, 17);
});
it("O 边界2 已完全被新统计覆盖的迟到增量不能取消新快照命中", async () => {
  const h = makeHost(),
    go = Promise.withResolvers(),
    stop = h.add("parseButton");
  try {
    const old = h.respond({ aweme_detail: statsItem("X", 10) }, detailPath, () => go.promise);
    await h.respond({ aweme_detail: statsItem("X", 0) }, detailPath);
    const snapshot = h.store.getHotSnapshot("X");
    go.resolve();
    await old;
    assert.equal(h.store.getHotSnapshot("X"), snapshot);
  } finally {
    go.resolve();
    stop();
  }
});

for (const finishFirst of ["full", "patch"])
  it("O 边界2 仅过滤器也保留最新统计 " + finishFirst, async (t) => {
    const h = makeHost(),
      a = Promise.withResolvers(),
      b = Promise.withResolvers(),
      entered = Promise.withResolvers();
    const filterState = fakeFilter((id) => {
      if (id === "Y") {
        entered.resolve();
        return b.promise;
      }
    });
    filterState.onlyShowFilteredVideo.value = true;
    const stop = h.add("filter", { filterState });
    t.after(() => {
      a.resolve();
      b.resolve();
      stop();
    });
    const full = h.respond(
      { aweme_detail: { aweme_id: "X", desc: "apple", statistics: { comment_count: 30, digg_count: 1 } } },
      detailPath,
      () => a.promise
    );
    const patch = { aweme_list: [{ aweme_id: "X", statistics: { digg_count: 20 } }, { aweme_id: "Y" }] };
    const update = h.respond(patch);
    await entered.promise;
    if (finishFirst === "full") {
      a.resolve();
      await full;
      filterState.hits.length = 0;
      b.resolve();
      assert.deepEqual(await update, patch);
      assert.deepEqual(filterState.hits, []);
    } else {
      b.resolve();
      await update;
      a.resolve();
      await full;
    }
    assert.equal(h.store.getSummary("X").desc, "apple");
    assert.equal(h.store.getStats("X").diggCount, 20);
    assert.equal(h.store.getStats("X").commentCount, 30);
  });
it("O 边界2 淘汰后同 ID 再入场不能恢复旧媒体", async () => {
  const h = makeHost(),
    go = Promise.withResolvers(),
    stop = h.add("parseButton");
  try {
    const first = h.respond(
      { aweme_detail: { aweme_id: "X", desc: "old", video: { duration: 43 } } },
      detailPath,
      () => go.promise
    );
    await h.respond({ aweme_list: [statsItem("X", 10)] });
    await h.respond({ aweme_list: awemes(Array.from({ length: 501 }, (_, i) => "other" + i)) });
    assert.ok(!h.store.has("X"));
    await h.respond({ aweme_list: [statsItem("X", 20)] });
    go.resolve();
    await first;
    assert.equal(h.store.getStats("X").commentCount, 20);
    assert.equal(h.store.getRawSnapshot("X").video, undefined);
  } finally {
    go.resolve();
    stop();
  }
});
it("O P2-02 纯增量仍能读取冷层已有文案，不伪造已淘汰媒体", async (t) => {
  const h = makeHost(),
    { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
  h.store.recordNetworkAweme({ aweme_id: "X", desc: "apple", video: { duration: 43 } });
  h.store.trim(500, 0);
  const filterState = {
    filterBase: new DouYinVideoFilterBase(),
    onlyShowFilteredVideo: { value: false },
    getFilterRules: () => [descRule("apple", "apple")],
  };
  const stop = h.add("filter", { filterState });
  t.after(stop);
  assert.deepEqual(await h.respond({ aweme_list: [statsItem("X", 10)] }), { aweme_list: [] });
  assert.equal(h.store.getResources("X"), undefined);
});
it("O P2-02 求值后基准被淘汰时不发布失去文案的命中", async (t) => {
  const h = makeHost(),
    filterState = fakeFilter((id) => {
      if (id === "Y") h.store.trim(0, 0);
    });
  h.store.recordNetworkAweme({ aweme_id: "X", desc: "apple" });
  filterState.onlyShowFilteredVideo.value = true;
  const stop = h.add("filter", { filterState });
  t.after(stop);
  await h.respond({ aweme_list: [statsItem("X", 10), { aweme_id: "Y" }] });
  assert.deepEqual(filterState.hits, []);
});
it("P P2-04 最后一个消费者离开立即释放已积累的冲突记录", async () => {
  const h = makeHost(),
    go = Promise.withResolvers();
  const stop = h.add("parseButton"),
    end = h.add("counts");
  const pending = h.respond({ aweme_list: awemes(["old"]) }, feed, () => go.promise);
  try {
    const [transaction] = h.store.pending;
    stop();
    await h.respond({ aweme_list: awemes(["X", "Y"]) });
    assert.equal(transaction.superseded.size, 2);
    end();
    assert.equal(transaction.superseded.size, 0);
  } finally {
    end();
    go.resolve();
    await pending;
  }
  assert.equal(h.store.has("old"), false);
});

for (const order of ["before", "after", "third", "repeat", "repeatHit", "evict"]) {
  it("V P1-01 较新写入不得恢复已过期的文案判断 " + order, async (t) => {
    const h = makeHost(),
      go = Promise.withResolvers(),
      entered = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const base = new DouYinVideoFilterBase(),
      evaluate = base.evaluateAwemeWithPlan.bind(base);
    const asyncRule = descRule("wait", "return false;");
    asyncRule.data.isFunctionHandler = true;
    const count = descRule("count", ">10");
    count.data.ruleName = "commentCount";
    const state = {
      filterBase: base,
      onlyShowFilteredVideo: { value: false },
      getFilterRules: () => [
        ...(order.startsWith("repeat") || order === "evict" ? [count] : []),
        descRule("apple", "apple"),
        asyncRule,
      ],
    };
    t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...args) => {
      if (item.aweme_id === "Y") {
        entered.resolve();
        await resume.promise;
      }
      return evaluate(plan, item, ...args);
    });
    const stop = h.add("filter", { filterState: state });
    t.after(() => {
      go.resolve();
      resume.resolve();
      stop();
    });
    h.store.recordNetworkAweme({ aweme_id: "X", desc: "apple", statistics: { comment_count: 30 } });
    const replace = () => h.respond({ aweme_detail: { aweme_id: "X", desc: "other" } }, detailPath, () => go.promise);
    const earlier = order === "before" || order === "third" ? replace() : undefined;
    const payload = {
      aweme_list: [
        order === "evict" ? { aweme_id: "X", desc: "new" } : statsItem("X", 17),
        { aweme_id: "Y", desc: "Y" },
      ],
    };
    if (order.startsWith("repeat")) payload.aweme_list.push(statsItem("X", order === "repeatHit" ? 18 : 0));
    const pending = h.respond(payload);
    await entered.promise;
    go.resolve();
    if (order === "evict") {
      await h.respond({ aweme_list: awemes(Array.from({ length: 501 }, (_, i) => String(i))) });
      assert.equal(h.store.has("X"), false);
      resume.resolve();
      assert.deepEqual(await pending, payload);
      assert.equal(h.store.getSummary("X").desc, "new");
      assert.equal(h.store.getStats("X").commentCount, undefined);
      return;
    }
    await (earlier ?? replace());
    if (order === "third")
      await h.respond({ aweme_detail: { aweme_id: "X", statistics: { digg_count: 20 } } }, detailPath);
    resume.resolve();
    assert.deepEqual(await pending, order === "repeatHit" ? { aweme_list: [payload.aweme_list[1]] } : payload);
    if (order === "repeatHit") assert.equal(h.store.getStats("X").commentCount, 18);
    assert.equal(h.store.getSummary("X").desc, "other");
    if (order === "third") assert.equal(h.store.getStats("X").diggCount, 20);
  });
}

it("X P2-01 纯统计在冷热层均使用图文与文案组合条件，重复增量不恢复媒体", async (t) => {
  const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
  const rule = descRule("photo", "true");
  rule.data.ruleName = "isPicture";
  rule.dynamicData = [{ ruleName: "desc", ruleValue: "apple", remarks: "" }];
  const h = makeHost(),
    stop = h.add("filter", { filterState: { filterBase: new DouYinVideoFilterBase(), getFilterRules: () => [rule] } });
  t.after(stop);
  await h.respond({ aweme_detail: { aweme_id: "X", desc: "apple", aweme_type: 68 } }, detailPath);
  const batch = { aweme_list: [statsItem("X", 10), statsItem("X", 11)] };
  assert.deepEqual(await h.respond(batch), { aweme_list: [] });
  await h.respond({ aweme_list: awemes(Array.from({ length: 65 }, (_, i) => String(i))) });
  assert.equal(h.store.getColdRecord("X").isPicture, true);
  assert.equal(h.store.hasHot("X"), false);
  assert.deepEqual(await h.respond(batch), { aweme_list: [] });
  assert.equal(h.store.getResources("X"), undefined);
});

for (const mode of ["counts", "parseButton"])
  for (const order of ["012", "021", "102", "120", "201", "210"])
    it("X ARCH-01 逐字段统计不受内容替换和完成顺序影响 " + mode + " " + order, async (t) => {
      const h = makeHost(),
        stop = h.add(mode);
      t.after(stop);
      const data = [
        {
          aweme_id: "X",
          desc: "apple",
          statistics: { comment_count: 30, digg_count: 1, collect_count: 10 },
          video: { duration: 50 },
        },
        { aweme_id: "X", desc: "pear", statistics: { share_count: 7, collect_count: 0 } },
        { aweme_id: "X", statistics: { digg_count: 20 } },
      ];
      const gates = data.map(() => Promise.withResolvers());
      const pending = data.map((item, i) => h.respond({ aweme_detail: item }, detailPath, () => gates[i].promise));
      for (const i of order) {
        gates[i].resolve();
        await pending[i];
      }
      const x = h.store.getSummary("X");
      assert.equal(x.desc, "pear");
      assert.deepEqual(x.statsProjection, { commentCount: 30, diggCount: 20, shareCount: 7, collectCount: 0 });
      assert.equal(h.store.getRawSnapshot("X")?.video, undefined);
      const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
      const rule = descRule("comments", ">10");
      rule.data.ruleName = "commentCount";
      t.after(
        h.add("filter", { filterState: { filterBase: new DouYinVideoFilterBase(), getFilterRules: () => [rule] } })
      );
      assert.deepEqual(await h.respond({ aweme_list: [{ aweme_id: "X", statistics: { digg_count: 21 } }] }), {
        aweme_list: [],
      });
    });

it("AA P3-01 迟到补全只更新留存层，不能重建已淘汰的冷记录", async (t) => {
  const h = makeHost(),
    stop = h.add("counts"),
    parse = h.add("parseButton");
  t.after(stop);
  await h.respond({ aweme_list: [{ aweme_id: "X", desc: "old" }] });
  parse();
  await h.respond({ aweme_list: awemes(Array.from({ length: 500 }, (_, i) => String(i))) });
  assert.equal(h.store.hasHot("X"), true);
  assert.equal(h.store.getColdRecord("X"), undefined);
  const gate = Promise.withResolvers();
  const pending = h.respond({ aweme_detail: { aweme_id: "X", desc: "new" } }, detailPath, () => gate.promise);
  await h.respond({ aweme_list: [statsItem("X", 20)] });
  gate.resolve();
  await pending;
  assert.equal(h.store.getHotEntry("X").awemeInfo.desc, "new");
  assert.equal(h.store.getStats("X").commentCount, 20);
  assert.equal(h.store.coldSize, 500);
  assert.equal(h.store.getColdRecord("X"), undefined);
  assert.ok(h.store.getColdRecord("0"));
});

it("AB ARCH-02 上游等待超出留存容量时整批放弃发布，后续批次正常", async (t) => {
  const h = makeHost(),
    end = h.add("counts"),
    gate = Promise.withResolvers();
  t.after(() => {
    gate.resolve();
    end();
  });
  const data = { aweme_list: awemes(["0", "old"]) };
  const pending = h.respond(data, feed, () => gate.promise);
  const [txn] = h.store.pending;
  for (let i = 0; i < 40; i++)
    await h.respond({ aweme_list: awemes(Array.from({ length: 50 }, (_, j) => String(i * 50 + j))) });
  assert.equal(h.store.coldSize, 500);
  assert.equal(txn.superseded.size, 0);
  assert.equal(h.store.pending.size, 0);
  const state = fakeFilter();
  t.after(h.add("filter", { filterState: state }));
  gate.resolve();
  assert.deepEqual(await pending, data);
  assert.ok(!h.store.has("0") && !h.store.has("old"));
  assert.deepEqual(await h.respond({ aweme_list: awemes(["fresh"]) }), { aweme_list: [] });
  assert.deepEqual(state.dislikes, ["fresh"]);
});
it("AB ARCH-02 已知批次只跟踪相关 ID，不能因无关大批写入丢失 Y", async (t) => {
  const h = makeHost(),
    entered = Promise.withResolvers(),
    gate = Promise.withResolvers();
  const state = fakeFilter((id) => {
    if (id === "Y") {
      entered.resolve();
      return gate.promise;
    }
  });
  const stop = h.add("filter", { filterState: state, responseBudgetMs: 0 });
  t.after(() => {
    gate.resolve();
    stop();
  });
  const pending = h.respond({ aweme_list: awemes(["X", "Y"]) });
  await entered.promise;
  const [txn] = h.store.pending;
  await h.respond({ aweme_list: awemes(["X", ...Array.from({ length: 510 }, (_, i) => String(i))]) });
  assert.deepEqual([...txn.superseded.keys()].slice(0, 3), ["X"]);
  gate.resolve();
  assert.deepEqual(await pending, { aweme_list: [] });
  assert.ok(h.store.has("Y") && !h.store.has("X"));
});

it("X P2-01 冷层的六种已知类型均参与规则判断", async (t) => {
  const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
  const h = makeHost();
  const traits = {
    isPicture: { aweme_type: 68 },
    isLive: { cell_room: {} },
    isAds: { is_ads: true },
    isMixInfo: { mix_info: { mix_name: "m" } },
    isSeriesInfo: { series_info: { series_name: "s", series_content_types: [] } },
    isProduct: { entertainment_product_info: { buy_schema: "p" } },
  };
  const rules = Object.keys(traits).map((field) => {
    const rule = descRule(field, "true");
    rule.data.ruleName = field;
    return rule;
  });
  t.after(h.add("filter", { filterState: { filterBase: new DouYinVideoFilterBase(), getFilterRules: () => rules } }));
  const entries = Object.entries(traits).map(([aweme_id, raw]) => ({ aweme_id, ...raw }));
  await h.respond({ aweme_list: [...entries, { aweme_id: "plain", desc: "normal" }] });
  h.store.trim(500, 0);
  const plain = statsItem("plain", 10);
  assert.deepEqual(await h.respond({ aweme_list: [...entries.map((row) => statsItem(row.aweme_id, 10)), plain] }), {
    aweme_list: [plain],
  });
  assert.equal(h.store.hotSize, 0);
});
it("AB ARCH-02 多个上游共用跟踪容量，淘汰最早等待者，保留较新者的正常处理", async (t) => {
  const h = makeHost(),
    stop = h.add("counts"),
    gates = [Promise.withResolvers(), Promise.withResolvers()];
  t.after(() => {
    for (const gate of gates) gate.resolve();
    stop();
  });
  const tasks = gates.map((gate, i) => h.respond({ aweme_list: awemes(["pending" + i]) }, feed, () => gate.promise));
  await h.respond({ aweme_list: awemes(Array.from({ length: 300 }, (_, i) => String(i))) });
  assert.equal(h.store.pending.size, 1);
  for (const gate of gates) gate.resolve();
  await Promise.all(tasks);
  assert.equal(h.store.has("pending0"), false);
  assert.equal(h.store.has("pending1"), true);
  assert.equal(h.store.pending.size, 0);
});

it("AB ARCH-02 卡片解析中途超时仍保留上游等待期间尾部的写入冲突", async (t) => {
  const { utils } = await runtime.load("/src/env.ts");
  let clock = 0;
  const parse = utils.toJSON.bind(utils);
  t.mock.method(performance, "now", () => clock);
  t.mock.method(utils, "toJSON", (...args) => {
    const item = parse(...args);
    if (item?.aweme_id) clock += 12;
    return item;
  });
  const h = makeHost(),
    gate = Promise.withResolvers();
  t.after(h.add("downloader"));
  t.after(h.add("filter", { filterState: fakeFilter(), responseBudgetMs: 10 }));
  const data = { cards: ["other", "X"].map((aweme_id) => ({ aweme: JSON.stringify({ aweme_id, desc: "old" }) })) };
  const pending = h.respond(data, "/aweme/v1/web/module/feed/", () => gate.promise);
  await h.respond({ aweme_detail: { aweme_id: "X", desc: "latest" } }, detailPath);
  gate.resolve();
  assert.deepEqual(await pending, data);
  assert.equal(h.store.getSummary("X").desc, "latest");
  assert.ok(h.store.has("other"));
});

it("X P2-01 规则持有的冷层输入不能修改留存记录，也不能跟随后续计数变化", async (t) => {
  const { coldRuleFlags } = await runtime.load("/src/main/video/filter/AwemeInfoTransformer.ts");
  const h = makeHost();
  t.after(h.add("counts"));
  await h.respond({
    aweme_list: [{ aweme_id: "X", aweme_type: 68, desc: "apple", statistics: { comment_count: 10 } }],
  });
  let retained;
  h.store.processResponse((tx) => {
    const input = h.store.getRuleInput(statsItem("X", 15), tx);
    retained = input[coldRuleFlags];
  }, new AbortController().signal);
  assert.equal(retained.isPicture, true);
  const before = structuredClone(retained);
  Reflect.set(retained, "isPicture", false);
  if (retained.statsProjection) Reflect.set(retained.statsProjection, "commentCount", 999);
  assert.equal(h.store.getSummary("X").isPicture, true);
  assert.equal(h.store.getStats("X").commentCount, 10);
  await h.respond({ aweme_list: [statsItem("X", 20)] });
  assert.equal(h.store.getStats("X").commentCount, 20);
  assert.deepEqual(retained, before);
});

for (const change of [
  "earlier",
  "later",
  "reverse",
  "like",
  "share",
  "inherited",
  "hot-evict",
  "raw-evict",
  "cold-evict",
]) {
  const custom = ["earlier", "later", "reverse", "raw-evict"].includes(change);
  const inherited = change === "inherited" || change === "cold-evict";
  it("AE " + (custom ? "P1-01 自定义规则的原始播放量过期 " : "P2-01 仅跟踪实际读取的计数 ") + change, async (t) => {
    const h = makeHost(),
      go = Promise.withResolvers(),
      entered = Promise.withResolvers(),
      upstream = Promise.withResolvers();
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const base = new DouYinVideoFilterBase(),
      ev = base.evaluateAwemeWithPlan.bind(base);
    const plays = descRule("plays", "return data.awemeInfo.statistics?.play_count > 10;");
    plays.data.isFunctionHandler = true;
    const comments = descRule("popular", ">10");
    comments.data.ruleName = "commentCount";
    const hits = [];
    const state = {
      filterBase: base,
      onlyShowFilteredVideo: { value: change === "reverse" },
      getFilterRules: () => (custom ? [plays] : [comments, plays]),
      recordOnlyShowFilteredRule: (id, rule) => {
        if (rule) hits.push(id);
      },
    };
    t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...args) => {
      if (item.aweme_id === "Y") {
        entered.resolve();
        await go.promise;
      }
      return ev(plan, item, ...args);
    });
    const stop = h.add("filter", { filterState: state });
    t.after(() => {
      upstream.resolve();
      go.resolve();
      stop();
    });
    h.store.recordNetworkAweme({ aweme_id: "X", desc: "apple", statistics: { play_count: 30, comment_count: 17 } });
    const update = custom
      ? { play_count: 0 }
      : change === "like"
        ? { digg_count: 99 }
        : change === "share"
          ? { share_count: 0 }
          : { comment_count: 0 };
    const detail = () =>
      h.respond({ aweme_detail: { aweme_id: "X", statistics: update } }, detailPath, () => upstream.promise);
    const early = change === "earlier" || change === "reverse" ? detail() : undefined;
    const wait = { aweme_id: "Y", desc: "wait" };
    const batch = {
      aweme_list: [
        { aweme_id: "X", statistics: custom || inherited ? { digg_count: 1 } : { comment_count: 17 } },
        wait,
        statsItem("Z", 40),
      ],
    };
    const pending = h.respond(batch);
    await entered.promise;
    upstream.resolve();
    if (change === "hot-evict") {
      await h.respond({
        aweme_list: [
          { aweme_id: "X", statistics: { digg_count: 99 } },
          ...awemes(Array.from({ length: 64 }, (_, i) => "i" + i)),
        ],
      });
      assert.equal(h.store.hasHot("X"), false);
      assert.equal(h.store.getStats("X").commentCount, 17);
    } else if (change === "raw-evict" || change === "cold-evict") h.store.trim(change === "raw-evict" ? 500 : 0, 0);
    else await (early ?? detail());
    go.resolve();
    const result = await pending;
    assert.deepEqual(result, custom || inherited ? batch : { aweme_list: [wait] });
    assert.deepEqual(hits, []);
    if (change.endsWith("-evict")) return;
    if (custom)
      assert.deepEqual(h.store.getRawSnapshot("X").statistics, { play_count: 0, comment_count: 17, digg_count: 1 });
    else if (change === "inherited") assert.equal(h.store.getStats("X").commentCount, 0);
    else
      assert.equal(h.store.getStats("X")[change === "like" ? "diggCount" : "shareCount"], change === "like" ? 99 : 0);
  });
}

for (const n of [63, 64, 65, 501])
  it("AF P2-02 在途详情补全仅留存层 " + n, async (t) => {
    const h = makeHost(),
      go = Promise.withResolvers(),
      release = h.add("parseButton");
    t.after(() => {
      go.resolve();
      release();
    });
    const earlier = h.respond(
      { aweme_detail: { aweme_id: "X", desc: "apple", statistics: { comment_count: 30 }, aweme_type: 68 } },
      detailPath,
      () => go.promise
    );
    await h.respond({
      aweme_list: [
        { aweme_id: "X", statistics: { digg_count: 20 } },
        ...awemes(Array.from({ length: n }, (_, i) => "i" + i)),
      ],
    });
    const order = [...h.store.coldCache.keys()];
    go.resolve();
    await earlier;
    assert.deepEqual([...h.store.coldCache.keys()], order);
    assert.equal(h.store.hasHot("X"), n < 64);
    if (n === 501) {
      assert.equal(h.store.has("X"), false);
      return;
    }
    assert.equal(h.store.getSummary("X").desc, "apple");
    assert.equal(h.store.getStats("X").commentCount, 30);
    assert.equal(h.store.getStats("X").diggCount, 20);
    if (n >= 64) assert.equal(h.store.getResources("X"), undefined);
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const rule = descRule("c", ">10");
    rule.data.ruleName = "commentCount";
    t.after(
      h.add("filter", { filterState: { filterBase: new DouYinVideoFilterBase(), getFilterRules: () => [rule] } })
    );
    assert.deepEqual(await h.respond({ aweme_list: [{ aweme_id: "X", statistics: { digg_count: 21 } }] }), {
      aweme_list: [],
    });
  });

it("AI P3-01 桌面等待者完成后立即应用移动容量", async () => {
  const width = window.innerWidth,
    h = makeHost(),
    gates = Array.from({ length: 4 }, () => Promise.withResolvers()),
    stop = h.add("counts");
  const tasks = gates.map((gate, i) => {
    window.innerWidth = i ? 768 : 1280;
    return h.respond({ aweme_list: [] }, feed, () => gate.promise);
  });
  try {
    await h.respond({ aweme_list: awemes(Array.from({ length: 125 }, (_, i) => String(i))) });
    assert.equal(h.store.waitingConflicts, 500);
    gates[0].resolve();
    await tasks[0];
    assert.equal(h.store.waitingConflicts, 250);
    assert.equal(h.store.waiting.size, 2);
    const error = new Error("upstream");
    gates[1].reject(error);
    await assert.rejects(tasks[1], (e) => e === error);
  } finally {
    stop();
    gates.forEach((g) => g.resolve());
    await Promise.allSettled(tasks);
    window.innerWidth = width;
  }
  assert.equal(h.store.waitingConflicts, 0);
});

it("AI ARCH-01 上游未结束时已撤销的响应及仓库可回收", async () => {
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  execFileSync(process.execPath, ["--expose-gc", fileURLToPath(new URL("./helpers/aweme-gc.mjs", import.meta.url))], {
    stdio: "pipe",
  });
});

for (const [field, evicted] of [
  ["desc", "hot"],
  ["width", "hot"],
  ["width", "cold"],
])
  it("AE P2-01 单层淘汰只使已失去的读取失效 " + field + " " + evicted, async (t) => {
    const h = makeHost();
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const base = new DouYinVideoFilterBase(),
      evaluate = base.evaluateAwemeWithPlan.bind(base);
    const first = descRule("first", field === "desc" ? "apple" : ">100");
    first.data.ruleName = field;
    const fallback = descRule("other", "return false;");
    fallback.data.isFunctionHandler = true;
    h.store.recordNetworkAweme({ aweme_id: "X", desc: "apple", video: { width: 150 } });
    t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...rest) => {
      if (item.aweme_id === "Y") {
        if (evicted === "hot") h.store.trim(500, 0);
        else {
          h.store.recordNetworkAweme({ aweme_id: "other" }, { recordMode: "cold" });
          h.store.trim(1, 1);
        }
        assert.equal(h.store.hasHot("X"), evicted !== "hot");
        assert.equal(!!h.store.getColdRecord("X"), evicted !== "cold");
      }
      return evaluate(plan, item, ...rest);
    });
    t.after(h.add("filter", { filterState: { filterBase: base, getFilterRules: () => [first, fallback] } }));
    const y = { aweme_id: "Y", desc: "pear" };
    const batch = { aweme_list: [statsItem("X", 17), y] };
    assert.deepEqual(await h.respond(batch), field === "width" && evicted === "hot" ? batch : { aweme_list: [y] });
  });

for (const only of [true, false])
  for (const fire of [249.6, 250])
    for (const collect of [false, true])
      it("AL P1-01 " + collect + " 响应预算到期 " + fire + " reverse " + only, async (t) => {
        const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
        const h = makeHost(),
          base = new DouYinVideoFilterBase();
        let clock = 0;
        const seen = [],
          timers = [];
        const name = "f-" + only + fire;
        const a = {
          uuid: "always",
          name: "always",
          enable: true,
          data: { scope: ["all"], ruleName: "desc", ruleValue: "hit", remarks: "" },
        };
        const b = {
          uuid: name,
          name,
          enable: true,
          data: {
            scope: ["all"],
            ruleName: "desc",
            ruleValue: "return new Promise(()=>{});",
            isFunctionHandler: true,
            remarks: "",
          },
        };
        const st = {
          filterBase: base,
          onlyShowFilteredVideo: { value: only },
          recordOnlyShowFilteredRule: (id, r) => seen.push([id, r?.uuid ?? null]),
          getFilterRules: () => {
            clock = 0.6;
            return [a, b];
          },
        };
        t.after(h.add("filter", { filterState: st }));
        if (collect) t.after(h.add("parseButton"));
        const original = globalThis.setTimeout;
        t.mock.method(performance, "now", () => clock);
        t.mock.method(globalThis, "setTimeout", (cb, ms, ...args) => {
          if (ms > 248 && ms <= 250) {
            timers.push(ms);
            return original(() => {
              clock = fire;
              cb(...args);
            }, 0);
          }
          return original(cb, ms, ...args);
        });
        const data = {
          aweme_list: [
            { aweme_id: "X", desc: "hit" },
            { aweme_id: "Y", desc: "wait" },
          ],
        };
        const r = await h.respond(data);
        assert.equal(timers.length, 1);
        assert.deepEqual(r, data);
        assert.deepEqual(seen, []);
        assert.deepEqual(h.store.getHotIds(), collect ? ["X", "Y"] : []);
      });
it("AM P2-02 挂起函数在取消与超时后不保留输入、引擎或仓库", async () => {
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  execFileSync(process.execPath, ["--expose-gc", fileURLToPath(new URL("./helpers/rule-gc.mjs", import.meta.url))]);
});

for (const tier of ["hot", "cold"])
  for (const shape of ["patch", "full", "container"])
    for (const reverse of [false, true])
      it("AU P2-06 有效统计与原始空值独立按到达顺序合并 " + [tier, shape, reverse], async (t) => {
        const h = makeHost(),
          gate = Promise.withResolvers();
        t.after(h.add(tier === "hot" ? "parseButton" : "counts"));
        const old = { aweme_id: "X", ...(shape === "patch" ? { desc: "old" } : {}), statistics: { comment_count: 15 } };
        const latest = {
          aweme_id: "X",
          ...(shape === "patch" ? {} : { desc: "new" }),
          statistics: shape === "container" ? null : { comment_count: null },
        };
        const earlier = h.respond({ aweme_detail: old }, detailPath, () => gate.promise);
        if (!reverse) {
          gate.resolve();
          await earlier;
        }
        await h.respond({ aweme_detail: latest }, detailPath);
        gate.resolve();
        await earlier;
        const expected = latest.statistics;
        assert.equal(h.store.hasHot("X"), tier === "hot");
        assert.equal(h.store.getStats("X").commentCount, 15);
        if (tier === "hot") assert.deepEqual(h.store.getHotEntry("X").awemeInfo.statistics, expected);
        const { coldNetworkFields } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
        assert.deepEqual(coldNetworkFields(h.store.getColdRecord("X"), h.store.getSnapshot("X")).statistics, expected);
      });
for (const timing of ["early", "late"])
  for (const kind of ["raw", "effective", "local"])
    it("AU P2-06 相同数值下原文变化使旧判断失效 " + timing + " " + kind, async (t) => {
      const h = makeHost(),
        gate = Promise.withResolvers(),
        ready = Promise.withResolvers(),
        upstream = Promise.withResolvers();
      const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
      const base = new DouYinVideoFilterBase(),
        ev = base.evaluateAwemeWithPlan.bind(base);
      const raw = descRule("raw", "return data.awemeInfo.statistics?.comment_count===15;");
      raw.data.isFunctionHandler = true;
      const numeric = descRule("count", ">10");
      numeric.data.ruleName = "commentCount";
      const state = {
        filterBase: base,
        getFilterRules: () => (kind === "effective" ? [numeric, raw] : [raw]),
        onlyShowFilteredVideo: { value: false },
      };
      t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...args) => {
        const result = await ev(plan, item, ...args);
        if (item.aweme_id === "X" && item.statistics?.digg_count === 1) {
          ready.resolve();
          await gate.promise;
        }
        return result;
      });
      t.after(h.add("filter", { filterState: state, responseBudgetMs: 0 }));
      t.after(h.add("parseButton"));
      h.store.recordNetworkAweme({ aweme_id: "X", desc: "orange", statistics: { comment_count: 15 } });
      const update = () =>
        h.respond(
          { aweme_detail: { aweme_id: "X", statistics: { comment_count: null } } },
          detailPath,
          () => upstream.promise
        );
      const early = timing === "early" ? update() : undefined;
      const data = {
        aweme_list: [
          { aweme_id: "X", statistics: { digg_count: 1, ...(kind === "local" ? { comment_count: 15 } : {}) } },
        ],
      };
      const pending = h.respond(data);
      await ready.promise;
      upstream.resolve();
      await (early ?? update());
      gate.resolve();
      assert.deepEqual(await pending, kind === "raw" ? data : { aweme_list: [] });
    });

for (const tier of ["hot", "cold"])
  for (const newer of ["other", "zero"])
    it("AU P2-06 迟到的空值增量与较新独立字段 " + tier + " " + newer, async (t) => {
      const h = makeHost(),
        gate = Promise.withResolvers();
      t.after(h.add(tier === "hot" ? "parseButton" : "counts"));
      await h.respond({ aweme_detail: { aweme_id: "X", desc: "a", statistics: { comment_count: 15 } } }, detailPath);
      const early = h.respond(
        { aweme_detail: { aweme_id: "X", statistics: { comment_count: null } } },
        detailPath,
        () => gate.promise
      );
      await h.respond(
        {
          aweme_detail: {
            aweme_id: "X",
            statistics: { digg_count: 7, ...(newer === "zero" ? { comment_count: 0 } : {}) },
          },
        },
        detailPath
      );
      gate.resolve();
      await early;
      const { coldNetworkFields } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
      const expected = { comment_count: newer === "zero" ? 0 : null, digg_count: 7 };
      assert.equal(h.store.getStats("X").commentCount, newer === "zero" ? 0 : 15);
      assert.deepEqual(coldNetworkFields(h.store.getColdRecord("X"), h.store.getSnapshot("X")).statistics, expected);
      if (tier === "hot") assert.deepEqual(h.store.getHotEntry("X").awemeInfo.statistics, expected);
    });

for (const tier of ["cold", "hot"])
  for (const rev of [false, true])
    it((tier === "hot" ? "AY P2-01" : "AY P2-02") + " 详情增量后推荐响应 " + tier + " reverse=" + rev, async (t) => {
      const h = makeHost(),
        gate = Promise.withResolvers(),
        path = "/aweme/v1/web/aweme/detail/";
      const detail = (raw, hook) => h.respond({ aweme_detail: { aweme_id: "X", ...raw } }, path, hook);
      t.after(h.add(tier === "hot" ? "parseButton" : "counts"));
      if (tier === "hot") await detail({ desc: "a" });
      const older = detail(tier === "hot" ? { statistics: { play_count: 30 } } : { desc: "a" }, () => gate.promise);
      if (!rev) {
        gate.resolve();
        await older;
      }
      await detail({ statistics: { play_count: tier === "hot" ? null : 30 } });
      gate.resolve();
      await older;
      if (tier === "cold") {
        assert.equal(h.store.getSnapshot("X").incompleteRaw, true);
        return;
      }
      const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
      const rule = {
        uuid: "check",
        name: "check",
        enable: true,
        data: {
          scope: ["all"],
          ruleName: "desc",
          isFunctionHandler: true,
          remarks: "",
          ruleValue: "return data.awemeInfo.statistics?.play_count>10;",
        },
      };
      t.after(
        h.add("filter", {
          filterState: {
            filterBase: new DouYinVideoFilterBase(),
            getFilterRules: () => [rule],
            onlyShowFilteredVideo: { value: false },
          },
        })
      );
      const results = await h.respond({ aweme_list: [{ aweme_id: "X", statistics: { digg_count: 1 } }] });
      assert.deepEqual(
        { stats: h.store.getRawSnapshot("X").statistics, kept: results.aweme_list.length },
        { stats: { play_count: null, digg_count: 1 }, kept: 1 }
      );
    });

it("AY ARCH-01 反序完成的独立统计字段保留显式空值", async (t) => {
  const h = makeHost(),
    gate = Promise.withResolvers();
  t.after(h.add("parseButton"));
  const detail = (raw, hook) =>
    h.respond({ aweme_detail: { aweme_id: "X", ...raw } }, "/aweme/v1/web/aweme/detail/", hook);
  await detail({ desc: "a" });
  const older = detail({ statistics: { play_count: null } }, () => gate.promise);
  await detail({ statistics: { digg_count: 0 } });
  gate.resolve();
  await older;
  assert.deepEqual(h.store.getRawSnapshot("X").statistics, { play_count: null, digg_count: 0 });
});

it("AZ P2-04 中止回调释放最后一个采集者并立即重挂时只保留新宿主", async (t) => {
  const hooks = new Set(),
    calls = [];
  const st = new AwemeStore();
  const hooker = {
    hook(fn) {
      const id = calls.length;
      calls.push("add " + id);
      hooks.add(fn);
      return {
        remove() {
          calls.push("remove " + id);
          hooks.delete(fn);
        },
      };
    },
  };
  const add = (id, options = {}) => register(id, { awemeStore: st, ajaxHooker: hooker, ...options });
  let stopNext;
  const start = Promise.withResolvers();
  const state = fakeFilter(
    (_, signal) =>
      new Promise((resolve) => {
        start.resolve();
        signal.addEventListener(
          "abort",
          () => {
            stopCollector();
            stopNext = add("parseButton");
            resolve();
          },
          { once: true }
        );
      })
  );
  const stopCollector = add("counts");
  const stopFilter = add("filter", { filterState: state });
  const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/" };
  [...hooks][0](req);
  const work = req.response({ finalUrl: req.url, responseText: JSON.stringify({ aweme_list: [{ aweme_id: "X" }] }) });
  await start.promise;
  stopFilter();
  await work;

  const stopNew = add("downloader");
  t.after(() => {
    stopNew();
    stopNext();
  });
  const writes = t.mock.method(st, "recordNetworkAweme");
  for (const cb of hooks) {
    const q = { url: req.url };
    cb(q);
    await q.response({ finalUrl: q.url, responseText: JSON.stringify({ aweme_list: awemes(["Y"]) }) });
  }
  assert.deepEqual(
    { calls, size: hooks.size, writes: writes.mock.callCount() },
    { calls: ["add 0", "remove 0", "add 2"], size: 1, writes: 1 }
  );
  stopNext();
  assert.equal(hooks.size, 1);
  stopNew();
  assert.equal(hooks.size, 0);
  assert.deepEqual(calls, ["add 0", "remove 0", "add 2", "remove 2"]);
});

it("AY ARCH-01 三次响应的六种完成顺序保留同一原文和有效计数，完整替换可恢复冷摘要", async () => {
  const updates = [
    { desc: "first", statistics: { play_count: 30, comment_count: 15 } },
    { statistics: { play_count: null, comment_count: null } },
    { statistics: { digg_count: 0 } },
  ];
  for (const recordMode of ["hot", "cold"])
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      const st = new AwemeStore(),
        signal = new AbortController().signal,
        gates = updates.map(() => Promise.withResolvers());
      const jobs = updates.map((item, index) =>
        st.processResponse(async (response) => {
          await gates[index].promise;
          st.recordNetworkAweme({ aweme_id: "X", ...item }, { recordMode, response });
        }, signal)
      );
      for (const i of order) {
        gates[i].resolve();
        await jobs[i];
      }
      assert.equal(st.getStats("X").commentCount, 15);
      assert.equal(st.getStats("X").diggCount, 0);
      if (recordMode === "hot")
        assert.deepEqual(st.getRawSnapshot("X").statistics, { play_count: null, comment_count: null, digg_count: 0 });
      else assert.equal(st.hasHot("X"), false);
      assert.equal(st.getSnapshot("X").incompleteRaw, true);
      st.recordNetworkAweme({ aweme_id: "X", desc: "replacement" }, { recordMode });
      assert.equal(st.getSnapshot("X").incompleteRaw, false);
    }
});

for (const during of [true, false])
  it("BG P2-01 唯一过滤器退出时重挂 during=" + during, async (t) => {
    const hooks = new Set(),
      store = new AwemeStore(),
      gate = Promise.withResolvers(),
      started = Promise.withResolvers();
    const hooker = {
      hook(fn) {
        hooks.add(fn);
        return {
          remove() {
            hooks.delete(fn);
          },
        };
      },
    };
    const add = (id, filterState) =>
      register(id, { ajaxHooker: hooker, awemeStore: store, filterState, responseBudgetMs: 0 });
    const send = async (id, response) => {
      assert.equal(hooks.size, 1);
      const req = { url: "https://www.douyin.com" + feed, response };
      [...hooks][0](req);
      const payload = { finalUrl: req.url, responseText: JSON.stringify({ aweme_list: awemes([id]) }) };
      await req.response(payload);
      return JSON.parse(payload.responseText).aweme_list.length;
    };
    const next = fakeFilter();
    let stopNext, stopParse;
    const mount = () => {
      stopNext = add("filter", next);
      stopParse = add("parseButton");
    };
    const stop = add(
      "filter",
      fakeFilter(
        (_, signal) =>
          new Promise((resolve) => {
            signal.addEventListener(
              "abort",
              () => {
                if (during) mount();
                resolve();
              },
              { once: true }
            );
            started.resolve();
          })
      )
    );
    t.after(() => {
      gate.resolve();
      stop();
      stopNext?.();
      stopParse?.();
    });
    const waiting = send("W", () => gate.promise),
      evaluating = send("X");
    await started.promise;
    stop();
    if (!during) mount();
    const pending = store.pending.size;
    gate.resolve();
    const kept = await Promise.all([waiting, evaluating, send("Y")]);
    assert.deepEqual(
      { pending, kept, hot: store.getHotIds(), dislikes: next.dislikes },
      { pending: 0, kept: [1, 1, 0], hot: ["Y"], dislikes: ["Y"] }
    );
    stopNext();
    stopParse();
    assert.equal(hooks.size, 0);
  });

for (const mode of ["value", "null", "missing", "earlierRead", "otherKey", "before"])
  it("BG P2-02 推荐局部统计与迟到详情 " + mode, async (t) => {
    const h = makeHost(),
      upstream = Promise.withResolvers(),
      ready = Promise.withResolvers(),
      gate = Promise.withResolvers();
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const base = new DouYinVideoFilterBase(),
      original = base.evaluateAwemeWithPlan.bind(base);
    const rule = descRule("raw", "return [10,40,null].includes(data.awemeInfo.statistics?.play_count);");
    rule.data.isFunctionHandler = true;
    const state = { filterBase: base, getFilterRules: () => [rule], onlyShowFilteredVideo: { value: false } };
    const seen = [];
    t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...args) => {
      const r = await original(plan, item, ...args);
      if (item.statistics?.digg_count === 1) {
        seen.push([item.statistics.play_count, r.isFilter]);
        ready.resolve();
        await gate.promise;
      }
      return r;
    });
    t.after(h.add("filter", { filterState: state, responseBudgetMs: 0 }));
    t.after(h.add("parseButton"));
    h.store.recordNetworkAweme({ aweme_id: "X", desc: "a", statistics: { play_count: 10 } });
    const early = h.respond(
      { aweme_detail: { aweme_id: "X", statistics: mode === "otherKey" ? { download_count: 3 } : { play_count: 30 } } },
      detailPath,
      () => upstream.promise
    );
    if (mode === "before") {
      upstream.resolve();
      await early;
    }
    const raw = mode === "missing" ? undefined : mode === "null" ? null : 40;
    const list = [{ aweme_id: "X", statistics: { digg_count: 1, play_count: raw } }];
    if (mode === "earlierRead") list.unshift(statsItem("X", 2));
    const pending = h.respond({ aweme_list: list });
    await ready.promise;
    upstream.resolve();
    await early;
    gate.resolve();
    const result = await pending;
    assert.deepEqual(seen, [[raw === undefined ? 10 : raw, true]]);
    assert.equal(h.store.getRawSnapshot("X").statistics.play_count, raw === undefined ? 30 : raw);
    assert.equal(result.aweme_list.length, ["missing", "earlierRead", "otherKey"].includes(mode) ? list.length : 0);
  });

for (const mode of ["hot", "cold"])
  for (const hasStats of [true, false])
    it("BK P3-01 旧计数只补有效值 " + mode + " " + hasStats, async () => {
      const st = new AwemeStore(),
        signal = new AbortController().signal,
        gate = Promise.withResolvers();
      const later = { aweme_id: "X", desc: "new", ...(hasStats ? { statistics: { digg_count: 57 } } : {}) };
      const early = st.processResponse(async (response) => {
        await gate.promise;
        st.recordNetworkAweme(statsItem("X", 30), { recordMode: mode, response });
      }, signal);
      st.processResponse((response) => {
        st.recordNetworkAweme(later, { recordMode: mode, response });
      }, signal);
      gate.resolve();
      await early;
      assert.equal(st.getStats("X").commentCount, 30);
      assert.equal(st.getSnapshot("X").statistics, hasStats ? "present" : undefined);
      if (mode === "hot") {
        assert.deepEqual(st.getRawSnapshot("X"), later);
        assert.equal(st.getHotEntry("X").awemeInfo.statistics.comment_count, 30);
      }
    });

for (const val of [false, "", "3", null, 0])
  it("BK P3-07 计数输入 " + JSON.stringify(val), async (t) => {
    const h = makeHost();
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const rule = descRule("test", ">10");
    rule.data.ruleName = "commentCount";
    const state = {
      filterBase: new DouYinVideoFilterBase(),
      getFilterRules: () => [rule],
      onlyShowFilteredVideo: { value: false },
    };
    t.after(h.add("filter", { filterState: state }));
    t.after(h.add("parseButton"));
    const call = async (statistics) =>
      (await h.respond({ aweme_list: [{ aweme_id: "X", statistics }] })).aweme_list.length;
    const kept = [await call({ comment_count: 30 }), await call({ comment_count: val }), await call({ digg_count: 1 })];
    assert.deepEqual(kept, val === 0 ? [0, 1, 1] : [0, 0, 0]);
    assert.equal(h.store.getStats("X").commentCount, val === 0 ? 0 : 30);
    assert.equal(h.store.getHotEntry("X").transformAwemeInfo.commentCount, val === 0 ? 0 : 30);
    assert.equal(h.store.getRawSnapshot("X").statistics.comment_count, val);
  });

for (const recordMode of ["hot", "cold"])
  it("BK ARCH-01 乱序无效计数不能阻断较早真实观测 " + recordMode, async () => {
    const st = new AwemeStore(),
      signal = new AbortController().signal,
      gate = Promise.withResolvers();
    const early = st.processResponse(async (response) => {
      await gate.promise;
      st.recordNetworkAweme(
        { aweme_id: "X", statistics: { comment_count: 30, collect_count: 2, digg_count: 4, share_count: 10 } },
        { recordMode, response }
      );
    }, signal);
    const invalid = { comment_count: "", collect_count: false, digg_count: "7", share_count: [] };
    st.processResponse((response) => {
      st.recordNetworkAweme({ aweme_id: "X", statistics: invalid }, { recordMode, response });
    }, signal);
    gate.resolve();
    await early;
    assert.deepEqual(st.getStats("X"), { commentCount: 30, collectCount: 2, diggCount: 4, shareCount: 10 });
    if (recordMode === "hot") assert.deepEqual(st.getRawSnapshot("X").statistics, invalid);
    else assert.equal(st.getSnapshot("X").incompleteRaw, true);
  });

for (const reverse of [false, true])
  it("BK ARCH-01 冷层异常计数经更新恢复 " + reverse, async () => {
    const st = new AwemeStore(),
      signal = new AbortController().signal,
      gate = Promise.withResolvers();
    const early = st.processResponse(async (response) => {
      await gate.promise;
      st.recordNetworkAweme(
        { aweme_id: "X", desc: "old", statistics: { comment_count: false } },
        { recordMode: "cold", response }
      );
    }, signal);
    if (!reverse) {
      gate.resolve();
      await early;
      assert.equal(st.getSnapshot("X").incompleteRaw, true);
    }
    st.processResponse((response) => {
      st.recordNetworkAweme(statsItem("X", 0), { recordMode: "cold", response });
    }, signal);
    gate.resolve();
    await early;
    assert.equal(st.getSnapshot("X").incompleteRaw, false);
    assert.equal(st.getStats("X").commentCount, 0);
  });

for (const recordMode of ["hot", "cold"])
  it("BK ARCH-01 完整替换不继承无关空键和异常标记 " + recordMode, async () => {
    const st = new AwemeStore(),
      signal = new AbortController().signal,
      gate = Promise.withResolvers();
    st.recordNetworkAweme({ aweme_id: "X", statistics: { comment_count: null, collect_count: "" } }, { recordMode });
    const early = st.processResponse(async (response) => {
      await gate.promise;
      st.recordNetworkAweme({ aweme_id: "X", desc: "new" }, { recordMode, response });
    }, signal);
    st.processResponse((response) => {
      st.recordNetworkAweme({ aweme_id: "X", statistics: { digg_count: null } }, { recordMode, response });
    }, signal);
    gate.resolve();
    await early;
    const { coldNetworkFields } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
    const snapshot = st.getSnapshot("X");
    assert.deepEqual(coldNetworkFields(st.getColdRecord("X"), snapshot).statistics, { digg_count: null });
    assert.equal(snapshot.incompleteRaw, false);
  });

for (const full of [false, true])
  for (const before of [false, true])
    it("BK ARCH-01 投影补齐不能把未变的异常原文判成冲突 full=" + full + " before=" + before, async (t) => {
      const h = makeHost(),
        gate = Promise.withResolvers(),
        ready = Promise.withResolvers(),
        upstream = Promise.withResolvers();
      const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
      const base = new DouYinVideoFilterBase(),
        evaluate = base.evaluateAwemeWithPlan.bind(base);
      const rule = descRule(
        "invalid",
        "return data.awemeInfo.statistics.comment_count===false && data.transformAwemeInfo.commentCount===30;"
      );
      rule.data.isFunctionHandler = true;
      const state = { filterBase: base, getFilterRules: () => [rule], onlyShowFilteredVideo: { value: false } };
      t.mock.method(base, "evaluateAwemeWithPlan", async (plan, item, ...args) => {
        const result = await evaluate(plan, item, ...args);
        if (item.statistics?.digg_count === 1) {
          ready.resolve();
          await gate.promise;
        }
        return result;
      });
      t.after(h.add("filter", { filterState: state, responseBudgetMs: 0 }));
      t.after(h.add("parseButton"));
      h.store.recordNetworkAweme({ ...statsItem("X", 30), desc: "origin" });
      const early = h.respond({ aweme_detail: statsItem("X", 30) }, detailPath, () => upstream.promise);
      await h.respond({ aweme_detail: { ...statsItem("X", false), ...(full ? { desc: "new" } : {}) } }, detailPath);
      if (before) {
        upstream.resolve();
        await early;
      }
      const pending = h.respond({ aweme_list: [{ aweme_id: "X", statistics: { digg_count: 1 } }] });
      await ready.promise;
      upstream.resolve();
      await early;
      gate.resolve();
      const result = await pending;
      assert.equal(h.store.getRawSnapshot("X").statistics.comment_count, false);
      assert.equal(h.store.getStats("X").commentCount, 30);
      assert.deepEqual(result.aweme_list, []);
    });

for (const mode of ["cold", "hot", "changed", "invalid"])
  it("精简 C6 真实异步求值期间按缓存可见字段校验整批 " + mode, async (t) => {
    const h = makeHost(),
      gate = Promise.withResolvers();
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const rule = descRule("observed", "return data.transformAwemeInfo.commentCount===30;");
    rule.data.isFunctionHandler = true;
    const filterState = {
      filterBase: new DouYinVideoFilterBase(),
      getFilterRules: (scope) => (scope === "xhr-tab" ? [rule] : []),
      onlyShowFilteredVideo: { value: false },
    };
    t.after(h.add("filter", { filterState, responseBudgetMs: 0 }));
    t.after(h.add("parseButton"));
    const input = (statistics) => ({ aweme_id: "X", statistics });
    h.store.recordNetworkAweme({ ...input({ comment_count: 30, play_count: 10 }), desc: "title" });
    if (mode === "invalid") h.store.recordNetworkAweme(input({ comment_count: false }));
    if (mode !== "hot") h.store.trim(500, 0);
    const patch =
      mode === "invalid" ? { comment_count: false } : mode === "changed" ? { comment_count: 0 } : { play_count: 10 };
    const old = h.respond({ aweme_detail: input(patch) }, detailPath, () => gate.promise);
    const list = [input({ digg_count: 1 }), statsItem("Y", 30)];
    const pending = h.respond({ aweme_list: list });
    gate.resolve();
    await old;
    assert.deepEqual((await pending).aweme_list, mode === "changed" ? list : []);
    assert.equal(h.store.getStats("X").commentCount, mode === "changed" ? 0 : 30);
  });

it("精简 C5 同值补写保留快照，也阻止更早响应覆盖数值", async () => {
  for (const recordMode of ["hot", "cold"])
    for (const kind of ["full", "null", "other"]) {
      const store = new AwemeStore(),
        signal = new AbortController().signal;
      store.recordNetworkAweme(statsItem("X", 30), { recordMode });
      const gates = [Promise.withResolvers(), Promise.withResolvers()];
      const jobs = [3, 30].map((value, i) =>
        store.processResponse(async (response) => {
          await gates[i].promise;
          store.recordNetworkAweme(statsItem("X", value), { recordMode, response });
        }, signal)
      );
      store.recordNetworkAweme(
        kind === "other"
          ? { aweme_id: "X", statistics: { digg_count: 2 } }
          : { ...statsItem("X", null), ...(kind === "full" ? { desc: "latest" } : {}) },
        { recordMode }
      );
      const latest = store.getSnapshot("X");
      for (const i of [1, 0]) {
        gates[i].resolve();
        await jobs[i];
      }
      assert.equal(store.getStats("X").commentCount, 30);
      assert.equal(store.getSnapshot("X"), latest);
      if (recordMode === "hot")
        assert.equal(store.getRawSnapshot("X").statistics.comment_count, kind === "other" ? 30 : null);
    }
});

it("精简 C6 异步读取结束前发生写入时，按最终空值与实际读取校验，可恢复原值", async () => {
  const store = new AwemeStore();
  store.recordNetworkAweme(statsItem("X", 30));
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const job = store.processResponse(async (tx) => {
    const view = store.getRuleInput({ aweme_id: "X", statistics: { digg_count: 1 } }, tx);
    assert.equal(view.statistics.comment_count, 30);
    started.resolve();
    await resume.promise;
    store.recordRuleReads(tx, "X", new Set(["commentCount"]));
    assert.equal(tx.changedStats.size, 0);
    store.recordRuleReads(tx, "X", new Set(["*"]));
    assert.equal(tx.changedStats.has("X"), true);
    store.recordNetworkAweme(statsItem("X", 30));
    assert.equal(tx.changedStats.size, 0);
  }, new AbortController().signal);
  await started.promise;
  store.recordNetworkAweme(statsItem("X", null));
  resume.resolve();
  await job;
});

for (const [field, updates, filtered] of [
  ["play_count", [30, 10], true],
  ["play_count", [30], false],
  ["comment_count", [30, 10], true],
  ["comment_count", [30, false, 10], true],
  ["play_count", [null, 0, 10], true],
])
  it("U2 P2-02 完整规则返回时核对继承原文 " + field + " " + updates.join("/"), async (t) => {
    const { DouYinVideoFilterBase } = await runtime.load("/src/main/video/filter/DouYinVideoFilterBase.ts");
    const h = makeHost(),
      ready = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const rule = descRule("inherited", "return data.awemeInfo.statistics?." + field + " === 10;");
    rule.data.isFunctionHandler = true;
    const filterBase = new DouYinVideoFilterBase(),
      evaluate = filterBase.evaluateAwemeWithPlan.bind(filterBase);
    t.mock.method(filterBase, "evaluateAwemeWithPlan", async (...args) => {
      const result = await evaluate(...args);
      ready.resolve(result.isFilter);
      await resume.promise;
      return result;
    });
    const filterState = {
      filterBase,
      getFilterRules: (scope) => (scope === "xhr-tab" ? [rule] : []),
      onlyShowFilteredVideo: { value: false },
    };
    t.after(h.add("filter", { filterState, responseBudgetMs: 0 }));
    t.after(h.add("parseButton"));
    const item = (value) => ({ aweme_id: "X", statistics: { [field]: value } });
    h.store.recordNetworkAweme({ ...item(10), desc: "title" });
    const earlier = updates.map((value) => {
      const gate = Promise.withResolvers();
      return { gate, job: h.respond({ aweme_detail: item(value) }, detailPath, () => gate.promise) };
    });
    const list = [{ aweme_id: "X", statistics: { digg_count: 2 } }];
    const pending = h.respond({ aweme_list: list });
    const matched = await ready.promise;
    for (const { gate, job } of earlier) {
      gate.resolve();
      await job;
    }
    resume.resolve();
    const result = await pending;
    assert.equal(matched, true);
    assert.equal(h.store.getRawSnapshot("X").statistics[field], updates.at(-1));
    assert.deepEqual(result.aweme_list, filtered ? [] : list);
  });

for (const change of ["replace", "fallback", "enable", "rules", "direction"])
  it("等待上游期间不把旧响应交给后来的过滤器或规则 " + change, async (t) => {
    const h = makeHost();
    const state = fakeFilter();
    const next = fakeFilter();
    state.ruleVersion = 1;
    t.after(h.add("counts"));
    if (change !== "enable") t.after(h.add("filter", { filterState: state }));
    const gate = Promise.withResolvers();
    const pending = h.respond(data, feed, () => gate.promise);
    if (change === "rules") state.ruleVersion++;
    else if (change === "direction") state.onlyShowFilteredVideo.value = true;
    else {
      const stop = h.add("filter", { filterState: next });
      t.after(stop);
      if (change === "fallback") stop();
    }
    gate.resolve();
    assert.deepEqual(await pending, change === "direction" ? { aweme_list: [] } : data);
    assert.deepEqual(next.dislikes, []);
    assert.deepEqual(state.hits, []);
    assert.deepEqual(state.dislikes, change === "direction" ? ids : []);
    for (const id of ids) assert.ok(h.store.has(id));
    assert.deepEqual(await h.respond(data), change === "direction" ? data : { aweme_list: [] });
  });

for (const field of ["json", "text", "response", "responseText"]) {
  it("网络过滤按实际正文类型提交，XHR 文本两种读法一致 " + field, async (t) => {
    const h = makeHost();
    const state = fakeFilter();
    t.after(h.add("filter", { filterState: state }));
    const request = { url: "https://www.douyin.com" + feed, type: field.startsWith("response") ? "xhr" : "fetch" };
    h.intercept(request);
    const input = JSON.stringify(data);
    const response =
      field === "responseText"
        ? { responseText: input, response: input }
        : { [field]: field === "text" ? input : JSON.parse(input) };
    await request.response(response);
    const empty = { aweme_list: [] };
    assert.deepEqual(
      response,
      field === "responseText"
        ? { responseText: JSON.stringify(empty), response: JSON.stringify(empty) }
        : { [field]: field === "text" ? JSON.stringify(empty) : empty }
    );
    assert.deepEqual(h.store.getHotIds(), ids);
  });
}

for (const first of ["recommend", "filter"]) {
  it("推荐替换与过滤并行注册，响应到达后换规则不能追溯过滤 " + first, async (t) => {
    const { DouYinNetWorkHook: hooks } = await runtime.load("/src/hook/DouYinNetWorkHook.ts");
    const { ApiConfig } = await runtime.load("/src/api/ApiConfig.ts");
    const { httpx } = await runtime.load("/src/env.ts");
    const gate = Promise.withResolvers();
    t.mock.method(ApiConfig, "getTtwid", async () => "fixture");
    t.mock.method(httpx, "get", () => gate.promise);
    const callbacks = [];
    const original = hooks.__ajaxHooker;
    hooks.__ajaxHooker = {
      hook(fn) {
        callbacks.push(fn);
        return { remove() {} };
      },
    };
    t.after(() => {
      hooks.__ajaxHooker = original;
    });
    const state = fakeFilter();
    state.ruleVersion = 1;
    const store = new AwemeStore();
    const filter = () => register("filter", { filterState: state, awemeStore: store });
    const recommend = () => hooks.hookRecommendNoUserProfile();
    for (const start of first === "filter" ? [filter, recommend] : [recommend, filter]) t.after(start());
    t.after(register("parseButton", { awemeStore: store }));
    const upstream = t.mock.fn();
    const request = { url: "https://www.douyin.com" + feed, response: upstream };
    await Promise.all(callbacks.map((fn) => fn(request)));
    const response = { responseText: '{"aweme_list":[]}' };
    const pending = request.response(response);
    state.ruleVersion++;
    const replacement = { status_code: 0, ...data };
    gate.resolve({ status: true, data: { responseText: JSON.stringify(replacement) } });
    await pending;
    assert.deepEqual(JSON.parse(response.responseText), replacement);
    assert.deepEqual(state.dislikes, []);
    assert.equal(upstream.mock.callCount(), 1);
    assert.deepEqual(store.getHotIds(), ids);
    const next = { url: request.url, type: "fetch" };
    await Promise.all(callbacks.map((fn) => fn(next)));
    const fresh = { json: { aweme_list: [] } };
    await next.response(fresh);
    assert.deepEqual(fresh, { json: { status_code: 0, aweme_list: [] } });
    assert.deepEqual(state.dislikes, ids);
  });
}

it("对象响应在规则失效时保留原列表，详情命中只采集不计移除", async (t) => {
  const h = makeHost();
  const gate = Promise.withResolvers();
  const state = fakeFilter(() => gate.promise);
  state.ruleVersion = 1;
  t.after(h.add("filter", { filterState: state }));
  t.after(h.add("parseButton"));
  const request = { url: "https://www.douyin.com" + feed, type: "fetch" };
  h.intercept(request);
  const body = structuredClone(data);
  const response = { json: body };
  const pending = request.response(response);
  state.ruleVersion++;
  gate.resolve();
  await pending;
  assert.equal(response.json, body);
  assert.deepEqual(body, data);
  assert.deepEqual(h.store.getHotIds(), ids);
  const detail = { aweme_detail: { aweme_id: "D" } };
  assert.deepEqual(await h.respond(detail, detailPath), detail);
  assert.ok(h.store.has("D"));
  assert.deepEqual(state.dislikes, []);
});

// ajaxHooker 的 fetch clone 共用一个 response，每种读取方式第一次取到原文后才挂入对应字段。
for (const first of ["text", "json"])
  for (const scenario of ["顺序", "并发", "同方法等待中重读", "同方法迟到", "上游改写"]) {
    it("Fetch 克隆混读复用同次过滤 " + first + scenario, async (t) => {
      const { utils } = await runtime.load("/src/env.ts");
      const late = Promise.withResolvers();
      class FixtureResponse {
        ok = true;
        headers = {};
        clone() {
          return new FixtureResponse();
        }
        async text() {
          if (scenario === "同方法迟到" && this === response) await late.promise;
          return JSON.stringify(data);
        }
        async json() {
          if (scenario === "同方法迟到" && this === response) await late.promise;
          return structuredClone(data);
        }
      }
      const win = { Response: FixtureResponse, XMLHttpRequest: class {}, fetch: async () => new FixtureResponse() };
      const saved = Object.getOwnPropertyDescriptor(window, "unsafeWindow");
      Object.defineProperty(window, "unsafeWindow", { configurable: true, value: win });
      t.after(() => {
        if (saved) Object.defineProperty(window, "unsafeWindow", saved);
        else delete window.unsafeWindow;
      });
      const hooker = utils.ajaxHooker();
      t.after(() => hooker.unhook());
      const gate = Promise.withResolvers();
      const state = fakeFilter();
      const rewrite = scenario === "上游改写";
      const expected = rewrite ? { aweme_list: [], changed: true } : { aweme_list: [] };
      const previous = t.mock.fn(async (body) => {
        await gate.promise;
        if (rewrite) body[first] = first === "text" ? JSON.stringify(expected) : structuredClone(expected);
      });
      hooker.hook((req) => {
        req.response = previous;
      });
      t.after(register("filter", { ajaxHooker: hooker, filterState: state, awemeStore: new AwemeStore() }));
      const response = await win.fetch("https://www.douyin.com" + feed);
      const read = async (source, key) => (key === "text" ? JSON.parse(await source.text()) : source.json());
      const a = read(response.clone(), first);
      if (scenario === "顺序" || rewrite) {
        gate.resolve();
        const received = await a;
        assert.deepEqual(received, expected);
        if (first === "json") received.aweme_list.push({ aweme_id: "page-edit" });
      }
      if (scenario === "同方法等待中重读") await new Promise((resolve) => setImmediate(resolve));
      const b = read(response, scenario.startsWith("同方法") ? first : first === "text" ? "json" : "text");
      gate.resolve();
      if (scenario === "同方法迟到") {
        await a;
        late.resolve();
      }
      if (scenario === "顺序" || rewrite) assert.deepEqual(await b, expected);
      else assert.deepEqual(await Promise.all([a, b]), [expected, expected]);
      assert.equal(previous.mock.callCount(), 1);
      assert.deepEqual(state.dislikes, rewrite ? [] : ids);
    });
  }

it("Fetch 首读已发布后，迟到的克隆读取不得撤回尚待交付的过滤结果", async (t) => {
  const h = makeHost();
  const state = fakeFilter();
  t.after(h.add("filter", { filterState: state }));
  const req = { type: "fetch", url: "https://www-hj.douyin.com/aweme/v1/web/aweme/post/" };
  h.intercept(req);
  const response = { text: JSON.stringify(data) };
  await req.response(response);
  const filtered = JSON.stringify({ aweme_list: [] });
  assert.equal(response.text, filtered);
  // ajaxHooker 在回调完成后的另一个微任务才读取 text。此时另一份原生 json 可能刚刚返回。
  response.json = structuredClone(data);
  const late = req.response(response);
  assert.equal(response.text, filtered);
  await late;
  assert.deepEqual(response.json, { aweme_list: [] });
  assert.deepEqual(state.dislikes, ids);
});
