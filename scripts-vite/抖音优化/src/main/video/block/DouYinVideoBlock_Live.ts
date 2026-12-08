import { log } from "@/env";
import {
  defineMenuFeature,
  douYinFeatureRuntime,
  isDouYinNonLiveIndexRoute,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { DouYinVideoBlock_Live_PlayerCompomemts } from "./DouYinVideoBlock_Live_PlayerCompomemts";
import { addBlockCSS } from "@components/env.base";

export const DouYinVideoBlock_Live = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["dy-video-live-block-tipClickOrKeyboardFEnterLiveRoom", () => this.tipClickOrKeyboardFEnterLiveRoom()],
      ["dy-video-live-block-yellowCar", () => this.blockYellowCar()],
      ["dy-video-live-block-highlight", () => this.blockHighlight()],
    ];
    douYinFeatureRuntime.batch(() => {
      douYinFeatureRuntime.registerMany(
        bindings.map(([key, mountFn]) =>
          defineMenuFeature({
            id: `dy-video-block-live:${key}`,
            scope: "route",
            keys: key,
            matchRoute: isDouYinNonLiveIndexRoute,
            trackValues: false,
            mount: mountFn,
          })
        )
      );
      DouYinVideoBlock_Live_PlayerCompomemts.init();
    });
  },
  /**
   * 【屏蔽】点击或按F进入直播间
   */
  tipClickOrKeyboardFEnterLiveRoom() {
    log.info(`【屏蔽】点击或按F进入直播间`);
    return addBlockCSS(
      '[data-e2e="feed-live"] .douyin-player > a',
      '[data-e2e="feed-live"] [data-e2e="basicPlayer"] > a',
      // 搜索页面的
      '.search-result-card [data-e2e="basicPlayer"] > a[href]',
      ".search-result-card .douyin-player > a[href]"
    );
  },
  /**
   * 【屏蔽】小黄车
   */
  blockYellowCar() {
    log.info("【屏蔽】小黄车");
    return addBlockCSS(
      '[data-e2e="feed-live"] .douyin-player > div:has([data-e2e="yellowCart-container"])',
      '[data-e2e="feed-live"] [data-e2e="basicPlayer"] > div:has([data-e2e="yellowCart-container"])',
      // 搜索页面的
      '.search-result-card .douyin-player > div:has([data-e2e="yellowCart-container"])'
    );
  },
  /**
   * 【屏蔽】本场高光
   */
  blockHighlight() {
    log.info(`【屏蔽】本场高光`);
    return addBlockCSS(
      '[data-e2e="feed-live"] div:has(+a[data-e2e="live-slider"]):has(img)',
      '[data-e2e="feed-live"] .highlightPlayer'
    );
  },
};
