/**
 * Video-filter-specific rule storage boundary.
 *
 * The GM storage key and exported JSON array stay compatible with the old
 * `dy-video-filter-rule` format. Validation only rejects malformed imported
 * entries; it does not migrate or guess missing business fields.
 */
import { DOMUtils, httpx, log, pops, utils } from "@/env";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { PanelUISize } from "@components/setting/panel-ui-size";
import { RuleStorage } from "@components/utils/RuleStorage";
import Qmsg from "qmsg";
import type {
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleDynamicOption,
  FilterRuleProvenance,
  FilterRuleTrustLevel,
} from "./DouYinVideoFilterTypes";
import { validateDeclarativeRulePattern } from "./FilterRuleEngine";
import { computeRuleContentHash, isFunctionHandlerRule, resolveRuleTrustLevel } from "./FilterRuleSandbox";

export { computeRuleContentHash, isFunctionHandlerRule, resolveRuleTrustLevel };

type FilterRuleRepositoryOption = {
  onRulesChanged?: (ruleUuid?: string) => void;
};

type RuleValidationSkipReason = {
  index: number;
  reason: string;
};

const validRuleScopes = new Set([
  "all",
  "xhr-tab",
  "xhr-channel",
  "xhr-follow",
  "xhr-familiar",
  "xhr-module",
  "xhr-userHome",
  "xhr-search",
  "xhr-mix",
  "xhr-related",
  "xhr-video",
]);

const isPlainObject = (value: unknown): value is Record<string, any> => {
  return typeof value === "object" && value != null && !Array.isArray(value);
};

const isNonEmptyString = (value: unknown): value is string => {
  return typeof value === "string" && value.trim() !== "";
};

const isValidRuleName = (value: unknown) => {
  if (typeof value === "string") {
    return value.trim() !== "";
  }
  return Array.isArray(value) && value.length > 0 && value.every((item) => isNonEmptyString(item));
};

const validMatchModes = new Set(["regexp", "includes", "equals"]);

const validateDynamicOption = (value: unknown): value is DouYinVideoFilterRuleDynamicOption => {
  if (!isPlainObject(value)) {
    return false;
  }
  if (!isValidRuleName(value.ruleName)) {
    return false;
  }
  if (!isNonEmptyString(value.ruleValue)) {
    return false;
  }
  if (typeof value.remarks !== "string") {
    return false;
  }
  if (value.isFunctionHandler != null && typeof value.isFunctionHandler !== "boolean") {
    return false;
  }
  if (value.matchMode != null && (typeof value.matchMode !== "string" || !validMatchModes.has(value.matchMode))) {
    return false;
  }
  if (
    value.requiredFields != null &&
    (!Array.isArray(value.requiredFields) || !value.requiredFields.every((field) => isNonEmptyString(field)))
  ) {
    return false;
  }
  return true;
};

const validateImportRule = (value: unknown): value is DouYinVideoFilterRule => {
  if (!isPlainObject(value)) {
    return false;
  }
  if (!isNonEmptyString(value.uuid)) {
    return false;
  }
  if (typeof value.enable !== "boolean") {
    return false;
  }
  if (typeof value.name !== "string") {
    return false;
  }
  if (!isPlainObject(value.data)) {
    return false;
  }
  if (
    !Array.isArray(value.data.scope) ||
    value.data.scope.length === 0 ||
    value.data.scope.some((scope) => !validRuleScopes.has(scope))
  ) {
    return false;
  }
  if (!isValidRuleName(value.data.ruleName)) {
    return false;
  }
  if (!isNonEmptyString(value.data.ruleValue)) {
    return false;
  }
  if (typeof value.data.remarks !== "string") {
    return false;
  }
  if (value.data.isFunctionHandler != null && typeof value.data.isFunctionHandler !== "boolean") {
    return false;
  }
  if (
    value.data.matchMode != null &&
    (typeof value.data.matchMode !== "string" || !validMatchModes.has(value.data.matchMode))
  ) {
    return false;
  }
  if (
    value.data.requiredFields != null &&
    (!Array.isArray(value.data.requiredFields) || !value.data.requiredFields.every((field) => isNonEmptyString(field)))
  ) {
    return false;
  }
  if (value.dynamicData != null) {
    if (!Array.isArray(value.dynamicData)) {
      return false;
    }
    if (value.dynamicData.some((item) => !validateDynamicOption(item))) {
      return false;
    }
  }
  return true;
};

