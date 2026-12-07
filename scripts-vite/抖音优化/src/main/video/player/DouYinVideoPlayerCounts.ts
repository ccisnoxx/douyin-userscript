/**
 * Display exact numeric like/comment/collect/share counts on video player items.
 */
import { $, $$, DOMUtils, log, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinPerformance } from "@/performance/DouYinPerformance";
import { DouYinRouter } from "@/router/DouYinRouter";
import type { ReactFiberNode } from "@whitesev/utils/dist/types/src/types/React.js";
import type { DouYinVideoAwemeInfoWithDOM, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";
import { DouYinVideoFilter } from "../filter/DouYinVideoFilter";

/**
 * 显示点赞、评论、收藏、分享的具体数量
 */
export function showCompleteLikeCommentCollectShareCount() {
  log.info(`显示点赞、评论、收藏、分享的具体数量`);
  const filterBase = DouYinVideoFilter.$data.filterBase;
  const lockFn = new utils.LockFunction(() => {
    let candidateCount = 0;
    DouYinPerformance.measure(
      "player.showFullCounts.scan",
      () => {
        if (DouYinRouter.isLive()) {
          return;
        }
        const $containers = $$<HTMLElement>(".basePlayerContainer:not([data-show-full-count])");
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
          let transformAwemeInfo: Required<DouYinVideoConversionInfo>;
          const transformAwemeInfoWithDOM = filterBase.parseAwemeInfoDictData(
            awemeInfo,
            "dom",
            true
          ) as Required<DouYinVideoConversionInfo>;
          if (import.meta.env.DEV) {
            log.info("DOM上解析出的transformAwemeInfo：", transformAwemeInfoWithDOM);
          }
          if (
            typeof transformAwemeInfoWithDOM.awemeId === "string" &&
            DouYinVideoFilter.$data.networkAwemeInfoMap.has(transformAwemeInfoWithDOM.awemeId)
          ) {
            const awemeInfoMapData = DouYinVideoFilter.$data.networkAwemeInfoMap.get(transformAwemeInfoWithDOM.awemeId);
            transformAwemeInfo = awemeInfoMapData.transformAwemeInfo as Required<DouYinVideoConversionInfo>;
            if (import.meta.env.DEV) {
              log.info(`网络请求的awemeInfo: `, awemeInfoMapData.awemeInfo);
              log.info(`网络请求解析出的transformAwemeInfo: `, awemeInfoMapData.transformAwemeInfo);
            }
          } else {
            transformAwemeInfo = transformAwemeInfoWithDOM;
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
          $basePlayerContainer.setAttribute("data-show-full-count", "true");
          if ($digg) {
            DOMUtils.text($digg, transformAwemeInfo.diggCount);
          }
          if ($comment) {
            DOMUtils.text($comment, transformAwemeInfo.commentCount);
          }
          if ($collect) {
            DOMUtils.text($collect, transformAwemeInfo.collectCount);
          }
          if ($share) {
            DOMUtils.text($share, transformAwemeInfo.shareCount);
          }
        });
      },
      () => ({
        pathname: window.location.pathname,
        candidateCount,
      })
    );
  });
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
    run: () => {
      lockFn.run();
    },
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
