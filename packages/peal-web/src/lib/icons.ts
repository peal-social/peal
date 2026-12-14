import type { Html } from "effect/ui/html";
import type { IconNode } from "lucide";
import { pealMark } from "peal-ui/icons";
import { cn } from "#lib/cn";

export interface IconOptions {
  readonly class?: string | undefined;
  readonly strokeWidth?: number | undefined;
  readonly label?: string | undefined;
}

/**
 * Renders a tree-shaken Lucide `IconNode` directly as an Effect UI `<svg>`
 * without `innerHTML` or runtime DOM parsing.
 */
export const icon = <Msg>(h: Html.H<Msg>, nodes: IconNode, options: IconOptions = {}) => {
  const attrs = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": String(options.strokeWidth ?? 1.75),
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": options.label === undefined ? "true" : undefined,
    "aria-label": options.label,
    role: options.label === undefined ? undefined : "img",
  } satisfies Record<string, string | undefined>;

  return h
    .el("svg")
    .attrs({
      ...attrs,
      class: cn("size-3.5 shrink-0", options.class),
    })
    .children(
      ...nodes.map(([tag, childAttrs]) => {
        const record: Record<string, string> = {};
        for (const [key, value] of Object.entries(childAttrs)) {
          if (value !== undefined) {
            record[key] = String(value);
          }
        }
        return h.el(tag).attrs(record);
      }),
    );
};

/**
 * Peal isometric cube brand mark rendered inline from `peal-ui/icons`.
 */
export const PealMark = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) => pealMark(h, cn("size-5 shrink-0", options.class));
