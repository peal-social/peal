import type { Html } from "effect/ui/html";
import { PealKbd } from "./PealKbd.ts";

export interface PealCommandItem<M> {
  readonly group: string;
  readonly id: string;
  readonly keywords?: string;
  readonly label: string;
  readonly meta?: string;
  readonly onSelect: M;
  readonly shortcut?: string;
}

export interface PealCommandPaletteOptions<M> {
  readonly items: readonly PealCommandItem<M>[];
  readonly onChangeQuery: (query: string) => M;
  readonly onClose: M;
  readonly open: boolean;
  readonly query: string;
}

/**
 * Keyboard-first Command Palette (`⌘K`) with live search, grouped sections, and shortcut hints.
 * Pure Effect UI with live filtering, grouped sections, backdrop blur, and zero external libs.
 */
export const PealCommandPalette = <M>(h: Html.H<M>, options: PealCommandPaletteOptions<M>) => {
  if (!options.open) {
    return null;
  }

  const trimmed = options.query.trim().toLowerCase();
  const filtered =
    trimmed.length === 0
      ? options.items
      : options.items.filter((item) => {
          const haystack =
            `${item.label} ${item.group} ${item.meta ?? ""} ${item.keywords ?? ""}`.toLowerCase();

          return haystack.includes(trimmed);
        });

  const groupNames = [...new Set(filtered.map((item) => item.group))];

  return h.div
    .attrs({ "aria-label": "Command menu", "aria-modal": "true", role: "dialog" })
    .class("fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]")
    .children(
      h.button
        .attrs({ "aria-label": "Close command menu", type: "button" })
        .class("fixed inset-0 bg-zinc-950/35 backdrop-blur-[2px] dark:bg-black/60")
        .on("click", options.onClose),
      h.div
        .class(
          "relative z-10 w-full max-w-lg overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-2xl shadow-zinc-950/12 dark:border-zinc-800 dark:bg-zinc-950 dark:shadow-black/50",
        )
        .children(
          h.div
            .class(
              "flex items-center gap-2.5 border-b border-zinc-100 px-3.5 py-2.5 dark:border-zinc-800",
            )
            .children(
              h.svg
                .class("h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500")
                .attrs({
                  "aria-hidden": "true",
                  fill: "none",
                  stroke: "currentColor",
                  "stroke-linecap": "round",
                  "stroke-linejoin": "round",
                  "stroke-width": "1.75",
                  viewBox: "0 0 20 20",
                })
                .children(
                  h.path.attr("d", "M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zm7.5 13L13 13"),
                ),
              h.input
                .attrs({
                  "aria-label": "Search commands and posts",
                  autofocus: "true",
                  placeholder: "Search pages, actions, or posts...",
                  type: "search",
                })
                .class(
                  "h-7 flex-1 bg-transparent text-[13px] text-zinc-950 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-50 dark:placeholder:text-zinc-500",
                )
                .value(options.query)
                .on("input", ({ value }) => options.onChangeQuery(value)),
              PealKbd(h, { keys: "Esc" }),
            ),
          h.div.class("max-h-80 overflow-y-auto p-1.5").children(
            filtered.length === 0 &&
              h.p
                .class("px-3 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400")
                .children("No matching commands."),
            groupNames.map((group) => {
              const members = filtered.filter((item) => item.group === group);

              return h.div
                .key(`cmd-group-${group}`)
                .class("py-1")
                .children(
                  h.p
                    .class("px-2.5 pb-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400")
                    .children(group),
                  h.div.class("space-y-0.5").children(
                    members.map((item) =>
                      h.button
                        .key(item.id)
                        .attrs({ type: "button" })
                        .class(
                          "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 focus-visible:bg-zinc-100 focus-visible:text-zinc-950 focus-visible:outline-none dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-zinc-50 dark:focus-visible:bg-zinc-900 dark:focus-visible:text-zinc-50 cursor-pointer",
                        )
                        .on("click", item.onSelect)
                        .children(
                          h.div
                            .class("flex min-w-0 items-center gap-2")
                            .children(
                              h.span.class("truncate font-medium").children(item.label),
                              item.meta !== undefined &&
                                h.span
                                  .class("truncate text-xs text-zinc-500 dark:text-zinc-400")
                                  .children(item.meta),
                            ),
                          item.shortcut !== undefined && PealKbd(h, { keys: item.shortcut }),
                        ),
                    ),
                  ),
                );
            }),
          ),
          h.div
            .class(
              "flex items-center justify-between border-t border-zinc-100 bg-zinc-50/70 px-3.5 py-2 text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400",
            )
            .children(
              h.span.children("Navigate with shortcuts"),
              h.div
                .class("flex items-center gap-2")
                .children(
                  h.span
                    .class("inline-flex items-center gap-1")
                    .children(PealKbd(h, { keys: "⌘K" }), "Search"),
                  h.span
                    .class("inline-flex items-center gap-1")
                    .children(PealKbd(h, { keys: "⌘B" }), "Sidebar"),
                ),
            ),
        ),
    );
};
