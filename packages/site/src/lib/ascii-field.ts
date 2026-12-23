import type { AsciiFieldId, DecodedAsciiField } from "./ascii-field-frames.ts";
import {
  ASCII_FIELD_CELLS,
  ASCII_FIELD_COLS,
  ASCII_FIELD_ROWS,
  decodeAsciiField,
} from "./ascii-field-frames.ts";

export type AsciiFieldVariant =
  | "horizon"
  | "manifesto-wings"
  | "radar-wings"
  | "stream-ads"
  | "stream-agents"
  | "stream-social"
  | "subpage-horizon";

// Pure Swiss typographic micro-ramp (no chunky @/%/& blobs)
const GLYPH_RAMP = " ·.:;-~==++***##";
const TARGET_FRAME_INTERVAL_MS = 33;
const ALPHA_TIERS = 6;
const TONE_COUNT = 4;
const BUCKET_COUNT = TONE_COUNT * ALPHA_TIERS;
const CELL_ASPECT = 1.72;

// 4 tones (neutral, Peal Blue/Social, Peal Lavender/Ads+Agents, Peal Gold/Analytics) x 6 smooth opacity tiers
const DARK_PALETTE: readonly string[] = [
  // Tone 0: Silver-white optical crest
  "rgb(235 237 245 / 0.14)",
  "rgb(235 237 245 / 0.24)",
  "rgb(242 244 252 / 0.38)",
  "rgb(248 249 255 / 0.56)",
  "rgb(252 253 255 / 0.74)",
  "rgb(255 255 255 / 0.90)",
  // Tone 1: Peal Blue — Social stream (#6c83f3)
  "rgb(108 131 243 / 0.18)",
  "rgb(108 131 243 / 0.30)",
  "rgb(118 140 246 / 0.46)",
  "rgb(138 158 255 / 0.66)",
  "rgb(176 190 255 / 0.82)",
  "rgb(228 234 255 / 0.95)",
  // Tone 2: Peal Lavender — Ads & Agent convergence (#b9a6ff)
  "rgb(168 148 250 / 0.18)",
  "rgb(176 156 252 / 0.32)",
  "rgb(185 166 255 / 0.48)",
  "rgb(198 182 255 / 0.68)",
  "rgb(220 210 255 / 0.84)",
  "rgb(244 240 255 / 0.96)",
  // Tone 3: Peal Gold — Analytics stream (#ffca00)
  "rgb(245 194 42 / 0.18)",
  "rgb(250 200 46 / 0.30)",
  "rgb(255 206 54 / 0.46)",
  "rgb(255 216 92 / 0.66)",
  "rgb(255 229 148 / 0.82)",
  "rgb(255 246 214 / 0.95)",
];

const LIGHT_PALETTE: readonly string[] = [
  // Tone 0: Crisp Peal-tinted architectural ink on pure white
  "rgb(30 36 58 / 0.12)",
  "rgb(30 36 58 / 0.22)",
  "rgb(28 34 56 / 0.34)",
  "rgb(24 30 52 / 0.48)",
  "rgb(20 26 46 / 0.62)",
  "rgb(15 20 38 / 0.76)",
  // Tone 1: Peal Blue — Social stream (#415eee)
  "rgb(65 94 238 / 0.18)",
  "rgb(65 94 238 / 0.30)",
  "rgb(65 94 238 / 0.46)",
  "rgb(65 94 238 / 0.64)",
  "rgb(56 84 232 / 0.80)",
  "rgb(46 72 220 / 0.92)",
  // Tone 2: Peal Lavender — Ads & Agent convergence (#9278f5)
  "rgb(146 120 245 / 0.20)",
  "rgb(146 120 245 / 0.34)",
  "rgb(138 110 242 / 0.50)",
  "rgb(130 100 238 / 0.68)",
  "rgb(120 88 232 / 0.82)",
  "rgb(108 76 224 / 0.92)",
  // Tone 3: Peal Yellow / Gold — Analytics stream (#e3a800 / #ffca00)
  "rgb(240 184 0 / 0.22)",
  "rgb(236 178 0 / 0.36)",
  "rgb(230 170 0 / 0.52)",
  "rgb(224 162 0 / 0.70)",
  "rgb(214 152 0 / 0.84)",
  "rgb(198 138 0 / 0.94)",
];

