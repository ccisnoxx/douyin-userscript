import { DOMUtils, addStyle, utils } from "@/env";
import { defineActionFeature, defineMenuFeature, mDouYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { DouYinUtils } from "@/utils/DouYinUtils";
import blockCSS from "./block.css?raw";
import Qmsg from "qmsg";
import { DouYinUrlHandler } from "@/router/DouYinUrlHandler";

export const MDouYinShareUser = {
  init() {
    mDouYinFeatureRuntime.registerMany([
      defineActionFeature({
        id: "m-dy-share-user:css",
        scope: "global",
        order: -10,
        mount: () => addStyle(blockCSS),
      }),
      defineMenuFeature({
        id: "m-dy-share-user-cover-playlet-list",
        scope: "global",
        keys: "m-dy-share-user-coverPlayletList",
        trackValues: false,
        mount: () => this.coverPlayletList(),
      }),
      defineMenuFeature({
        id: "m-dy-share-user-cover-post-list",
        scope: "global",
        keys: "m-dy-share-user-coverPostListContainer",
        trackValues: false,
        mount: () => this.coverPostListContainer(),
      }),
    ]);
  },
  /**
   * 覆盖视频合集点击事件
   */
  coverPlayletList() {
    const result = DOMUtils.on(
      document,
      "click",
      ".user-playlet-list .playlet-item",
      (event, $click) => {
        DOMUtils.preventEvent(event);

        const reactFiber = utils.getReactInstance($click)?.reactFiber;
        const key = reactFiber?.key;
        if (key == null) {
          Qmsg.error("获取视频合集key失败");
          return;
        }
        const index = reactFiber?.index;
        if (index == null) {
          Qmsg.error("获取视频合集index失败");
          return;
        }
        const playletList = reactFiber?.return?.return?.pendingProps?.playletList;
        if (!Array.isArray(playletList)) {
          Qmsg.error("获取视频合集playletList失败");
          return;
        }
        const currentPlaylet = typeof index === "number" ? playletList[index] : null;
        const mixId = currentPlaylet?.mix_id;
        if (!mixId) {
          Qmsg.error("获取视频合集mix_id失败");
          return;
        }
        const url = DouYinUrlHandler.getCollectionUrl(String(mixId));
        window.open(url, "_blank", "noopener,noreferrer");
      },
      {
        capture: true,
      }
    );
    return [result.off];
  },
  /**
   * 覆盖视频列表点击事件
   */
  coverPostListContainer() {
    const result = DOMUtils.on(
      document,
      "click",
      ".post-list-container .user-post-cover",
      (event, $click) => {
        DOMUtils.preventEvent(event);
        const reactFiber = utils.getReactInstance($click)?.reactFiber;
        const rawUrl = reactFiber?.return?.memoizedProps?.productionUrl;
        let candidateUrl: unknown = rawUrl;
        if (typeof rawUrl === "string") {
          const trimmed = rawUrl.trim();
          if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
            try {
              candidateUrl = new URL(trimmed, window.location.origin).href;
            } catch {
              candidateUrl = "";
            }
          }
        }
        const safeUrl = DouYinUtils.sanitizeHttpUrl(candidateUrl);
        if (safeUrl && /^https?:\/\//i.test(safeUrl)) {
          window.open(safeUrl, "_blank", "noopener,noreferrer");
        } else {
          Qmsg.error("获取视频链接失败");
        }
      },
      {
        capture: true,
      }
    );
    return [result.off];
  },
};
