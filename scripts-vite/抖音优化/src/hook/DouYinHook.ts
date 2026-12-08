import { cookieManager, DOMUtils, log, utils } from "@/env";
import { DouYinLiveMessage } from "@/main/live/DouYinLiveMessage";
import { DouYinLiveMessageFilter } from "@/main/live/DouYinLiveMessageFilter";
import { DouYinRouter } from "@/router/DouYinRouter";
import { defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { DouYinElementUtil } from "@/utils/DouYinElementUtil";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { PatchScope } from "@/utils/PatchScope";
import { Panel } from "@components/setting/panel";
import { unsafeWindow } from "ViteGM";

export const DouYinHook = {
  $data: {},
  init() {
    douYinFeatureRuntime.registerMany([
      defineMenuFeature({
        id: "dy-hook-keyboard",
        scope: "global",
        order: 1000,
        keys: "hookKeyboard",
        trackValues: false,
        mount: () => DouYinHook.hookKeyboard(),
      }),
      defineMenuFeature({
        id: "dy-cookie-remove-ac",
        scope: "global",
        order: -90,
        keys: "dy-cookie-remove__ac__",
        trackValues: false,
        mount: () => {
          this.removeCookie();
        },
      }),
    ]);
  },
  /**
   * 移除Cookie
   */
  removeCookie() {
    const cookieNameList = ["__ac_signature", "__ac_referer", "__ac_nonce"];
    cookieNameList.forEach((cookieName) => {
      cookieManager.delete(
        {
          name: cookieName,
          firstPartyDomain: "",
        },
        (error) => {
          if (error) {
            log.error(`移除Cookie失败 ==> ${cookieName}`, error);
          } else {
            log.success(`移除Cookie成功 ==> ${cookieName}`);
          }
        }
      );
    });
  },
  /**
   * 劫持按键监听
   */
  hookKeyboard() {
    type KeyboardOtherCodeName = "ctrl" | "alt" | "meta" | "shift";
    /**
     * 是否忽略处理
     *
     * 检测是否是在.pops组件库内的输入控件（input、textarea）内或者评论区输入框等...
     * @returns
     * + true 忽略
     */
    const isIgnore = ($target?: HTMLElement): boolean => {
      return DouYinUtils.isIgnoreKeyboardTarget($target);
    };
    let timeId: number;

    /**
     * @returns
     * + true 阻止触发
     */
    const callback = (keyboardEvent: KeyboardEvent) => {
      let flag = false;
      if (DouYinRouter.isLiveUCenter()) {
        return flag;
      }
      /** 键值字符串 */
      const code = keyboardEvent.code;
      /** 组合键列表 */
      const otherCodeList: KeyboardOtherCodeName[] = [];
      if (keyboardEvent.ctrlKey) {
        otherCodeList.push("ctrl");
      }
      if (keyboardEvent.altKey) {
        otherCodeList.push("alt");
      }
      if (keyboardEvent.metaKey) {
        otherCodeList.push("meta");
      }
      if (keyboardEvent.shiftKey) {
        otherCodeList.push("shift");
      }

      if (isIgnore()) {
        // 忽略
        flag = false;
        return flag;
      }

      let keyboardConfigList: {
        enableKey: string;
        code: string[];
        otherCodeList?: KeyboardOtherCodeName[];
        /**
         * @returns
         * + true: 自动阻止触发
         */
        callback?: (option: {
          code: string;
          otherCodeList: KeyboardOtherCodeName[];
          keyboardEvent: KeyboardEvent;
        }) => void | true;
      }[] = [
        {
          // 取消赞|空格
          enableKey: "dy-keyboard-hook-likeOrDislike",
          code: ["KeyZ", "Space"],
          callback(option) {
            if (option.code === "KeyZ") return true;
            // 必须是空格时才执行下面的
            if (option.code !== "Space") return;
            if (DouYinRouter.isChat() || DouYinRouter.isLive()) return;
            utils.workerClearTimeout(timeId);
            if (isIgnore()) return;
            timeId = utils.workerSetTimeout(() => {
              const videosInViewVideoList = DouYinElementUtil.getInViewVideo();
              const playInViewList = DouYinElementUtil.getInViewPlayButton();
              if (!videosInViewVideoList.length && !playInViewList.length) {
                log.error("未找到在可视区域内的视频或播放按钮");
                return;
              }
              const video = videosInViewVideoList[0];
              const player = playInViewList[0];
              if (video) {
                const $video = videosInViewVideoList[0].$el;
                if ($video.paused) {
                  log.info(`当前视频处于暂停状态，开始播放`);
                  $video.play();
                } else {
                  log.info(`当前视频处于播放状态，暂停播放`);
                  $video.pause();
                }
              } else {
                const $play = player.$el;
                log.info(`当前视频播放按钮状态：${player.state}，点击切换状态`, $play);
                $play.click();
              }
            }, 250);
            return true;
          },
        },
        {
          enableKey: "dy-keyboard-hook-comment",
          code: ["KeyX"],
        },
        {
          enableKey: "dy-keyboard-hook-danmaku-enable",
          code: ["KeyB"],
        },
        {
          enableKey: "dy-keyboard-hook-collect-enable",
          code: ["KeyC"],
        },
        {
          enableKey: "dy-keyboard-hook-copyShareLink",
          code: ["KeyV"],
        },
        {
          enableKey: "dy-keyboard-hook-clearScreen",
          code: ["KeyJ"],
        },
        {
          enableKey: "dy-keyboard-hook-automaticBroadcast",
          code: ["KeyK"],
        },
        {
          enableKey: "dy-keyboard-hook-videoInfo",
          code: ["KeyI"],
        },
        {
          enableKey: "dy-keyboard-hook-notInterested",
          code: ["KeyR"],
        },
        {
          enableKey: "dy-keyboard-hook-enterAuthorHomePage",
          code: ["KeyF"],
        },
        {
          enableKey: "dy-keyboard-hook-follow",
          code: ["KeyG"],
        },
        {
          enableKey: "dy-keyboard-hook-search",
          code: ["KeyF"],
          otherCodeList: ["shift"],
        },
        {
          enableKey: "dy-keyboard-hook-closeTheCurrentPageWithOneClick",
          code: ["KeyQ"],
          otherCodeList: ["shift"],
        },
        {
          enableKey: "dy-keyboard-hook-pageUpAndDown",
          code: ["ArrowUp", "ArrowDown"],
        },
        {
          enableKey: "dy-keyboard-hook-fastForwardAndFastBack",
          code: ["ArrowLeft", "ArrowRight"],
        },
        {
          enableKey: "dy-keyboard-hook-pause",
          code: ["Space"],
        },
        {
          enableKey: "dy-keyboard-hook-fullScreenInsideThePage",
          code: ["KeyY"],
        },
        {
          enableKey: "dy-keyboard-hook-fullScreen",
          code: ["KeyH"],
        },
        {
          enableKey: "dy-keyboard-hook-watchItOutLater",
          code: ["KeyL"],
        },
        {
          enableKey: "dy-keyboard-hook-volumeAdjustment",
          code: ["Minus"],
          otherCodeList: ["shift"],
        },
        {
          enableKey: "dy-keyboard-hook-listOfCallShortcutKeys",
          code: ["Slash"],
          otherCodeList: ["shift"],
        },
        {
          enableKey: "dy-keyboard-hook-closeTheShortcutKeyList",
          code: ["Escape"],
        },
        {
          enableKey: "dy-keyboard-hook-relevantRecommendation",
          code: ["KeyN"],
        },
        {
          enableKey: "dy-keyboard-hook-listenToDouyin",
          code: ["KeyT"],
        },
        {
          enableKey: "dy-keyboard-hook-smallWindowPlay",
          code: ["KeyU"],
        },
        {
          enableKey: "dy-keyboard-hook-recommendVideo",
          code: ["KeyP"],
        },
      ];

      const otherKeyboardConfigList: typeof keyboardConfigList = [];
      if (DouYinRouter.isLive() && !DouYinRouter.isLiveUCenter()) {
        // 直播（先于 isIndex 判断，以兼容主站内的 /root/live/ 与 /follow/live/ SPA 直播路由）
        otherKeyboardConfigList.push(
          {
            enableKey: "dy-live-threeScreen",
            code: ["KeyS"],
          },
          {
            enableKey: "dy-live-refresh",
            code: ["KeyR"],
          },
          {
            enableKey: "dy-live-screenRotation",
            code: ["KeyD"],
          },
          {
            enableKey: "dy-live-enableSmallWindowMode",
            code: ["KeyU"],
          },
          {
            enableKey: "dy-live-switchLiveRoom",
            code: ["ArrowUp", "ArrowDown"],
          },
          {
            enableKey: "dy-live-quickGift",
            code: ["KeyE"],
          }
        );

        keyboardConfigList = utils.uniqueArray(keyboardConfigList, otherKeyboardConfigList, (it1, it2) => {
          const compare1 = `${it1.code.toSorted().toString()}|${(it1.otherCodeList ?? []).toSorted().toString()}`;
          const compare2 = `${it2.code.toSorted().toString()}|${(it2.otherCodeList ?? []).toSorted().toString()}`;
          return compare1 === compare2;
        });
      } else if (DouYinRouter.isIndex()) {
        // 主站
        otherKeyboardConfigList.push(
          {
            enableKey: "dy-keyboard-hook-arrowUp-w",
            code: ["KeyW"],
          },
          {
            enableKey: "dy-keyboard-hook-arrowDown-s",
            code: ["KeyS"],
          },
          {
            enableKey: "dy-keyboard-hook-videoRewind",
            code: ["KeyA"],
          },
          {
            enableKey: "dy-keyboard-hook-videoFastForward",
            code: ["KeyD"],
          }
        );
      }
      keyboardConfigList = otherKeyboardConfigList.concat(keyboardConfigList);
      for (let index = 0; index < keyboardConfigList.length; index++) {
        const keyboardConfig = keyboardConfigList[index];
        if (keyboardConfig.code.includes(code)) {
          // code 匹配，严格比对修饰键，避免无修饰单键规则误拦 Ctrl/Cmd/Alt/Shift 组合键
          const expectedOtherCodeList = keyboardConfig.otherCodeList ?? [];
          if (
            otherCodeList.length !== expectedOtherCodeList.length ||
            expectedOtherCodeList.some((item) => !otherCodeList.includes(item))
          ) {
            // otherCodeList 不匹配
            continue;
          }
          if (!Panel.getValue(keyboardConfig.enableKey)) {
            // 未启用
            continue;
          }
          if (typeof keyboardConfig.callback === "function") {
            const result = keyboardConfig.callback({
              code: code,
              otherCodeList: otherCodeList,
              keyboardEvent,
            });
            if (result == null) {
              // 忽略
              continue;
            } else if (typeof result === "boolean" && result) {
              // 阻止触发
            }
          }
          // 阻止触发
          flag = true;
          break;
        }
      }
      return flag;
    };
    const listener = DOMUtils.on(
      document,
      "keydown",
      (keyboardEvent) => {
        const disableHook = Reflect.get(keyboardEvent, "disableHook");
        if (disableHook) {
          return;
        }
        const flag = callback(keyboardEvent);
        if (flag) {
          DOMUtils.preventEvent(keyboardEvent, true);
        }
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    return () => {
      utils.workerClearTimeout(timeId);
      listener.off();
    };
  },
  /**
   * 劫持消息解码函数
   */
  hookLiveMessageDecoder() {
    type LiveMessageDecoder = {
      decode: (data: Uint8Array, method: string) => any;
      encode: Function;
      loadSchema: Function;
    };
    let cleaned = false;
    const cleanupFilter = DouYinLiveMessageFilter.init();
    const innerCleanups: (() => void)[] = [];
    const runInnerCleanups = () => {
      for (let index = innerCleanups.length - 1; index >= 0; index--) {
        innerCleanups[index]();
      }
      innerCleanups.length = 0;
    };
    const mountFallbackDomFilter = () => {
      const fallbackResult = DouYinLiveMessage.filterMessage();
      fallbackResult.forEach((item) => {
        if (typeof item === "function") {
          innerCleanups.push(item);
        } else if (item instanceof Element) {
          innerCleanups.push(() => {
            item.remove();
          });
        }
      });
    };
    const attachDecoder = (decoder: LiveMessageDecoder | undefined) => {
      if (cleaned || !DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) {
        return;
      }
      if (!decoder || typeof decoder.decode !== "function") {
        log.warn("can't find live message decoder");
        mountFallbackDomFilter();
        return;
      }
      const decoderPatchScope = new PatchScope({
        owner: "live-message-decoder",
        onError(error) {
          log.warn("[DouYinHook] patch live message decoder failed", error);
        },
      });
      const patched = decoderPatchScope.patchMethod(decoder, "decode", (originalDecode) => {
        return async function (this: unknown, ...args2: [Uint8Array, string]) {
          const [, method] = args2;
          const payload = await Reflect.apply(originalDecode, this, args2);
          try {
            const flag = await DouYinLiveMessage.execFilter(
              {
                payload: payload,
              },
              method
            );
            if (typeof flag === "boolean" && flag) {
              if (import.meta.env.DEV) {
                log.success(`过滤：`, payload);
              }
              return {};
            }
          } catch (error) {
            log.error("[DouYinHook] live message filter threw, falling back to original payload", error);
          }
          return payload;
        };
      });
      if (!patched) {
        decoderPatchScope.restore();
        log.warn("[DouYinHook] live message decoder is non-patchable, falling back to DOM message filter");
        mountFallbackDomFilter();
        return;
      }
      log.success("hook live message decode success");
      innerCleanups.push(() => {
        decoderPatchScope.restore();
      });
    };
    const readDecoder = (): LiveMessageDecoder | undefined => {
      const __MESSAGE_INSTANCE__ = Reflect.get(unsafeWindow, "__MESSAGE_INSTANCE__") as
        | {
            decoder?: LiveMessageDecoder;
          }
        | undefined;
      return __MESSAGE_INSTANCE__?.decoder;
    };
    const immediateDecoder = readDecoder();
    if (typeof immediateDecoder?.decode === "function") {
      attachDecoder(immediateDecoder);
    } else {
      DOMUtils.wait(() => {
        const decoder = readDecoder();
        return {
          data: decoder,
          success: typeof decoder?.decode === "function",
        };
      }, 5000).then((decoder) => {
        attachDecoder(decoder ?? undefined);
      });
    }
    return [
      () => {
        if (cleaned) {
          return;
        }
        cleaned = true;
        runInnerCleanups();
        cleanupFilter();
      },
    ];
  },
};
