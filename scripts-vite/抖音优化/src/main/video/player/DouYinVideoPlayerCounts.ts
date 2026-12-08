/**
 * Display exact numeric like/comment/collect/share counts on video player items.
 */
import { $, $$, DOMUtils, log } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import { douYinAwemeStore } from "../aweme/AwemeStore";
import { registerNetworkAwemeConsumer } from "../filter/DouYinVideoFilterNetwork";
import { douYinPlayerRuntime } from "./DouYinPlayerRuntime";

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
        const isVideoDetail = DouYinRouter.isVideo();
        const hasPrimaryDetailContainer =
          isVideoDetail &&
          ($containers.some(($item) => Boolean($item.closest('[data-e2e="video-detail"]'))) ||
            Boolean($('[data-e2e="video-detail"] .basePlayerContainer')));
        let appliedVideoDetailCounts = false;
        let $detailDigg: HTMLElement | undefined | null;
        let $detailComment: HTMLElement | undefined | null;
        let $detailCollect: HTMLElement | undefined | null;
        let $detailShare: HTMLElement | undefined | null;
        if (isVideoDetail && $containers.length > 0) {
          // 在单个视频页面，点赞、评论、收藏、分享按钮不在右侧，在视频下面；只查询一次复用给整批容器
          $detailDigg = $(
            '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(1) > span:not(:has(>*))'
          );
          $detailComment = $(
            '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(2) > span:not(:has(>*))'
          );
          $detailCollect = $(
            '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(3) > span:not(:has(>*))'
          );
          $detailShare = $(
            '[data-e2e="detail-video-info"] div:has(>[data-e2e="video-share-icon-container"]) > div:nth-child(4) > span:not(:has(>*))'
          );
        }
        $containers.forEach(($basePlayerContainer) => {
          if (isVideoDetail) {
            if (appliedVideoDetailCounts) {
              return;
            }
            if (hasPrimaryDetailContainer && !$basePlayerContainer.closest('[data-e2e="video-detail"]')) {
              return;
            }
          }
          const { awemeInfo } = douYinPlayerRuntime.resolveAwemeIdentity($basePlayerContainer);
          if (!awemeInfo) {
            return;
          }
          if (isVideoDetail) {
            appliedVideoDetailCounts = true;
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
          const networkStats =
            typeof domAwemeId === "string" ? douYinAwemeStore.getStatsProjection(domAwemeId) : undefined;
          if (networkStats) {
            counts = networkStats;
            if (import.meta.env.DEV) {
              log.info(`AwemeStore 网络互动计数: `, networkStats);
            }
          } else {
            counts = {
              diggCount: awemeInfo.stats?.diggCount ?? 0,
              commentCount: awemeInfo.stats?.commentCount ?? 0,
              collectCount: awemeInfo.stats?.collectCount ?? 0,
              shareCount: awemeInfo.stats?.shareCount ?? 0,
            };
          }

          let $digg: HTMLElement | undefined | null,
            $comment: HTMLElement | undefined | null,
            $collect: HTMLElement | undefined | null,
            $share: HTMLElement | undefined | null;
          if (isVideoDetail) {
            $digg = $detailDigg;
            $comment = $detailComment;
            $collect = $detailCollect;
            $share = $detailShare;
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
  const stopNetworkCollector = registerNetworkAwemeConsumer("counts");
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
    stopNetworkCollector();
    stopObserver();
    $$<HTMLElement>(".basePlayerContainer[data-show-full-count]").forEach(($el) => {
      $el.removeAttribute("data-show-full-count");
    });
  };
}
