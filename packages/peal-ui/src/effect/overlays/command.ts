import type { Html } from "effect/ui/html";
import { Combobox, Dialog } from "effect/ui/kit";
import { ArrowLeft, ChevronRight, Search } from "lucide";
import type { IconNode } from "lucide";
import { icon } from "../icon";
import { uiKbd, uiKbdSequence } from "../primitives";

export interface CommandItem {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly keywords?: string;
  readonly shortcut?: readonly string[];
  readonly icon?: IconNode;
  readonly hasSubpage?: boolean;
  readonly disabled?: boolean;
}

export interface CommandSubpage {
  readonly id: string;
  readonly title: string;
}

/**
 * Keyboard-first command palette built on `effect/ui/kit` `Dialog` + inline
 * `Combobox` (`inline: true`, `autoHighlight: true`, `loopFocus: true`,
 * `filter: "none"`).
 *
 * Focus stays inside the search `<input>` while ArrowDown/ArrowUp move the
 * highlighted option via `aria-activedescendant`, Enter executes the active
 * command, Backspace on an empty query pops a nested sub-page, and Escape
 * dismisses the dialog via the shared `Dismissal` stack.
 */
export const uiCommand = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly query: string;
    readonly placeholder?: string;
    readonly emptyText?: string;
    readonly title?: string;
    readonly items: readonly CommandItem[];
    readonly subpage?: CommandSubpage | null;
    readonly onQueryChange: (query: string) => Msg;
    readonly onSelect: (id: string) => Msg;
    readonly onPopSubpage?: () => Msg;
    readonly onClose: () => Msg;
  },
) => {
  const normalized = options.query.trim().toLowerCase();

  const filtered =
    normalized === ""
      ? options.items
      : options.items.filter((item) =>
          `${item.label} ${item.group} ${item.keywords ?? ""}`.toLowerCase().includes(normalized),
        );

  const byId = new Map<string, CommandItem>(options.items.map((item) => [item.id, item]));

  const toComboboxItem = (item: CommandItem) => ({
    ...(item.disabled !== undefined ? { disabled: item.disabled } : {}),
    group: item.group,
    label: item.label,
    value: item.id,
  });

  const comboboxItems = options.items.map(toComboboxItem);
  const filteredComboboxItems = filtered.map(toComboboxItem);
  const activeSubpage = options.subpage ?? null;

  return Dialog(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onClose() : undefined),
    props: { open: options.open },
    view: (dialog) =>
      dialog.portal(h.div.attr("data-slot", "dialog-portal"))?.children(
        dialog.backdrop(
          h.div
            .attr("data-slot", "command-backdrop")
            .class(
              "fixed inset-0 z-50 bg-black/45 backdrop-blur-xs transition-opacity duration-100 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
            ),
        ),
        dialog
          .viewport(
            h.div
              .attr("data-slot", "command-viewport")
              .class("fixed inset-0 z-50 flex items-start justify-center px-4 pt-24"),
          )
          .children(
            dialog
              .popup(
                h.div
                  .attr("data-slot", "command")
                  .class(
                    "overlay-motion border-hairline-strong bg-popover text-popover-foreground shadow-dialog flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border outline-none",
                  ),
              )
              .children(
                dialog.title(h.h2.class("sr-only")).children(options.title ?? "Command menu"),
                Combobox(h, {
                  key: `${options.key}-combobox`,
                  onEmit: (event) => {
                    if (
                      event._tag === "RequestedInputValue" &&
                      (event.reason === "input-change" ||
                        event.reason === "input-clear" ||
                        event.reason === "clear-press")
                    ) {
                      return options.onQueryChange(event.inputValue);
                    }

                    if (event._tag === "Picked" && typeof event.value === "string") {
                      return options.onSelect(event.value);
                    }

                    if (event._tag === "RequestedClose" && event.reason === "escape-key") {
                      return options.onClose();
                    }

                    return undefined;
                  },
                  props: {
                    autoHighlight: true,
                    filter: "none",
                    filteredItems: filteredComboboxItems,
                    inline: true,
                    inputValue: options.query,
                    items: comboboxItems,
                    loopFocus: true,
                    open: options.open,
                    value: null,
                  },
                  view: (combobox) =>
                    h.div.class("flex flex-col").children(
                      h.div
                        .class("border-border flex h-11 items-center gap-2 border-b px-3.5")
                        .children(
                          activeSubpage !== null && options.onPopSubpage !== undefined
                            ? h.button
                                .attrs({
                                  "aria-label": activeSubpage.title,
                                  "data-slot": "command-back",
                                  type: "button",
                                })
                                .class(
                                  "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-surface-2 px-1.5 text-xs font-medium text-ink-muted hover:bg-surface-3 hover:text-foreground",
                                )
                                .on("click", () => options.onPopSubpage?.())
                                .children(icon(h, ArrowLeft, "size-3"), activeSubpage.title)
                            : icon(h, Search, "size-4 shrink-0 text-ink-tertiary"),
                          dialog.initialFocus(
                            combobox.input(
                              h.input
                                .attrs({
                                  "aria-label": options.title ?? "Command menu",
                                  "data-slot": "command-input",
                                  placeholder: options.placeholder ?? "Type a command or search…",
                                })
                                .class(
                                  "h-11 w-full bg-transparent text-[13px] text-foreground placeholder:text-ink-tertiary outline-none",
                                )
                                .on("keydown", (event) => {
                                  if (
                                    event.key === "Backspace" &&
                                    options.query === "" &&
                                    activeSubpage !== null &&
                                    options.onPopSubpage !== undefined
                                  ) {
                                    return options.onPopSubpage();
                                  }

                                  return undefined;
                                }),
                            ),
                          ),
                          uiKbd(h, "Esc"),
                        ),
                      combobox
                        .list(
                          h.div
                            .attrs({
                              "aria-label": options.title ?? "Commands",
                              "data-slot": "command-list",
                            })
                            .class("max-h-96 overflow-y-auto p-1.5"),
                        )
                        .children(
                          filtered.length === 0 &&
                            combobox
                              .empty(
                                h.div
                                  .attr("data-slot", "command-empty")
                                  .class(
                                    "px-3 py-8 text-center text-[13px] text-ink-tertiary empty:hidden",
                                  ),
                              )
                              .children(options.emptyText ?? "No results found."),
                          ...combobox.groups.map((group) => {
                            const groupName = group.key ?? "";

                            return combobox
                              .group({
                                element: h.div
                                  .attr("data-slot", "command-group")
                                  .class("flex flex-col gap-0.5 py-1"),
                                group: groupName,
                              })
                              .children(
                                group.key !== undefined &&
                                  combobox
                                    .groupLabel({
                                      element: h.div
                                        .attr("data-slot", "command-group-label")
                                        .class("px-2.5 py-1 text-xs font-medium text-ink-tertiary"),
                                      group: groupName,
                                    })
                                    .children(group.key),
                                ...group.items.map((entry) => {
                                  const meta = byId.get(entry.value);

                                  return combobox
                                    .item({
                                      element: h.div
                                        .attr("data-slot", "command-item")
                                        .class(
                                          "flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 text-left text-[13px] text-ink-muted outline-none select-none data-[highlighted]:bg-foreground/8 data-[highlighted]:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
                                        ),
                                      value: entry.value,
                                    })
                                    .children(
                                      h.span
                                        .class("flex min-w-0 items-center gap-2")
                                        .children(
                                          meta?.icon !== undefined &&
                                            icon(
                                              h,
                                              meta.icon,
                                              "size-3.5 shrink-0 text-ink-tertiary",
                                            ),
                                          h.span.class("truncate").children(entry.label),
                                        ),
                                      h.span
                                        .class("flex shrink-0 items-center gap-1.5")
                                        .children(
                                          meta?.shortcut !== undefined &&
                                            meta.shortcut.length > 0 &&
                                            uiKbdSequence(h, meta.shortcut),
                                          meta?.hasSubpage === true &&
                                            icon(h, ChevronRight, "size-3.5 text-ink-tertiary"),
                                        ),
                                    );
                                }),
                              );
                          }),
                        ),
                    ),
                }),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
};
