import { ApiConfig } from "@/api/ApiConfig";
import { httpx, log, utils } from "@/env";
import { DouYinVideoPlayerSettingRegistry } from "@/main/video/player/DouYinVideoPlayerSettingsRegistry";
import { PatchScope } from "@/utils/PatchScope";
import { Panel } from "@components/setting/panel";
import { CommonUtil } from "@components/utils/CommonUtil";
import { unsafeWindow } from "ViteGM";

const WEBGL_VENDOR = 0x1f00;
const WEBGL_RENDERER = 0x1f01;
const WEBGL_UNMASKED_VENDOR = 0x9245;
const WEBGL_UNMASKED_RENDERER = 0x9246;

export type VideoQualityHookMode = "full" | "menu-only" | "off";

const resolveVideoQualityHookMode = (value: unknown): VideoQualityHookMode => {
  if (value === "menu-only" || value === "full" || value === "off") {
    return value;
  }
  return value ? "full" : "off";
};

const findLocalStorageKey = (storage: Storage | null | undefined, prefix: string): string | undefined => {
  if (!storage) {
    return undefined;
  }
  const ownKey = Object.keys(storage).find((key) => key.startsWith(prefix));
  if (ownKey) {
    return ownKey;
  }
  if (typeof storage.length === "number" && typeof storage.key === "function") {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (typeof key === "string" && key.startsWith(prefix)) {
        return key;
      }
    }
  }
  return undefined;
};

