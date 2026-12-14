import type { Html } from "effect/ui/html";

/** Canonical 6-triangle facets of Peal's official hexagon mark (`peal/mark.svg`). */
export const PEAL_MARK_FACETS = [
  {
    d: "M32 8L52.78 20L32 32Z",
    points: [
      [32, 8],
      [52.78, 20],
      [32, 32],
    ],
    fill: "#ffca00",
    opacity: 1,
  },
  {
    d: "M32 8L32 32L11.22 20Z",
    points: [
      [32, 8],
      [32, 32],
      [11.22, 20],
    ],
    fill: "#ffca00",
    opacity: 0.85,
  },
  {
    d: "M52.78 20L52.78 44L32 32Z",
    points: [
      [52.78, 20],
      [52.78, 44],
      [32, 32],
    ],
    fill: "#b9a6ff",
    opacity: 0.85,
  },
  {
    d: "M52.78 44L32 56L32 32Z",
    points: [
      [52.78, 44],
      [32, 56],
      [32, 32],
    ],
    fill: "#b9a6ff",
    opacity: 1,
  },
  {
    d: "M32 32L32 56L11.22 44Z",
    points: [
      [32, 32],
      [32, 56],
      [11.22, 44],
    ],
    fill: "#415eee",
    opacity: 1,
  },
  {
    d: "M32 32L11.22 44L11.22 20Z",
    points: [
      [32, 32],
      [11.22, 44],
      [11.22, 20],
    ],
    fill: "#415eee",
    opacity: 0.85,
  },
] as const;

/** Peal's official 6-triangle vector hexagon mark (`peal/mark.svg`). */
export const pealMark = <Msg>(h: Html.H<Msg>, className = "size-6 shrink-0") =>
  h.svg
    .class(className)
    .attrs({
      "aria-hidden": "true",
      viewBox: "0 0 64 64",
    })
    .children(
      ...PEAL_MARK_FACETS.map((facet, index) =>
        facet.opacity < 1
          ? h.path.key(`f-${index}`).attrs({
              d: facet.d,
              fill: facet.fill,
              "fill-opacity": String(facet.opacity),
            })
          : h.path.key(`f-${index}`).attrs({
              d: facet.d,
              fill: facet.fill,
            }),
      ),
    );
