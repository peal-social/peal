import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./openclaw.svg";

export const openclawIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const openclawIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, openclawIconSpec, className);
