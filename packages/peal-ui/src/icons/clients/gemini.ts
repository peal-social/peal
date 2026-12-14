import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./gemini.svg";

export const geminiIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const geminiIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, geminiIconSpec, className);
