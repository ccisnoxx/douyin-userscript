import { $, addStyle, DOMUtils, log, utils } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";
import { addBlockCSS } from "@components/env.base";
import { PatchScope } from "@/utils/PatchScope";
import { DouYinElementUtil } from "../utils/DouYinElementUtil";

const DISGUISE_AVATAR_DATA_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='32' fill='%23161823'/%3E%3Ccircle cx='32' cy='25' r='11' fill='%23fe2c55'/%3E%3Cpath d='M14 54c2.5-10 10-15 18-15s15.5 5 18 15' fill='%2325f4ee'/%3E%3C/svg%3E";

export const DouYinAccount = {
  /**
   * 伪装登录
   */
  disguiseLogin() {
    if (DouYinRouter.isLiveUCenter()) {
      return;
    }
    log.info("伪装登录");
    let result: any[] = [
      addBlockCSS(
        // 视频清晰度上面的弹出的 当前观看xxx画质，登录即可畅想xxx画质
        ".login-tooltip-slot"
      ),
    ];
    const WAIT_TIME = 20000;
    const uid = parseInt((Math.random() * 1e5).toString());
    // const uid = 114514;
    const info = {
      uid: uid,
      secUid: "",
      shortId: parseInt((Math.random() * 1000000000).toString()),
      realName: "乌萨奇",
      nickname: "乌萨奇", // 昵称
      desc: "除草证3级", // 描述
      gender: 0, // 性别
      avatarUrl: DISGUISE_AVATAR_DATA_URL, // 头像
      avatar300Url: DISGUISE_AVATAR_DATA_URL,
      followStatus: 0,
      followerStatus: 0,
      awemeCount: 0, // 作品数量
      watchLaterCount: 0, // 稍后再看数量
      followingCount: 0, // 关注
      followerCount: 0,
      followerCountStr: "",
      mplatformFollowersCount: 9999999, // 粉丝数量
      favoritingCount: 0, // 我的喜欢的数量
      totalFavorited: 9999999, // 获赞
      userCollectCount: {
        logPb: {
          impr_id: "",
        },
        collectCountList: [],
        statusCode: 0,
        extra: {
          fatal_item_ids: [],
          logid: "",
          now: Date.now(),
        },
      },
      uniqueId: "",
      customVerify: "",
      generalPermission: {
        is_hit_active_fans_grayed: false,
      },
      age: new Date().getFullYear() - 2019, // 年龄
      country: "",
      province: "",
      city: "",
      district: "",
      school: "chiikawa", // 学校
      schoolVisible: 1, // 控制学校显示
      enterpriseVerifyReason: "",
      secret: 1,
      userCanceled: false,
      roomData: {},
      shareQrcodeUrl: "",
      shareInfo: {
        boolPersist: 1,
        shareDesc: "长按复制此条消息，打开抖音搜索，查看TA的更多作品。",
        shareImageUrl: {
          uri: "",
          url_list: [],
        },
        shareQrcodeUrl: {
          uri: "",
          url_list: [],
        },
        shareUrl: "",
        shareWeiboDesc: "长按复制此条消息，打开抖音搜索，查看TA的更多作品。",
      },
      coverAndHeadImageInfo: {
        profileCoverList: [],
      },
      roomId: 0,
      favoritePermission: 1,
      viewHistoryPermission: true,
      isGovMediaVip: false,
      isStar: false,
      hideLocation: false,
      needSpecialShowFollowerCount: false,
      continuationState: 0,
      im_role_ids: [],
      accountCertInfo: {},
      close_consecutive_chat: 0,
      profileRankLabel: null,
    };
    Object.freeze(info);
    /**
     * 获取用户信息
     * @param $el
     */
    const getUserInfo = function ($el: HTMLElement) {
      const userInfoList = [];
      const reactInstance = utils.getReactInstance($el);
      const reactFiber = reactInstance?.reactFiber;
      const reactProps = reactInstance?.reactProps;
      if (reactFiber?.alternate?.return?.memoizedProps?.userInfo) {
        userInfoList.push(reactFiber?.alternate?.return?.memoizedProps?.userInfo);
      }
      if (reactFiber?.alternate?.return?.memoizedProps?.userInfo?.userInfo) {
        userInfoList.push(reactFiber?.alternate?.return?.memoizedProps?.userInfo.userInfo);
      }
      if (reactFiber?.alternate?.return?.return?.memoizedProps?.userInfo) {
        userInfoList.push(reactFiber?.alternate?.return?.return?.memoizedProps?.userInfo);
      }
      if (reactFiber?.alternate?.return?.return?.memoizedProps?.userInfo?.userInfo) {
        userInfoList.push(reactFiber?.alternate?.return?.return?.memoizedProps?.userInfo.userInfo);
      }
      return userInfoList;
    };
    /**
     * 设置登录
     * @param $el
     */
    const setLogin = function ($el: HTMLElement) {
      getUserInfo($el).forEach((userInfo) => {
        if (!userInfo.isLogin) {
          userInfo.info = info;
          userInfo.isLogin = true;
          userInfo.statusCode = 0;
        }
      });
    };
    const isFeedOrSearchRoute =
      DouYinRouter.isSearch() ||
      (!DouYinRouter.isLive() &&
        !DouYinRouter.isUser() &&
        !DouYinRouter.isVideo() &&
        !DouYinRouter.isNote() &&
        !DouYinRouter.isChat());
    if (isFeedOrSearchRoute) {
      result.push(DouYinElementUtil.watchFeedVideoListChange(setLogin));
    }
    {
      // Observer is created after async DOM readiness; cleanup may run before the node appears.
      let cleaned = false;
      let stopObserver: (() => void) | undefined;
      DOMUtils.waitNode<HTMLDivElement>("#root div[class*='-os']", WAIT_TIME)
        .then(() => {
          if (cleaned) {
            return;
          }
          stopObserver = DouYinMutationScheduler.register({
            id: "account.disguiseLogin.feedRoot",
            scope: "account",
            target: document.body || document.documentElement,
            config: {
              subtree: true,
              childList: true,
            },
            mutationSelectors: ["#root div[class*='-os']", "#douyin-right-container"],
            immediate: true,
            minIntervalMs: 250,
            priority: "idle",
            run: () => {
              const $os = DouYinElementUtil.selectorRootOSNode();
              if (!$os) {
                return;
              }
              setLogin($os);
            },
            meta: () => ({
              pathname: window.location.pathname,
            }),
          });
        })
        .catch((err) => {
          if (!cleaned) {
            log.error("伪装登录：等待视频列表根节点失败", err);
          }
        });
      result.push(() => {
        cleaned = true;
        stopObserver?.();
      });
    }
    /* 直播的顶部live */
    if (DouYinRouter.isLive()) {
      log.info("伪装登录：live");
      // Keep async registration route-safe when the feature is disabled before waitNode resolves.
      let cleaned = false;
      let stopObserver: (() => void) | undefined;
      DOMUtils.waitNode<HTMLDivElement>(`[id^="douyin-header"] div:has(.dy-tip-container)`, WAIT_TIME).then(() => {
        if (cleaned) {
          return;
        }
        stopObserver = DouYinMutationScheduler.register({
          id: "account.disguiseLogin.liveHeader",
          scope: "account",
          target: document.body || document.documentElement,
          config: {
            subtree: true,
            childList: true,
          },
          mutationSelectors: [`[id^="douyin-header"]`, ".dy-tip-container"],
          immediate: true,
          minIntervalMs: 100,
          priority: "frame",
          run: () => {
            const $header = $<HTMLDivElement>(`[id^="douyin-header"]`);
            if (!$header) {
              return;
            }
            setLogin($header);
          },
          meta: () => ({
            pathname: window.location.pathname,
          }),
        });
      });
      result.push(() => {
        cleaned = true;
        stopObserver?.();
      });
    } else if (DouYinRouter.isSearch()) {
      log.info("伪装登录：search");
      /* 搜索 */
      function setUserInfoBySearch($ele: HTMLElement) {
        /* 搜索页面的用户信息 */
        const $react = utils.getReactInstance($ele);
        const reactFiber = $react?.reactFiber;
        const reactProps = $react?.reactProps;
        if (typeof reactProps?.children?.[1]?.props?.userInfo?.isLogin === "boolean") {
          Reflect.set(reactProps.children[1].props.userInfo, "isLogin", true);
        }
        if (typeof reactProps?.children?.[1]?.props?.isClient === "boolean") {
          Reflect.set(reactProps.children[1].props, "isClient", true);
        }
      }
      // Keep async registration route-safe when the feature is disabled before waitNode resolves.
      let cleaned = false;
      let stopObserver: (() => void) | undefined;
      DOMUtils.waitNode<HTMLDivElement>("#root > div", WAIT_TIME).then(($rootDiv) => {
        if (cleaned || !$rootDiv) {
          if (!$rootDiv) {
            log.error("#root > div获取失败");
          }
          return;
        }
        let $currentRootDiv: HTMLDivElement | null | undefined = $rootDiv;
        stopObserver = DouYinMutationScheduler.register({
          id: "account.disguiseLogin.searchRoot",
          scope: "account",
          target: document,
          config: {
            subtree: true,
            childList: true,
          },
          mutationSelectors: ["#root > div"],
          immediate: true,
          minIntervalMs: 250,
          priority: "idle",
          run: () => {
            if (!$currentRootDiv?.isConnected) {
              $currentRootDiv = $<HTMLDivElement>("#root > div");
            }
            if (!$currentRootDiv) {
              return;
            }
            setUserInfoBySearch($currentRootDiv);
          },
          meta: () => ({
            pathname: window.location.pathname,
          }),
        });
      });
      result.push(() => {
        cleaned = true;
        stopObserver?.();
      });
    }
    result = result.concat(this.watchCommentDialogToClose());

    const storageScope = new PatchScope({
      owner: "account-disguise-login",
      onError: (error) => {
        log.error("伪装登录 Storage 还原失败", error);
      },
    });
    const now = Date.now();
    // 使用 PatchScope CAS 写入并在关闭伪装登录时按需还原
    storageScope.patchStorage(window.localStorage, "UNLOGIN_CLARITY_NEW", null);
    storageScope.patchStorage(window.localStorage, "HasUserLogin", "1");
    storageScope.patchStorage(
      window.localStorage,
      "has_login_show",
      JSON.stringify({
        count: 1,
        lastTime: now - 1000 * 60 * 60 * 12,
        firstTime: now - 1000 * 60 * 60 * 12,
      })
    );
    result.push(() => {
      storageScope.restore();
    });
    return result;
  },
  /**
   * 关闭登录弹窗
   */
  watchLoginDialogToClose() {
    log.info("监听登录弹窗并关闭");
    const otherDialogKeyword = "为保障更好的访问体验，请在登录后继续使用抖音";
    const closeLoginPanel = ($loginDialog: HTMLElement) => {
      if (!$loginDialog.children.length) {
        return;
      }
      const $loginDialogCloseBtn =
        $loginDialog.querySelector<HTMLElement>(".dy-account-close") ||
        $loginDialog.querySelector<HTMLElement>(
          'div:has(>svg path[d="M12.7929 22.2426C12.4024 22.6331 12.4024 23.2663 12.7929 23.6568C13.1834 24.0474 13.8166 24.0474 14.2071 23.6568L18.5 19.3639L22.7929 23.6568C23.1834 24.0474 23.8166 24.0474 24.2071 23.6568C24.5976 23.2663 24.5976 22.6331 24.2071 22.2426L19.9142 17.9497L24.1066 13.7573C24.4971 13.3668 24.4971 12.7336 24.1066 12.3431C23.7161 11.9526 23.0829 11.9526 22.6924 12.3431L18.5 16.5355L14.3076 12.3431C13.9171 11.9526 13.2839 11.9526 12.8934 12.3431C12.5029 12.7336 12.5029 13.3668 12.8934 13.7573L17.0858 17.9497L12.7929 22.2426Z"])'
        );
      if ($loginDialogCloseBtn) {
        const reactInst = utils.getReactInstance($loginDialogCloseBtn);
        const onClick = reactInst?.reactProps?.onClick;
        if (typeof onClick === "function") {
          onClick(new Event("click"));
          log.success(`调用onClick触发关闭弹窗`);
        } else {
          log.error("监听到登录弹窗但是关闭失败，原因：未获取到onClick函数");
        }
      } else {
        const $logPanelNew = $loginDialog.querySelector<HTMLDivElement>("#login-panel-new > div");
        if (!$logPanelNew || ($logPanelNew && $logPanelNew.children.length)) {
          log.error(
            "未找到登录弹出的关闭按钮，此时键盘被聚焦在登录弹窗上从而导致'快捷键'失效",
            $loginDialog.cloneNode(true)
          );
        }
      }
    };
    const closeOtherDialog = ($otherDialog: HTMLElement) => {
      const reactInst = utils.getReactInstance($otherDialog);
      const onClick = reactInst?.reactProps?.onClick;
      if (typeof onClick === "function") {
        onClick(new Event("click"));
      } else {
        log.error("监听到【为保障更好的访问体验，请在登录后继续使用抖音】但是关闭失败，原因：未获取到onClick函数");
      }
    };
    const scanLoginDialogs = (batch: DouYinMutationBatch) => {
      if (batch.isFullScan) {
        DOMUtils.remove(".douyin_login_iframe:has(iframe)");
        const $loginDialog = $<HTMLElement>('div[id^="login-full-panel-"]');
        if ($loginDialog) {
          closeLoginPanel($loginDialog);
        }
        const $otherDialog = $<HTMLElement>(`body > div > div:contains('${otherDialogKeyword}')`);
        if ($otherDialog) {
          closeOtherDialog($otherDialog);
        }
        return;
      }
      DouYinMutationScheduler.collectElements<HTMLElement>(batch, ".douyin_login_iframe:has(iframe)").forEach(
        ($iframeBox) => {
          DOMUtils.remove($iframeBox);
        }
      );
      DouYinMutationScheduler.collectElements<HTMLElement>(batch, 'div[id^="login-full-panel-"]').forEach(
        ($loginDialog) => {
          closeLoginPanel($loginDialog);
        }
      );
      const otherDialogs = new Set<HTMLElement>();
      const inspectOtherDialogNode = ($el: Element) => {
        if ($el.id === "root" || $el === document.body || $el === document.documentElement) {
          return;
        }
        if (!$el.textContent?.includes(otherDialogKeyword)) {
          return;
        }
        const $dialog = $el.matches("body > div > div") ? $el : $el.closest("body > div > div");
        if ($dialog instanceof HTMLElement && !$dialog.matches('#root > div[class*="-os"]')) {
          otherDialogs.add($dialog);
          return;
        }
        $el.querySelectorAll<HTMLElement>("body > div > div").forEach(($candidate) => {
          if (
            !$candidate.matches('#root > div[class*="-os"]') &&
            $candidate.textContent?.includes(otherDialogKeyword)
          ) {
            otherDialogs.add($candidate);
          }
        });
      };
      batch.addedElements.forEach(inspectOtherDialogNode);
      batch.mutationTargets.forEach(inspectOtherDialogNode);
      otherDialogs.forEach(($otherDialog) => {
        closeOtherDialog($otherDialog);
      });
    };
    const stopObserver = DouYinMutationScheduler.register({
      id: "account.loginDialog",
      scope: "account",
      target: document,
      config: {
        subtree: true,
        childList: true,
      },
      mutationSelectors: [
        ".douyin_login_iframe",
        'div[id^="login-full-panel-"]',
        "body > div:not(#root)",
        '#root > div:not([class*="-os"])',
      ],
      immediate: true,
      minIntervalMs: 100,
      priority: "idle",
      run: scanLoginDialogs,
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });

    return [
      addBlockCSS('div[id^="login-full-panel-"]', ".douyin_login_iframe:has(iframe)"),
      () => {
        stopObserver();
      },
    ];
  },
  /**
   * 关闭评论区的登录遮罩层
   */
  watchCommentDialogToClose() {
    const loginGuideSelector = '[id^="related-video-card-login-guide"]';
    const stopObserver = DouYinMutationScheduler.register({
      id: "account.commentLoginGuide",
      scope: "account",
      target: document,
      config: {
        subtree: true,
        childList: true,
      },
      mutationSelectors: [loginGuideSelector],
      immediate: true,
      minIntervalMs: 100,
      priority: "idle",
      run: (batch) => {
        // 评论区的登录屏蔽罩
        const $guides = DouYinMutationScheduler.collectElements<HTMLElement>(batch, loginGuideSelector);
        $guides.forEach(($cardLoginGuide) => {
          const $close = $cardLoginGuide.querySelector<HTMLElement>(".related-video-card-login-guide__footer-close");
          if (!$close) {
            log.error("监听到评论区的登录遮罩层但是未获取到关闭按钮");
            return;
          }
          $close.click();
        });
      },
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });
    return [
      addBlockCSS('[id^="related-video-card-login-guide"]'),
      addStyle(/*css*/ `
        /* 去除遮罩层 */
        [id^="related-video-card-login-guide"]+div{
          filter: none !important;
        }
      `),
      () => {
        stopObserver();
      },
    ];
  },
};
