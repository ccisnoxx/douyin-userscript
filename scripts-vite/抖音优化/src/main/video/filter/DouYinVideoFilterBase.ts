import type {
  DouYinVideoAwemeInfoWithDOM,
  DouYinVideoAwemeInfoWithNetWork,
  DouYinVideoConversionInfo,
} from "../../../../types/DouYinVideoType";
import type { DouYinVideoFilterRule } from "./DouYinVideoFilterTypes";
import { AwemeInfoTransformer } from "./AwemeInfoTransformer";
import {
  FilterRuleEngine,
  type CompiledRulePlan,
  type FilterAwemeCheckResult,
  type FilterBatchPerfMetrics,
  type FilterRuleExecOptions,
} from "./FilterRuleEngine";
import type { FilterRuleDiagnostic } from "./FilterDiagnosticsStore";

export class DouYinVideoFilterBase {
  private static readonly transformer = new AwemeInfoTransformer();
  private static readonly ruleEngine = new FilterRuleEngine(DouYinVideoFilterBase.transformer);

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
  compileRulePlan(rules: readonly DouYinVideoFilterRule[], cacheKey?: string): CompiledRulePlan {
    return this.ruleEngine.compileRulePlan(rules, cacheKey);
  }
  getPlanCompileCount(): number {
    return this.ruleEngine.getPlanCompileCount();
  }
  getPlanFingerprintCount(): number {
    return this.ruleEngine.getPlanFingerprintCount();
  }
  evaluateAwemeWithPlanSync<T extends boolean = false>(
    plan: CompiledRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName?: string,
    batchMetrics?: FilterBatchPerfMetrics,
    reads?: FilterRuleExecOptions["reads"]
  ): FilterAwemeCheckResult<T> {
    return this.ruleEngine.evaluateAwemeWithPlanSync(
      plan,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      batchMetrics,
      reads
    );
  }
  async evaluateAwemeWithPlan<T extends boolean = false>(
    plan: CompiledRulePlan,
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName?: string,
    batchMetrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<FilterAwemeCheckResult<T>> {
    return this.ruleEngine.evaluateAwemeWithPlan(
      plan,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      batchMetrics,
      execOptions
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
    awemeInfo: DouYinVideoAwemeInfoWithDOM | DouYinVideoAwemeInfoWithNetWork,
    from: "dom" | "network",
    isQueryAllMatchedFilterRules?: T,
    scopeName?: string,
    batchMetrics?: FilterBatchPerfMetrics,
    execOptions?: FilterRuleExecOptions
  ): Promise<FilterAwemeCheckResult<T>> {
    return this.ruleEngine.checkAwemeInfoIsFilter(
      rules,
      awemeInfo,
      from,
      isQueryAllMatchedFilterRules,
      scopeName,
      batchMetrics,
      execOptions
    );
  }
  invalidatePlans(changedIds: string[], retained?: ReadonlySet<string>) {
    this.ruleEngine.invalidatePlans(changedIds, retained);
  }
  get diagnosticRevision() {
    return this.ruleEngine.diagnosticRevision;
  }
  clearRuleDiagnostics() {
    this.ruleEngine.clearDiagnostics();
  }
  getRuleDiagnostics(ruleUuid: string | DouYinVideoFilterRule): FilterRuleDiagnostic | undefined;
  getRuleDiagnostics(): FilterRuleDiagnostic[];
  getRuleDiagnostics(ruleUuid?: string | DouYinVideoFilterRule) {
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
  sendDislikeVideo(_rule: DouYinVideoFilterRule, _awemeInfo: DouYinVideoAwemeInfoWithNetWork): void {
    // Dislike request feature is currently disabled; keep synchronous no-op to avoid per-hit Promise allocation.
  }
}
