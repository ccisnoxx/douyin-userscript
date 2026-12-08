/**
 * Public facade for video filtering.
 *
 * Keep this module as the stable entry point for settings and `DouYin.ts`;
 * feature-specific behavior lives in state, network, parse-button, and rule-view modules.
 */
import { log } from "@/env";
import {
  defineActionFeature,
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
} from "@/runtime/FeatureRuntime";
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
    douYinFeatureRuntime.registerMany([
      defineActionFeature({
        id: "dy-video-filter-dynamic-values",
        scope: "route",
        order: -20,
        matchRoute: isDouYinNonLiveIndexRoute,
        mount: () => {
          this.ensureDynamicValues();
          return () => {
            this.destroyDynamicValues();
          };
        },
      }),
      defineMenuFeature({
        id: "dy-video-filter-network-hook",
        scope: "route",
        order: -10,
        keys: this.$key.ENABLE_KEY,
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => {
          log.info(`执行视频过滤器`);
          return registerVideoFilterNetworkHook(this.$data);
        },
      }),
      defineMenuFeature({
        id: "dy-video-filter-parse-button",
        scope: "route",
        keys: DouYinVideoFilterSettingRegistry.addParseVideoInfoButton.key,
        matchRoute: isDouYinNonLiveIndexRoute,
        waitDomReady: true,
        trackValues: false,
        mount: () => this.addParseButton(),
      }),
    ]);
  },
  ensureDynamicValues() {
    this.$data.ensureDynamicValues();
  },
  destroyDynamicValues() {
    this.$data.destroyDynamicValues();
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
    douYinFeatureRuntime.register(
      defineMenuFeature({
        id: "dy-video-filter-network-hook",
        scope: "route",
        order: -10,
        keys: this.$key.ENABLE_KEY,
        matchRoute: isDouYinNonLiveIndexRoute,
        trackValues: false,
        mount: () => {
          log.info(`执行视频过滤器`);
          return registerVideoFilterNetworkHook(this.$data);
        },
      })
    );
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
