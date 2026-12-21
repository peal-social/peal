import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Component } from "effect/ui";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";
import type { DecodedAuthAsciiField } from "./authAsciiFieldFrames.ts";
import {
  AUTH_ASCII_CELL_ASPECT,
  AUTH_ASCII_CELLS,
  AUTH_ASCII_COLS,
  AUTH_ASCII_ROWS,
  decodeAuthAsciiField,
} from "./authAsciiFieldFrames.ts";

// Pure Swiss typographic micro-ramp matching Peal's fluid light-sculpture engine
const GLYPH_RAMP = " ·.:;-~==++***##";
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

interface CanvasMetrics {
  readonly cellHeight: number;
  readonly cellWidth: number;
  readonly dpr: number;
  readonly fontSize: number;
  readonly height: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
}

interface RenderBuckets {
  readonly cells: readonly Int32Array[];
  readonly counts: Int32Array;
  readonly glyphs: readonly Uint8Array[];
}

interface PointerState {
  energy: number;
  x: number;
  y: number;
}

interface BilinearSample {
  readonly level: number;
  readonly tone: number;
}

interface FrameState {
  readonly elapsed: number;
  readonly isStatic: boolean;
  readonly morphWeight: number;
  readonly pulseRadius: number;
  readonly sceneA: DecodedAuthAsciiField;
  readonly sceneB: DecodedAuthAsciiField;
}

interface CellEvaluation {
  readonly bucket: number;
  readonly glyphCode: number;
}

let cachedScenes: readonly [DecodedAuthAsciiField, DecodedAuthAsciiField] | null = null;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);

  return t * t * (3 - 2 * t);
};

const getDecodedScenes = (): readonly [DecodedAuthAsciiField, DecodedAuthAsciiField] => {
  if (cachedScenes === null) {
    cachedScenes = [decodeAuthAsciiField("agent-aperture"), decodeAuthAsciiField("prism-core")];
  }

  return cachedScenes;
};

const createRenderBuckets = (): RenderBuckets => {
  const cells: Int32Array[] = [];
  const glyphs: Uint8Array[] = [];

  for (let index = 0; index < BUCKET_COUNT; index += 1) {
    cells.push(new Int32Array(AUTH_ASCII_CELLS));
    glyphs.push(new Uint8Array(AUTH_ASCII_CELLS));
  }

  return {
    cells,
    counts: new Int32Array(BUCKET_COUNT),
    glyphs,
  };
};

