import type { Html } from "effect/ui/html";

export type PealEmptyStateAccent = "blue" | "lavender" | "yellow";

export type PealEmptyStateVariant =
  | "adAccounts"
  | "analytics"
  | "approvals"
  | "campaigns"
  | "connections"
  | "invitations"
  | "media"
  | "oauth"
  | "posts"
  | "review"
  | "tokens"
  | "webhooks";

interface EchoLayerSpec {
  readonly cx: number;
  readonly cy: number;
  readonly delayMs: number;
  readonly opacity: string;
  readonly paths: readonly string[];
}

interface HeroLayerSpec {
  readonly accent: readonly string[];
  readonly paths: readonly string[];
}

interface VariantArtworkSpec {
  readonly accent: PealEmptyStateAccent;
  readonly echoes: readonly EchoLayerSpec[];
  readonly hero: HeroLayerSpec;
}

const VARIANT_ARTWORK = new Map<PealEmptyStateVariant, VariantArtworkSpec>([
  [
    "adAccounts",
    {
      accent: "lavender",
      echoes: [
        {
          cx: -16,
          cy: 12,
          delayMs: 0,
          opacity: "0.22",
          paths: [
            "M 46 17.5 Q 46 13 50 15.1 L 96 38.9 Q 100 41 100 45.5 L 100 66.5 Q 100 71 96 68.9 L 50 45.1 Q 46 43 46 38.5 Z",
          ],
        },
        {
          cx: -8,
          cy: 6,
          delayMs: 70,
          opacity: "0.44",
          paths: [
            "M 36 25 Q 36 20.5 40 22.6 L 86 46.4 Q 90 48.5 90 53 L 90 74 Q 90 78.5 86 76.4 L 40 52.6 Q 36 50.5 36 46 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 29 25 L 83 53 Q 85 54 85 57 L 85 83"],
        paths: [
          "M 26 32.5 Q 26 28 30 30.1 L 76 53.9 Q 80 56 80 60.5 L 80 81.5 Q 80 86 76 83.9 L 30 60.1 Q 26 58 26 53.5 Z",
          "M 34 42.5 Q 34 41 35.3 41.7 L 41.7 44.9 Q 43 45.6 43 47.1 L 43 51.1 Q 43 52.6 41.7 51.9 L 35.3 48.7 Q 34 48 34 46.5 Z",
        ],
      },
    },
  ],
  [
    "analytics",
    {
      accent: "yellow",
      echoes: [
        {
          cx: 24,
          cy: 12,
          delayMs: 0,
          opacity: "0.16",
          paths: [
            "M 14 74 L 14 62 C 20 48 28 56 34 50 C 40 43 45 26 52 32 C 59 38 65 20 72 6 L 72 42 Z",
          ],
        },
        {
          cx: 16,
          cy: 8,
          delayMs: 55,
          opacity: "0.32",
          paths: [
            "M 22 78 L 22 66 C 28 52 36 60 42 54 C 48 47 53 30 60 36 C 67 42 73 24 80 10 L 80 46 Z",
          ],
        },
        {
          cx: 8,
          cy: 4,
          delayMs: 110,
          opacity: "0.56",
          paths: [
            "M 30 82 L 30 70 C 36 56 44 64 50 58 C 56 51 61 34 68 40 C 75 46 81 28 88 14 L 88 50 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 58 62 C 64 55 69 38 76 44 C 81 48 86 40 91 29"],
        paths: [
          "M 38 86 L 38 74 C 44 60 52 68 58 62 C 64 55 69 38 76 44 C 83 50 89 32 96 18 L 96 54 Z",
        ],
      },
    },
  ],
  [
    "approvals",
    {
      accent: "lavender",
      echoes: [
        {
          cx: -18,
          cy: 9,
          delayMs: 0,
          opacity: "0.14",
          paths: [
            "M 52 18 Q 52 15 55 15 L 75 15 Q 78 15 80.2 17 L 97.8 33 Q 100 35 100 38 L 100 62 Q 100 65 97.4 66.5 L 78.6 77.5 Q 76 79 73.9 76.9 L 54.1 57.1 Q 52 55 52 52 Z",
          ],
        },
        {
          cx: -12,
          cy: 6,
          delayMs: 55,
          opacity: "0.28",
          paths: [
            "M 46 21 Q 46 18 49 18 L 69 18 Q 72 18 74.2 20 L 91.8 36 Q 94 38 94 41 L 94 65 Q 94 68 91.4 69.5 L 72.6 80.5 Q 70 82 67.9 79.9 L 48.1 60.1 Q 46 58 46 55 Z",
          ],
        },
        {
          cx: -6,
          cy: 3,
          delayMs: 110,
          opacity: "0.52",
          paths: [
            "M 40 24 Q 40 21 43 21 L 63 21 Q 66 21 68.2 23 L 85.8 39 Q 88 41 88 44 L 88 68 Q 88 71 85.4 72.5 L 66.6 83.5 Q 64 85 61.9 82.9 L 42.1 63.1 Q 40 61 40 58 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 47 54 L 55 64 L 71 52"],
        paths: [
          "M 34 27 Q 34 24 37 24 L 57 24 Q 60 24 62.2 26 L 79.8 42 Q 82 44 82 47 L 82 71 Q 82 74 79.4 75.5 L 60.6 86.5 Q 58 88 55.9 85.9 L 36.1 66.1 Q 34 64 34 61 Z",
        ],
      },
    },
  ],
  [
    "campaigns",
    {
      accent: "lavender",
      echoes: [
        {
          cx: -28,
          cy: 16,
          delayMs: 0,
          opacity: "0.18",
          paths: [
            "M 61 44 A 17 24 -28 1 0 91 28 A 17 24 -28 1 0 61 44 Z",
            "M 66.3 41.2 A 11 16 -28 1 0 85.7 30.8 A 11 16 -28 1 0 66.3 41.2 Z",
          ],
        },
        {
          cx: -14,
          cy: 8,
          delayMs: 70,
          opacity: "0.44",
          paths: [
            "M 47 52 A 17 24 -28 1 0 77 36 A 17 24 -28 1 0 47 52 Z",
            "M 52.3 49.2 A 11 16 -28 1 0 71.7 38.8 A 11 16 -28 1 0 52.3 49.2 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 24 70 L 96 28", "M 88 27 L 96 28 L 93 36"],
        paths: [
          "M 33 60 A 17 24 -28 1 0 63 44 A 17 24 -28 1 0 33 60 Z",
          "M 38.3 57.2 A 11 16 -28 1 0 57.7 46.8 A 11 16 -28 1 0 38.3 57.2 Z",
        ],
      },
    },
  ],
  [
    "connections",
    {
      accent: "blue",
      echoes: [
        {
          cx: 10,
          cy: -6,
          delayMs: 0,
          opacity: "0.16",
          paths: [
            "M 15.8 77.7 Q 13 71 19.3 67.5 L 40.7 55.5 Q 47 52 49.8 58.7 L 52.2 64.4 Q 55 71 48.7 74.5 L 27.3 86.5 Q 21 90 18.2 83.4 Z",
            "M 23.4 74.7 Q 22 71 25.4 69 L 38.6 61 Q 42 59 43.4 62.7 L 44.6 65.8 Q 46 69.5 42.6 71.5 L 29.4 79.5 Q 26 81.5 24.6 77.8 Z",
            "M 47.8 58.7 Q 45 52 51.3 48.5 L 72.7 36.5 Q 79 33 81.8 39.7 L 84.2 45.4 Q 87 52 80.7 55.5 L 59.3 67.5 Q 53 71 50.2 64.4 Z",
            "M 55.4 55.7 Q 54 52 57.4 50 L 70.6 42 Q 74 40 75.4 43.7 L 76.6 46.8 Q 78 50.5 74.6 52.5 L 61.4 60.5 Q 58 62.5 56.6 58.8 Z",
          ],
        },
        {
          cx: 5,
          cy: -3,
          delayMs: 70,
          opacity: "0.36",
          paths: [
            "M 20.8 74.7 Q 18 68 24.3 64.5 L 45.7 52.5 Q 52 49 54.8 55.7 L 57.2 61.4 Q 60 68 53.7 71.5 L 32.3 83.5 Q 26 87 23.2 80.4 Z",
            "M 28.4 71.7 Q 27 68 30.4 66 L 43.6 58 Q 47 56 48.4 59.7 L 49.6 62.8 Q 51 66.5 47.6 68.5 L 34.4 76.5 Q 31 78.5 29.6 74.8 Z",
            "M 52.8 55.7 Q 50 49 56.3 45.5 L 77.7 33.5 Q 84 30 86.8 36.7 L 89.2 42.4 Q 92 49 85.7 52.5 L 64.3 64.5 Q 58 68 55.2 61.4 Z",
            "M 60.4 52.7 Q 59 49 62.4 47 L 75.6 39 Q 79 37 80.4 40.7 L 81.6 43.8 Q 83 47.5 79.6 49.5 L 66.4 57.5 Q 63 59.5 61.6 55.8 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 43 49 C 43 22 71 17 75 31"],
        paths: [
          "M 25.8 71.7 Q 23 65 29.3 61.5 L 50.7 49.5 Q 57 46 59.8 52.7 L 62.2 58.4 Q 65 65 58.7 68.5 L 37.3 80.5 Q 31 84 28.2 77.4 Z",
          "M 33.4 68.7 Q 32 65 35.4 63 L 48.6 55 Q 52 53 53.4 56.7 L 54.6 59.8 Q 56 63.5 52.6 65.5 L 39.4 73.5 Q 36 75.5 34.6 71.8 Z",
          "M 57.8 52.7 Q 55 46 61.3 42.5 L 82.7 30.5 Q 89 27 91.8 33.7 L 94.2 39.4 Q 97 46 90.7 49.5 L 69.3 61.5 Q 63 65 60.2 58.4 Z",
          "M 65.4 49.7 Q 64 46 67.4 44 L 80.6 36 Q 84 34 85.4 37.7 L 86.6 40.8 Q 88 44.5 84.6 46.5 L 71.4 54.5 Q 68 56.5 66.6 52.8 Z",
        ],
      },
    },
  ],
  [
    "invitations",
    {
      accent: "blue",
      echoes: [
        {
          cx: 18,
          cy: 4,
          delayMs: 0,
          opacity: "0.18",
          paths: [
            "M 24 41 Q 24 38 26.7 36.7 L 71.3 15.3 Q 74 14 74 17 L 74 55 Q 74 58 71.3 59.3 L 26.7 80.7 Q 24 82 24 79 Z",
          ],
        },
        {
          cx: 9,
          cy: 2,
          delayMs: 70,
          opacity: "0.44",
          paths: [
            "M 33 43 Q 33 40 35.7 38.7 L 80.3 17.3 Q 83 16 83 19 L 83 57 Q 83 60 80.3 61.3 L 35.7 82.7 Q 33 84 33 81 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 42 42 L 92 18"],
        paths: [
          "M 42 45 Q 42 42 44.7 40.7 L 89.3 19.3 Q 92 18 92 21 L 92 59 Q 92 62 89.3 63.3 L 44.7 84.7 Q 42 86 42 83 Z",
          "M 42 42 L 67 14 L 92 18",
          "M 42 42 L 67 54 L 92 18",
          "M 42 85 L 61 52",
          "M 92 61 L 73 47",
        ],
      },
    },
  ],
  [
    "media",
    {
      accent: "blue",
      echoes: [
        {
          cx: 0,
          cy: -24,
          delayMs: 0,
          opacity: "0.14",
          paths: [
            "M 20 71 L 56 53 Q 60 51 64 53 L 96 69 Q 99 71 96 73 L 60 91 Q 56 93 52 91 L 20 75 Q 17 73 20 71 Z",
          ],
        },
        {
          cx: 0,
          cy: -18,
          delayMs: 45,
          opacity: "0.24",
          paths: [
            "M 20 64 L 56 46 Q 60 44 64 46 L 96 62 Q 99 64 96 66 L 60 84 Q 56 86 52 84 L 20 68 Q 17 66 20 64 Z",
          ],
        },
        {
          cx: 0,
          cy: -12,
          delayMs: 90,
          opacity: "0.38",
          paths: [
            "M 20 57 L 56 39 Q 60 37 64 39 L 96 55 Q 99 57 96 59 L 60 77 Q 56 79 52 77 L 20 61 Q 17 59 20 57 Z",
          ],
        },
        {
          cx: 0,
          cy: -6,
          delayMs: 135,
          opacity: "0.62",
          paths: [
            "M 20 50 L 56 32 Q 60 30 64 32 L 96 48 Q 99 50 96 52 L 60 70 Q 56 72 52 70 L 20 54 Q 17 52 20 50 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 45 18 L 83 35"],
        paths: [
          "M 20 52 L 42 19 Q 45 15 49 17 L 84 33 Q 87 35 84 39 L 60 68 Q 57 71 53 69 L 21 55 Q 18 54 20 52 Z",
        ],
      },
    },
  ],
  [
    "oauth",
    {
      accent: "lavender",
      echoes: [
        {
          cx: 22,
          cy: 12,
          delayMs: 0,
          opacity: "0.18",
          paths: [
            "M 22 29 Q 22 26 24.7 24.8 L 69.3 5.2 Q 72 4 72 7 L 72 47 Q 72 50 69.3 51.2 L 24.7 70.8 Q 22 72 22 69 Z",
          ],
        },
        {
          cx: 11,
          cy: 6,
          delayMs: 70,
          opacity: "0.44",
          paths: [
            "M 33 35 Q 33 32 35.7 30.8 L 80.3 11.2 Q 83 10 83 13 L 83 53 Q 83 56 80.3 57.2 L 35.7 76.8 Q 33 78 33 75 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 44 47 L 94 25"],
        paths: [
          "M 44 41 Q 44 38 46.7 36.8 L 91.3 17.2 Q 94 16 94 19 L 94 59 Q 94 62 91.3 63.2 L 46.7 82.8 Q 44 84 44 81 Z",
          "M 49.2 41 A 1.3 1.3 0 1 0 51.8 41 A 1.3 1.3 0 1 0 49.2 41 Z",
          "M 54.2 38.8 A 1.3 1.3 0 1 0 56.8 38.8 A 1.3 1.3 0 1 0 54.2 38.8 Z",
        ],
      },
    },
  ],
  [
    "posts",
    {
      accent: "blue",
      echoes: [
        {
          cx: 24,
          cy: -21,
          delayMs: 0,
          opacity: "0.14",
          paths: [
            "M 12 57 L 72 37 L 52 83 L 34 71 L 30 83 L 26 67 Z",
            "M 26 67 L 72 37",
            "M 34 71 L 72 37",
          ],
        },
        {
          cx: 16,
          cy: -14,
          delayMs: 55,
          opacity: "0.28",
          paths: [
            "M 20 50 L 80 30 L 60 76 L 42 64 L 38 76 L 34 60 Z",
            "M 34 60 L 80 30",
            "M 42 64 L 80 30",
          ],
        },
        {
          cx: 8,
          cy: -7,
          delayMs: 110,
          opacity: "0.52",
          paths: [
            "M 28 43 L 88 23 L 68 69 L 50 57 L 46 69 L 42 53 Z",
            "M 42 53 L 88 23",
            "M 50 57 L 88 23",
          ],
        },
      ],
      hero: {
        accent: ["M 96 16 L 76 62"],
        paths: [
          "M 36 36 L 96 16 L 76 62 L 58 50 L 54 62 L 50 46 Z",
          "M 50 46 L 96 16",
          "M 58 50 L 96 16",
        ],
      },
    },
  ],
  [
    "review",
    {
      accent: "blue",
      echoes: [
        {
          cx: -18,
          cy: 10,
          delayMs: 0,
          opacity: "0.18",
          paths: [
            "M 54 16 Q 54 12 57.5 13.9 L 88.5 30.1 Q 92 32 92 36 L 92 74 Q 92 78 88.5 76.1 L 57.5 59.9 Q 54 58 54 54 Z",
          ],
        },
        {
          cx: -9,
          cy: 5,
          delayMs: 70,
          opacity: "0.42",
          paths: [
            "M 45 21 Q 45 17 48.5 18.9 L 79.5 35.1 Q 83 37 83 41 L 83 79 Q 83 83 79.5 81.1 L 48.5 64.9 Q 45 63 45 59 Z",
          ],
        },
      ],
      hero: {
        accent: ["M 51 64 L 56 70 L 66 63"],
        paths: [
          "M 36 26 Q 36 22 39.5 23.9 L 70.5 40.1 Q 74 42 74 46 L 74 84 Q 74 88 70.5 86.1 L 39.5 69.9 Q 36 68 36 64 Z",
          "M 44 37 L 66 48.5",
          "M 44 45 L 66 56.5",
          "M 44 53 L 58 60.5",
        ],
      },
    },
  ],
  [
    "tokens",
    {
      accent: "lavender",
      echoes: [
        {
          cx: 12,
          cy: 5,
          delayMs: 0,
          opacity: "0.18",
          paths: [
            "M 54.6 22.9 A 12.5 15.5 24 1 0 77.4 33.1 A 12.5 15.5 24 1 0 54.6 22.9 Z",
            "M 59.8 25.2 A 6.8 8.8 24 1 0 72.2 30.8 A 6.8 8.8 24 1 0 59.8 25.2 Z",
            "M 56 37 L 20 70 L 25 75 L 31 69 L 36 74 L 40 70 L 35 65 L 40 60 L 45 65 L 49 61 L 44 56 L 60 41",
          ],
        },
        {
          cx: 6,
          cy: 2.5,
          delayMs: 70,
          opacity: "0.42",
          paths: [
            "M 60.6 25.4 A 12.5 15.5 24 1 0 83.4 35.6 A 12.5 15.5 24 1 0 60.6 25.4 Z",
            "M 65.8 27.7 A 6.8 8.8 24 1 0 78.2 33.3 A 6.8 8.8 24 1 0 65.8 27.7 Z",
            "M 62 39.5 L 26 72.5 L 31 77.5 L 37 71.5 L 42 76.5 L 46 72.5 L 41 67.5 L 46 62.5 L 51 67.5 L 55 63.5 L 50 58.5 L 66 43.5",
          ],
        },
      ],
      hero: {
        accent: ["M 43 74 L 48 79 L 52 75 L 47 70 L 52 65 L 57 70 L 61 66"],
        paths: [
          "M 66.6 27.9 A 12.5 15.5 24 1 0 89.4 38.1 A 12.5 15.5 24 1 0 66.6 27.9 Z",
          "M 71.8 30.2 A 6.8 8.8 24 1 0 84.2 35.8 A 6.8 8.8 24 1 0 71.8 30.2 Z",
          "M 68 42 L 32 75 L 37 80 L 43 74 L 48 79 L 52 75 L 47 70 L 52 65 L 57 70 L 61 66 L 56 61 L 72 46",
        ],
      },
    },
  ],
  [
    "webhooks",
    {
      accent: "lavender",
      echoes: [
        { cx: 8, cy: 0, delayMs: 80, opacity: "0.22", paths: ["M 72 15 A 45 45 0 0 1 85 87"] },
        { cx: 5, cy: 0, delayMs: 30, opacity: "0.44", paths: ["M 65 24 A 34 34 0 0 1 75 80"] },
      ],
      hero: {
        accent: ["M 51 41 A 13.5 13.5 0 0 1 56 65"],
        paths: [
          "M 38 36 L 51 48 L 41 73 L 28 61 Z",
          "M 38 36 L 41 73",
          "M 28 61 L 51 48",
          "M 38 36 L 41 54 L 51 48",
          "M 58 33 A 23 23 0 0 1 65 72",
        ],
      },
    },
  ],
]);

const accentStrokeClass = (accent: PealEmptyStateAccent): string => {
  if (accent === "lavender") {
    return "text-peal-lavender-600 dark:text-peal-lavender-500";
  }
  if (accent === "yellow") {
    return "text-peal-yellow-600 dark:text-peal-yellow-500";
  }
  return "text-blue-500 dark:text-blue-400";
};

const renderEchoLayer = <M>(
  h: Html.H<M>,
  variant: PealEmptyStateVariant,
  echo: EchoLayerSpec,
  idx: number,
) =>
  h.g
    .key(`${variant}-echo-${String(idx)}`)
    .class("peal-empty-echo")
    .attr(
      "style",
      `--peal-cx:${String(echo.cx)}px;--peal-cy:${String(echo.cy)}px;--peal-delay:${String(echo.delayMs)}ms`,
    )
    .children(
      ...echo.paths.map((d, pIdx) =>
        h.path.key(`${variant}-e-${String(idx)}-${String(pIdx)}`).attrs({
          d,
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": echo.opacity,
          "stroke-width": "1.2",
        }),
      ),
    );

/**
 * Renders a screen-specific 3D wireframe SVG that plays a one-shot depth-layer
 * convergence animation on mount and settles cleanly onto only the minimal top icon.
 */
export const PealEmptyIllustrationSvg = <M>(
  h: Html.H<M>,
  variant: PealEmptyStateVariant,
  accent?: PealEmptyStateAccent,
) => {
  const artwork = VARIANT_ARTWORK.get(variant) ?? VARIANT_ARTWORK.get("posts");
  const resolvedAccent = accent ?? artwork?.accent ?? "blue";
  const accentClass = accentStrokeClass(resolvedAccent);

  return h.svg
    .class("h-24 w-[7.5rem] overflow-visible text-gray-900 select-none dark:text-white")
    .attrs({
      "aria-hidden": "true",
      "data-empty-variant": variant,
      viewBox: "0 0 120 100",
      xmlns: "http://www.w3.org/2000/svg",
    })
    .children(
      ...(artwork?.echoes.map((echo, idx) => renderEchoLayer(h, variant, echo, idx)) ?? []),
      h.g.class("peal-empty-hero").children(
        ...(artwork?.hero.paths.map((d, idx) =>
          h.path.key(`${variant}-hero-p-${String(idx)}`).attrs({
            d,
            fill: "none",
            stroke: "currentColor",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-opacity": "0.94",
            "stroke-width": "1.25",
          }),
        ) ?? []),
        ...(artwork?.hero.accent.map((d, idx) =>
          h.path
            .key(`${variant}-hero-a-${String(idx)}`)
            .class(accentClass)
            .attrs({
              d,
              fill: "none",
              stroke: "currentColor",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
              "stroke-opacity": "0.96",
              "stroke-width": "1.55",
            }),
        ) ?? []),
      ),
    );
};
