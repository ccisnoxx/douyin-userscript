/**
 * Shared ref-counted DOM attribute sync replacing high-frequency `:has()` CSS
 * selectors across the virtualized video feed, right toolbar, bottom video info,
 * and comment list.
 *
 * Only roles with active subscribers are scanned, backed by a single
 * `DouYinMutationScheduler` task so turning off switches removes both the
 * attribute markers and the observer cleanly.
 */
import { $$, log } from "@/env";
import { DouYinMutationScheduler, type DouYinMutationBatch } from "@/observer/DouYinMutationScheduler";
import { DouYinRouter } from "@/router/DouYinRouter";

export type PlayerBlockAttrRole =
  | "comment-reply"
  | "comment-share"
  | "comment-like"
  | "comment-dislike"
  | "right-author-avatar"
  | "right-like"
  | "right-comment"
  | "right-collect"
  | "right-share"
  | "right-more"
  | "right-listen"
  | "right-related"
  | "right-ai-douyin"
  | "right-live-avatar-badge"
  | "video-info-wrap-host"
  | "video-info-wrap-island-host"
  | "title-top-tag"
  | "video-tag"
  | "ai-screen"
  | "safety-bar";

export const PLAYER_BLOCK_ATTR: Record<PlayerBlockAttrRole, string> = {
  "comment-reply": "data-dy-block-comment-reply",
  "comment-share": "data-dy-block-comment-share",
  "comment-like": "data-dy-block-comment-like",
  "comment-dislike": "data-dy-block-comment-dislike",
  "right-author-avatar": "data-dy-block-right-author-avatar",
  "right-like": "data-dy-block-right-like",
  "right-comment": "data-dy-block-right-comment",
  "right-collect": "data-dy-block-right-collect",
  "right-share": "data-dy-block-right-share",
  "right-more": "data-dy-block-right-more",
  "right-listen": "data-dy-block-right-listen",
  "right-related": "data-dy-block-right-related",
  "right-ai-douyin": "data-dy-block-right-ai-douyin",
  "right-live-avatar-badge": "data-dy-block-right-live-avatar-badge",
  "video-info-wrap-host": "data-dy-block-video-info-host",
  "video-info-wrap-island-host": "data-dy-block-video-info-island-host",
  "title-top-tag": "data-dy-block-title-top-tag",
  "video-tag": "data-dy-block-video-tag",
  "ai-screen": "data-dy-block-ai-screen",
  "safety-bar": "data-dy-block-safety-bar",
};

const SVG_PATH_COMMENT_REPLY =
  "M6 17.617C6 11.561 11.578 7 18 7s12 4.561 12 10.617c0 3.036-1.51 5.529-3.749 7.728-.187.184-.381.364-.58.54-1.925 2.082-3.911 3.417-5.847 3.973-.77.221-1.702.242-2.454-.381-.68-.564-.837-1.361-.878-1.823a3.848 3.848 0 0 1-.01-.136C10.898 26.91 6 23.264 6 17.617zM18 10c-5.177 0-9 3.602-9 7.617 0 3.867 3.794 6.992 9.152 6.992h1.5v1.717l-.06.206c0-.001-.03.104-.06.259 1.155-.46 2.515-1.394 3.984-2.996l.056-.06.063-.055c.182-.16.353-.318.514-.475C26.075 21.312 27 19.543 27 17.617 27 13.602 23.177 10 18 10z";

const SVG_PATH_COMMENT_SHARE =
  "M12.066 5.295l-.553.578.553-.578zM10.281 7.3v.8h.8v-.8h-.8zm-.213.002l-.022.8h.035l-.013-.8zM4.823 9.35l.585.545-.585-.545zm-1.821 4.688l.8.024v-.049l-.8.025zm.632.765l-.703-.383.703.383zm6.647-2.056h.8v-.67l-.658-.118-.142.787zm1.754 1.965l.53.6-.53-.6zm4.275-3.776l.53.599-.53-.6zm.03-1.554l.553-.578-.553.578zm-5.259-3.326c0-.224.27-.34.432-.184l1.106-1.156c-1.18-1.13-3.138-.293-3.138 1.34h1.6zm0 1.244V6.057h-1.6v1.244h1.6zm-1 .801l.2-.001V6.5c-.076 0-.152 0-.228.002l.028 1.6zM5.408 9.896c1.605-1.72 3.93-1.813 4.638-1.794l.043-1.6c-.813-.021-3.754.054-5.851 2.303l1.17 1.091zm-1.607 4.118c-.014-.44.096-1.169.373-1.963.275-.79.69-1.572 1.234-2.155l-1.17-1.09c-.738.79-1.25 1.788-1.575 2.718-.322.924-.483 1.853-.461 2.54l1.6-.05zm-.87.407a.463.463 0 0 1 .234-.208.558.558 0 0 1 .485.034c.158.09.187.207.178.177a1.205 1.205 0 0 1-.027-.36l-1.6-.049c-.01.335.02.639.104.9.084.26.247.546.55.72.318.183.66.165.921.056.246-.101.442-.286.56-.504l-1.405-.766zm7.35-1.673l.141-.788h-.002l-.005-.001-.014-.003a3.758 3.758 0 0 0-.232-.034 11.84 11.84 0 0 0-2.684-.053c-1.532.15-3.549.708-4.554 2.552l1.405.766c.61-1.12 1.916-1.59 3.305-1.726a10.234 10.234 0 0 1 2.492.073h.007v.001l.141-.787zm.8 1.174v-1.175h-1.6v1.175h1.6zm.425.192a.255.255 0 0 1-.425-.192h-1.6c0 1.599 1.886 2.449 3.084 1.39l-1.06-1.198zm4.274-3.777l-4.274 3.777 1.059 1.199 4.274-3.777-1.059-1.199zm.007-.376a.255.255 0 0 1-.007.376l1.06 1.199c.813-.72.838-1.98.053-2.731L15.787 9.96zm-4.274-4.088l4.274 4.088 1.106-1.156-4.274-4.088-1.106 1.156z";

