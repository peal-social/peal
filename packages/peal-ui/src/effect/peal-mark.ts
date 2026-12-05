import type { Html } from "effect/ui/html";

/**
 * Peal's 6-triangle hexagon mark (yellow, lilac, blue — DESIGN.md, "The mark").
 */
const pealMark = <Msg>(h: Html.H<Msg>, sizeClass = "size-6") =>
  h.svg
    .class(sizeClass)
    .attrs({
      "aria-hidden": "true",
      viewBox: "0 0 64 64",
    })
    .children(
      h.path.attrs({ d: "M32 8L52.78 20L32 32Z", fill: "#ffca00" }),
      h.path.attrs({
        d: "M32 8L32 32L11.22 20Z",
        fill: "#ffca00",
        "fill-opacity": "0.85",
      }),
      h.path.attrs({
        d: "M52.78 20L52.78 44L32 32Z",
        fill: "#b9a6ff",
        "fill-opacity": "0.85",
      }),
      h.path.attrs({ d: "M52.78 44L32 56L32 32Z", fill: "#b9a6ff" }),
      h.path.attrs({ d: "M32 32L32 56L11.22 44Z", fill: "#415eee" }),
      h.path.attrs({
        d: "M32 32L11.22 44L11.22 20Z",
        fill: "#415eee",
        "fill-opacity": "0.85",
      }),
    );

export { pealMark };
