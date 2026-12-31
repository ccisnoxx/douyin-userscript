import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime;
before(async () => {
  runtime = await createViteTestRuntime();
  await runtime.silenceLogs();
  await runtime.load("/src/runtime/FeatureRuntime.ts");
});
after(async () => runtime.close());
async function fixture(
  t,
  { live = false, duplicate = false, customRules, realPlayer = false, dom = {}, manager } = {}
) {
  const { DouYinVideoFilter: f } = await runtime.load("/src/main/video/filter/DouYinVideoFilter.ts");
  const state = f.$data;
  const { Panel } = await runtime.load("@components/setting/panel");
  const { DouYinVideoFilterSettingRegistry: keys } = await runtime.load(
    "/src/main/video/filter/DouYinVideoFilterSettingsRegistry.ts"
  );
  const { douYinAwemeStore: store } = await runtime.load("/src/main/video/aweme/AwemeStore.ts");
  const { douYinPlayerRuntime: player } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts");
  const { PlayerControlExtensionRegistry: registry } = await runtime.load(
    "/src/main/video/player/PlayerControlExtensionRegistry.ts"
  );
  const { DouYinNetWorkHook: hook } = await runtime.load("/src/hook/DouYinNetWorkHook.ts");
  const { pops, DOMUtils } = await runtime.load("/src/env.ts");
  for (const setting of Object.values(keys)) Panel.setDefaultValue(setting.key, setting.defaultValue);
  const enable = (value) => Panel.setValue(keys.networkEnable.key, value);
  enable(true);
  Panel.setValue(keys.onlyShowFilteredVideo.key, true);
  state.ensureDynamicValues();
  const rule = (uuid, scope, ruleValue) => ({
    uuid,
    name: uuid,
    enable: true,
    data: { scope: [scope], ruleName: "desc", ruleValue, remarks: "" },
  });
  const rules = customRules ?? [rule("search", "xhr-search", "apple"), rule("global", "all", "orange")];
  if (duplicate === "same") rules[0] = structuredClone(rules[1]);
  else if (duplicate) rules[0] = { ...rules[0], uuid: "global", name: "disabled", enable: false };
  state.videoFilterRuleStorage.setAllRule(rules);
  let cb,
    mount,
    click,
    id = "X";
  const dialogs = [],
    views = [];
  hook.__ajaxHooker = {
    hook(fn) {
      cb = fn;
      return {
        remove() {
          cb = null;
        },
      };
    },
  };
  t.mock.method(registry, "register", (cfg) => {
    mount = cfg.mount;
    return () => {};
  });
  t.mock.method(DOMUtils, "createElement", () => ({
    isConnected: true,
    style: {},
    querySelector: () => null,
    remove() {
      this.isConnected = false;
    },
  }));
  t.mock.method(DOMUtils, "on", (el, event, fn) => {
    if (event === "click") click = fn;
    return { off() {} };
  });
  t.mock.method(DOMUtils, "preventEvent", () => {});
  t.mock.method(pops, "confirm", (cfg) => {
    dialogs.push(cfg);
    return {};
  });
  const outer = { isConnected: true };
  const liveContext = { root: outer, signal: new AbortController().signal, generation: 1 };
  const resolveIdentity = realPlayer
    ? undefined
    : t.mock.method(player, "resolveAwemeIdentity", (el) => {
        if (live) return { awemeId: id, awemeInfo: { awemeId: id }, context: liveContext };
        const awemeId = el.id ?? id;
        return { awemeId, awemeInfo: { awemeId, ...dom } };
      });
  t.mock.method(f, "getRuleViewInstance", () => ({
    showView: (select) => (manager ? manager(select) : views.push(rules.filter(select).map((r) => r.uuid))),
  }));
  const { registerVideoFilterNetworkHook } = await runtime.load("/src/main/video/filter/DouYinVideoFilterNetwork.ts");
  const end = registerVideoFilterNetworkHook(state);
  const [, cleanup] = f.addParseButton();
  const container = realPlayer || { isConnected: true, contains: (node) => node === container };
  if (realPlayer) t.after(() => player.reset());
  let owner = container;
  function mountButton(getOwner, targetKind) {
    const controlsRoot = {
      isConnected: true,
      matches: (selector) => selector.includes("xg-right-grid"),
      closest: (selector) => (selector.includes("feed-live") && targetKind !== "live" ? null : getOwner()),
      querySelector: () => null,
      contains: (node) => node.parentElement === controlsRoot,
    };
    const handle = mount({ controlsRoot, targetKind, isDyPlayer: false });
    handle.element.parentElement = controlsRoot;
    return handle;
  }
  const mounted = mountButton(() => owner, live ? "live" : "video");
  const firstClick = click;
  const unload = () => {
    mounted.cleanup();
    cleanup();
  };
  t.after(() => {
    unload();
    end();
    state.destroyDynamicValues();
    store.clear();
    hook.__ajaxHooker = null;
  });
  const detail = async (desc) => {
    const req = { url: "https://www.douyin.com/aweme/v1/web/aweme/detail/" };
    cb(req);
    await req.response({ responseText: JSON.stringify({ aweme_detail: { aweme_id: "X", desc } }), finalUrl: req.url });
  };
  return {
    dialogs,
    store,
    state,
    player,
    views,
    detail,
    async feed(aweme_list, upstream) {
      const req = { url: "https://www.douyin.com/aweme/v1/web/tab/feed/", response: upstream };
      cb(req);
      const res = { responseText: JSON.stringify({ aweme_list }), finalUrl: req.url };
      await req.response(res);
      return JSON.parse(res.responseText).aweme_list;
    },
    unload,
    detach() {
      mounted.element.remove();
    },
    reparent() {
      owner = { isConnected: true };
    },
    activateLive() {
      player.dispatchEvent(new CustomEvent("player:activechange", { detail: { context: liveContext } }));
    },
    change() {
      id = "Y";
    },
    press: () => firstClick(new Event("click")),
    recycleOnResolve() {
      const owner = new AbortController();
      const context = { root: container, signal: owner.signal, generation: 2 };
      let changed = false;
      resolveIdentity.mock.mockImplementation(() => {
        if (!changed) {
          changed = true;
          mounted.onIdentityChange?.(context);
        }
        return { awemeId: "Y", awemeInfo: { awemeId: "Y" }, context };
      });
      return owner;
    },
    secondPlayer() {
      const root = { isConnected: true, id: "Y" };
      const handle = mountButton(() => root, "video");
      t.after(() => handle.cleanup());
      return {
        activate: () => player.dispatchEvent(new CustomEvent("player:activechange", { detail: { context: { root } } })),
        press: () => click(new Event("click")),
      };
    },
    disable() {
      enable(false);
      end();
    },
    end,
  };
}

for (const mode of ["miss", "disabled", "collect"])
  it("Q P2-03 解析规则作用域与启用状态 " + mode, async (t) => {
    const h = await fixture(t);
    if (mode === "collect") h.end();
    await h.detail(mode === "disabled" ? "orange" : "apple");
    if (mode === "disabled") h.disable();
    await h.press();
    const other = h.dialogs[0].btn.other;
    if (mode === "disabled") {
      assert.equal(other.enable, false);
      return;
    }
    other.callback();
    assert.deepEqual(h.views, [["global"]]);
    assert.equal(other.text, "非命中的规则(1)");
  });

