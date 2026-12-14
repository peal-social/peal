import type { Html } from "effect/ui/html";
import { renderIconSpec, type DualThemeAssetIconSpec } from "../_render.ts";
import darkSrc from "./hermes-dark.svg";
import lightSrc from "./hermes-light.svg";

export const hermesIconSpec: DualThemeAssetIconSpec = {
  kind: "dual-asset",
  lightSrc,
  darkSrc,
};

export const hermesIcon = <Msg>(h: Html.H<Msg>, className = "size-3.5") =>
  renderIconSpec(h, hermesIconSpec, className);
