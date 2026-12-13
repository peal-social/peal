import { Match } from "effect";
import type { Html } from "effect/ui/html";
import type { IconNode } from "lucide";

/**
 * Renders a `lucide` IconNode (an array of `[tag, attrs]` SVG child tuples)
 * as an Effect UI `h.svg` element with zero React dependency.
 */
const icon = <Msg>(h: Html.H<Msg>, node: IconNode, className = "size-4 shrink-0") => {
  const children = node.map(([tag, attrs], index) => {
    const stringAttrs: Record<string, string> = {};

    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && k !== "key") {
        stringAttrs[k] = String(v);
      }
    }

    return Match.value(tag)
      .pipe(
        Match.when("path", () => h.path),
        Match.when("circle", () => h.circle),
        Match.when("rect", () => h.rect),
        Match.when("line", () => h.line),
        Match.when("polyline", () => h.polyline),
        Match.when("polygon", () => h.polygon),
        Match.when("ellipse", () => h.ellipse),
        Match.orElse(() => h.path),
      )
      .key(String(index))
      .attrs(stringAttrs);
  });

  return h.svg
    .class(className)
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "1.75",
      viewBox: "0 0 24 24",
    })
    .children(...children);
};

export { icon };