for (const mode of ["unmount", "reuse", "update", "again", "open"])
  it("Q P2-06 过期解析不能展示 " + mode, async (t) => {
    const h = await fixture(t);
    h.end();
    await h.detail("pear");
    const first = h.press();
    if (mode === "open") {
      await first;
      await h.detail("orange");
      h.dialogs[0].btn.other.callback();
      assert.deepEqual(h.views, []);
      return;
    }
    if (mode === "unmount") h.unload();
    if (mode === "reuse") h.change();
    if (mode === "update") await h.detail("orange");
    if (mode === "again") await h.press();
    await first;
    assert.equal(h.dialogs.length, mode === "again" ? 1 : 0);
  });
it("Q P2-03 已评估的未命中快照不再执行规则", async (t) => {
  const h = await fixture(t);
  const { DouYinVideoFilter: f } = await runtime.load("/src/main/video/filter/DouYinVideoFilter.ts");
  await h.detail("apple");
  const check = t.mock.method(f.$data.filterBase, "checkAwemeInfoIsFilter");
  await h.press();
  assert.equal(check.mock.callCount(), 0);
});
for (const mode of ["activate", "secondClick", "oldDialog"])
  it("Q P2-06 两个播放器均连接时切换或点击 " + mode, async (t) => {
    const h = await fixture(t);
    h.end();
    await h.detail("apple");
    const second = h.secondPlayer();
    const first = h.press();
    if (mode === "oldDialog") {
      await first;
      second.activate();
      h.dialogs[0].btn.other.callback();
      assert.deepEqual(h.views, []);
      return;
    }
    if (mode === "activate") second.activate();
    else await second.press();
    await first;
    assert.deepEqual(
      h.dialogs.map((d) => JSON.parse(d.content.text).awemeId),
      mode === "activate" ? [] : ["Y"]
    );
  });
for (const switchAgain of [false, true])
  it("Q P2-06 首次解析同步触发身份更新 " + switchAgain, async (t) => {
    const h = await fixture(t);
    const owner = h.recycleOnResolve();
    const pending = h.press();
    if (switchAgain) owner.abort();
    await pending;
    assert.deepEqual(
      h.dialogs.map((d) => JSON.parse(d.content.text).awemeId),
      switchAgain ? [] : ["Y"]
    );
  });

it("Y P2-05 同 UUID 停用项不能出现在命中列表", async (t) => {
  const h = await fixture(t, { duplicate: true });
  await h.detail("orange");
  await h.press();
  const other = h.dialogs[0].btn.other;
  assert.equal(other.text, "命中的规则(1)");
  other.callback();
  assert.deepEqual(h.views, [["global"]]);
});
for (const mode of ["detach", "reparent", "open"])
  it("Z P2-03 清理前控件失效 " + mode, async (t) => {
    const h = await fixture(t);
    h.end();
    await h.detail("pear");
    const pending = h.press();
    if (mode === "open") {
      await pending;
      h.detach();
      h.dialogs[0].btn.other.callback();
      assert.deepEqual(h.views, []);
    } else {
      h[mode]();
      await pending;
      assert.deepEqual(
        h.dialogs.map((d) => d.title.text),
        []
      );
    }
  });
for (const same of [true, false])
  it("Z P2-04 嵌套直播使用实际播放器身份 " + same, async (t) => {
    const h = await fixture(t, { live: true });
    h.end();
    await h.detail("pear");
    const pending = h.press();
    if (same) h.activateLive();
    else h.secondPlayer().activate();
    await pending;
    assert.equal(h.dialogs.length, same ? 1 : 0);
  });

it("Y P2-05 完全相同的重复记录无法区分时提示并中止", async (t) => {
  const h = await fixture(t, { duplicate: "same" });
  const { default: Qmsg } = await import("qmsg");
  const warning = t.mock.method(Qmsg, "warning", () => {});
  await h.detail("orange");
  await h.press();
  h.dialogs[0].btn.other.callback();
  assert.deepEqual(h.views, []);
  assert.equal(warning.mock.callCount(), 1);
});

const activeRule = (uuid, ruleName, ruleValue, scope = "all") => ({
  uuid,
  name: ruleValue,
  enable: true,
  data: { scope: [scope], ruleName, ruleValue, remarks: "" },
});
for (const n of [0, 65])
  for (const stale of [false, true])
    it("AF P2-03 解析沿用已知计数与来源，更新后旧弹窗失效 " + n + " " + stale, async (t) => {
      const h = await fixture(t, {
        dom: { desc: "apple", stats: { commentCount: 1 } },
        customRules: [
          activeRule("search", "desc", "apple", "xhr-search"),
          activeRule("popular", "commentCount", ">10"),
        ],
      });
      await h.feed([{ aweme_id: "X", desc: "apple", statistics: { comment_count: 30 } }]);
      if (n) await h.feed(Array.from({ length: n }, (_, i) => ({ aweme_id: "A" + i, desc: "plain" })));
      assert.equal((await h.feed([{ aweme_id: "X", statistics: { digg_count: 5 } }])).length, 1);
      assert.equal(h.store.hasHot("X"), n === 0);
      await h.press();
      const dialog = h.dialogs[0];
      if (stale) await h.feed([{ aweme_id: "X", statistics: { comment_count: 0 } }]);
      dialog.btn.other.callback();
      assert.deepEqual(h.views, stale ? [] : [["popular"]]);
      assert.equal(JSON.parse(dialog.content.text).commentCount, 30);
      assert.equal(h.store.hasHot("X"), n === 0);
    });

for (const asyncPlan of [false, true])
  for (const desc of ["orange", "pear"])
    it("AG P2-04 同 UUID 两条实际求值结果 " + desc + " " + asyncPlan, async (t) => {
      const rules = [activeRule("same", "desc", "ora"), activeRule("same", "desc", "orange")];
      if (asyncPlan) {
        rules[1].data.isFunctionHandler = true;
        rules[1].data.ruleValue = 'return data.awemeInfo.desc === "orange";';
      }
      const h = await fixture(t, { customRules: rules });
      h.end();
      await h.detail(desc);
      await h.press();
      const other = h.dialogs[0].btn.other;
      assert.equal(other.text, (desc === "orange" ? "" : "非") + "命中的规则(2)");
      other.callback();
      assert.deepEqual(h.views, [["same", "same"]]);
    });

it("AG P2-05 解析列表停用 A 后仍能显示未修改的 B", async (t) => {
  let select;
  const h = await fixture(t, {
    customRules: [activeRule("A", "desc", "ora"), activeRule("B", "desc", "orange")],
    manager: (fn) => (select = fn),
  });
  h.end();
  await h.detail("orange");
  await h.press();
  h.dialogs[0].btn.other.callback();
  const { createVideoFilterRuleView } = await runtime.load("/src/main/video/filter/DouYinVideoFilterRuleView.ts");
  const view = createVideoFilterRuleView(h.state);
  const rows = () =>
    view.option
      .data()
      .filter(select)
      .map((r) => r.uuid);
  assert.deepEqual(rows(), ["A", "B"]);
  await view.option.itemControls.enable.callback(view.option.data()[0], false);
  assert.deepEqual(rows(), ["B"]);
});

