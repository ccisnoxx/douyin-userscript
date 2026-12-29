import { addStyle, pops, utils } from "@/env";
import { DouYinMutationScheduler } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter, type DouYinRouteSnapshot } from "@/router/DouYinRouter";
import { DouYinUtils } from "@/utils/DouYinUtils";
import { transformDownloadFileName } from "@/utils/DownloadFileName";
import { committedFiber, committedParent } from "@/utils/ReactFiber";
import { Panel } from "@components/setting/panel";
import Qmsg from "qmsg";
import { GM_download, GM_xmlhttpRequest } from "ViteGM";

const CARD = ".collect-music-player";
const BUTTON = "gm-user-music-download";
export const isMusicCollection = ({ isUser, isSearch, isLive, url }: DouYinRouteSnapshot) =>
  isUser &&
  !isSearch &&
  !isLive &&
  url.searchParams.get("showTab") === "favorite_collection" &&
  url.searchParams.get("showSubTab") === "music";

const stringValue = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const getMusicUrl = (raw: unknown) => {
  const href = DouYinUtils.sanitizeHttpUrl(raw);
  if (!href) return;
  const u = new URL(href);
  // 仅把站点媒体地址交给具备跨域权限的下载接口。
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !/(^|\.)(douyinvod\.com|douyin\.com|douyinstatic\.com|bytecdn\.cn|byteimg\.com)$/.test(u.hostname)
  )
    return;
  return u.href;
};

const readMusic = (card: HTMLElement) => {
  const fiber = utils.getReactInstance(card)?.reactFiber;
  if (!fiber) return;
  const node = committedFiber(fiber);
  if (node.stateNode !== card) return;
  const props = node.memoizedProps ?? {};
  const fromParent = !Object.hasOwn(props, "musicInfo") && !Object.hasOwn(props, "itemInfo");
  let info = props.musicInfo ?? props.itemInfo;
  if (fromParent) {
    // 实站由单卡组件直接渲染卡片。列表、相邻项及外层宿主都不能提供下载资料。
    const owner = committedParent(node);
    if (!owner || owner.stateNode || owner.child !== node || node.sibling) return;
    info = owner.memoizedProps?.musicInfo ?? owner.memoizedProps?.itemInfo;
  }
  if (!info || typeof info !== "object") return;
  const title = stringValue(info.title) || stringValue(info.musicName);
  const author = stringValue(info.author) || stringValue(info.ownerNickname);
  if (fromParent) {
    // 卡片前两个非空叶子 span 分别是标题和作者，不能用整卡子串匹配。
    if (!title || !author) return;
    const fields: string[] = [];
    for (const span of card.querySelectorAll("span")) {
      if (span.childElementCount || span.closest(CARD) !== card) continue;
      const value = stringValue(span.textContent);
      if (value) fields.push(value);
      if (fields.length === 2) break;
    }
    if (fields[0] !== title || fields[1] !== author) return;
  }
  const id = stringValue(info.idStr) || stringValue(info.mid) || String(info.id ?? "");
  const urls = info.playUrl?.urlList ?? info.playUrl?.url_list;
  const url = Array.isArray(urls) ? urls.map(getMusicUrl).find(Boolean) : undefined;
  return {
    id,
    url,
    restricted: Boolean(info.canNotPlay || info.preventDownload || info.allowDownload === false),
    title: title || "未知音乐",
    author: author || "未知作者",
    album: stringValue(info.album),
    duration: Number.isFinite(info.duration) ? info.duration : 0,
  };
};
type Music = NonNullable<ReturnType<typeof readMusic>>;

const extensionFromHeaders = (headers: string) => {
  const type = /^content-type:\s*([^;\s]+)/im.exec(headers)?.[1].toLowerCase();
  const formats: Record<string, string> = {
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/aac": "aac",
  };
  return type && Object.hasOwn(formats, type) ? formats[type] : undefined;
};

