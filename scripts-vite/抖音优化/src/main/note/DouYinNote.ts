import { addStyle } from "@/env";
import { DouYinLifecycle } from "@/lifecycle/DouYinLifecycle";
import blockCSS from "./css/block.css?raw";

export const DouYinNote = {
  init() {
    DouYinLifecycle.register("dy-note-block-css", "route", () => addStyle(blockCSS));
  },
};