for (const mode of ["delay", "early", "open", "changed"])
  it("AH P2-06 同代次插入视频与实际换代 " + mode, async (t) => {
    const root = {
      isConnected: true,
      contains(el) {
        return el === this.video;
      },
      closest(q) {
        return q.includes("basePlayerContainer") ? this : null;
      },
      querySelector(q) {
        return q === "video" ? (this.video ?? null) : null;
      },
      querySelectorAll(q) {
        return q === "video" && this.video ? [this.video] : [];
      },
      __reactFiber$test: { memoizedProps: { awemeInfo: { awemeId: "X" } } },
    };
    const video = {
      isConnected: true,
      paused: false,
      src: "blob:live",
      closest: (q) => root.closest(q),
      parentElement: root,
    };
    const container = {
      isConnected: true,
      contains: (node) => node === container,
      closest: (q) => root.closest(q),
      parentElement: root,
    };
    const h = await fixture(t, { live: true, realPlayer: container });
    h.end();
    await h.detail("orange");
    if (mode === "early") root.video = video;
    const before = h.player.resolveAwemeIdentity(container).context;
    const pending = h.press();
    if (mode === "open") await pending;
    if (mode === "changed") root.__reactFiber$test.memoizedProps = { awemeInfo: { awemeId: "Y" } };
    root.video = video;
    const after = h.player.setActiveFromVideo(video);
    await pending;
    assert.equal(before.signal === after.signal, mode !== "changed");
    assert.equal(h.dialogs.length, mode === "changed" ? 0 : 1);
    h.dialogs[0]?.btn.other.callback();
    assert.deepEqual(h.views, mode === "changed" ? [] : [["global"]]);
  });

it("AF P2-03 冷摘要保留作者、类型与零值，缺失计数回退到 DOM", async (t) => {
  const h = await fixture(t, {
    dom: { desc: "dom", stats: { commentCount: 12, diggCount: 6 } },
    customRules: [activeRule("author", "nickname", "cold-author")],
  });
  await h.feed([
    {
      aweme_id: "X",
      desc: "cold",
      aweme_type: 68,
      author: { nickname: "cold-author" },
      statistics: { comment_count: 0 },
    },
  ]);
  h.store.trim(500, 0);
  await h.press();
  const dialog = h.dialogs[0],
    displayed = JSON.parse(dialog.content.text);
  assert.deepEqual(
    [displayed.nickname, displayed.desc, displayed.isPicture, displayed.commentCount, displayed.diggCount],
    ["cold-author", "cold", true, 0, 6]
  );
  assert.equal(dialog.btn.other.text, "命中的规则(1)");
  assert.equal(h.store.hasHot("X"), false);
});

for (const known of [false, true])
  it("AF P2-03 冷层区分缺失类型和明确非图文 " + known, async (t) => {
    const h = await fixture(t, { dom: { awemeType: 68 }, customRules: [activeRule("picture", "isPicture", "true")] });
    await h.feed([{ aweme_id: "X", ...(known ? { aweme_type: 0 } : {}), statistics: { comment_count: 8 } }]);
    await h.feed([{ aweme_id: "X", statistics: { digg_count: 3 } }]);
    h.store.trim(500, 0);
    await h.press();
    const dialog = h.dialogs[0];
    assert.equal(JSON.parse(dialog.content.text).isPicture, !known);
    assert.equal(dialog.btn.other.text, (known ? "非" : "") + "命中的规则(1)");
  });

for (const asyncRule of [false, true])
  for (const hit of [false, true])
    it("AG P2-04 同一执行条件跨来源复用仍打开本次记录 " + asyncRule + " " + hit, async (t) => {
      const shown = [];
      const rules = ["xhr-tab", "xhr-video"].map((scope) => activeRule("same", "desc", "apple", scope));
      if (asyncRule)
        for (const rule of rules)
          Object.assign(rule.data, { isFunctionHandler: true, ruleValue: 'return data.awemeInfo.desc==="apple";' });
      const h = await fixture(t, { customRules: rules, manager: (select) => shown.push(rules.filter(select)) });
      h.end();
      const desc = hit ? "apple" : "pear";
      await h.feed([{ aweme_id: "X", desc }]);
      await h.press();
      h.dialogs.at(-1).btn.other.callback();
      await h.detail(desc);
      await h.press();
      h.dialogs.at(-1).btn.other.callback();
      assert.deepEqual(shown, [[rules[0]], [rules[1]]]);
    });

for (const known of [false, true])
  it("AF P2-03 函数投影空串与显式空文案区分 " + known, async (t) => {
    const fn = activeRule(
      "fn",
      "desc",
      'return data.transformAwemeInfo.desc==="dom" && data.transformAwemeInfo.nickname==="author";'
    );
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { dom: { desc: "dom", authorInfo: { nickname: "author" } }, customRules: [fn] });
    await h.feed([
      { aweme_id: "X", ...(known ? { desc: "", author: { nickname: "" } } : {}), statistics: { comment_count: 8 } },
    ]);
    h.store.trim(500, 0);
    await h.press();
    const dialog = h.dialogs[0],
      info = JSON.parse(dialog.content.text);
    assert.deepEqual([info.desc, info.nickname], known ? ["", ""] : ["dom", "author"]);
    assert.equal(dialog.btn.other.text, (known ? "非" : "") + "命中的规则(1)");
  });

for (const mode of ["author", "description", "type", "none"])
  for (const full of [false, true])
    it("AN P2-03 逐字段来源 " + mode + " " + full, async (t) => {
      const fn = activeRule("filter", "desc", "never");
      if (full) Object.assign(fn.data, { isFunctionHandler: true, ruleValue: "return false;" });
      const h = await fixture(t, {
        dom: { desc: "dom", authorInfo: { nickname: "D" }, awemeType: 68, stats: { commentCount: 15 } },
        customRules: [fn, activeRule("wanted", "nickname", "D")],
      });
      const extra =
        mode === "author"
          ? { author: { nickname: "A" } }
          : mode === "description"
            ? { desc: "network" }
            : mode === "type"
              ? { aweme_type: 0 }
              : {};
      await h.feed([{ aweme_id: "X", ...extra, statistics: { digg_count: 3 } }]);
      h.store.trim(500, 0);
      await h.press();
      const d = h.dialogs.at(-1),
        { commentCount, desc, nickname, isPicture } = JSON.parse(d.content.text);
      assert.deepEqual(
        [commentCount, desc, nickname, isPicture],
        [15, mode === "description" ? "network" : "dom", mode === "author" ? "A" : "D", mode !== "type"]
      );
      assert.equal(d.btn.other.text, mode === "author" ? "非命中的规则(2)" : "命中的规则(1)");
    });
for (const same of [true, false])
  for (const use of [true, false])
    it("AN P2-05 完整命中 " + same + " " + use, async (t) => {
      const rules = [activeRule("A", "desc", "ora"), activeRule(same ? "A" : "B", "desc", "orange")];
      const h = await fixture(t, { customRules: rules, dom: { desc: "orange" } });
      if (!use) h.end();
      await h.detail("orange");
      for (const tier of ["hot", "cold"]) {
        if (tier === "cold") h.store.trim(500, 0);
        await h.press();
        const other = h.dialogs.at(-1).btn.other;
        other.callback();
        assert.equal(other.text, "命中的规则(2)");
        assert.deepEqual(
          h.views.at(-1),
          rules.map((r) => r.uuid)
        );
      }
    });
