/**
 * Feature-owned setting keys for video filter behavior.
 *
 * These strings are persisted Panel storage keys; do not rename them without a
 * storage migration.
 */
import type { DouYinSettingDefinition } from "@/setting/DouYinSettingRegistry";

type VideoFilterSettingOwner = "video-filter";

const owner = "video-filter";

export const DouYinVideoFilterSettingRegistry = {
  networkEnable: {
    key: "shieldVideo-exec-network-enable",
    label: "启用",
    defaultValue: true,
    owner,
  },
  onlyShowFilteredVideo: {
    key: "shieldVideo-only-show-filtered-video",
    label: "仅显示被过滤的视频",
    defaultValue: false,
    owner,
  },
  addParseVideoInfoButton: {
    key: "shieldVideo-add-parseVideoInfoButton",
    label: "新增 {...} 按钮",
    defaultValue: true,
    owner,
  },
} as const satisfies Record<string, DouYinSettingDefinition<unknown, VideoFilterSettingOwner>>;
