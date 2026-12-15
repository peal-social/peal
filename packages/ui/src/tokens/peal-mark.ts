/** Brand palette facets derived from `peal-b2-tight.svg` with light reusable tints. */
export const pealBrandColors = {
  blue: {
    50: "#eef1fe",
    100: "#dbe2fd",
    200: "#c3cffc",
    400: "#6c83f3",
    500: "#415eee",
    600: "#2840bd",
  },
  lavender: {
    50: "#f5f2ff",
    100: "#e8e1ff",
    200: "#dcd2ff",
    400: "#cbbdff",
    500: "#b9a6ff",
    600: "#9278f5",
  },
  yellow: {
    50: "#fffbeb",
    100: "#fff3c4",
    200: "#ffe899",
    400: "#ffd84d",
    500: "#ffca00",
    600: "#e3a800",
  },
} as const;

export interface PealMarkRibbon {
  readonly baseFill: string;
  readonly clipPath: string;
  readonly highlightFill: string;
  readonly highlightPath: string;
  readonly id: string;
}

/** Tight 64x64 three-ribbon isometric hexagon mark (`peal-b2-tight.svg`). */
export const pealMark = {
  ribbons: [
    {
      baseFill: pealBrandColors.yellow[600],
      clipPath:
        "M11.13 27.11Q9.83 26.36 9.83 24.86L9.83 22.4Q9.83 19.2 12.6 17.6L29.23 8Q32 6.4 34.77 8L44.87 13.83Q46.17 14.58 44.87 15.33L26.46 25.96Q24.9 26.86 24.9 28.66L24.9 33.56Q24.9 35.06 23.6 34.31Z",
      highlightFill: pealBrandColors.yellow[500],
      highlightPath: "M7.23 17.7L32 3.4L48.33 13.33L50.5 14.58L26.63 27.86Z",
      id: "peal-mark-yellow",
    },
    {
      baseFill: pealBrandColors.lavender[600],
      clipPath:
        "M46.67 16.37Q47.97 15.62 49.27 16.37L51.4 17.6Q54.17 19.2 54.17 22.4L54.17 41.6Q54.17 44.8 51.4 46.4L41.3 52.23Q40 52.98 40 51.48L40 30.22Q40 28.42 38.44 27.52L34.2 25.07Q32.9 24.32 34.2 23.57Z",
      highlightFill: pealBrandColors.lavender[500],
      highlightPath: "M56.77 17.7L56.77 46.3L40 55.48L37.84 56.73L38.27 29.42Z",
      id: "peal-mark-lavender",
    },
    {
      baseFill: pealBrandColors.blue[600],
      clipPath:
        "M38.2 52.52Q38.2 54.02 36.9 54.77L34.77 56Q32 57.6 29.23 56L12.6 46.4Q9.83 44.8 9.83 41.6L9.83 29.94Q9.83 28.44 11.13 29.19L29.54 39.82Q31.1 40.72 32.66 39.82L36.9 37.37Q38.2 36.62 38.2 38.12Z",
      highlightFill: pealBrandColors.blue[500],
      highlightPath: "M32 60.6L7.23 46.3L7.66 27.19L7.66 24.69L31.1 38.72Z",
      id: "peal-mark-blue",
    },
  ] satisfies readonly PealMarkRibbon[],
  viewBox: "0 0 64 64",
} as const;