const SVG_PATH_COMMENT_LIKE =
  "M7.646 4.168c-2.238 0-4.035 1.919-4.035 4.152l.002.13a.834.834 0 0 0-.001.073c.006.3.075.66.15.962.074.294.178.622.294.86.467 1.004 1.284 1.979 2.071 2.78a23.69 23.69 0 0 0 2.646 2.323l.015.012.012.01c.174.175.543.54 1.2.54h.019c.186 0 .63 0 1.028-.387l.033-.027c.033-.029.08-.067.14-.117l.003-.003c.436-.359 1.456-1.2 2.462-2.214.644-.646 1.312-1.396 1.822-2.17a7.94 7.94 0 0 0 .2-.318.84.84 0 0 0 .063-.13.956.956 0 0 1 .11-.214.835.835 0 0 0 .074-.144c.029-.073.05-.121.066-.154l.003-.007a.832.832 0 0 0 .147-.29c.125-.444.21-.835.219-1.316a.82.82 0 0 0-.002-.067 5.39 5.39 0 0 0 .002-.16c-.015-2.22-1.807-4.124-4.035-4.124-.845 0-1.667.262-2.316.789a4.029 4.029 0 0 0-2.392-.789zm7.076 4.153V8.424l-.002.07c0 .008 0 .022.002.039a3.065 3.065 0 0 1-.121.721 1.9 1.9 0 0 0-.078.144 3.297 3.297 0 0 0-.089.2c-.083.135-.137.24-.193.38a6.64 6.64 0 0 1-.124.195v.001c-.425.644-1.007 1.305-1.613 1.912l-.002.001a31.607 31.607 0 0 1-2.342 2.106l-.032.026-.12.1-.048-.046c-.05-.05-.119-.105-.152-.131l-.006-.005A22.003 22.003 0 0 1 7.32 11.96l-.003-.003c-.747-.76-1.408-1.577-1.753-2.323a3.149 3.149 0 0 1-.185-.555 3.468 3.468 0 0 1-.1-.553.964.964 0 0 0 0-.104V8.42a3.56 3.56 0 0 1-.001-.099c0-1.373 1.11-2.485 2.368-2.485.662 0 1.288.269 1.848.85a.833.833 0 0 0 1.282-.099c.33-.47.892-.751 1.578-.751 1.258 0 2.368 1.113 2.368 2.485z";

const SVG_PATH_COMMENT_DISLIKE =
  "M15.58 8.58c0 .1 0 .21-.01.31v.13l-.01.06c-.04.44-.13.8-.27 1.22-.02.08-.06.15-.12.21h.01c-.04.07-.07.13-.1.19a.37.37 0 0 1-.05.11c-.07.11-.09.14-.13.23-.01.04-.03.07-.05.1-.67 1.09-1.71 2.14-2.56 2.91-.43.39-.83.72-1.12.97-.13.1-.25.19-.33.26l-.03.03-.11.08h-.01l-.01.02h-.01c-.1.11-.33.33-.67.41h-.01c-.09.04-.19.07-.29.08-.58.08-.95-.23-1.11-.37l-.03-.03c-.64-.45-1.27-.93-1.87-1.43-.98-.83-2.16-1.95-2.84-3.13-.14-.24-.26-.5-.36-.77-.11-.29-.2-.59-.25-.89h-.01v-.06l-.02-.14c-.29-2.05.92-4.16 2.92-4.45.15-.02.29-.03.43-.03.88 0 1.7.36 2.41.99.14.13.23.31.23.5l.02 1.29 1.3.96c.14.1.23.26.26.44.03.17-.01.35-.12.5l-.94 1.32.63 1.34c.07.17.08.35.02.51a.69.69 0 0 1-.35.38c-.16.08-.34.09-.51.03a.67.67 0 0 1-.38-.34l-.81-1.7a.702.702 0 0 1-.06-.35c.01-.12.05-.23.12-.33l.79-1.11-1.02-.76a.55.55 0 0 1-.2-.23.641.641 0 0 1-.08-.3l-.02-1.31c-.43-.32-.86-.47-1.28-.47-.08 0-.17 0-.25.02-1.07.15-1.98 1.39-1.77 2.92l.02.1v.02s.01.05.01.08c.03.14.09.36.18.59.09.26.19.46.24.55h.01c.57.98 1.6 1.98 2.55 2.79.54.45 1.09.87 1.66 1.28l.03.02c.07.06.16.12.2.15.03.03.06.05.09.07.03-.01.07-.02.11-.03l.09-.09c.05-.04.13-.11.2-.16l.02-.02.03-.03.32-.26c.36-.29.72-.6 1.07-.91.81-.74 1.72-1.67 2.29-2.58.06-.13.11-.23.19-.36.03-.06.06-.13.09-.19.02-.04.05-.09.09-.14.09-.31.14-.53.17-.78v-.2c.12-1.49-.85-2.63-1.89-2.7h-.12c-.57 0-1.19.26-1.49.68-.05.07-.11.14-.19.18a.55.55 0 0 1-.25.1c-.09.02-.18.02-.27 0a.545.545 0 0 1-.24-.12.54.54 0 0 1-.18-.19.825.825 0 0 1-.1-.26.576.576 0 0 1 .02-.26c.02-.09.06-.17.11-.24.6-.84 1.67-1.25 2.59-1.25.08 0 .15 0 .22.01 1.87.12 3.16 1.92 3.16 3.83z";