for (const supplied of ["stats", "full", "zero"])
  it("AN P2-04 热冷层计数回退 " + supplied, async (t) => {
    const h = await fixture(t, {
      customRules: [activeRule("popular", "commentCount", ">10")],
      dom: { desc: "dom", authorInfo: { nickname: "A" }, awemeType: 68, stats: { commentCount: 15 } },
    });
    const extra = supplied === "stats" ? {} : { desc: "full", aweme_type: 0 };
    await h.feed([
      { aweme_id: "X", ...extra, statistics: { digg_count: 3, ...(supplied === "zero" ? { comment_count: 0 } : {}) } },
    ]);
    for (const tier of ["hot", "cold"]) {
      if (tier === "cold") h.store.trim(500, 0);
      await h.press();
      const d = h.dialogs.at(-1),
        { commentCount, desc, nickname, isPicture } = JSON.parse(d.content.text);
      assert.equal(commentCount, supplied === "zero" ? 0 : 15);
      assert.equal(d.btn.other.text, supplied === "zero" ? "非命中的规则(1)" : "命中的规则(1)");
    }
  });
for (const kind of ["raw", "conversion"])
  it("AN ARCH-01 冷层网络计数 " + kind, async (t) => {
    const rule = activeRule(
      "fn",
      "desc",
      kind === "raw"
        ? "return data.awemeInfo.statistics?.comment_count>10;"
        : "return data.transformAwemeInfo.commentCount>10;",
      "xhr-tab"
    );
    rule.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [rule], dom: { desc: "apple", stats: { commentCount: 1 } } });
    const result = await h.feed([{ aweme_id: "X", desc: "apple", statistics: { comment_count: 30 } }]);
    await h.press();
    h.store.trim(500, 0);
    await h.press();
    const second = await h.feed([{ aweme_id: "X", statistics: { digg_count: 5 } }]);
    await h.press();
    assert.deepEqual([result.length, second.length], [1, 1]);
    assert.equal(h.dialogs.length, 3);
    for (const dialog of h.dialogs) {
      assert.equal(JSON.parse(dialog.content.text).commentCount, 30);
      assert.equal(dialog.btn.other.text, "命中的规则(1)");
    }
  });
for (const change of ["dom", "action", "control", "explicit"])
  it("AN P2-06 重新核对依赖 " + change, async (t) => {
    const dom = { desc: "apple", stats: { commentCount: 15 } };
    const h = await fixture(t, { customRules: [activeRule("popular", "commentCount", ">10")], dom });
    await h.feed([
      { aweme_id: "X", desc: "apple", statistics: change === "explicit" ? { comment_count: 15 } : { digg_count: 1 } },
    ]);
    h.store.trim(500, 0);
    const p = h.press();
    if (change === "dom" || change === "explicit") dom.stats = { commentCount: 1 };
    await p;
    if (change === "dom") {
      assert.equal(h.dialogs.length, 0);
      return;
    }
    assert.equal(h.dialogs.length, 1);
    if (change === "action") dom.stats = { commentCount: 1 };
    h.dialogs[0].btn.other.callback();
    assert.deepEqual(h.views, change === "action" ? [] : [["popular"]]);
  });
it("AN ARCH-01 丢失原始媒体后明确提示函数评估限制", async (t) => {
  const rule = activeRule("video", "desc", "return data.awemeInfo.video?.width>10;", "xhr-tab");
  rule.data.isFunctionHandler = true;
  const h = await fixture(t, { customRules: [rule] });
  await h.feed([{ aweme_id: "X", video: { width: 720 } }]);
  h.store.trim(500, 0);
  await h.press();
  const d = h.dialogs.at(-1);
  assert.match(d.title.text, /摘要.*受限/);
  assert.doesNotMatch(d.btn.other.text, /^非命中/);
  assert.equal(h.store.hasHot("X"), false);
});

it("AN P2-05 补查后续规则时不重复运行已命中的函数", async (t) => {
  const rules = ["A", "B"].map((id) => activeRule(id, "desc", "return true;"));
  for (const rule of rules) rule.data.isFunctionHandler = true;
  const h = await fixture(t, { customRules: rules });
  const hits = (id) => h.state.filterBase.getRuleDiagnostics(id)?.hitCount ?? 0;
  await h.detail("orange");
  assert.deepEqual([hits("A"), hits("B")], [1, 0]);
  await h.press();
  assert.deepEqual([hits("A"), hits("B")], [1, 1]);
  assert.equal(h.dialogs[0].btn.other.text, "命中的规则(2)");
});
it("AN P2-04 解析补齐显式声明的函数字段且不改变原始热层", async (t) => {
  const fn = activeRule(
    "sparse",
    "desc",
    "return data.transformAwemeInfo.commentCount===15 && !('nickname' in data.transformAwemeInfo) && data.awemeInfo.statistics.comment_count==null;"
  );
  Object.assign(fn.data, { isFunctionHandler: true, requiredFields: ["commentCount"] });
  const h = await fixture(t, { dom: { stats: { commentCount: 15 } }, customRules: [fn] });
  await h.feed([{ aweme_id: "X", desc: "apple", statistics: { digg_count: 1 } }]);
  await h.press();
  assert.equal(h.dialogs[0].btn.other.text, "命中的规则(1)");
  assert.equal(h.store.getHotEntry("X").transformAwemeInfo.commentCount, 0);
  assert.equal(h.store.getRawAweme("X").statistics.comment_count, undefined);
});

for (const tier of ["dom", "cold"])
  for (const change of ["deliver", "action", "overridden"])
    it("AN P2-06 只在函数原始输入出现的统计 " + tier + " " + change, async (t) => {
      const dom = { desc: "apple", stats: { playCount: 15, commentCount: 30 } };
      const fn = activeRule("raw", "desc", "return data.awemeInfo.stats.playCount>10;");
      fn.data.isFunctionHandler = true;
      const h = await fixture(t, { dom, customRules: [fn] });
      if (tier === "cold") {
        await h.feed([{ aweme_id: "X", desc: "apple", statistics: { comment_count: 30 } }]);
        h.store.trim(500, 0);
      }
      const press = h.press();
      if (change === "action") await press;
      if (change === "overridden" && tier === "cold") dom.stats.commentCount = 1;
      else if (change !== "overridden") dom.stats.playCount = 1;
      await press;
      if (change === "deliver") assert.equal(h.dialogs.length, 0);
      else {
        h.dialogs[0].btn.other.callback();
        assert.deepEqual(h.views, change === "action" ? [] : [["raw"]]);
      }
    });
for (const expression of ["data.awemeInfo.aweme_type===68", "!data.awemeInfo.author"])
  it("AN ARCH-01 统计增量保留轻量原始语义 " + expression, async (t) => {
    const fn = activeRule("raw", "desc", "return " + expression + ";", "xhr-tab");
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [fn] });
    assert.equal((await h.feed([{ aweme_id: "X", desc: "apple", aweme_type: 68 }])).length, 1);
    h.store.trim(500, 0);
    assert.equal((await h.feed([{ aweme_id: "X", statistics: { digg_count: 2 } }])).length, 1);
    await h.press();
    assert.equal(h.dialogs[0].btn.other.text, "命中的规则(1)");
  });

