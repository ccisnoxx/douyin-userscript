import { addStyle, log } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinLiveMessageFilter } from "./DouYinLiveMessageFilter";

export const DouYinLiveMessage = {
  /**
   * 消息过滤
   */
  filterMessage() {
    log.info("消息过滤");
    const observerTarget = document.body || document.documentElement;
    const chatItemSelector = "#chatroom .webcast-chatroom .webcast-chatroom___item:not([data-is-filter])";
    DouYinLiveMessageFilter.init();
    const stopObserver = DouYinMutationScheduler.register({
      id: "live.messageFilter",
      scope: "live",
      target: observerTarget,
      config: {
        childList: true,
        subtree: true,
      },
      mutationSelectors: [".webcast-chatroom___list"],
      immediate: true,
      minIntervalMs: 100,
      priority: "frame",
      run: (batch) => {
        if (!DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) return;
        const messageNodes = DouYinMutationScheduler.collectElements<HTMLElement>(batch, chatItemSelector, {
          root: observerTarget,
        });
        if (messageNodes.length) {
          DouYinLiveMessageFilter.change(messageNodes);
        }
      },
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });

    return [
      addStyle(/*css*/ `
				/* 修复一下聊天室屏蔽了某些聊天导致上下抖动不停 */
				.webcast-chatroom___list > div{
					height: 100% !important;
				}
			`),
      () => {
        stopObserver();
        DouYinLiveMessageFilter.cleanup();
      },
    ];
  },
  /**
   * 执行消息过滤
   * @returns {boolean}
   * + true 过滤
   * + false 不过滤
   */
  execFilter(messageInst: any, method: string) {
    return DouYinLiveMessageFilter.checkMessageFilter(messageInst, method);
  },
};
