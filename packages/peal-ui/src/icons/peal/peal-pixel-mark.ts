import type { Html } from "effect/ui/html";
import { cx } from "../../effect/cx.ts";
import { PEAL_MARK_FACETS } from "./peal-mark.ts";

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
