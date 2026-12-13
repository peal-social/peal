import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ChevronDown, Command as CommandIcon, Plus, X } from "lucide";
import type { ItemGroup } from "#collection/model";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";
import { Checkbox, CheckboxRoot } from "#ui/checkbox";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuPositioner,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "#ui/context-menu";
import {
  VirtualList,
  VirtualListContent,
  VirtualListItem,
  VirtualListViewport,
} from "#ui/virtual-list";

/** First (or adjacent collapsed) group header slot: `36px` bar + `2px` bottom gap. */
export const FIRST_GROUP_HEADER_HEIGHT = 38;
/** Subsequent group header slot following an item row: `2px` top gap + `36px` bar + `2px` bottom gap. */
export const GROUP_HEADER_HEIGHT = 40;
export const ITEM_ROW_HEIGHT = 44;

export type FlatCollectionRow<T> =
  | {
      readonly _tag: "GroupHeader";
      readonly group: ItemGroup<T>;
      readonly collapsed: boolean;
    }
  | {
      readonly _tag: "Item";
      readonly id: string;
      readonly groupId: string;
      readonly item: T;
    };

export interface FlattenedCollection<T> {
  readonly rows: ReadonlyArray<FlatCollectionRow<T>>;
  readonly keys: ReadonlyArray<string>;
  readonly sizes: ReadonlyArray<number>;
  readonly visibleItemIds: ReadonlyArray<string>;
}

/**
 * Flattens grouped items into fixed-height virtual list rows, respecting
 * collapsed groups and computing the exact ordered `visibleItemIds` used for
 * keyboard navigation (`j`/`k`) and bulk selection pruning.
 */
export const flattenGroupedRows = <T>(
  groups: ReadonlyArray<ItemGroup<T>>,
  collapsedGroups: ReadonlyArray<string>,
  getId: (item: T) => string,
): FlattenedCollection<T> => {
  const collapsedSet = new Set(collapsedGroups);
  const rows: Array<FlatCollectionRow<T>> = [];
  const keys: Array<string> = [];
  const sizes: Array<number> = [];
  const visibleItemIds: Array<string> = [];

  for (const group of groups) {
    const showHeader = group.id !== "__all__";
    const collapsed = showHeader && collapsedSet.has(group.id);
    if (showHeader) {
      const prevRow = rows[rows.length - 1];
      const needsTopGap = prevRow !== undefined && prevRow._tag === "Item";
      rows.push({ _tag: "GroupHeader", group, collapsed });
      keys.push(`group:${group.id}`);
      sizes.push(needsTopGap ? GROUP_HEADER_HEIGHT : FIRST_GROUP_HEADER_HEIGHT);
    }
    if (!collapsed) {
      for (const item of group.items) {
        const id = getId(item);
        rows.push({ _tag: "Item", id, groupId: group.id, item });
        keys.push(`item:${id}`);
        sizes.push(ITEM_ROW_HEIGHT);
        visibleItemIds.push(id);
      }
    }
  }

  return { rows, keys, sizes, visibleItemIds };
};

/**
 * Pure helper computing the next active item ID for `j`/`k` navigation across
 * visible (non-collapsed) rows.
 */
export const stepActiveItemId = (
  visibleIds: ReadonlyArray<string>,
  currentId: string | null,
  delta: 1 | -1,
): string | null => {
  if (visibleIds.length === 0) {
    return null;
  }
  if (currentId === null) {
    return delta > 0 ? visibleIds[0]! : visibleIds[visibleIds.length - 1]!;
  }
  const index = visibleIds.indexOf(currentId);
  if (index === -1) {
    return delta > 0 ? visibleIds[0]! : visibleIds[visibleIds.length - 1]!;
  }
  const nextIndex = Math.max(0, Math.min(visibleIds.length - 1, index + delta));
  return visibleIds[nextIndex]!;
};

const ContextActionSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  destructive: Schema.optionalKey(Schema.Boolean),
  separatorBefore: Schema.optionalKey(Schema.Boolean),
});

export type ContextAction = typeof ContextActionSchema.Type;

const RowContextMenuProps = Schema.Struct({
  actions: Schema.Array(ContextActionSchema),
});

const RowContextMenuMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  Picked: { value: Schema.String },
});

const RowContextMenuEvents = UiSchema.TaggedEnum({
  Picked: { value: Schema.String },
});

/**
 * Reusable row-level `ContextMenu` (right-click & `Shift+F10`) built on
 * `#ui/context-menu` and `#ui/menu`.
 */