interface VariantProfile {
  readonly anchorY: "bottom" | "center" | "top";
  readonly fieldA: AsciiFieldId;
  readonly fieldB: AsciiFieldId;
  readonly intensityScale: number;
  readonly maskMode: "aperture" | "horizon" | "manifesto" | "stream";
  readonly mirrorX: boolean;
  readonly morphSpeed: number;
  readonly startRowFraction: number;
  readonly toneMode:
    | "ads-gold-lavender"
    | "agents-lavender-blue"
    | "social-blue"
    | "tri-stream";
  readonly waveSpeed: number;
}

const VARIANT_PROFILES: Readonly<Record<AsciiFieldVariant, VariantProfile>> = {
  horizon: {
    anchorY: "bottom",
    fieldA: "converging-streams",
    fieldB: "analytics-terrain",
    intensityScale: 1,
    maskMode: "horizon",
    mirrorX: false,
    morphSpeed: 0.32,
    startRowFraction: 0.34,
    toneMode: "tri-stream",
    waveSpeed: 1,
  },
  "manifesto-wings": {
    anchorY: "center",
    fieldA: "orbital-wings",
    fieldB: "converging-streams",
    intensityScale: 0.56,
    maskMode: "manifesto",
    mirrorX: false,
    morphSpeed: 0.22,
    startRowFraction: 0.04,
    toneMode: "tri-stream",
    waveSpeed: 0.72,
  },
  "radar-wings": {
    anchorY: "center",
    fieldA: "orbital-wings",
    fieldB: "orbital-wings",
    intensityScale: 0.92,
    maskMode: "aperture",
    mirrorX: false,
    morphSpeed: 0,
    startRowFraction: 0,
    toneMode: "tri-stream",
    waveSpeed: 0.85,
  },
  "stream-ads": {
    anchorY: "top",
    fieldA: "diagonal-stream",
    fieldB: "analytics-terrain",
    intensityScale: 0.84,
    maskMode: "stream",
    mirrorX: true,
    morphSpeed: 0.26,
    startRowFraction: 0,
    toneMode: "ads-gold-lavender",
    waveSpeed: 0.9,
  },
  "stream-agents": {
    anchorY: "top",
    fieldA: "diagonal-stream",
    fieldB: "converging-streams",
    intensityScale: 0.86,
    maskMode: "stream",
    mirrorX: false,
    morphSpeed: 0.28,
    startRowFraction: 0,
    toneMode: "agents-lavender-blue",
    waveSpeed: 0.95,
  },
  "stream-social": {
    anchorY: "top",
    fieldA: "diagonal-stream",
    fieldB: "diagonal-stream",
    intensityScale: 0.84,
    maskMode: "stream",
    mirrorX: false,
    morphSpeed: 0,
    startRowFraction: 0,
    toneMode: "social-blue",
    waveSpeed: 0.9,
  },
  "subpage-horizon": {
    anchorY: "bottom",
    fieldA: "converging-streams",
    fieldB: "analytics-terrain",
    intensityScale: 0.44,
    maskMode: "horizon",
    mirrorX: false,
    morphSpeed: 0.24,
    startRowFraction: 0.56,
    toneMode: "tri-stream",
    waveSpeed: 0.78,
  },
};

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

interface AsciiCanvasHandle {
  readonly cleanup: () => void;
  readonly isConnected: () => boolean;
  readonly onReducedMotionChange: (reduced: boolean) => void;
  readonly onThemeChange: () => void;
  readonly syncPlayback: () => void;
}

interface RenderBuckets {
  readonly cells: readonly Int32Array[];
  readonly counts: Int32Array;
  readonly glyphs: readonly Uint8Array[];
}

interface FrameState {
  readonly convergedPhase: number;
  readonly elapsedSeconds: number;
  readonly isStatic: boolean;
  readonly morphWeight: number;
  readonly profile: VariantProfile;
  readonly sceneA: DecodedAsciiField;
  readonly sceneB: DecodedAsciiField;
}

interface PointerState {
  readonly energy: number;
  readonly x: number;
  readonly y: number;
}

interface BilinearSample {
  readonly level: number;
  readonly tone: number;
}

interface CellEvaluation {
  readonly bucket: number;
  readonly glyphCode: number;
}