for (const [extra, expression] of [
  [{ author: null }, "data.awemeInfo.author===null"],
  [{ statistics: null }, "data.awemeInfo.statistics===null"],
  [{ author: { nickname: "" } }, "data.awemeInfo.author?.nickname===''"],
  [{ aweme_type: 0 }, "data.awemeInfo.aweme_type===0"],
  [{ statistics: {} }, "!!data.awemeInfo.statistics"],
  [{ author: {} }, "!!data.awemeInfo.author"],
])
  it("AN ARCH-01 网络明确值和空对象 " + expression, async (t) => {
    const fn = activeRule("raw", "desc", "return " + expression + ";", "xhr-tab");
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [fn] });
    assert.equal((await h.feed([{ aweme_id: "X", desc: "apple", ...extra }])).length, 1);
    h.store.trim(500, 0);
    await h.press();
    assert.equal(h.dialogs[0].btn.other.text, "命中的规则(1)");
    if (!("statistics" in extra))
      assert.equal((await h.feed([{ aweme_id: "X", statistics: { digg_count: 2 } }])).length, 1);
  });

for (const tier of ["dom", "cold"])
  it("AN P2-06 多个异步函数读取同一次点击的原始快照 " + tier, async (t) => {
    const dom = { desc: "apple", stats: { playCount: 15 }, video: { custom: { count: 15 } } };
    const rules = [
      activeRule("first", "desc", "return new Promise(resolve=>setTimeout(resolve,12301,false));"),
      activeRule(
        "next",
        "desc",
        "return new Promise(resolve=>setTimeout(resolve,12302,data.awemeInfo.video.custom.count>10));"
      ),
    ];
    for (const r of rules) r.data.isFunctionHandler = true;
    const h = await fixture(t, { dom, customRules: rules });
    h.end();
    if (tier === "cold") {
      await h.feed([{ aweme_id: "X", desc: "apple" }]);
      h.store.trim(500, 0);
    }
    const gates = [Promise.withResolvers(), Promise.withResolvers()];
    const real = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
      if (ms === 12301 || ms === 12302) {
        gates[ms - 12301].resolve(() => callback(...args));
        return 0;
      }
      return real(callback, ms, ...args);
    });
    const press = h.press();
    const completeA = await gates[0].promise;
    dom.video.custom.count = 1;
    completeA();
    const completeB = await gates[1].promise;
    dom.video.custom.count = 15;
    completeB();
    await press;
    assert.equal(h.dialogs[0].btn.other.text, "命中的规则(1)");
    h.dialogs[0].btn.other.callback();
    assert.deepEqual(h.views, [["next"]]);
  });

for (const [index, [extra, exp]] of [
  [{ author: { nickname: null } }, "data.awemeInfo.author?.nickname===null"],
  [{ aweme_type: null }, "data.awemeInfo.aweme_type===null"],
  [{ desc: null }, "data.awemeInfo.desc===null"],
  [{ statistics: { comment_count: null } }, "data.awemeInfo.statistics?.comment_count===null"],
  ...["digg_count", "collect_count", "share_count"].map((key) => [
    { statistics: { [key]: null } },
    "data.awemeInfo.statistics?." + key + "===null",
  ]),
  [{ author: {} }, '!("nickname" in data.awemeInfo.author)'],
].entries())
  it("AU P2-06 热层、冷层和纯统计均保留原始字段 " + exp, async (t) => {
    const fn = activeRule("raw" + index, "awemeId", "return " + exp + ";", "xhr-tab");
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [fn], dom: { desc: "dom" } });
    const net = await h.feed([{ aweme_id: "X", desc: "orange", ...extra }]);
    await h.press();
    h.store.trim(500, 0);
    await h.press();
    const update = await h.feed([{ aweme_id: "X", statistics: { play_count: 2 } }]);
    assert.equal(net.length, 1);
    assert.deepEqual(
      h.dialogs.map((d) => d.btn.other.text),
      ["命中的规则(1)", "命中的规则(1)"]
    );
    assert.equal(update.length, 1);
  });
for (const withComment of [false, true])
  it("AU P2-07 仅受函数实际可见输入变化影响 " + withComment, async (t) => {
    const rules = ["S1" + withComment, "S2" + withComment].map((id) => activeRule(id, "desc", "return true;"));
    for (const r of rules)
      Object.assign(r.data, { isFunctionHandler: true, requiredFields: withComment ? ["commentCount"] : ["desc"] });
    const h = await fixture(t, { customRules: rules, dom: { stats: { commentCount: 15 } } });
    const hits = () => rules.map((r) => h.state.filterBase.getRuleDiagnostics(r.uuid)?.hitCount ?? 0);
    await h.detail("orange");
    const before = hits();
    await h.press();
    assert.deepEqual(before, [1, 0]);
    assert.deepEqual(hits(), withComment ? [2, 1] : [1, 1]);
    assert.equal(h.dialogs[0].btn.other.text, "命中的规则(2)");
  });
for (const action of ["deliver", "open", "pending", "updated"])
  it("AU P2-08 按已提交 Fiber 校验解析和打开 " + action, async (t) => {
    const fiber = (n) => ({
        memoizedProps: { awemeInfo: { awemeId: "X", desc: "apple", stats: { commentCount: n } } },
      }),
      first = fiber(15),
      second = fiber(1);
    const head = { stateNode: {} },
      alt = { stateNode: head.stateNode };
    head.stateNode.current = head;
    head.alternate = alt;
    alt.alternate = head;
    first.return = head;
    second.return = alt;
    first.alternate = second;
    second.alternate = first;
    const root = {
      isConnected: true,
      contains(el) {
        return el === this.video;
      },
      closest(q) {
        return q.includes("basePlayerContainer") ? this : null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      __reactFiber$test: first,
    };
    const h = await fixture(t, { realPlayer: root, customRules: [activeRule("count", "commentCount", ">10")] });
    const run = h.press();
    if (action === "open") await run;
    if (action !== "pending") head.stateNode.current = alt;
    if (action === "updated") root.__reactFiber$test = second;
    await run;
    h.dialogs.at(-1)?.btn.other.callback();
    assert.equal(h.dialogs.length, ["pending", "open"].includes(action) ? 1 : 0);
    assert.deepEqual(h.views, action === "pending" ? [["count"]] : []);
    assert.equal(h.player.resolveAwemeIdentity(root).awemeInfo.stats.commentCount, action === "pending" ? 15 : 1);
  });
for (const tier of ["dom", "hot", "cold", "noScope"])
  it("AT P2-05 输入来源决定时限 " + tier, async (t) => {
    const fn = activeRule("timer-" + tier, "desc", "return new Promise(resolve=>setTimeout(resolve,2000,true));");
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { dom: { desc: "orange" }, customRules: [fn] });
    h.end();
    if (tier === "hot" || tier === "cold") await h.detail("orange");
    if (tier === "noScope") h.store.recordNetworkAweme({ aweme_id: "X", desc: "orange" });
    if (tier === "cold" || tier === "noScope") h.store.trim(500, 0);
    const waiting = [],
      real = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (f, n, ...args) => {
      if ([1500, 10000, 2000].includes(n)) {
        waiting.push(n);
        return real(f, n === 1500 ? 0 : n === 2000 ? 10 : 40, ...args);
      }
      return real(f, n, ...args);
    });
    for (let i = 0; i < 3; i++) await h.press();
    const d = h.state.filterBase.getRuleDiagnostics(fn);
    assert.deepEqual(
      waiting.filter((n) => n !== 2000),
      Array(3).fill(tier === "hot" ? 1500 : 10000)
    );
    assert.equal(!!d?.disabledReason, tier === "hot");
    assert.deepEqual(
      h.dialogs.map((d) => d.btn.other.text),
      Array(3).fill(tier === "hot" ? "非命中的规则(1)" : "命中的规则(1)")
    );
  });
