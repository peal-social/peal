import type { Html } from "effect/ui/html";
import { ArrowDown, ArrowUp } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import type { InsightsPivotResult, InsightsSortDir } from "./engine.ts";

export interface InsightsPivotTableOptions<Msg> {
  readonly pivot: InsightsPivotResult;
  readonly sortBy: string;
  readonly sortDir: InsightsSortDir;
  readonly hoveredSlice: string | null;
  readonly hoveredSegment: string | null;
  readonly selectedSlice: string | null;
  readonly selectedSegment: string | null;
  readonly compact?: boolean | undefined;
  readonly onSort: (column: string) => Msg;
  readonly onHover: (sliceKey: string | null, segmentKey: string | null) => Msg;
  readonly onSelect: (sliceKey: string, segmentKey: string | null) => Msg;
  readonly onClearSelection: Msg;
}

const renderSortHeaderButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly dotColor?: string | undefined;
    readonly column: string;
    readonly activeSort: string;
    readonly sortDir: InsightsSortDir;
    readonly align?: "left" | "right" | undefined;
    readonly onSort: Msg;
  },
) => {
  const active = options.activeSort === options.column;
  const right = options.align === "right";
  const arrow = options.sortDir === "asc" ? ArrowUp : ArrowDown;

  return h.button
    .attrs({
      type: "button",
      "aria-pressed": active ? "true" : "false",
    })
    .class(
      cn(
        "rounded-control inline-flex max-w-full cursor-pointer items-center gap-1.5 px-1 py-0.5 " +
          "hover:bg-surface-active/60 hover:text-ink-primary text-xs font-medium transition-colors duration-120",
        right && "flex-row-reverse",
        active ? "text-ink-primary" : "text-ink-tertiary",
      ),
    )
    .on("click", options.onSort)
    .children(
      options.dotColor !== undefined &&
        h.span
          .attr("aria-hidden", "true")
          .class("size-2 shrink-0 rounded-full")
          .style({ backgroundColor: options.dotColor }),
      h.span.class("truncate").children(options.label),
      active && icon(h, arrow, { class: "size-3 shrink-0 text-ink-secondary" }),
    );
};

/**
 * Synced analytical pivot table paired directly beneath `InsightsStackedChart`:
 * - Clickable sortable headers (`Slice`, `Measure`, and every segment/percentile column)
 * - Sticky top `"Across all ..."` summary row
 * - Bidirectional hover sync to the chart (hovering any row or cell cross-highlights the chart)
 * - Click any row or cell to isolate and drill down in the morphing right rail
 */
