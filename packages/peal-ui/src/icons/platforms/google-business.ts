import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./google-business.svg";

export const googleBusinessIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const googleBusinessIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, googleBusinessIconSpec, className);
