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
import { GM_addValueChangeListener, GM_removeValueChangeListener } from "ViteGM";
import type {
  DouYinVideoFilterRule,
  DouYinVideoFilterRuleDynamicOption,
  FilterRuleProvenance,
  FilterRuleTrustLevel,
} from "./DouYinVideoFilterTypes";
import { serializeRule } from "./FilterRuleIdentity";
import { validateDeclarativeRulePattern } from "./FilterRuleEngine";
import { computeRuleContentHash, isFunctionHandlerRule, resolveRuleTrustLevel } from "./FilterRuleSandbox";

export { computeRuleContentHash, isFunctionHandlerRule, resolveRuleTrustLevel };

type FilterRuleRepositoryOption = {
  onRulesChanged?: (changedIds: string[], retained?: ReadonlySet<string>) => void;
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

// 全局配置可绕过普通规则导入。重复的 UUID 不能用于定位单行。
const uniqueRuleIndex = (rules: DouYinVideoFilterRule[], uuid: string) => {
  const index = rules.findIndex((item) => item.uuid === uuid);
  return index >= 0 && rules.some((item, i) => i !== index && item.uuid === uuid) ? -1 : index;
};

export class FilterRuleRepository {
  private readonly storage = new RuleStorage<DouYinVideoFilterRule>({
    STORAGE_API_KEY: "dy-video-filter-rule",
  });
  private readonly option: FilterRuleRepositoryOption;

  constructor(option: FilterRuleRepositoryOption = {}) {
    this.option = option;
  }

  // 本地写入、GM 通知和重挂载都以当前存储为准。延迟或重复通知不会回放旧值。
  private observed: { uuid: string; value: string }[] = [];

  private invalidConfiguration = false;

  private reconcileRules() {
    if (!this.option.onRulesChanged) return;
    const stored = this.readStoredRules();
    if (!stored) {
      // 异常期间只撤销编译计划。保留最后有效的内容，恢复后才能识别真正变更的 UUID。
      if (!this.invalidConfiguration) {
        this.invalidConfiguration = true;
        this.option.onRulesChanged([]);
      }
      return;
    }
    const restored = this.invalidConfiguration;
    this.invalidConfiguration = false;
    const next = stored.map((rule) => ({ uuid: rule.uuid, value: serializeRule(rule) }));
    const previous = this.observed;
    if (!restored && next.length === previous.length && next.every((rule, i) => rule.value === previous[i].value))
      return;
    const versions = (list: typeof next) => {
      const byId = new Map<string, string>();
      for (const { uuid, value } of list) byId.set(uuid, (byId.get(uuid) ?? "") + value);
      return byId;
    };
    const before = versions(previous),
      after = versions(next);
    const ids = new Set([...before.keys(), ...after.keys()]);
    this.observed = next;
    this.option.onRulesChanged(
      [...ids].filter((id) => before.get(id) !== after.get(id)),
      new Set(next.map((row) => row.value))
    );
  }

  listenForChanges() {
    const id = GM_addValueChangeListener(this.storage.option.STORAGE_API_KEY, () => this.reconcileRules());
    try {
      this.reconcileRules();
    } catch (error) {
      GM_removeValueChangeListener(id);
      throw error;
    }
    return () => GM_removeValueChangeListener(id);
  }

  // 全局配置导入绕过规则导入。整份无法解释时停止使用旧计划，保留原值供恢复。
  private readStoredRules() {
    const rules = this.storage.getAllRule();
    if (Array.isArray(rules) && rules.every(validateImportRule)) return rules;
    log.warn("视频过滤规则存储格式异常，已暂停过滤并保留原配置，请检查后重新导入配置");
    return undefined;
  }

  getAllRule() {
    return this.readStoredRules() ?? [];
  }

  setAllRule(rules: DouYinVideoFilterRule[]) {
    this.storage.setAllRule(rules);
    this.reconcileRules();
  }

  // 只提交用户看过的版本。开关独立更新最新记录，不提交整行旧数据。
  setEnabled(uuid: string, enable: boolean) {
    const rules = this.getAllRule();
    const index = uniqueRuleIndex(rules, uuid);
    if (index < 0) return false;
    if (rules[index].enable !== enable) {
      rules[index] = { ...rules[index], enable };
      this.setAllRule(rules);
    }
    return true;
  }

  setRule(rule: DouYinVideoFilterRule, expected?: DouYinVideoFilterRule) {
    const rules = this.getAllRule();
    const index = uniqueRuleIndex(rules, rule.uuid);
    if (index < 0 || (expected && serializeRule(rules[index]) !== serializeRule(expected))) return false;
    rules[index] = rule;
    this.setAllRule(rules);
    return true;
  }

  addRule(rule: DouYinVideoFilterRule) {
    const rules = this.readStoredRules();
    if (!rules || rules.some((item) => item.uuid === rule.uuid)) return false;
    this.setAllRule([...rules, rule]);
    return true;
  }

  deleteRule(rule: DouYinVideoFilterRule | string) {
    const uuid = typeof rule === "string" ? rule : rule.uuid;
    const rules = this.getAllRule();
    const index = uniqueRuleIndex(rules, uuid);
    if (index < 0 || (typeof rule !== "string" && serializeRule(rules[index]) !== serializeRule(rule))) return false;
    rules.splice(index, 1);
    this.setAllRule(rules);
    return true;
  }

  // 全局恢复可能带来重复 UUID。只有与实际求值内容一致且能唯一定位的行才可展示。
  selectEvaluatedRules(targets: DouYinVideoFilterRule[]) {
    const selected = new Set(targets.map(serializeRule));
    const remaining = new Set(selected);
    for (const rule of this.getAllRule()) {
      const key = serializeRule(rule);
      if (selected.has(key) && !remaining.delete(key)) return;
    }
    if (remaining.size) return;
    return (rule: DouYinVideoFilterRule) => selected.has(serializeRule(rule));
  }

  matchesStoredRules(displayed: DouYinVideoFilterRule[]) {
    const rules = this.readStoredRules();
    return !!rules && serializeRule(rules) === serializeRule(displayed);
  }

  clearAllRule(expected?: DouYinVideoFilterRule[]) {
    const rules = this.readStoredRules();
    if (!rules || (expected && serializeRule(rules) !== serializeRule(expected))) return false;
    if (rules.length) this.setAllRule([]);
    return true;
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
      } else {
        rulesToImport = applyImportedFunctionRulePolicy(validRules, "enable", importMeta);
      }

      // 弹窗只确认本次看到的版本，不能用等待前的数组或下标写回。
      const original = new Map<string, string | null>();
      for (const rule of this.getAllRule()) {
        original.set(rule.uuid, original.has(rule.uuid) ? null : serializeRule(rule));
      }
      const duplicateCount = rulesToImport.filter((item) => original.has(item.uuid)).length;
      let confirmRepeat = false;
      if (duplicateCount) {
        confirmRepeat = await new Promise<boolean>((resolve) => {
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
              text: `存在相同的uuid的规则 ${duplicateCount}条，是否进行覆盖？`,
              html: true,
            },
            btn: {
              close: {
                callback(details) {
                  finish(false);
                  details.close();
                },
              },
              ok: {
                text: "覆盖",
                callback(details) {
                  finish(true);
                  details.close();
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
      }

      const stored = this.readStoredRules();
      if (!stored) {
        Qmsg.warning("现有规则格式异常，请先恢复配置，再导入规则");
        return false;
      }
      const latest = [...stored];
      const positions = new Map<string, number>();
      latest.forEach(({ uuid }, index) => positions.set(uuid, positions.has(uuid) ? -1 : index));
      let added = 0;
      let replaced = 0;
      let conflicts = 0;
      for (let i = 0; i < rulesToImport.length; i++) {
        const item = rulesToImport[i];
        const before = original.get(item.uuid);
        if (before !== undefined && !confirmRepeat) continue;
        const index = positions.get(item.uuid);
        if (index === undefined && before === undefined) {
          latest.push(item);
          added++;
        } else if (index === undefined || index < 0 || before !== serializeRule(latest[index])) {
          conflicts++;
          continue;
        } else {
          // 再次导入相同内容时，新生成的导入时间不构成规则变化。
          const { provenance, trustLevel, ...current } = latest[index];
          const { provenance: incoming, trustLevel: incomingTrust, ...candidate } = item;
          if (
            serializeRule(current) === serializeRule(candidate) &&
            (!isFunctionHandlerRule(item) ||
              (trustLevel === incomingTrust &&
                provenance?.source === incoming?.source &&
                provenance?.sourceUrl === incoming?.sourceUrl &&
                provenance?.contentHash === incoming?.contentHash))
          )
            continue;
          latest[index] = item;
          replaced++;
        }
        if (validRules[i].enable && !item.enable) disabledFunctionRuleCount++;
      }
      if (added || replaced) this.setAllRule(latest);
      if (conflicts) Qmsg.warning(`确认期间有 ${conflicts} 条规则已变化，已保留最新状态，请重新核对`);
      const disabledTip =
        disabledFunctionRuleCount > 0 ? `，选择禁用导入的脚本规则 ${disabledFunctionRuleCount} 条` : "";
      const skippedSummary = skippedRules.length
        ? `，跳过 ${skippedRules.length} 条：${skippedRules
            .slice(0, 3)
            .map((item) => item.reason)
            .join("；")}`
        : "";
      Qmsg.success(
        `共 ${data.length} 条规则，合法 ${validRules.length} 条，新增 ${added} 条，覆盖 ${replaced} 条，冲突 ${conflicts} 条${disabledTip}${skippedSummary}`
      );
      if (skippedRules.length) {
        log.warn("视频过滤器规则导入跳过项", skippedRules);
      }
      if (added || replaced) importEndCallBack?.();
      return true;
    };

    const importFile = async (
      subscribeText: string,
      importMeta?: { source: FilterRuleProvenance["source"]; sourceUrl?: string }
    ) => {
      try {
        const data = utils.toJSON(subscribeText);
        if (!Array.isArray(data)) {
          log.error(data);
          Qmsg.error("导入失败，格式不符合（不是数组）", {
            consoleLogContent: true,
          });
          return false;
        }
        if (!data.length) {
          Qmsg.error("导入失败，解析出的数据为空", {
            consoleLogContent: true,
          });
          return false;
        }
        return await updateRuleToStorage(data, importMeta);
      } catch (error) {
        log.error("导入过滤规则失败", error);
        Qmsg.error("导入过滤规则失败，请检查存储和规则数据");
        return false;
      }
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
