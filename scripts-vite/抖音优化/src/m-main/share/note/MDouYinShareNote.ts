import { DOMUtils, addStyle, log, utils } from "@/env";
import { DouYinUrlHandler } from "@/router/DouYinUrlHandler";
import {
  defineActionFeature,
  defineMenuFeature,
  mDouYinFeatureRuntime,
  type FeatureSyncCleanupResult,
} from "@/runtime/FeatureRuntime";
import { addBlockCSS } from "@components/env.base";
import Qmsg from "qmsg";
import blockCSS from "./block.css?raw";

export const MDouYinShareNote = {
  init() {
    const bindings: [string, () => FeatureSyncCleanupResult][] = [
      ["m-dy-share-note-blockRecommend", () => this.blockRecommend()],
      ["m-dy-share-note-blockComment", () => this.blockComment()],
      ["m-dy-share-note-blockFooterToobar", () => this.blockFooterToobar()],
      ["m-dy-share-note-coverUser", () => this.coverUser()],
      ["m-dy-share-note-coverHashTag", () => this.coverHashTag()],
      ["m-dy-share-note-coverMusic", () => this.coverMusic()],
      ["m-dy-share-note-coverRecommend", () => this.coverRecommend()],
      ["m-dy-share-note-coverExcitingGraphicsAndText", () => this.coverExcitingGraphicsAndText()],
    ];
    mDouYinFeatureRuntime.registerMany([
      defineActionFeature({
        id: "m-dy-share-note:css",
        scope: "global",
        order: -10,
        mount: () => addStyle(blockCSS),
      }),
      ...bindings.map(([key, mountFn]) =>
        defineMenuFeature({
          id: `m-dy-share-note:${key}`,
          scope: "global",
          keys: key,
          trackValues: false,
          mount: mountFn,
        })
      ),
    ]);
  },
  /**
   * 【屏蔽】相关推荐
   */
  blockRecommend() {
    log.info("【屏蔽】相关推荐");
    return addBlockCSS(".recommend-con");
  },
  /**
   * 【屏蔽】评论
   */
  blockComment() {
    log.info("【屏蔽】评论");
    return addBlockCSS(".comment-con");
  },
  /**
   * 【屏蔽】底部工具栏
   */
  blockFooterToobar() {
    log.info("【屏蔽】底部工具栏");
    return addBlockCSS(".footer-con");
  },
  /**
   * 覆盖相关推荐的点击事件
   */
  coverRecommend() {
    log.info("覆盖相关推荐的点击事件");
    const result = DOMUtils.on(
      document,
      "click",
      "#masonry .card",
      (event, $click) => {
        DOMUtils.preventEvent(event);
        const rectFiber = utils.getReactInstance($click).reactFiber;
        if (!rectFiber) {
          log.error("获取reactFiber失败");
          Qmsg.error("获取reactFiber失败");
          return;
        }
        const awemeId = rectFiber?.return?.memoizedProps?.awemeId;
        if (!awemeId) {
          log.error("获取笔记awemeId失败");
          Qmsg.error("获取笔记awemeId失败");
          return;
        }
        const url = DouYinUrlHandler.getNoteUrl(awemeId);
        window.open(url, "_blank", "noopener,noreferrer");
      },
      { capture: true, overrideTarget: false }
    );
    return [result.off];
  },
  /**
   * 覆盖用户点击事件
   */
  coverUser() {
    log.info("覆盖用户点击事件");
    const callback = (event: MouseEvent | PointerEvent, $click: HTMLElement) => {
      DOMUtils.preventEvent(event);
      const rectFiber = utils.getReactInstance($click).reactFiber;
      if (!rectFiber) {
        log.error("获取reactFiber失败");
        Qmsg.error("获取reactFiber失败");
        return;
      }
      const sec_id = rectFiber?.return?.return?.memoizedProps?.video?.authorInfo?.sec_uid;
      if (!sec_id) {
        log.error("获取用户sec_uid失败");
        Qmsg.error("获取用户sec_uid失败");
        return;
      }
      const url = DouYinUrlHandler.getUserHomeUrl(String(sec_id));
      window.open(url, "_blank", "noopener,noreferrer");
    };
    const result = DOMUtils.on(document, "click", ".message-con__top", callback, { capture: true });
    return [result.off];
  },
  /**
   * 覆盖话题点击事件
   */
  coverHashTag() {
    log.info("覆盖话题点击事件");
    const callback = (event: MouseEvent | PointerEvent, $click: HTMLElement) => {
      DOMUtils.preventEvent(event);
      const rectFiber = utils.getReactInstance($click).reactFiber;
      if (!rectFiber) {
        Qmsg.error("获取reactFiber失败");
        return;
      }
      const index = rectFiber?.index;
      const splitStrArr = rectFiber?.return?.return?.return?.return?.memoizedProps?.video?.splitStrArr;
      const currentSplitStr = Array.isArray(splitStrArr) && typeof index === "number" ? splitStrArr[index] : null;
      const hashtagId = currentSplitStr?.hashtagId;
      if (!hashtagId) {
        log.error("获取话题hashtagId失败");
        Qmsg.error("获取话题hashtagId失败");
        return;
      }
      const url = DouYinUrlHandler.getHashTagUrl(hashtagId);
      window.open(url, "_blank", "noopener,noreferrer");
    };
    const result = DOMUtils.on(
      document,
      "click",
      ".message-con__content__body .message-con__content__body-text",
      callback,
      {
        capture: true,
      }
    );
    return [result.off];
  },
  /**
   * 覆盖音乐点击事件
   */
  coverMusic() {
    log.info("覆盖音乐点击事件");
    const result = DOMUtils.on(
      document,
      "click",
      ".message-con__footer",
      (event, $click) => {
        DOMUtils.preventEvent(event);
        const rectFiber = utils.getReactInstance($click).reactFiber;

        if (!rectFiber) {
          log.error("获取reactFiber失败");
          Qmsg.error("获取reactFiber失败");
          return;
        }
        const musicId = rectFiber?.return?.return?.memoizedProps?.video?.musicId;
        if (!musicId) {
          log.error("获取音乐musicId失败");
          Qmsg.error("获取音乐musicId失败");
          return;
        }
        const url = DouYinUrlHandler.getMusicUrl(musicId);
        window.open(url, "_blank", "noopener,noreferrer");
      },
      { capture: true }
    );
    return [result.off];
  },
  /**
   * 覆盖精彩图文点击事件
   */
  coverExcitingGraphicsAndText() {
    log.info("覆盖精彩图文点击事件");
    const result1 = DOMUtils.on(
      document,
      "click",
      ".container .related-list-con .related-note-item",
      (event, $click) => {
        DOMUtils.preventEvent(event);
        const rectFiber = utils.getReactInstance($click).reactFiber;

        if (!rectFiber) {
          log.error("获取reactFiber失败");
          Qmsg.error("获取reactFiber失败");
          return;
        }
        const itemData = rectFiber?.return?.memoizedProps?.itemData;
        const awemeId = itemData?.awemeId;
        if (!awemeId) {
          log.error("获取图文awemeId失败");
          Qmsg.error("获取图文awemeId失败");
          return;
        }
        const url = DouYinUrlHandler.getNoteUrl(awemeId);
        window.open(url, "_blank", "noopener,noreferrer");
      },
      { capture: true }
    );
    // 推荐更多精彩图文
    // 查看更多
    const result2 = DOMUtils.on(document, "click", ".related-title-con", (event) => DOMUtils.preventEvent(event), {
      capture: true,
    });
    return [result1.off, result2.off];
  },
};