const SVG_PATH_LISTEN_DOUYIN =
  "M9.68718 12.4801C8.612 14.3927 8.1197 16.7374 8.05821 19.0767C8.23942 18.9661 8.4351 18.8725 8.64383 18.7988L9.16952 18.6132C10.7699 18.0482 12.5315 18.8701 13.1042 20.4491L15.3865 26.7417C15.9591 28.3206 15.126 30.0586 13.5257 30.6236L13 30.8092C11.4155 31.3686 9.85676 30.6485 8.86663 29.2939C8.83318 29.2583 8.80192 29.22 8.7732 29.1788C7.33136 27.1149 6.42117 24.618 6.13186 21.9841C5.75876 18.5873 6.12658 14.6403 7.8929 11.4983C9.70099 8.28189 12.9317 6 17.9885 6C23.0436 6 26.2778 8.27305 28.092 11.4819C29.8643 14.6168 30.2393 18.557 29.8725 21.9536C29.5881 24.5883 28.6825 27.0875 27.2445 29.155C27.2194 29.1911 27.1924 29.2251 27.1636 29.2569C26.1749 30.6354 24.6023 31.3737 23.0035 30.8092L22.4778 30.6236C20.8774 30.0586 20.0443 28.3206 20.617 26.7417L22.8993 20.4491C23.472 18.8701 25.2335 18.0482 26.8339 18.6132L27.3596 18.7988C27.5669 18.8719 27.7613 18.9648 27.9415 19.0744C27.8783 16.7301 27.382 14.3817 26.3001 12.468C24.846 9.89593 22.2949 8.02429 17.9885 8.02428C13.684 8.02428 11.1369 9.90129 9.68718 12.4801Z";

const SVG_PATHS_RELATED = new Set([
  "M14 8a8 8 0 00-8 8v4a8 8 0 008 8h8a8 8 0 008-8v-4a8 8 0 00-8-8h-8zm8.5 10.866a1 1 0 000-1.732l-6-3.464a1 1 0 00-1.5.866v6.928a1 1 0 001.5.866l6-3.464z",
  "M14 8a8 8 0 0 0-8 8v4a8 8 0 0 0 8 8h8a8 8 0 0 0 8-8v-4a8 8 0 0 0-8-8h-8zm8.5 10.866a1 1 0 0 0 0-1.732l-6-3.464a1 1 0 0 0-1.5.866v6.928a1 1 0 0 0 1.5.866l6-3.464z",
  " M-4,-10 C-4,-10 4,-10 4,-10 C8.418000221252441,-10 12,-6.418000221252441 12,-2 C12,-2 12,2 12,2 C12,6.418000221252441 8.418000221252441,10 4,10 C4,10 -4,10 -4,10 C-8.418000221252441,10 -12,6.418000221252441 -12,2 C-12,2 -12,-2 -12,-2 C-12,-6.418000221252441 -8.418000221252441,-10 -4,-10z M4.5,0.8659999966621399 C5.166999816894531,0.48100000619888306 5.166999816894531,-0.48100000619888306 4.5,-0.8659999966621399 C4.5,-0.8659999966621399 -1.5,-4.329999923706055 -1.5,-4.329999923706055 C-2.1670000553131104,-4.715000152587891 -3,-4.234000205993652 -3,-3.4639999866485596 C-3,-3.4639999866485596 -3,3.4639999866485596 -3,3.4639999866485596 C-3,4.234000205993652 -2.1670000553131104,4.715000152587891 -1.5,4.329999923706055 C-1.5,4.329999923706055 4.5,0.8659999966621399 4.5,0.8659999966621399z",
]);

const SVG_PATH_LIVE_MORE =
  "M13.556 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM19.778 17.778a1.778 1.778 0 1 1-3.556 0 1.778 1.778 0 0 1 3.556 0zM24.222 19.556a1.778 1.778 0 1 0 0-3.556 1.778 1.778 0 0 0 0 3.556z";

const SVG_PATH_AI_DOUYIN_MAIN =
  "M8.175 4.88C8.318 2.458 10.38.548 12.815.665l.12.008a4.428 4.428 0 0 1 3.08 1.586 4.354 4.354 0 0 1 1.014 2.948l-.005.108c-.016.282-.06.556-.129.82l-.113.444 1.927-.499.111-.027c2.335-.543 4.733.81 5.362 3.105l.05.182a4.351 4.351 0 0 1-.524 3.23l-.06.096a4.409 4.409 0 0 1-2.514 1.87l-.105.028h-.001a4.336 4.336 0 0 1-.827.133l-.458.03 1.075 1.67.06.096c1.221 2.003.705 4.63-1.222 5.957l-.095.063a4.44 4.44 0 0 1-3.424.605l-.11-.027a4.41 4.41 0 0 1-2.568-1.795l-.06-.09-.056-.09a4.355 4.355 0 0 1-.326-.65l-.17-.421-1.263 1.528c-1.53 1.85-4.265 2.207-6.162.774l-.09-.07a4.376 4.376 0 0 1-1.636-3.044l-.008-.112a4.361 4.361 0 0 1 .994-3.061 4.64 4.64 0 0 1 .592-.59l.352-.293-1.856-.722c-2.28-.886-3.468-3.423-2.606-5.68v-.001A4.407 4.407 0 0 1 3.68 6.245a4.448 4.448 0 0 1 3.991.37l.386.24.118-1.975zm4.57-2.218a2.413 2.413 0 0 0-2.547 2.165v.01l-.463 7.542a.046.046 0 0 1-.053.041l-.011-.003-.163-.064h-.001l-2.109-.821c.165-.28.28-.606.31-.978l.006-.09A2.422 2.422 0 0 0 6.475 8.23l-.081-.043-.104-.049a2.42 2.42 0 0 0-1.479-.153l-.102.024a2.403 2.403 0 0 0-1.652 1.446 2.396 2.396 0 0 0 1.285 3.076l.01.004 7.082 2.769a.044.044 0 0 1 .02.068l-.112.134v.001l-1.44 1.74a2.312 2.312 0 0 0-.775-.568l-.067-.03-.086-.033c-.856-.319-1.842-.147-2.517.48l-.066.064a2.38 2.38 0 0 0-.692 1.538c-.047.744.252 1.5.876 2.01a2.428 2.428 0 0 0 3.339-.265l.003-.004.003-.004 4.84-5.833a.046.046 0 0 1 .04-.016c.012 0 .022.005.03.012l.007.009.092.146.001.001 1.22 1.893c-.28.122-.547.302-.78.555l-.049.054v.001c-.64.74-.793 1.807-.337 2.682.282.545.737.927 1.257 1.13a2.418 2.418 0 0 0 2.19-.206 2.393 2.393 0 0 0 .78-3.24l-.002-.004-.003-.004-4.09-6.373-.001-.001-.005-.009a.043.043 0 0 1 .032-.055l.17-.044 2.195-.569c.032.325.133.654.328.974a2.445 2.445 0 0 0 2.462 1.146l.112-.022a2.405 2.405 0 0 0 1.358-.818l.29-.442a2.375 2.375 0 0 0 .206-1.621l-.018-.073a2.415 2.415 0 0 0-2.858-1.737l-.009.002-7.369 1.894h-.002a.043.043 0 0 1-.039-.009.043.043 0 0 1-.016-.037l.013-.204v-.002l.132-2.212c.32.07.67.077 1.034-.009.955-.225 1.708-.997 1.859-1.972a2.371 2.371 0 0 0-.296-1.56l-.055-.09a2.41 2.41 0 0 0-1.82-1.106l-.075-.005z";

