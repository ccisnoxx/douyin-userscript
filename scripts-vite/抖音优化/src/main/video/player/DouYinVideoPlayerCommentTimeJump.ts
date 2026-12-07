/**
 * Comment timestamp scan and click-to-seek behavior.
 */
import { $$, DOMUtils, addStyle, log } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinUtils } from "@/utils/DouYinUtils";
import Qmsg from "qmsg";

/**
 * 评论区时间可跳转
 */
export function commentTimeJump() {
  log.info(`评论区时间可跳转`);
  const transformTime = (time: string) => {
    const timeArr = time.split(":");
    if (timeArr.length !== 2 && timeArr.length !== 3) {
      return;
    }
    const second = parseInt(timeArr[timeArr.length - 1]);
    const minute = parseInt(timeArr[timeArr.length - 2]);
    const hour = timeArr.length === 3 ? parseInt(timeArr[0]) : 0;
    const timeStamp = hour * 60 * 60 + minute * 60 + second;
    return timeStamp;
  };

  // 更全面的时间正则表达式匹配
  const timePatterns = [
    /(\d{1,2}:[0-5][0-9]:[0-5][0-9])/g, // HH:MM:SS
    /([0-5]{0,1}[0-9]:[0-5][0-9])/g, // MM:SS
  ]; // 处理单个评论元素
  const TIME_WRAPPER_ATTR = "data-dy-time-wrapper";
  // 处理单个评论元素或评论内新增子树（兼容复用节点与展开回复）
  const processCommentSubtree = ($root: Element, markProcessedTarget?: Element) => {
    if (markProcessedTarget) {
      if (markProcessedTarget.hasAttribute("data-dy-time-processed")) {
        return 0;
      }
      markProcessedTarget.setAttribute("data-dy-time-processed", "true");
    }
    let replacedTextNodeCount = 0;

    // 递归查找所有包含时间的文本节点
    const walker = document.createTreeWalker($root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (node.parentElement?.closest(`.dy-comment-time, [${TIME_WRAPPER_ATTR}]`)) {
          return NodeFilter.FILTER_REJECT;
        }
        const text = node.textContent || "";
        const result = timePatterns.some((pattern) => {
          pattern.lastIndex = 0;
          return pattern.test(text);
        })
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
        if (result === NodeFilter.FILTER_ACCEPT) {
          if (node.parentElement?.closest("[data-click-from='title']")) {
            // 忽略用户名里包含的时间
            return NodeFilter.FILTER_REJECT;
          }
        }
        return result;
      },
    });

    const textNodes: Text[] = [];
    let node;
    while ((node = walker.nextNode())) {
      textNodes.push(node as Text);
    }

    textNodes.forEach((textNode) => {
      let originalText = textNode.textContent || "";

      // 检查是否包含时间模式
      let hasTimeMatch = false;
      let processedText = originalText;

      timePatterns.forEach((pattern) => {
        pattern.lastIndex = 0;
        processedText = processedText.replace(pattern, (match) => {
          const timestamp = transformTime(match);
          if (typeof timestamp === "number" && !isNaN(timestamp)) {
            hasTimeMatch = true;
            return /*html*/ `<span class="dy-comment-time" data-time="${timestamp}" data-type="gm-script">${match}</span>`;
          }
          return match;
        });
      });

      // 只有当文本实际发生变化时才替换
      if (hasTimeMatch && processedText !== originalText) {
        const wrapper = DOMUtils.createElement(
          "span",
          {
            innerHTML: processedText,
          },
          {
            [TIME_WRAPPER_ATTR]: "true",
          }
        );

        const parent = textNode.parentNode;
        if (parent) {
          parent.replaceChild(wrapper, textNode);
          replacedTextNodeCount++;
        }
      }
    });
    return replacedTextNodeCount;
  };
  // 点击时间戳处理
  const handleTimeClick = (event: PointerEvent | MouseEvent, $click: HTMLElement) => {
    DOMUtils.preventEvent(event);
    const timeStr = $click.getAttribute("data-time") || "0";
    const jumpTimeDuration = parseInt(timeStr);
    if (!isNaN(jumpTimeDuration) && jumpTimeDuration >= 0) {
      let $video: HTMLVideoElement | null = null;
      if (DouYinRouter.isVideo()) {
        // 单个video下
        const $videoContainer = $click.closest('[data-e2e="video-detail"]');
        if (!$videoContainer) {
          Qmsg.error("未找到视频容器");
          return;
        }
        $video = $videoContainer.querySelector<HTMLVideoElement>('[data-e2e="player-container"] video');
      } else {
        const $videoContainer = $click.closest(".sliderVideo") || $click.closest('[data-e2e="feed-active-video"]');
        if (!$videoContainer) {
          Qmsg.error("未找到视频容器");
          return;
        }
        $video = $videoContainer.querySelector<HTMLVideoElement>("video");
      }
      if (!$video) {
        Qmsg.error("未找到视频元素");
        return;
      }
      $video.currentTime = jumpTimeDuration;
      const jumpTimeDurationStr = DouYinUtils.parseDuration(jumpTimeDuration);
      if (jumpTimeDuration > $video.duration) {
        log.error(`该跳转时间超出视频最大播放时长: ${timeStr} => ${jumpTimeDurationStr}`);
      } else {
        log.info(`跳转时间至: ${timeStr} => ${jumpTimeDurationStr}`);
      }
    }
  };
  // 添加点击事件监听
  const listener = DOMUtils.on(document, "click", ".dy-comment-time", handleTimeClick, {
    capture: true,
    overrideTarget: false,
  });
  const commentSelector = '[data-e2e="comment-item"]:not([data-dy-time-processed])';
  const scanCommentTimestamps = (batch: DouYinMutationBatch) => {
    let candidateCount = 0;
    let processedCount = 0;
    let replacedTextNodeCount = 0;
    DouYinPerformance.measure(
      "player.commentTimeJump.scan",
      () => {
        if (DouYinRouter.isLive()) return;
        const $commentItems = DouYinMutationScheduler.collectElements<HTMLElement>(batch, commentSelector);
        const processedCommentSet = new Set<Element>($commentItems);
        candidateCount = $commentItems.length;
        $commentItems.forEach(($commentItem) => {
          const replacedCount = processCommentSubtree($commentItem, $commentItem);
          processedCount++;
          replacedTextNodeCount += replacedCount;
        });
        // Reused comment-item nodes or dynamically expanded replies insert new subtrees
        // inside already-marked comment items; scan only those newly added non-wrapper nodes.
        if (!batch.isFullScan) {
          batch.addedElements.forEach(($added) => {
            if ($added.matches(`.dy-comment-time, [${TIME_WRAPPER_ATTR}]`)) {
              return;
            }
            if ($added.closest(`.dy-comment-time, [${TIME_WRAPPER_ATTR}]`)) {
              return;
            }
            const $ownerComment = $added.closest('[data-e2e="comment-item"]');
            if (
              !$ownerComment ||
              processedCommentSet.has($ownerComment) ||
              !$ownerComment.hasAttribute("data-dy-time-processed")
            ) {
              return;
            }
            candidateCount++;
            const replacedCount = processCommentSubtree($added);
            processedCount++;
            replacedTextNodeCount += replacedCount;
          });
        }
      },
      () => ({
        pathname: window.location.pathname,
        candidateCount,
        processedCount,
        replacedTextNodeCount,
        isFullScan: batch.isFullScan,
      })
    );
  };
  const stopObserver = DouYinMutationScheduler.register({
    id: "player.commentTimeJump",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: ['[data-e2e="comment-item"]'],
    immediate: true,
    minIntervalMs: 200,
    priority: "idle",
    run: scanCommentTimestamps,
  });
  return [
    addStyle(/*css*/ `
        .dy-comment-time{
          cursor: pointer;
          color: #48a4ff !important;
          text-decoration: none;
          margin-right: .2em;
        }
      `),
    () => {
      listener.off();
      stopObserver();
      $$('[data-e2e="comment-item"] .dy-comment-time').forEach(($time) => {
        DOMUtils.html($time, DOMUtils.text($time));
      });
      $$('[data-e2e="comment-item"][data-dy-time-processed]').forEach(($comment) => {
        $comment.removeAttribute("data-dy-time-processed");
      });
    },
  ];
}
