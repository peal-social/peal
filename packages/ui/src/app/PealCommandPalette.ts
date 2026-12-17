import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Dialog, ListNavigation } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";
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

const CommandPaletteProps = Schema.Struct({
  itemIds: Schema.Array(Schema.String),
  query: Schema.String,
});

const CommandPaletteModel = Schema.Struct({
  activeId: Schema.NullOr(Schema.String),
  lastQuery: Schema.String,
});

const CommandPaletteMessage = UiSchema.TaggedEnum({
  Hovered: { id: Schema.String },
  Moved: { key: Schema.String },
  PressedEnter: {},
  PressedEscape: {},
});

const CommandPaletteEvents = UiSchema.TaggedEnum({
  Closed: {},
  Selected: { id: Schema.String },
});

const OptionRef = Html.ref("PealCommandPaletteOption", "button");

const resolveActiveId = (
  model: typeof CommandPaletteModel.Type,
  props: typeof CommandPaletteProps.Type,
): string | null => {
  if (
    model.lastQuery === props.query &&
    model.activeId !== null &&
    props.itemIds.includes(model.activeId)
  ) {
    return model.activeId;
  }

  return props.itemIds[0] ?? null;
};

const navigationKeys = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

const handlePaletteKeyDown = (event: Html.KeyPayload) => {
  if (event.composing || event.meta || event.ctrl || event.alt) {
    return undefined;
  }

  if (navigationKeys.has(event.key)) {
    return CommandPaletteMessage.Moved({ key: event.key });
  }

  if (event.key === "Enter") {
    return CommandPaletteMessage.PressedEnter();
  }

  if (event.key === "Escape") {
    return CommandPaletteMessage.PressedEscape();
  }

  return undefined;
};

const CommandPaletteNavigator = Html.component({
  events: CommandPaletteEvents,
  message: CommandPaletteMessage,
  model: CommandPaletteModel,
  name: "PealCommandPaletteNavigator",
  props: CommandPaletteProps,
  restore: false,
}).make({
  init: () => ({ activeId: null, lastQuery: "" }),
  parts: (p, model) => {
    const activeId = resolveActiveId(model, p.props);
    const listboxId = p.id("listbox");
    const optionIdOf = (id: string) => p.id("option", id);

    const container = p.part("div", (builder) =>
      builder.on("keydown", handlePaletteKeyDown, { preventDefault: true }),
    );

    const input = p.part("input", (builder) =>
      builder.attrs({
        "aria-activedescendant": activeId === null ? undefined : optionIdOf(activeId),
        "aria-autocomplete": "list",
        "aria-controls": listboxId,
        "aria-expanded": "true",
        role: "combobox",
      }),
    );

    const listbox = p.part("div", (builder) =>
      builder.attrs({
        "aria-label": "Commands",
        id: listboxId,
        role: "listbox",
      }),
    );

    const option = p.part("button", (builder, id: string) =>
      builder
        .ref(OptionRef.at(id))
        .attrs({
          "aria-selected": activeId === id ? "true" : "false",
          id: optionIdOf(id),
          role: "option",
          tabindex: "-1",
          type: "button",
        })
        .on("pointerenter", CommandPaletteMessage.Hovered({ id })),
    );

    return { activeId, container, input, listbox, option };
  },
  update: {
    Hovered: ($, { id }) => $.evolve({ activeId: id, lastQuery: $.props.query }),

    Moved: ($, { key }) => {
      const ids = $.props.itemIds;

      if (ids.length === 0) {
        return $.model;
      }

      const currentId = resolveActiveId($.model, $.props);
      const at = currentId === null ? -1 : ids.indexOf(currentId);
      const next = ListNavigation.target(key, {
        at,
        last: ids.length - 1,
        loop: "wrap",
        orientation: "vertical",
      });
      const targetId = next === undefined ? undefined : ids[next];

      return targetId === undefined
        ? $.model
        : $.evolve({ activeId: targetId, lastQuery: $.props.query }).run(
            HtmlCommand.ScrollIntoView.make({
              options: { block: "nearest" },
              ref: OptionRef.at(targetId),
            }).pipe(Command.asNoop),
          );
    },

    PressedEnter: ($) => {
      const currentId = resolveActiveId($.model, $.props);

      return currentId === null
        ? $.model
        : $.emit(CommandPaletteEvents.Selected({ id: currentId }));
    },

    PressedEscape: ($) => $.emit(CommandPaletteEvents.Closed()),
  },
});

/**
 * Keyboard-first Command Palette (`⌘K`) built on `effect/ui/kit`'s `Dialog` & `ListNavigation`.
 * Supports live search, grouped sections, ArrowUp/ArrowDown/Home/End selection, Enter execution,
 * Escape close, combobox/listbox ARIA semantics, and non-focusable backdrop dismissal.
 */
