/**
 * What the ASCII light-fields on the site and on the app's sign-in screen share: reading an encoded
 * grid, sampling it, and drawing its glyphs grouped by colour. Each keeps its own art and motion.
 */

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** From blank to dense. A cell's level, 0 to 15, picks the glyph. */
const GLYPH_RAMP = " ·.:;-~==++***##";

/** Brightness (0 to 15) and colour (0 to 3) of every cell, row by row. */
export interface AsciiGrid {
  readonly levels: Uint8Array;
  readonly tones: Uint8Array;
}

interface AsciiGridSize {
  readonly cols: number;
  readonly rows: number;
}

/** Where the grid sits on its canvas, in CSS pixels. */
export interface AsciiCanvasMetrics {
  readonly cellHeight: number;
  readonly cellWidth: number;
  readonly dpr: number;
  readonly fontSize: number;
  readonly height: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
}

/** The part of a canvas this uses, so tests can pass a stand-in. */
type GlyphContext = Pick<CanvasRenderingContext2D, "fillStyle" | "fillText">;

/** The cells to draw, one list per colour, so the canvas changes colour as little as possible. */
export interface GlyphBuckets {
  readonly cells: readonly Int32Array[];
  readonly counts: Int32Array;
  readonly glyphs: readonly Uint8Array[];
}

interface AsciiSample {
  readonly level: number;
  readonly tone: number;
}

export const clamp = (
  value: number,
  { max, min }: { readonly max: number; readonly min: number },
): number => Math.max(min, Math.min(max, value));

export const smoothstep = (
  value: number,
  { end, start }: { readonly end: number; readonly start: number },
): number => {
  const progress = clamp((value - start) / (end - start), { max: 1, min: 0 });

  return progress * progress * (3 - 2 * progress);
};

/** Reads `!<base 36 length>.`, a run of empty cells. `null` when it has no end. */
const readEmptyRun = (
  encoded: string,
  cursor: number,
): { readonly length: number; readonly nextCursor: number } | null => {
  const end = encoded.indexOf(".", cursor + 1);
  if (end === -1) {
    return null;
  }

  const length = Number.parseInt(encoded.slice(cursor + 1, end), 36);

  return { length: length > 0 ? length : 0, nextCursor: end + 1 };
};

/** Decodes a grid: one base64 character per cell, with runs of empty cells shortened. */
export const decodeAsciiGrid = (encoded: string, totalCells: number): AsciiGrid => {
  const levels = new Uint8Array(totalCells);
  const tones = new Uint8Array(totalCells);
  let cursor = 0;
  let cell = 0;

  while (cursor < encoded.length && cell < totalCells) {
    if (encoded[cursor] === "!") {
      const run = readEmptyRun(encoded, cursor);
      if (run === null) {
        break;
      }

      cell += run.length;
      cursor = run.nextCursor;
      continue;
    }

    const packed = Math.max(0, BASE64_ALPHABET.indexOf(encoded[cursor] ?? ""));
    levels[cell] = packed % 16;
    tones[cell] = Math.floor(packed / 16) % 4;
    cell += 1;
    cursor += 1;
  }

  return { levels, tones };
};

/** The brightness between four cells, and the colour of the nearest one. */
export const sampleAsciiGrid = (
  grid: AsciiGrid,
  { cols, rows }: AsciiGridSize,
  x: number,
  y: number,
): AsciiSample => {
  const cx = clamp(x, { max: cols - 1.001, min: 0 });
  const cy = clamp(y, { max: rows - 1.001, min: 0 });
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const levelAt = (col: number, row: number): number => grid.levels[row * cols + col] ?? 0;
  const top = levelAt(x0, y0) + (levelAt(x1, y0) - levelAt(x0, y0)) * tx;
  const bottom = levelAt(x0, y1) + (levelAt(x1, y1) - levelAt(x0, y1)) * tx;
  const nearest = (ty >= 0.5 ? y1 : y0) * cols + (tx >= 0.5 ? x1 : x0);

  return { level: top + (bottom - top) * ty, tone: grid.tones[nearest] ?? 0 };
};

/** Fits the grid to the canvas so it covers it, keeping the cells' proportions. */
export const coverCanvas = (
  { cols, rows }: AsciiGridSize,
  {
    cellAspect,
    height,
    width,
  }: { readonly cellAspect: number; readonly height: number; readonly width: number },
): { readonly drawHeight: number; readonly drawWidth: number } => {
  const gridAspect = cols / (rows * cellAspect);

  return width / height < gridAspect
    ? { drawHeight: height, drawWidth: height * gridAspect }
    : { drawHeight: width / gridAspect, drawWidth: width };
};

export const createGlyphBuckets = (bucketCount: number, totalCells: number): GlyphBuckets => ({
  cells: Array.from({ length: bucketCount }, () => new Int32Array(totalCells)),
  counts: new Int32Array(bucketCount),
  glyphs: Array.from({ length: bucketCount }, () => new Uint8Array(totalCells)),
});

export const addGlyph = (
  buckets: GlyphBuckets,
  {
    bucket,
    cell,
    level,
  }: { readonly bucket: number; readonly cell: number; readonly level: number },
): void => {
  const count = buckets.counts[bucket] ?? 0;
  const cells = buckets.cells.at(bucket);
  const glyphs = buckets.glyphs.at(bucket);

  if (cells !== undefined && glyphs !== undefined) {
    cells[count] = cell;
    glyphs[count] = level;
    buckets.counts[bucket] = count + 1;
  }
};

const drawBucket = (
  context: GlyphContext,
  cells: Int32Array,
  glyphs: Uint8Array,
  cols: number,
  metrics: AsciiCanvasMetrics,
): void => {
  for (const [index, cell] of cells.entries()) {
    context.fillText(
      GLYPH_RAMP[glyphs[index] ?? 0] ?? "·",
      metrics.offsetX + ((cell % cols) + 0.5) * metrics.cellWidth,
      metrics.offsetY + (Math.floor(cell / cols) + 0.5) * metrics.cellHeight,
    );
  }
};

/** Draws every bucket in its colour from `palette`. */
export const drawGlyphBuckets = (
  context: GlyphContext,
  buckets: GlyphBuckets,
  palette: readonly string[],
  cols: number,
  metrics: AsciiCanvasMetrics,
): void => {
  for (const [bucket, color] of palette.entries()) {
    const count = buckets.counts[bucket] ?? 0;
    const cells = buckets.cells.at(bucket);
    const glyphs = buckets.glyphs.at(bucket);

    if (count > 0 && cells !== undefined && glyphs !== undefined) {
      context.fillStyle = color;
      drawBucket(context, cells.subarray(0, count), glyphs, cols, metrics);
    }
  }
};
