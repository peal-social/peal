import type { Html } from "effect/ui/html";
import { Input, VirtualList } from "effect/ui/kit";
import { Search } from "lucide";

import { cx } from "./cx";
import { icon } from "./icon";

export interface EmojiEntry {
  readonly emoji: string;
  readonly label: string;
  readonly keywords?: readonly string[];
}

const COLUMNS = 8;

const chunkRows = <T>(
  items: readonly T[],
  size: number
): readonly (readonly T[])[] => {
  const rows: T[][] = [];

  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }

  return rows;
};

/**
 * Zero-React emoji picker built directly on `effect/ui/kit` (`Input` +
 * `VirtualList`) so large `emojibase-data` sets scroll smoothly without
 * pulling `frimousse` or React.
 */
export const uiEmojiPicker = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly query: string;
    readonly entries: readonly EmojiEntry[];
    readonly placeholder?: string;
    readonly emptyText?: string;
    readonly onQueryChange: (query: string) => Msg;
    readonly onPick: (emoji: string) => Msg;
    readonly className?: string;
  }
) => {
  const needle = options.query.trim().toLowerCase();

  const filtered =
    needle === ""
      ? options.entries
      : options.entries.filter(
          (entry) =>
            entry.label.toLowerCase().includes(needle) ||
            (entry.keywords?.some((kw) => kw.toLowerCase().includes(needle)) ??
              false)
        );

  const rows = chunkRows(filtered, COLUMNS);

  return h.div
    .attr("data-slot", "emoji-picker")
    .class(
      cx(
        "border-hairline-strong bg-popover text-popover-foreground shadow-overlay flex w-72 flex-col overflow-hidden rounded-lg border",
        options.className
      )
    )
    .children(
      h.div
        .class("border-border flex items-center gap-2 border-b px-2.5")
        .children(
          icon(h, Search, "size-3.5 text-muted-foreground"),
          Input(h, {
            onUpdate: ({ value }) => options.onQueryChange(value),
            props: { value: options.query },
          })
            .attrs({
              "aria-label": options.placeholder ?? "Search emoji",
              placeholder: options.placeholder ?? "Search emoji…",
            })
            .class(
              "h-8.5 w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
            )
        ),
      rows.length === 0
        ? h.p
            .class("px-3 py-8 text-center text-xs text-muted-foreground")
            .children(options.emptyText ?? "No emoji found.")
        : VirtualList(h, {
            key: `${options.key}-list`,
            props: {
              count: rows.length,
              itemSize: 34,
            },
            view: (list) =>
              list
                .viewport(
                  h.div
                    .attr("data-slot", "emoji-picker-viewport")
                    .class("h-56 overflow-y-auto p-1.5")
                )
                .children(
                  list.list(h.div.class("flex flex-col")).children(
                    ...list.items.map((index) => {
                      const row = rows[index] ?? [];

                      return list
                        .item({
                          element: h.div
                            .key(String(index))
                            .class("grid grid-cols-8 gap-0.5"),
                          index,
                        })
                        .children(
                          ...row.map((entry) =>
                            h.button
                              .key(entry.emoji)
                              .attrs({
                                "aria-label": entry.label,
                                title: entry.label,
                                type: "button",
                              })
                              .class(
                                "hover:bg-accent focus-visible:ring-ring inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-base transition-colors outline-none focus-visible:ring-2"
                              )
                              .on("click", () => options.onPick(entry.emoji))
                              .children(entry.emoji)
                          )
                        );
                    })
                  )
                ),
          })
    );
};
