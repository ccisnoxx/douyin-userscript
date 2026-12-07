import DOMUtils from "@whitesev/domutils";
import type {
  DouYinVideoAwemeInfoWithDOM,
  DouYinVideoAwemeInfoWithNetWork,
  DouYinVideoConversionInfo,
} from "../../../../types/DouYinVideoType";
import type { DouYinVideoFilterRule, DouYinVideoFilterRuleDynamicOption } from "./DouYinVideoFilterTypes";
import { AwemeInfoTransformer } from "./AwemeInfoTransformer";
import {
  FilterRuleEngine,
  type FilterAwemeCheckResult,
  type FilterBatchPerfMetrics,
  type FilterRuleCheckConfig,
} from "./FilterRuleEngine";
import type { FilterRuleDiagnostic } from "./FilterDiagnosticsStore";

export class DouYinVideoFilterBase {
  private static readonly transformer = new AwemeInfoTransformer();
  private static readonly ruleEngine = new FilterRuleEngine(DouYinVideoFilterBase.transformer);

  $data = {
    dislike_request_queue: <string[]>[],
  };

  private get transformer() {
    return DouYinVideoFilterBase.transformer;
  }

  private get ruleEngine() {
    return DouYinVideoFilterBase.ruleEngine;
  }

  /**
   * 获取模板数据
   */
  getTemplateData(): DouYinVideoConversionInfo {
    return this.transformer.getTemplateData();
  }
  /**
   * 解析awemeInfo转为规则过滤的字典
   * @param awemeInfo 视频信息结构
   * @param from awemeInfo是否来自页面上的，否则就是来自网络的
   * @param showLog 是否显示日志输出
   */
  parseAwemeInfoDictData(
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    showLog: boolean = false
  ): DouYinVideoConversionInfo {
    return this.transformer.parseAwemeInfoDictData(awemeInfo, from, showLog);
  }
  /**
   * 根据视频信息，判断是否需要屏蔽
   * @param config 校验信息
   * @param ruleDynamicOption 动态规则的配置信息
   */
  async checkFilterWithRule(
    config: FilterRuleCheckConfig,
    ruleDynamicOption: DouYinVideoFilterRuleDynamicOption
  ): Promise<boolean> {
    return this.ruleEngine.checkFilterWithRule(config, ruleDynamicOption);
  }
  hasAsyncHandler(rules: DouYinVideoFilterRule[]): boolean {
    return this.ruleEngine.hasAsyncHandler(rules);
  }
  /**
   * 纯同步检测视频是否可以屏蔽（仅用于不含自定义函数规则的快路径）
   */
  checkAwemeInfoIsFilterSync<T extends boolean = false>(
    rules: DouYinVideoFilterRule[],
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName?: string,
    batchMetrics?: FilterBatchPerfMetrics
  ): FilterAwemeCheckResult<T> {
    return this.ruleEngine.checkAwemeInfoIsFilterSync(
      rules,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      batchMetrics
    );
  }
  /**
   * 检测视频是否可以屏蔽，可以屏蔽返回true
   * @param rules 规则
   * @param awemeInfo 视频信息结构
   * @param from awemeInfo是否来自页面上的，否则就是来自网络的
   * @param isQueryAllMatchedFilterRules 是否获取所有命中的规则，默认false
   */
  async checkAwemeInfoIsFilter<T extends boolean = false>(
    rules: DouYinVideoFilterRule[],
    awemeInfo: DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName?: string,
    batchMetrics?: FilterBatchPerfMetrics
  ): Promise<FilterAwemeCheckResult<T>> {
    return this.ruleEngine.checkAwemeInfoIsFilter(
      rules,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      batchMetrics
    );
  }
  invalidateRule(ruleUuid?: string) {
    this.ruleEngine.invalidateRule(ruleUuid);
  }
  invalidateAllRules() {
    this.ruleEngine.invalidateAll();
  }
  clearRuleDiagnostics() {
    this.ruleEngine.clearDiagnostics();
  }
  getRuleDiagnostics(ruleUuid: string): FilterRuleDiagnostic | undefined;
  getRuleDiagnostics(): FilterRuleDiagnostic[];
  getRuleDiagnostics(ruleUuid?: string) {
    if (ruleUuid) {
      return this.ruleEngine.getDiagnostics(ruleUuid);
    }
    return this.ruleEngine.getDiagnostics();
  }
  /**
   * 发送请求-不感兴趣
   * @param rule 命中的规则
   * @param awemeInfo 视频信息结构
   */
  async sendDislikeVideo(rule: DouYinVideoFilterRule, awemeInfo: DouYinVideoAwemeInfoWithNetWork) {
    // if (!matchedFilterOption) {
    // 	return;
    // }
    // if (!matchedFilterOption.data.autoSendDisLikeRequest) {
    // 	// 未开启发送不感兴趣的请求
    // 	return;
    // }
    // const webid = Panel.getValue<string>("dy-webid");
    // if (typeof webid !== "string") {
    // 	return;
    // }
    // if (utils.isNull(webid)) {
    // 	return;
    // }
    // /** 对视频信息进行解析出需要的字典信息 */
    // const transformAwemeInfo = this.parseAwemeInfoDictData(awemeInfo);
    // if (transformAwemeInfo.isLive) {
    // 	// 不对广告进行处理
    // 	return;
    // }
    // if (transformAwemeInfo.isAds) {
    // 	// 不对直播进行处理
    // 	return;
    // }
    // const awemeId = transformAwemeInfo.awemeId;
    // if (utils.isNull(awemeId)) {
    // 	return;
    // }
    // this.concurrencyAsyncQueue.enqueue(async () => {
    // 	await DouYinAwemeApi.dislike(awemeId, webid);
    // });
  }
  /**
   * 移除视频
   */
  removeAweme(videoList: any[], deleteIndex: number): void;
  removeAweme($video: HTMLElement): void;
  removeAweme(...args: any[]) {
    if (args.length === 1) {
      const $video = args[0];
      if ($video != null && $video instanceof HTMLElement) {
        DOMUtils.remove($video);
      }
    } else if (args.length === 2) {
      const videoList = args[0];
      const deleteIndex = args[1];
      if (typeof deleteIndex === "number") {
        const item = videoList[deleteIndex];
        if (item != null && item instanceof Element) {
          DOMUtils.remove(item);
        }
        videoList.splice(deleteIndex, 1);
      }
    }
  }
}
