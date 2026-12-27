import type { AsciiCanvasMetrics, AsciiGrid, GlyphBuckets } from "@peal/ui/ascii";
import {
  addGlyph,
  clamp,
  coverCanvas,
  createGlyphBuckets,
  drawGlyphBuckets,
  sampleAsciiGrid,
  smoothstep,
} from "@peal/ui/ascii";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Component } from "effect/ui";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  AUTH_ASCII_CELL_ASPECT,
  AUTH_ASCII_CELLS,
  AUTH_ASCII_COLS,
  AUTH_ASCII_ROWS,
  decodeAuthAsciiField,
} from "./authAsciiFieldFrames.ts";

const AUTH_ASCII_GRID = { cols: AUTH_ASCII_COLS, rows: AUTH_ASCII_ROWS };
const TARGET_FRAME_INTERVAL_MS = 33;
const ALPHA_TIERS = 6;
const TONE_COUNT = 4;
const BUCKET_COUNT = TONE_COUNT * ALPHA_TIERS;

// 4 tones (0=Silver-white optical crest, 1=Peal Blue, 2=Peal Lavender, 3=Peal Gold) x 6 opacity tiers
const DARK_PALETTE: readonly string[] = [
  "rgb(235 237 245 / 0.16)",
  "rgb(238 240 248 / 0.28)",
  "rgb(242 244 252 / 0.44)",
  "rgb(248 249 255 / 0.62)",
  "rgb(252 253 255 / 0.80)",
  "rgb(255 255 255 / 0.96)",
  "rgb(108 131 243 / 0.20)",
  "rgb(108 131 243 / 0.34)",
  "rgb(118 140 246 / 0.50)",
  "rgb(138 158 255 / 0.70)",
  "rgb(176 190 255 / 0.86)",
  "rgb(228 234 255 / 0.96)",
  "rgb(168 148 250 / 0.20)",
  "rgb(176 156 252 / 0.34)",
  "rgb(185 166 255 / 0.52)",
  "rgb(198 182 255 / 0.72)",
  "rgb(220 210 255 / 0.88)",
  "rgb(244 240 255 / 0.96)",
  "rgb(245 194 42 / 0.20)",
  "rgb(250 200 46 / 0.34)",
  "rgb(255 206 54 / 0.52)",
  "rgb(255 216 92 / 0.72)",
  "rgb(255 229 148 / 0.88)",
  "rgb(255 246 214 / 0.96)",
];

const LIGHT_PALETTE: readonly string[] = [
  "rgb(30 36 58 / 0.12)",
  "rgb(30 36 58 / 0.22)",
  "rgb(28 34 56 / 0.36)",
  "rgb(24 30 52 / 0.52)",
  "rgb(20 26 46 / 0.68)",
  "rgb(15 20 38 / 0.84)",
  "rgb(65 94 238 / 0.18)",
  "rgb(65 94 238 / 0.32)",
  "rgb(65 94 238 / 0.48)",
  "rgb(65 94 238 / 0.68)",
  "rgb(52 78 226 / 0.84)",
  "rgb(40 64 189 / 0.94)",
  "rgb(146 120 245 / 0.20)",
  "rgb(146 120 245 / 0.34)",
  "rgb(138 110 242 / 0.52)",
  "rgb(126 96 236 / 0.70)",
  "rgb(112 80 226 / 0.86)",
  "rgb(96 64 214 / 0.94)",
  "rgb(232 174 0 / 0.22)",
  "rgb(226 168 0 / 0.38)",
  "rgb(218 158 0 / 0.54)",
  "rgb(206 146 0 / 0.72)",
  "rgb(192 132 0 / 0.86)",
  "rgb(172 114 0 / 0.95)",
];

interface PointerState {
  energy: number;
  x: number;
  y: number;
}

interface FrameState {
  readonly elapsed: number;
  readonly isStatic: boolean;
  readonly morphWeight: number;
  readonly pulseRadius: number;
  readonly sceneA: AsciiGrid;
  readonly sceneB: AsciiGrid;
}

interface CellEvaluation {
  readonly bucket: number;
  readonly glyphCode: number;
}

