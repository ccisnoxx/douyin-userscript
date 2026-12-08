import { $, $$, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import { onDomReady } from "@/runtime/FeatureRuntime";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { Panel } from "@components/setting/panel";
import { CommonUtil } from "@components/utils/CommonUtil";
import Qmsg from "qmsg";

const abortableSleep = (ms: number, signal?: AbortSignal, shouldAbort?: () => boolean): Promise<void> => {
  if (signal?.aborted || shouldAbort?.()) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timerId);
      signal?.removeEventListener("abort", finish);
      window.removeEventListener("wb_url_change", onRouteChange);
      window.removeEventListener("popstate", onRouteChange);
      resolve();
    };
    const onRouteChange = () => {
      if (shouldAbort?.()) {
        finish();
      }
    };
    const timerId = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
    if (shouldAbort) {
      window.addEventListener("wb_url_change", onRouteChange);
      window.addEventListener("popstate", onRouteChange);
    }
  });
};

const waitNodeAbortable = async <T extends Element = HTMLElement>(
  selector: string,
  timeoutMs: number,
  signal?: AbortSignal,
  shouldAbort?: () => boolean
): Promise<T | null | undefined> => {
  if (signal?.aborted || shouldAbort?.()) {
    return null;
  }
  const existing = $<T>(selector);
  if (existing) {
    return existing;
  }
  return new Promise<T | null | undefined>((resolve) => {
    let settled = false;
    let stopObserver: (() => void) | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: T | null | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timerId != null) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      signal?.removeEventListener("abort", onAbort);
      window.removeEventListener("wb_url_change", onRouteChange);
      window.removeEventListener("popstate", onRouteChange);
      stopObserver?.();
      stopObserver = undefined;
      resolve(value);
    };
    const onAbort = () => {
      finish(null);
    };
    const onRouteChange = () => {
      if (shouldAbort?.()) {
        finish(null);
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (shouldAbort) {
      window.addEventListener("wb_url_change", onRouteChange);
      window.addEventListener("popstate", onRouteChange);
    }
    stopObserver = DouYinMutationScheduler.register({
      id: "chat.waitConversationList",
      scope: "common",
      target: document,
      config: {
        childList: true,
        subtree: true,
      },
      mutationSelectors: [selector, ".conversationConversationListwrapper"],
      immediate: true,
      minIntervalMs: 150,
      priority: "idle",
      run: () => {
        if (signal?.aborted || shouldAbort?.()) {
          finish(null);
          return;
        }
        const $found = $<T>(selector);
        if ($found) {
          finish($found);
        }
      },
    });
    if (settled) {
      stopObserver();
      stopObserver = undefined;
      return;
    }
    timerId = setTimeout(() => {
      finish(null);
    }, timeoutMs);
  });
};