export const RowContextMenu = Html.component({
  name: "RowContextMenu",
  props: RowContextMenuProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: RowContextMenuMsg,
  events: RowContextMenuEvents,
  slots: ["trigger"],
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => $.evolve({ open }),

    Picked: ($, { value }) =>
      $.evolve({ open: false }).emit(RowContextMenuEvents.Picked({ value })),
  },
  view: (h, model) =>
    ContextMenu(h, {
      key: "row-context-menu",
      props: {
        open: model.open,
        items: h.props.actions.map((action) => ({
          value: action.value,
          label: action.label,
        })),
      },
      onEmit: {
        Highlighted: () => undefined,
        RequestedOpen: () => RowContextMenuMsg.SetOpen({ open: true }),
        RequestedClose: () => RowContextMenuMsg.SetOpen({ open: false }),
        Picked: ({ value }) => RowContextMenuMsg.Picked({ value }),
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div.class("min-w-0 w-full").children(
          ContextMenuTrigger(h, menu, { class: "w-full" })
            .attr("tabindex", "-1")
            .children(h.slots.trigger),
          menu.mounted &&
            ContextMenuPositioner(h, menu).children(
              ContextMenuPopup(h, menu).children(
                ...h.props.actions.flatMap((action) => [
                  action.separatorBefore === true ? ContextMenuSeparator(h, menu) : undefined,
                  ContextMenuItem(h, menu, {
                    value: action.value,
                    variant: action.destructive === true ? "destructive" : "default",
                  }).children(action.label),
                ]),
              ),
            ),
        ),
    }),
});

const rowBgClass = (selected: boolean, active: boolean): string => {
  if (selected) return "bg-brand-soft";
  if (active) return "bg-surface-active/65";
  return "hover:bg-surface-active/55";
};

const rowRadiusClass = (
  selected: boolean,
  prevSelected: boolean,
  nextSelected: boolean,
): string => {
  if (!selected) {
    return "rounded-control";
  }
  if (prevSelected && nextSelected) {
    return "rounded-none";
  }
  if (prevSelected) {
    return "rounded-t-none rounded-b-control";
  }
  if (nextSelected) {
    return "rounded-t-control rounded-b-none";
  }
  return "rounded-control";
};

export interface RenderRowState {
  readonly id: string;
  readonly active: boolean;
  readonly selected: boolean;
}

export interface CollectionListOptions<T, Msg> {
  readonly key: string;
  readonly flattened: FlattenedCollection<T>;
  readonly activeId: string | null;
  readonly selectedIds: ReadonlyArray<string>;
  readonly scrollSeq?: number | undefined;
  readonly listLabel: string;
  readonly getRowLabel: (item: T) => string;
  readonly renderRow: (h: Html.H<Msg>, item: T, state: RenderRowState) => View.Content<Msg>;
  readonly onToggleGroup: (groupId: string) => Msg;
  readonly onQuickAddInGroup?: ((groupId: string) => Msg) | undefined;
  readonly onActivateRow: (id: string) => Msg;
  readonly onToggleSelectRow?: ((id: string) => Msg) | undefined;
  readonly onSelectRowRange?: ((id: string) => Msg) | undefined;
  readonly contextActions?: ReadonlyArray<ContextAction> | undefined;
  readonly onContextAction?: ((id: string, action: string) => Msg) | undefined;
  readonly footer?: View.Content<Msg> | undefined;
}

/**
 * Dense grouped virtualized list built on `#ui/virtual-list`:
 * - Inset collapsible group headers (`mx-2`, `h-9`, `rounded-control`, `bg-surface-subtle`)
 * - Inset `44px` rows (`mx-2`, `rounded-control`) with sibling Checkbox + Row button
 *   (valid non-nested interactive HTML, zero event-bubbling collisions)
 * - Optional right-click / Shift+F10 `ContextMenu` per row
 */
