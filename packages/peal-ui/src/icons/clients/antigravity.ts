import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./antigravity.svg";

export const antigravityIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const antigravityIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, antigravityIconSpec, className);
