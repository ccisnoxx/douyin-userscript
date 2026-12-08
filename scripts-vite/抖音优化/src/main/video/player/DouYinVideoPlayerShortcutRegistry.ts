/**
 * Shared shortcut registry and rate table for video player features.
 *
 * Extracted out of `DouYinVideoPlayerShortCut.ts` so UI consumers such as the
 * downloader button tooltip can read shortcut labels without importing the
 * keyboard command handler or creating a circular dependency with the player facade.
 */
import { ShortCut } from "@components/utils/ShortCut";
import type { VideoPlayerRate } from "./DouYinVideoPlayerTypes";

export const DouYinVideoPlayerShortcutRegistry = {
  shortCut: new ShortCut("video-short-cut"),
  rateMap: ["0.75", "1", "1.25", "1.5", "1.75", "2", "3"] as VideoPlayerRate[],
  hasOption(key: string) {
    return this.shortCut.hasOption(key);
  },
  getShowText(key: string, defaultValue: string = "") {
    return this.shortCut.getShowText(key, defaultValue);
  },
};
