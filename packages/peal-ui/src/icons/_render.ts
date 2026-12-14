import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import { cx } from "../effect/cx.ts";

/**
 * Bundler SVG import result: plain URL string under Vite/Bun, or Astro `ImageMetadata` (`{ src }`).
 */
export type SvgAsset = string | { readonly src: string };

export const resolveSvgAssetSrc = (asset: SvgAsset): string =>
  Schema.is(Schema.String)(asset) ? asset : asset.src;

export interface SinglePathIconSpec {
  readonly kind: "path";
  readonly viewBox: string;
  readonly path: string;
  readonly fill: string;
  readonly fillRule?: "evenodd" | undefined;
  readonly stroke?: string | undefined;
  readonly strokeWidth?: string | undefined;
}

export interface AssetIconSpec {
  readonly kind: "asset";
  readonly src: SvgAsset;
}

export interface DualThemeAssetIconSpec {
  readonly kind: "dual-asset";
  readonly lightSrc: SvgAsset;
  readonly darkSrc: SvgAsset;
}

export type IconSpec = SinglePathIconSpec | AssetIconSpec | DualThemeAssetIconSpec;

/** Renders any `IconSpec` (`path`, `asset`, or `dual-asset`) as an Effect UI element. */
export const renderIconSpec = <Msg>(h: Html.H<Msg>, spec: IconSpec, className = "size-3.5") => {
  if (spec.kind === "asset") {
    return h.img.class(cx("shrink-0 object-contain select-none", className)).attrs({
      src: resolveSvgAssetSrc(spec.src),
      alt: "",
      "aria-hidden": "true",
      draggable: "false",
    });
  }
  if (spec.kind === "dual-asset") {
    return h.span
      .class(cx("inline-flex shrink-0 items-center justify-center select-none", className))
      .attr("aria-hidden", "true")
      .children(
        h.img
          .key("light")
          .class("size-full object-contain dark:hidden")
          .attrs({
            src: resolveSvgAssetSrc(spec.lightSrc),
            alt: "",
            "aria-hidden": "true",
            draggable: "false",
          }),
        h.img
          .key("dark")
          .class("hidden size-full object-contain dark:block")
          .attrs({
            src: resolveSvgAssetSrc(spec.darkSrc),
            alt: "",
            "aria-hidden": "true",
            draggable: "false",
          }),
      );
  }
  const pathAttrs = {
    d: spec.path,
    fill: spec.fill,
    ...(spec.fillRule !== undefined ? { "fill-rule": spec.fillRule } : {}),
    ...(spec.stroke !== undefined
      ? {
          stroke: spec.stroke,
          "stroke-width": spec.strokeWidth ?? "1",
          "stroke-linejoin": "round",
        }
      : {}),
  };
  return h.svg
    .class(cx("shrink-0", spec.fill === "currentColor" ? "text-ink-primary" : undefined, className))
    .attrs({
      viewBox: spec.viewBox,
      "aria-hidden": "true",
    })
    .children(h.path.attrs(pathAttrs));
};