export const applyImportedFunctionRulePolicy = (
  rules: DouYinVideoFilterRule[],
  policy: "enable" | "disable",
  importMeta?: {
    source?: FilterRuleProvenance["source"];
    sourceUrl?: string;
    importedAt?: number;
  }
): DouYinVideoFilterRule[] => {
  const importedAt = importMeta?.importedAt ?? Date.now();
  return rules.map((rule) => {
    const hasFn = isFunctionHandlerRule(rule);
    const trustLevel: FilterRuleTrustLevel = hasFn ? "sandboxed-function" : "declarative";
    const nextRule: DouYinVideoFilterRule = {
      ...rule,
      enable: policy === "disable" && hasFn ? false : rule.enable,
      trustLevel,
      provenance: {
        source: importMeta?.source ?? rule.provenance?.source ?? "file",
        ...(importMeta?.sourceUrl ? { sourceUrl: importMeta.sourceUrl } : {}),
        contentHash: hasFn ? computeRuleContentHash(rule) : undefined,
        importedAt,
        trustLevel,
      },
    };
    return nextRule;
  });
};

const formatFunctionRulePreview = (rule: DouYinVideoFilterRule): string => {
  const snippets: string[] = [];
  if (rule.data.isFunctionHandler) {
    snippets.push(rule.data.ruleValue.trim());
  }
  if (Array.isArray(rule.dynamicData)) {
    rule.dynamicData.forEach((item) => {
      if (item.isFunctionHandler) {
        snippets.push(item.ruleValue.trim());
      }
    });
  }
  const combined = snippets.join(" ; ").replace(/\s+/g, " ");
  return combined.length > 120 ? `${combined.slice(0, 120)}...` : combined;
};

const findInvalidRuleRegexError = (rule: DouYinVideoFilterRule): Error | null => {
  const mainError = validateDeclarativeRulePattern(rule.data);
  if (mainError) {
    return mainError;
  }
  if (Array.isArray(rule.dynamicData)) {
    for (let index = 0; index < rule.dynamicData.length; index++) {
      const dynamicError = validateDeclarativeRulePattern(rule.dynamicData[index]);
      if (dynamicError) {
        return dynamicError;
      }
    }
  }
  return null;
};

export const validateImportRules = (data: unknown[]) => {
  const validRules: DouYinVideoFilterRule[] = [];
  const skippedRules: RuleValidationSkipReason[] = [];
  const seenUuids = new Set<string>();
  data.forEach((item, index) => {
    if (!validateImportRule(item)) {
      skippedRules.push({
        index,
        reason: `第 ${index + 1} 条规则缺少必要字段或字段类型不正确`,
      });
      return;
    }
    if (seenUuids.has(item.uuid)) {
      skippedRules.push({
        index,
        reason: `第 ${index + 1} 条规则与同批次规则 uuid 重复（${item.uuid}）`,
      });
      return;
    }
    const regexError = findInvalidRuleRegexError(item);
    if (regexError) {
      skippedRules.push({
        index,
        reason: `第 ${index + 1} 条规则包含非法正则表达式（${regexError.message}）`,
      });
      return;
    }
    seenUuids.add(item.uuid);
    validRules.push(item);
  });
  return {
    validRules,
    skippedRules,
  };
};

export class FilterRuleRepository {
  private readonly storage = new RuleStorage<DouYinVideoFilterRule>({
    STORAGE_API_KEY: "dy-video-filter-rule",
  });
  private readonly option: FilterRuleRepositoryOption;

  constructor(option: FilterRuleRepositoryOption = {}) {
    this.option = option;
  }

  getAllRule() {
    return this.storage.getAllRule();
  }

  setAllRule(rules: DouYinVideoFilterRule[]) {
    this.storage.setAllRule(rules);
    this.option.onRulesChanged?.();
  }

  setRule(rule: DouYinVideoFilterRule) {
    const flag = this.storage.setRule(rule);
    if (flag) {
      this.option.onRulesChanged?.(rule.uuid);
    }
    return flag;
  }