const SVG_PATH_AI_DOUYIN_SEARCH =
  "M22.94 21.309l.58 1.364a45.819 45.819 0 0 0 2.125 4.34l.528.947-.108.056-1.077.543-.102.052-.054-.102-.576-1.087a44.077 44.077 0 0 1-.22-.423 7.704 7.704 0 0 0-3.902.001c-.087.169-.154.3-.219.422l-.576 1.087-.054.102-.102-.052-1.077-.543-.108-.056.059-.106.468-.841a45.902 45.902 0 0 0 2.125-4.34l.58-1.364.038-.086.091.017c.482.086.97.086 1.451 0l.093-.017.037.086zm6.011-.019a3.731 3.731 0 0 0-.173.9c-.022.342-.034.69-.034 1.035v3.067c0 .345.012.694.034 1.035l.022.227c.029.226.08.452.151.673l.05.153h-1.92l.049-.153c.095-.295.153-.597.173-.9.022-.345.033-.694.033-1.035v-3.067c0-.34-.01-.689-.033-1.034a3.753 3.753 0 0 0-.173-.9l-.05-.154h1.921l-.05.153zM17.161 5.395l.123.008a4.527 4.527 0 0 1 3.14 1.602 4.367 4.367 0 0 1 1.033 2.978l-.005.109c-.015.284-.063.56-.13.828l-.117.447 1.964-.504.113-.027c2.38-.549 4.824.818 5.465 3.136l.05.184a4.368 4.368 0 0 1-.534 3.265l-.06.097a4.495 4.495 0 0 1-1.965 1.674c-3.71 1.444-5.893-1.51-6.663-3.187l.134-.034 2.236-.575c.033.329.136.661.333.984a2.5 2.5 0 0 0 2.51 1.157l.113-.021a2.456 2.456 0 0 0 1.384-.825l.297-.448a2.37 2.37 0 0 0 .209-1.637l-.018-.075c-.334-1.268-1.63-2.035-2.914-1.753h-.01l-7.51 1.916h-.022a.056.056 0 0 1-.02-.01.048.048 0 0 1-.017-.037l.014-.205.136-2.238c.327.071.682.079 1.054-.008.973-.227 1.74-1.006 1.894-1.992a2.371 2.371 0 0 0-.303-1.578l-.055-.09a2.46 2.46 0 0 0-1.855-1.118l-.076-.006c-1.323-.076-2.469.897-2.596 2.188v.009l-.47 7.62a.047.047 0 0 1-.053.04l-.013-.002-.166-.065-2.15-.83c.169-.284.285-.612.316-.987l.007-.092a2.443 2.443 0 0 0-1.263-2.256l-.084-.043-.105-.048a2.482 2.482 0 0 0-1.508-.155l-.104.024a2.443 2.443 0 0 0-1.683 1.46c-.487 1.219.104 2.59 1.31 3.109l.008.003 7.22 2.797c.03.012.036.048.02.068l-.114.136-1.467 1.759a2.335 2.335 0 0 0-.79-.573l-.068-.03-.086-.034c-.873-.321-1.878-.147-2.566.484l-.069.065a2.407 2.407 0 0 0 .188 3.584 2.49 2.49 0 0 0 3.404-.268l.006-.006 3.485-4.165v3.166l-.5.607v-.004l-1.29 1.543c-1.559 1.868-4.346 2.229-6.28.782l-.092-.07a4.41 4.41 0 0 1-1.668-3.076l-.009-.113a4.384 4.384 0 0 1 1.619-3.688l.357-.297-1.892-.729c-2.323-.895-3.535-3.457-2.656-5.739a4.475 4.475 0 0 1 2.565-2.555 4.577 4.577 0 0 1 4.068.373l.393.244.12-1.995h-.001c.146-2.447 2.248-4.375 4.728-4.258zm4.679 17.909a45.987 45.987 0 0 1-.964 2.191 9.16 9.16 0 0 1 2.417 0 45.878 45.878 0 0 1-.963-2.191l-.245-.6-.245.6z";