const musicFileName = (music: Music, ext: string) => {
  const { author, title, album, duration } = music;
  const template = Panel.getValue<string>("dy-video-parseVideoMusic-downloadFileName");
  let base = transformDownloadFileName(
    { author, title, album, duration, downloadTime: utils.formatTime(void 0, "yyyy-MM-dd_HH:mm:ss") },
    template
  );
  if (Panel.getValue("dy-video-popupDownloadRenameFileName")) {
    const name = window.prompt("请确认下载的文件名", base + "." + ext);
    if (!name?.trim()) return;
    base = transformDownloadFileName({}, name.trim().replace(new RegExp("\\." + ext + "$", "i"), ""));
  }
  return (
    Array.from(base || "音乐")
      .slice(0, 60)
      .join("") +
    "." +
    ext
  );
};

const sameMusic = (a: Music | undefined, b: Music | undefined) =>
  a?.id === b?.id &&
  a?.url === b?.url &&
  a?.restricted === b?.restricted &&
  a?.title === b?.title &&
  a?.author === b?.author &&
  a?.album === b?.album &&
  a?.duration === b?.duration;

function bindCard(
  card: HTMLElement,
  music: Music | undefined,
  signal: AbortSignal,
  refresh: (card: HTMLElement) => void,
  download: typeof GM_download | undefined,
  requestHead: typeof GM_xmlhttpRequest
) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = BUTTON;
  button.textContent = "下载";
  button.title = "左键下载已授权音频，右键查看音乐详情";
  let abort: (() => void) | undefined;
  let dialog: ReturnType<typeof pops.alert> | undefined;
  // 虚拟列表可能只替换 React 属性而没有可观察的 DOM 变化。
  const current = () => {
    if (signal.aborted || button.parentElement !== card) return false;
    if (!isMusicCollection(DouYinRouter.getSnapshot())) return false;
    if (card.isConnected && card.matches(CARD) && sameMusic(music, readMusic(card))) return true;
    refresh(card);
    return false;
  };
  const handle = async (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!event.isTrusted || button.disabled) return;
    if (!current()) {
      Qmsg.error("音乐卡片已变化，请重新选择");
      return;
    }
    if (music?.restricted) {
      Qmsg.error("此音乐受限，无法下载");
      return;
    }
    if (!music?.url) {
      Qmsg.error("未找到可用的音乐地址");
      return;
    }
    if (event.type === "contextmenu") {
      dialog = pops.alert({
        title: { text: "收藏音乐详情" },
        content: {
          html: false,
          text: [
            music.title,
            "作者 " + music.author,
            "专辑 " + (music.album || "未知"),
            "时长 " + music.duration + " 秒",
            "来源 " + new URL(music.url).hostname,
          ].join("\n"),
        },
        width: "min(420px, 90vw)",
        height: "300px",
        only: true,
        mask: { enable: true, clickEvent: { toClose: true } },
      });
      return;
    }
    if (typeof download !== "function") {
      Qmsg.error("脚本管理器未提供 GM_download，请启用下载权限");
      return;
    }
    button.disabled = true;
    button.textContent = "下载中";
    let done = false;
    const finish = (error?: string) => {
      if (done) return;
      done = true;
      abort = undefined;
      if (!current()) return;
      button.disabled = false;
      button.textContent = "下载";
      if (error) Qmsg.error(error);
      else if (error === undefined) Qmsg.success("音乐下载完成");
    };
    try {
      let ext = new URL(music.url).pathname.match(/\.(mp3|m4a|wav|ogg|flac|aac)$/i)?.[1].toLowerCase();
      if (!ext) {
        // httpx 在异步初始化后才绑定 abort，无法取消同一轮内已卸载的请求。
        const url = music.url;
        const response = await new Promise<{ headers?: string; error?: string }>((resolve) => {
          const fail = () => resolve({ error: "音频格式请求失败，请重试" });
          const request = requestHead({
            method: "HEAD",
            url,
            anonymous: true,
            timeout: 8000,
            onload: ({ status, responseHeaders }) => {
              if (status && status >= 200 && status < 300) resolve({ headers: responseHeaders });
              else fail();
            },
            onerror: fail,
            ontimeout: () => resolve({ error: "音频格式请求超时，请重试" }),
            onabort: () => resolve({ error: "音频格式请求已取消，请重试" }),
          });
          abort = () => {
            resolve({});
            request.abort();
          };
        });
        abort = undefined;
        if (!current()) return;
        if (response.error) {
          finish(response.error);
          return;
        }
        ext = extensionFromHeaders(response.headers ?? "");
      }
      if (!ext) {
        finish("无法确认音频格式，请检查来源后重试");
        return;
      }
      const name = musicFileName(music, ext);
      if (!name) {
        finish("");
        return;
      }
      if (!current()) return;
      const request = download({
        url: music.url,
        name,
        anonymous: true,
        onload: () => finish(),
        ontimeout: () => finish("下载超时，请重试"),
        onerror: (e) =>
          finish(
            e?.error === "not_permitted" || e?.error === "not_enabled" || e?.error === "not_whitelisted"
              ? "脚本管理器未允许下载此文件，请检查权限和扩展名"
              : "音乐下载失败或已取消，请重试"
          ),
      });
      if (!done && typeof request?.abort === "function") abort = () => request.abort();
    } catch {
      finish("音乐下载失败，请检查下载权限或稍后重试");
    }
  };
  button.addEventListener("click", handle);
  button.addEventListener("contextmenu", handle);
  card.appendChild(button);
  return {
    button,
    music,
    dispose() {
      button.removeEventListener("click", handle);
      button.removeEventListener("contextmenu", handle);
      button.remove();
      dialog?.close();
      abort?.();
    },
  };
}