export const DouYinNetWorkHook = {
  __ajaxHooker: null as null | ReturnType<typeof utils.ajaxHooker>,
  __videoQualityPatchScope: null as null | PatchScope,
  get ajaxHooker(): ReturnType<typeof utils.ajaxHooker> {
    if (this.__ajaxHooker == null) {
      this.__ajaxHooker = utils.ajaxHooker();
    }
    return this.__ajaxHooker;
  },
  init() {
    Panel.execMenuOnce(DouYinVideoPlayerSettingRegistry.hookHigherQuality.key, (option) => {
      const mode = resolveVideoQualityHookMode(option.value);
      if (mode === "off") {
        return;
      }
      return this.hookVideoQuality({ mode });
    });
    Panel.execMenuOnce("dy-hook-recommend-no-user-profile", () => {
      return this.hookRecommendNoUserProfile();
    });
    Panel.execMenuOnce("dy-video-disableReportPlayRecord", () => {
      return this.disableReportPlayRecord();
    });
  },
  /**
   * 篡改未登录时的响应结果
   */
  hookUserNoLoginResponse() {
    this.ajaxHooker.hook((request) => {
      // const url = CommonUtil.fixUrl(request.url);
      // const urlIns = new URL(url);
      // if (
      // 	(true &&
      // 		urlIns.pathname.startsWith("/aweme/v1/web/user/profile/self/")) ||
      // 	urlIns.pathname.startsWith(
      // 		"/aweme/v1/web/im/resource/list/aggregation"
      // 	) ||
      // 	urlIns.pathname.startsWith("/aweme/v1/web/im/user/active/update/") ||
      // 	urlIns.pathname.startsWith("/aweme/v1/web/im/user/active/config/get")
      // ) {
      // }
      // 其它hook的参数会被覆盖
      const originResponse = request.response;
      request.response = (response) => {
        originResponse && originResponse(response);
        const data = utils.toJSON(response.responseText);
        if (typeof data["status_code"] === "number" && data["status_code"] !== 0) {
          data["status_code"] = 0;
          if (typeof data["status_msg"] === "string") {
            data["status_msg"] = "";
          }
        }
        if (
          typeof data?.["user_collect_count"]?.["status_code"] === "number" &&
          data?.["user_collect_count"]?.["status_code"] !== 0
        ) {
          data["user_collect_count"]["status_code"] = 0;
          if (typeof data?.["user_collect_count"]?.["status_msg"] === "string") {
            data["user_collect_count"]["status_msg"] = "";
          }
        }
        response.responseText = JSON.stringify(data);
      };
    });
  },
  /**
   * 篡改显示视频清晰度，让其显示最高清晰度
   *
   * - `menu-only`: 仅修改 AB 配置与响应，解锁 2K/4K 菜单选项，不伪装设备/解码能力
   * - `full`: 同时解锁菜单与伪装 MediaCapabilities/硬件/WebGL/codec 能力（默认，兼容历史开关）
   * - `off`: 还原并跳过所有伪装
   */
  hookVideoQuality(options?: {
    mode?: VideoQualityHookMode;
    targetWindow?: typeof unsafeWindow;
    ajaxHooker?: Pick<ReturnType<typeof utils.ajaxHooker>, "hook">;
  }) {
    const mode = options?.mode ?? "full";
    // Prevent stacked wrappers if called again before the prior cleanup ran.
    this.__videoQualityPatchScope?.restore();
    this.__videoQualityPatchScope = null;
    if (mode === "off") {
      return () => {};
    }
    log.info(`篡改显示视频清晰度（模式：${mode}），让其显示最高清晰度`);

    const win = options?.targetWindow ?? unsafeWindow;
    const ajaxHooker = options?.ajaxHooker ?? this.ajaxHooker;

    const scope = new PatchScope({
      onError: (error) => {
        log.error("高画质 Hook 还原失败", error);
      },
    });
    this.__videoQualityPatchScope = scope;

    const patchMethodSafely = <TTarget extends object, TKey extends keyof TTarget>(
      label: string,
      target: TTarget | null | undefined,
      key: TKey,
      createWrapper: (
        original: Extract<TTarget[TKey], (...args: any[]) => any>
      ) => Extract<TTarget[TKey], (...args: any[]) => any>
    ) => {
      try {
        scope.patchMethod(target, key, createWrapper);
      } catch (e) {
        log.error(`${label} 伪装失败`, (<Error>e).message);
      }
    };

    try {
      if (mode === "full") {
        const FAKE_RENDERER = "NVIDIA GeForce RTX 4080/PCIe/SSE2";
        const FAKE_VENDOR = "NVIDIA Corporation";

        // ---------------------------------------------------------------------------
        // 1) MediaCapabilities.decodingInfo —— 播放器最常用：问"这分辨率+编码能流畅解吗"
        //    我们让所有带 video 的查询都返回 supported/smooth/powerEfficient = true
        // ---------------------------------------------------------------------------
        patchMethodSafely(
          "MediaCapabilities.decodingInfo",
          win.MediaCapabilities?.prototype,
          "decodingInfo",
          (orig) => {
            return function (this: MediaCapabilities, cfg: MediaDecodingConfiguration) {
              if (cfg && cfg.video) {
                return Promise.resolve({
                  supported: true,
                  smooth: true,
                  powerEfficient: true,
                } as MediaCapabilitiesDecodingInfo);
              }
              return orig.call(this, cfg);
            };
          }
        );

        // ---------------------------------------------------------------------------
        // 2) 硬件画像：CPU 核数 / 内存 —— 部分播放器据此打"设备档位"
        // ---------------------------------------------------------------------------
        try {
          scope.patchDescriptor(win.navigator, "hardwareConcurrency", {
            get() {
              return 16;
            },
          });
        } catch (e) {
          log.error("hardwareConcurrency 伪装失败", (<Error>e).message);
        }

        try {
          scope.patchDescriptor(win.navigator, "deviceMemory", {
            get() {
              return 64;
            },
          });
        } catch (e) {
          log.error("deviceMemory 伪装失败", (<Error>e).message);
        }

        // ---------------------------------------------------------------------------
        // 3) WebGL 显卡型号 —— 播放器可能读 GPU 字符串做黑名单/白名单判断
        //    直接比对标准 enum 常量，避免每次 getParameter() 调用 getExtension()
        // ---------------------------------------------------------------------------
        const wrapGetParameter = (label: string, proto: WebGLRenderingContext | WebGL2RenderingContext | undefined) => {
          patchMethodSafely(label, proto, "getParameter", (orig) => {
            return function (this: WebGLRenderingContext | WebGL2RenderingContext, pname: GLenum) {
              if (pname === WEBGL_RENDERER || pname === WEBGL_UNMASKED_RENDERER) {
                return FAKE_RENDERER;
              }
              if (pname === WEBGL_VENDOR || pname === WEBGL_UNMASKED_VENDOR) {
                return FAKE_VENDOR;
              }
              return orig.call(this, pname);
            };
          });
        };
        wrapGetParameter("WebGLRenderingContext.getParameter", win.WebGLRenderingContext?.prototype);
        wrapGetParameter("WebGL2RenderingContext.getParameter", win.WebGL2RenderingContext?.prototype);

        // ---------------------------------------------------------------------------
        // 4) canPlayType / MediaSource.isTypeSupported —— 播放器可能先问"这编码能不能播"
        // ---------------------------------------------------------------------------
        patchMethodSafely("HTMLMediaElement.canPlayType", win.HTMLMediaElement?.prototype, "canPlayType", (orig) => {
          return function (this: HTMLMediaElement, type: string) {
            if (/hev|hvc|av0|av1|vp0|mp4/i.test(type)) {
              return "probably";
            }
            return orig.call(this, type);
          };
        });

        patchMethodSafely("MediaSource.isTypeSupported", win.MediaSource, "isTypeSupported", (orig) => {
          return function (this: typeof MediaSource, type: string) {
            if (/hev|hvc|av0|av1|vp0|mp4/i.test(type)) {
              return true;
            }
            return orig.call(this, type);
          };
        });
      }

      try {
        const localAbTestKey = findLocalStorageKey(win.localStorage, "__tea_sdk_ab_version_");
        if (localAbTestKey && win.localStorage) {
          const abTestDataStr = win.localStorage.getItem(localAbTestKey);
          const abTestData = utils.toJSON(abTestDataStr);
          if (abTestData["data"]) {
            abTestData["data"]["exposure_defination"] = {
              val: 1,
              vid: "",
            };
            abTestData["data"]["has_2k"] = {
              val: 1,
              vid: "",
            };
            abTestData["data"]["has_hdr"] = {
              val: 1,
              vid: "",
            };
            scope.patchStorage(win.localStorage, localAbTestKey, JSON.stringify(abTestData));
          }
        }
      } catch (e) {
        log.error("localStorage AB 配置伪装失败", (<Error>e).message);
      }

      const { remove } = ajaxHooker.hook((request) => {
        let urlInst: URL;
        try {
          urlInst = new URL(CommonUtil.fixUrl(request.url));
        } catch {
          return;
        }
        if (urlInst.pathname.startsWith("/service/2/abtest_config/")) {
          // 这个是 ab test的配置
          request.response = (response) => {
            const data = utils.toJSON(response.responseText);
            if (data["data"]) {
              // 2k
              data["data"]["has_2k"] = {
                val: 1,
                vid: "",
              };
              // 4k 应该是
              data["data"]["has_hdr"] = {
                val: 1,
                vid: "",
              };
            }
            response.responseText = JSON.stringify(data);
          };
        }
      });
      scope.addCleanup(() => {
        remove();
      });
    } catch (error) {
      scope.restore();
      if (this.__videoQualityPatchScope === scope) {
        this.__videoQualityPatchScope = null;
      }
      throw error;
    }

    return () => {
      scope.restore();
      if (this.__videoQualityPatchScope === scope) {
        this.__videoQualityPatchScope = null;
      }
    };
  },
  /**
   * 劫持拉取的推荐视频请求，让它不带用户画像来拉取数据
   */
  hookRecommendNoUserProfile() {
    log.info(`劫持拉取的推荐视频请求`);
    let ttwid: string | undefined = undefined;
    const refreshTtwidCount = 5;
    let currentRequestCount = 5;
    const { remove } = this.ajaxHooker.hook(async (request) => {
      const url = CommonUtil.fixUrl(request.url);
      const urlInst = new URL(url);
      if (urlInst.pathname.startsWith("/aweme/v1/web/tab/feed")) {
        if (currentRequestCount >= refreshTtwidCount) {
          // 重新获取ttwid
          ttwid = await ApiConfig.getTtwid();
          currentRequestCount = 0;
          log.success("new ttwid: " + ttwid);
        }
        if (!ttwid) {
          return;
        }
        currentRequestCount++;

        const recommendResponsePromise = httpx.get(url, {
          anonymous: true,
          headers: {
            "User-Agent": utils.getRandomPCUA(),
            Referer: "https://www.douyin.com/?recommend=1",
            Accept: "*/*",
            Cookie: "ttwid=" + ttwid,
          },
        });
        const originResponse = request.response;
        request.response = async (response) => {
          const recommendResponse = await recommendResponsePromise;
          if (recommendResponse.status) {
            const dataText = recommendResponse.data.responseText || "";
            if (utils.isNull(dataText)) {
              log.error("ttwid 返回空 body（被风控）");
            } else {
              const data = utils.toJSON(dataText);
              if (data.status_code === 0 && data.aweme_list) {
                response.responseText = dataText;
              }
            }
          }
          if (typeof originResponse === "function") {
            await originResponse(response);
          }
        };
      }
    });
    return () => {
      remove();
    };
  },
  /**
   * [beta] 禁止上报观看记录
   */
  disableReportPlayRecord() {
    log.info(`[beta] 禁止上报观看记录`);
    const RULES = [
      {
        id: "history_write",
        label: "观看历史写入",
        re: /\/aweme\/v1\/web\/history\/write\//,
        // 实测请求体: author_id=xxx&aweme_id=xxx&pre_item_id=xxx&pre_item_seen=0
        fake: '{"status_code":0,"BaseResp":{"StatusCode":0}}',
      },
      {
        id: "play_progress",
        label: "播放进度上报",
        re: /\/aweme\/v1\/web\/play\/progress\//,
        // 实测请求体: item_duration=205200&item_id=xxx&item_progress=3421 （毫秒）
        fake: '{"status_code":0}',
      },
      {
        id: "aweme_stats",
        label: "播放统计上报",
        re: /\/aweme\/v2\/web\/aweme\/stats\//,
        // 实测请求体: aweme_type=0&item_id=xxx&play_delta=1&source=0
        fake: '{"status_code":0}',
      },
      {
        id: "mcs_events",
        label: "MCS 行为埋点",
        re: /^https?:\/\/mcs\.zijieapi\.com\/list/,
        // 实测含 _be_active（页面活跃时长）、browser_sys_info（设备指纹）、AB 分桶等
        fake: '{"e":0,"sc":1,"tc":1}',
      },
      {
        id: "monitor_browser",
        label: "前端监控上报",
        re: /^https?:\/\/mon\.zijieapi\.com\/monitor_browser\/collect\//,
        fake: "",
      },
      {
        id: "page_turn",
        label: "翻页行为上报",
        re: /\/aweme\/v1\/web\/page\/turn\/offline/,
        fake: '{"status_code":0}',
      },
    ];
    const matchRule = function (url: string | URL) {
      if (!url) return;
      const urlFixed = typeof url == "string" ? CommonUtil.fixUrl(url) : url.toString();
      for (const item of RULES) {
        if (!item.re.test(urlFixed)) continue;
        return item;
      }
      return;
    };

    const { remove } = this.ajaxHooker.hook((request) => {
      const ret = matchRule(request.url);
      if (ret) {
        request.abort = true;
        request.response = (response) => {
          response.responseText = ret.fake;
          (response as typeof response & { text?: string }).text = ret.fake;
        };
      }
    });

    const nav = unsafeWindow.navigator;
    const origBeacon = nav.sendBeacon;
    if (typeof origBeacon === "function") {
      nav.sendBeacon = function (url) {
        try {
          const rule = matchRule(url);
          if (rule) {
            return true;
          }
        } catch {}
        // @ts-expect-error
        return origBeacon.apply(nav, arguments);
      };
    }

    return () => {
      remove();
      nav.sendBeacon = origBeacon;
    };
  },
};