const SVG_PATH_AI_SCREEN =
  "M5.352 3.497A2.66 2.66 0 0 1 8.12 1.003l.073.004a2.65 2.65 0 0 1 1.838.938c.399.474.629 1.086.605 1.744l-.003.064a2.506 2.506 0 0 1-.076.485l-.068.262 1.15-.295.066-.016c1.393-.322 2.825.479 3.2 1.836l.03.108a2.557 2.557 0 0 1-.314 1.911l-.035.057c-.336.52-.857.925-1.5 1.107l-.063.017a2.617 2.617 0 0 1-.493.079l-.274.017.642.988.037.056c.728 1.185.42 2.739-.73 3.524l-.057.038a2.668 2.668 0 0 1-2.043.357l-.066-.015a2.63 2.63 0 0 1-1.533-1.063l-.035-.053-.034-.053a2.635 2.635 0 0 1-.194-.384l-.101-.25-.755.904c-.913 1.094-2.545 1.306-3.677.458l-.054-.041a2.582 2.582 0 0 1-.976-1.801l-.006-.066a2.566 2.566 0 0 1 .947-2.16l.21-.173-1.108-.427C1.363 8.636.653 7.135 1.168 5.8A2.62 2.62 0 0 1 2.67 4.302a2.68 2.68 0 0 1 2.382.218l.23.143.07-1.168zm2.726-1.313a1.437 1.437 0 0 0-1.52 1.281v.005l-.275 4.462a.027.027 0 0 1-.031.024l-.007-.002-.098-.037-1.259-.486c.1-.167.168-.359.186-.578l.003-.054a1.43 1.43 0 0 0-.739-1.321l-.049-.025-.062-.03a1.453 1.453 0 0 0-.883-.09l-.06.014a1.43 1.43 0 0 0-.986.856 1.414 1.414 0 0 0 .767 1.82l.005.002 4.227 1.637c.018.007.022.029.012.04l-.066.08-.86 1.03a1.366 1.366 0 0 0-.462-.336l-.04-.017-.05-.02a1.477 1.477 0 0 0-1.503.284l-.04.037a1.409 1.409 0 0 0 .11 2.098 1.458 1.458 0 0 0 1.993-.156l.002-.002.001-.001 2.889-3.45a.03.03 0 0 1 .023-.01c.008 0 .014.002.018.006l.004.006.055.086.728 1.121c-.167.072-.326.18-.465.329l-.03.031a1.419 1.419 0 0 0-.2 1.587 1.456 1.456 0 0 0 2.058.546 1.409 1.409 0 0 0 .465-1.916v-.003l-.002-.002-2.442-3.77-.003-.006a.025.025 0 0 1 .02-.032l.1-.026 1.31-.337c.02.193.08.387.195.576.305.493.887.772 1.469.678l.067-.013c.333-.069.611-.246.81-.483l.174-.262c.149-.286.2-.622.122-.959l-.01-.043a1.441 1.441 0 0 0-1.706-1.027h-.006L7.64 6.447h-.001c-.008.003-.017 0-.024-.005a.027.027 0 0 1-.01-.022l.008-.12.08-1.31A1.444 1.444 0 0 0 9.42 3.819a1.387 1.387 0 0 0-.178-.924l-.033-.053a1.44 1.44 0 0 0-1.086-.654l-.045-.004z";

export const PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR = "data-dy-block-video-info-slider-host";

const PLAYER_CONTAINER_SELECTOR = ".playerContainer, .basePlayerContainer, .xgplayer, .douyin-player, #sliderVideo";

const activeRoleCounts = new Map<PlayerBlockAttrRole, number>();
let stopScheduler: (() => void) | undefined;

const isRoleActive = (role: PlayerBlockAttrRole): boolean => (activeRoleCounts.get(role) ?? 0) > 0;

const hasAncestorMatching = ($el: Element | null | undefined, selector: string): boolean => {
  return Boolean($el?.parentElement?.closest(selector));
};

const markElement = ($el: Element | null | undefined, role: PlayerBlockAttrRole) => {
  if (!$el) {
    return;
  }
  const attr = PLAYER_BLOCK_ATTR[role];
  if (!$el.hasAttribute(attr)) {
    $el.setAttribute(attr, "true");
  }
};

const unmarkElement = ($el: Element | null | undefined, role: PlayerBlockAttrRole) => {
  if (!$el) {
    return;
  }
  const attr = PLAYER_BLOCK_ATTR[role];
  if ($el.hasAttribute(attr)) {
    $el.removeAttribute(attr);
  }
};

const markRightButtonWrappers = ($anchor: Element, role: PlayerBlockAttrRole, includeAriaDescribedBy: boolean) => {
  const $tip = $anchor.closest("div.dy-tip-container");
  if ($tip) {
    markElement($tip, role);
  }
  if (includeAriaDescribedBy && hasAncestorMatching($anchor, ".basePlayerContainer")) {
    const $described = $anchor.closest("div[aria-describedby]");
    if ($described && hasAncestorMatching($described, ".basePlayerContainer")) {
      markElement($described, role);
    }
  }
};

const pruneNestedElements = (elements: Iterable<Element>): Element[] => {
  const elementSet = new Set<Element>(elements);
  if (elementSet.size <= 1) {
    return Array.from(elementSet);
  }
  const topLevel: Element[] = [];
  elementSet.forEach((element) => {
    let parent = element.parentElement;
    while (parent) {
      if (elementSet.has(parent)) {
        return;
      }
      parent = parent.parentElement;
    }
    topLevel.push(element);
  });
  return topLevel;
};

const collectScopeNodes = (batch: DouYinMutationBatch | undefined, selector: string): HTMLElement[] => {
  if (batch && !batch.isFullScan) {
    return DouYinMutationScheduler.collectElements<HTMLElement>(batch, selector);
  }
  return Array.from($$<HTMLElement>(selector));
};

/**
 * For heavy SVG scans inside large player trees (`.basePlayerContainer` / `.xgplayer`),
 * inspect only pruned `batch.addedElements` on incremental batches so unrelated
 * danmaku/time mutations never re-scan the entire player subtree.
 */
