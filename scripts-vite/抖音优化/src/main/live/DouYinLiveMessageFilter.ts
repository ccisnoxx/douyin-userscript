import { $$, DOMUtils, log, utils } from "@/env";
import { Panel } from "@components/setting/panel";
import { registerConfigKey } from "@components/setting/panel-config";
import { withConfigWriteLock } from "@components/setting/config-write-lock";
import { GM_setValue, GM_getValue, GM_addValueChangeListener, GM_removeValueChangeListener } from "ViteGM";

export const DouYinLiveMessageFilter = {
  key: registerConfigKey("douyin-live-danmu-rule"),
  $data: {
    rule: <RegExp[]>[],
    invalidRules: <{ pattern: string; error: string }[]>[],
    /** 【屏蔽】送礼信息 */
    block_gift: false,
    /** 【屏蔽】福袋口令 */
    block_lucky_bag: false,
    /** 【屏蔽】emoji|图片|表情包 */
    block_emoji: false,
    /** 【屏蔽】信息播报 */
    block_room_message: false,
    listenerIds: [] as number[],
    ruleListener: undefined as ReturnType<typeof GM_addValueChangeListener> | undefined,
  },
  cleanup() {
    this.$data.listenerIds.forEach((listenerId) => {
      Panel.removeValueChangeListener(listenerId);
    });
    this.$data.listenerIds.length = 0;
    if (this.$data.ruleListener != null) GM_removeValueChangeListener(this.$data.ruleListener);
    this.$data.ruleListener = undefined;
  },
  init() {
    this.cleanup();
    this.$data.ruleListener = GM_addValueChangeListener(this.key, () => this.initRule());
    this.initRule();
    [
      {
        key: "live-danmu-shield-gift",
        callback: (v: boolean) => (this.$data.block_gift = v),
      },
      {
        key: "live-danmu-shield-lucky-bag",
        callback: (v: boolean) => (this.$data.block_lucky_bag = v),
      },
      {
        key: "live-message-shield-method-emoji-chat",
        callback: (v: boolean) => (this.$data.block_emoji = v),
      },
      {
        key: "live-message-shield-room-message",
        callback: (v: boolean) => (this.$data.block_room_message = v),
      },
    ].forEach((item) => {
      const listenerId = Panel.addValueChangeListener(
        item.key,
        (_, value) => {
          item.callback(value);
        },
        {
          immediate: true,
        }
      );
      this.$data.listenerIds.push(listenerId);
    });
    return () => {
      this.cleanup();
    };
  },
  /**
   * 初始化|重置解析规则
   */
  initRule() {
    this.$data.rule.length = 0;
    this.$data.invalidRules.length = 0;
    const raw = this.get();
    if (typeof raw !== "string") return;
    const localRule = raw.trim();
    if (!localRule) {
      return;
    }
    const localRuleSplit = localRule.split("\n");
    localRuleSplit.forEach((rawItem: string) => {
      const pattern = rawItem.trim();
      if (pattern === "") return;
      try {
        const itemRegExp = new RegExp(pattern);
        this.$data.rule.push(itemRegExp);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.$data.invalidRules.push({ pattern, error: reason });
        log.warn(`[DouYinLiveMessageFilter] 忽略非法弹幕正则规则: ${pattern}`, reason);
      }
    });
  },
  /**
   * 通知消息改变(可能是新增)
   * @param messageQueue 可选的增量消息节点队列，缺省时全量扫描聊天室消息节点
   */
  change(messageQueue?: HTMLElement[]) {
    const targetNodes =
      messageQueue ??
      Array.from($$<HTMLElement>("#chatroom .webcast-chatroom .webcast-chatroom___item:not([data-is-filter])"));
    if (!targetNodes.length) {
      return;
    }
    this.execMessageFilterWithNode(targetNodes);
  },
  /**
   * 执行过滤
   * @param messageQueue 消息元素队列
   */
  execMessageFilterWithNode(messageQueue: HTMLElement[]) {
    for (let index = 0; index < messageQueue.length; index++) {
      const $danmu = messageQueue[index];
      // 获取消息对象
      const react = utils.getReactInstance($danmu);
      const messageIns =
        react?.reactFiber?.return?.memoizedProps?.message ||
        react?.reactFiber?.memoizedProps?.children?.props?.children?.props?.message ||
        react?.reactContainer?.memoizedState?.element?.props?.message;
      if (typeof messageIns !== "object" || messageIns == null) {
        continue;
      }
      const flag = this.checkMessageFilter(messageIns);

      if (flag) {
        $danmu.setAttribute("data-is-filter", "true");
        if (import.meta.env.DEV) {
          const message = messageIns?.payload?.content || messageIns?.payload?.common?.describe;
          log.info("过滤信息: " + message);
        }
        // DOMUtils.hide($danmu, false);
        DOMUtils.remove($danmu);
      } else {
        // Mark allowed items as checked so subsequent DOM batches skip redundant Fiber & regex scans.
        $danmu.setAttribute("data-is-filter", "checked");
      }
    }
  },
  /**
   * 检测该消息是否应该被过滤
   * @returns
   * + true 过滤
   * + false 不过滤
   */
  checkMessageFilter(messageInst: any, method?: string) {
    const payload = messageInst?.payload;
    const message = payload?.content || payload?.common?.describe;

    /**
     * 消息类型
     *
     * + WebcastChatMessage 普通消息
     * + WebcastGiftMessage 礼物消息
     * + WebcastRoomMessage
     * + WebcastFansclubMessage
     * + WebcastEmojiChatMessage
     * + WebcastExhibitionChatMessage
     * + WebcastScreenChatMessage
     * + WebcastLikeMessage
     */
    method = method ?? messageInst?.method;
    const chat_by: undefined | string = payload?.chat_by;
    const biz_scene: undefined | string = payload?.biz_scene;
    const public_area_common = payload?.public_area_common || {};
    let flag = false;
    if (!flag) {
      if (method === "WebcastGiftMessage") {
        // 礼物信息
        if (this.$data.block_gift) {
          flag = true;
        }
      } else if (method === "WebcastChatMessage") {
        // 普通信息
        if (
          chat_by === "9" ||
          chat_by === "10" ||
          Object.keys(public_area_common?.individual_strategy_result || {}).length !== 0
        ) {
          // 来自福袋一键发送
          // 福袋口令
          if (this.$data.block_lucky_bag) {
            flag = true;
          }
        } else if (chat_by === "0") {
          //
        } else if (chat_by === "5") {
          // 主播@ 别人
        } else if (chat_by === "11") {
          // 超管的发言
        } else {
          if (import.meta.env.DEV) {
            log.info("未知信息实例chat_by：" + chat_by, messageInst);
          }
        }
      } else if (method === "WebcastRoomMessage") {
        // 聊天室的信息（黄颜色的）
        // 例如：欢迎来到直播间！抖音严禁未成年人直播或礼物消费。严禁违法违规、低俗色情、吸烟酗酒、人身伤害等直播内容。理性消费，如主播在直播中以不当方式诱导消费，请谨慎辨别。切勿私下交易，以防人身财产损失，谨防网络诈骗。
        // 是否是置顶信息
        if (this.$data.block_room_message) {
          flag = true;
        }
        if (biz_scene === "live_recommend") {
          // xxx推荐了直播
          // 黄色的信息播报
        } else if (payload?.system_top_msg) {
          // 系统消息
        }
      } else if (method === "WebcastFansclubMessage") {
        // 恭喜 xxx 成为第xxx名xxx成员
      } else if (method === "WebcastEmojiChatMessage") {
        // 表情包|图片|emoji
        if (this.$data.block_emoji) {
          flag = true;
        }
      } else if (method === "WebcastExhibitionChatMessage") {
        //
      } else if (method === "WebcastScreenChatMessage") {
        //
      } else if (method === "WebcastLikeMessage") {
        // 点赞信息
      } else if (method === "WebcastRoomStatsMessage") {
        // 聊天室顶部的房间状态
        // 如：xx万人看过
      } else {
        if (import.meta.env.DEV) {
          // log.info("未知消息实例类型：" + method, messageInst);
        }
      }
    }
    if (!flag) {
      // 自定义消息过滤器
      flag =
        typeof message === "string" &&
        this.$data.rule.some((ruleRegExp) => {
          ruleRegExp.lastIndex = 0;
          if (ruleRegExp.test(message)) {
            if (import.meta.env.DEV) {
              log.info("自定义规则成功过滤消息: " + message);
            }
            return true;
          }
          return false;
        });
    }

    return flag;
  },
  async set(value: string, expected: string, isCurrent?: () => boolean) {
    try {
      return (
        (await withConfigWriteLock((assertActive) => {
          if (this.get() !== expected || typeof expected !== "string" || isCurrent?.() === false) return false;
          if (value === expected) return true;
          assertActive();
          GM_setValue(this.key, value);
          return this.get() === value;
        })) === true
      );
    } catch (error) {
      log.error("弹幕规则保存失败", error);
      return false;
    }
  },
  get() {
    return GM_getValue(this.key, "");
  },
};
