import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealMark } from "../tokens/peal-mark.ts";

export interface PealMarkSvgOptions {
  readonly className?: string;
  readonly idPrefix?: string;
  readonly size?: number;
  readonly title?: string;
}

/** Renders Peal's three-ribbon isometric hexagon mark (`peal-b2-tight.svg`) natively in Effect UI. */
export const PealMarkSvg = <M>(h: Html.H<M>, options?: PealMarkSvgOptions) => {
  const size = options?.size ?? 28;
  const clipIdOf = (ribbonId: string): string =>
    options?.idPrefix === undefined ? ribbonId : `${options.idPrefix}-${ribbonId}`;
  const label = options?.title ?? "Peal";

  return h.svg
    .class(cx("shrink-0", options?.className))
    .attrs({
      "aria-label": label,
      height: String(size),
      role: "img",
      viewBox: pealMark.viewBox,
      width: String(size),
      xmlns: "http://www.w3.org/2000/svg",
    })
    .children(
      h.defs(
        pealMark.ribbons.map((ribbon) =>
          h.clipPath
            .key(ribbon.id)
            .attr("id", clipIdOf(ribbon.id))
            .children(h.path.attr("d", ribbon.clipPath)),
        ),
      ),
      pealMark.ribbons.map((ribbon) =>
        h.g
          .key(`group-${ribbon.id}`)
          .attr("clip-path", `url(#${clipIdOf(ribbon.id)})`)
          .children(
            h.path.attrs({ d: ribbon.clipPath, fill: ribbon.baseFill }),
            h.path.attrs({ d: ribbon.highlightPath, fill: ribbon.highlightFill }),
          ),
      ),
    );
};