export function mountCollectedMusic(
  signal: AbortSignal,
  download: typeof GM_download | undefined = typeof GM_download === "function" ? GM_download : undefined,
  requestHead: typeof GM_xmlhttpRequest = GM_xmlhttpRequest
) {
  const entries = new Map<HTMLElement, ReturnType<typeof bindCard>>();
  const style = addStyle(`
    ${CARD}:has(> .${BUTTON}) {position:relative}
    .${BUTTON}{position:absolute;right:12px;bottom:10px;z-index:2;cursor:pointer;border:0;border-radius:6px;padding:5px 10px;color:white;background:#e63958;font-size:12px;line-height:18px}
    .${BUTTON}:disabled{cursor:wait;opacity:.75}
  `);
  const refresh = (card: HTMLElement) => {
    const existing = entries.get(card);
    // 回调可能早于移除批次到达，同一个节点随后还会被插回列表。
    if (!card.isConnected || !card.matches(CARD)) {
      entries.delete(card);
      existing?.dispose();
      return;
    }
    const music = readMusic(card);
    if (existing && existing.button.parentElement === card && sameMusic(existing.music, music)) return;
    existing?.dispose();
    entries.set(card, bindCard(card, music, signal, refresh, download, requestHead));
  };
  const stop = DouYinMutationScheduler.register({
    id: "account.collectedMusic",
    scope: "account",
    target: document,
    immediate: true,
    config: { childList: true, subtree: true, characterData: true },
    wakeSelectors: [CARD],
    removalSelector: CARD,
    run(batch) {
      if (signal.aborted) return;
      if (batch.isFullScan || batch.mayHaveRemoval) {
        for (const card of entries.keys()) {
          if (!card.isConnected || !card.matches(CARD)) refresh(card);
        }
      }
      for (const card of DouYinMutationScheduler.collectElements<HTMLElement>(batch, [CARD])) {
        refresh(card);
      }
    },
  });
  return [
    style,
    () => {
      stop();
      for (const entry of entries.values()) entry.dispose();
      entries.clear();
    },
  ];
}
