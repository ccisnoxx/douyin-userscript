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
  let revision = 0;
  const result = DOMUtils.on(
    document,
    "click",
    'div[data-e2e="video-share-container"] div[data-inuser="false"] button:contains("复制链接")',
    async (event, selectorTarget) => {
      DOMUtils.preventEvent(event);
      const current = ++revision;
      const $click = selectorTarget;
      const rectFiber = utils.getReactInstance($click.parentElement as HTMLElement)?.reactFiber;
      const props = rectFiber?.return?.return?.memoizedProps;
      const buttonInfo = props?.awemeInfo as DouYinVideoAwemeInfoWithDOM | undefined;
      const readUrl = (info?: DouYinVideoAwemeInfoWithDOM | null) => {
        const url = info?.shareInfo?.shareUrl;
        return typeof url === "string" ? url.trim() : "";
      };
      let shareUrl = readUrl(buttonInfo);
      if (!shareUrl) {
        const fallback = douYinPlayerRuntime.resolveAwemeIdentity($click).awemeInfo;
        shareUrl = readUrl(fallback);
        if (!shareUrl) {
          Qmsg.error(buttonInfo || fallback ? "获取shareUrl属性失败" : "获取awemeInfo属性失败");
          return;
        }
      }
      try {
        const url = new URL(shareUrl);
        url.search = "";
        shareUrl = url.href;
      } catch {
        // 站点也可能给出相对链接，此时保留原文。
      }
      const toast = props?.toast;
      let copied = false;
      try {
        copied = await utils.copy(shareUrl);
      } catch (error) {
        if (current === revision) log.error("复制链接失败", error);
      }
      if (current !== revision) return;
      const text = copied ? "已复制链接" : "复制链接失败";
      if (typeof toast === "function") toast(text);
      else if (copied) Qmsg.success(text);
      else Qmsg.error(text);
    },
    { capture: true, overrideTarget: false }
  );
  return [
    () => {
      revision++;
      result.off();
    },
  ];
}
