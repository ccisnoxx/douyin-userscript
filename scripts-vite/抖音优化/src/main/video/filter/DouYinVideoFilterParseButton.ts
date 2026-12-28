/**
 * Parse-button scanner and click flow for the video filter feature.
 */
import { addStyle, DOMUtils, log, pops } from "@/env";
import { PanelUISize } from "@components/setting/panel-ui-size";
import type { RuleView } from "@components/utils/RuleView";
import Qmsg from "qmsg";
import { originalCaption } from "./AwemeInfoTransformer";
import { cloneAndFreezeSnapshot, isFunctionHandlerRule } from "./FilterRuleSandbox";
import type { DouYinVideoConversionInfo, DouYinVideoAwemeInfoWithDOM } from "../../../../types/DouYinVideoType";
import { coldNetworkFields, douYinAwemeStore, summaryFlags, type AwemeSummaryEntry } from "../aweme/AwemeStore";
import { douYinPlayerRuntime, type PlayerRuntimeEventDetail } from "../player/DouYinPlayerRuntime";
import {
  controlKind,
  PLAYER_EXTENSION_SLOT_ATTR,
  PlayerControlExtensionRegistry,
  removeOrphanButton,
} from "../player/PlayerControlExtensionRegistry";
import { registerNetworkAwemeConsumer } from "./DouYinVideoFilterNetwork";
import type { DouYinVideoFilterState } from "./DouYinVideoFilterState";
import type { DouYinVideoFilterRule, DouYinVideoFilterRuleOptionScope } from "./DouYinVideoFilterTypes";

type VideoFilterParseButtonOptions = {
  state: typeof DouYinVideoFilterState;
  getFilterRules: (scope?: DouYinVideoFilterRuleOptionScope) => DouYinVideoFilterRule[];
  getRuleViewInstance: () => RuleView<DouYinVideoFilterRule>;
  getTemplateData: () => DouYinVideoFilterRule;
  showView: () => void;
};

type Snapshot = NonNullable<ReturnType<typeof douYinAwemeStore.getSnapshot>>;

function observedFields(dom: DouYinVideoConversionInfo, summary: AwemeSummaryEntry, snapshot: Snapshot) {
  const result: Partial<DouYinVideoConversionInfo> = {};
  const counts = summary.statsProjection;
  result.commentCount = counts.commentCount ?? dom.commentCount;
  result.diggCount = counts.diggCount ?? dom.diggCount;
  result.collectCount = counts.collectCount ?? dom.collectCount;
  result.shareCount = counts.shareCount ?? dom.shareCount;
  result.desc = summary.desc ?? dom.desc;
  result.originDesc = summary.desc == null ? dom.originDesc : originalCaption(summary.desc);
  result.nickname = summary.nickname ?? dom.nickname;
  for (const field of summaryFlags) {
    result[field] = snapshot.observedFlags.includes(field) ? summary[field] : dom[field];
  }
  return result;
}

function pageInput(awemeInfo: DouYinVideoAwemeInfoWithDOM, summary?: AwemeSummaryEntry, snapshot?: Snapshot) {
  if (!summary || !snapshot) return awemeInfo;
  // 页面文案只补转换值，不能让网络原文缺失的字段重新出现。
  const page = { ...awemeInfo };
  for (const field of ["desc", "author", "statistics", "aweme_type"]) Reflect.deleteProperty(page, field);
  return {
    ...page,
    ...coldNetworkFields(summary, snapshot),
    authorInfo:
      summary.nickname == null ? awemeInfo.authorInfo : { ...awemeInfo.authorInfo, nickname: summary.nickname },
    stats: {
      ...awemeInfo.stats,
      ...Object.fromEntries(Object.entries(summary.statsProjection).filter(([, value]) => value != null)),
    },
  } as DouYinVideoAwemeInfoWithDOM;
}

