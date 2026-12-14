import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./claude-duet.svg";

export const claudeDuetIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const claudeDuetIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, claudeDuetIconSpec, className);
