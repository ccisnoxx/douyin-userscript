/**
 * Feature-owned setting keys for video player behavior.
 *
 * These strings are persisted Panel storage keys; do not rename them without a
 * storage migration.
 */
import type { DouYinSettingDefinition } from "@/setting/DouYinSettingRegistry";
import type {
  VideoPlayerAutoHideBottomControlsMode,
  VideoPlayerDoubleClickAction,
  VideoPlayerFullScreenMode,
} from "./DouYinVideoPlayerTypes";

type VideoPlayerSettingOwner = "video-player";
type VideoPlayerDoubleClickSettingValue = "" | VideoPlayerDoubleClickAction;
type VideoPlayerObjectFit = "" | "fill" | "contain" | "cover" | "none" | "scale-down";

const owner = "video-player";

export const DouYinVideoPlayerSettingRegistry = {
  chooseVideoDefinition: {
    key: "chooseVideoDefinition",
    label: "清晰度",
    defaultValue: -2,
    owner,
  },
  hookHigherQuality: {
    key: "dy-hook-higher-quality",
    label: "解锁更高画质",
    defaultValue: true,
    owner,
  },
  fullScreen: {
    key: "fullScreen",
    label: "沉浸模式",
    defaultValue: false as VideoPlayerFullScreenMode,
    owner,
  },
  mobileMode: {
    key: "mobileMode",
    label: "启用",
    defaultValue: false,
    owner,
  },
  changeCommentToBottom: {
    key: "changeCommentToBottom",
    label: "自适应评论区",
    defaultValue: true,
    owner,
  },
  repairProgressBar: {
    key: "repairProgressBar",
    label: "修复进度条",
    defaultValue: false,
    owner,
  },
  gestureBackCloseComment: {
    key: "dy-video-gestureBackCloseComment",
    label: "手势返回关闭评论区",
    defaultValue: false,
    owner,
  },
  waitToRemovePauseDialog: {
    key: "dy-video-waitToRemovePauseDialog",
    label: "监听并关闭【长时间无操作，已暂停播放】弹窗",
    defaultValue: true,
    owner,
  },
  hookCopyLinkButton: {
    key: "dy-video-hookCopyLinkButton",
    label: "修改复制链接内容",
    defaultValue: true,
    owner,
  },
  autoEnterElementFullScreen: {
    key: "autoEnterElementFullScreen",
    label: "自动进入网页全屏",
    defaultValue: false,
    owner,
  },
  doubleClickAction: {
    key: "dy-video-doubleClickAction",
    label: "双击video动作",
    defaultValue: "" as VideoPlayerDoubleClickSettingValue,
    owner,
  },
  removeStyleBottom: {
    key: "dy-video-removeStyle-bottom",
    label: "移除video的bottom偏移",
    defaultValue: false,
    owner,
  },
  disableRightToolbarTransform: {
    key: "dy-video-disableRightToolbarTransform",
    label: "禁用右侧工具栏的transform",
    defaultValue: false,
    owner,
  },
  objectFit: {
    key: "dy-video-object-fit",
    label: "object-fit",
    defaultValue: "" as VideoPlayerObjectFit,
    owner,
  },
  allowSelectTitleText: {
    key: "dy-video-allowSelectTitleText",
    label: "解除视频文案复制限制",
    defaultValue: false,
    owner,
  },
  playerCollectShowScroll: {
    key: "dy-video-playerCollectShowScroll",
    label: "收藏夹显示滚动条",
    defaultValue: false,
    owner,
  },
  commentTimeJump: {
    key: "dy-video-commentTimeJump",
    label: "评论区时间可跳转",
    defaultValue: false,
    owner,
  },
  showLikeCommentCollectShareCount: {
    key: "dy-video-showLikeCommentCollectShareCount",
    label: "显示点赞、评论、收藏、分享的具体数量",
    defaultValue: false,
    owner,
  },
  parseVideo: {
    key: "parseVideo",
    label: "视频解析",
    defaultValue: true,
    owner,
  },
  backgroundColorEnabled: {
    key: "dy-video-bgColor-enable",
    label: "启用",
    defaultValue: false,
    owner,
  },
  backgroundColor: {
    key: "dy-video-changeBackgroundColor",
    label: "视频背景颜色",
    defaultValue: "#000000",
    owner,
  },
  playbackRateEnabled: {
    key: "dy-video-playbackrate",
    label: "启用",
    defaultValue: false,
    owner,
  },
  playbackRateValue: {
    key: "dy-video-playbackrate-select-value",
    label: "固定倍速",
    defaultValue: "" as number | string,
    owner,
  },
  autoHideBottomControls: {
    key: "dy-video-autoHideBottomControls",
    label: "自动隐藏的控件",
    defaultValue: "" as VideoPlayerAutoHideBottomControlsMode,
    owner,
  },
  autoHideBottomControlsDelayTime: {
    key: "dy-video-autoHideBottomControls-delayTime",
    label: "延迟自动隐藏的时间",
    defaultValue: 3000,
    owner,
  },
  rightToolBarAutoHide: {
    key: "dy-video-rightToolBarAutoHide",
    label: "自动隐藏右侧工具栏",
    defaultValue: false,
    owner,
  },
  rightToolBarAutoHideDelayTime: {
    key: "dy-video-rightToolBarAutoHide-delayTime",
    label: "延迟自动隐藏的时间",
    defaultValue: 3000,
    owner,
  },
} as const satisfies Record<string, DouYinSettingDefinition<unknown, VideoPlayerSettingOwner>>;

export const VIDEO_PLAYER_AUTO_ENTER_FULLSCREEN_SETTING_KEYS: [string, string] = [
  DouYinVideoPlayerSettingRegistry.autoEnterElementFullScreen.key,
  "search-autoEnterElementFullScreen",
];

export const VIDEO_PLAYER_BACKGROUND_COLOR_SETTING_KEYS: [string, string] = [
  DouYinVideoPlayerSettingRegistry.backgroundColorEnabled.key,
  DouYinVideoPlayerSettingRegistry.backgroundColor.key,
];

export const VIDEO_PLAYER_PLAYBACK_RATE_SETTING_KEYS: [string, string] = [
  DouYinVideoPlayerSettingRegistry.playbackRateEnabled.key,
  DouYinVideoPlayerSettingRegistry.playbackRateValue.key,
];
