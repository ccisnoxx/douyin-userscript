/**
 * Display exact numeric like/comment/collect/share counts on video player items.
 */
import { $, $$, DOMUtils, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import type { ReactFiberNode } from "@whitesev/utils/dist/types/src/types/React.js";
import type { DouYinVideoAwemeInfoWithDOM } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilter } from "../filter/DouYinVideoFilter";

/**
 * 显示点赞、评论、收藏、分享的具体数量
 */
export function showCompleteLikeCommentCollectShareCount() {
  log.info(`显示点赞、评论、收藏、分享的具体数量`);
  const unprocessedPlayerSelector = ".basePlayerContainer:not([data-show-full-count])";
  const countIconSelectors = [
    '[data-e2e="video-player-digg"]',
    '[data-e2e="feed-comment-icon"]',
    '[data-e2e="video-player-collect"]',
    '[data-e2e="video-player-share"]',
  ];
  const updateCountText = ($el: HTMLElement | undefined | null, value: number | undefined) => {
    if (!$el) {
      return;
    }
    const nextText = String(value ?? 0);
    if (DOMUtils.text($el) !== nextText) {
      DOMUtils.text($el, nextText);
    }
  };
  const collectTargetContainers = (batch: DouYinMutationBatch): HTMLElement[] => {
    if (batch.isFullScan) {
      // On initial/overflow full scans, inspect all mounted player containers so
      // virtual-list reused containers also reconcile after large bursts.
      return Array.from($$<HTMLElement>(".basePlayerContainer"));
    }
    const containerSet = new Set<HTMLElement>(
      DouYinMutationScheduler.collectElements<HTMLElement>(batch, unprocessedPlayerSelector)
    );
    // Reused player containers may already carry data-show-full-count while React
    // re-renders count slots for a new video.
    DouYinMutationScheduler.collectElements<HTMLElement>(batch, countIconSelectors).forEach(($icon) => {
      const $container = $icon.closest<HTMLElement>(".basePlayerContainer");
      if ($container) {
        containerSet.add($container);
      }
    });
    if (
      DouYinRouter.isVideo() &&
      DouYinMutationScheduler.collectElements(batch, '[data-e2e="detail-video-info"]').length > 0
    ) {
      $$<HTMLElement>(".basePlayerContainer").forEach(($container) => {
        containerSet.add($container);
      });
    }
    return Array.from(containerSet);
  };
  const scanFullCounts = (batch: DouYinMutationBatch) => {
    let candidateCount = 0;
    DouYinPerformance.measure(
      "player.showFullCounts.scan",
      () => {
        if (DouYinRouter.isLive()) {
          return;
        }
        const $containers = collectTargetContainers(batch);
        candidateCount = $containers.length;
        $containers.forEach(($basePlayerContainer) => {
          const basePlayerContainerReactFiber = utils.getReactInstance($basePlayerContainer)?.reactFiber;
          if (!basePlayerContainerReactFiber) {
            return;
          }
          const awemeInfo = utils.queryProperty<ReactFiberNode, DouYinVideoAwemeInfoWithDOM>(
            basePlayerContainerReactFiber,
            (target) => {
              if (typeof target.memoizedProps === "object" && target.memoizedProps != null) {
                if (typeof target.memoizedProps.awemeInfo === "object" && target.memoizedProps.awemeInfo != null) {
                  return {
                    isFind: true,
                    data: target.memoizedProps.awemeInfo,
                  };
                } else {
                  if (typeof target.return === "object" && target.return != null) {
                    return {
                      isFind: false,
                      data: target.return,
                    };
                  } else {
                    return {
                      isFind: false,
                      data: null,
                    };
                  }
                }
              } else {
                return {
                  isFind: false,
                  data: null,
                };
              }
            }
          );
          if (!awemeInfo) {
            return;
          }
          if (import.meta.env.DEV) {
            log.info("DOM上的的awemeInfo：", awemeInfo);
          }
          let counts: {
            diggCount?: number;
            commentCount?: number;
            collectCount?: number;
            shareCount?: number;
          };
          const domAwemeId = awemeInfo.awemeId;
          if (typeof domAwemeId === "string" && DouYinVideoFilter.$data.networkAwemeInfoMap.has(domAwemeId)) {
            const awemeInfoMapData = DouYinVideoFilter.$data.networkAwemeInfoMap.get(domAwemeId);
            counts = awemeInfoMapData.transformAwemeInfo;
            if (import.meta.env.DEV) {
              log.info(`网络请求的awemeInfo: `, awemeInfoMapData.awemeInfo);
              log.info(`网络请求解析出的transformAwemeInfo: `, awemeInfoMapData.transformAwemeInfo);
            }
          } else {
            counts = {
              diggCount: awemeInfo.stats?.diggCount ?? 0,
              commentCount: awemeInfo.stats?.commentCount ?? 0,
              collectCount: awemeInfo.stats?.collectCount ?? 0,
              shareCount: awemeInfo.stats?.shareCount ?? 0,
            };
          }

          // 在单个视频页面，点赞、评论、收藏、分享按钮不在右侧，在视频下面
          let $digg: HTMLElement | undefined | null,
            $comment: HTMLElement | undefined | null,
            $collect: HTMLElement | undefined | null,
            $share: HTMLElement | undefined | null;
          if (DouYinRouter.isVideo()) {
            // 所以这里单独处理
            $digg = $(
              '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(1) > span:not(:has(>*))'
            );
            $comment = $(
              '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(2) > span:not(:has(>*))'
            );
            $collect = $(
              '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(3) > span:not(:has(>*))'
            );
            $share = $(
              '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(4) > span:not(:has(>*))'
            );
          } else {
            $digg = $basePlayerContainer.querySelector<HTMLElement>(
              '[data-e2e="video-player-digg"] > div:last-child:not(:has(>*))'
            );
            $comment = $basePlayerContainer.querySelector<HTMLElement>(
              '[data-e2e="feed-comment-icon"] > div:last-child:not(:has(>*))'
            );
            $collect = $basePlayerContainer.querySelector<HTMLElement>(
              '[data-e2e="video-player-collect"] > div:last-child:not(:has(>*))'
            );
            $share = $basePlayerContainer.querySelector<HTMLElement>(
              '[data-e2e="video-player-share"] > div:last-child:not(:has(>*))'
            );
          }

          if (!$digg && !$comment && !$collect && !$share) {
            return;
          }
          const processedMark = typeof domAwemeId === "string" && domAwemeId ? domAwemeId : "true";
          if ($basePlayerContainer.getAttribute("data-show-full-count") !== processedMark) {
            $basePlayerContainer.setAttribute("data-show-full-count", processedMark);
          }
          updateCountText($digg, counts.diggCount);
          updateCountText($comment, counts.commentCount);
          updateCountText($collect, counts.collectCount);
          updateCountText($share, counts.shareCount);
        });
      },
      () => ({
        pathname: window.location.pathname,
        candidateCount,
        isFullScan: batch.isFullScan,
      })
    );
  };
  const stopObserver = DouYinMutationScheduler.register({
    id: "player.showFullCounts",
    scope: "player",
    target: document,
    config: {
      subtree: true,
      childList: true,
    },
    mutationSelectors: [".basePlayerContainer", '[data-e2e="detail-video-info"]'],
    immediate: true,
    minIntervalMs: 150,
    priority: "idle",
    run: scanFullCounts,
    meta: () => ({
      pathname: window.location.pathname,
    }),
  });

  return () => {
    stopObserver();
    $$<HTMLElement>(".basePlayerContainer[data-show-full-count]").forEach(($el) => {
      $el.removeAttribute("data-show-full-count");
    });
  };
}