  addRule(rule: DouYinVideoFilterRule) {
    const flag = this.storage.addRule(rule);
    if (flag) {
      this.option.onRulesChanged?.(rule.uuid);
    }
    return flag;
  }

  deleteRule(rule: DouYinVideoFilterRule | string) {
    const ruleUuid = typeof rule === "string" ? rule : rule.uuid;
    const flag = this.storage.deleteRule(rule);
    if (flag) {
      this.option.onRulesChanged?.(ruleUuid);
    }
    return flag;
  }

  clearAllRule() {
    this.storage.clearAllRule();
    this.option.onRulesChanged?.();
  }

  importRules(importEndCallBack?: () => void) {
    const $alert = pops.alert({
      title: {
        text: "请选择导入方式",
        position: "center",
      },
      content: {
        text: /*html*/ `
                    <div class="btn-control" data-mode="local">本地导入</div>
                    <div class="btn-control" data-mode="network">网络导入</div>
                    <div class="btn-control" data-mode="clipboard">剪贴板导入</div>
                `,
        html: true,
      },
      btn: {
        ok: { enable: false },
        close: {
          enable: true,
          callback(details) {
            details.close();
          },
        },
      },
      mask: { enable: true },
      drag: true,
      width: PanelUISize.info.width,
      height: PanelUISize.info.height,
      style: /*css*/ `
                .btn-control{
                    display: inline-block;
                    margin: 10px;
                    padding: 10px;
                    border: 1px solid #ccc;
                    border-radius: 5px;
                    cursor: pointer;
                }
            `,
    });
    const $local = $alert.$shadowRoot.querySelector<HTMLElement>(".btn-control[data-mode='local']")!;
    const $network = $alert.$shadowRoot.querySelector<HTMLElement>(".btn-control[data-mode='network']")!;
    const $clipboard = $alert.$shadowRoot.querySelector<HTMLElement>(".btn-control[data-mode='clipboard']")!;

    const updateRuleToStorage = async (
      data: unknown[],
      importMeta?: { source: FilterRuleProvenance["source"]; sourceUrl?: string }
    ) => {
      const { validRules, skippedRules } = validateImportRules(data);
      if (!validRules.length) {
        Qmsg.error(`导入失败，${data.length} 条规则均未通过校验`);
        log.error("视频过滤器规则导入校验失败", skippedRules);
        return false;
      }

      let rulesToImport = validRules;
      const enabledFunctionRules = validRules.filter((rule) => rule.enable && isFunctionHandlerRule(rule));
      let disabledFunctionRuleCount = 0;
      if (enabledFunctionRules.length > 0) {
        const previewItems = enabledFunctionRules
          .slice(0, 5)
          .map((rule) => {
            const name = DouYinUtils.escapeHtml(rule.name || rule.uuid);
            const snippet = DouYinUtils.escapeHtml(formatFunctionRulePreview(rule));
            return `<li><strong>${name}</strong>：<code>${snippet}</code></li>`;
          })
          .join("");
        const moreTip =
          enabledFunctionRules.length > 5
            ? `<p style="margin-top: 6px;">其余 ${enabledFunctionRules.length - 5} 条未展开。</p>`
            : "";
        const functionRuleDecision = await new Promise<"disable" | "enable" | "cancel">((resolve) => {
          let settled = false;
          const finish = (decision: "disable" | "enable" | "cancel") => {
            if (settled) {
              return;
            }
            settled = true;
            resolve(decision);
          };
          const $confirm = pops.confirm({
            title: {
              text: "安全确认：包含自定义脚本规则",
              position: "center",
            },
            content: {
              text: /*html*/ `
                <div style="line-height: 1.6; word-break: break-all;">
                  <p>检测到 <strong>${enabledFunctionRules.length}</strong> 条处于启用状态的自定义函数规则。导入的函数规则默认仅运行在受限沙箱模式（无网络请求和页面特权），仍建议先以禁用状态导入并审查代码。</p>
                  <ul style="margin: 8px 0 0 18px; padding: 0;">${previewItems}</ul>
                  ${moreTip}
                </div>
              `,
              html: true,
            },
            btn: {
              ok: {
                text: "以禁用状态导入（推荐）",
                type: "primary",
                callback(details) {
                  details.close();
                  finish("disable");
                },
              },
              other: {
                enable: true,
                text: "仍保持启用导入",
                type: "danger",
                callback(details) {
                  details.close();
                  finish("enable");
                },
              },
              cancel: {
                enable: true,
                text: "取消导入",
                callback(details) {
                  details.close();
                  finish("cancel");
                },
              },
              close: {
                callback(details) {
                  details.close();
                  finish("cancel");
                },
              },
            },
            width: PanelUISize.info.width,
            height: "auto",
            mask: {
              enable: true,
              clickEvent: {
                toClose: false,
              },
            },
            drag: true,
          });
          $confirm?.emitter?.on("pops:before-destory", () => {
            finish("cancel");
          });
        });
        if (functionRuleDecision === "cancel") {
          Qmsg.info("已取消导入");
          return false;
        }
        rulesToImport = applyImportedFunctionRulePolicy(validRules, functionRuleDecision, importMeta);
        if (functionRuleDecision === "disable") {
          disabledFunctionRuleCount = enabledFunctionRules.length;
        }
      } else {
        rulesToImport = applyImportedFunctionRulePolicy(validRules, "enable", importMeta);
      }

      let allData = this.getAllRule();
      const addNewData: typeof allData = [];
      const repeatData: {
        index: number;
        data: (typeof allData)["0"];
      }[] = [];
      let isRepeat = false;
      for (let index = 0; index < rulesToImport.length; index++) {
        const dataItem = rulesToImport[index];
        const findIndex = allData.findIndex((it) => it.uuid === dataItem.uuid);
        if (findIndex !== -1) {
          repeatData.push({
            index: findIndex,
            data: dataItem,
          });
        } else {
          addNewData.push(dataItem);
        }
      }
      if (repeatData.length) {
        const confirmRepeat = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (value: boolean) => {
            if (settled) {
              return;
            }
            settled = true;
            resolve(value);
          };
          const $repeatAlert = pops.alert({
            title: {
              text: "覆盖规则",
              position: "center",
            },
            content: {
              text: `存在相同的uuid的规则 ${repeatData.length}条，是否进行覆盖？`,
              html: true,
            },
            btn: {
              close: {
                callback(details) {
                  details.close();
                  finish(false);
                },
              },
              ok: {
                text: "覆盖",
                callback(details) {
                  details.close();
                  finish(true);
                },
              },
            },
            width: PanelUISize.info.width,
            height: PanelUISize.info.height,
            mask: {
              enable: true,
              clickEvent: {
                toClose: false,
              },
            },
            drag: true,
          });
          $repeatAlert?.emitter?.on("pops:before-destory", () => {
            finish(false);
          });
        });
        if (confirmRepeat) {
          for (const repeatDataItem of repeatData) {
            allData[repeatDataItem.index] = repeatDataItem.data;
          }
          isRepeat = true;
        }
      }

