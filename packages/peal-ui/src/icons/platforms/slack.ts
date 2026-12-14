import type { Html } from "effect/ui/html";
import { renderIconSpec, type AssetIconSpec } from "../_render.ts";
import src from "./slack.svg";

export const slackIconSpec: AssetIconSpec = {
  kind: "asset",
  src,
};

export const slackIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, slackIconSpec, className);
