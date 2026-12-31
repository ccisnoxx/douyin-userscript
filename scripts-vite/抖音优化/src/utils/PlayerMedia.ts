export const PLAYER_RIGHT_GRID_SELECTOR = "xg-right-grid, .douyin-player-controls-right";
export const PLAYER_CONTROLS_SELECTOR = `${PLAYER_RIGHT_GRID_SELECTOR}, xg-controls, .douyin-player-controls`;

// 推荐卡片里的直播小窗是独立预览。独占一整张卡片的 feed-live 仍然是播放器。
export const isLivePreview = (element: Element) =>
  !!element.closest(".isSmallWindow")?.matches('[data-e2e="feed-live"]');

export const isPlayerPreview = (element: Element) =>
  !!element.closest(PLAYER_RIGHT_GRID_SELECTOR) || isLivePreview(element);

/** 控制栏预览和直播小窗的 DOM 顺序都可能早于正片。 */
export function findOutsidePreview<T extends Element>(root: ParentNode, selector: string): T | null {
  const first = root.querySelector<T>(selector);
  if (!first || !isPlayerPreview(first)) return first;
  for (const candidate of root.querySelectorAll<T>(selector)) {
    if (!isPlayerPreview(candidate)) return candidate;
  }
  return null;
}

export const findPlaybackVideo = (root: ParentNode, selector = "video") =>
  findOutsidePreview<HTMLVideoElement>(root, selector);

export const feedTrack = (element: Element) => element.closest('[data-e2e="feed-item"]')?.parentElement;

// 换片时活动标志先到，站点可能忽略轨道归位前的全屏点击或覆盖画质调整。
export const isFeedTrackMoving = (track: Element | null | undefined) =>
  track
    ?.getAnimations()
    .some((a) => "transitionProperty" in a && a.transitionProperty === "transform" && a.playState === "running");
