import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover, Select, Tabs } from "effect/ui/kit";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, SlidersHorizontal } from "lucide";
import { CollectionIconSchema, resolveCollectionIcon } from "#collection/icons";
import { CollectionDisplaySchema } from "#collection/model";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { buttonVariants } from "#ui/button";
import { PopoverPopup, PopoverPositioner } from "#ui/popover";
import { SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { Separator } from "#ui/separator";
import { Switch } from "#ui/switch";
import { TabsList, TabsTab } from "#ui/tabs";

const OptionItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const LayoutOptionSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  icon: CollectionIconSchema,
});

const DisplayPopoverProps = Schema.Struct({
  open: Schema.Boolean,
  display: CollectionDisplaySchema,
  layouts: Schema.Array(LayoutOptionSchema),
  groupOptions: Schema.Array(OptionItemSchema),
  sortOptions: Schema.Array(OptionItemSchema),
  propertyOptions: Schema.Array(OptionItemSchema),
});

const DisplayPopoverMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  SetGroupSelectOpen: { open: Schema.Boolean },
  SetSortSelectOpen: { open: Schema.Boolean },
  SelectedLayout: { layout: Schema.String },
  PickedGroupBy: { groupBy: Schema.String },
  PickedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  ToggledShowEmptyGroups: { checked: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
});

const DisplayPopoverEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
});

/**
 * `300px`-wide Display options popover (`#ui/popover` `size: "display"`):
 * - Segmented full-pill Layout switcher (`List` / `Board` / `Calendar`)
 * - Grouping & Ordering rows (with `24×24` asc/desc toggle & `Select`)
 * - `Show empty groups` `Switch`
 * - Wrapping full-pill `Display properties` toggles
 */
