import type { Html } from "effect/ui/html";
import { renderIconSpec, type SinglePathIconSpec } from "../_render.ts";

export const xIconSpec: SinglePathIconSpec = {
  kind: "path",
  viewBox: "0 0 24 24",
  path: "M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z",
  fill: "currentColor",
};

export const xIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, xIconSpec, className);
