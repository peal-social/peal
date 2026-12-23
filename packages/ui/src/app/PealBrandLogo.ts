import type { Html } from "effect/ui/html";
import type { BrandLogoId } from "../icons/index.ts";
import { brandLogos } from "../icons/index.ts";
import { cx } from "../tokens/cx.ts";

export interface PealBrandLogoOptions {
  readonly className?: string;
  /** Set when no visible text next to the logo names the brand. */
  readonly label?: boolean;
  readonly logo: BrandLogoId;
  readonly size?: number;
}

/** Renders the official mark of a network or app Peal works with, in the current text colour. */
export const PealBrandLogo = <M>(h: Html.H<M>, options: PealBrandLogoOptions) => {
  const { name, path } = brandLogos[options.logo];
  const size = String(options.size ?? 16);

  return h.svg
    .class(cx("shrink-0", options.className))
    .attrs({
      ...(options.label === true ? { "aria-label": name, role: "img" } : { "aria-hidden": "true" }),
      fill: "currentColor",
      height: size,
      viewBox: "0 0 24 24",
      width: size,
    })
    .children(h.path.attr("d", path));
};
