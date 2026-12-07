/**
 * Public facade for video filtering.
 *
 * Keep this module as the stable entry point for settings and `DouYin.ts`;
 * feature-specific behavior lives in state, network, parse-button, and rule-view modules.
 */
import { DOMUtils, log } from "@/env";
import { DouYinLifecycle, type DouYinLifecycleCleanupResult } from "@/lifecycle/DouYinLifecycle";
import { DouYinRouter } from "@/router/DouYinRouter";
import { Panel } from "@components/setting/panel";
import { registerVideoFilterNetworkHook } from "./DouYinVideoFilterNetwork";
import { addVideoFilterParseButton } from "./DouYinVideoFilterParseButton";
import { DouYinVideoFilterSettingRegistry } from "./DouYinVideoFilterSettingsRegistry";
import {
  createVideoFilterRuleTemplateData,
  createVideoFilterRuleView,
  showVideoFilterRuleView,
} from "./DouYinVideoFilterRuleView";
import { DOUYIN_VIDEO_FILTER_ENABLE_KEY, DouYinVideoFilterState } from "./DouYinVideoFilterState";
import type { DouYinVideoFilterRule, DouYinVideoFilterRuleOptionScope } from "./DouYinVideoFilterTypes";

export const DouYinVideoFilter = {
  $key: {
    ENABLE_KEY: DOUYIN_VIDEO_FILTER_ENABLE_KEY,
  },
  $data: DouYinVideoFilterState,
  init() {
    if (DouYinRouter.isLive()) {
      DouYinLifecycle.cleanup("dy-video-filter-network-hook", "feature");
      DouYinLifecycle.cleanup("dy-video-filter-parse-button", "feature");
      Panel.deleteExecMenuOnce(this.$key.ENABLE_KEY);
      Panel.deleteExecMenuOnce(DouYinVideoFilterSettingRegistry.addParseVideoInfoButton.key);
      this.destroyDynamicValues();
      return;
    }
    this.ensureDynamicValues();
    this.execFilter();
    DOMUtils.onReady(() => {
      if (DouYinRouter.isLive()) {
        return;
      }
      Panel.execMenuOnce(DouYinVideoFilterSettingRegistry.addParseVideoInfoButton.key, () => {
        return this.registerFeatureLifecycle("dy-video-filter-parse-button", () => this.addParseButton());
      });
    });
  },
  ensureDynamicValues() {
    this.$data.ensureDynamicValues();
  },
  destroyDynamicValues() {
    this.$data.destroyDynamicValues();
  },
  registerFeatureLifecycle(id: string, run: () => DouYinLifecycleCleanupResult) {
    DouYinLifecycle.register(id, "feature", run);
    return () => {
      DouYinLifecycle.cleanup(id, "feature");
    };
  },
  trimNetworkAwemeInfoMap(maxLength: number) {
    return this.$data.trimNetworkAwemeInfoMap(maxLength);
  },
  resetDiagnosticsAndCaches() {
    this.$data.resetDiagnosticsAndCaches();
  },
  /**
   * 获取过滤规则（启用状态）
   * @param scopeName 作用域 不传入的话就是全部规则
   * @param [useEnableRule=true] 是否使用启用状态的规则，true：启用状态的规则，false：所有规则
   */
  getFilterRules(scopeName?: DouYinVideoFilterRuleOptionScope, useEnableRule: boolean = true) {
    return this.$data.getFilterRules(scopeName, useEnableRule);
  },
  /**
   * 执行过滤
   */
  execFilter() {
    Panel.execMenuOnce(this.$key.ENABLE_KEY, () => {
      log.info(`执行视频过滤器`);
      return this.registerFeatureLifecycle("dy-video-filter-network-hook", () => {
        return registerVideoFilterNetworkHook(this.$data);
      });
    });
  },
  /**
   * 添加解析按钮
   */
  addParseButton() {
    return addVideoFilterParseButton({
      state: this.$data,
      getFilterRules: () => this.getFilterRules(),
      getRuleViewInstance: () => this.getRuleViewInstance(),
      getTemplateData: () => this.getTemplateData(),
      showView: () => this.showView(),
    });
  },
  /**
   * 获取规则视图实例
   */
  getRuleViewInstance() {
    return createVideoFilterRuleView(this.$data, () => this.getTemplateData());
  },
  /**
   * 显示视图
   */
  showView() {
    showVideoFilterRuleView(this.getRuleViewInstance());
  },
  /**
   * 获取模板数据
   */
  getTemplateData(): DouYinVideoFilterRule {
    return createVideoFilterRuleTemplateData();
  },
};