for (const mode of ["reset", "diagnostics", "control"])
  it("AV P3-01 在途响应与重置 " + mode, async (t) => {
    const fn = activeRule(
      "fn-" + mode,
      "desc",
      "return new Promise(resolve=>setTimeout(()=>resolve(true),6271,data.signal.aborted));"
    );
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [fn] });
    const events = [],
      gate = Promise.withResolvers();
    const orig = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (f, n, ...args) => {
      if (n === 6271) {
        events.push(args[0]);
        gate.resolve(f);
        return 0;
      }
      return orig(f, n, ...args);
    });
    const work = h.feed([{ aweme_id: "X", desc: "orange" }]);

    await new Promise((resolve) => setImmediate(resolve));
    if (mode === "reset") h.state.resetDiagnosticsAndCaches({ clearSharedStore: true });
    if (mode === "diagnostics") h.state.filterBase.clearRuleDiagnostics();
    assert.deepEqual(events, [false]);
    (await gate.promise)();
    await work;
    const m = h.state.isFilterAwemeInfoListWithOnlyShowFilteredVideo;
    assert.equal(h.store.has("X"), mode !== "reset");
    assert.equal(m.has("X"), mode !== "reset");
    assert.equal(h.state.filterBase.getRuleDiagnostics(fn)?.hitCount, mode === "control" ? 1 : undefined);
  });
for (const scenario of ["miss", "suffix", "full"])
  it("AU ARCH-01 已求值前缀与剩余规则独立 " + scenario, async (t) => {
    const first = activeRule(
      "prefix-" + scenario,
      "desc",
      scenario === "miss" ? "return false;" : scenario === "suffix" ? "orange" : "return true;"
    );
    if (scenario !== "suffix") {
      first.data.isFunctionHandler = true;
      if (scenario === "miss") first.data.requiredFields = ["desc"];
    }
    const suffix = activeRule("suffix", "commentCount", "return data.transformAwemeInfo.commentCount===15;");
    suffix.data.isFunctionHandler = true;
    const h = await fixture(t, {
      customRules: scenario === "miss" ? [first] : [first, suffix],
      dom: { stats: { commentCount: 15 } },
    });
    await h.detail("orange");
    const calls = t.mock.method(h.state.filterBase, "checkAwemeInfoIsFilter");
    await h.press();
    assert.equal(h.dialogs[0].btn.other.text, scenario === "miss" ? "非命中的规则(1)" : "命中的规则(2)");
    assert.deepEqual(
      calls.mock.calls.map((c) => c.arguments[0].map((r) => r.uuid)),
      scenario === "miss" ? [] : scenario === "suffix" ? [["suffix"]] : [[first.uuid, "suffix"]]
    );
  });