      if (addNewData.length) {
        allData = allData.concat(addNewData);
      }
      this.setAllRule(allData);
      const disabledTip = disabledFunctionRuleCount > 0 ? `，已默认禁用 ${disabledFunctionRuleCount} 条脚本规则` : "";
      const skippedSummary = skippedRules.length
        ? `，跳过 ${skippedRules.length} 条：${skippedRules
            .slice(0, 3)
            .map((item) => item.reason)
            .join("；")}`
        : "";
      Qmsg.success(
        `共 ${data.length} 条规则，合法 ${validRules.length} 条，新增 ${addNewData.length} 条，覆盖 ${
          isRepeat ? repeatData.length : 0
        } 条${disabledTip}${skippedSummary}`
      );
      if (skippedRules.length) {
        log.warn("视频过滤器规则导入跳过项", skippedRules);
      }
      importEndCallBack?.();
      return true;
    };

    const importFile = (
      subscribeText: string,
      importMeta?: { source: FilterRuleProvenance["source"]; sourceUrl?: string }
    ) => {
      return new Promise<boolean>(async (resolve) => {
        const data = utils.toJSON(subscribeText);
        if (!Array.isArray(data)) {
          log.error(data);
          Qmsg.error("导入失败，格式不符合（不是数组）", {
            consoleLogContent: true,
          });
          resolve(false);
          return;
        }
        if (!data.length) {
          Qmsg.error("导入失败，解析出的数据为空", {
            consoleLogContent: true,
          });
          resolve(false);
          return;
        }
        const updateFlag = await updateRuleToStorage(data, importMeta);
        resolve(updateFlag);
      });
    };

    DOMUtils.on($local, "click", (event) => {
      DOMUtils.preventEvent(event);
      $alert.close();
      const $input = DOMUtils.createElement("input", {
        type: "file",
        accept: ".json",
      });
      DOMUtils.on($input, ["propertychange", "input"], () => {
        if (!$input.files?.length) {
          return;
        }
        const uploadFile = $input.files![0];
        const fileReader = new FileReader();
        fileReader.onload = () => {
          importFile(fileReader.result as string, { source: "file" });
        };
        fileReader.readAsText(uploadFile, "UTF-8");
      });
      $input.click();
    });

    DOMUtils.on($network, "click", (event) => {
      DOMUtils.preventEvent(event);
      $alert.close();
      const $prompt = pops.prompt({
        title: {
          text: "网络导入",
          position: "center",
        },
        content: {
          text: "",
          placeholder: "请填写URL",
          focus: true,
        },
        btn: {
          close: {
            enable: true,
            callback(details) {
              details.close();
            },
          },
          ok: {
            text: "导入",
            callback: async (details) => {
              const url = details.text;
              if (utils.isNull(url)) {
                Qmsg.error("请填入完整的url");
                return;
              }
              const $loading = Qmsg.loading("正在获取配置...");
              let response: Awaited<ReturnType<typeof httpx.get>> | undefined;
              try {
                response = await httpx.get(url, {
                  allowInterceptConfig: false,
                });
              } catch (error) {
                log.error("网络导入过滤规则异常", error);
                Qmsg.error("获取配置失败", { consoleLogContent: true });
                return;
              } finally {
                $loading.close();
              }
              if (!response?.status) {
                log.error(response);
                Qmsg.error("获取配置失败", { consoleLogContent: true });
                return;
              }
              const flag = await importFile(response.data.responseText, {
                source: "network",
                sourceUrl: url,
              });
              if (!flag) {
                return;
              }
              details.close();
            },
          },
          cancel: {
            enable: false,
          },
        },
        mask: { enable: true },
        drag: true,
        width: PanelUISize.info.width,
        height: "auto",
      });
      const $promptInput = $prompt.$shadowRoot.querySelector<HTMLInputElement>("input")!;
      const $promptOk = $prompt.$shadowRoot.querySelector<HTMLElement>(".pops-prompt-btn-ok")!;
      DOMUtils.on($promptInput, ["input", "propertychange"], () => {
        const value = DOMUtils.val($promptInput);
        if (value === "") {
          DOMUtils.attr($promptOk, "disabled", "true");
        } else {
          DOMUtils.removeAttr($promptOk, "disabled");
        }
      });
      DOMUtils.onKeyboard($promptInput, "keydown", (keyName, keyValue, otherCodeList) => {
        if (keyName === "Enter" && otherCodeList.length === 0) {
          const value = DOMUtils.val($promptInput);
          if (value !== "") {
            DOMUtils.emit($promptOk, "click");
          }
        }
      });
      DOMUtils.emit($promptInput, "input");
    });

    DOMUtils.on($clipboard, "click", async (event) => {
      DOMUtils.preventEvent(event);
      $alert.close();
      const clipboardInfo = await utils.getClipboardInfo();
      if (clipboardInfo.error != null) {
        Qmsg.error(clipboardInfo.error.toString());
        return;
      }
      if (clipboardInfo.content.trim() === "") {
        Qmsg.warning("获取到的剪贴板内容为空");
        return;
      }
      const flag = await importFile(clipboardInfo.content, { source: "clipboard" });
      if (!flag) {
        return;
      }
    });
  }

  exportRules(fileName = "rule.json") {
    this.storage.exportRules(fileName);
  }
}
