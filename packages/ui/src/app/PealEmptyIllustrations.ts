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

interface WireframeLayerSpec {
  readonly accent?: readonly string[];
  readonly className?: string;
  readonly opacity: string;
  readonly paths: readonly string[];
}

interface VariantArtworkSpec {
  readonly accent: PealEmptyStateAccent;
  readonly layers: readonly WireframeLayerSpec[];
}

const VARIANT_ARTWORK = new Map<PealEmptyStateVariant, VariantArtworkSpec>([
  [
    "posts",
    {
      accent: "blue",
      layers: [
        {
          className: "peal-empty-trail-3",
          opacity: "0.14",
          paths: [
            "M 12 57 L 72 37 L 52 83 L 34 71 L 30 83 L 26 67 Z",
            "M 26 67 L 72 37",
            "M 34 71 L 72 37",
          ],
        },
        {
          className: "peal-empty-trail-2",
          opacity: "0.28",
          paths: [
            "M 20 50 L 80 30 L 60 76 L 42 64 L 38 76 L 34 60 Z",
            "M 34 60 L 80 30",
            "M 42 64 L 80 30",
          ],
        },
        {
          className: "peal-empty-trail-1",
          opacity: "0.52",
          paths: [
            "M 28 43 L 88 23 L 68 69 L 50 57 L 46 69 L 42 53 Z",
            "M 42 53 L 88 23",
            "M 50 57 L 88 23",
          ],
        },
        {
          accent: ["M 96 16 L 76 62"],
          className: "peal-empty-glide",
          opacity: "0.95",
          paths: [
            "M 36 36 L 96 16 L 76 62 L 58 50 L 54 62 L 50 46 Z",
            "M 50 46 L 96 16",
            "M 58 50 L 96 16",
          ],
        },
      ],
    },
  ],
  [
    "media",
    {
      accent: "blue",
      layers: [
        {
          opacity: "0.14",
          paths: [
            "M 20 71 L 56 53 Q 60 51 64 53 L 96 69 Q 99 71 96 73 L 60 91 Q 56 93 52 91 L 20 75 Q 17 73 20 71 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.24",
          paths: [
            "M 20 64 L 56 46 Q 60 44 64 46 L 96 62 Q 99 64 96 66 L 60 84 Q 56 86 52 84 L 20 68 Q 17 66 20 64 Z",
          ],
        },
        {
          className: "peal-empty-lift-1",
          opacity: "0.38",
          paths: [
            "M 20 57 L 56 39 Q 60 37 64 39 L 96 55 Q 99 57 96 59 L 60 77 Q 56 79 52 77 L 20 61 Q 17 59 20 57 Z",
          ],
        },
        {
          className: "peal-empty-lift-1",
          opacity: "0.62",
          paths: [
            "M 20 50 L 56 32 Q 60 30 64 32 L 96 48 Q 99 50 96 52 L 60 70 Q 56 72 52 70 L 20 54 Q 17 52 20 50 Z",
          ],
        },
        {
          accent: ["M 45 14 L 83 31"],
          className: "peal-empty-lid",
          opacity: "0.95",
          paths: [
            "M 20 48 L 42 15 Q 45 11 49 13 L 84 29 Q 87 31 84 35 L 60 64 Q 57 67 53 65 L 21 51 Q 18 50 20 48 Z",
          ],
        },
      ],
    },
  ],
  [
    "analytics",
    {
      accent: "yellow",
      layers: [
        {
          opacity: "0.16",
          paths: [
            "M 14 74 L 14 62 C 20 48 28 56 34 50 C 40 43 45 26 52 32 C 59 38 65 20 72 6 L 72 42 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.32",
          paths: [
            "M 22 78 L 22 66 C 28 52 36 60 42 54 C 48 47 53 30 60 36 C 67 42 73 24 80 10 L 80 46 Z",
          ],
        },
        {
          className: "peal-empty-lift-1",
          opacity: "0.56",
          paths: [
            "M 30 82 L 30 70 C 36 56 44 64 50 58 C 56 51 61 34 68 40 C 75 46 81 28 88 14 L 88 50 Z",
          ],
        },
        {
          accent: ["M 58 62 C 64 55 69 38 76 44 C 81 48 86 40 91 29"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 38 86 L 38 74 C 44 60 52 68 58 62 C 64 55 69 38 76 44 C 83 50 89 32 96 18 L 96 54 Z",
          ],
        },
      ],
    },
  ],
  [
    "review",
    {
      accent: "blue",
      layers: [
        {
          opacity: "0.18",
          paths: [
            "M 54 16 Q 54 12 57.5 13.9 L 88.5 30.1 Q 92 32 92 36 L 92 74 Q 92 78 88.5 76.1 L 57.5 59.9 Q 54 58 54 54 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.42",
          paths: [
            "M 45 21 Q 45 17 48.5 18.9 L 79.5 35.1 Q 83 37 83 41 L 83 79 Q 83 83 79.5 81.1 L 48.5 64.9 Q 45 63 45 59 Z",
          ],
        },
        {
          accent: ["M 51 64 L 56 70 L 66 63"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 36 26 Q 36 22 39.5 23.9 L 70.5 40.1 Q 74 42 74 46 L 74 84 Q 74 88 70.5 86.1 L 39.5 69.9 Q 36 68 36 64 Z",
            "M 44 37 L 66 48.5",
            "M 44 45 L 66 56.5",
            "M 44 53 L 58 60.5",
          ],
        },
      ],
    },
  ],
  [
    "campaigns",
    {
      accent: "lavender",
      layers: [
        {
          opacity: "0.18",
          paths: [
            "M 59 46 A 17 24 -28 1 0 89 30 A 17 24 -28 1 0 59 46 Z",
            "M 64.3 43.2 A 11 16 -28 1 0 83.7 32.8 A 11 16 -28 1 0 64.3 43.2 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.42",
          paths: [
            "M 45 54 A 17 24 -28 1 0 75 38 A 17 24 -28 1 0 45 54 Z",
            "M 50.3 51.2 A 11 16 -28 1 0 69.7 40.8 A 11 16 -28 1 0 50.3 51.2 Z",
          ],
        },
        {
          className: "peal-empty-lift-1",
          opacity: "0.86",
          paths: [
            "M 31 62 A 17 24 -28 1 0 61 46 A 17 24 -28 1 0 31 62 Z",
            "M 36.3 59.2 A 11 16 -28 1 0 55.7 48.8 A 11 16 -28 1 0 36.3 59.2 Z",
          ],
        },
        {
          accent: ["M 22 72 L 98 28", "M 90 27 L 98 28 L 95 36"],
          className: "peal-empty-glide",
          opacity: "0.96",
          paths: [],
        },
      ],
    },
  ],
  [
    "approvals",
    {
      accent: "lavender",
      layers: [
        {
          opacity: "0.14",
          paths: [
            "M 52 18 Q 52 15 55 15 L 75 15 Q 78 15 80.2 17 L 97.8 33 Q 100 35 100 38 L 100 62 Q 100 65 97.4 66.5 L 78.6 77.5 Q 76 79 73.9 76.9 L 54.1 57.1 Q 52 55 52 52 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.28",
          paths: [
            "M 46 21 Q 46 18 49 18 L 69 18 Q 72 18 74.2 20 L 91.8 36 Q 94 38 94 41 L 94 65 Q 94 68 91.4 69.5 L 72.6 80.5 Q 70 82 67.9 79.9 L 48.1 60.1 Q 46 58 46 55 Z",
          ],
        },
        {
          className: "peal-empty-lift-1",
          opacity: "0.52",
          paths: [
            "M 40 24 Q 40 21 43 21 L 63 21 Q 66 21 68.2 23 L 85.8 39 Q 88 41 88 44 L 88 68 Q 88 71 85.4 72.5 L 66.6 83.5 Q 64 85 61.9 82.9 L 42.1 63.1 Q 40 61 40 58 Z",
          ],
        },
        {
          accent: ["M 47 54 L 55 64 L 71 52"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 34 27 Q 34 24 37 24 L 57 24 Q 60 24 62.2 26 L 79.8 42 Q 82 44 82 47 L 82 71 Q 82 74 79.4 75.5 L 60.6 86.5 Q 58 88 55.9 85.9 L 36.1 66.1 Q 34 64 34 61 Z",
          ],
        },
      ],
    },
  ],
  [
    "adAccounts",
    {
      accent: "lavender",
      layers: [
        {
          className: "peal-empty-lift-2",
          opacity: "0.34",
          paths: [
            "M 42 20.5 Q 42 16 46 18.1 L 92 41.9 Q 96 44 96 48.5 L 96 69.5 Q 96 74 92 71.9 L 46 48.1 Q 42 46 42 41.5 Z",
          ],
        },
        {
          accent: ["M 29 25 L 83 53 Q 85 54 85 57 L 85 83"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 26 32.5 Q 26 28 30 30.1 L 76 53.9 Q 80 56 80 60.5 L 80 81.5 Q 80 86 76 83.9 L 30 60.1 Q 26 58 26 53.5 Z",
            "M 34 42.5 Q 34 41 35.3 41.7 L 41.7 44.9 Q 43 45.6 43 47.1 L 43 51.1 Q 43 52.6 41.7 51.9 L 35.3 48.7 Q 34 48 34 46.5 Z",
          ],
        },
      ],
    },
  ],
  [
    "connections",
    {
      accent: "blue",
      layers: [
        {
          className: "peal-empty-lift-2",
          opacity: "0.24",
          paths: [
            "M 21.8 75 Q 19 68 25.6 64.3 L 48.4 51.7 Q 55 48 57.8 55 L 60.2 61 Q 63 68 56.4 71.7 L 33.6 84.3 Q 27 88 24.2 81 Z",
            "M 29.4 71.9 Q 28 68 31.6 66 L 46.4 57.5 Q 50 55.5 51.4 59.4 L 52.6 62.7 Q 54 66.5 50.4 68.5 L 35.6 77 Q 32 79 30.6 75.2 Z",
          ],
        },
        {
          className: "peal-empty-lift-1",
          opacity: "0.46",
          paths: [
            "M 25.8 72 Q 23 65 29.6 61.3 L 52.4 48.7 Q 59 45 61.8 52 L 64.2 58 Q 67 65 60.4 68.7 L 37.6 81.3 Q 31 85 28.2 78 Z",
            "M 33.4 68.9 Q 32 65 35.6 63 L 50.4 54.5 Q 54 52.5 55.4 56.4 L 56.6 59.7 Q 58 63.5 54.4 65.5 L 39.6 74 Q 36 76 34.6 72.2 Z",
          ],
        },
        {
          accent: ["M 43 49 C 43 22 71 17 75 31"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 56.8 53 Q 54 46 60.6 42.3 L 83.4 29.7 Q 90 26 92.8 33 L 95.2 39 Q 98 46 91.4 49.7 L 68.6 62.3 Q 62 66 59.2 59 Z",
            "M 64.4 49.9 Q 63 46 66.6 44 L 81.4 35.5 Q 85 33.5 86.4 37.4 L 87.6 40.7 Q 89 44.5 85.4 46.5 L 70.6 55 Q 67 57 65.6 53.2 Z",
          ],
        },
      ],
    },
  ],
  [
    "tokens",
    {
      accent: "lavender",
      layers: [
        {
          className: "peal-empty-trail-2",
          opacity: "0.18",
          paths: [
            "M 56.6 23.9 A 12.5 15.5 24 1 0 79.4 34.1 A 12.5 15.5 24 1 0 56.6 23.9 Z",
            "M 61.8 26.2 A 6.8 8.8 24 1 0 74.2 31.8 A 6.8 8.8 24 1 0 61.8 26.2 Z",
            "M 58 38 L 22 71 L 27 76 L 33 70 L 38 75 L 42 71 L 37 66 L 42 61 L 47 66 L 51 62 L 46 57 L 62 42",
          ],
        },
        {
          className: "peal-empty-trail-1",
          opacity: "0.42",
          paths: [
            "M 61.6 25.9 A 12.5 15.5 24 1 0 84.4 36.1 A 12.5 15.5 24 1 0 61.6 25.9 Z",
            "M 66.8 28.2 A 6.8 8.8 24 1 0 79.2 33.8 A 6.8 8.8 24 1 0 66.8 28.2 Z",
            "M 63 40 L 27 73 L 32 78 L 38 72 L 43 77 L 47 73 L 42 68 L 47 63 L 52 68 L 56 64 L 51 59 L 67 44",
          ],
        },
        {
          accent: ["M 43 74 L 48 79 L 52 75 L 47 70 L 52 65 L 57 70 L 61 66"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 66.6 27.9 A 12.5 15.5 24 1 0 89.4 38.1 A 12.5 15.5 24 1 0 66.6 27.9 Z",
            "M 71.8 30.2 A 6.8 8.8 24 1 0 84.2 35.8 A 6.8 8.8 24 1 0 71.8 30.2 Z",
            "M 68 42 L 32 75 L 37 80 L 43 74 L 48 79 L 52 75 L 47 70 L 52 65 L 57 70 L 61 66 L 56 61 L 72 46",
          ],
        },
      ],
    },
  ],
  [
    "oauth",
    {
      accent: "lavender",
      layers: [
        {
          opacity: "0.18",
          paths: [
            "M 22 29 Q 22 26 24.7 24.8 L 69.3 5.2 Q 72 4 72 7 L 72 47 Q 72 50 69.3 51.2 L 24.7 70.8 Q 22 72 22 69 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.44",
          paths: [
            "M 33 35 Q 33 32 35.7 30.8 L 80.3 11.2 Q 83 10 83 13 L 83 53 Q 83 56 80.3 57.2 L 35.7 76.8 Q 33 78 33 75 Z",
          ],
        },
        {
          accent: ["M 44 47 L 94 25"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 44 41 Q 44 38 46.7 36.8 L 91.3 17.2 Q 94 16 94 19 L 94 59 Q 94 62 91.3 63.2 L 46.7 82.8 Q 44 84 44 81 Z",
            "M 49.2 41 A 1.3 1.3 0 1 0 51.8 41 A 1.3 1.3 0 1 0 49.2 41 Z",
            "M 54.2 38.8 A 1.3 1.3 0 1 0 56.8 38.8 A 1.3 1.3 0 1 0 54.2 38.8 Z",
          ],
        },
      ],
    },
  ],
  [
    "webhooks",
    {
      accent: "lavender",
      layers: [
        {
          className: "peal-empty-pulse-3",
          opacity: "0.18",
          paths: ["M 70 15 A 45 45 0 0 1 83 87"],
        },
        {
          className: "peal-empty-pulse-2",
          opacity: "0.38",
          paths: ["M 63 24 A 34 34 0 0 1 73 80"],
        },
        {
          className: "peal-empty-pulse-1",
          opacity: "0.64",
          paths: ["M 56 33 A 23 23 0 0 1 63 72"],
        },
        {
          accent: ["M 49 41 A 13.5 13.5 0 0 1 54 65"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 36 36 L 49 48 L 39 73 L 26 61 Z",
            "M 36 36 L 39 73",
            "M 26 61 L 49 48",
            "M 36 36 L 39 54 L 49 48",
          ],
        },
      ],
    },
  ],
  [
    "invitations",
    {
      accent: "blue",
      layers: [
        {
          opacity: "0.18",
          paths: [
            "M 24 41 Q 24 38 26.7 36.7 L 71.3 15.3 Q 74 14 74 17 L 74 55 Q 74 58 71.3 59.3 L 26.7 80.7 Q 24 82 24 79 Z",
          ],
        },
        {
          className: "peal-empty-lift-2",
          opacity: "0.44",
          paths: [
            "M 33 43 Q 33 40 35.7 38.7 L 80.3 17.3 Q 83 16 83 19 L 83 57 Q 83 60 80.3 61.3 L 35.7 82.7 Q 33 84 33 81 Z",
          ],
        },
        {
          accent: ["M 42 42 L 92 18"],
          className: "peal-empty-float",
          opacity: "0.95",
          paths: [
            "M 42 45 Q 42 42 44.7 40.7 L 89.3 19.3 Q 92 18 92 21 L 92 59 Q 92 62 89.3 63.3 L 44.7 84.7 Q 42 86 42 83 Z",
            "M 42 42 L 67 14 L 92 18",
            "M 42 42 L 67 54 L 92 18",
            "M 42 85 L 61 52",
            "M 92 61 L 73 47",
          ],
        },
      ],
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

const renderWireframeLayer = <M>(
  h: Html.H<M>,
  variant: PealEmptyStateVariant,
  layer: WireframeLayerSpec,
  layerIdx: number,
  accentClass: string,
) =>
  h.g
    .key(`${variant}-layer-${String(layerIdx)}`)
    .class(layer.className ?? "")
    .children(
      ...layer.paths.map((d, idx) =>
        h.path.key(`${variant}-${String(layerIdx)}-p-${String(idx)}`).attrs({
          d,
          fill: "none",
          stroke: "currentColor",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-opacity": layer.opacity,
          "stroke-width": "1.25",
        }),
      ),
      ...(layer.accent ?? []).map((d, idx) =>
        h.path
          .key(`${variant}-${String(layerIdx)}-a-${String(idx)}`)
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
      ),
    );

/** Renders a bespoke screen-specific 3D open-stroke wireframe SVG illustration. */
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
      ...(artwork?.layers.map((layer, idx) =>
        renderWireframeLayer(h, variant, layer, idx, accentClass),
      ) ?? []),
    );
};
