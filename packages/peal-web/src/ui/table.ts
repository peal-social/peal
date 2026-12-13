import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

interface ClassOption {
  readonly class?: string | undefined;
}

export const TableContainer = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  h.div
    .attrs({
      tabindex: "0",
      role: options.label === undefined ? undefined : "region",
      "aria-label": options.label,
    })
    .class(
      cn(
        "relative w-full overflow-x-auto rounded-canvas border-[0.5px] border-hairline bg-canvas " +
          "focus-visible:outline-offset-[-1.5px]",
        options.class,
      ),
    );

export const Table = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.table.class(
    cn("w-full caption-bottom border-collapse text-[13px] text-ink-primary", options.class),
  );

export const TableHeader = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.thead.class(cn("[&_tr]:border-b-[0.5px] [&_tr]:border-hairline", options.class));

export const TableBody = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.tbody.class(cn("[&_tr:last-child]:border-0", options.class));

export const TableFooter = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.tfoot.class(
    cn(
      "border-t-[0.5px] border-hairline bg-surface-subtle font-medium text-ink-secondary",
      options.class,
    ),
  );

export const TableRow = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.tr.class(
    cn(
      "peal-motion-interactive border-b-[0.5px] border-hairline hover:bg-surface-subtle/70 " +
        "data-[selected]:bg-surface-active/70",
      options.class,
    ),
  );

export const TableHead = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & { readonly scope?: "col" | "row" | undefined } = {},
) =>
  h.th
    .attr("scope", options.scope ?? "col")
    .class(
      cn(
        "h-9 px-3 text-left align-middle text-[11px] font-medium whitespace-nowrap text-ink-tertiary",
        options.class,
      ),
    );

export const TableCell = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.td.class(cn("px-3 py-2 align-middle text-[13px] tabular-nums text-ink-primary", options.class));

export const TableCaption = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.caption.class(cn("mt-2 px-3 pb-2 text-left text-xs text-ink-tertiary", options.class));
