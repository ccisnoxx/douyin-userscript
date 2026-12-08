import { DOMUtils, addStyle, log, utils } from "@/env";
import { defineActionFeature, defineMenuFeature, mDouYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import blockCSS from "./block.css?raw";
import Qmsg from "qmsg";
import { DouYinUrlHandler } from "@/router/DouYinUrlHandler";

export const MDouYinShareChallenge = {
  init() {
    mDouYinFeatureRuntime.registerMany([
      defineActionFeature({
        id: "m-dy-share-challenge:css",
        scope: "global",
        order: -10,
        mount: () => addStyle(blockCSS),
      }),
      defineMenuFeature({
        id: "m-dy-share-challenge-cover-top-jump",
        scope: "global",
        keys: "m-dy-share-challenge-coverTopJump",
        trackValues: false,
        mount: () => this.coverTopJump(),
      }),
      defineMenuFeature({
        id: "m-dy-share-challenge-cover-video-card",
        scope: "global",
        keys: "m-dy-share-challenge-coverVideoCard",
        trackValues: false,
        mount: () => this.coverVideoCard(),
      }),
    ]);
  },
  /**
   * 阻止上面区域点击跳转至下载页面
   */
  coverTopJump() {
    log.info("阻止上面区域点击跳转至下载页面");
    const result = DOMUtils.on(
      document,
      "click",
      ".challenge-body",
      (event) => {
        DOMUtils.preventEvent(event);
      },
      {
        capture: true,
        overrideTarget: false,
      }
    );
    return [result.off];
  },
  /**
   * 覆盖视频卡片点击事件
   */
  coverVideoCard() {
    log.info("覆盖视频卡片点击事件");
    const callback = (event: MouseEvent | PointerEvent, $click: HTMLElement) => {
      DOMUtils.preventEvent(event);
      const rectFiber = utils.getReactInstance($click).reactFiber;
      if (!rectFiber) {
        log.error("获取reactFiber失败");
        Qmsg.error("获取reactFiber失败");
        return;
      }
      const listData = rectFiber?.return?.return?.return?.memoizedProps?.listData;
      const index = rectFiber?.index;
      const currentList = Array.isArray(listData) && typeof index === "number" ? listData[index] : null;
      const awemeId = currentList?.aweme_id;
      if (!awemeId) {
        log.error("获取视频aweme_id失败");
        Qmsg.error("获取视频aweme_id失败");
        return;
      }
      const url = DouYinUrlHandler.getVideoUrl(String(awemeId));
      window.open(url, "_blank", "noopener,noreferrer");
    };
    const result = DOMUtils.on(document, "click", "#pagelet-worklist li.item", callback, {
      capture: true,
      overrideTarget: false,
    });
    return [result.off];
  },
};
