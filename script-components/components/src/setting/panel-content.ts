import type { PopsPanelContentConfig, UtilsDictionary } from "../types/compat";
import Qmsg from "qmsg";
import { GM_addValueChangeListener, GM_info, GM_listValues, GM_removeValueChangeListener } from "ViteGM";
import { AnyTouch, DOMUtils, httpx, log, pops, SCRIPT_NAME, utils } from "../env.base";
import { CommonUtil } from "../utils/CommonUtil";
import { withConfigWriteLock } from "./config-write-lock";
import { extraConfigKeys, KEY } from "./panel-config";
import { ConfigImportError, prepareConfigImport, readScriptConfig } from "./panel-config-import";
import { PanelSizeUtil } from "./panel-size-util";
import { PanelUISize } from "./panel-ui-size";

/**
 * 油猴菜单内容配置
 */
const PanelContent = {
  $data: {
    /**
     * @private
     */
    __contentConfig: null as null | UtilsDictionary<number, PopsPanelContentConfig[]>,
    get contentConfig() {
      if (this.__contentConfig == null) {
        this.__contentConfig = new utils.Dictionary<number, PopsPanelContentConfig[]>();
      }
      return this.__contentConfig;
    },
    /**
     * @private
     */
    __defaultBottomContentConfig: [] as PopsPanelContentConfig[],
  },
  /**
   * 设置所有配置项，用于初始化默认的值
   *
   * 如果是第一组添加的话，那么它默认就是设置菜单打开的配置
   * @param configList 配置项
   */
  addContentConfig(configList: PopsPanelContentConfig | PopsPanelContentConfig[]) {
    if (!Array.isArray(configList)) {
      configList = [configList];
    }
    let index = this.$data.contentConfig.keys().length;
    this.$data.contentConfig.set(index, configList);
  },
  /**
   * 获取所有的配置内容，用于初始化默认的值
   */
  getAllContentConfig(): PopsPanelContentConfig[] {
    return this.$data.contentConfig.values().flat();
  },
  /**
   * 获取配置内容
   * @param index 配置索引
   */
  getConfig(index: number = 0): PopsPanelContentConfig[] {
    return this.$data.contentConfig.get(index) ?? [];
  },
  /**
   * 获取左侧底部默认的配置项
   * @param config 配置项
   */
  getDefaultBottomContentConfig(config?: {
    /**
     * 翻译函数
     */
    translateCallback?: (text: string, translateMap?: Record<string, any>) => string;
  }): PopsPanelContentConfig[] {
    if (this.$data.__defaultBottomContentConfig.length) {
      return this.$data.__defaultBottomContentConfig;
    }
    let isDoubleClick = false;
    let timer: number | undefined = void 0;
    /**
     * 翻译函数的回调
     * @param text 文本
     */
    const translateCallback = (text: string, translateMap?: Record<string, any>) => {
      if (config && typeof config.translateCallback === "function") {
        return config.translateCallback(text, translateMap);
      } else {
        if (typeof translateMap === "object" && translateMap) {
          for (const key in translateMap) {
            text = text.replaceAll(`{{${key}}}`, translateMap[key]);
          }
        }
        return text;
      }
    };

    /**
     * 导出至文件
     */
    const exportToFile = (fileName: string, fileData: any) => {
      if (typeof fileData !== "string") {
        fileData = CommonUtil.toStr(fileData);
      }
      const blob = new Blob([fileData]);
      const blobUrl = globalThis.URL.createObjectURL(blob);
      const $anchor = DOMUtils.createElement("a", {
        href: blobUrl,
        download: fileName,
      });
      $anchor.click();
      utils.workerSetTimeout(() => {
        globalThis.URL.revokeObjectURL(blobUrl);
      }, 500);
    };
    /**
     * 双击 - 打开脚本配置
     */
    const dbclick_callback = () => {
      let pending: AbortController | undefined;
      let disposed = false;
      const importConfig = () => {
        if (disposed) return;
        pending?.abort();
        const owner = new AbortController();
        pending = owner;
        const { signal } = owner;
        const before = refreshPreview();
        if (!before) return;
        const importFile = (text: string) => {
          if (signal.aborted) return false;
          const plan = prepareConfigImport(text, before);
          if (!plan) {
            Qmsg.warning(translateCallback("请导入非空的脚本配置 JSON 对象，规则数组请使用规则导入"));
            return false;
          }
          let submitting = false;
          const commit = async (replace: boolean) => {
            if (signal.aborted || submitting) return;
            submitting = true;
            try {
              const result = await withConfigWriteLock((assertActive) => plan.commit(replace, signal, assertActive));
              if (signal.aborted) return;
              if (result === null) Qmsg.warning(translateCallback("其他操作正在写入配置，请核对后重试"));
              else if (result) Qmsg.success(translateCallback("配置导入完毕"));
              else Qmsg.warning(translateCallback("配置已变化，请核对后重新导入"));
            } catch (error) {
              log.error("配置写入失败", error);
              if (error instanceof ConfigImportError) {
                Qmsg.error(
                  translateCallback("导入未完成，逐项读回通过 {{verified}}/{{total}}，请核对当前配置", {
                    verified: error.verified,
                    total: error.total,
                  })
                );
              } else Qmsg.error(translateCallback("配置导入失败，请核对当前配置"));
            } finally {
              owner.abort();
              refreshPreview();
            }
          };
          const message = plan.canReplace
            ? "合并覆盖只更新备份中的设置和存储项。清空后导入会删除备份未包含的设置和存储项。"
            : plan.hasPanel
              ? "仅更新备份中包含的设置和存储项。"
              : "备份不含面板设置，仅覆盖备份中的存储项。现有面板设置将保留。";
          const decision = pops.confirm({
            title: { text: translateCallback("确认导入配置"), position: "center" },
            content: { text: translateCallback(message), html: false },
            btn: {
              ok: { enable: true, text: translateCallback("合并覆盖"), callback: () => commit(false) },
              other: {
                enable: plan.canReplace,
                text: translateCallback("清空后导入"),
                type: "danger",
                callback: () => commit(true),
              },
              cancel: { enable: true, text: translateCallback("取消"), callback: () => owner.abort() },
              close: { enable: true, callback: () => owner.abort() },
            },
            width: PanelUISize.info.width,
            height: "auto",
          });
          const closeDecision = () => decision.close();
          signal.addEventListener("abort", closeDecision, { once: true });
          decision.emitter.on("pops:before-destory", () => {
            signal.removeEventListener("abort", closeDecision);
            owner.abort();
          });
          return true;
        };
        const $alert = pops.alert({
          title: {
            text: translateCallback("请选择导入方式"),
            position: "center",
          },
          content: {
            text: /*html*/ `
            <div class="btn-control" data-mode="local">${translateCallback("本地导入")}</div>
            <div class="btn-control" data-mode="network">${translateCallback("网络导入")}</div>
            <div class="btn-control" data-mode="clipboard">${translateCallback("剪贴板导入")}</div>`,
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
          drag: true,
          mask: {
            enable: true,
          },
          width: PanelUISize.info.width,
          height: PanelUISize.info.height,
          style: /*css*/ `
          .pops{
            max-height: 90dvh;
          }
          .btn-control{
            display: inline-block;
            margin: 10px;
            padding: 10px;
            border: 1px solid #ccc;
            border-radius: 5px;
            cursor: pointer;
          }
          .btn-control:hover{
            color: #409eff;
            border-color: #c6e2ff;
            background-color: #ecf5ff;
          }`,
        });
        /** 本地导入 */
        const $local = $alert.$shadowRoot.querySelector<HTMLElement>(".btn-control[data-mode='local']")!;
        /** 网络导入 */
        const $network = $alert.$shadowRoot.querySelector<HTMLElement>(".btn-control[data-mode='network']")!;
        /** 剪贴板导入 */
        const $clipboard = $alert.$shadowRoot.querySelector<HTMLElement>(".btn-control[data-mode='clipboard']")!;
        let selected = false;
        const selectSource = () => {
          if (selected || signal.aborted) return false;
          selected = true;
          $alert.close();
          return true;
        };
        // 本地导入
        DOMUtils.on($local, "click", (event) => {
          DOMUtils.preventEvent(event);
          if (!selectSource()) return;
          const $input = DOMUtils.createElement("input", {
            type: "file",
            accept: ".json",
          });
          DOMUtils.on($input, "change", () => {
            if (!$input.files?.length) {
              return;
            }
            if (signal.aborted) return;
            const reader = new FileReader();
            const stop = () => reader.abort();
            signal.addEventListener("abort", stop, { once: true });
            reader.onloadend = () => {
              signal.removeEventListener("abort", stop);
              if (signal.aborted) return;
              if (reader.error) Qmsg.error(translateCallback("配置文件读取失败"));
              else importFile(reader.result as string);
            };
            reader.readAsText($input.files[0], "UTF-8");
          });
          $input.click();
        });
        // 网络导入
        DOMUtils.on($network, "click", (event) => {
          DOMUtils.preventEvent(event);
          if (!selectSource()) return;
          let closed = false;
          let loading: ReturnType<typeof Qmsg.loading> | undefined;
          let request: ReturnType<typeof httpx.get> | undefined;
          const release = () => {
            loading?.close();
            loading = undefined;
            request?.abort?.();
            request = undefined;
          };
          const updateControls = () => {
            $promptInput.readOnly = !!loading;
            $promptOk.disabled = !!loading || !$promptInput.value.trim();
          };
          const cancel = () => {
            if (closed) return;
            closed = true;
            signal.removeEventListener("abort", closePrompt);
            owner.abort();
            release();
          };
          const $prompt = pops.prompt({
            title: {
              text: translateCallback("网络导入"),
              position: "center",
            },
            content: {
              text: "",
              placeholder: translateCallback("请填写URL"),
              focus: true,
            },
            btn: {
              close: {
                enable: true,
                callback(details) {
                  cancel();
                  details.close();
                },
              },
              ok: {
                text: translateCallback("导入"),
                callback: async (details) => {
                  if (closed || loading) return;
                  const url = details.text.trim();
                  if (!url) return;
                  loading = Qmsg.loading(translateCallback("正在获取配置..."));
                  updateControls();
                  try {
                    request = httpx.get(url, { allowInterceptConfig: false });
                    const response = await request;
                    if (signal.aborted) return;
                    if (!response.status) {
                      Qmsg.error(translateCallback("获取配置失败"));
                      return;
                    }
                    request = undefined;
                    if (importFile(response.data.responseText)) {
                      closed = true;
                      signal.removeEventListener("abort", closePrompt);
                      details.close();
                    }
                  } catch (error) {
                    if (!signal.aborted) {
                      log.error("配置导入失败", error);
                      Qmsg.error(translateCallback("配置导入失败"));
                    }
                  } finally {
                    request = undefined;
                    release();
                    if (!closed) updateControls();
                  }
                },
              },
              cancel: {
                enable: false,
              },
            },
            drag: true,
            mask: {
              enable: true,
            },
            width: PanelUISize.info.width,
            height: "auto",
            style: /*css*/ `
            .pops{
              max-height: 90dvh;
            }
            `,
          });
          const $promptInput = $prompt.$shadowRoot.querySelector<HTMLInputElement>("input")!;
          const $promptOk = $prompt.$shadowRoot.querySelector<HTMLButtonElement>(".pops-prompt-btn-ok")!;
          const closePrompt = () => {
            cancel();
            $prompt.close();
          };
          signal.addEventListener("abort", closePrompt, { once: true });
          $prompt.emitter.on("pops:before-destory", cancel);
          DOMUtils.on($promptInput, ["input", "propertychange"], updateControls);
          DOMUtils.onKeyboard($promptInput, "keydown", (keyName, keyValue, otherCodeList) => {
            if (keyName === "Enter" && !otherCodeList.length && !$promptOk.disabled) DOMUtils.emit($promptOk, "click");
          });
          updateControls();
        });
        // 剪贴板导入
        DOMUtils.on($clipboard, "click", async (event) => {
          DOMUtils.preventEvent(event);
          if (!selectSource()) return;
          const clipboardText = await CommonUtil.getClipboardText();
          if (signal.aborted) return;
          if (clipboardText.trim() === "") {
            Qmsg.warning(translateCallback("获取到的剪贴板内容为空"));
            return;
          }
          importFile(clipboardText);
        });
      };
      /**
       * 导出配置
       */
      const exportConfig = (
        fileName: string = `${SCRIPT_NAME}_panel-setting-${utils.formatTime(Date.now(), "yyyy_MM_dd_HH_mm_ss")}.json`,
        fileData: any
      ) => {
        const $alert = pops.alert({
          title: {
            text: translateCallback("请选择导出方式"),
            position: "center",
          },
          content: {
            text: /*html*/ `
            <div class="btn-control" data-mode="export-to-file">${translateCallback("导出至文件")}</div>
            <div class="btn-control" data-mode="export-to-clipboard">${translateCallback("导出至剪贴板")}</div>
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
          drag: true,
          mask: {
            enable: true,
          },
          width: PanelUISize.info.width,
          height: PanelUISize.info.height,
          style: /*css*/ `
          .pops{
            max-height: 90dvh;
          }
          .btn-control{
            display: inline-block;
            margin: 10px;
            padding: 10px;
            border: 1px solid #ccc;
            border-radius: 5px;
            cursor: pointer;
          }
          .btn-control:hover{
            color: #409eff;
            border-color: #c6e2ff;
            background-color: #ecf5ff;
          }`,
        });
        const $exportToFile = $alert.$shadowRoot.querySelector<HTMLElement>(
          ".btn-control[data-mode='export-to-file']"
        )!;
        const $exportToClipboard = $alert.$shadowRoot.querySelector<HTMLElement>(
          ".btn-control[data-mode='export-to-clipboard']"
        )!;
        DOMUtils.on($exportToFile, "click", (event) => {
          DOMUtils.preventEvent(event);
          try {
            exportToFile(fileName, fileData);
            $alert.close();
          } catch (error: any) {
            Qmsg.error(error.toString(), { consoleLogContent: true });
          }
        });
        DOMUtils.on($exportToClipboard, "click", async () => {
          const result = await utils.copy(fileData);
          if (result) {
            Qmsg.success(translateCallback("复制成功"));
            $alert.close();
          } else {
            Qmsg.error(translateCallback("复制失败"));
          }
        });
      };
      const $dialog = pops.confirm({
        title: {
          text: translateCallback("配置"),
          position: "center",
        },
        content: {
          text: /*html*/ `<textarea name="config-value" id="config" readonly></textarea>`,
          html: true,
        },
        btn: {
          ok: {
            enable: true,
            type: "primary",
            text: translateCallback("导入"),
            callback() {
              importConfig();
            },
          },
          cancel: {
            enable: true,
            text: translateCallback("导出"),
            callback() {
              if (refreshPreview()) exportConfig(void 0, $textarea.value);
            },
          },
        },
        width: PanelSizeUtil.width < 450 ? "90vw" : "450px",
        height: "auto",
        style: /*css*/ `
          .pops{
            max-height: 90dvh;
          }
          .pops-content textarea {
            --textarea-bd-color: #dcdfe6;
            display: inline-block;
            resize: vertical;
            padding: 5px 15px;
            margin: 0;
            line-height: normal;
            box-sizing: border-box;
            color: #606266;
            border: 0;
            border-radius: 0;
            outline: none;
            -webkit-appearance: none;
            -moz-appearance: none;
            appearance: none;
            background: none;
            width: 100%;
            height: 100%;
            appearance: none;
            resize: none;
          }
          .pops-content textarea{
            height: 500px;
          }
          .pops-content textarea:focus {
            --textarea-bd-color: #3677f0;
          }
          .pops-content textarea:hover {
            --textarea-bd-color: #c0c4cc;
          }
        `,
      });
      const $textarea = $dialog.$shadowRoot.querySelector<HTMLTextAreaElement>("textarea")!;
      const listeners = new Map<string, ReturnType<typeof GM_addValueChangeListener>>();
      const refreshPreview = () => {
        if (disposed) return;
        let config;
        try {
          config = readScriptConfig();
        } catch (error) {
          $textarea.value = "";
          log.error("配置读取失败", error);
          Qmsg.error(translateCallback("配置读取失败，请重新核对"));
          return;
        }
        for (const key of [KEY, ...extraConfigKeys, ...Object.keys(config)]) {
          if (!listeners.has(key) && typeof GM_addValueChangeListener === "function") {
            listeners.set(key, GM_addValueChangeListener(key, refreshPreview));
          }
        }
        $textarea.value = JSON.stringify(config, null, 2);
        return config;
      };
      $dialog.emitter.on("pops:before-destory", () => {
        disposed = true;
        pending?.abort();
        for (const id of listeners.values()) GM_removeValueChangeListener(id);
        listeners.clear();
      });
      if (typeof GM_listValues !== "function")
        Qmsg.warning(translateCallback("不支持函数GM_listValues，仅导出菜单配置"));
      refreshPreview();
    };
    /**
     * 单击 - 打开脚本反馈页面
     */
    const click_callback = () => {
      const script = GM_info?.script;
      const supportURL = (script && "supportURL" in script && script.supportURL) || script?.namespace;
      if (typeof supportURL === "string" && utils.isNotNull(supportURL)) {
        window.open(supportURL, "_blank");
      }
    };
    return [
      {
        id: "script-version",
        title: translateCallback(`版本：{{version}}`, {
          version: GM_info?.script?.version || translateCallback("未知"),
        }),
        isBottom: true,
        views: [],
        clickFirstCallback() {
          return false;
        },
        afterRender(config) {
          /* 是否是双击 */
          const anyTouch = new AnyTouch(config.$asideLiElement);
          anyTouch.on("tap", function () {
            clearTimeout(timer);
            timer = void 0;
            if (isDoubleClick) {
              isDoubleClick = false;
              /* 判定为双击 */
              dbclick_callback();
            } else {
              timer = setTimeout(() => {
                isDoubleClick = false;
                // 判断为单击
                click_callback();
              }, 200);
              isDoubleClick = true;
            }
          });
        },
      },
    ];
  },
  /**
   * 设置左侧底部默认的配置项
   */
  setDefaultBottomContentConfig(config: PopsPanelContentConfig[]) {
    this.$data.__defaultBottomContentConfig = config;
  },
};

export { PanelContent };
