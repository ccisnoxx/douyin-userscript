/**
 * Rule-management view factory for the video filter feature.
 */
import { DOMUtils, log, pops, utils } from "@/env";
import { UIInput } from "@components/setting/components/ui-input";
import { UISelectMultiple } from "@components/setting/components/ui-select-multiple";
import { UISwitch } from "@components/setting/components/ui-switch";
import { UITextArea } from "@components/setting/components/ui-textarea";
import { Panel } from "@components/setting/panel";
import { ATTRIBUTE_DEFAULT_VALUE, ATTRIBUTE_KEY, PROPS_STORAGE_API } from "@components/setting/panel-config";
import { RuleView, type RuleViewOption } from "@components/utils/RuleView";
import type { PopsPanelSelectMultipleConfig } from "@components/types/compat";
import Qmsg from "qmsg";
import type { DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilterState } from "./DouYinVideoFilterState";
import { validateDeclarativeRulePattern } from "./FilterRuleEngine";
import type {
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleDynamicOption,
  DouYinVideoFilterRuleOptionScope,
} from "./DouYinVideoFilterTypes";

const generateStorageApi = (data: any) => {
  return {
    get(key: string, defaultValue: any) {
      return data[key] ?? defaultValue;
    },
    set(key: string, value: any) {
      data[key] = value;
    },
  };
};

export const preserveNonFormRuleOptionFields = <T extends DouYinVideoFilterRuleDynamicOption>(
  target: T,
  source?: Partial<DouYinVideoFilterRuleDynamicOption> | null
): T => {
  if (!source) {
    return target;
  }
  if (source.matchMode != null) {
    target.matchMode = source.matchMode;
  }
  if (Array.isArray(source.requiredFields)) {
    target.requiredFields = [...source.requiredFields];
  }
  return target;
};

