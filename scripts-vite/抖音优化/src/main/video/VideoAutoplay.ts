import { DOMUtils, log } from "@/env";
import { waitNodeWithSignal } from "@/runtime/FeatureRuntime";
import { DouYinUtils } from "@/utils/DouYinUtils";

type AutoplayOptions = {
  findVideo: () => HTMLVideoElement | null;
  matchesRoute: () => boolean;
  signal?: AbortSignal;
  reloadOnResume?: () => void;
};

/** 只接管首次播放的三秒。主动恢复后，直播仍需处理 Firefox 长暂停后卡屏。 */
export function preventVideoAutoplay({ findVideo, matchesRoute, signal, reloadOnResume }: AutoplayOptions) {
  const controller = new AbortController();
  let release: (() => void) | undefined;
  const stop = () => {
    signal?.removeEventListener("abort", stop);
    controller.abort();
    release?.();
    release = undefined;
  };
  if (signal?.aborted) return stop;
  signal?.addEventListener("abort", stop, { once: true });

  void waitNodeWithSignal(findVideo, {
    signal: controller.signal,
    attributeFilter: ["class", "data-e2e", "id"],
  }).then((video) => {
    if (!video) return;
    const ownsVideo = () => !controller.signal.aborted && matchesRoute() && findVideo() === video;
    if (!ownsVideo()) return;
    const pause = () => {
      video.autoplay = false;
      video.pause();
    };
    pause();
    if (!ownsVideo()) return;

    const finish = () => {
      if (release !== unbind) return;
      unbind();
      release = undefined;
      if (!reloadOnResume || !ownsVideo()) return;
      let needsReload = true;
      const paused = DOMUtils.on(
        video,
        "pause",
        () => {
          needsReload = true;
        },
        { capture: true }
      );
      const played = DOMUtils.on(
        video,
        "play",
        () => {
          if (!needsReload || !ownsVideo()) return;
          needsReload = false;
          reloadOnResume();
        },
        { capture: true }
      );
      release = () => {
        paused.off();
        played.off();
      };
    };
    const resume = (event: Event) => {
      if (release !== unbind || !ownsVideo()) return;
      DOMUtils.preventEvent(event);
      finish();
      if (video.paused) void video.play();
      else video.pause();
    };
    const play = DOMUtils.on(
      video,
      "play",
      (event) => {
        if (release !== unbind || !ownsVideo()) return;
        DOMUtils.preventEvent(event);
        pause();
        log.success("成功禁止自动播放视频");
      },
      { capture: true }
    );
    const click = DOMUtils.on(video.parentElement, "click", resume, { capture: true, overrideTarget: false });
    const keyboard = DOMUtils.on(
      window,
      "keydown",
      (event) => {
        if (event.code !== "Space" || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
        if (!DouYinUtils.isIgnoreKeyboardTarget()) resume(event);
      },
      { capture: true }
    );
    const timer = setTimeout(finish, 3000);
    function unbind() {
      clearTimeout(timer);
      play.off();
      click.off();
      keyboard.off();
    }
    release = unbind;
  });
  return stop;
}
