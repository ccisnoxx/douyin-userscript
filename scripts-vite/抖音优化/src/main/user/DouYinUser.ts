import { addStyle, DOMUtils, utils } from "@/env";
import { DouYinRouter } from "@/router/DouYinRouter";
import { defineActionFeature, defineMenuFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import { ReactUtils } from "@components/utils/ReactUtils";
import Qmsg from "qmsg";
import { mountCollectedMusic, isMusicCollection } from "./DouYinUserMusic";
import blockCSS from "./css/block.css?raw";
import { DouYinUserBlock } from "./block/DouYinUserBlock";

export const DouYinUser = {
  init() {
    douYinFeatureRuntime.batch(() => {
      DouYinUserBlock.init();
      douYinFeatureRuntime.registerMany([
        defineMenuFeature({
          id: "dy-user-music-download",
          scope: "route-instance",
          keys: "dy-user-music-download",
          matchRoute: isMusicCollection,
          waitDomReady: true,
          mount: ({ signal }) => mountCollectedMusic(signal),
        }),
        defineActionFeature({
          id: "dy-user-block-css",
          scope: "route",
          matchRoute: (route) => route.isUser && !route.isSearch,
          mount: () => addStyle(blockCSS),
        }),
        defineMenuFeature({
          id: "dy-user-add-show-uid",
          scope: "route",
          keys: "dy-user-addShowUserUID",
          matchRoute: (route) => route.isUser && !route.isSearch,
          remountOnRouteChange: true,
          waitDomReady: true,
          trackValues: false,
          mount: ({ signal }) => this.addShowUserUID(signal),
        }),
      ]);
    });
  },
  /**
   * 显示UID
   */
  addShowUserUID(signal?: AbortSignal) {
    const nodeClassName = "gm-user-uid";
    let clickOff: (() => void) | undefined;
    ReactUtils.waitReactPropsToSet(
      `[data-e2e="user-detail"] [data-e2e="user-info"]`,
      "reactFiber",
      {
        msg: "显示UID",
        check(reactInstance) {
          return typeof reactInstance?.return?.memoizedProps?.userInfo?.uid === "string";
        },
        set(reactInstance, $target) {
          if (signal?.aborted || !DouYinRouter.isUser()) {
            return;
          }
          const uid: string = reactInstance?.return?.memoizedProps?.userInfo?.uid;
          clickOff?.();
          clickOff = undefined;
          DOMUtils.remove($target.querySelectorAll<HTMLElement>(`.${nodeClassName}`));
          const $userUID = DOMUtils.createElement(
            "p",
            {
              className: nodeClassName,
            },
            {
              style:
                "color: var(--color-text-t3);margin-right: 20px;font-size: 12px;line-height: 20px;cursor: pointer;",
            }
          );
          const $uidSpan = document.createElement("span");
          $uidSpan.textContent = `UID：${uid}`;
          $userUID.appendChild($uidSpan);
          const listener = DOMUtils.on($userUID, "click", (event) => {
            DOMUtils.preventEvent(event);
            utils.copy(uid);
            Qmsg.success("复制成功");
          });
          clickOff = listener.off;
          $target.appendChild($userUID);
        },
      },
      { signal }
    );
    return () => {
      clickOff?.();
      clickOff = undefined;
      DOMUtils.remove(`.${nodeClassName}`);
    };
  },
};
