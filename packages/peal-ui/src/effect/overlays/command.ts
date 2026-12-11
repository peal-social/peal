import type { Html } from "effect/ui/html";
import { Combobox, Dialog } from "effect/ui/kit";
import { ChevronRight, Search } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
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

// DESIGN.md, Command palette: a sub-page's scope chip, a 22px pill of mini
// text at weight 500 on the --control-pressed fill.
const scopeChipClass =
  "inline-flex h-5.5 shrink-0 items-center rounded-full bg-control-pressed px-1.5 text-ui-xs font-medium text-foreground";

/**
 * Keyboard-first command palette built on `effect/ui/kit` `Dialog` + inline
 * `Combobox` (`inline: true`, `autoHighlight: true`, `loopFocus: true`,
 * `filter: "none"`).
 *
 * Focus stays inside the search `<input>` while ArrowDown/ArrowUp move the
 * highlighted option via `aria-activedescendant`, Enter executes the active
 * command, Backspace on an empty query pops a nested sub-page, and Escape
 * dismisses the dialog via the shared `Dismissal` stack.
 *
 * It is `720px` wide and at most `450px` tall, its top edge `13vh` down; it
 * appears and leaves with no animation and paints no backdrop (DESIGN.md,
 * Command palette).
 *
 * `onSettled` hears the kit's `Settled` event: `false` once the palette has
 * closed, its popup is gone and focus is back where it was before it opened,
 * so another overlay opened then gives focus back there too.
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
    /** What the scope chip does when pressed, read after its name ("Back to all commands"). */
    readonly scopeBackLabel?: string;
    readonly onClose: () => Msg;
    readonly onSettled?: (open: boolean) => Msg;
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
    onEmit: (event) =>
      event._tag === "RequestedClose"
        ? options.onClose()
        : event._tag === "Settled"
          ? options.onSettled?.(event.open)
          : undefined,
    props: { open: options.open },
    view: (dialog) =>
      dialog.portal(h.div.attr("data-slot", "dialog-portal"))?.children(
        // The palette paints no backdrop: the transparent layer still keeps
        // the page behind it inert and closes the palette when pressed.
        dialog.backdrop(
          h.div.attr("data-slot", "command-backdrop").class("fixed inset-0 z-50 bg-transparent"),
        ),
        dialog
          .viewport(
            h.div
              .attr("data-slot", "command-viewport")
              .class("fixed inset-0 z-50 flex items-start justify-center px-3 pt-4 pb-4 sm:px-4"),
          )
          .children(
            dialog
              .popup(
                h.div
                  .attr("data-slot", "command")
                  .class(
                    "rounded-overlay border-hairline bg-popover text-popover-foreground shadow-dialog flex w-full max-w-(--command-palette-width) flex-col overflow-hidden border outline-none",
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
                    h.div.class("flex min-h-0 flex-1 flex-col").children(
                      h.div.class("hairline-b flex shrink-0 flex-col p-1.5").children(
                        // A sub-page names itself in a scope chip above the
                        // input; pressing it goes back to the root page.
                        activeSubpage !== null &&
                          h.div.class("flex px-1.5 pt-1.5").children(
                            options.onPopSubpage === undefined
                              ? h.span
                                  .attr("data-slot", "command-scope")
                                  .class(scopeChipClass)
                                  .children(activeSubpage.title)
                              : h.button
                                  .attrs({
                                    ...(options.scopeBackLabel === undefined
                                      ? {}
                                      : { "aria-describedby": `${options.key}-scope-back` }),
                                    "data-slot": "command-back",
                                    type: "button",
                                  })
                                  .class(cx(scopeChipClass, "cursor-pointer"))
                                  .on("click", () => options.onPopSubpage?.())
                                  .children(activeSubpage.title),
                            options.onPopSubpage !== undefined &&
                              options.scopeBackLabel !== undefined &&
                              h.span
                                .attrs({ hidden: "", id: `${options.key}-scope-back` })
                                .children(options.scopeBackLabel),
                          ),
                        // Above the chip's coarse-pointer hit area, which
                        // would otherwise reach into the input.
                        h.div
                          .class("relative z-1 flex h-10 w-full min-w-0 items-center gap-2 px-3")
                          .children(
                            activeSubpage === null &&
                              icon(h, Search, "size-4 shrink-0 text-ink-tertiary"),
                            dialog.initialFocus(
                              combobox.input(
                                h.input
                                  .attrs({
                                    "aria-label": options.title ?? "Command menu",
                                    "data-slot": "command-input",
                                    placeholder: options.placeholder ?? "Type a command or search…",
                                  })
                                  .class(
                                    "h-10 w-full border-0 bg-transparent py-2.75 text-ui font-[400] text-foreground placeholder:text-ink-tertiary outline-none",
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
                            uiKbd(h, "Esc", "hidden sm:inline-flex"),
                          ),
                      ),
                      combobox
                        .list(
                          h.div
                            .attrs({
                              "aria-label": options.title ?? "Commands",
                              "data-slot": "command-list",
                            })
                            .class("min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5"),
                        )
                        .children(
                          filtered.length === 0 &&
                            combobox
                              .empty(
                                h.div
                                  .attr("data-slot", "command-empty")
                                  .class(
                                    "px-3 py-8 text-center text-ui text-ink-tertiary empty:hidden",
                                  ),
                              )
                              .children(options.emptyText ?? "No results found."),
                          ...combobox.groups.map((group) => {
                            const groupName = group.key ?? "";

                            return combobox
                              .group({
                                element: h.div
                                  .attr("data-slot", "command-group")
                                  .class("flex flex-col"),
                                group: groupName,
                              })
                              .children(
                                // A group named as the sub-page it is on
                                // (Help on the Help page) keeps its name for
                                // assistive tech but shows no heading.
                                group.key !== undefined &&
                                  combobox
                                    .groupLabel({
                                      element: h.div
                                        .attr("data-slot", "command-group-label")
                                        .class(
                                          group.key === activeSubpage?.title
                                            ? "sr-only"
                                            : "flex h-7.5 items-center px-3 text-ui-xs font-medium text-ink-tertiary",
                                        ),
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
                                          "overlay-row flex h-(--command-palette-row-height) w-full cursor-pointer items-center justify-between gap-2 px-3 text-left text-ui font-normal text-ink-muted outline-none select-none [--overlay-row-inset:2px_0] data-[highlighted]:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
                                        ),
                                      value: entry.value,
                                    })
                                    .children(
                                      h.span
                                        .class("flex min-w-0 items-center gap-2")
                                        .children(
                                          meta?.icon !== undefined &&
                                            icon(h, meta.icon, "size-4 shrink-0 text-ink-tertiary"),
                                          h.span.class("truncate").children(entry.label),
                                        ),
                                      h.span
                                        .class("flex shrink-0 items-center gap-1.5")
                                        .children(
                                          meta?.shortcut !== undefined &&
                                            meta.shortcut.length > 0 &&
                                            uiKbdSequence(
                                              h,
                                              meta.shortcut,
                                              "hidden sm:inline-flex",
                                            ),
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
