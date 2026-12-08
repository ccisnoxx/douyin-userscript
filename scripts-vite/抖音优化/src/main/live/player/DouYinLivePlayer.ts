import { $, DOMUtils, log, MenuRegister, pops, utils } from "@/env";
import { DouYinUtils } from "@/utils/DouYinUtils";
import Qmsg from "qmsg";
import { DouYinLivePlayerBlock } from "./DouYinLivePlayerBlock";

type DouYinLivePlayerInstance = {
  video: HTMLVideoElement;
  config: {
    /** 推流地址 */
    url: string;
  };
  baseConfig: {
    abr: {
      bitrate: number;
      debug: boolean;
      down_thresh: number;
      open: boolean;
      start_limit: number;
      urls: {
        [key: string]: string;
      };
    };
    autoplay: boolean;
    coreType: string;
    muted: boolean;
    retryCount: number;
    seiOnDemand: boolean;
    useAbr: boolean;
    volume: number;
  };
  /** 当前播放的推流地址 */
  src: string;
  /** 播放器版本 */
  version: string;
};

export const DouYinLivePlayer = {
  $data: {
    playerInstance: null as DouYinLivePlayerInstance | null,
  },
  $el: {
    $player: null as HTMLElement | null,
  },
  init() {
    DouYinLivePlayerBlock.init();
  },
  /**
   * 添加油猴菜单
   */
  registerMenu() {
    MenuRegister.add({
      key: "live-parsePlayerInstance",
      text: "⚙ PlayerInstance",
      autoReload: false,
      showText(text) {
        return text;
      },
      callback: () => {
        const $player = $<HTMLDivElement>(`[id^="living_player_container"] .douyin-player`);
        if (!$player) {
          Qmsg.error("获取playerInstance元素失败");
          return;
        }
        this.$el.$player = $player;
        const playerInst = this.parseElementPlayerIns(this.$el.$player);
        if (playerInst == null) {
          Qmsg.error("获取playerInstance失败");
          return;
        }
        this.$data.playerInstance = playerInst;
        this.showParseDialog();
      },
    });
  },
  /**
   * 解析元素上的播放器实例
   */
  parseElementPlayerIns($ele: HTMLElement): null | DouYinLivePlayerInstance {
    const react = utils.getReactInstance($ele);
    return react?.reactFiber?.return?.memoizedProps?.playerInstance || Reflect.get(react, "_player")?.proxy;
  },
  /**
   * 构建直播解析信息弹窗 HTML（对外部字段与推流链接做 HTML 转义和协议白名单校验）
   */
  buildParseDialogHTML(playerInstance?: DouYinLivePlayerInstance | null): string {
    const instance = playerInstance === undefined ? this.$data.playerInstance : playerInstance;
    const esc = DouYinUtils.escapeHtml;
    const safeUrl = DouYinUtils.sanitizeHttpUrl;
    const currentPlayerSrc = safeUrl(instance?.src);
    const urlList = instance?.baseConfig?.abr?.urls ?? {};
    const currentBitrate = instance?.baseConfig?.abr?.bitrate;
    return /*html*/ `
      <div class="live-dy-parse-container">
          <div class="live-dy-parse-item">
              <div class="live-dy-parse-item-name">播放器版本：</div>
              <div class="live-dy-parse-item-value">${esc(instance?.version ?? "")}</div>
          </div>
          <div class="live-dy-parse-item">
              <div class="live-dy-parse-item-name">BitRate：</div>
              <div class="live-dy-parse-item-value">${esc(currentBitrate ?? "")}</div>
          </div>
          <div class="live-dy-parse-item">
              <div class="live-dy-parse-item-name">当前播放的源：</div>
              ${
                currentPlayerSrc
                  ? `<a class="live-dy-parse-item-value" href="${esc(currentPlayerSrc)}" target="_blank" rel="noopener noreferrer">${esc(currentPlayerSrc)}</a>`
                  : `<span class="live-dy-parse-item-value">无有效推流地址</span>`
              }
          </div>
          ${Object.keys(urlList)
            .sort((a, b) => Number(a) - Number(b))
            .map((bitRate) => {
              const src = safeUrl(urlList[bitRate]);
              let qualityName = String(bitRate);
              if (currentBitrate != null && bitRate === currentBitrate.toString()) {
                qualityName = "原画";
              }
              return /*html*/ `
              <div class="live-dy-parse-item">
                  <div class="live-dy-parse-item-name">${esc(qualityName)}：</div>
                  ${
                    src
                      ? `<a class="live-dy-parse-item-value" href="${esc(src)}" target="_blank" rel="noopener noreferrer">${esc(src)}</a>`
                      : `<span class="live-dy-parse-item-value">无效地址</span>`
                  }
              </div>
              `;
            })
            .join("\n")}
      </div>
      `;
  },
  /**
   * 显示解析的信息弹窗
   */
  showParseDialog() {
    log.info("playerInstance：", this.$data.playerInstance);
    pops.alert({
      title: {
        text: "解析信息",
        position: "center",
      },
      content: {
        text: this.buildParseDialogHTML(this.$data.playerInstance),
        html: true,
      },
      mask: {
        clickEvent: {
          toClose: true,
        },
      },
      btn: {
        ok: {
          enable: false,
        },
      },
      width: window.innerWidth > 550 ? "550px" : "88vw",
      height: window.innerHeight > 550 ? "550px" : "70vh",
      style: /*css*/ `
      .live-dy-parse-container{
          display: flex;
          flex-direction: column;
          gap: 10px;
      }
      .live-dy-parse-item{
          display: flex;
          flex-wrap: wrap;
          border: 1px solid #919191;
          border-left: 0px;
          border-right: 0px;
          width: 100%;
          background: #0af9ee;
          padding: 5px 5px;
      }
      `,
    });
  },
  /**
   * 直播视频重载（默认自动播放视频）
   */
  reloadVideo() {
    const keydownEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "R",
      code: "KeyR",
    });
    DOMUtils.emit(document.body || document, keydownEvent, {
      disableHook: true,
    });
  },
};
