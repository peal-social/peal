import type { Html } from "effect/ui/html";
import { renderIconSpec, type SinglePathIconSpec } from "../_render.ts";

export const hashnodeIconSpec: SinglePathIconSpec = {
  kind: "path",
  viewBox: "0 0 24 24",
  path: "M22.351 8.019l-6.37-6.37a5.63 5.63 0 0 0-7.962 0l-6.37 6.37a5.63 5.63 0 0 0 0 7.962l6.37 6.37a5.63 5.63 0 0 0 7.962 0l6.37-6.37a5.63 5.63 0 0 0 0-7.962zM12 15.953a3.953 3.953 0 1 1 0-7.906 3.953 3.953 0 0 1 0 7.906z",
  fill: "#2962FF",
};

export const hashnodeIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, hashnodeIconSpec, className);