const collectSvgScanRoots = (batch: DouYinMutationBatch | undefined, containerSelector: string): Element[] => {
  if (!batch || batch.isFullScan) {
    return pruneNestedElements($$<HTMLElement>(containerSelector));
  }
  const candidates: Element[] = [];
  for (let index = 0; index < batch.addedElements.length; index++) {
    const $el = batch.addedElements[index];
    if ($el.closest(containerSelector) || $el.querySelector(containerSelector)) {
      candidates.push($el);
    }
  }
  return pruneNestedElements(candidates);
};

const queryMatchesWithinRoot = <T extends Element>(root: Element, selector: string): T[] => {
  const results: T[] = [];
  if (root.matches(selector)) {
    results.push(root as T);
  }
  const descendants = root.querySelectorAll<T>(selector);
  for (let index = 0; index < descendants.length; index++) {
    results.push(descendants[index]);
  }
  return results;
};

const syncCommentActionRoles = (batch?: DouYinMutationBatch) => {
  const wantReply = isRoleActive("comment-reply");
  const wantShare = isRoleActive("comment-share");
  const wantLike = isRoleActive("comment-like");
  const wantDislike = isRoleActive("comment-dislike");
  if (!wantReply && !wantShare && !wantLike && !wantDislike) {
    return;
  }
  const containers = collectScopeNodes(batch, "#videoSideCard .comment-item-stats-container");
  for (let index = 0; index < containers.length; index++) {
    const $container = containers[index];
    const paths = $container.querySelectorAll<SVGPathElement>("path[d]");
    for (let pIndex = 0; pIndex < paths.length; pIndex++) {
      const $path = paths[pIndex];
      const d = $path.getAttribute("d");
      if (!d) continue;
      if (wantReply && d === SVG_PATH_COMMENT_REPLY) {
        const $div = $path.closest(".comment-item-stats-container > div");
        markElement($div, "comment-reply");
      } else if (wantShare && d === SVG_PATH_COMMENT_SHARE) {
        const $div = $path.closest(".comment-item-stats-container > div");
        markElement($div, "comment-share");
      } else if (wantLike && d === SVG_PATH_COMMENT_LIKE) {
        const $p = $path.closest(".comment-item-stats-container > div > p");
        markElement($p, "comment-like");
      } else if (wantDislike && d === SVG_PATH_COMMENT_DISLIKE) {
        const $p = $path.closest(".comment-item-stats-container > div > p");
        markElement($p, "comment-dislike");
      }
    }
  }
};

const syncRightToolbarRoles = (batch?: DouYinMutationBatch) => {
  if (isRoleActive("right-author-avatar")) {
    collectScopeNodes(batch, '[data-e2e="video-avatar"]').forEach(($el) => {
      markRightButtonWrappers($el, "right-author-avatar", true);
    });
  }
  if (isRoleActive("right-like")) {
    collectScopeNodes(batch, '[data-e2e="video-player-digg"]').forEach(($el) => {
      markRightButtonWrappers($el, "right-like", true);
    });
  }
  if (isRoleActive("right-comment")) {
    collectScopeNodes(batch, '[data-e2e="feed-comment-icon"]').forEach(($el) => {
      markRightButtonWrappers($el, "right-comment", true);
    });
  }
  if (isRoleActive("right-collect")) {
    collectScopeNodes(batch, '[data-e2e="video-player-collect"]').forEach(($el) => {
      markRightButtonWrappers($el, "right-collect", false);
    });
  }
  if (isRoleActive("right-share")) {
    collectScopeNodes(batch, '[data-e2e="video-player-share"]').forEach(($el) => {
      markRightButtonWrappers($el, "right-share", false);
      const $parent = $el.parentElement;
      if ($parent && $parent.tagName === "DIV" && hasAncestorMatching($parent, ".basePlayerContainer")) {
        markElement($parent, "right-share");
      }
    });
  }
  if (isRoleActive("right-more")) {
    collectScopeNodes(batch, '[data-e2e="video-play-more"]').forEach(($el) => {
      markRightButtonWrappers($el, "right-more", false);
    });
    const liveScanRoots = collectSvgScanRoots(batch, '[data-e2e="feed-live"]');
    for (let index = 0; index < liveScanRoots.length; index++) {
      const paths = queryMatchesWithinRoot<SVGPathElement>(liveScanRoots[index], "svg path[d]");
      for (let pIndex = 0; pIndex < paths.length; pIndex++) {
        if (paths[pIndex].getAttribute("d") !== SVG_PATH_LIVE_MORE) {
          continue;
        }
        const $live = paths[pIndex].closest('[data-e2e="feed-live"]');
        if (!$live) {
          continue;
        }
        const $svg = paths[pIndex].closest("svg");
        const $basicChild = paths[pIndex].closest('[data-e2e="basicPlayer"] > div');
        if ($basicChild && $live.contains($basicChild)) {
          markElement($basicChild, "right-more");
        }
        const $svgParent = $svg?.parentElement;
        if (
          $svgParent &&
          $svgParent.tagName === "DIV" &&
          $live.contains($svgParent) &&
          hasAncestorMatching($svgParent, ".douyin-player")
        ) {
          markElement($svgParent, "right-more");
        }
      }
    }
  }
  if (isRoleActive("right-listen") || isRoleActive("right-related")) {
    const wantListen = isRoleActive("right-listen");
    const wantRelated = isRoleActive("right-related");
    const roots = collectSvgScanRoots(batch, ".basePlayerContainer, div.dy-tip-container");
    for (let index = 0; index < roots.length; index++) {
      const paths = queryMatchesWithinRoot<SVGPathElement>(roots[index], "path[d]");
      for (let pIndex = 0; pIndex < paths.length; pIndex++) {
        const d = paths[pIndex].getAttribute("d");
        if (!d) continue;
        if (wantListen && d === SVG_PATH_LISTEN_DOUYIN) {
          const $described = paths[pIndex].closest("div[aria-describedby]");
          if ($described && hasAncestorMatching($described, ".basePlayerContainer")) {
            markElement($described, "right-listen");
          }
        } else if (wantRelated && SVG_PATHS_RELATED.has(d)) {
          markRightButtonWrappers(paths[pIndex], "right-related", true);
        }
      }
    }
  }
  if (isRoleActive("right-ai-douyin")) {
    const interactionAreas = collectSvgScanRoots(batch, ".immersive-player-switch-on-hide-interaction-area, .xgplayer");
    for (let index = 0; index < interactionAreas.length; index++) {
      const $area = interactionAreas[index];
      queryMatchesWithinRoot<SVGPathElement>($area, "svg path[d]").forEach(($path) => {
        const d = $path.getAttribute("d");
        const $svg = $path.closest("svg");
        const $parent = $svg?.parentElement;
        if (!$parent || $parent.tagName !== "DIV") {
          return;
        }
        if (
          d === SVG_PATH_AI_DOUYIN_MAIN &&
          $parent.matches(".immersive-player-switch-on-hide-interaction-area > div")
        ) {
          markElement($parent, "right-ai-douyin");
        } else if (d === SVG_PATH_AI_DOUYIN_SEARCH && hasAncestorMatching($parent, ".xgplayer")) {
          markElement($parent, "right-ai-douyin");
        }
      });
      queryMatchesWithinRoot<SVGGElement>($area, 'svg g[filter*="entryIcon_svg__filter"]').forEach(($g) => {
        const $svg = $g.closest("svg");
        const $parent = $svg?.parentElement;
        if (!$parent || $parent.tagName !== "DIV") {
          return;
        }
        if (
          $parent.matches(
            ".immersive-player-switch-on-hide-interaction-area > div, .immersive-player-switch-on-hide-interaction-area > div > div"
          )
        ) {
          markElement($parent, "right-ai-douyin");
        }
        const $grand = $parent.parentElement;
        if ($grand && $grand.matches(".immersive-player-switch-on-hide-interaction-area > div > div")) {
          markElement($grand, "right-ai-douyin");
        }
      });
      queryMatchesWithinRoot<SVGGElement>($area, 'svg > defs + g[clip-path*="__lottie_element_"]').forEach(($g) => {
        const $svgParent = $g.closest("svg")?.parentElement;
        const $outer = $svgParent?.parentElement;
        if (
          $svgParent?.tagName === "DIV" &&
          $outer &&
          $outer.matches(".immersive-player-switch-on-hide-interaction-area > div")
        ) {
          markElement($outer, "right-ai-douyin");
        }
      });
    }
  }
  if (isRoleActive("right-live-avatar-badge")) {
    collectScopeNodes(
      batch,
      '.basePlayerContainer a[href*="live.douyin.com"] img[src*="douyin_web/media/avatar-live"]'
    ).forEach(($img) => {
      const $parent = $img.parentElement;
      if ($parent && $parent.tagName === "DIV" && $parent.children.length === 1) {
        markElement($parent, "right-live-avatar-badge");
      }
    });
  }
};

