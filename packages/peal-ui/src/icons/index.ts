import type { Html } from "effect/ui/html";
import {
  siBluesky,
  siClaude,
  siCurl,
  siCursor,
  siDevdotto,
  siDiscord,
  siFacebook,
  siGooglegemini,
  siHashnode,
  siInstagram,
  siMastodon,
  siN8n,
  siPinterest,
  siReddit,
  siSnapchat,
  siTelegram,
  siThreads,
  siTiktok,
  siTypescript,
  siWhatsapp,
  siWordpress,
  siX,
  siYoutube,
  type SimpleIcon,
} from "simple-icons";
import { cx } from "../effect/cx.ts";
import { grokBot, linkedin, microsoft, muse, openaiBlossom } from "../lib/brand-marks.ts";
import claudeDuetUrl from "./clients/claude-duet.svg";
import hermesDarkUrl from "./clients/hermes-dark.svg";
import hermesLightUrl from "./clients/hermes-light.svg";
import openclawUrl from "./clients/openclaw.svg";
import vscodeUrl from "./clients/vscode.svg";
import googleBusinessUrl from "./platforms/google-business.svg";
import slackUrl from "./platforms/slack.svg";

interface SinglePathIcon {
  readonly kind: "path";
  readonly viewBox: string;
  readonly path: string;
  readonly fill: string;
  readonly fillRule?: "evenodd" | undefined;
  readonly stroke?: string | undefined;
  readonly strokeWidth?: string | undefined;
}

interface AssetIcon {
  readonly kind: "asset";
  readonly src: string;
}

interface DualThemeAssetIcon {
  readonly kind: "dual-asset";
  readonly lightSrc: string;
  readonly darkSrc: string;
}

type IconSpec = SinglePathIcon | AssetIcon | DualThemeAssetIcon;

const fromSimpleIcon = (icon: SimpleIcon, fill = `#${icon.hex}`): SinglePathIcon => ({
  kind: "path",
  viewBox: "0 0 24 24",
  path: icon.path,
  fill,
});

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

export interface PealPixelCell {
  readonly x: string;
  readonly y: string;
  readonly fill: string;
  readonly opacity: number;
}

export interface PealPixelRow {
  readonly row: number;
  readonly delayMs: number;
  readonly cells: ReadonlyArray<PealPixelCell>;
}

export const PEAL_PIXEL_GRID = 18;
export const PEAL_PIXEL_SIZE = 0.84;

const triangleSign = (
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number => (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);

const isInsideTriangle = (
  px: number,
  py: number,
  points: readonly [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
  ],
): boolean => {
  const [a, b, c] = points;
  const d1 = triangleSign(px, py, a[0], a[1], b[0], b[1]);
  const d2 = triangleSign(px, py, b[0], b[1], c[0], c[1]);
  const d3 = triangleSign(px, py, c[0], c[1], a[0], a[1]);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

/**
 * 18×18 tiny-square pixel rows mathematically rasterized from the exact 6 triangles
 * of Peal's official vector mark (`peal/mark.svg`). Matches `peal/pixel-mark.svg` cell-for-cell.
 */
export const PEAL_PIXEL_ROWS: ReadonlyArray<PealPixelRow> = (() => {
  const step = 48 / PEAL_PIXEL_GRID;
  const inset = (1 - PEAL_PIXEL_SIZE) / 2;
  const rows: Array<PealPixelRow> = [];

  for (let row = 0; row < PEAL_PIXEL_GRID; row += 1) {
    const cells: Array<PealPixelCell> = [];
    for (let col = 0; col < PEAL_PIXEL_GRID; col += 1) {
      const px = 8 + (col + 0.5) * step;
      const py = 8 + (row + 0.5) * step;
      const facet = PEAL_MARK_FACETS.find((entry) => isInsideTriangle(px, py, entry.points));
      if (facet === undefined) {
        continue;
      }
      cells.push({
        x: (col + inset).toFixed(2),
        y: (row + inset).toFixed(2),
        fill: facet.fill,
        opacity: facet.opacity,
      });
    }
    if (cells.length > 0) {
      rows.push({
        row,
        delayMs: (PEAL_PIXEL_GRID - 1 - row) * 18,
        cells,
      });
    }
  }

  return rows;
})();

/**
 * Renders Peal's 18×18 tiny-square pixelated SVG emblem derived directly from `peal/mark.svg`.
 * Pass `rowClassName` (e.g. `"peal-greeting-row"`) for bottom-to-top staggered row entrance.
 */
export const pealPixelMark = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly class?: string | undefined;
    readonly rowClassName?: string | undefined;
  } = {},
) =>
  h.svg
    .class(cx("size-12 shrink-0 overflow-visible", options.class))
    .attrs({
      "aria-hidden": "true",
      viewBox: `0 0 ${PEAL_PIXEL_GRID} ${PEAL_PIXEL_GRID}`,
    })
    .children(
      ...PEAL_PIXEL_ROWS.map((row) => {
        const rects = row.cells.map((cell, index) =>
          cell.opacity < 1
            ? h.rect.key(`c-${index}`).attrs({
                x: cell.x,
                y: cell.y,
                width: String(PEAL_PIXEL_SIZE),
                height: String(PEAL_PIXEL_SIZE),
                fill: cell.fill,
                "fill-opacity": String(cell.opacity),
              })
            : h.rect.key(`c-${index}`).attrs({
                x: cell.x,
                y: cell.y,
                width: String(PEAL_PIXEL_SIZE),
                height: String(PEAL_PIXEL_SIZE),
                fill: cell.fill,
              }),
        );
        return options.rowClassName !== undefined
          ? h
              .el("g")
              .key(`px-r-${row.row}`)
              .attrs({
                class: options.rowClassName,
                style: `animation-delay: ${row.delayMs}ms`,
              })
              .children(...rects)
          : h
              .el("g")
              .key(`px-r-${row.row}`)
              .children(...rects);
      }),
    );

