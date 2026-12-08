import { addStyle } from "@/env";
import { defineActionFeature, douYinFeatureRuntime } from "@/runtime/FeatureRuntime";
import blockCSS from "./css/block.css?raw";

export const DouYinNote = {
  init() {
    douYinFeatureRuntime.register(
      defineActionFeature({
        id: "dy-note-block-css",
        scope: "route",
        matchRoute: (route) => route.isNote,
        mount: () => addStyle(blockCSS),
      })
    );
  },
};