export const CollectionList = <T, Msg>(h: Html.H<Msg>, options: CollectionListOptions<T, Msg>) => {
  const { flattened, activeId, selectedIds } = options;
  const selectedSet = new Set(selectedIds);
  const anySelected = selectedSet.size > 0;
  const scrollTo =
    activeId !== null && options.scrollSeq !== undefined && options.scrollSeq > 0
      ? {
          target: { _tag: "Key" as const, key: `item:${activeId}` },
          align: "nearest" as const,
          id: options.scrollSeq,
        }
      : undefined;

  return VirtualList(h, {
    key: options.key,
    props: {
      keys: [...flattened.keys],
      sizes: [...flattened.sizes],
      itemSize: ITEM_ROW_HEIGHT,
      initialCount: 25,
      measure: false,
      overscan: 6,
      ...(scrollTo === undefined ? {} : { scrollTo }),
    },
    view: (vl) =>
      VirtualListViewport(h, vl, {
        class:
          "min-h-0 flex-1 pt-0 pb-[calc(5.5rem+env(safe-area-inset-bottom))] outline-none tablet:pb-16",
      }).children(
        VirtualListContent(h, vl, { class: "flex flex-col" })
          .attr("aria-label", options.listLabel)
          .children(
            ...vl.items.map((index) => {
              const entry = flattened.rows[index];
              if (entry === undefined) {
                return undefined;
              }

              if (entry._tag === "GroupHeader") {
                const { group, collapsed } = entry;
                const prevEntry = index > 0 ? flattened.rows[index - 1] : undefined;
                const needsTopGap = prevEntry !== undefined && prevEntry._tag === "Item";
                return VirtualListItem(h, vl, {
                  index,
                  key: `group:${group.id}`,
                  class: needsTopGap
                    ? "flex items-center px-2 py-0.5"
                    : "flex items-start px-2 pb-0.5",
                }).children(
                  h.div
                    .class(
                      "group/group-hdr flex h-9 w-full items-center justify-between gap-2 rounded-control " +
                        "bg-surface-subtle px-2 select-none",
                    )
                    .children(
                      h.button
                        .attrs({
                          type: "button",
                          "aria-expanded": collapsed ? "false" : "true",
                          "aria-label": t("collection.group.toggle", { group: group.label }),
                        })
                        .class(
                          "flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-control " +
                            "py-1 text-left text-[13px] font-medium text-ink-primary",
                        )
                        .on("click", options.onToggleGroup(group.id))
                        .children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class("inline-flex w-4 shrink-0 items-center justify-center")
                            .children(
                              icon(h, ChevronDown, {
                                class: cn(
                                  "text-ink-tertiary size-3.5 transition-[rotate] duration-150 ease-[var(--peal-ease-out)]",
                                  collapsed && "-rotate-90",
                                ),
                              }),
                            ),
                          group.color !== undefined &&
                            h.span
                              .attr("aria-hidden", "true")
                              .class("inline-flex w-4 shrink-0 items-center justify-center")
                              .children(
                                h.span
                                  .class("size-2 rounded-full")
                                  .style({ backgroundColor: group.color }),
                              ),
                          group.iconNode !== undefined &&
                            icon(h, group.iconNode, {
                              class: "size-3.5 shrink-0 text-ink-tertiary",
                            }),
                          h.span.class("truncate").children(group.label),
                          h.span
                            .class("shrink-0 text-xs font-normal text-ink-tertiary tabular-nums")
                            .children(String(group.items.length)),
                        ),
                      options.onQuickAddInGroup !== undefined &&
                        Button(h, {
                          variant: "pill-ghost",
                          size: "icon-xs",
                          class:
                            "opacity-60 transition-[opacity,background-color,border-color,color,scale] duration-150 " +
                            "group-hover/group-hdr:opacity-100 hover:opacity-100 focus-visible:opacity-100 " +
                            "[@media(hover:none)]:opacity-100",
                          onPress: options.onQuickAddInGroup(group.id),
                        })
                          .attr(
                            "aria-label",
                            t("collection.group.quickAdd", { group: group.label }),
                          )
                          .children(icon(h, Plus, { class: "size-3.5" })),
                    ),
                );
              }

              const { id, item } = entry;
              const active = activeId === id;
              const selected = selectedSet.has(id);
              const prevEntry = index > 0 ? flattened.rows[index - 1] : undefined;
              const nextEntry =
                index + 1 < flattened.rows.length ? flattened.rows[index + 1] : undefined;
              const prevSelected =
                prevEntry !== undefined &&
                prevEntry._tag === "Item" &&
                selectedSet.has(prevEntry.id);
              const nextSelected =
                nextEntry !== undefined &&
                nextEntry._tag === "Item" &&
                selectedSet.has(nextEntry.id);
              const rowLabel = options.getRowLabel(item);

              const rowInner = h.div
                .attrs({
                  "data-active": active ? "true" : undefined,
                  "data-selected": selected ? "true" : undefined,
                })
                .class(
                  cn(
                    "group flex h-11 w-full items-center gap-2 px-2 " +
                      "transition-[background-color] duration-120",
                    rowRadiusClass(selected, prevSelected, nextSelected),
                    rowBgClass(selected, active),
                  ),
                )
                .children(
                  options.onToggleSelectRow !== undefined &&
                    h.div
                      .class(
                        cn(
                          "flex w-4 shrink-0 items-center justify-center transition-opacity duration-120",
                          selected || anySelected
                            ? "opacity-100"
                            : "mobile:opacity-100 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
                        ),
                      )
                      .children(
                        Checkbox(h, {
                          key: `select-${id}`,
                          props: { checked: selected },
                          onEmit: {
                            Toggled: () => options.onToggleSelectRow!(id),
                          },
                          view: (cb) =>
                            CheckboxRoot(h, cb, {
                              label: t("collection.list.selectRow", { label: rowLabel }),
                            }),
                        }),
                      ),
                  h.button
                    .attrs({
                      type: "button",
                      "aria-current": active ? "true" : undefined,
                    })
                    .class(
                      "flex h-full min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 " +
                        "rounded-control border-0 bg-transparent p-0 text-left text-[13px] text-ink-primary",
                    )
                    .on("click", (ev) =>
                      ev.shift && options.onSelectRowRange !== undefined
                        ? options.onSelectRowRange(id)
                        : options.onActivateRow(id),
                    )
                    .children(options.renderRow(h, item, { id, active, selected })),
                );

              const content =
                options.contextActions !== undefined &&
                options.contextActions.length > 0 &&
                options.onContextAction !== undefined
                  ? RowContextMenu(h, {
                      key: `ctx-${id}`,
                      props: { actions: options.contextActions },
                      onEmit: {
                        Picked: ({ value }) => options.onContextAction!(id, value),
                      },
                      slots: { trigger: rowInner },
                    })
                  : rowInner;

              return VirtualListItem(h, vl, {
                index,
                key: `item:${id}`,
                class: "flex items-center px-2",
              }).children(content);
            }),
          ),
        options.footer,
      ),
  });
};