it("AU P2-08 宿主属性不变，祖先在两棵树间提交并切回", async (t) => {
  const owner = (count) => ({ memoizedProps: { awemeInfo: { awemeId: "X", stats: { commentCount: count } } } });
  const a = owner(15),
    b = owner(1),
    rootState = {},
    head = { stateNode: rootState },
    other = { stateNode: rootState };
  head.alternate = other;
  other.alternate = head;
  a.return = head;
  b.return = other;
  a.alternate = b;
  b.alternate = a;
  const host = { return: a },
    alt = { return: b };
  host.alternate = alt;
  alt.alternate = host;
  const root = {
    isConnected: true,
    closest(q) {
      return q.includes("basePlayerContainer") ? this : null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    __reactFiber$test: host,
  };
  const h = await fixture(t, { realPlayer: root });
  const count = () => h.player.resolveAwemeIdentity(root).awemeInfo.stats.commentCount;
  assert.equal(count(), 15);
  rootState.current = other;
  assert.equal(count(), 1);
  rootState.current = head;
  assert.equal(count(), 15);
});

it("AU P2-06 计数原文 null 与已知有效值分别传递", async (t) => {
  const fn = activeRule(
    "nullable-count",
    "desc",
    "return data.awemeInfo.statistics.comment_count===null && data.transformAwemeInfo.commentCount===15;"
  );
  fn.data.isFunctionHandler = true;
  const h = await fixture(t, { customRules: [fn] });
  await h.feed([{ aweme_id: "X", desc: "orange", statistics: { comment_count: 15 } }]);
  const update = await h.feed([{ aweme_id: "X", statistics: { comment_count: null } }]);
  assert.equal(update.length, 1);
  await h.press();
  h.store.trim(500, 0);
  await h.press();
  assert.deepEqual(
    h.dialogs.map((d) => d.btn.other.text),
    ["命中的规则(1)", "命中的规则(1)"]
  );
  assert.equal((await h.feed([{ aweme_id: "X", statistics: { digg_count: 1 } }])).length, 1);
  assert.equal((await h.feed([{ aweme_id: "X", statistics: { comment_count: 0 } }])).length, 0);
});

it("AU P2-08 父级回退不能遮住当前宿主的新提交", async (t) => {
  const data = (count) => ({ awemeInfo: { awemeId: "X", stats: { commentCount: count } } });
  const shared = {},
    a = { stateNode: shared },
    b = { stateNode: shared };
  shared.current = a;
  a.alternate = b;
  b.alternate = a;
  const host = { return: a, memoizedProps: {} },
    alt = { return: b, memoizedProps: data(1) };
  host.alternate = alt;
  alt.alternate = host;
  const root = {
    isConnected: true,
    closest(q) {
      return q.includes("basePlayerContainer") ? this : null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    __reactFiber$test: host,
    parentElement: { __reactFiber$parent: { memoizedProps: data(15) } },
  };
  const h = await fixture(t, { realPlayer: root, customRules: [activeRule("count", "commentCount", ">10")] });
  const run = h.press();
  shared.current = b;
  await run;
  assert.equal(h.dialogs.length, 0);
  assert.equal(h.player.resolveAwemeIdentity(root).awemeInfo.stats.commentCount, 1);
});

for (const mode of ["upstream", "collect", "multi"])
  it("AV P3-01 清空跨条目、采集与等待 " + mode, async (t) => {
    const f = activeRule(
      "wait-" + mode,
      "desc",
      "if(data.awemeInfo.aweme_id==='old')return new Promise(resolve=>setTimeout(()=>resolve(false),6262));return true;"
    );
    f.data.isFunctionHandler = true;
    const bad = activeRule("bad-" + mode, "desc", "[");
    const h = await fixture(t, { customRules: [f, bad] });
    const gate = Promise.withResolvers(),
      started = Promise.withResolvers(),
      real = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (fn, n, ...args) => {
      if (n === 6262) {
        started.resolve();
        gate.promise.then(fn);
        return 0;
      }
      return real(fn, n, ...args);
    });
    const items = [
      { aweme_id: "old", desc: "item" },
      { aweme_id: "second", desc: "item" },
    ];
    const work = h.feed(items, mode === "upstream" ? () => gate.promise : undefined);
    if (mode !== "upstream") await started.promise;
    if (mode === "multi") h.state.filterBase.clearRuleDiagnostics();
    else h.state.resetDiagnosticsAndCaches({ clearSharedStore: true });
    gate.resolve();
    const result = await work;
    assert.deepEqual(result, mode === "multi" ? items.slice(1) : items);
    for (const { aweme_id } of items) assert.equal(h.store.has(aweme_id), mode === "multi");
    assert.equal(h.state.filterBase.getRuleDiagnostics(f), undefined);
    assert.equal(h.state.filterBase.getRuleDiagnostics(bad), undefined);
    await h.feed([{ aweme_id: "new", desc: "ok" }]);
    assert.equal(h.state.filterBase.getRuleDiagnostics(f).hitCount, 1);
    assert.equal(h.store.has("new"), true);
  });

it("AU P2-06 冷层缺失网络文案时仅补转换字段", async (t) => {
  const f = activeRule("no-desc", "awemeId", "return !('desc' in data.awemeInfo);");
  f.data.isFunctionHandler = true;
  const h = await fixture(t, { customRules: [f, activeRule("fallback", "desc", "dom")], dom: { desc: "dom" } });
  assert.equal((await h.feed([{ aweme_id: "X", aweme_type: 68 }])).length, 1);
  await h.press();
  h.store.trim(500, 0);
  await h.press();
  assert.deepEqual(
    h.dialogs.map((d) => d.btn.other.text),
    ["命中的规则(2)", "命中的规则(2)"]
  );
  assert.equal((await h.feed([{ aweme_id: "X", statistics: { digg_count: 1 } }])).length, 1);
});

function makeFiberPairTree() {
  const pair = () => {
    const a = {},
      b = {};
    a.alternate = b;
    b.alternate = a;
    return [a, b];
  };
  const [head, other] = pair(),
    [pa, pb] = pair(),
    [a, b] = pair(),
    [ha, hb] = pair();
  const shared = { current: head };
  head.stateNode = other.stateNode = shared;
  for (const [r, p, owner, host, n] of [
    [head, pa, a, ha, 15],
    [other, pb, b, hb, 1],
  ]) {
    r.child = p;
    p.return = r;
    p.child = owner;
    owner.return = p;
    owner.child = host;
    host.return = owner;
    owner.memoizedProps = { awemeInfo: { awemeId: "X", stats: { commentCount: n } } };
  }
  const root = {
    isConnected: true,
    closest(q) {
      return q.includes("basePlayerContainer") ? this : null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    __reactFiber$test: ha,
  };
  ha.stateNode = hb.stateNode = root;
  return { root, head, other, pa, pb, a, b, ha, hb, shared };
}
for (const sharedEdge of ["child", "sibling", "below-owner"])
  it("BA P2-03 共享已提交子树 " + sharedEdge, async (t) => {
    const { root, head, other, pa, pb, b, ha, shared } = makeFiberPairTree();
    if (sharedEdge === "below-owner") b.child = ha;
    const h = await fixture(t, { realPlayer: root, customRules: [activeRule("popular", "commentCount", ">10")] });
    const read = () => h.player.resolveAwemeIdentity(root).awemeInfo.stats.commentCount;
    const counts = [read()];
    await h.press();
    const old = h.dialogs[0];
    shared.current = other;
    counts.push(read());
    if (sharedEdge !== "below-owner") {
      pa.child = pb.child = sharedEdge === "sibling" ? { sibling: b } : b;
      shared.current = head;
    }
    counts.push(read());
    old.btn.other.callback();
    await h.press();
    assert.deepEqual(counts, [15, 1, 1]);
    assert.deepEqual(h.views, []);
    assert.equal(h.dialogs.at(-1).btn.other.text, "非命中的规则(1)");
  });
for (const reverse of [false, true])
  it("AY P2-02 冷层受限提示 " + reverse, async (t) => {
    const f = activeRule("raw", "desc", "return data.awemeInfo.statistics?.play_count>0;");
    f.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [f] });
    h.end();
    const st = h.store,
      gate = Promise.withResolvers(),
      signal = new AbortController().signal;
    const a = st.processResponse(async (tx) => {
      await gate.promise;
      st.recordNetworkAweme({ aweme_id: "X", desc: "a" }, { response: tx, recordMode: "cold" });
    }, signal);
    if (!reverse) {
      gate.resolve();
      await a;
    }
    st.processResponse((tx) => {
      st.recordNetworkAweme({ aweme_id: "X", statistics: { play_count: 30 } }, { response: tx, recordMode: "cold" });
    }, signal);
    gate.resolve();
    await a;
    await h.press();
    assert.equal(h.dialogs[0].btn.other.text, "待核实的规则(1)");
    assert.equal(st.getSnapshot("X").incompleteRaw, true);
  });

for (const same of [false, true])
  it("AZ P2-07 中止时再次解析 same=" + same, async (t) => {
    const fn = activeRule(
      "click",
      "awemeId",
      "return new Promise(resolve=>setTimeout(()=>resolve(true),8700,data.signal));"
    );
    fn.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [fn] });
    const second = same ? h : h.secondPlayer();
    const { getEventListeners } = await import("node:events");
    const size = () => getEventListeners(h.player, "player:activechange").length;
    const original = size();
    const start = Promise.withResolvers();
    const orig = globalThis.setTimeout;
    let inner,
      n = 0;
    t.mock.method(globalThis, "setTimeout", (cb, ms, ...args) => {
      if (ms !== 8700) return orig(cb, ms, ...args);
      const signal = args[0];
      if (n++ === 0) {
        signal.addEventListener(
          "abort",
          () => {
            inner = h.press();
          },
          { once: true }
        );
        start.resolve();
        return 0;
      }
      return orig(cb, 1);
    });
    const first = h.press();
    await start.promise;
    const outer = second.press();
    await Promise.all([first, outer, inner]);
    const dialogs = h.dialogs.map((d) => JSON.parse(d.content.text).awemeId);
    for (const d of h.dialogs) d.btn.other.callback();
    h.unload();
    assert.deepEqual(
      { dialogs, views: h.views, listeners: size() },
      { dialogs: ["X"], views: [["click"]], listeners: original }
    );
  });

for (const path of ["network", "parse"])
  it("BD RESET 完整重置主动撤销已启动函数 " + path, async (t) => {
    const { default: Qmsg } = await import("qmsg");
    t.mock.method(Qmsg, "info", () => {});
    const f = activeRule(
      "reset",
      "awemeId",
      "if(data.awemeInfo.aweme_id==='new')return false;return new Promise(resolve=>setTimeout(()=>resolve(true),8668,data.signal));"
    );
    f.data.isFunctionHandler = true;
    const h = await fixture(t, { customRules: [f] });
    const start = Promise.withResolvers(),
      orig = globalThis.setTimeout;
    t.mock.method(globalThis, "setTimeout", (cb, n, ...a) => {
      if (n === 8668) {
        start.resolve([cb, a[0]]);
        return 0;
      }
      return orig(cb, n, ...a);
    });
    let settled = false;
    const work = (path === "network" ? h.feed([{ aweme_id: "X", desc: "a" }]) : h.press()).finally(() => {
      settled = true;
    });
    const [resolve, signal] = await start.promise;
    const { getEventListeners } = await import("node:events");
    const previous = h.state.resetSignal;
    let fresh;
    signal.addEventListener(
      "abort",
      () => {
        fresh = h.feed([{ aweme_id: "new", desc: "new" }]);
      },
      { once: true }
    );
    h.state.resetDiagnosticsAndCaches({ clearSharedStore: true });
    await new Promise((r) => setImmediate(r));
    const atReset = { aborted: signal.aborted, settled };
    resolve();
    await work;
    assert.deepEqual(atReset, { aborted: true, settled: true });
    assert.equal(h.dialogs.length, 0);
    assert.equal(h.store.has("X"), false);
    assert.ok(!h.state.filterBase.getRuleDiagnostics(f));
    assert.deepEqual(await fresh, []);
    assert.equal(h.store.has("new"), true);
    assert.equal(getEventListeners(previous, "abort").length, 0);
    assert.equal(getEventListeners(h.player, "player:activechange").length, 0);
    assert.equal(h.state.resetSignal.aborted, false);
  });