let cachedScenes: readonly [AsciiGrid, AsciiGrid] | null = null;

const getDecodedScenes = (): readonly [AsciiGrid, AsciiGrid] => {
  if (cachedScenes === null) {
    cachedScenes = [decodeAuthAsciiField("agent-aperture"), decodeAuthAsciiField("prism-core")];
  }

  return cachedScenes;
};

const computeMetrics = ({
  dpr,
  height,
  width,
}: {
  readonly dpr: number;
  readonly height: number;
  readonly width: number;
}): AsciiCanvasMetrics => {
  const safeWidth = Math.max(160, width);
  const safeHeight = Math.max(160, height);
  const { drawHeight, drawWidth } = coverCanvas(AUTH_ASCII_GRID, {
    cellAspect: AUTH_ASCII_CELL_ASPECT,
    height: safeHeight,
    width: safeWidth,
  });

  const cellWidth = drawWidth / AUTH_ASCII_COLS;
  const cellHeight = drawHeight / AUTH_ASCII_ROWS;
  const offsetX = (safeWidth - drawWidth) * 0.5;
  // Bias slightly upward so the sculpture frames cleanly above the bottom editorial statement
  const offsetY = (safeHeight - drawHeight) * 0.36;
  const fontSize = clamp(cellHeight * 0.84, { max: 11.5, min: 8.5 });

  return {
    cellHeight,
    cellWidth,
    dpr,
    fontSize,
    height: safeHeight,
    offsetX,
    offsetY,
    width: safeWidth,
  };
};

const computeRadialBoost = (
  frame: FrameState,
  { nx, ny }: { readonly nx: number; readonly ny: number },
): number => {
  if (frame.isStatic) {
    return 0;
  }

  const radial = Math.hypot((nx - 0.5) * 1.15, (ny - 0.48) * 1.35);
  const ringDist = Math.abs(radial - frame.pulseRadius);
  const ringBoost = ringDist < 0.14 ? (1 - ringDist / 0.14) * 2.1 : 0;
  const coreBreath =
    Math.exp(-((radial / 0.22) ** 2)) * (0.5 + 0.5 * Math.sin(frame.elapsed * 1.35)) * 1.05;

  return ringBoost + coreBreath;
};

const computePointerBoost = (
  pointer: PointerState,
  {
    col,
    metrics,
    row,
  }: { readonly col: number; readonly metrics: AsciiCanvasMetrics; readonly row: number },
): number => {
  if (pointer.energy <= 0.02) {
    return 0;
  }

  const px = metrics.offsetX + (col + 0.5) * metrics.cellWidth;
  const py = metrics.offsetY + (row + 0.5) * metrics.cellHeight;
  const pDist = Math.hypot(px - pointer.x, py - pointer.y);

  return pDist < 128 ? (1 - pDist / 128) * pointer.energy * 2.4 : 0;
};

const evaluateCell = (
  frame: FrameState,
  {
    col,
    metrics,
    nx,
    ny,
    pointer,
    row,
  }: {
    readonly col: number;
    readonly metrics: AsciiCanvasMetrics;
    readonly nx: number;
    readonly ny: number;
    readonly pointer: PointerState;
    readonly row: number;
  },
): CellEvaluation | undefined => {
  const time = frame.isStatic ? 0 : frame.elapsed * 0.72;
  const waveX = Math.sin(ny * 4.6 - time * 0.58) * 1.45 + Math.cos(nx * 3.4 + time * 0.36) * 0.85;
  const waveY = Math.sin(nx * 4.4 - time * 0.62) * 0.82 + Math.cos(ny * 2.6 + time * 0.42) * 0.46;

  const sampleA = sampleAsciiGrid(frame.sceneA, AUTH_ASCII_GRID, col + waveX, row + waveY);
  const sampleB = sampleAsciiGrid(frame.sceneB, AUTH_ASCII_GRID, col + waveX, row + waveY);
  const blendedLevel = sampleA.level * (1 - frame.morphWeight) + sampleB.level * frame.morphWeight;
  if (blendedLevel < 0.42) {
    return undefined;
  }

  // Feather cleanly at the bottom edge so the editorial lockup reads effortlessly
  const bottomFeather = smoothstep(ny, { end: 0.74, start: 0.95 });
  let effectiveLevel = blendedLevel * 1.16 * bottomFeather;
  if (effectiveLevel < 0.42) {
    return undefined;
  }

  effectiveLevel +=
    computeRadialBoost(frame, { nx, ny }) * Math.min(1, effectiveLevel / 4.2) +
    computePointerBoost(pointer, { col, metrics, row });

  const clampedLevel = clamp(Math.round(effectiveLevel), { max: 15, min: 0 });
  if (clampedLevel <= 0) {
    return undefined;
  }

  const tone = frame.morphWeight < 0.5 ? sampleA.tone : sampleB.tone;
  const alphaTier = clamp(Math.floor((clampedLevel / 15.2) * ALPHA_TIERS), {
    max: ALPHA_TIERS - 1,
    min: 0,
  });

  return {
    bucket: tone * ALPHA_TIERS + alphaTier,
    glyphCode: clampedLevel,
  };
};