export function createVideoFilterRuleView(
  state: typeof DouYinVideoFilterState = DouYinVideoFilterState,
  getTemplateData: () => DouYinVideoFilterRule = createVideoFilterRuleTemplateData
) {
  const panelHandlerComponents = pops.fn.PanelHandlerComponents();
  const dynamicOptionSourceMap = new WeakMap<Element, DouYinVideoFilterRuleDynamicOption>();
  const conflict = () => Qmsg.warning("规则已变化、已删除或 UUID 重复，请重新核对");
  // 记录展示时无法唯一定位的行，避免另一页删去其中一条后误改幸存记录。
  const ambiguousRows = new WeakSet<DouYinVideoFilterRule>();
  const ruleViewOption: RuleViewOption<DouYinVideoFilterRule> = {
    title: "视频过滤器",
    data: () => {
      const rows = state.videoFilterRuleStorage.getAllRule();
      const seen = new Map<string, DouYinVideoFilterRule>();
      return rows.map((rule) => {
        const row = { ...rule };
        const first = seen.get(row.uuid);
        if (first) {
          ambiguousRows.add(first);
          ambiguousRows.add(row);
        } else seen.set(row.uuid, row);
        return row;
      });
    },
    getAddData: () => {
      return getTemplateData();
    },
    getDataItemName: (data) => {
      const diagnostic = state.filterBase.getRuleDiagnostics(data);
      if (!diagnostic) {
        return data.name;
      }
      return `${data.name}（命中${diagnostic.hitCount}次${diagnostic.lastError ? "，最近错误" : ""}）`;
    },
    updateData: (data) => {
      const setFlag = state.videoFilterRuleStorage.setRule(data);
      return setFlag;
    },
    deleteData: (data) => {
      return !ambiguousRows.has(data) && state.videoFilterRuleStorage.deleteRule(data);
    },
    reloadItem: (data) => {
      const matches = state.videoFilterRuleStorage.getAllRule().filter((item) => item.uuid === data.uuid);
      return matches.length > 1 ? data : matches[0];
    },
    getData: (data) => {
      const allData = state.videoFilterRuleStorage.getAllRule();
      const findValue = allData.find((item) => item.uuid === data.uuid);
      return findValue ?? data;
    },
    itemControls: {
      enable: {
        enable: true,
        getEnable(data) {
          return data.enable;
        },
        callback: (data, enable) => {
          if (ambiguousRows.has(data) || !state.videoFilterRuleStorage.setEnabled(data.uuid, enable)) conflict();
        },
      },
      edit: {
        enable: true,
        getView: (data, isEdit) => {
          const $fragment = document.createDocumentFragment();
          // 表单控件直接写入传入对象，隔离草稿以保留打开时的比较基准。
          data = isEdit ? structuredClone(data) : getTemplateData();

          // 启用
          const enable_template = UISwitch("启用", "enable", true);
          Reflect.set(enable_template.props!, PROPS_STORAGE_API, generateStorageApi(data));
          const { $el: $enable } = panelHandlerComponents.createSectionContainerItem_switch(enable_template);

          // 规则名称
          const name_template = UIInput("规则名称", "name", "", "", void 0, "必填");
          Reflect.set(name_template.props!, PROPS_STORAGE_API, generateStorageApi(data));
          const { $el: $name } = panelHandlerComponents.createSectionContainerItem_input(name_template);

          // 作用域
          const scope_template = UISelectMultiple<DouYinVideoFilterRuleOptionScope>(
            "作用域",
            "scope",
            [],
            (
              [
                {
                  text: "所有",
                  value: "all",
                },
                {
                  text: "精选",
                  value: "xhr-module",
                },
                {
                  text: "推荐",
                  value: "xhr-tab",
                },
                {
                  text: "关注",
                  value: "xhr-follow",
                },
                {
                  text: "朋友",
                  value: "xhr-familiar",
                },
                {
                  text: "搜索",
                  value: "xhr-search",
                },
                {
                  text: "用户主页",
                  value: "xhr-userHome",
                },
                {
                  text: "混合信息",
                  value: "xhr-mix",
                },
                {
                  text: "相关推荐",
                  value: "xhr-related",
                },
                // {
                //   text: "视频",
                //   value: "xhr-video",
                // },
              ] as PopsPanelSelectMultipleConfig<DouYinVideoFilterRuleOptionScope>["data"]
            ).map((it) => {
              const result: PopsPanelSelectMultipleConfig<DouYinVideoFilterRuleOptionScope>["data"]["0"] = {
                ...it,
                value: it.value as DouYinVideoFilterRuleOptionScope,
              };
              if (result.value !== "all") {
                // result.disable = function (value, allSelectedInfo) {
                // 	return allSelectedInfo.some(
                // 		(selectInfo) => selectInfo.value === "all"
                // 	);
                // };
              }
              return result;
            }),
            void 0,
            "选择需要在xxx上生效的作用域"
          );
          Reflect.set(scope_template.props!, PROPS_STORAGE_API, generateStorageApi(data.data));
          const { $el: $scope } = panelHandlerComponents.createSectionContainerItem_select_multiple(scope_template);

          // const autoSendDisLikeRequest_template = UISwitch(
          // 	"是否自动发送不感兴趣请求",
          // 	"autoSendDisLikeRequest",
          // 	false,
          // 	void 0,
          // 	"beta测试阶段"
          // );
          // Reflect.set(
          // 	autoSendDisLikeRequest_template.props!,
          // 	PROPS_STORAGE_API,
          // 	generateStorageApi(data.data)
          // );
          // const { $el: $autoSendDisLikeRequest } = panelHandlerComponents.createSectionContainerItem_switch(
          //   autoSendDisLikeRequest_template
          // );

          const filterBase = state.filterBase;
          const douYinVideoHandlerInfoKey = <(keyof DouYinVideoConversionInfo)[]>(
            Object.keys(filterBase.getTemplateData())
          );
          /**
           * 生成动态的元素
           * @param storageData 存储的数据
           */
          const createDynamicItemNode = (
            storageData: DouYinVideoFilterRule["data"] | DouYinVideoFilterRuleDynamicOption
          ) => {
            // 属性名
            const ruleNameDefaultValue: (keyof DouYinVideoConversionInfo)[] = Array.isArray(storageData["ruleName"])
              ? storageData["ruleName"]
              : [storageData["ruleName"]];
            const ruleName_template = UISelectMultiple<keyof DouYinVideoConversionInfo>(
              "属性名",
              "ruleName",
              ruleNameDefaultValue,
              douYinVideoHandlerInfoKey.map((item) => {
                return {
                  text: item,
                  value: item,
                };
              }),
              void 0,
              "选择需要的属性名 "
            );
            Reflect.set(ruleName_template.props!, PROPS_STORAGE_API, generateStorageApi(storageData));
            const { $el: $ruleName } =
              panelHandlerComponents.createSectionContainerItem_select_multiple(ruleName_template);

            // 自定义函数处理
            const isFunctionHandler_template_valueChange = (_: any, enableValue: boolean) => {
              if (enableValue) {
                // 开启
                // 将下面的属性值的介绍改变
                DOMUtils.html($ruleValueLeftMainText, `自定义函数`);
                DOMUtils.html($ruleValueLeftDescText, `返回值必须为boolean值`);
              } else {
                // 关闭
                // 将下面的属性值的介绍恢复
                DOMUtils.html($ruleValueLeftMainText, ruleValue_template.text);
                DOMUtils.html($ruleValueLeftDescText, ruleValue_template.description ?? "");
              }
            };
            const isFunctionHandler_template = UISwitch(
              "是否使用自定义函数处理",
              "isFunctionHandler",
              false,
              void 0,
              "执行自定义函数来判断是否进行过滤",
              void 0,
              false,
              isFunctionHandler_template_valueChange
            );
            Reflect.set(isFunctionHandler_template.props!, PROPS_STORAGE_API, generateStorageApi(storageData));
            const { $el: $ownFunctionHandler } =
              panelHandlerComponents.createSectionContainerItem_switch(isFunctionHandler_template);

            // 属性值
            const ruleValue_template = UITextArea("属性值", "ruleValue", "", "如果是字符串，可正则，注意转义", void 0);
            Reflect.set(ruleValue_template.props!, PROPS_STORAGE_API, generateStorageApi(storageData));
            const { $el: $ruleValue } = panelHandlerComponents.createSectionContainerItem_textarea(ruleValue_template);
            const $ruleValueLeftMainText = $ruleValue.querySelector<HTMLElement>(".pops-panel-item-left-main-text")!;
            const $ruleValueLeftDescText = $ruleValue.querySelector<HTMLElement>(".pops-panel-item-left-desc-text")!;

            // 备注
            const remarks_template = UITextArea("备注", "remarks", "", "", void 0);
            Reflect.set(remarks_template.props!, PROPS_STORAGE_API, generateStorageApi(storageData));
            const { $el: $remarks } = panelHandlerComponents.createSectionContainerItem_textarea(remarks_template);

            // 值初始化
            if (storageData.isFunctionHandler) {
              isFunctionHandler_template_valueChange(null, isFunctionHandler_template.getValue());
            }
            return [$ruleName, $ownFunctionHandler, $ruleValue, $remarks];
          };

          // 动态属性
          const $dynamicContainer = DOMUtils.createElement("div", {
            className: "rule-form-ulist-dynamic",
            innerHTML: /*html*/ `
							<div class="rule-form-ulist-dynamic__inner"></div>
							<div class="pops-panel-button pops-panel-button-no-icon">
								<button class="pops-panel-button_inner" type="button" data-type="default">
									<i class="pops-bottom-icon" is-loading="false"></i>
									<span class="pops-panel-button-text">添加额外属性</span>
								</button>
							</div>
							`,
          });
          const $dynamicInner = $dynamicContainer.querySelector<HTMLElement>(".rule-form-ulist-dynamic__inner")!;
          const $addDynamicButton = $dynamicContainer.querySelector<HTMLButtonElement>(".pops-panel-button")!;

          /**
           * 添加动态项
           */
          const addDynamicElementItem = (
            dynamicData: DouYinVideoFilterRuleDynamicOption = {
              ruleName: [],
              isFunctionHandler: false,
              ruleValue: "",
              remarks: "",
            }
          ) => {
            const $dynamicUListContainer = DOMUtils.createElement("div", {
              className: "rule-form-ulist-dynamic__inner-container",
              innerHTML: /*html*/ `
									<div class="dynamic-control-delete">
										<div class="pops-panel-button pops-panel-button-no-icon">
											<button class="pops-panel-button_inner" type="button" data-type="danger">
												<i class="pops-bottom-icon" is-loading="false"></i>
												<span class="pops-panel-button-text">×</span>
											</button>
										</div>
									</div>
									<ul class="dynamic-forms"></ul>
								`,
            });
            dynamicOptionSourceMap.set($dynamicUListContainer, dynamicData);
            /** 删除按钮 */
            const $dynamicDelete = $dynamicUListContainer.querySelector<HTMLDivElement>(".dynamic-control-delete")!;
            // 设置删除事件
            DOMUtils.on($dynamicDelete, "click", (event) => {
              DOMUtils.preventEvent(event);
              DOMUtils.remove($dynamicUListContainer);
              if (Array.isArray(data.dynamicData)) {
                const findIndex = data.dynamicData.findIndex((it) => it == dynamicData);
                if (findIndex !== -1) {
                  data.dynamicData.splice(findIndex, 1);
                }
              }
            });
            /** 动态添加的项 */
            const $dynamicUList = $dynamicUListContainer.querySelector<HTMLUListElement>(".dynamic-forms")!;
            const dynamicItemNodes = createDynamicItemNode(dynamicData);
            $dynamicUList.append(...dynamicItemNodes);
            $dynamicInner.appendChild($dynamicUListContainer);
          };
          // 设置添加动态项的点击事件
          DOMUtils.on($addDynamicButton, "click", (event) => {
            DOMUtils.preventEvent(event);
            addDynamicElementItem();
          });

          // 初始化的动态项
          if (Array.isArray(data.dynamicData)) {
            for (let index = 0; index < data.dynamicData.length; index++) {
              const moreDataItem = data.dynamicData[index];
              addDynamicElementItem(moreDataItem);
            }
          }

          $fragment.append(
            $enable,
            $name,
            $scope,
            // $autoSendDisLikeRequest,
            ...createDynamicItemNode(data.data),
            $dynamicContainer
          );
          return $fragment;
        },
        onsubmit: async ($form, isEdit, editData) => {
          // 提交表单
          const $ulist_li = $form.querySelectorAll<HTMLLIElement>(".rule-form-ulist > li");
          const data: DouYinVideoFilterRule = getTemplateData();
          if (isEdit && editData) {
            data.uuid = editData.uuid;
            preserveNonFormRuleOptionFields(data.data, editData.data);
          }
          $ulist_li.forEach(($li) => {
            const viewConfig = Reflect.get($li, panelHandlerComponents.$data.nodeStoreConfigKey);
            if (!viewConfig) {
              return;
            }
            const attrs = Reflect.get(viewConfig, "attributes");
            if (!attrs) {
              return;
            }
            const storageApi = Reflect.get($li, PROPS_STORAGE_API);
            const key = Reflect.get(attrs, ATTRIBUTE_KEY);
            const defaultValue = Reflect.get(attrs, ATTRIBUTE_DEFAULT_VALUE);
            const value = storageApi.get(key, defaultValue);
            if (Reflect.has(data, key)) {
              Reflect.set(data, key, value);
            } else if (Reflect.has(data.data, key)) {
              Reflect.set(data.data, key, value);
            } else {
              log.error(`${key}不在数据中`);
            }
          });
          // 添加的动态属性
          $form.querySelectorAll<HTMLLIElement>(".rule-form-ulist-dynamic__inner-container").forEach(($inner) => {
            const dynamicData = {} as DouYinVideoFilterRuleDynamicOption;
            $inner.querySelectorAll(".dynamic-forms > li").forEach(($li) => {
              const viewConfig = Reflect.get($li, panelHandlerComponents.$data.nodeStoreConfigKey);
              if (!viewConfig) {
                return;
              }
              const attrs = Reflect.get(viewConfig, "attributes");
              if (!attrs) {
                return;
              }
              const storageApi = Reflect.get($li, PROPS_STORAGE_API);
              const key = Reflect.get(attrs, ATTRIBUTE_KEY);
              const defaultValue = Reflect.get(attrs, ATTRIBUTE_DEFAULT_VALUE);
              const value = storageApi.get(key, defaultValue);
              Reflect.set(dynamicData, key, value);
            });
            preserveNonFormRuleOptionFields(dynamicData, dynamicOptionSourceMap.get($inner));
            data.dynamicData!.push(dynamicData);
          });
          if (data.name.trim() === "") {
            Qmsg.error("规则名称不能为空");
            return {
              success: false,
              data: data,
            };
          }
          if (data.data.scope.length === 0) {
            Qmsg.error("请选择作用域");
            return {
              success: false,
              data: data,
            };
          }
          if (data.data.ruleName.length === 0) {
            Qmsg.error("请选择属性名");
            return {
              success: false,
              data: data,
            };
          }
          if (data.data.ruleValue.trim() === "") {
            Qmsg.error((data.data.isFunctionHandler ? "自定义函数" : "属性值") + "不能为空");
            return {
              success: false,
              data: data,
            };
          }
          const mainRegexError = validateDeclarativeRulePattern(data.data);
          if (mainRegexError) {
            Qmsg.error(`主规则正则表达式无效：${mainRegexError.message}`);
            return {
              success: false,
              data: data,
            };
          }
          if (Array.isArray(data.dynamicData)) {
            for (let index = 0; index < data.dynamicData.length; index++) {
              const dynamicItem = data.dynamicData[index];
              const hasRuleName = Array.isArray(dynamicItem.ruleName)
                ? dynamicItem.ruleName.length > 0
                : typeof dynamicItem.ruleName === "string" && dynamicItem.ruleName.trim() !== "";
              if (!hasRuleName) {
                Qmsg.error(`第 ${index + 1} 条额外属性请选择属性名`);
                return {
                  success: false,
                  data: data,
                };
              }
              if (typeof dynamicItem.ruleValue !== "string" || dynamicItem.ruleValue.trim() === "") {
                Qmsg.error(
                  `第 ${index + 1} 条额外属性的${dynamicItem.isFunctionHandler ? "自定义函数" : "属性值"}不能为空`
                );
                return {
                  success: false,
                  data: data,
                };
              }
              const dynamicRegexError = validateDeclarativeRulePattern(dynamicItem);
              if (dynamicRegexError) {
                Qmsg.error(`第 ${index + 1} 条额外属性正则表达式无效：${dynamicRegexError.message}`);
                return {
                  success: false,
                  data: data,
                };
              }
            }
          }
          let successFlag: boolean = false;
          if (isEdit) {
            // 编辑、修改
            successFlag =
              !!editData && !ambiguousRows.has(editData) && state.videoFilterRuleStorage.setRule(data, editData);
            if (!successFlag) conflict();
          } else {
            // 新增、添加
            successFlag = state.videoFilterRuleStorage.addRule(data);
          }
          return {
            success: successFlag,
            data: data,
          };
        },
        style: /*css*/ `
          .pops-panel-textarea textarea{
              height: 150px;
          }
					.pops-panel-item-left-desc-text{
						line-height: normal;
						margin-top: 6px;
						font-size: 0.8em;
						color: rgb(108, 108, 108);
					}
					.rule-form-ulist-dynamic{
						--button-margin-top: 0px;
						--button-margin-right: 0px;
						--button-margin-bottom: 0px;
						--button-margin-left: 0px;
						display: flex;
						flex-direction: column;
						align-items: flex-start;
						padding: 5px 20px;
					}
					.rule-form-ulist-dynamic__inner{
						width: 100%;
					}
					.rule-form-ulist-dynamic__inner-container{
						display: flex;
						align-items: center;
					}
					.dynamic-forms{
						width: 100%;
					}
					.pops-panel-textarea textarea{
						height: 60px;
						min-height: 60px;
						width: 250px;
						max-width: 400px;
						min-width: 250px;
						resize: auto;
						transition: unset;
					}
          li[data-key="isFunctionHandler"]:has(.pops-panel-switch-is-checked) + li[data-key="ruleValue"] .pops-panel-textarea {
            flex: 1;
            justify-items: end;
          }
          li[data-key="isFunctionHandler"]:has(.pops-panel-switch-is-checked) + li[data-key="ruleValue"] textarea {
            height: 200px;
            width: calc(100% - 100px);
            max-width: unset;
          }
          `,
        width: () => {
          return window.innerWidth > 700 ? "700px" : "88vw";
        },
      },
      delete: {
        enable: true,
        deleteCallBack: async (data) => {
          const deleted = await ruleViewOption.deleteData(data);
          if (!deleted) conflict();
          return Boolean(deleted);
        },
      },
    },
    bottomControls: {
      filter: {
        enable: true,
        option: [
          {
            name: "全部",
            value: "",
            selectedCallBack(config) {
              Panel.setValue("dy-video-ui-rule-filter-option-external-index", config.value);
            },
            filterCallBack() {
              return true;
            },
          },
          {
            name: "已启用",
            value: "external-enabled",
            selectedCallBack(config) {
              Panel.setValue("dy-video-ui-rule-filter-option-external-index", config.value);
            },
            filterCallBack(data) {
              return data.enable;
            },
          },
          {
            name: "未启用",
            value: "external-notEnabled",
            selectedCallBack(config) {
              Panel.setValue("dy-video-ui-rule-filter-option-external-index", config.value);
            },
            filterCallBack(data) {
              return !data.enable;
            },
          },
        ],
        inputOption: [
          {
            name: "规则名称",
            value: "rule-name",
            selectedCallBack(config) {
              Panel.setValue("dy-video-ui-rule-filter-option-rule-index", config.value);
            },
            filterCallBack(data, searchText) {
              const text = String(data.name ?? "");
              try {
                return Boolean(text.match(searchText));
              } catch {
                return text.toLowerCase().includes(searchText.toLowerCase());
              }
            },
          },
          {
            name: "属性值",
            value: "rule-ruleValue",
            selectedCallBack(config) {
              Panel.setValue("dy-video-ui-rule-filter-option-rule-index", config.value);
            },
            filterCallBack(data, searchText) {
              const text = String(data.data.ruleValue ?? "");
              try {
                return Boolean(text.match(searchText));
              } catch {
                return text.toLowerCase().includes(searchText.toLowerCase());
              }
            },
          },
          {
            name: "备注",
            value: "rule-remarks",
            selectedCallBack(config) {
              Panel.setValue("dy-video-ui-rule-filter-option-rule-index", config.value);
            },
            filterCallBack(data, searchText) {
              const text = String(data.data.remarks ?? "");
              try {
                return Boolean(text.match(searchText));
              } catch {
                return text.toLowerCase().includes(searchText.toLowerCase());
              }
            },
          },
        ],
      },
      clear: {
        enable: true,
        isCurrent: (displayed) => {
          if (state.videoFilterRuleStorage.matchesStoredRules(displayed)) return true;
          Qmsg.warning("规则已变化或格式异常，未清空。请核对最新规则后再确认");
          return false;
        },
        callback: (expected) => {
          if (state.videoFilterRuleStorage.clearAllRule(expected)) return true;
          Qmsg.warning("规则已变化或格式异常，未清空。请核对最新规则后再确认");
          return false;
        },
      },
    },
  };
  const ruleView = new RuleView(ruleViewOption);
  return ruleView;
}

export function showVideoFilterRuleView(ruleView: RuleView<DouYinVideoFilterRule>) {
  ruleView.showView({
    external: Panel.getValue("dy-video-ui-rule-filter-option-external-index"),
    rule: Panel.getValue("dy-video-ui-rule-filter-option-rule-index"),
  });
}

export function createVideoFilterRuleTemplateData(): DouYinVideoFilterRule {
  return {
    uuid: utils.generateUUID(),
    enable: true,
    name: "",
    data: {
      scope: [],
      // autoSendDisLikeRequest: false,
      ruleName: "nickname",
      isFunctionHandler: false,
      ruleValue: "",
      remarks: "",
    },
    dynamicData: [],
  };
}
