/**
 * Share-copy hook for video pages.
 */
import { DOMUtils, log, utils } from "@/env";
import Qmsg from "qmsg";
import type { DouYinVideoAwemeInfoWithDOM } from "../../../../types/DouYinVideoType";
import { douYinPlayerRuntime } from "./DouYinPlayerRuntime";

/**
 * 修改页面的分享-复制链接
 */
export function hookCopyLinkButton() {
  log.info("修改页面的分享-复制链接");
  const result = DOMUtils.on(
    document,
    "click",
    'div[data-e2e="video-share-container"] div[data-inuser="false"] button:contains("复制链接")',
    (event, selectorTarget) => {
      DOMUtils.preventEvent(event);
      const $click = selectorTarget;
      const rectFiber = utils.getReactInstance($click.parentElement as HTMLElement)?.reactFiber;
      const buttonAwemeInfo = rectFiber?.return?.return?.memoizedProps?.awemeInfo as DouYinVideoAwemeInfoWithDOM | null;
      const hasShareUrl = (candidate: DouYinVideoAwemeInfoWithDOM | null | undefined) =>
        typeof candidate?.shareInfo?.shareUrl === "string" && candidate.shareInfo.shareUrl !== "";
      // Prefer button-owned awemeInfo (or whichever candidate actually provides shareInfo.shareUrl)
      // so a root-level `originData` fallback in DouYinPlayerRuntime never shadows the button's awemeInfo.
      let awemeInfo: DouYinVideoAwemeInfoWithDOM | null = hasShareUrl(buttonAwemeInfo) ? buttonAwemeInfo : null;
      if (!awemeInfo) {
        const runtimeAwemeInfo = douYinPlayerRuntime.resolveAwemeIdentity($click).awemeInfo;
        awemeInfo = hasShareUrl(runtimeAwemeInfo) ? runtimeAwemeInfo : (buttonAwemeInfo ?? runtimeAwemeInfo ?? null);
      }
      if (awemeInfo == null || typeof awemeInfo !== "object") {
        Qmsg.error("获取awemeInfo属性失败");
        return;
      }
      log.info(`视频awemeInfo：`, awemeInfo);
      let shareUrl = awemeInfo?.shareInfo?.shareUrl;
      if (typeof shareUrl !== "string") {
        Qmsg.error("获取shareUrl属性失败");
        return;
      }
      log.info(`视频链接：` + shareUrl);
      try {
        const shareUrlInst = new URL(shareUrl);
        shareUrlInst.search = "";
        shareUrl = shareUrlInst.toString();
        log.info(`去除search参数后的链接：` + shareUrl);
      } catch {}
      utils.copy(shareUrl).then((copyFlag) => {
        let toast = rectFiber?.return?.return?.memoizedProps?.toast;
        if (copyFlag) {
          toast = typeof toast === "function" ? toast : Qmsg.success;
          toast("已复制链接");
        } else {
          toast = typeof toast === "function" ? toast : Qmsg.error;
          toast("复制链接失败");
        }
      });
    },
    { capture: true, overrideTarget: false }
  );
  return [result.off];
}
