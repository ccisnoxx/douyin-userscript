export type DouYinRouteKind =
  | "recommend"
  | "search"
  | "user"
  | "video"
  | "note"
  | "channel"
  | "discover"
  | "follow"
  | "jingxuan"
  | "friend"
  | "chat"
  | "aisearch"
  | "hot"
  | "live"
  | "creator"
  | "other";

export type DouYinRouteSnapshot = Readonly<{
  href: string;
  url: URL;
  kind: DouYinRouteKind;
  isIndex: boolean;
  isLive: boolean;
  isLiveUCenter: boolean;
  isCreator: boolean;
  isFollow: boolean;
  isFollowLive: boolean;
  isRootLive: boolean;
  isRecommend: boolean;
  isSearch: boolean;
  isRootSearch: boolean;
  isChannel: boolean;
  isDiscover: boolean;
  isUser: boolean;
  isUserSearch: boolean;
  isVideo: boolean;
  isNote: boolean;
  isJingXuan: boolean;
  isFriend: boolean;
  isChat: boolean;
  isAISearch: boolean;
  isHot: boolean;
}>;

const FALLBACK_BASE_URL = "https://www.douyin.com/";

const resolveCurrentHref = () => {
  return globalThis.location?.href || FALLBACK_BASE_URL;
};

const parseRouteUrl = (href: string): URL => {
  try {
    return new URL(href);
  } catch {
    return new URL(href, resolveCurrentHref());
  }
};

const buildRouteSnapshot = (href: string): DouYinRouteSnapshot => {
  const url = parseRouteUrl(href);
  const { hostname, pathname, searchParams } = url;

  const isIndex = hostname === "www.douyin.com" || hostname === "douyin.com";
  const isFollow = isIndex && pathname.startsWith("/follow");
  const isFollowLive = isIndex && pathname.startsWith("/follow/live/");
  const isRootLive = isIndex && pathname.startsWith("/root/live/");
  // 主页等主站页面可通过查询参数打开直播浮层，底页路径不变。
  const isPortalLive = isIndex && searchParams.has("live_web_rid");
  const isLive = hostname === "live.douyin.com" || isFollowLive || isRootLive || isPortalLive;
  const isLiveUCenter = isLive && pathname.startsWith("/ucenter/");
  const isCreator = hostname === "creator.douyin.com";
  const isRecommend = isIndex && pathname === "/" && searchParams.has("recommend");
  const isRootSearch = isIndex && pathname.startsWith("/root/search/");
  const isUser = isIndex && pathname.startsWith("/user/");
  const isUserSearch = isUser && pathname.includes("/search/");
  const isSearch = isIndex && (isRootSearch || pathname.startsWith("/search/") || isUserSearch);
  const isChannel = isIndex && pathname.startsWith("/channel/");
  const isDiscover = isIndex && pathname.startsWith("/discover/");
  const isVideo = isIndex && pathname.startsWith("/video/");
  const isNote = isIndex && pathname.startsWith("/note/");
  const isJingXuan = isIndex && pathname.startsWith("/jingxuan");
  const isFriend = isIndex && pathname.startsWith("/friend");
  const isChat = isIndex && pathname.startsWith("/chat");
  const isAISearch = isIndex && pathname.startsWith("/aisearch");
  const isHot = isIndex && pathname.startsWith("/hot");

  let kind: DouYinRouteKind = "other";
  if (isLive) {
    kind = "live";
  } else if (isCreator) {
    kind = "creator";
  } else if (isRecommend) {
    kind = "recommend";
  } else if (isSearch) {
    kind = "search";
  } else if (isUser) {
    kind = "user";
  } else if (isVideo) {
    kind = "video";
  } else if (isNote) {
    kind = "note";
  } else if (isChannel) {
    kind = "channel";
  } else if (isDiscover) {
    kind = "discover";
  } else if (isFollow) {
    kind = "follow";
  } else if (isJingXuan) {
    kind = "jingxuan";
  } else if (isFriend) {
    kind = "friend";
  } else if (isChat) {
    kind = "chat";
  } else if (isAISearch) {
    kind = "aisearch";
  } else if (isHot) {
    kind = "hot";
  }

  return Object.freeze({
    href: url.href,
    url,
    kind,
    isIndex,
    isLive,
    isLiveUCenter,
    isCreator,
    isFollow,
    isFollowLive,
    isRootLive,
    isRecommend,
    isSearch,
    isRootSearch,
    isChannel,
    isDiscover,
    isUser,
    isUserSearch,
    isVideo,
    isNote,
    isJingXuan,
    isFriend,
    isChat,
    isAISearch,
    isHot,
  });
};

