/**
 * Comment timestamp scan and click-to-seek behavior.
 */
import { $$, DOMUtils, addStyle, log } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { findPlaybackVideo } from "@/utils/PlayerMedia";
import Qmsg from "qmsg";
import { douYinPlayerRuntime } from "./DouYinPlayerRuntime";

// Avoid regex lookbehind (`(?<!...)`) so Safari < 16.4 can parse the userscript safely.
const COMMENT_TIME_PATTERN = /(\d{1,2}:[0-5]\d:[0-5]\d|[0-5]?\d:[0-5]\d)/g;

const isAsciiDigit = (char: string | undefined): boolean => {
  return char != null && char >= "0" && char <= "9";
};

const isValidCommentTimeBoundary = (text: string, start: number, end: number): boolean => {
  const prevChar = start > 0 ? text[start - 1] : undefined;
  if (isAsciiDigit(prevChar)) {
    return false;
  }
  // Reject numeric colon chains like `2024:01:02` or `123:05:10`, while allowing `高能:01:23` or `BGM:01:23`.
  if (prevChar === ":" && start > 1 && isAsciiDigit(text[start - 2])) {
    return false;
  }
  const nextChar = end < text.length ? text[end] : undefined;
  if (isAsciiDigit(nextChar)) {
    return false;
  }
  // Reject trailing numeric colon chains like `12:34:56:78`, `12:34:60`, `12:34:5`, while allowing `01:23:绝了`.
  if (nextChar === ":" && end + 1 < text.length && isAsciiDigit(text[end + 1])) {
    return false;
  }
  return true;
};

export type CommentTimeMatch = {
  text: string;
  start: number;
  end: number;
  seconds: number;
};

export const findCommentTimeMatches = (text: string): CommentTimeMatch[] => {
  const matches: CommentTimeMatch[] = [];
  COMMENT_TIME_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMMENT_TIME_PATTERN.exec(text)) !== null) {
    const matchedText = match[1];
    const start = match.index;
    const end = start + matchedText.length;
    if (!isValidCommentTimeBoundary(text, start, end)) {
      continue;
    }
    const seconds = parseCommentTimestampSeconds(matchedText);
    if (typeof seconds !== "number" || Number.isNaN(seconds)) {
      continue;
    }
    matches.push({
      text: matchedText,
      start,
      end,
      seconds,
    });
  }
  return matches;
};

export const parseCommentTimestampSeconds = (time: string): number | undefined => {
  const timeArr = time.split(":");
  if (timeArr.length !== 2 && timeArr.length !== 3) {
    return undefined;
  }
  const second = parseInt(timeArr[timeArr.length - 1], 10);
  const minute = parseInt(timeArr[timeArr.length - 2], 10);
  const hour = timeArr.length === 3 ? parseInt(timeArr[0], 10) : 0;
  if (Number.isNaN(second) || Number.isNaN(minute) || Number.isNaN(hour)) {
    return undefined;
  }
  return hour * 60 * 60 + minute * 60 + second;
};

/**
 * 评论区时间可跳转
 */
export function commentTimeJump() {
  log.info(`评论区时间可跳转`);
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
        const result = findCommentTimeMatches(text).length > 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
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
      const originalText = textNode.textContent || "";
      const parent = textNode.parentNode;
      if (!parent) {
        return;
      }

      // Build safe DOM nodes via createTextNode / textContent (never innerHTML) to prevent XSS
      // and match HH:MM:SS before MM:SS in a single pass to prevent double-wrapping.
      const timeMatches = findCommentTimeMatches(originalText);
      if (timeMatches.length === 0) {
        return;
      }
      const wrapper = document.createElement("span");
      wrapper.setAttribute(TIME_WRAPPER_ATTR, "true");
      let lastIndex = 0;
      for (let index = 0; index < timeMatches.length; index++) {
        const item = timeMatches[index];
        if (item.start > lastIndex) {
          wrapper.appendChild(document.createTextNode(originalText.slice(lastIndex, item.start)));
        }
        const $time = document.createElement("span");
        $time.className = "dy-comment-time";
        $time.setAttribute("data-time", String(item.seconds));
        $time.setAttribute("data-type", "gm-script");
        $time.textContent = item.text;
        wrapper.appendChild($time);
        lastIndex = item.end;
      }

      if (lastIndex < originalText.length) {
        wrapper.appendChild(document.createTextNode(originalText.slice(lastIndex)));
      }
      parent.replaceChild(wrapper, textNode);
      replacedTextNodeCount++;
    });
    return replacedTextNodeCount;
  };
  // 点击时间戳处理
  const handleTimeClick = (event: PointerEvent | MouseEvent, $click: HTMLElement) => {
    DOMUtils.preventEvent(event);
    const timeStr = $click.getAttribute("data-time") || "0";
    const jumpTimeDuration = parseInt(timeStr, 10);
    if (!isNaN(jumpTimeDuration) && jumpTimeDuration >= 0) {
      let $video: HTMLVideoElement | null = null;
      let $videoContainer: Element | null = null;
      if (DouYinRouter.isVideo()) {
        // 单个video下
        $videoContainer = $click.closest('[data-e2e="video-detail"]');
        if ($videoContainer) $video = findPlaybackVideo($videoContainer, '[data-e2e="player-container"] video');
      } else {
        // Single closest() picks the nearest enclosing slide so an active slide inside #slideMode wins over outer #slideMode.
        $videoContainer = $click.closest('[data-e2e="feed-active-video"], #sliderVideo, .sliderVideo, #slideMode');
        if ($videoContainer) $video = findPlaybackVideo($videoContainer);
      }
      // Only fall back to active player runtime when the comment lives outside any slide/detail container (e.g. external portal);
      // if a slide container matched without a <video> (e.g. image/note slide), never seek an unrelated background video.
      if (!$video && !$videoContainer) {
        $video = douYinPlayerRuntime.resolveCurrent()?.video ?? null;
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
      $$(`[data-e2e="comment-item"] [${TIME_WRAPPER_ATTR}]`).forEach(($wrapper) => {
        const text = $wrapper.textContent ?? "";
        $wrapper.parentNode?.replaceChild(document.createTextNode(text), $wrapper);
      });
      $$('[data-e2e="comment-item"][data-dy-time-processed]').forEach(($comment) => {
        $comment.removeAttribute("data-dy-time-processed");
      });
    },
  ];
}