const fillBuckets = (
  buckets: GlyphBuckets,
  frame: FrameState,
  metrics: AsciiCanvasMetrics,
  pointer: PointerState,
): void => {
  buckets.counts.fill(0);

  for (let row = 0; row < AUTH_ASCII_ROWS; row += 1) {
    const ny = row / (AUTH_ASCII_ROWS - 1);
    const rowOffset = row * AUTH_ASCII_COLS;

    for (let col = 0; col < AUTH_ASCII_COLS; col += 1) {
      const evaluated = evaluateCell(frame, {
        col,
        metrics,
        nx: col / (AUTH_ASCII_COLS - 1),
        ny,
        pointer,
        row,
      });
      if (evaluated === undefined) {
        continue;
      }

      addGlyph(buckets, {
        bucket: evaluated.bucket,
        cell: rowOffset + col,
        level: evaluated.glyphCode,
      });
    }
  }
};

const isReducedMotionPreferred = (): boolean =>
  "matchMedia" in globalThis && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const startAuthAsciiFieldEngine = (canvas: HTMLCanvasElement): (() => void) => {
  const context = canvas.getContext("2d");
  if (context === null) {
    return () => undefined;
  }

  const [sceneA, sceneB] = getDecodedScenes();
  const buckets = createGlyphBuckets(BUCKET_COUNT, AUTH_ASCII_CELLS);
  const pointer: PointerState = { energy: 0, x: 0, y: 0 };
  let metrics = computeMetrics({ dpr: 1, height: 640, width: 480 });
  let rafId = 0;
  let lastRenderMs = 0;
  let startMs = performance.now();

  const isDarkNow = (): boolean =>
    canvas.closest(".dark") !== null || document.documentElement.classList.contains("dark");

  const resize = (): void => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    metrics = computeMetrics({
      dpr,
      height: Math.round(rect.height),
      width: Math.round(rect.width),
    });
    canvas.width = Math.round(metrics.width * dpr);
    canvas.height = Math.round(metrics.height * dpr);
  };

  const renderAt = (nowMs: number): void => {
    const elapsed = (nowMs - startMs) / 1000;
    const isStatic = isReducedMotionPreferred();
    pointer.energy = Math.max(0, pointer.energy * 0.92);

    const morphWeight = isStatic ? 0 : 0.5 - 0.5 * Math.cos(elapsed * 0.28);
    const frame: FrameState = {
      elapsed,
      isStatic,
      morphWeight,
      pulseRadius: isStatic ? 0.35 : (elapsed * 0.24) % 0.92,
      sceneA,
      sceneB,
    };

    context.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);
    context.clearRect(0, 0, metrics.width, metrics.height);
    context.font = `500 ${metrics.fontSize.toFixed(1)}px "Geist Mono", "JetBrains Mono", ui-monospace, Menlo, monospace`;
    context.textAlign = "center";
    context.textBaseline = "middle";

    fillBuckets(buckets, frame, metrics, pointer);
    drawGlyphBuckets(
      context,
      buckets,
      isDarkNow() ? DARK_PALETTE : LIGHT_PALETTE,
      AUTH_ASCII_COLS,
      metrics,
    );
  };

  const stopLoop = (): void => {
    if (rafId !== 0) {
      globalThis.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const tick = (nowMs: number): void => {
    rafId = 0;
    if (document.hidden || isReducedMotionPreferred()) {
      return;
    }

    if (nowMs - lastRenderMs >= TARGET_FRAME_INTERVAL_MS) {
      lastRenderMs = nowMs;
      renderAt(nowMs);
    }

    rafId = globalThis.requestAnimationFrame(tick);
  };

  const startLoop = (): void => {
    if (rafId !== 0) {
      return;
    }
    if (isReducedMotionPreferred()) {
      renderAt(startMs);
      return;
    }
    rafId = globalThis.requestAnimationFrame(tick);
  };

  const onPointerMove = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
    pointer.energy = 1;
  };

  const onVisibility = (): void => {
    if (document.hidden) {
      stopLoop();
    } else {
      startMs = performance.now() - lastRenderMs + startMs;
      startLoop();
    }
  };

  resize();
  renderAt(startMs);
  startLoop();

  const observer =
    "ResizeObserver" in globalThis
      ? new ResizeObserver(() => {
          resize();
          renderAt(performance.now());
        })
      : null;
  observer?.observe(canvas);

  const themeObserver =
    "MutationObserver" in globalThis
      ? new MutationObserver(() => {
          renderAt(performance.now());
        })
      : null;
  themeObserver?.observe(document.documentElement, {
    attributeFilter: ["class"],
    attributes: true,
  });

  canvas.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    stopLoop();
    observer?.disconnect();
    themeObserver?.disconnect();
    canvas.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("visibilitychange", onVisibility);
  };
};