let cachedCurrentSnapshot: DouYinRouteSnapshot | null = null;

export const DouYinRouter = {
  /**
   * 获取路由快照（未传 `href` 时复用当前页面 URL 对应的缓存快照）。
   */
  getSnapshot(href?: string): DouYinRouteSnapshot {
    if (typeof href === "string" && href !== "") {
      const normalizedHref = parseRouteUrl(href).href;
      if (cachedCurrentSnapshot && cachedCurrentSnapshot.href === normalizedHref) {
        return cachedCurrentSnapshot;
      }
      return buildRouteSnapshot(normalizedHref);
    }
    const currentHref = resolveCurrentHref();
    if (cachedCurrentSnapshot && cachedCurrentSnapshot.href === currentHref) {
      return cachedCurrentSnapshot;
    }
    cachedCurrentSnapshot = buildRouteSnapshot(currentHref);
    return cachedCurrentSnapshot;
  },
  /**
   * 主动刷新当前页面路由快照。
   */
  refreshSnapshot(href?: string): DouYinRouteSnapshot {
    const targetHref = typeof href === "string" && href !== "" ? href : resolveCurrentHref();
    cachedCurrentSnapshot = buildRouteSnapshot(targetHref);
    return cachedCurrentSnapshot;
  },
  /**
   * 是否是抖音主站
   */
  isIndex(href?: string) {
    return this.getSnapshot(href).isIndex;
  },
  /**
   * 直播
   */
  isLive(href?: string) {
    return this.getSnapshot(href).isLive;
  },
  isLiveUCenter(href?: string) {
    return this.getSnapshot(href).isLiveUCenter;
  },
  /**
   * 创作者中心
   */
  isCreator(href?: string) {
    return this.getSnapshot(href).isCreator;
  },
  /**
   * 关注
   *
   * + /follow
   */
  isFollow(href?: string) {
    return this.getSnapshot(href).isFollow;
  },
  /**
   * 关注-直播
   *
   * + /follow/live/
   */
  isFollowLive(href?: string) {
    return this.getSnapshot(href).isFollowLive;
  },
  /**
   * 刷视频时的点击进去的直播
   *
   * + /root/live/
   */
  isRootLive(href?: string) {
    return this.getSnapshot(href).isRootLive;
  },
  /**
   * 推荐视频
   *
   * + /?recommend=1
   */
  isRecommend(href?: string) {
    return this.getSnapshot(href).isRecommend;
  },
  /**
   * 搜索
   *
   * + /search/
   * + /root/search/
   * + /user/用户id/search/搜索内容
   */
  isSearch(href?: string) {
    return this.getSnapshot(href).isSearch;
  },
  /**
   * 其它地方进去的搜索
   *
   * + /root/search/
   */
  isRootSearch(href?: string) {
    return this.getSnapshot(href).isRootSearch;
  },
  /**
   * 例如：知识、二次元、游戏、美食等
   *
   * + /channel/
   */
  isChannel(href?: string) {
    return this.getSnapshot(href).isChannel;
  },
  /**
   * 精选
   *
   * + /discover/
   */
  isDiscover(href?: string) {
    return this.getSnapshot(href).isDiscover;
  },
  /**
   * 用户主页
   *
   * + /user/
   */
  isUser(href?: string) {
    return this.getSnapshot(href).isUser;
  },
  /**
   * 用户主页顶部进去的搜索
   *
   * + /user/用户id/search/搜索内容
   */
  isUserSearch(href?: string) {
    return this.getSnapshot(href).isUserSearch;
  },
  /**
   * 单个视频，一般是分享的视频链接
   *
   * + /video/
   */
  isVideo(href?: string) {
    return this.getSnapshot(href).isVideo;
  },
  /**
   * 笔记图文
   *
   * + /note/
   */
  isNote(href?: string) {
    return this.getSnapshot(href).isNote;
  },
  /**
   * 精选
   *
   * + /jingxuan/
   */
  isJingXuan(href?: string) {
    return this.getSnapshot(href).isJingXuan;
  },
  /**
   * 朋友
   *
   * + /friend
   */
  isFriend(href?: string) {
    return this.getSnapshot(href).isFriend;
  },
  /**
   * 私信
   *
   * + /chat
   */
  isChat(href?: string) {
    return this.getSnapshot(href).isChat;
  },
  /**
   * AI抖音
   */
  isAISearch(href?: string) {
    return this.getSnapshot(href).isAISearch;
  },
  /**
   * 热点榜
   */
  isHot(href?: string) {
    return this.getSnapshot(href).isHot;
  },
};