export const InsightsPivotTable = <Msg>(
  h: Html.H<Msg>,
  options: InsightsPivotTableOptions<Msg>,
) => {
  const { pivot, compact = false } = options;
  const showTotalCol = !pivot.isPercent || pivot.columns.length === 0;

  const surfaceBg = compact ? "bg-surface-subtle" : "bg-canvas";

  return TableContainer(h, {
    class: cn(
      "border-hairline min-h-0 flex-1 overflow-auto rounded-none border-0 border-t-[0.5px]",
      compact ? "bg-transparent" : "bg-canvas",
    ),
  })
    .on("pointerleave", options.onHover(null, null))
    .children(
      Table(h, { class: "w-full border-collapse text-xs" }).children(
        TableHeader(h).children(
          TableRow(h, {
            class: cn(
              "border-hairline border-b-[0.5px]",
              compact
                ? "bg-surface-subtle hover:bg-surface-subtle"
                : "bg-surface-subtle/50 hover:bg-surface-subtle/50",
            ),
          }).children(
            TableHead(h, {
              class: cn(
                "sticky left-0 z-10 h-9 text-left",
                compact
                  ? "bg-surface-subtle min-w-[128px] px-3.5"
                  : "bg-surface-subtle/90 min-w-[200px] px-5",
              ),
            }).children(
              renderSortHeaderButton(h, {
                label: pivot.sliceLabel,
                column: "slice",
                activeSort: options.sortBy,
                sortDir: options.sortDir,
                onSort: options.onSort("slice"),
              }),
            ),
            showTotalCol &&
              TableHead(h, {
                class: cn(
                  "border-hairline h-9 border-l-[0.5px] text-left",
                  compact ? "min-w-[82px] px-3" : "min-w-[116px] px-4",
                ),
              }).children(
                renderSortHeaderButton(h, {
                  label: pivot.measureLabel,
                  column: "total",
                  activeSort: options.sortBy,
                  sortDir: options.sortDir,
                  onSort: options.onSort("total"),
                }),
              ),
            ...pivot.columns.map((col) =>
              TableHead(h, {
                class: cn(
                  "border-hairline h-9 border-l-[0.5px] text-left",
                  compact ? "min-w-[78px] px-2.5" : "min-w-[110px] px-4",
                ),
              }).children(
                renderSortHeaderButton(h, {
                  label: col.label,
                  dotColor: col.color,
                  column: col.key,
                  activeSort: options.sortBy,
                  sortDir: options.sortDir,
                  onSort: options.onSort(col.key),
                }),
              ),
            ),
          ),
        ),
        TableBody(h).children(
          // Sticky aggregate summary row ("Across all platforms")
          TableRow(h, {
            class: cn(
              "border-hairline hover:bg-surface-active/50 h-[38px] cursor-pointer border-b-[0.5px] transition-colors duration-120",
              surfaceBg,
            ),
          })
            .on("pointerenter", options.onHover(null, null))
            .on("click", options.onClearSelection)
            .children(
              TableCell(h, {
                class: cn(
                  "text-ink-primary sticky left-0 z-10 font-medium",
                  surfaceBg,
                  compact ? "px-3.5 py-2" : "px-5 py-2",
                ),
              }).children(h.span.class("truncate").children(pivot.acrossAllLabel)),
              showTotalCol &&
                TableCell(h, {
                  class: cn(
                    "border-hairline text-ink-primary border-l-[0.5px] font-medium tabular-nums",
                    compact ? "px-3 py-2" : "px-4 py-2",
                  ),
                }).children(pivot.heroFormatted),
              ...pivot.columns.map((col) =>
                TableCell(h, {
                  class: cn(
                    "border-hairline text-ink-tertiary border-l-[0.5px] tabular-nums",
                    compact ? "px-2.5 py-2" : "px-4 py-2",
                  ),
                }).children(col.formattedTotal),
              ),
            ),
          // Slice rows with interactive segment cells
          ...pivot.rows.map((row) => {
            const rowSelected =
              options.selectedSlice === row.key && options.selectedSegment === null;
            const rowHovered = options.hoveredSlice === row.key;
            let rowStateClass = "hover:bg-surface-active/40";
            let stickyStateClass = surfaceBg;
            if (rowSelected) {
              rowStateClass = "bg-brand-soft/25";
              stickyStateClass = "bg-brand-soft/25";
            } else if (rowHovered) {
              rowStateClass = "bg-surface-active/50";
              stickyStateClass = "bg-surface-active";
            }
            return TableRow(h, {
              class: cn(
                "border-hairline h-[38px] border-b-[0.5px] transition-colors duration-120",
                rowStateClass,
              ),
            }).children(
              TableCell(h, {
                class: cn(
                  "sticky left-0 z-10 cursor-pointer transition-colors duration-120",
                  stickyStateClass,
                  compact ? "px-3.5 py-2" : "px-5 py-2",
                ),
              })
                .on("pointerenter", options.onHover(row.key, null))
                .on("click", options.onSelect(row.key, null))
                .children(
                  h.button
                    .attrs({
                      type: "button",
                      "aria-pressed": rowSelected ? "true" : "false",
                    })
                    .class(
                      "inline-flex w-full cursor-pointer items-center gap-2 text-left " +
                        "text-xs font-medium text-ink-primary",
                    )
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .class("size-2 shrink-0 rounded-full")
                        .style({ backgroundColor: row.color }),
                      h.span.class("truncate").children(row.label),
                    ),
                ),
              showTotalCol &&
                TableCell(h, {
                  class: cn(
                    "border-hairline text-ink-primary cursor-pointer border-l-[0.5px] font-medium tabular-nums",
                    rowSelected && "ring-brand ring-1 ring-inset",
                    compact ? "px-3 py-2" : "px-4 py-2",
                  ),
                })
                  .on("pointerenter", options.onHover(row.key, null))
                  .on("click", options.onSelect(row.key, null))
                  .children(row.formattedTotal),
              ...pivot.columns.map((col) => {
                const cell = row.cells[col.key];
                const cellKey = pivot.isPercent ? null : col.key;
                const cellSelected =
                  options.selectedSlice === row.key &&
                  options.selectedSegment !== null &&
                  options.selectedSegment === col.key;
                const cellHovered =
                  options.hoveredSlice === row.key && options.hoveredSegment === col.key;
                const isZero = cell === undefined || cell.value === null || cell.value === 0;
                let cellStateClass =
                  "text-ink-secondary hover:bg-surface-active/70 hover:text-ink-primary";
                if (cellSelected) {
                  cellStateClass =
                    "bg-brand-soft/35 text-ink-primary ring-brand font-medium ring-1 ring-inset";
                } else if (cellHovered) {
                  cellStateClass = "bg-surface-active/80 text-ink-primary font-medium";
                } else if (isZero) {
                  cellStateClass = "text-ink-quaternary hover:bg-surface-active/60";
                }
                return TableCell(h, {
                  class: cn(
                    "border-hairline cursor-pointer border-l-[0.5px] tabular-nums transition-colors duration-120",
                    cellStateClass,
                    compact ? "px-2.5 py-2" : "px-4 py-2",
                  ),
                })
                  .on("pointerenter", options.onHover(row.key, col.key))
                  .on("click", options.onSelect(row.key, cellKey))
                  .children(cell?.formatted ?? "—");
              }),
            );
          }),
        ),
      ),
    );
};