export const PealCommandPalette = <M>(h: Html.H<M>, options: PealCommandPaletteOptions<M>) => {
  if (!options.open) {
    return Dialog(h, {
      key: "peal-command-palette",
      onEmit: {
        RequestedClose: () => options.onClose,
        RequestedOpen: () => undefined,
        Settled: () => undefined,
      },
      props: {
        modal: true,
        open: false,
      },
      view: () => h.text(""),
    });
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

  const groupMap = new Map<string, PealCommandItem<M>[]>();
  for (const item of filtered) {
    const existing = groupMap.get(item.group);
    if (existing !== undefined) {
      existing.push(item);
    } else {
      groupMap.set(item.group, [item]);
    }
  }
  const grouped = Array.from(groupMap.entries(), ([group, members]) => ({ group, members }));
  const ordered = grouped.flatMap((section) => section.members);
  const itemById = new Map(ordered.map((item) => [item.id, item] as const));

  return Dialog(h, {
    key: "peal-command-palette",
    onEmit: {
      RequestedClose: () => options.onClose,
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    props: {
      modal: true,
      open: options.open,
    },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(
          h.div.class("fixed inset-0 z-50 bg-zinc-950/35 backdrop-blur-[2px] dark:bg-black/60"),
        ),
        dialog
          .viewport(
            h.div.class(
              "pointer-events-none fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]",
            ),
          )
          .children(
            dialog
              .popup(
                h.div
                  .attr("aria-label", "Command menu")
                  .class(
                    "pointer-events-auto relative w-full max-w-lg overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-2xl shadow-zinc-950/12 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:shadow-black/50",
                  ),
              )
              .children(
                CommandPaletteNavigator(h, {
                  key: "peal-command-palette-nav",
                  onEmit: {
                    Closed: () => options.onClose,
                    Selected: ({ id }) => itemById.get(id)?.onSelect,
                  },
                  props: {
                    itemIds: ordered.map((item) => item.id),
                    query: options.query,
                  },
                  view: (nav) =>
                    nav.container(h.div).children(
                      h.div
                        .class(
                          "flex items-center gap-2.5 border-b border-zinc-100 px-3.5 py-2.5 dark:border-zinc-800",
                        )
                        .children(
                          PealIcon(
                            h,
                            pealIcons.search,
                            "h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500",
                          ),
                          dialog
                            .initialFocus(
                              nav.input(
                                h.input
                                  .attrs({
                                    "aria-label": "Search commands and posts",
                                    "data-slot": "input",
                                    name: "command-search",
                                    placeholder: "Search pages, actions, or posts...",
                                    type: "search",
                                  })
                                  .class(
                                    "h-7 flex-1 bg-transparent text-[13px] text-zinc-950 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-50 dark:placeholder:text-zinc-500",
                                  ),
                              ),
                            )
                            .value(options.query)
                            .on("input", ({ value }) => options.onChangeQuery(value)),
                          PealKbd(h, { keys: "Esc" }),
                        ),
                      nav.listbox(h.div.class("max-h-80 overflow-y-auto p-1.5")).children(
                        ordered.length === 0 &&
                          h.p
                            .class("px-3 py-8 text-center text-xs text-zinc-500 dark:text-zinc-400")
                            .children("No matching commands."),
                        grouped.map(({ group, members }) =>
                          h.div
                            .key(`cmd-group-${group}`)
                            .class("py-1")
                            .children(
                              h.p
                                .class(
                                  "px-2.5 pb-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400",
                                )
                                .children(group),
                              h.div.class("space-y-0.5").children(
                                members.map((item) => {
                                  const isActive = nav.activeId === item.id;

                                  return nav
                                    .option(
                                      h.button
                                        .key(item.id)
                                        .class(
                                          cx(
                                            "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors focus-visible:outline-none cursor-pointer",
                                            isActive
                                              ? "bg-zinc-100 text-zinc-950 dark:bg-zinc-900 dark:text-zinc-50"
                                              : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-zinc-50",
                                          ),
                                        ),
                                      item.id,
                                    )
                                    .on("click", item.onSelect)
                                    .children(
                                      h.div
                                        .class("flex min-w-0 items-center gap-2")
                                        .children(
                                          h.span.class("truncate font-medium").children(item.label),
                                          item.meta !== undefined &&
                                            h.span
                                              .class(
                                                "truncate text-xs text-zinc-500 dark:text-zinc-400",
                                              )
                                              .children(item.meta),
                                        ),
                                      item.shortcut !== undefined &&
                                        PealKbd(h, { keys: item.shortcut }),
                                    );
                                }),
                              ),
                            ),
                        ),
                      ),
                      h.div
                        .class(
                          "flex items-center justify-between border-t border-zinc-100 bg-zinc-50/70 px-3.5 py-2 text-[11px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400",
                        )
                        .children(
                          h.div
                            .class("flex items-center gap-2.5")
                            .children(
                              h.span
                                .class("inline-flex items-center gap-1")
                                .children(PealKbd(h, { keys: "↑↓" }), "Navigate"),
                              h.span
                                .class("inline-flex items-center gap-1")
                                .children(PealKbd(h, { keys: "↵" }), "Select"),
                            ),
                          h.div
                            .class("flex items-center gap-2")
                            .children(
                              h.span
                                .class("inline-flex items-center gap-1")
                                .children(PealKbd(h, { keys: "⌘K" }), "Search"),
                              h.span
                                .class("inline-flex items-center gap-1")
                                .children(PealKbd(h, { keys: "C" }), "New post"),
                            ),
                        ),
                    ),
                }),
              ),
          ),
      ) ?? h.text(""),
  });
};
