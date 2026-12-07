import { addStyle, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinLiveMessageFilter } from "./DouYinLiveMessageFilter";

export const DouYinLiveMessage = {
  /**
   * 消息过滤
   */
  filterMessage() {
    log.info("消息过滤");
    const lockFn = new utils.LockFunction(() => {
      if (!DouYinRouter.isLive() || DouYinRouter.isLiveUCenter()) return;
      DouYinLiveMessageFilter.change();
    });
    DouYinLiveMessageFilter.init();
    const stopObserver = DouYinMutationScheduler.register({
      id: "live.messageFilter",
      scope: "live",
      target: document.body || document.documentElement,
      config: {
        childList: true,
        subtree: true,
      },
      mutationSelectors: [".webcast-chatroom___list"],
      immediate: true,
      minIntervalMs: 100,
      run: () => {
        lockFn.run();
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
