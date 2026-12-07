/**
 * Shared contracts for the video player feature.
 */

/**
 * 视频播放器的播放速度
 */
export type VideoPlayerRate = "0.75" | "1" | "1.25" | "1.5" | "1.75" | "2" | "3";

export type VideoPlayerFullScreenMode = boolean | "mouseEnterShow" | "bottomInfoWrap-rightToolBar";

export type VideoPlayerDoubleClickAction = "website-fullscreen" | "fullscreen";

export type VideoPlayerAutoHideBottomControlsMode = "" | "info" | "controls" | "info-controls";
