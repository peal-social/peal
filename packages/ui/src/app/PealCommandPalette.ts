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
        dialog.backdrop(h.div.class("motion-backdrop fixed inset-0 z-50 bg-ui-bg-overlay")),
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
                    "motion-dialog pointer-events-auto relative flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-ui-border-base bg-ui-bg-base shadow-elevation-modal outline-hidden",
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
                          "flex shrink-0 items-center gap-2.5 border-b border-ui-border-base px-4 py-3",
                        )
                        .children(
                          pealIcon(h, pealIcons.search, "h-4 w-4 shrink-0 text-ui-fg-muted"),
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
                                    "w-full bg-transparent txt-compact-medium text-ui-fg-base placeholder:text-ui-fg-muted outline-none",
                                  ),
                              ),
                            )
                            .value(options.query)
                            .on("input", ({ value }) => options.onChangeQuery(value)),
                          pealKbd(h, { keys: "esc" }),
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
                            .class("px-3 py-10 text-center txt-small text-ui-fg-muted")
                            .children("No matching commands."),
                        grouped.map(({ group, members }) =>
                          h.div
                            .key(`cmd-group-${group}`)
                            .class("py-1")
                            .children(
                              h.p
                                .class("px-2.5 pt-2 pb-1 txt-compact-xsmall-plus text-ui-fg-muted")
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
                                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left txt-compact-small transition-fg pointer-coarse:min-h-11 outline-hidden",
                                            isActive
                                              ? "bg-ui-bg-base-hover text-ui-fg-base"
                                              : "text-ui-fg-subtle hover:bg-ui-bg-subtle",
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
                                              .class("truncate txt-compact-xsmall text-ui-fg-muted")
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
                      h.div
                        .class(
                          "flex shrink-0 items-center justify-between gap-3 border-t border-ui-border-base bg-ui-bg-field px-4 py-2 txt-compact-xsmall text-ui-fg-muted max-sm:hidden pointer-coarse:hidden",
                        )
                        .children(
                          h.div
                            .class("flex items-center gap-3")
                            .children(
                              h.span
                                .class("inline-flex items-center gap-1.5")
                                .children(pealKbd(h, { keys: "↑↓" }), "Navigate"),
                              h.span
                                .class("inline-flex items-center gap-1.5")
                                .children(pealKbd(h, { keys: "↵" }), "Open"),
                            ),
                          h.span
                            .class("inline-flex items-center gap-1.5")
                            .children(pealKbd(h, { keys: "esc" }), "Close"),
                        ),
                    ),
                }),
              ),
          ),
      ) ?? h.text(""),
  });
};
