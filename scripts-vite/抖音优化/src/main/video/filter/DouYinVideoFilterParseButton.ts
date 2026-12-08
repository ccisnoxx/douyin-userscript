/**
 * Parse-button scanner and click flow for the video filter feature.
 */
import { addStyle, DOMUtils, log, pops } from "@/env";
import { PanelUISize } from "@components/setting/panel-ui-size";
import type { RuleView } from "@components/utils/RuleView";
import Qmsg from "qmsg";
import type {
  DouYinVideoAwemeInfoWithDOM,
  DouYinVideoAwemeInfoWithNetWork,
  DouYinVideoConversionInfo,
} from "../../../../types/DouYinVideoType";
import { douYinAwemeStore } from "../aweme/AwemeStore";
import { douYinPlayerRuntime } from "../player/DouYinPlayerRuntime";
import { PlayerControlExtensionRegistry } from "../player/PlayerControlExtensionRegistry";
import { registerNetworkAwemeConsumer } from "./DouYinVideoFilterNetwork";
import type { DouYinVideoFilterState } from "./DouYinVideoFilterState";
import type { DouYinVideoFilterRule } from "./DouYinVideoFilterTypes";

type VideoFilterParseButtonOptions = {
  state: typeof DouYinVideoFilterState;
  getFilterRules: () => DouYinVideoFilterRule[];
  getRuleViewInstance: () => RuleView<DouYinVideoFilterRule>;
  getTemplateData: () => DouYinVideoFilterRule;
  showView: () => void;
};

export function addVideoFilterParseButton(options: VideoFilterParseButtonOptions) {
  const { state, getFilterRules, getRuleViewInstance, getTemplateData, showView } = options;
  const filterBase = state.filterBase;

  // 按钮的点击回调
  const onClick = async ($container: HTMLElement) => {
    const { awemeInfo } = douYinPlayerRuntime.resolveAwemeIdentity($container);
    if (awemeInfo == null) {
      Qmsg.error("未获取到awemeInfo信息");
      return;
    }
    if (typeof awemeInfo !== "object") {
      Qmsg.error("获取到的awemeInfo信息不是对象");
      return;
    }
    let transformAwemeInfo: DouYinVideoConversionInfo;
    let sourceAwemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork = awemeInfo;
    let isFromNetWork = false;
    log.info("DOM上的的awemeInfo: ", awemeInfo);
    const transformAwemeInfoWithDOM = filterBase.parseAwemeInfoDictData(awemeInfo, "dom", false);
    log.info("DOM上解析出的transformAwemeInfo: ", transformAwemeInfoWithDOM);
    const domAwemeId = transformAwemeInfoWithDOM.awemeId;
    const hotNetworkEntry = typeof domAwemeId === "string" ? douYinAwemeStore.getHotEntry(domAwemeId) : undefined;
    if (hotNetworkEntry) {
      isFromNetWork = true;
      transformAwemeInfo = hotNetworkEntry.transformAwemeInfo;
      sourceAwemeInfo = hotNetworkEntry.awemeInfo;
      log.info(`网络请求的awemeInfo: `, hotNetworkEntry.awemeInfo);
      log.info(`网络请求解析出的transformAwemeInfo: `, hotNetworkEntry.transformAwemeInfo);
    } else if (typeof domAwemeId === "string" && state.networkAwemeInfoMap.has(domAwemeId)) {
      isFromNetWork = true;
      const awemeInfoMapData = state.networkAwemeInfoMap.get(domAwemeId);
      if (awemeInfoMapData) {
        transformAwemeInfo = awemeInfoMapData.transformAwemeInfo;
        sourceAwemeInfo = awemeInfoMapData.awemeInfo;
        log.info(`网络请求的awemeInfo: `, awemeInfoMapData.awemeInfo);
        log.info(`网络请求解析出的transformAwemeInfo: `, transformAwemeInfo);
      } else {
        transformAwemeInfo = transformAwemeInfoWithDOM;
        isFromNetWork = false;
      }
    } else {
      transformAwemeInfo = transformAwemeInfoWithDOM;
    }
    /**
     * 命中的规则
     */
    let targetFilterOption: DouYinVideoFilterRule[] = [];
    let isHasMatchedRules = false;
    if (
      Boolean(state.onlyShowFilteredVideo?.value) &&
      state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.has(transformAwemeInfo.awemeId!)
    ) {
      // 已开启 仅显示被过滤的视频
      // 提取出命中的规则
      isHasMatchedRules = true;
      const matchedFilterOption = state.isFilterAwemeInfoListWithOnlyShowFilteredVideo.get(transformAwemeInfo.awemeId!);
      targetFilterOption = targetFilterOption.concat(matchedFilterOption);
    } else {
      const filterRules = getFilterRules();
      const sourceType = isFromNetWork ? "network" : "dom";
      const filterResult = await filterBase.checkAwemeInfoIsFilter(
        filterRules,
        sourceAwemeInfo,
        sourceType,
        true,
        sourceType
      );
      if (filterResult.matchedFilterRule.length) {
        isHasMatchedRules = true;
        targetFilterOption = targetFilterOption.concat(filterResult.matchedFilterRule);
      } else {
        isHasMatchedRules = false;
        targetFilterOption = targetFilterOption.concat(filterResult.notMatchedFilterRule);
      }
    }
    pops.confirm({
      title: {
        text: `视频awemeInfo（${isFromNetWork ? "NetWork" : "DOM"}）`,
        position: "center",
      },
      content: {
        text: JSON.stringify(transformAwemeInfo, null, 4).trim(),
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
          text: `${isHasMatchedRules ? "" : "非"}命中的规则(${targetFilterOption.length})`,
          type: isHasMatchedRules ? "xiaomi-primary" : "violet",
          callback: () => {
            getRuleViewInstance().showView((data) => {
              const find = targetFilterOption.find((it) => {
                return data.uuid === it.uuid;
              });
              return Boolean(find);
            });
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
      const $orphan = controlsRoot.querySelector<HTMLElement>(".gm-video-filter-parse-btn");
      $orphan?.remove();
      const $btn = createButton(targetKind === "live" ? false : isDyPlayer);
      const listener = DOMUtils.on($btn, "click", async (event) => {
        DOMUtils.preventEvent(event);
        const containerSelector = targetKind === "live" ? '[data-e2e="feed-live"]' : ".basePlayerContainer";
        const $targetContainer = controlsRoot.closest<HTMLElement>(containerSelector);
        if (!$targetContainer) {
          Qmsg.error(`未找到${containerSelector}`);
          return;
        }
        try {
          await onClick($targetContainer);
        } catch (error) {
          log.error("视频过滤器解析信息失败", error);
          Qmsg.error(`解析视频信息失败：${error instanceof Error ? error.message : String(error)}`);
        }
      });
      return {
        element: $btn,
        cleanup() {
          listener.off();
          $btn.remove();
        },
      };
    },
    unmount() {
      DOMUtils.remove(".gm-video-filter-parse-btn");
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
      stopNetworkCollector();
      unregisterExtension();
    },
  ];
}
