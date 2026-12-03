import type { Html } from "effect/ui/html";
import type { IconNode } from "lucide";

/**
 * Renders a `lucide` IconNode (an array of `[tag, attrs]` SVG child tuples)
 * as an Effect UI `h.svg` element with zero React dependency.
 */
export const icon = <Msg>(h: Html.H<Msg>, node: IconNode, className = "size-4 shrink-0") => {
  const children = node.map(([tag, attrs], index) => {
    const record = attrs as Record<string, string | number | undefined>;
    const stringAttrs: Record<string, string> = {};

    for (const [k, v] of Object.entries(record)) {
      if (v !== undefined && k !== "key") {
        stringAttrs[k] = String(v);
      }
    }

    switch (tag) {
      case "path": {
        return h.path.key(String(index)).attrs(stringAttrs);
      }

      case "circle": {
        return h.circle.key(String(index)).attrs(stringAttrs);
      }

      case "rect": {
        return h.rect.key(String(index)).attrs(stringAttrs);
      }

      case "line": {
        return h.line.key(String(index)).attrs(stringAttrs);
      }

      case "polyline": {
        return h.polyline.key(String(index)).attrs(stringAttrs);
      }

      case "polygon": {
        return h.polygon.key(String(index)).attrs(stringAttrs);
      }

      case "ellipse": {
        return h.ellipse.key(String(index)).attrs(stringAttrs);
      }

      default: {
        return h.path.key(String(index)).attrs(stringAttrs);
      }
    }
  });

  return h.svg
    .class(className)
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "2",
      viewBox: "0 0 24 24",
    })
    .children(...children);
};
