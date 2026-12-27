import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Dialog, ListNavigation } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";
import { pealKbd } from "./PealKbd.ts";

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
const MAX_ITEMS_PER_GROUP = 50;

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

const arrowNavigationKeys = new Set(["ArrowDown", "ArrowUp"]);
const boundaryNavigationKeys = new Set(["Home", "End"]);

const isPaletteMoveKey = (key: string, allowHomeEnd: boolean): boolean =>
  arrowNavigationKeys.has(key) || (allowHomeEnd && boundaryNavigationKeys.has(key));

const hasCommandModifier = (event: Html.KeyPayload): boolean =>
  event.composing || event.meta || event.ctrl || event.alt;

const handlePaletteKeyDown = (event: Html.KeyPayload, allowHomeEnd: boolean) => {
  if (hasCommandModifier(event)) {
    return undefined;
  }

  if (isPaletteMoveKey(event.key, allowHomeEnd)) {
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
  parts: (builders, model) => {
    const activeId = resolveActiveId(model, builders.props);
    const listboxId = builders.id("listbox");
    const optionIdOf = (id: string) => builders.id("option", id);

    const allowHomeEnd = builders.props.query.length === 0;

    const container = builders.part("div", (builder) =>
      builder.on("keydown", (event) => handlePaletteKeyDown(event, allowHomeEnd), {
        preventDefault: true,
      }),
    );

    const input = builders.part("input", (builder) =>
      builder.attrs({
        "aria-activedescendant": activeId === null ? undefined : optionIdOf(activeId),
        "aria-autocomplete": "list",
        "aria-controls": listboxId,
        "aria-expanded": "true",
        role: "combobox",
      }),
    );

    const listbox = builders.part("div", (builder) =>
      builder.attrs({
        "aria-label": "Commands",
        id: listboxId,
        role: "listbox",
      }),
    );

    const option = builders.part("button", (builder, id: string) =>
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

interface GroupedCommandItems<M> {
  readonly grouped: readonly {
    readonly group: string;
    readonly members: readonly PealCommandItem<M>[];
  }[];
  readonly itemById: ReadonlyMap<string, PealCommandItem<M>>;
  readonly itemIds: readonly string[];
}

/** 0 when the name starts with the query, 1 when it contains it, 2 for a keyword, null for no match. */
const rankCommandItem = <M>(item: PealCommandItem<M>, query: string): number | null => {
  const label = item.label.toLowerCase();
  if (label.startsWith(query)) {
    return 0;
  }

  if (label.includes(query)) {
    return 1;
  }

  return `${item.group} ${item.meta ?? ""} ${item.keywords ?? ""}`.toLowerCase().includes(query)
    ? 2
    : null;
};

/** What matches, best first. Without a query everything matches, in the order it was given. */
const rankCommandItems = <M>(
  items: readonly PealCommandItem<M>[],
  query: string,
): readonly PealCommandItem<M>[] =>
  items
    .flatMap((item) => {
      const rank = rankCommandItem(item, query);
      return rank === null ? [] : [{ item, rank }];
    })
    .toSorted((left, right) => left.rank - right.rank)
    .map(({ item }) => item);

const groupFilteredCommandItems = <M>(
  items: readonly PealCommandItem<M>[],
  rawQuery: string,
): GroupedCommandItems<M> => {
  const query = rawQuery.trim().toLowerCase();
  const groupMap = new Map<string, PealCommandItem<M>[]>();

  for (const item of rankCommandItems(items, query)) {
    const existing = groupMap.get(item.group);
    if (existing !== undefined && existing.length >= MAX_ITEMS_PER_GROUP) {
      continue;
    }

    if (existing !== undefined) {
      existing.push(item);
    } else {
      groupMap.set(item.group, [item]);
    }
  }

  const grouped = Array.from(groupMap.entries(), ([group, members]) => ({ group, members }));
  const itemIds: string[] = [];
  const itemById = new Map<string, PealCommandItem<M>>();
  for (const section of grouped) {
    for (const item of section.members) {
      itemIds.push(item.id);
      itemById.set(item.id, item);
    }
  }

  return { grouped, itemById, itemIds };
};

/**
 * Keyboard-first Command Palette (`⌘K`) built on `effect/ui/kit`'s `Dialog` & `ListNavigation`.
 * Supports live search, grouped sections, ArrowUp/ArrowDown/Home/End selection, Enter execution,
 * Escape close, combobox/listbox ARIA semantics, and non-focusable backdrop dismissal.
 */
export const pealCommandPalette = <M>(h: Html.H<M>, options: PealCommandPaletteOptions<M>) => {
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

  const { grouped, itemById, itemIds } = groupFilteredCommandItems(options.items, options.query);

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
        dialog.backdrop(h.div.class("fixed inset-0 z-50 bg-black/50")),
        dialog
          .viewport(
            h.div.class(
              "pointer-events-none fixed inset-0 z-50 flex items-start justify-center px-4 pt-4 pb-4 sm:pt-[15vh] sm:pb-6",
            ),
          )
          .children(
            dialog
              .popup(
                h.div
                  .attrs({
                    "aria-label": "Command menu",
                    "data-viewport-cap": "palette-panel",
                  })
                  .class(
                    "pointer-events-auto relative flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl focus:outline-none dark:border-obsidian-700 dark:bg-obsidian-900",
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
                    itemIds,
                    query: options.query,
                  },
                  view: (nav) =>
                    nav.container(h.div.class("flex min-h-0 flex-1 flex-col")).children(
                      h.div
                        .class(
                          "flex shrink-0 items-center gap-3 border-b border-gray-200 px-4 py-3.5 dark:border-obsidian-800",
                        )
                        .children(
                          pealIcon(
                            h,
                            pealIcons.search,
                            "h-4.5 w-4.5 shrink-0 text-gray-500 dark:text-obsidian-400",
                          ),
                          dialog
                            .initialFocus(
                              nav.input(
                                h.input
                                  .attrs({
                                    "aria-label": "Search commands and posts",
                                    "data-slot": "input",
                                    name: "command-search",
                                    placeholder: "Search pages, actions, or posts…",
                                    type: "search",
                                  })
                                  .class(
                                    "h-7 flex-1 bg-transparent text-sm text-gray-950 placeholder:text-gray-500 focus:outline-none dark:text-white dark:placeholder:text-obsidian-400",
                                  ),
                              ),
                            )
                            .value(options.query)
                            .on("input", ({ value }) => options.onChangeQuery(value)),
                          pealKbd(h, {
                            className: "max-sm:hidden pointer-coarse:hidden",
                            keys: "Esc",
                          }),
                        ),
                      h.span
                        .attr("role", "status")
                        .class("sr-only")
                        .children(
                          itemIds.length === 0
                            ? "No matching commands."
                            : `${String(itemIds.length)} ${itemIds.length === 1 ? "command" : "commands"} available.`,
                        ),
                      nav.listbox(h.div.class("min-h-0 flex-1 overflow-y-auto p-2")).children(
                        itemIds.length === 0 &&
                          h.p
                            .class(
                              "px-3 py-10 text-center text-sm text-gray-500 dark:text-obsidian-400",
                            )
                            .children("No matching commands."),
                        grouped.map(({ group, members }) =>
                          h.div
                            .key(`cmd-group-${group}`)
                            .class("px-1 py-1.5")
                            .children(
                              h.p
                                .class(
                                  "px-3 pb-1.5 text-xs font-medium text-gray-500 dark:text-obsidian-400",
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
                                            "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none cursor-pointer",
                                            isActive
                                              ? "bg-gray-100 text-black dark:bg-obsidian-800 dark:text-white"
                                              : "text-gray-700 hover:bg-gray-50 hover:text-black dark:text-obsidian-200 dark:hover:bg-obsidian-800 dark:hover:text-white",
                                          ),
                                        ),
                                      item.id,
                                    )
                                    .on("click", item.onSelect)
                                    .children(
                                      h.div
                                        .class("flex min-w-0 items-center gap-2.5")
                                        .children(
                                          h.span.class("truncate").children(item.label),
                                          item.meta !== undefined &&
                                            h.span
                                              .class(
                                                "truncate text-xs text-gray-500 dark:text-obsidian-400",
                                              )
                                              .children(item.meta),
                                        ),
                                      item.shortcut !== undefined &&
                                        pealKbd(h, { keys: item.shortcut }),
                                    );
                                }),
                              ),
                            ),
                        ),
                      ),
                    ),
                }),
              ),
          ),
      ) ?? h.text(""),
  });
};