// 函数能读取未投影的页面字段。只比较交给函数的快照，允许重复引用和环。
function rawPageEvidence(input: DouYinVideoAwemeInfoWithDOM) {
  const references = new Map<object, number>();
  return JSON.stringify(input, (_key, value) => {
    if (value === undefined) return { missing: true };
    if (value === null || typeof value !== "object") return value;
    if (references.has(value)) return { reference: references.get(value) };
    references.set(value, references.size);
    return value;
  });
}

export function addVideoFilterParseButton(options: VideoFilterParseButtonOptions) {
  const { state, getFilterRules, getRuleViewInstance, getTemplateData, showView } = options;
  const filterBase = state.filterBase;
  // 多个播放器可同时挂载，但只有最近一次点击拥有解析结果。
  let active: AbortController | undefined;

  // 按钮的点击回调
  const onClick = async (
    $container: HTMLElement,
    click: AbortController,
    ownsControl: () => boolean,
    liveControls?: HTMLElement
  ) => {
    const { signal } = click;
    const readIdentity = () =>
      liveControls
        ? douYinPlayerRuntime.resolveLiveControl($container, liveControls)
        : douYinPlayerRuntime.resolveAwemeIdentity($container);
    const { awemeInfo, context } = readIdentity();
    if (awemeInfo == null) {
      Qmsg.error("未获取到awemeInfo信息");
      return;
    }
    if (typeof awemeInfo !== "object") {
      Qmsg.error("获取到的awemeInfo信息不是对象");
      return;
    }
    // 首次读取本身可能同步更新播放器身份，读取完成后再订阅该代次的终止信号。
    if (context?.signal.aborted || signal.aborted) return;
    context?.signal.addEventListener("abort", () => click.abort(), { once: true, signal });
    // 直播控件可能位于播放器内部的 feed-live 节点，激活事件用的是外层播放器根。
    const playerRoot = context?.root ?? $container;
    douYinPlayerRuntime.addEventListener(
      "player:activechange",
      (event) => {
        const activePlayer = (event as CustomEvent<PlayerRuntimeEventDetail>).detail.context;
        if (activePlayer.root !== playerRoot) click.abort();
      },
      { signal }
    );
    const domInfo = filterBase.parseAwemeInfoDictData(awemeInfo, "dom", false);
    const id = domInfo.awemeId;
    const hot = typeof id === "string" ? douYinAwemeStore.getHotEntry(id) : undefined;
    const snapshot = typeof id === "string" ? douYinAwemeStore.getSnapshot(id) : undefined;
    const summary = typeof id === "string" ? douYinAwemeStore.getSummary(id) : undefined;
    const isFromNetWork = !!hot;
    // 热层仅依赖用于补齐摘要的页面字段。冷层与纯页面解析还展示 DOM 提供的媒体等字段。
    const fromPage = (dom: DouYinVideoConversionInfo) => {
      const fields = summary && snapshot ? observedFields(dom, summary, snapshot) : {};
      return isFromNetWork ? fields : { ...dom, ...fields };
    };
    const pageValues = fromPage(domInfo);
    const pageEvidence = JSON.stringify(pageValues);
    const transformAwemeInfo = { ...(hot?.transformAwemeInfo ?? domInfo), ...pageValues };
    const displayText = JSON.stringify(transformAwemeInfo, null, 4);
    // 热层原始输入不掺入 DOM 默认值。冷层保留现有 DOM 别名，同时提供确实留存的网络字段。
    const enabled = state.enable?.value;
    const filterRules = enabled ? getFilterRules(snapshot?.scope) : [];
    const usesPageInput = !hot && filterRules.some(isFunctionHandlerRule);
    // 同次点击中所有函数必须使用同一快照，即使页面在两次 await 之间改变又恢复。
    const rawInput =
      hot?.awemeInfo ?? (usesPageInput ? cloneAndFreezeSnapshot(pageInput(awemeInfo, summary, snapshot)) : awemeInfo);
    let rawEvidence: string | undefined;
    const ruleVersion = state.ruleVersion;
    const onlyMatched = state.onlyShowFilteredVideo?.value;
    const isCurrent = () => {
      if (signal.aborted || context?.signal.aborted || !$container.isConnected || !ownsControl()) return false;
      if (
        ruleVersion !== state.ruleVersion ||
        enabled !== state.enable?.value ||
        onlyMatched !== state.onlyShowFilteredVideo?.value
      ) {
        Qmsg.info("规则已变化，请重新解析视频");
        return false;
      }
      if (
        typeof id === "string" &&
        (douYinAwemeStore.getSnapshot(id) !== snapshot || isFromNetWork !== douYinAwemeStore.hasHot(id))
      )
        return false;
      const current = readIdentity();
      // 同代次补挂首个视频会刷新只读快照，真实换代才会更换信号。
      return (
        !signal.aborted &&
        current.context?.root === context?.root &&
        current.context?.generation === context?.generation &&
        current.context?.signal === context?.signal &&
        (current.awemeId ?? current.awemeInfo?.awemeId) === id &&
        !!current.awemeInfo &&
        (rawEvidence === undefined ||
          rawPageEvidence(cloneAndFreezeSnapshot(pageInput(current.awemeInfo, summary, snapshot))) === rawEvidence) &&
        JSON.stringify(fromPage(filterBase.parseAwemeInfoDictData(current.awemeInfo, "dom", false))) === pageEvidence
      );
    };
    let isHasMatchedRules = false;
    let targetFilterOption: DouYinVideoFilterRule[] = [];
    let limited = false;
    if (enabled) {
      const matches = state.isFilterAwemeInfoListWithOnlyShowFilteredVideo;
      let remaining = filterRules;
      if (usesPageInput) {
        limited = !!snapshot?.incompleteRaw;
        rawEvidence = rawPageEvidence(rawInput as DouYinVideoAwemeInfoWithDOM);
      }
      if (onlyMatched && hot && snapshot && id) {
        // 网络只记录首命中。按原行定位已判断的前缀，不能用可能重复的 UUID 定位。
        const first = matches.get(id)?.[0];
        const index = first ? filterRules.indexOf(first) : -1;
        const evaluated = matches.prefix(snapshot);
        const prefix = index >= 0 ? index + 1 : evaluated?.miss ? filterRules.length : 0;
        if (prefix) {
          const fields = evaluated?.fields;
          const changed = Object.entries(pageValues).some(
            ([field, value]) => (!fields || fields.has(field)) && Reflect.get(hot.transformAwemeInfo, field) !== value
          );
          if (!changed) {
            if (index >= 0) targetFilterOption = [filterRules[index]];
            remaining = filterRules.slice(prefix);
          }
        }
      }
      if (remaining.length) {
        const sourceType = isFromNetWork ? "network" : "dom";
        const result = await filterBase.checkAwemeInfoIsFilter(
          remaining,
          rawInput,
          sourceType,
          true,
          snapshot?.scope ?? sourceType,
          undefined,
          { signal, parseProjection: transformAwemeInfo }
        );
        targetFilterOption.push(...result.matchedFilterRule);
      }
      isHasMatchedRules = targetFilterOption.length > 0;
      if (!isHasMatchedRules) targetFilterOption = filterRules;
    }
    if (!isCurrent()) return;
    pops.confirm({
      title: {
        text: `视频awemeInfo（${hot ? "NetWork" : summary ? "网络摘要 + DOM" : "DOM"}${limited ? "，函数评估受限" : ""}）`,
        position: "center",
      },
      content: {
        text: displayText,
        html: false,
      },
      drag: true,
      btn: {
        merge: targetFilterOption.length ? true : false,
        position: targetFilterOption.length ? "space-between" : "flex-end",
        ok: {
          enable: true,
          text: "添加过滤规则",
          callback: () => {
            const ruleView = getRuleViewInstance();
            ruleView.showEditView(false, getTemplateData());
          },
        },
        cancel: {
          enable: true,
          text: "规则管理器",
          callback: () => {
            showView();
          },
        },
        other: {
          enable: Boolean(targetFilterOption.length),
          text: `${isHasMatchedRules ? "命中" : limited ? "待核实" : "非命中"}的规则(${targetFilterOption.length})`,
          type: isHasMatchedRules ? "xiaomi-primary" : "violet",
          callback: () => {
            if (!isCurrent()) return;
            const select = state.videoFilterRuleStorage.selectEvaluatedRules(targetFilterOption);
            if (!select) {
              Qmsg.warning("规则已变化或存在完全重复的记录，无法确定对应规则");
              return;
            }
            // 打开后由管理器按记录内容重新筛选。窗口内编辑一行不应撤销其他行。
            getRuleViewInstance().showView(select);
          },
        },
      },
      mask: {
        enable: true,
        clickEvent: {
          toClose: true,
        },
      },
      width: PanelUISize.setting.width,
      height: PanelUISize.setting.height,
      style: /*css*/ `
				.pops-confirm-content p{
					white-space: break-spaces;
				}
			`,
    });
  };
  /**
   * 创建解析按钮
   */
  const createButton = (isDyPlayer: boolean) => {
    const $btn = DOMUtils.createElement(isDyPlayer ? "dy-icon" : "xg-icon", {
      className: "gm-video-filter-parse-btn",
      innerHTML: /*html*/ `
        <div class="xgplayer-icon ${isDyPlayer ? "douyin-player-icon" : ""}">
          <span role="img" class="semi-icon semi-icon-default">
            <svg
              viewBox="0 0 32 32"
              width="1em"
              height="1em"
              style="font-size: 32px"
              xmlns="http://www.w3.org/2000/svg"
              focusable="false"
              fill="none">
              <g>
                <path
                  stroke="null"
                  fill="currentColor"
                  d="m9.78829,8.17117l1.77477,0l0,1.73974l-1.77477,0l0,4.34935a1.77477,1.73974 0 0 1 -1.77477,1.73974a1.77477,1.73974 0 0 1 1.77477,1.73974l0,4.34935l1.77477,0l0,1.73974l-1.77477,0c-0.9495,-0.23486 -1.77477,-0.78288 -1.77477,-1.73974l0,-3.47948a1.77477,1.73974 0 0 0 -1.77477,-1.73974l-0.88739,0l0,-1.73974l0.88739,0a1.77477,1.73974 0 0 0 1.77477,-1.73974l0,-3.47948a1.77477,1.73974 0 0 1 1.77477,-1.73974m12.42342,0a1.77477,1.73974 0 0 1 1.77477,1.73974l0,3.47948a1.77477,1.73974 0 0 0 1.77477,1.73974l0.88739,0l0,1.73974l-0.88739,0a1.77477,1.73974 0 0 0 -1.77477,1.73974l0,3.47948a1.77477,1.73974 0 0 1 -1.77477,1.73974l-1.77477,0l0,-1.73974l1.77477,0l0,-4.34935a1.77477,1.73974 0 0 1 1.77477,-1.73974a1.77477,1.73974 0 0 1 -1.77477,-1.73974l0,-4.34935l-1.77477,0l0,-1.73974l1.77477,0m-6.21171,10.43844a0.88739,0.86987 0 0 1 0.88739,0.86987a0.88739,0.86987 0 0 1 -0.88739,0.86987a0.88739,0.86987 0 0 1 -0.88739,-0.86987a0.88739,0.86987 0 0 1 0.88739,-0.86987m-3.54955,0a0.88739,0.86987 0 0 1 0.88739,0.86987a0.88739,0.86987 0 0 1 -0.88739,0.86987a0.88739,0.86987 0 0 1 -0.88739,-0.86987a0.88739,0.86987 0 0 1 0.88739,-0.86987m7.0991,0a0.88739,0.86987 0 0 1 0.88739,0.86987a0.88739,0.86987 0 0 1 -0.88739,0.86987a0.88739,0.86987 0 0 1 -0.88739,-0.86987a0.88739,0.86987 0 0 1 0.88739,-0.86987z"
                  clip-rule="evenodd"
                  fill-rule="evenodd" />
              </g>
            </svg>
          </span>
        </div>
        <div class="xg-tips">解析信息</div>
				`,
    });

    if (isDyPlayer) {
      const $tips = $btn.querySelector<HTMLElement>(".xg-tips");
      $tips?.remove();
      const $icon = $btn.querySelector<HTMLElement>(".xgplayer-icon");
      $btn.style.display = "flex";
      $btn.style.alignItems = "center";
      if ($icon) {
        $icon.style.height = "auto";
        $icon.style.lineHeight = "unset";
      }
    }

    return $btn;
  };
  const stopNetworkCollector = registerNetworkAwemeConsumer("parseButton");
  const unregisterExtension = PlayerControlExtensionRegistry.register({
    id: "filter-info",
    order: 20,
    targetKinds: ["video", "live"],
    mount({ controlsRoot, isDyPlayer, targetKind }) {
      removeOrphanButton(controlsRoot, "gm-video-filter-parse-btn");
      const $btn = createButton(targetKind === "live" ? false : isDyPlayer);
      let owned: AbortController | undefined;
      const listener = DOMUtils.on($btn, "click", async (event) => {
        DOMUtils.preventEvent(event);
        if (controlKind(controlsRoot) !== targetKind) return;
        const containerSelector = targetKind === "live" ? '[data-e2e="feed-live"]' : ".basePlayerContainer";
        const $targetContainer = controlsRoot.closest<HTMLElement>(containerSelector);
        if (!$targetContainer) {
          Qmsg.error(`未找到${containerSelector}`);
          return;
        }
        const previous = active;
        const click = new AbortController();
        owned = active = click;
        state.resetSignal.addEventListener("abort", () => click.abort(), { once: true, signal: click.signal });
        previous?.abort();
        // 旧规则的中止回调可能再次点击或卸载当前按钮。
        if (click.signal.aborted || active !== click) return;
        try {
          await onClick(
            $targetContainer,
            click,
            () => {
              const parent = $btn.parentElement;
              return (
                $btn.isConnected &&
                controlKind(controlsRoot) === targetKind &&
                controlsRoot.closest(containerSelector) === $targetContainer &&
                (parent === controlsRoot ||
                  (parent?.parentElement === controlsRoot &&
                    parent.getAttribute(PLAYER_EXTENSION_SLOT_ATTR) === "true"))
              );
            },
            targetKind === "live" ? controlsRoot : undefined
          );
        } catch (error) {
          if (click.signal.aborted) return;
          log.error("视频过滤器解析信息失败", error);
          Qmsg.error(`解析视频信息失败：${error instanceof Error ? error.message : String(error)}`);
        }
      });
      return {
        element: $btn,
        cleanup() {
          listener.off();
          owned?.abort();
          $btn.remove();
        },
      };
    },
  });
  return [
    addStyle(/*css*/ `
      xg-icon.gm-video-filter-parse-btn .xg-tips,
      [data-e2e="living-container"] .gm-video-filter-parse-btn{
        display: none;
      }
			.basePlayerContainer .gm-video-filter-parse-btn{
				margin-left: 4px;
			}
			.basePlayerContainer .gm-video-filter-parse-btn .semi-icon{
				display: flex;
				justify-content: center;
				align-items: center;
			}
      /* 修复搜索结果单列页面 解析按钮的高度错位 */
      .searchControl33px .xg-right-grid xg-icon.gm-video-filter-parse-btn span svg{
				transform: translateY(-6px) !important;
			}`),
    () => {
      active?.abort();
      stopNetworkCollector();
      unregisterExtension();
    },
  ];
}
