import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./openai-dots.svg";

export const openaiDotsIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const openaiDotsIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, openaiDotsIconSpec, className);