const syncBottomVideoInfoRoles = (batch?: DouYinMutationBatch) => {
  const wantHost = isRoleActive("video-info-wrap-host");
  const wantIslandHost = isRoleActive("video-info-wrap-island-host");
  if (wantHost || wantIslandHost) {
    collectScopeNodes(batch, "#video-info-wrap").forEach(($wrap) => {
      const $p1 = $wrap.parentElement;
      if (wantHost && $p1 && $p1.tagName === "DIV") {
        if ($p1.closest(PLAYER_CONTAINER_SELECTOR)) {
          markElement($p1, "video-info-wrap-host");
        }
        const $p2 = $p1.parentElement;
        // Mark unconditionally inside `#sliderVideo` so CSS `#sliderVideo[data-e2e="feed-active-video"] [...]`
        // responds immediately when Douyin flips `data-e2e` on slide transitions without needing an attribute observer.
        if (
          $p2 &&
          $p2.tagName === "DIV" &&
          hasAncestorMatching($p2, "#sliderVideo") &&
          !$p2.hasAttribute(PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR)
        ) {
          $p2.setAttribute(PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR, "true");
        }
      }
      if (wantIslandHost && $p1 && $p1.tagName === "PACE-ISLAND") {
        const $p2 = $p1.parentElement;
        const $p3 = $p2?.parentElement;
        if ($p2?.tagName === "DIV" && $p3?.tagName === "DIV" && $p3.closest(PLAYER_CONTAINER_SELECTOR)) {
          markElement($p3, "video-info-wrap-island-host");
        }
      }
    });
  }
  if (isRoleActive("title-top-tag")) {
    const titleWraps = new Set<HTMLElement>(collectScopeNodes(batch, "#video-info-wrap"));
    if (batch && !batch.isFullScan) {
      collectScopeNodes(batch, PLAYER_CONTAINER_SELECTOR).forEach(($player) => {
        const $wrap = $player.querySelector<HTMLElement>("#video-info-wrap");
        if ($wrap) {
          titleWraps.add($wrap);
        }
      });
    }
    titleWraps.forEach(($wrap) => {
      const $player = $wrap.closest(PLAYER_CONTAINER_SELECTOR);
      if (!$player) {
        return;
      }
      const syncSpan = ($candidate: Element | null) => {
        if (!$candidate) {
          return;
        }
        if ($candidate.tagName === "SPAN" && Boolean($candidate.querySelector("img"))) {
          markElement($candidate, "title-top-tag");
        } else {
          unmarkElement($candidate, "title-top-tag");
        }
      };
      syncSpan($wrap.previousElementSibling);
      let cur = $wrap.parentElement;
      while (cur && cur !== $player) {
        if (cur.tagName === "DIV") {
          syncSpan(cur.previousElementSibling);
        }
        cur = cur.parentElement;
      }
    });
    // Collect `.player-position-box-bottom` containers so 1->2 and 2->1 child count changes are both tracked.
    collectScopeNodes(batch, ".player-position-box-bottom").forEach(($box) => {
      const inPlayer = hasAncestorMatching($box, ".xgplayer") || hasAncestorMatching($box, ".basePlayerContainer");
      const children = $box.children;
      for (let index = 0; index < children.length; index++) {
        const $child = children[index];
        const shouldMark =
          index === 0 &&
          $child.tagName === "DIV" &&
          children.length > 1 &&
          inPlayer &&
          Boolean($child.querySelector('img[src*="game_center"]'));
        if (shouldMark) {
          markElement($child, "title-top-tag");
        } else {
          unmarkElement($child, "title-top-tag");
        }
      }
    });
    collectScopeNodes(batch, ".douyin-player > div > div").forEach(($el) => {
      const shouldMark =
        Boolean($el.querySelector('img[src*="/game_center/"]')) && !$el.querySelector("#video-info-wrap");
      if (shouldMark) {
        markElement($el, "title-top-tag");
      } else {
        unmarkElement($el, "title-top-tag");
      }
    });
  }
  if (isRoleActive("video-tag")) {
    collectScopeNodes(batch, '[data-e2e="video-desc"] span > a[href*="douyin.com/search"]').forEach(($link) => {
      const $span = $link.parentElement;
      if ($span && $span.tagName === "SPAN") {
        markElement($span, "video-tag");
      }
    });
  }
  if (isRoleActive("ai-screen")) {
    const aiCandidates = new Set<Element>(
      collectScopeNodes(
        batch,
        '.under-title-tag + div, [data-e2e="video-desc"] + div, .video-info-detail > div > div > div'
      )
    );
    if (batch && !batch.isFullScan) {
      collectScopeNodes(batch, '.under-title-tag, [data-e2e="video-desc"]').forEach(($anchor) => {
        const $next = $anchor.nextElementSibling;
        if ($next && $next.tagName === "DIV") {
          aiCandidates.add($next);
        }
      });
    }
    aiCandidates.forEach(($div) => {
      const hasAiFilter = Boolean($div.querySelector('svg g[filter*="icon_ai_svg__filter"]'));
      let shouldMark =
        ($div.matches(".under-title-tag + div") && hasAiFilter) ||
        ($div.matches('[data-e2e="video-desc"] + div') && hasAiFilter && !$div.querySelector(".under-title-tag"));
      if (!shouldMark && $div.matches(".video-info-detail > div > div > div")) {
        const paths = $div.querySelectorAll<SVGPathElement>("path[d]");
        for (let index = 0; index < paths.length; index++) {
          if (paths[index].getAttribute("d") === SVG_PATH_AI_SCREEN) {
            shouldMark = true;
            break;
          }
        }
      }
      if (shouldMark) {
        markElement($div, "ai-screen");
      } else {
        unmarkElement($div, "ai-screen");
      }
    });
  }
  if (isRoleActive("safety-bar")) {
    collectScopeNodes(batch, "a.safetyBar").forEach(($link) => {
      const $parent = $link.parentElement;
      if ($parent && $parent.tagName === "DIV") {
        markElement($parent, "safety-bar");
      }
    });
  }
};