const decodedCache = new Map<AsciiFieldId, DecodedAsciiField>();
const canvasCleanups = new WeakMap<HTMLCanvasElement, () => void>();
const activeCanvases = new Set<AsciiCanvasHandle>();

let globalController: AbortController | undefined;
let themeObserver: MutationObserver | undefined;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);

  return t * t * (3 - 2 * t);
};

const getReducedMotionQuery = (): MediaQueryList =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)");

const prefersReducedMotion = (): boolean => getReducedMotionQuery().matches;

const isDarkTheme = (): boolean =>
  document.documentElement.classList.contains("dark");

const getDecodedField = (id: AsciiFieldId): DecodedAsciiField => {
  const cached = decodedCache.get(id);

  if (cached !== undefined) {
    return cached;
  }

  const decoded = decodeAsciiField(id);

  decodedCache.set(id, decoded);

  return decoded;
};

const parseVariant = (raw: string | undefined): AsciiFieldVariant => {
  switch (raw) {
    case "horizon":
    case "manifesto-wings":
    case "radar-wings":
    case "stream-ads":
    case "stream-agents":
    case "stream-social":
    case "subpage-horizon": {
      return raw;
    }

    default: {
      return "horizon";
    }
  }
};

const createRenderBuckets = (): RenderBuckets => {
  const cells: Int32Array[] = [];
  const glyphs: Uint8Array[] = [];

  for (let index = 0; index < BUCKET_COUNT; index += 1) {
    cells.push(new Int32Array(ASCII_FIELD_CELLS));
    glyphs.push(new Uint8Array(ASCII_FIELD_CELLS));
  }

  return {
    cells,
    counts: new Int32Array(BUCKET_COUNT),
    glyphs,
  };
};

