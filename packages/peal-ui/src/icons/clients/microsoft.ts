import type { Html } from "effect/ui/html";
import { renderIconSpec, type SinglePathIconSpec } from "../_render.ts";

export const microsoftIconSpec: SinglePathIconSpec = {
  kind: "path",
  viewBox: "0 0 23 23",
  path: "M1 1h10v10H1V1zm11 0h10v10H12V1zM1 12h10v10H1V12zm11 0h10v10H12V12z",
  fill: "currentColor",
};

export const microsoftIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, microsoftIconSpec, className);