export const PLATFORM_ICON_SPECS = {
  bluesky: fromSimpleIcon(siBluesky),
  devto: fromSimpleIcon(siDevdotto, "currentColor"),
  discord: fromSimpleIcon(siDiscord),
  facebook: fromSimpleIcon(siFacebook),
  googleBusiness: { kind: "asset", src: googleBusinessUrl },
  hashnode: fromSimpleIcon(siHashnode),
  instagram: fromSimpleIcon(siInstagram),
  linkedin: {
    kind: "path",
    viewBox: linkedin.viewBox,
    path: linkedin.path,
    fill: `#${linkedin.hex}`,
  },
  mastodon: fromSimpleIcon(siMastodon),
  pinterest: fromSimpleIcon(siPinterest),
  slack: { kind: "asset", src: slackUrl },
  snapchat: {
    kind: "path",
    viewBox: "0 0 24 24",
    path: siSnapchat.path,
    fill: "#FFFC00",
    stroke: "#000000",
    strokeWidth: "0.9",
  },
  telegram: fromSimpleIcon(siTelegram),
  threads: fromSimpleIcon(siThreads, "currentColor"),
  tiktok: fromSimpleIcon(siTiktok, "currentColor"),
  whatsapp: fromSimpleIcon(siWhatsapp),
  wordpress: fromSimpleIcon(siWordpress),
  wordpressCom: fromSimpleIcon(siWordpress),
  x: fromSimpleIcon(siX, "currentColor"),
  youtube: fromSimpleIcon(siYoutube),
} as const satisfies Record<string, IconSpec>;

export type PlatformIconId = keyof typeof PLATFORM_ICON_SPECS;

export const CLIENT_ICON_SPECS = {
  "claude-code": fromSimpleIcon(siClaude),
  claude: fromSimpleIcon(siClaude),
  "claude-duet": { kind: "asset", src: claudeDuetUrl },
  cursor: fromSimpleIcon(siCursor, "currentColor"),
  codex: {
    kind: "path",
    viewBox: openaiBlossom.viewBox,
    path: openaiBlossom.path,
    fill: "currentColor",
  },
  chatgpt: {
    kind: "path",
    viewBox: openaiBlossom.viewBox,
    path: openaiBlossom.path,
    fill: "#10A37F",
  },
  "gemini-cli": fromSimpleIcon(siGooglegemini),
  "grok-bot": {
    kind: "path",
    viewBox: grokBot.viewBox,
    path: grokBot.path,
    fill: "currentColor",
    fillRule: "evenodd",
  },
  hermes: {
    kind: "dual-asset",
    lightSrc: hermesLightUrl,
    darkSrc: hermesDarkUrl,
  },
  "http-api": fromSimpleIcon(siCurl, "#3B82F6"),
  microsoft: {
    kind: "path",
    viewBox: microsoft.viewBox,
    path: microsoft.path,
    fill: "currentColor",
  },
  muse: {
    kind: "path",
    viewBox: muse.viewBox,
    path: muse.path,
    fill: "#0064E0",
  },
  n8n: fromSimpleIcon(siN8n, "#EA4B71"),
  openclaw: { kind: "asset", src: openclawUrl },
  reddit: fromSimpleIcon(siReddit),
  sdk: fromSimpleIcon(siTypescript),
  vscode: { kind: "asset", src: vscodeUrl },
} as const satisfies Record<string, IconSpec>;

export type ClientIconId = keyof typeof CLIENT_ICON_SPECS;

const isClientIconId = (id: string): id is ClientIconId => Object.hasOwn(CLIENT_ICON_SPECS, id);

const renderIconSpec = <Msg>(h: Html.H<Msg>, spec: IconSpec, className: string) => {
  if (spec.kind === "asset") {
    return h.img.class(cx("shrink-0 object-contain select-none", className)).attrs({
      src: spec.src,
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
        h.img.key("light").class("size-full object-contain dark:hidden").attrs({
          src: spec.lightSrc,
          alt: "",
          "aria-hidden": "true",
          draggable: "false",
        }),
        h.img.key("dark").class("hidden size-full object-contain dark:block").attrs({
          src: spec.darkSrc,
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

/** Renders the authentic true-color SVG logo for any supported Peal platform. */
export const platformIcon = <Msg>(
  h: Html.H<Msg>,
  platform: PlatformIconId,
  className = "size-3.5",
) => renderIconSpec(h, PLATFORM_ICON_SPECS[platform], className);

/** Renders the authentic true-color SVG logo for any AI agent or developer client. */
export const clientIcon = <Msg>(h: Html.H<Msg>, id: string, className = "size-3.5") => {
  const spec = isClientIconId(id) ? CLIENT_ICON_SPECS[id] : CLIENT_ICON_SPECS["http-api"];
  return renderIconSpec(h, spec, className);
};