const computeMetrics = (
  width: number,
  height: number,
  dpr: number,
  anchorY: VariantProfile["anchorY"]
): CanvasMetrics => {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const gridAspect = ASCII_FIELD_COLS / (ASCII_FIELD_ROWS * CELL_ASPECT);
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

  const cellWidth = drawWidth / ASCII_FIELD_COLS;
  const cellHeight = drawHeight / ASCII_FIELD_ROWS;
  const offsetX = (safeWidth - drawWidth) * 0.5;

  let offsetY = safeHeight - drawHeight;

  if (anchorY === "top") {
    offsetY = 0;
  } else if (anchorY === "center") {
    offsetY = (safeHeight - drawHeight) * 0.5;
  }

  const fontSize = Math.max(9.5, Math.min(12.5, cellHeight * 0.8));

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
  scene: DecodedAsciiField,
  fx: number,
  fy: number
): BilinearSample => {
  const cx = clamp(fx, 0, ASCII_FIELD_COLS - 1.001);
  const cy = clamp(fy, 0, ASCII_FIELD_ROWS - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(ASCII_FIELD_COLS - 1, x0 + 1);
  const y1 = Math.min(ASCII_FIELD_ROWS - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const row0 = y0 * ASCII_FIELD_COLS;
  const row1 = y1 * ASCII_FIELD_COLS;
  const l00 = scene.levels[row0 + x0] ?? 0;
  const l10 = scene.levels[row0 + x1] ?? 0;
  const l01 = scene.levels[row1 + x0] ?? 0;
  const l11 = scene.levels[row1 + x1] ?? 0;

  const top = l00 + (l10 - l00) * tx;
  const bottom = l01 + (l11 - l01) * tx;
  const level = top + (bottom - top) * ty;

  const nearX = tx >= 0.5 ? x1 : x0;
  const nearY = ty >= 0.5 ? y1 : y0;
  const tone = scene.tones[nearY * ASCII_FIELD_COLS + nearX] ?? 0;

  return { level, tone };
};

const computeSpatialMask = (
  nx: number,
  ny: number,
  maskMode: VariantProfile["maskMode"]
): number => {
  if (maskMode === "horizon") {
    return smoothstep(0.36, 0.56, ny + Math.abs(nx - 0.5) * 0.28);
  }

  if (maskMode === "aperture") {
    // Keep the central 498px concentric radar aperture serene while wings glow crisply
    const radial = Math.hypot((nx - 0.5) / 0.24, (ny - 0.5) / 0.42);
    const centerCarve = smoothstep(0.74, 1.18, radial);
    const verticalFeather = smoothstep(0, 0.14, ny) * smoothstep(1, 0.78, ny);

    return centerCarve * verticalFeather;
  }

  if (maskMode === "manifesto") {
    // Whisper-quiet flanking presence leaving the centered 500px statement untouched
    const flank = smoothstep(0.24, 0.44, Math.abs(nx - 0.5));

    const verticalFeather =
      smoothstep(0.04, 0.24, ny) * smoothstep(0.96, 0.74, ny);

    return flank * verticalFeather;
  }

  // Stream mode behind flush feature windows: soft top/edge feather
  return smoothstep(1, 0.86, ny);
};

const computeTone = (
  nx: number,
  ny: number,
  sampledTone: number,
  level: number,
  toneMode: VariantProfile["toneMode"]
): number => {
  if (toneMode === "social-blue") {
    return level > 11.5 ? 0 : 1;
  }

  if (toneMode === "ads-gold-lavender") {
    if (level > 12.2) {
      return 0;
    }

    return nx + ny * 0.35 > 0.72 ? 3 : 2;
  }

  if (toneMode === "agents-lavender-blue") {
    if (level > 12.2) {
      return 0;
    }

    return nx * 0.8 + ny * 0.4 < 0.52 ? 1 : 2;
  }

  if (sampledTone > 0) {
    return sampledTone;
  }

  if (level < 3.5) {
    return 0;
  }

  if (nx < 0.36) {
    return 1;
  }

  if (nx > 0.64) {
    return 3;
  }

  return 2;
};

const computePulseBoost = (
  nx: number,
  ny: number,
  frame: FrameState
): number => {
  if (frame.isStatic) {
    return 0;
  }

  const { maskMode } = frame.profile;

  if (maskMode === "stream") {
    const diagPhase = frame.profile.mirrorX ? 1 - nx + ny * 0.5 : nx + ny * 0.5;
    const dist = Math.abs((diagPhase % 1.4) - frame.convergedPhase);

    return dist < 0.18 ? (1 - dist / 0.18) * 1.9 : 0;
  }

  // Symmetrical inward telemetry pulse: Social (left) + Analytics (right) -> Ads & Agents (center)
  const distFromEdge = nx < 0.5 ? nx * 2 : (1 - nx) * 2;
  const inwardDist = Math.abs(distFromEdge - frame.convergedPhase);
  const inwardBoost = inwardDist < 0.16 ? (1 - inwardDist / 0.16) * 2.1 : 0;

  const centerBreath =
    maskMode === "horizon"
      ? Math.exp(-(((nx - 0.5) / 0.18) ** 2)) *
        (0.5 + 0.5 * Math.sin(frame.elapsedSeconds * 1.4 - ny * 4)) *
        1.15
      : 0;

  return inwardBoost + centerBreath;
};

const evaluateCell = (
  col: number,
  row: number,
  nx: number,
  ny: number,
  frame: FrameState,
  metrics: CanvasMetrics,
  pointer: PointerState
): CellEvaluation | undefined => {
  const { profile } = frame;
  const t = frame.isStatic ? 0 : frame.elapsedSeconds * profile.waveSpeed;

  const waveX =
    Math.sin(ny * 4.4 - t * 0.52) * 2.1 + Math.cos(nx * 3.2 + t * 0.34) * 1.25;

  const waveY =
    Math.sin(nx * 4.8 - t * 0.66) * 0.92 + Math.cos(nx * 2.3 + t * 0.41) * 0.52;

  const sampleCol = profile.mirrorX ? ASCII_FIELD_COLS - 1 - col : col;
  const srcX = sampleCol + waveX;
  const srcY = row + waveY;

  const sampleA = sampleFieldBilinear(frame.sceneA, srcX, srcY);

  const sampleB =
    profile.morphSpeed > 0
      ? sampleFieldBilinear(frame.sceneB, srcX, srcY)
      : sampleA;

  const blendedLevel =
    sampleA.level * (1 - frame.morphWeight) + sampleB.level * frame.morphWeight;

  if (blendedLevel < 0.45) {
    return undefined;
  }

  const mask = computeSpatialMask(nx, ny, profile.maskMode);
  let effectiveLevel = blendedLevel * mask * profile.intensityScale;

  if (effectiveLevel < 0.45) {
    return undefined;
  }

  effectiveLevel +=
    computePulseBoost(nx, ny, frame) *
    profile.intensityScale *
    Math.min(1, effectiveLevel / 4.5);

  if (pointer.energy > 0.02) {
    const px = metrics.offsetX + (col + 0.5) * metrics.cellWidth;
    const py = metrics.offsetY + (row + 0.5) * metrics.cellHeight;
    const pDist = Math.hypot(px - pointer.x, py - pointer.y);

    if (pDist < 130) {
      effectiveLevel +=
        (1 - pDist / 130) * pointer.energy * 2.2 * profile.intensityScale;
    }
  }

  const clampedLevel = clamp(Math.round(effectiveLevel), 0, 15);

  if (clampedLevel <= 0) {
    return undefined;
  }

  const primaryTone = frame.morphWeight < 0.5 ? sampleA.tone : sampleB.tone;

  const tone = computeTone(
    nx,
    ny,
    primaryTone,
    effectiveLevel,
    profile.toneMode
  );

  const alphaTier = clamp(
    Math.floor((clampedLevel / 15.2) * ALPHA_TIERS),
    0,
    ALPHA_TIERS - 1
  );

  return {
    bucket: tone * ALPHA_TIERS + alphaTier,
    glyphCode: clampedLevel,
  };
};

const flushBuckets = (
  context: CanvasRenderingContext2D,
  buckets: RenderBuckets,
  metrics: CanvasMetrics,
  darkMode: boolean
): void => {
  const palette = darkMode ? DARK_PALETTE : LIGHT_PALETTE;
  const { cellHeight, cellWidth, offsetX, offsetY } = metrics;

  for (let bucket = 0; bucket < BUCKET_COUNT; bucket += 1) {
    const count = buckets.counts[bucket] ?? 0;

    if (count === 0) {
      continue;
    }

    const cellsArr = buckets.cells[bucket];
    const glyphsArr = buckets.glyphs[bucket];
    const color = palette[bucket];

    if (
      cellsArr === undefined ||
      glyphsArr === undefined ||
      color === undefined
    ) {
      continue;
    }

    context.fillStyle = color;

    for (let i = 0; i < count; i += 1) {
      const idx = cellsArr[i] ?? 0;
      const glyphCode = glyphsArr[i] ?? 0;
      const col = idx % ASCII_FIELD_COLS;
      const row = Math.floor(idx / ASCII_FIELD_COLS);
      const char = GLYPH_RAMP[glyphCode] ?? "·";

      context.fillText(
        char,
        offsetX + (col + 0.5) * cellWidth,
        offsetY + (row + 0.5) * cellHeight
      );
    }
  }
};

const syncAllPlayback = (): void => {
  for (const handle of activeCanvases) {
    if (!handle.isConnected()) {
      handle.cleanup();
      continue;
    }

    handle.syncPlayback();
  }
};

const notifyThemeChange = (): void => {
  for (const handle of activeCanvases) {
    if (!handle.isConnected()) {
      handle.cleanup();
      continue;
    }

    handle.onThemeChange();
  }
};

const handleReducedMotionChange = (event: MediaQueryListEvent): void => {
  for (const handle of activeCanvases) {
    if (!handle.isConnected()) {
      handle.cleanup();
      continue;
    }

    handle.onReducedMotionChange(event.matches);
  }
};

const maybeTeardownGlobalListeners = (): void => {
  if (activeCanvases.size > 0) {
    return;
  }

  if (globalController !== undefined) {
    globalController.abort();
    globalController = undefined;
  }

  if (themeObserver !== undefined) {
    themeObserver.disconnect();
    themeObserver = undefined;
  }
};

const destroyPealAsciiFields = (): void => {
  for (const handle of activeCanvases) {
    handle.cleanup();
  }

  maybeTeardownGlobalListeners();
};

const ensureGlobalListeners = (): void => {
  if (globalController !== undefined) {
    return;
  }

  const controller = new AbortController();
  const { signal } = controller;

  globalController = controller;

  document.addEventListener("visibilitychange", syncAllPlayback, { signal });

  getReducedMotionQuery().addEventListener(
    "change",
    handleReducedMotionChange,
    { signal }
  );

  globalThis.addEventListener("pagehide", destroyPealAsciiFields, { signal });
  document.addEventListener("astro:before-swap", destroyPealAsciiFields, {
    signal,
  });

  themeObserver = new MutationObserver(notifyThemeChange);
  themeObserver.observe(document.documentElement, {
    attributeFilter: ["class"],
    attributes: true,
  });
};

const wireAsciiCanvas = (
  canvas: HTMLCanvasElement
): (() => void) | undefined => {
  if (canvasCleanups.has(canvas)) {
    return undefined;
  }

  const context = canvas.getContext("2d", { alpha: true });

  if (context === null) {
    return undefined;
  }

  const { asciiField } = canvas.dataset;
  const variant = parseVariant(asciiField);
  const profile = VARIANT_PROFILES[variant];
  const sceneA = getDecodedField(profile.fieldA);
  const sceneB = getDecodedField(profile.fieldB);
  const buckets = createRenderBuckets();
  const controller = new AbortController();
  const { signal } = controller;
  const hostSection = canvas.parentElement ?? canvas;

  let cleanedUp = false;
  let isVisible = false;
  let rafId: number | undefined;
  let startTimeMs: number | undefined;
  let lastRenderMs = 0;
  let darkMode = isDarkTheme();

  let metrics = computeMetrics(
    canvas.clientWidth || 1180,
    canvas.clientHeight || 500,
    Math.min(globalThis.devicePixelRatio || 1, 2),
    profile.anchorY
  );

  let pointerActive = false;
  let pointerX = -999;
  let pointerY = -999;
  let pointerEnergy = 0;

  const applyCanvasSize = (): void => {
    const rect = canvas.getBoundingClientRect();

    if (rect.width < 1 || rect.height < 1) {
      return;
    }

    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);

    metrics = computeMetrics(rect.width, rect.height, dpr, profile.anchorY);

    const backingWidth = Math.max(1, Math.round(metrics.width * dpr));
    const backingHeight = Math.max(1, Math.round(metrics.height * dpr));

    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `500 ${metrics.fontSize.toFixed(1)}px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
  };

  const renderFrame = (elapsedSeconds: number, isStatic: boolean): void => {
    const { cellHeight, cellWidth, height, offsetX, offsetY, width } = metrics;

    context.clearRect(0, 0, width, height);

    const targetEnergy = pointerActive && !isStatic ? 1 : 0;

    pointerEnergy += (targetEnergy - pointerEnergy) * 0.12;

    const pointer: PointerState = {
      energy: pointerEnergy,
      x: pointerX,
      y: pointerY,
    };

    const morphWeight =
      isStatic || profile.morphSpeed <= 0
        ? 0
        : 0.5 - 0.5 * Math.cos(elapsedSeconds * profile.morphSpeed);

    const frame: FrameState = {
      convergedPhase: isStatic
        ? -1
        : (elapsedSeconds * 0.22 * profile.waveSpeed) % 1.35,
      elapsedSeconds,
      isStatic,
      morphWeight,
      profile,
      sceneA,
      sceneB,
    };

    const startCol = Math.max(0, Math.floor(-offsetX / cellWidth) - 1);

    const endCol = Math.min(
      ASCII_FIELD_COLS - 1,
      Math.ceil((width - offsetX) / cellWidth) + 1
    );

    const startRow = Math.max(
      Math.floor(ASCII_FIELD_ROWS * profile.startRowFraction),
      Math.floor(-offsetY / cellHeight) - 1
    );

    const endRow = Math.min(
      ASCII_FIELD_ROWS - 1,
      Math.ceil((height - offsetY) / cellHeight) + 1
    );

    buckets.counts.fill(0);

    for (let row = startRow; row <= endRow; row += 1) {
      const ny = row / (ASCII_FIELD_ROWS - 1);
      const rowOffset = row * ASCII_FIELD_COLS;

      for (let col = startCol; col <= endCol; col += 1) {
        const nx = col / (ASCII_FIELD_COLS - 1);

        const evaluated = evaluateCell(
          col,
          row,
          nx,
          ny,
          frame,
          metrics,
          pointer
        );

        if (evaluated === undefined) {
          continue;
        }

        const count = buckets.counts[evaluated.bucket] ?? 0;
        const cellsArr = buckets.cells[evaluated.bucket];
        const glyphsArr = buckets.glyphs[evaluated.bucket];

        if (cellsArr !== undefined && glyphsArr !== undefined) {
          cellsArr[count] = rowOffset + col;
          glyphsArr[count] = evaluated.glyphCode;
          buckets.counts[evaluated.bucket] = count + 1;
        }
      }
    }

    flushBuckets(context, buckets, metrics, darkMode);
  };

  const stopLoop = (): void => {
    if (rafId !== undefined) {
      globalThis.cancelAnimationFrame(rafId);
      rafId = undefined;
    }
  };

  const tick = (nowMs: number): void => {
    rafId = undefined;

    if (cleanedUp || document.hidden || !isVisible || prefersReducedMotion()) {
      return;
    }

    startTimeMs ??= nowMs;

    if (nowMs - lastRenderMs >= TARGET_FRAME_INTERVAL_MS) {
      lastRenderMs = nowMs;
      renderFrame((nowMs - startTimeMs) / 1000, false);
    }

    rafId = globalThis.requestAnimationFrame(tick);
  };

  const startLoop = (): void => {
    if (cleanedUp || document.hidden || !isVisible) {
      return;
    }

    if (prefersReducedMotion()) {
      stopLoop();
      renderFrame(0, true);

      return;
    }

    rafId ??= globalThis.requestAnimationFrame(tick);
  };

  const resizeObserver = new ResizeObserver(() => {
    if (cleanedUp) {
      return;
    }

    applyCanvasSize();

    if (prefersReducedMotion() || isVisible) {
      renderFrame(
        startTimeMs === undefined ? 0 : (lastRenderMs - startTimeMs) / 1000,
        prefersReducedMotion()
      );
    }
  });

  resizeObserver.observe(hostSection);

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      const [entry] = entries;

      if (entry === undefined) {
        return;
      }

      isVisible = entry.isIntersecting;

      if (isVisible) {
        applyCanvasSize();
        startLoop();
      } else {
        stopLoop();
      }
    },
    { threshold: 0.01 }
  );

  intersectionObserver.observe(hostSection);

  hostSection.addEventListener(
    "pointermove",
    (event) => {
      if (!(event instanceof PointerEvent) || event.pointerType === "touch") {
        return;
      }

      const rect = canvas.getBoundingClientRect();

      pointerX = event.clientX - rect.left;
      pointerY = event.clientY - rect.top;
      pointerActive = true;
    },
    { passive: true, signal }
  );

  hostSection.addEventListener(
    "pointerleave",
    () => {
      pointerActive = false;
    },
    { passive: true, signal }
  );

  const handle: AsciiCanvasHandle = {
    cleanup: () => {
      if (cleanedUp) {
        return;
      }

      cleanedUp = true;
      stopLoop();
      controller.abort();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      activeCanvases.delete(handle);
      canvasCleanups.delete(canvas);
      maybeTeardownGlobalListeners();
    },
    isConnected: () => canvas.isConnected,
    onReducedMotionChange: (reduced: boolean) => {
      if (reduced) {
        stopLoop();
        renderFrame(0, true);

        return;
      }

      startLoop();
    },
    onThemeChange: () => {
      darkMode = isDarkTheme();

      if (prefersReducedMotion() || isVisible) {
        renderFrame(
          startTimeMs === undefined ? 0 : (lastRenderMs - startTimeMs) / 1000,
          prefersReducedMotion()
        );
      }
    },
    syncPlayback: () => {
      if (document.hidden || !isVisible || prefersReducedMotion()) {
        stopLoop();

        return;
      }

      startLoop();
    },
  };

  canvasCleanups.set(canvas, handle.cleanup);
  activeCanvases.add(handle);
  ensureGlobalListeners();

  applyCanvasSize();
  globalThis.requestAnimationFrame(() => {
    if (cleanedUp) {
      return;
    }

    const rect = hostSection.getBoundingClientRect();

    isVisible = rect.top < globalThis.innerHeight && rect.bottom > 0;
    renderFrame(0, prefersReducedMotion());

    if (isVisible) {
      startLoop();
    }
  });

  return handle.cleanup;
};

export const initPealAsciiFields = (
  root: ParentNode = document
): (() => void) => {
  const cleanups: (() => void)[] = [];

  for (const canvas of root.querySelectorAll<HTMLCanvasElement>(
    "canvas[data-ascii-field]"
  )) {
    const cleanup = wireAsciiCanvas(canvas);

    if (cleanup !== undefined) {
      cleanups.push(cleanup);
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
};