export const DisplayPopover = Html.component({
  name: "DisplayPopover",
  props: DisplayPopoverProps,
  model: Schema.Struct({
    groupSelectOpen: Schema.Boolean,
    sortSelectOpen: Schema.Boolean,
  }),
  message: DisplayPopoverMsg,
  events: DisplayPopoverEvents,
}).make({
  init: () => ({ groupSelectOpen: false, sortSelectOpen: false }),
  update: {
    SetOpen: ($, { open }) =>
      open
        ? $.emit(DisplayPopoverEvents.RequestedOpen())
        : $.evolve({ groupSelectOpen: false, sortSelectOpen: false }).emit(
            DisplayPopoverEvents.RequestedClose(),
          ),
    SetGroupSelectOpen: ($, { open }) =>
      $.evolve({ groupSelectOpen: open, sortSelectOpen: open ? false : $.model.sortSelectOpen }),
    SetSortSelectOpen: ($, { open }) =>
      $.evolve({ sortSelectOpen: open, groupSelectOpen: open ? false : $.model.groupSelectOpen }),
    SelectedLayout: ($, { layout }) => $.emit(DisplayPopoverEvents.ChangedLayout({ layout })),
    PickedGroupBy: ($, { groupBy }) =>
      $.evolve({ groupSelectOpen: false }).emit(DisplayPopoverEvents.ChangedGroupBy({ groupBy })),
    PickedOrderBy: ($, { orderBy }) =>
      $.evolve({ sortSelectOpen: false }).emit(DisplayPopoverEvents.ChangedOrderBy({ orderBy })),
    ToggledOrderDirection: ($) => $.emit(DisplayPopoverEvents.ToggledOrderDirection()),
    ToggledShowEmptyGroups: ($, { checked }) =>
      $.emit(DisplayPopoverEvents.SetShowEmptyGroups({ show: checked })),
    ToggledProperty: ($, { property }) =>
      $.emit(DisplayPopoverEvents.ToggledProperty({ property })),
  },
  view: (h, model) => {
    const { display, layouts, groupOptions, sortOptions, propertyOptions } = h.props;
    const allGroupOptions = [{ id: "none", label: t("collection.group.none") }, ...groupOptions];

    return Popover(h, {
      key: "display-popover",
      props: {
        open: h.props.open,
        side: "bottom",
        align: "end",
        sideOffset: 6,
      },
      onEmit: (event) => {
        switch (event._tag) {
          case "RequestedOpen":
            return DisplayPopoverMsg.SetOpen({ open: true });
          case "RequestedClose":
            return DisplayPopoverMsg.SetOpen({ open: false });
          default:
            return undefined;
        }
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          popover
            .trigger({
              element: h.button
                .attrs({
                  type: "button",
                  "aria-label": t("common.display"),
                })
                .class(
                  buttonVariants({
                    variant: h.props.open ? "pill-active" : "pill",
                    size: "icon-pill",
                  }),
                ),
            })
            .children(icon(h, SlidersHorizontal)),
          popover.portal(h.div)?.children(
            PopoverPositioner(h, popover).children(
              PopoverPopup(h, popover, { size: "display" }).children(
                // 1. Segmented full-pill Layout tabs
                layouts.length > 1
                  ? h.div.class("mb-3").children(
                      Tabs(h, {
                        key: "display-layout-tabs",
                        props: {
                          value: display.layout,
                          tabs: layouts.map((layout) => ({ value: layout.id })),
                        },
                        onEmit: {
                          Selected: ({ value }) =>
                            DisplayPopoverMsg.SelectedLayout({ layout: value }),
                        },
                        view: (tabs) =>
                          tabs.root(h.div.class("w-full")).children(
                            TabsList(h, tabs, { class: "flex w-full" })
                              .attr("aria-label", t("collection.display.layout"))
                              .children(
                                ...layouts.map((layout) =>
                                  TabsTab(h, tabs, { value: layout.id }).children(
                                    icon(h, resolveCollectionIcon(layout.icon), {
                                      class: "size-3.5",
                                    }),
                                    layout.label,
                                  ),
                                ),
                              ),
                          ),
                      }),
                    )
                  : undefined,
                // 2. Grouping & Ordering rows
                h.div.class("flex flex-col gap-2.5").children(
                  // Grouping row
                  groupOptions.length > 0
                    ? h.div.class("flex items-center justify-between gap-2").children(
                        h.span
                          .class("text-xs text-ink-secondary")
                          .children(t("collection.display.grouping")),
                        Select(h, {
                          key: "display-grouping-select",
                          props: {
                            open: model.groupSelectOpen,
                            value: display.groupBy,
                            alignItemWithTrigger: false,
                            side: "bottom",
                            align: "end",
                            sideOffset: 4,
                            items: allGroupOptions.map((opt) => ({
                              value: opt.id,
                              label: opt.label,
                            })),
                          },
                          onEmit: (event) => {
                            switch (event._tag) {
                              case "RequestedOpen":
                                return DisplayPopoverMsg.SetGroupSelectOpen({ open: true });
                              case "RequestedClose":
                                return DisplayPopoverMsg.SetGroupSelectOpen({ open: false });
                              case "Picked":
                                return typeof event.value === "string"
                                  ? DisplayPopoverMsg.PickedGroupBy({ groupBy: event.value })
                                  : undefined;
                              default:
                                return undefined;
                            }
                          },
                          view: (select) =>
                            h.div.class("inline-flex").children(
                              SelectTrigger(h, select, {
                                label: t("collection.display.grouping"),
                              }),
                              select.mounted
                                ? SelectPositioner(h, select).children(
                                    SelectPopup(h, select).children(
                                      ...allGroupOptions.map((opt) =>
                                        SelectItem(h, select, {
                                          value: opt.id,
                                          label: opt.label,
                                        }),
                                      ),
                                    ),
                                  )
                                : undefined,
                            ),
                        }),
                      )
                    : undefined,
                  // Ordering row
                  sortOptions.length > 0
                    ? h.div.class("flex items-center justify-between gap-2").children(
                        h.span
                          .class("text-xs text-ink-secondary")
                          .children(t("collection.display.ordering")),
                        h.div.class("flex items-center gap-1.5").children(
                          h.button
                            .attrs({
                              type: "button",
                              "aria-label":
                                display.orderDirection === "asc"
                                  ? t("collection.display.orderAsc")
                                  : t("collection.display.orderDesc"),
                              "aria-pressed": display.orderDirection === "desc" ? "true" : "false",
                            })
                            .class(
                              "inline-flex size-6 cursor-pointer items-center justify-center rounded-full " +
                                "bg-surface-overlay-control text-ink-secondary " +
                                "transition-[background-color,color] duration-120 " +
                                "hover:bg-surface-overlay-active hover:text-ink-primary",
                            )
                            .on("click", DisplayPopoverMsg.ToggledOrderDirection())
                            .children(
                              icon(
                                h,
                                display.orderDirection === "asc"
                                  ? ArrowUpNarrowWide
                                  : ArrowDownWideNarrow,
                                { class: "size-3.5" },
                              ),
                            ),
                          Select(h, {
                            key: "display-ordering-select",
                            props: {
                              open: model.sortSelectOpen,
                              value: display.orderBy,
                              alignItemWithTrigger: false,
                              side: "bottom",
                              align: "end",
                              sideOffset: 4,
                              items: sortOptions.map((opt) => ({
                                value: opt.id,
                                label: opt.label,
                              })),
                            },
                            onEmit: (event) => {
                              switch (event._tag) {
                                case "RequestedOpen":
                                  return DisplayPopoverMsg.SetSortSelectOpen({ open: true });
                                case "RequestedClose":
                                  return DisplayPopoverMsg.SetSortSelectOpen({ open: false });
                                case "Picked":
                                  return typeof event.value === "string"
                                    ? DisplayPopoverMsg.PickedOrderBy({ orderBy: event.value })
                                    : undefined;
                                default:
                                  return undefined;
                              }
                            },
                            view: (select) =>
                              h.div.class("inline-flex").children(
                                SelectTrigger(h, select, {
                                  label: t("collection.display.ordering"),
                                }),
                                select.mounted
                                  ? SelectPositioner(h, select).children(
                                      SelectPopup(h, select).children(
                                        ...sortOptions.map((opt) =>
                                          SelectItem(h, select, {
                                            value: opt.id,
                                            label: opt.label,
                                          }),
                                        ),
                                      ),
                                    )
                                  : undefined,
                              ),
                          }),
                        ),
                      )
                    : undefined,
                  // Show empty groups Switch
                  groupOptions.length > 0 && display.groupBy !== "none"
                    ? h.div.class("flex items-center justify-between gap-2 pt-0.5").children(
                        h.span
                          .class("text-xs text-ink-secondary")
                          .children(t("collection.display.showEmptyGroups")),
                        Switch(h, {
                          label: t("collection.display.showEmptyGroups"),
                          props: { checked: display.showEmptyGroups },
                          onToggle: ({ checked }) =>
                            DisplayPopoverMsg.ToggledShowEmptyGroups({ checked }),
                        }),
                      )
                    : undefined,
                ),
                // 3. Display properties pills
                propertyOptions.length > 0
                  ? h.div.children(
                      Separator(h, { class: "my-3" }),
                      h.div
                        .class("mb-2 text-[11px] font-medium text-ink-tertiary select-none")
                        .children(t("collection.display.properties")),
                      h.div.class("flex flex-wrap gap-1.5").children(
                        ...propertyOptions.map((prop) => {
                          const enabled = display.properties.includes(prop.id);
                          return h.button
                            .key(`prop-${prop.id}`)
                            .attrs({
                              type: "button",
                              "aria-pressed": enabled ? "true" : "false",
                            })
                            .class(
                              cn(
                                "inline-flex h-6 cursor-pointer items-center rounded-full px-2.5 text-xs " +
                                  "font-medium transition-[background-color,color] duration-120 select-none",
                                enabled
                                  ? "bg-surface-overlay-active text-ink-primary"
                                  : "bg-surface-overlay-control text-ink-tertiary hover:text-ink-secondary",
                              ),
                            )
                            .on("click", DisplayPopoverMsg.ToggledProperty({ property: prop.id }))
                            .children(prop.label);
                        }),
                      ),
                    )
                  : undefined,
              ),
            ),
          ),
        ),
    });
  },
});