export interface SelectionBarAction<Msg> {
  readonly id: string;
  readonly label: string;
  readonly destructive?: boolean | undefined;
  readonly onPress: Msg;
}

/**
 * Floating bulk-selection pill bar scoped to the bottom of the list pane
 * (`[ N selected   [⌘ Actions]   × ]`). Clicking `⌘ Actions` (or pressing `⌘K`)
 * opens the contextual Command Palette with bulk actions for the selected items.
 */
export const SelectionBar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly count: number;
    readonly onOpenActions?: Msg | undefined;
    readonly actions?: ReadonlyArray<SelectionBarAction<Msg>> | undefined;
    readonly onClear: Msg;
  },
): View.Content<Msg> | undefined => {
  if (options.count <= 0) {
    return undefined;
  }

  return h.div
    .attrs({
      role: "region",
      "aria-label": t("collection.selection.count", { count: options.count }),
    })
    .class(
      "pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-3 " +
        "mobile:bottom-[calc(5rem+env(safe-area-inset-bottom))]",
    )
    .children(
      h.div
        .class(
          "pointer-events-auto flex h-10 items-center gap-2 rounded-full border-[0.5px] " +
            "border-overlay bg-surface-overlay pr-1.5 pl-3.5 shadow-popover select-none " +
            "animate-[peal-pop-up_160ms_var(--peal-ease-out)]",
        )
        .children(
          h.span
            .class("text-xs font-medium text-ink-primary tabular-nums")
            .children(t("collection.selection.count", { count: options.count })),
          options.onOpenActions !== undefined
            ? Button(h, {
                variant: "pill-active",
                size: "pill",
                class: "gap-1.5 bg-surface-overlay-control text-ink-primary shadow-none",
                onPress: options.onOpenActions,
              }).children(
                icon(h, CommandIcon, { class: "size-3 text-ink-secondary" }),
                t("collection.selection.actions"),
              )
            : (options.actions ?? []).map((action) =>
                Button(h, {
                  variant: action.destructive === true ? "destructive" : "pill",
                  size: "pill-compact",
                  onPress: action.onPress,
                }).children(action.label),
              ),
          Button(h, {
            variant: "pill-ghost",
            size: "icon-xs",
            onPress: options.onClear,
          })
            .attr("aria-label", t("collection.selection.clear"))
            .children(icon(h, X, { class: "size-3.5" })),
        ),
    );
};