const AuthAsciiFieldMount = Mount.makeStream(
  "AuthAsciiFieldMount",
  {},
  (canvas: HTMLCanvasElement) =>
    Stream.callback<typeof Component.noop>(() =>
      Effect.acquireRelease(
        Effect.sync(() => startAuthAsciiFieldEngine(canvas)),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
);

/**
 * Full-canvas Nano Banana fluid ASCII light-sculpture showcase for the auth split panel,
 * morphing between two 3:4 Peal prism & agent-stream sculptures with bilinear wave advection
 * and anchoring Peal's core positioning statement at the foot of the stage.
 */
export const AuthAsciiShowcase = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PealAuthAsciiShowcase",
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view: (h) =>
    h.div
      .attrs({
        "aria-label": "Peal animated ASCII light-sculpture: Turn agents into marketers",
        role: "img",
      })
      .class(
        "relative flex h-full min-h-[600px] w-full flex-1 overflow-hidden rounded-3xl border border-gray-200/90 bg-[#f7f8fc] dark:border-obsidian-800 dark:bg-[#090a0d]",
      )
      .children(
        h.div
          .attr("aria-hidden", "true")
          .class(
            "pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,rgba(65,94,238,0.06),transparent_66%)] dark:bg-[radial-gradient(ellipse_at_50%_42%,rgba(65,94,238,0.12),transparent_64%)]",
          ),
        h.canvas
          .attr("aria-hidden", "true")
          .class("absolute inset-0 h-full w-full")
          .onMount(AuthAsciiFieldMount()),
        h.div
          .class(
            "pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-[#f7f8fc] via-[#f7f8fc]/85 to-transparent px-10 pb-10 pt-24 dark:from-[#090a0d] dark:via-[#090a0d]/85",
          )
          .children(
            h.div
              .class("max-w-md space-y-2")
              .children(
                h.p
                  .class("text-2xl font-medium tracking-[-0.025em] text-gray-950 dark:text-white")
                  .children("Turn agents into marketers"),
                h.p
                  .class("text-sm leading-relaxed text-gray-600 dark:text-obsidian-400")
                  .children("Peal is the modern marketing infrastructure for teams and agents."),
              ),
          ),
      ),
});
