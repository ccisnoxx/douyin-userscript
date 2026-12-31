import { awemeBody, awemeResponseStages } from "./AwemeResponse";
import { waitForRequest } from "@/utils/waitForRequest";
import { isThenable } from "@/utils/isThenable";
import { ApiConfig } from "@/api/ApiConfig";
import { httpx, log, utils } from "@/env";
import { DouYinVideoPlayerSettingRegistry } from "@/main/video/player/DouYinVideoPlayerSettingsRegistry";
import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { PatchScope } from "@/utils/PatchScope";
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
    douYinFeatureRuntime.registerMany([
      {
        id: "dy-network-hook-higher-quality",
        scope: "global",
        order: -80,
        settings: [DouYinVideoPlayerSettingRegistry.hookHigherQuality.key],
        resolveStateKey: ({ settings }) => {
          const key = DouYinVideoPlayerSettingRegistry.hookHigherQuality.key;
          if (settings.isDisabled(key)) {
            return null;
          }
          const mode = resolveVideoQualityHookMode(
            settings.get(key, DouYinVideoPlayerSettingRegistry.hookHigherQuality.defaultValue)
          );
          return mode === "off" ? null : mode;
        },
        mount: ({ settings }) => {
          const mode = resolveVideoQualityHookMode(
            settings.get(
              DouYinVideoPlayerSettingRegistry.hookHigherQuality.key,
              DouYinVideoPlayerSettingRegistry.hookHigherQuality.defaultValue
            )
          );
          if (mode === "off") {
            return;
          }
          return this.hookVideoQuality({ mode });
        },
      },
      defineMenuFeature({
        id: "dy-network-hook-recommend-no-user-profile",
        scope: "global",
        order: -80,
        keys: "dy-hook-recommend-no-user-profile",
        trackValues: false,
        mount: () => this.hookRecommendNoUserProfile(),
      }),
      defineMenuFeature({
        id: "dy-network-hook-disable-report-play-record",
        scope: "global",
        order: -80,
        keys: "dy-video-disableReportPlayRecord",
        trackValues: false,
        mount: () => this.disableReportPlayRecord(),
      }),
    ]);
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
      owner: "higher-quality",
      onError: (error) => {
        log.error("高画质 Hook 还原失败", error);
      },
    });
    this.__videoQualityPatchScope = scope;
    const cleanup = () => {
      if (this.__videoQualityPatchScope === scope) this.__videoQualityPatchScope = null;
      scope.restore();
    };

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
          scope.patchJsonStorageFields(win.localStorage, localAbTestKey, ["data"], {
            exposure_defination: {
              val: 1,
              vid: "",
            },
            has_2k: {
              val: 1,
              vid: "",
            },
            has_hdr: {
              val: 1,
              vid: "",
            },
          });
        }
      } catch (e) {
        log.error("localStorage AB 配置伪装失败", (<Error>e).message);
      }

      const { remove } = ajaxHooker.hook((request) => {
        let url: URL;
        try {
          url = new URL(CommonUtil.fixUrl(request.url));
        } catch {
          return;
        }
        if (!url.pathname.startsWith("/service/2/abtest_config/")) return;
        const upstream = request.response;
        request.response = (response) => {
          const rewrite = () => {
            // 移除请求钩子不会撤销已装入请求的响应回调，等待上游时也可能切换模式。
            if (scope.isRestored) return;
            const data = utils.toJSON(response.responseText);
            if (!data?.data || typeof data.data !== "object" || Array.isArray(data.data)) return;
            data.data.has_2k = { val: 1, vid: "" };
            data.data.has_hdr = { val: 1, vid: "" };
            response.responseText = JSON.stringify(data);
          };
          const result: unknown = upstream?.(response);
          if (isThenable(result)) return Promise.resolve(result).then(rewrite);
          rewrite();
        };
      });
      scope.addCleanup(remove);
    } catch (error) {
      cleanup();
      throw error;
    }

    return cleanup;
  },
  /**
   * 劫持拉取的推荐视频请求，让它不带用户画像来拉取数据
   */
  hookRecommendNoUserProfile() {
    log.info(`劫持拉取的推荐视频请求`);
    let ttwid: string | undefined = undefined;
    let pendingTtwidPromise: Promise<string | undefined> | null = null;
    const refreshTtwidCount = 5;
    let currentRequestCount = 5;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const ensureTtwid = async (): Promise<string | undefined> => {
      if (currentRequestCount < refreshTtwidCount && ttwid) {
        return ttwid;
      }
      if (!pendingTtwidPromise) {
        // ajaxHooker 会等待所有请求回调。停用时也要放行仍在等待初始化的原请求。
        const opening = Promise.resolve().then(() => (signal.aborted ? undefined : ApiConfig.getTtwid()));
        pendingTtwidPromise = waitForRequest(opening, signal)
          .then((nextTtwid) => {
            if (!signal.aborted && nextTtwid) {
              ttwid = nextTtwid;
              currentRequestCount = 0;
            }
            return nextTtwid;
          })
          .catch((error) => {
            log.error("获取 ttwid 失败", error);
            return undefined;
          })
          .finally(() => {
            pendingTtwidPromise = null;
          });
      }
      return pendingTtwidPromise;
    };
    const { remove } = this.ajaxHooker.hook(async (request) => {
      if (signal.aborted) return;
      const url = CommonUtil.fixUrl(request.url);
      let urlInst: URL;
      try {
        urlInst = new URL(url);
      } catch {
        return;
      }
      if (urlInst.pathname.startsWith("/aweme/v1/web/tab/feed")) {
        const activeTtwid = await ensureTtwid();
        if (signal.aborted || !activeTtwid) {
          return;
        }
        currentRequestCount++;

        const pending = httpx.get(url, {
          anonymous: true,
          headers: {
            "User-Agent": utils.getRandomPCUA(),
            Referer: "https://www.douyin.com/?recommend=1",
            Accept: "*/*",
            Cookie: "ttwid=" + activeTtwid,
          },
        });
        const recommendResponsePromise = waitForRequest(pending, signal).catch((error) => {
          if (!signal.aborted) log.error("无画像推荐请求异常，回退原始响应", error);
          return null;
        });
        awemeResponseStages(request).replace = async (response) => {
          try {
            const recommendResponse = await recommendResponsePromise;
            if (!signal.aborted && recommendResponse?.status && recommendResponse?.data) {
              const dataText = recommendResponse.data.responseText || "";
              if (utils.isNull(dataText)) {
                log.error("ttwid 返回空 body（被风控）");
              } else {
                const data = utils.toJSON(dataText);
                if (data?.status_code === 0 && Array.isArray(data.aweme_list)) {
                  awemeBody(response)?.replace(data, dataText);
                }
              }
            }
          } catch (error) {
            log.error("无画像推荐响应解析异常，回退原始响应", error);
          }
        };
      }
    });
    return () => {
      if (signal.aborted) return;
      lifetime.abort();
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

    const scope = new PatchScope({
      owner: "disable-report-play-record",
      onError: (error) => {
        log.error("禁止上报观看记录 Hook 还原失败", error);
      },
    });
    scope.addCleanup(() => {
      remove();
    });
    scope.patchMethod(unsafeWindow.navigator, "sendBeacon", (origBeacon) => {
      return function (this: Navigator, url: string | URL, data?: BodyInit | null) {
        try {
          const rule = matchRule(url);
          if (rule) {
            return true;
          }
        } catch {}
        return origBeacon.call(this, url, data);
      };
    });

    return () => {
      scope.restore();
    };
  },
};