for (const action of ["完整重置", "替换规则"])
  for (const path of ["network", "parse"])
    it(action + "终止在途 Worker 并释放对象 URL " + path, async (t) => {
      const { default: Qmsg } = await import("qmsg");
      t.mock.method(Qmsg, "info", () => {});
      const f = activeRule("pending", "awemeId", "return new Promise(()=>{});");
      f.data.isFunctionHandler = true;
      const h = await fixture(t, { customRules: [f] });
      const worker = globalThis.Worker,
        started = Promise.withResolvers();
      const revoked = t.mock.method(URL, "revokeObjectURL");
      let terminated = 0;
      globalThis.Worker = class {
        postMessage({ id }) {
          started.resolve([this, id]);
        }
        terminate() {
          terminated++;
        }
      };
      t.after(() => {
        if (worker === undefined) delete globalThis.Worker;
        else globalThis.Worker = worker;
      });
      const work = path === "network" ? h.feed([{ aweme_id: "X", desc: "a" }]) : h.press();
      const [instance, id] = await started.promise;
      if (action === "完整重置") h.state.resetDiagnosticsAndCaches({ clearSharedStore: true });
      else h.state.videoFilterRuleStorage.setAllRule([activeRule("new", "desc", "ok")]);
      const released = [terminated, revoked.mock.callCount(), instance.onmessage === null, instance.onerror === null];
      instance.onmessage?.({ data: { id, status: "resolved", value: true } });
      await work;
      assert.deepEqual(released, [1, 1, true, true]);
      assert.equal(terminated, 1);
      assert.equal(h.store.has("X"), action === "替换规则" && path === "network");
      assert.equal(h.dialogs.length, 0);
      assert.ok(!h.state.filterBase.getRuleDiagnostics(f));
      if (action === "替换规则") assert.deepEqual(await h.feed([{ aweme_id: "Y", desc: "no" }]), []);
    });

for (const sibling of [false, true])
  it("BH P2-03 共享结束后两棵子树仍指向同一父节点 " + sibling, async (t) => {
    const { root, head, other, pa, pb, a, b, shared } = makeFiberPairTree();
    const { extractAwemeInfoFromElement } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts");
    const h = await fixture(t, { realPlayer: root, customRules: [activeRule("popular", "commentCount", ">10")] });
    const read = () => h.player.resolveAwemeIdentity(root).awemeInfo.stats.commentCount;
    const counts = [read()];
    await h.press();
    const old = h.dialogs[0];
    pb.child = a;
    shared.current = other;
    counts.push(read());
    pa.child = sibling ? { sibling: b } : b;
    b.return = pa;
    shared.current = head;
    counts.push(read());
    old.btn.other.callback();
    await h.press();
    assert.deepEqual(counts, [15, 15, 1]);
    assert.equal(extractAwemeInfoFromElement(root).stats.commentCount, 1);
    assert.deepEqual(h.views, []);
    assert.equal(h.dialogs.at(-1).btn.other.text, "非命中的规则(1)");
  });

for (const nextId of ["X", "Y"])
  it("BH P2-04 两次提交后更近的组件提供身份 " + nextId, async (t) => {
    const { root, head, other, pa, pb, a, b, shared } = makeFiberPairTree();
    pa.memoizedProps = pb.memoizedProps = a.memoizedProps;
    a.memoizedProps = b.memoizedProps = {};
    const { extractAwemeInfoFromElement } = await runtime.load("/src/main/video/player/DouYinPlayerRuntime.ts");
    const h = await fixture(t, { realPlayer: root, customRules: [activeRule("popular", "commentCount", ">10")] });
    const start = h.player.resolveAwemeIdentity(root);
    await h.press();
    const old = h.dialogs[0];
    b.memoizedProps = { awemeInfo: { awemeId: nextId, stats: { commentCount: 1 } } };
    shared.current = other;
    a.memoizedProps = b.memoizedProps;
    shared.current = head;
    const cached = h.player.resolveAwemeIdentity(root),
      direct = extractAwemeInfoFromElement(root);
    old.btn.other.callback();
    await h.press();
    assert.equal(direct.awemeId, nextId);
    assert.equal(cached.awemeInfo, direct);
    assert.equal(start.context.signal.aborted, nextId === "Y");
    assert.deepEqual(h.views, []);
    assert.equal(h.dialogs.at(-1).btn.other.text, "非命中的规则(1)");
  });

for (const differentKey of [false, true])
  for (const prior of differentKey ? [30, 3] : [null, false, 30, 3])
    it("精简 C5 迟到计数只在改变实际投影时撤销命中和弹窗 " + prior + " differentKey=" + differentKey, async (t) => {
      const h = await fixture(t, { customRules: [activeRule("popular", "commentCount", ">10")] });
      const item = (comment_count) => ({ aweme_id: "X", statistics: { comment_count } });
      h.store.recordNetworkAweme({ ...item(30), desc: "original" });
      const gate = Promise.withResolvers();
      const early = h.feed([item(prior)], () => gate.promise);
      await h.feed([differentKey ? { aweme_id: "X", statistics: { digg_count: 2 } } : item(null)]);
      const hits = h.state.isFilterAwemeInfoListWithOnlyShowFilteredVideo;
      assert.equal(hits.has("X"), true);
      await h.press();
      gate.resolve();
      await early;
      h.dialogs[0].btn.other.callback();
      assert.equal(h.store.getRawSnapshot("X").statistics.comment_count, differentKey ? prior : null);
      assert.equal(h.store.getStats("X").commentCount, prior === 3 ? 3 : 30);
      assert.equal(hits.has("X"), prior !== 3);
      assert.deepEqual(h.views, prior === 3 ? [] : [["popular"]]);
    });

it("精简 B1 单个推荐响应只选择一次规则，连续响应复用计划", async (t) => {
  const h = await fixture(t, { customRules: [activeRule("popular", "commentCount", ">10")] });
  const reads = t.mock.method(h.state, "getFilterRules");
  const start = h.state.filterBase.getPlanCompileCount();
  for (let n = 0; n < 2; n++) {
    const kept = await h.feed(
      [30, 5].map((comment_count, i) => ({ aweme_id: String(i), statistics: { comment_count } }))
    );
    assert.deepEqual(
      kept.map((x) => x.aweme_id),
      ["0"]
    );
  }
  assert.equal(h.state.filterBase.getPlanCompileCount() - start, 1);
  assert.equal(reads.mock.callCount(), 2);
});