export const DyChat = {
  init() {},
  /**
   * 自动续火花
   */
  async autoKeepTheSparkAlive(signal?: AbortSignal) {
    if (!CommonUtil.isTopWindow() || signal?.aborted) {
      return;
    }
    const execTimeKey = "dy-chat-autoKeepTheSparkAlive-latestRunTimeStamp";
    const latestRunTime = Panel.getValue<number>(execTimeKey);
    if (latestRunTime && utils.formatTime(latestRunTime, "yyyy-MM-dd") === utils.formatTime(Date.now(), "yyyy-MM-dd")) {
      // 今天已经运行过了
      log.info("自动续火花：今天已经运行过了。执行时间：" + utils.formatTime(latestRunTime));
      return;
    }
    if (!DouYinRouter.isChat()) {
      window.open("https://www.douyin.com/chat", "_blank");
      return;
    }
    const needRunUserList: string[] = Panel.getValue("dy-chat-autoKeepTheSparkAlive-userList", "")
      .split("\n")
      .map((it) => {
        it = it.trim();
        if (it === "") {
          return;
        }
        if (isNaN(parseInt(it))) {
          // 必须是数字
          return;
        }
        return it;
      })
      .filter((it) => it != null);
    if (needRunUserList.length !== 0) {
      const isCancelled = () => Boolean(signal?.aborted || !DouYinRouter.isChat());
      await new Promise<void>((resolve) => {
        if (isCancelled()) {
          resolve();
          return;
        }
        let done = false;
        const finishReady = () => {
          if (done) {
            return;
          }
          done = true;
          signal?.removeEventListener("abort", finishReady);
          resolve();
        };
        signal?.addEventListener("abort", finishReady, { once: true });
        onDomReady(finishReady, signal);
      });
      if (isCancelled()) {
        return;
      }

      const getFireTip = (text: string) => {
        const message = /*html*/ `
            <div style="text-align: center;">「续火花」</div>
            ${
              text.trim().startsWith("<") || text.trim().endsWith(">")
                ? text
                : /*html*/ `
                <p style="text-align: left;">${text}</p>
            `
            }
        `;
        log.info(message);
        return message;
      };
      const $loading = Qmsg.loading(getFireTip("正在获取消息列表中，请稍后..."));
      const onAbort = () => {
        $loading.close();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      let completedAll = false;
      try {
        await waitNodeAbortable(
          '.conversationConversationListwrapper [data-e2e="conversation-item"]',
          60000,
          signal,
          isCancelled
        );
        if (isCancelled()) {
          return;
        }

        log.info(`自动续火花`);
        const chatUserList: {
          $el: HTMLElement;
          itemInfo: {};
          userInfo: {
            uid: number | string | null | undefined;
            userId: string | undefined;
            latestChatTime: Date | number | string | null | undefined;
            latestChatTimeStr: string;
          };
        }[] = [];
        $$('[data-e2e="conversation-item"]').forEach(($item) => {
          const reactFiber = utils.getReactInstance($item).reactFiber;
          if (!reactFiber) {
            return;
          }
          const conversation = reactFiber?.return?.memoizedProps?.conversation;
          if (!conversation) {
            return;
          }
          const uid = conversation?.toParticipantUserId;
          const userId = conversation?.toParticipantSecUserId;
          // 由于对面用户可能拉黑当前用户或者陌生人仅能发送一条消息
          // 所以这里需要获取最后可见消息的时间
          const latestChatTime =
            conversation?.myLastVisibleMessage?.createdAt ?? conversation?.myLastMessage?.createdAt;
          const hasLatestChatTime = latestChatTime != null && latestChatTime !== "";
          chatUserList.push({
            $el: $item,
            itemInfo: conversation,
            userInfo: {
              uid,
              userId,
              latestChatTime: hasLatestChatTime ? latestChatTime : undefined,
              latestChatTimeStr: hasLatestChatTime ? utils.formatTime(latestChatTime) : "暂无记录",
            },
          });
        });
        if (import.meta.hot) {
          console.log(chatUserList);
        }
        if (!chatUserList.length) {
          Qmsg.error("获取消息列表失败");
          return;
        }
        const sendText = Panel.getValue("dy-chat-autoKeepTheSparkAlive-sendText", "续火花");
        let isRunCount = 0;
        let successCount = 0;
        let failCount = 0;
        const esc = DouYinUtils.escapeHtml;
        for (const runUserItem of needRunUserList) {
          if (isCancelled()) {
            return;
          }
          isRunCount++;
          const userItem = chatUserList.find(
            (it) => it.userInfo.uid != null && String(it.userInfo.uid) === String(runUserItem)
          );
          if (!userItem) {
            failCount++;
            $loading.setHTML(
              getFireTip(/*html*/ `
          <div style="text-align: left;">
            <p>进度：${isRunCount}/${needRunUserList.length}</p>
            <p>成功：${successCount} 失败：${failCount}</p>
            <p>用户id：${esc(runUserItem)}</p>
            <p>日志：未找到该用户，3s后执行下一个</p>
          </div>
        `)
            );
            log.error(`消息列表中未找到用户id为${runUserItem}的用户`);
            await abortableSleep(3000, signal, isCancelled);
            continue;
          }
          if (
            userItem.userInfo.latestChatTime != null &&
            utils.formatTime(userItem.userInfo.latestChatTime, "yyyy-MM-dd") ===
              utils.formatTime(new Date(), "yyyy-MM-dd")
          ) {
            successCount++;
            $loading.setHTML(
              getFireTip(/*html*/ `
          <div style="text-align: left;">
            <p>进度：${isRunCount}/${needRunUserList.length}</p>
            <p>成功：${successCount} 失败：${failCount}</p>
            <p>用户id：${esc(runUserItem)}</p>
            <p>日志：该用户今日已发送消息，3s后执行下一个</p>
          </div>
        `)
            );
            await abortableSleep(3000, signal, isCancelled);
            continue;
          }
          $loading.setHTML(
            getFireTip(/*html*/ `
          <div style="text-align: left;">
            <p>进度：${isRunCount}/${needRunUserList.length}</p>
            <p>成功：${successCount} 失败：${failCount}</p>
            <p>用户id：${esc(userItem.userInfo.uid)}</p>
            <p>最后聊天时间：${esc(userItem.userInfo.latestChatTimeStr)}</p>
            <p>日志：正在等待进入聊天窗口，请稍后...</p>
          </div>
        `)
          );
          DouYinUtils.simulateClick(userItem.$el);
          const $componentsRightPanelwrapper = $(".componentsRightPanelwrapper");
          if (!$componentsRightPanelwrapper) {
            failCount++;
            Qmsg.error("获取聊天窗口失败");
            continue;
          }
          await abortableSleep(3000, signal, isCancelled);
          if (isCancelled()) {
            return;
          }
          $loading.setHTML(
            getFireTip(/*html*/ `
          <div style="text-align: left;">
            <p>进度：${isRunCount}/${needRunUserList.length}</p>
            <p>成功：${successCount} 失败：${failCount}</p>
            <p>用户id：${esc(userItem.userInfo.uid)}</p>
            <p>最后聊天时间：${esc(userItem.userInfo.latestChatTimeStr)}</p>
            <p>日志：发送消息中，请稍后...</p>
          </div>
        `)
          );
          const $editor = $(".editor-kit-container");
          if (!$editor) {
            failCount++;
            Qmsg.error("获取editor元素失败");
            continue;
          }
          const editor = utils.getReactInstance($editor).reactFiber?.return?.memoizedProps?.editor;
          if (!editor) {
            failCount++;
            Qmsg.error("获取editor实例失败");
            continue;
          }
          if (typeof editor?.setHTML !== "function") {
            failCount++;
            Qmsg.error("获取editor实例的setHTML函数失败");
            continue;
          }
          editor?.setHTML(sendText);
          const $sendBtn = $(".messageMsgInputpublishBtn");
          if (!$sendBtn) {
            failCount++;
            Qmsg.error("获取发送按钮失败");
            continue;
          }
          // 发送
          await abortableSleep(1000, signal, isCancelled);
          if (isCancelled()) {
            return;
          }
          DouYinUtils.simulateClick($sendBtn);
          successCount++;
          $loading.setHTML(
            getFireTip(/*html*/ `
          <div style="text-align: left;">
            <p>进度：${isRunCount}/${needRunUserList.length}</p>
            <p>成功：${successCount} 失败：${failCount}</p>
            <p>用户id：${esc(userItem.userInfo.uid)}</p>
            <p>最后聊天时间：${esc(userItem.userInfo.latestChatTimeStr)}</p>
            <p>日志：已发送消息，3s后执行下一个</p>
          </div>
        `)
          );
          await abortableSleep(3000, signal, isCancelled);
        }
        if (isCancelled()) {
          return;
        }
        if (successCount > 0) {
          completedAll = true;
          Panel.setValue(execTimeKey, Date.now());
          Qmsg.info("续火花执行完毕");
          $loading.setHTML(
            getFireTip(/*html*/ `
          <div style="text-align: left;">
            <p>进度：${isRunCount}/${needRunUserList.length}</p>
            <p>成功：${successCount} 失败：${failCount}</p>
            <p>日志：已全部执行完毕，5s后自动关闭该消息提示</p>
          </div>
        `)
          );
          await abortableSleep(5000, signal, isCancelled);
        } else {
          log.warn("自动续火花：本次未成功处理任何目标用户，不记录今日完成状态");
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
        $loading.close();
        if (!completedAll && signal?.aborted) {
          log.info("自动续火花：已中止执行");
        }
      }
    }
  },
};