const computeMetrics = (width: number, height: number, dpr: number): CanvasMetrics => {
  const safeWidth = Math.max(160, width);
  const safeHeight = Math.max(160, height);
  const gridAspect = AUTH_ASCII_COLS / (AUTH_ASCII_ROWS * AUTH_ASCII_CELL_ASPECT);
  const viewAspect = safeWidth / safeHeight;

  let drawWidth = safeWidth;
  let drawHeight = safeHeight;

  if (viewAspect < gridAspect) {
    drawHeight = safeHeight;
    drawWidth = safeHeight * gridAspect;
  } else {
    drawWidth = safeWidth;
    drawHeight = safeWidth / gridAspect;
  }

  const cellWidth = drawWidth / AUTH_ASCII_COLS;
  const cellHeight = drawHeight / AUTH_ASCII_ROWS;
  const offsetX = (safeWidth - drawWidth) * 0.5;
  // Bias slightly upward so the sculpture frames cleanly above the bottom editorial statement
  const offsetY = (safeHeight - drawHeight) * 0.36;
  const fontSize = clamp(cellHeight * 0.84, 8.5, 11.5);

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

const sampleFieldBilinear = (
  scene: DecodedAuthAsciiField,
  fx: number,
  fy: number,
): BilinearSample => {
  const cx = clamp(fx, 0, AUTH_ASCII_COLS - 1.001);
  const cy = clamp(fy, 0, AUTH_ASCII_ROWS - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(AUTH_ASCII_COLS - 1, x0 + 1);
  const y1 = Math.min(AUTH_ASCII_ROWS - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const row0 = y0 * AUTH_ASCII_COLS;
  const row1 = y1 * AUTH_ASCII_COLS;
  const l00 = scene.levels[row0 + x0] ?? 0;
  const l10 = scene.levels[row0 + x1] ?? 0;
  const l01 = scene.levels[row1 + x0] ?? 0;
  const l11 = scene.levels[row1 + x1] ?? 0;

  const top = l00 + (l10 - l00) * tx;
  const bottom = l01 + (l11 - l01) * tx;
  const nearX = tx >= 0.5 ? x1 : x0;
  const nearY = ty >= 0.5 ? y1 : y0;

  return {
    level: top + (bottom - top) * ty,
    tone: scene.tones[nearY * AUTH_ASCII_COLS + nearX] ?? 0,
  };
};

const computeRadialBoost = (nx: number, ny: number, frame: FrameState): number => {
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
  col: number,
  row: number,
  metrics: CanvasMetrics,
  pointer: PointerState,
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
  col: number,
  row: number,
  nx: number,
  ny: number,
  frame: FrameState,
  metrics: CanvasMetrics,
  pointer: PointerState,
): CellEvaluation | undefined => {
  const t = frame.isStatic ? 0 : frame.elapsed * 0.72;
  const waveX = Math.sin(ny * 4.6 - t * 0.58) * 1.45 + Math.cos(nx * 3.4 + t * 0.36) * 0.85;
  const waveY = Math.sin(nx * 4.4 - t * 0.62) * 0.82 + Math.cos(ny * 2.6 + t * 0.42) * 0.46;

  const sampleA = sampleFieldBilinear(frame.sceneA, col + waveX, row + waveY);
  const sampleB = sampleFieldBilinear(frame.sceneB, col + waveX, row + waveY);
  const blendedLevel = sampleA.level * (1 - frame.morphWeight) + sampleB.level * frame.morphWeight;
  if (blendedLevel < 0.42) {
    return undefined;
  }

  // Feather cleanly at the bottom edge so the editorial lockup reads effortlessly
  const bottomFeather = smoothstep(0.95, 0.74, ny);
  let effectiveLevel = blendedLevel * 1.16 * bottomFeather;
  if (effectiveLevel < 0.42) {
    return undefined;
  }

  effectiveLevel +=
    computeRadialBoost(nx, ny, frame) * Math.min(1, effectiveLevel / 4.2) +
    computePointerBoost(col, row, metrics, pointer);

  const clampedLevel = clamp(Math.round(effectiveLevel), 0, 15);
  if (clampedLevel <= 0) {
    return undefined;
  }

  const tone = frame.morphWeight < 0.5 ? sampleA.tone : sampleB.tone;
  const alphaTier = clamp(Math.floor((clampedLevel / 15.2) * ALPHA_TIERS), 0, ALPHA_TIERS - 1);

  return {
    bucket: tone * ALPHA_TIERS + alphaTier,
    glyphCode: clampedLevel,
  };
};

const fillBuckets = (
  buckets: RenderBuckets,
  frame: FrameState,
  metrics: CanvasMetrics,
  pointer: PointerState,
): void => {
  buckets.counts.fill(0);

  for (let row = 0; row < AUTH_ASCII_ROWS; row += 1) {
    const ny = row / (AUTH_ASCII_ROWS - 1);
    const rowOffset = row * AUTH_ASCII_COLS;

    for (let col = 0; col < AUTH_ASCII_COLS; col += 1) {
      const evaluated = evaluateCell(
        col,
        row,
        col / (AUTH_ASCII_COLS - 1),
        ny,
        frame,
        metrics,
        pointer,
      );
      if (evaluated === undefined) {
        continue;
      }

      const writePos = buckets.counts[evaluated.bucket] ?? 0;
      const cellBucket = buckets.cells[evaluated.bucket];
      const glyphBucket = buckets.glyphs[evaluated.bucket];
      if (cellBucket !== undefined && glyphBucket !== undefined) {
        cellBucket[writePos] = rowOffset + col;
        glyphBucket[writePos] = evaluated.glyphCode;
        buckets.counts[evaluated.bucket] = writePos + 1;
      }
    }
  }
};

const flushSingleBucket = (
  ctx: CanvasRenderingContext2D,
  cellsArr: Int32Array,
  glyphsArr: Uint8Array,
  count: number,
  color: string,
  metrics: CanvasMetrics,
): void => {
  const { cellHeight, cellWidth, offsetX, offsetY } = metrics;
  ctx.fillStyle = color;

  for (let i = 0; i < count; i += 1) {
    const idx = cellsArr[i] ?? 0;
    const col = idx % AUTH_ASCII_COLS;
    const row = Math.floor(idx / AUTH_ASCII_COLS);
    const char = GLYPH_RAMP[glyphsArr[i] ?? 0] ?? "·";

    ctx.fillText(char, offsetX + (col + 0.5) * cellWidth, offsetY + (row + 0.5) * cellHeight);
  }
};

const flushBuckets = (
  ctx: CanvasRenderingContext2D,
  buckets: RenderBuckets,
  metrics: CanvasMetrics,
  darkMode: boolean,
): void => {
  const palette = darkMode ? DARK_PALETTE : LIGHT_PALETTE;

  for (let bucket = 0; bucket < BUCKET_COUNT; bucket += 1) {
    const count = buckets.counts[bucket] ?? 0;
    const cellsArr = buckets.cells[bucket];
    const glyphsArr = buckets.glyphs[bucket];
    const color = palette[bucket];
    if (count > 0 && cellsArr !== undefined && glyphsArr !== undefined && color !== undefined) {
      flushSingleBucket(ctx, cellsArr, glyphsArr, count, color, metrics);
    }
  }
};

const isReducedMotionPreferred = (): boolean =>
  "matchMedia" in globalThis && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

const startAuthAsciiFieldEngine = (canvas: HTMLCanvasElement): (() => void) => {
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return () => undefined;
  }

  const [sceneA, sceneB] = getDecodedScenes();
  const buckets = createRenderBuckets();
  const pointer: PointerState = { energy: 0, x: 0, y: 0 };
  let metrics = computeMetrics(480, 640, 1);
  let rafId = 0;
  let lastRenderMs = 0;
  let startMs = performance.now();

  const isDarkNow = (): boolean =>
    canvas.closest(".dark") !== null || document.documentElement.classList.contains("dark");

  const resize = (): void => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    metrics = computeMetrics(Math.round(rect.width), Math.round(rect.height), dpr);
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

    ctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);
    ctx.clearRect(0, 0, metrics.width, metrics.height);
    ctx.font = `500 ${metrics.fontSize.toFixed(1)}px "Geist Mono", "JetBrains Mono", ui-monospace, Menlo, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    fillBuckets(buckets, frame, metrics, pointer);
    flushBuckets(ctx, buckets, metrics, isDarkNow());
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