const runPlayerBlockSync = (batch?: DouYinMutationBatch) => {
  if (DouYinRouter.isLive()) {
    return;
  }
  try {
    syncCommentActionRoles(batch);
    syncRightToolbarRoles(batch);
    syncBottomVideoInfoRoles(batch);
  } catch (error) {
    log.error("[PlayerBlockAttributeSync] sync failed", error);
  }
};

export const acquirePlayerBlockRole = (role: PlayerBlockAttrRole): (() => void) => {
  const prevCount = activeRoleCounts.get(role) ?? 0;
  activeRoleCounts.set(role, prevCount + 1);
  if (!stopScheduler) {
    stopScheduler = DouYinMutationScheduler.register({
      id: "player.blockAttributeSync",
      scope: "player",
      target: document,
      config: {
        childList: true,
        subtree: true,
      },
      mutationSelectors: [
        ".basePlayerContainer",
        ".positionBox",
        ".playerContainer",
        ".player-position-box-bottom",
        ".douyin-player",
        ".xgplayer",
        "#sliderVideo",
        "div.dy-tip-container",
        '[data-e2e="feed-live"]',
        ".immersive-player-switch-on-hide-interaction-area",
        ".video-info-detail",
        "#video-info-wrap",
        "#videoSideCard",
        ".comment-item-stats-container",
        "a.safetyBar",
      ],
      immediate: true,
      minIntervalMs: 50,
      priority: "frame",
      run: runPlayerBlockSync,
      meta: () => ({
        pathname: window.location.pathname,
      }),
    });
  } else if (prevCount === 0) {
    runPlayerBlockSync();
  }

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const nextCount = (activeRoleCounts.get(role) ?? 1) - 1;
    if (nextCount <= 0) {
      activeRoleCounts.delete(role);
      const attr = PLAYER_BLOCK_ATTR[role];
      $$<HTMLElement>(`[${attr}]`).forEach(($el) => {
        $el.removeAttribute(attr);
      });
      if (role === "video-info-wrap-host") {
        $$<HTMLElement>(`[${PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR}]`).forEach(($el) => {
          $el.removeAttribute(PLAYER_BLOCK_VIDEO_INFO_SLIDER_HOST_ATTR);
        });
      }
    } else {
      activeRoleCounts.set(role, nextCount);
    }
    if (activeRoleCounts.size === 0 && stopScheduler) {
      stopScheduler();
      stopScheduler = undefined;
    }
  };
};
