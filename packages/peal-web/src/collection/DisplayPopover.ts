import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover, Select, Tabs, Tooltip } from "effect/ui/kit";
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
import { TooltipContent, TooltipPopup, TooltipPositioner } from "#ui/tooltip";

const OptionItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const LayoutOptionSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  icon: CollectionIconSchema,
});

const DisplayBodyProps = Schema.Struct({
  display: CollectionDisplaySchema,
  layouts: Schema.Array(LayoutOptionSchema),
  groupOptions: Schema.Array(OptionItemSchema),
  sortOptions: Schema.Array(OptionItemSchema),
  propertyOptions: Schema.Array(OptionItemSchema),
});

const DisplayBodyMsg = UiSchema.TaggedEnum({
  SetGroupSelectOpen: { open: Schema.Boolean },
  SetSortSelectOpen: { open: Schema.Boolean },
  SelectedLayout: { layout: Schema.String },
  PickedGroupBy: { groupBy: Schema.String },
  PickedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  ToggledShowEmptyGroups: { checked: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
});

const displayEventDefs = {
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
} as const;

const DisplayBodyEvents = UiSchema.TaggedEnum(displayEventDefs);

/**
 * Shared non-modal overlay `Select` (`modal: false`) so sibling controls inside
 * `DisplayPopover` stay directly clickable and two-step Escape unwinding works.
 */
const renderOverlaySelect = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly value: string;
    readonly label: string;
    readonly items: ReadonlyArray<{ readonly id: string; readonly label: string }>;
    readonly onOpenChange: (open: boolean) => Msg;
    readonly onPick: (value: string) => Msg;
  },
) =>
  Select(h, {
    key: options.key,
    props: {
      open: options.open,
      modal: false,
      value: options.value,
      alignItemWithTrigger: false,
      side: "bottom",
      align: "end",
      sideOffset: 4,
      items: options.items.map((opt) => ({ value: opt.id, label: opt.label })),
    },
    onEmit: (event) => {
      switch (event._tag) {
        case "RequestedOpen":
          return options.onOpenChange(true);
        case "RequestedClose":
          return options.onOpenChange(false);
        case "Picked":
          return typeof event.value === "string" ? options.onPick(event.value) : undefined;
        default:
          return undefined;
      }
    },
    view: (select) =>
      h.div
        .class("inline-flex")
        .children(
          SelectTrigger(h, select, { label: options.label }),
          select.mounted
            ? SelectPositioner(h, select).children(
                SelectPopup(h, select, { label: options.label }).children(
                  ...options.items.map((opt) =>
                    SelectItem(h, select, { value: opt.id, label: opt.label }),
                  ),
                ),
              )
            : undefined,
        ),
  });

/**
 * Mounted inside `DisplayPopover`'s portal so nested select open flags reset
 * automatically whenever the popover closes (including parent-driven close).
 */
const DisplayPopoverBody = Html.component({
  name: "DisplayPopoverBody",
  props: DisplayBodyProps,
  model: Schema.Struct({
    groupSelectOpen: Schema.Boolean,
    sortSelectOpen: Schema.Boolean,
  }),
  message: DisplayBodyMsg,
  events: DisplayBodyEvents,
}).make({
  init: () => ({ groupSelectOpen: false, sortSelectOpen: false }),
  update: {
    SetGroupSelectOpen: ($, { open }) =>
      $.evolve({ groupSelectOpen: open, sortSelectOpen: open ? false : $.model.sortSelectOpen }),
    SetSortSelectOpen: ($, { open }) =>
      $.evolve({ sortSelectOpen: open, groupSelectOpen: open ? false : $.model.groupSelectOpen }),
    SelectedLayout: ($, { layout }) => $.emit(DisplayBodyEvents.ChangedLayout({ layout })),
    PickedGroupBy: ($, { groupBy }) =>
      $.evolve({ groupSelectOpen: false }).emit(DisplayBodyEvents.ChangedGroupBy({ groupBy })),
    PickedOrderBy: ($, { orderBy }) =>
      $.evolve({ sortSelectOpen: false }).emit(DisplayBodyEvents.ChangedOrderBy({ orderBy })),
    ToggledOrderDirection: ($) => $.emit(DisplayBodyEvents.ToggledOrderDirection()),
    ToggledShowEmptyGroups: ($, { checked }) =>
      $.emit(DisplayBodyEvents.SetShowEmptyGroups({ show: checked })),
    ToggledProperty: ($, { property }) => $.emit(DisplayBodyEvents.ToggledProperty({ property })),
  },
  view: (h, model) => {
    const { display, layouts, groupOptions, sortOptions, propertyOptions } = h.props;
    const allGroupOptions = [{ id: "none", label: t("collection.group.none") }, ...groupOptions];

    return h.div.class("flex flex-col").children(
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
                Selected: ({ value }) => DisplayBodyMsg.SelectedLayout({ layout: value }),
              },
              view: (tabs) =>
                tabs.root(h.div.class("w-full")).children(
                  TabsList(h, tabs, { class: "flex w-full" })
                    .attr("aria-label", t("collection.display.layout"))
                    .children(
                      ...layouts.map((layout) =>
                        TabsTab(h, tabs, { value: layout.id }).children(
                          icon(h, resolveCollectionIcon(layout.icon), { class: "size-3.5" }),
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
        groupOptions.length > 0
          ? h.div.class("flex items-center justify-between gap-2").children(
              h.span.class("text-xs text-ink-secondary").children(t("collection.display.grouping")),
              renderOverlaySelect(h, {
                key: "display-grouping-select",
                open: model.groupSelectOpen,
                value: display.groupBy,
                label: t("collection.display.grouping"),
                items: allGroupOptions,
                onOpenChange: (open) => DisplayBodyMsg.SetGroupSelectOpen({ open }),
                onPick: (groupBy) => DisplayBodyMsg.PickedGroupBy({ groupBy }),
              }),
            )
          : undefined,
        sortOptions.length > 0
          ? h.div.class("flex items-center justify-between gap-2").children(
              h.span.class("text-xs text-ink-secondary").children(t("collection.display.ordering")),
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
                  .on("click", DisplayBodyMsg.ToggledOrderDirection())
                  .children(
                    icon(
                      h,
                      display.orderDirection === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow,
                      { class: "size-3.5" },
                    ),
                  ),
                renderOverlaySelect(h, {
                  key: "display-ordering-select",
                  open: model.sortSelectOpen,
                  value: display.orderBy,
                  label: t("collection.display.ordering"),
                  items: sortOptions,
                  onOpenChange: (open) => DisplayBodyMsg.SetSortSelectOpen({ open }),
                  onPick: (orderBy) => DisplayBodyMsg.PickedOrderBy({ orderBy }),
                }),
              ),
            )
          : undefined,
        groupOptions.length > 0 && display.groupBy !== "none"
          ? h.div.class("flex items-center justify-between gap-2 pt-0.5").children(
              h.span
                .class("text-xs text-ink-secondary")
                .children(t("collection.display.showEmptyGroups")),
              Switch(h, {
                label: t("collection.display.showEmptyGroups"),
                props: { checked: display.showEmptyGroups },
                onToggle: ({ checked }) => DisplayBodyMsg.ToggledShowEmptyGroups({ checked }),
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
                  .on("click", DisplayBodyMsg.ToggledProperty({ property: prop.id }))
                  .children(prop.label);
              }),
            ),
          )
        : undefined,
    );
  },
});

const DisplayPopoverProps = Schema.Struct({
  open: Schema.Boolean,
  ...DisplayBodyProps.fields,
});

const DisplayPopoverMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  SetTipOpen: { open: Schema.Boolean },
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
});

const DisplayPopoverEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ...displayEventDefs,
});

/**
 * `300px`-wide Display options popover (`#ui/popover` `size: "display"`,
 * `modal: "trap-focus"` so background document shortcuts never steal Escape).
 */
export const DisplayPopover = Html.component({
  name: "DisplayPopover",
  props: DisplayPopoverProps,
  model: Schema.Struct({ tipOpen: Schema.Boolean }),
  message: DisplayPopoverMsg,
  events: DisplayPopoverEvents,
}).make({
  init: () => ({ tipOpen: false }),
  update: {
    SetOpen: ($, { open }) =>
      open
        ? $.evolve({ tipOpen: false }).emit(DisplayPopoverEvents.RequestedOpen())
        : $.evolve({ tipOpen: false }).emit(DisplayPopoverEvents.RequestedClose()),
    SetTipOpen: ($, { open }) => ($.model.tipOpen === open ? $.model : $.evolve({ tipOpen: open })),
    ChangedLayout: ($, { layout }) => $.emit(DisplayPopoverEvents.ChangedLayout({ layout })),
    ChangedGroupBy: ($, { groupBy }) => $.emit(DisplayPopoverEvents.ChangedGroupBy({ groupBy })),
    ChangedOrderBy: ($, { orderBy }) => $.emit(DisplayPopoverEvents.ChangedOrderBy({ orderBy })),
    ToggledOrderDirection: ($) => $.emit(DisplayPopoverEvents.ToggledOrderDirection()),
    SetShowEmptyGroups: ($, { show }) => $.emit(DisplayPopoverEvents.SetShowEmptyGroups({ show })),
    ToggledProperty: ($, { property }) =>
      $.emit(DisplayPopoverEvents.ToggledProperty({ property })),
  },
  view: (h, model) =>
    Popover(h, {
      key: "display-popover",
      props: {
        open: h.props.open,
        modal: "trap-focus",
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
          Tooltip(h, {
            key: "display-header-tooltip",
            props: {
              open: model.tipOpen && !h.props.open,
              disabled: h.props.open,
              side: "bottom",
              sideOffset: 6,
              delay: 350,
              disableHoverablePopup: true,
            },
            onEmit: {
              RequestedOpen: () => DisplayPopoverMsg.SetTipOpen({ open: true }),
              RequestedClose: () => DisplayPopoverMsg.SetTipOpen({ open: false }),
            },
            view: (tooltip) =>
              h.span.class("inline-flex").children(
                popover
                  .trigger({
                    element: tooltip
                      .trigger(
                        h.button.attrs({
                          type: "button",
                          "aria-label": t("common.display"),
                        }),
                      )
                      .class(
                        buttonVariants({
                          variant: h.props.open ? "pill-active" : "pill",
                          size: "icon-pill",
                        }),
                      ),
                  })
                  .children(icon(h, SlidersHorizontal)),
                TooltipPositioner(h, tooltip).children(
                  TooltipPopup(h, tooltip).children(
                    TooltipContent(h, { label: t("common.display") }),
                  ),
                ),
              ),
          }),
          popover.portal(h.div)?.children(
            PopoverPositioner(h, popover).children(
              PopoverPopup(h, popover, { size: "display" }).children(
                DisplayPopoverBody(h, {
                  key: "display-popover-body",
                  props: {
                    display: h.props.display,
                    layouts: [...h.props.layouts],
                    groupOptions: [...h.props.groupOptions],
                    sortOptions: [...h.props.sortOptions],
                    propertyOptions: [...h.props.propertyOptions],
                  },
                  onEmit: {
                    ChangedLayout: ({ layout }) => DisplayPopoverMsg.ChangedLayout({ layout }),
                    ChangedGroupBy: ({ groupBy }) => DisplayPopoverMsg.ChangedGroupBy({ groupBy }),
                    ChangedOrderBy: ({ orderBy }) => DisplayPopoverMsg.ChangedOrderBy({ orderBy }),
                    ToggledOrderDirection: () => DisplayPopoverMsg.ToggledOrderDirection(),
                    SetShowEmptyGroups: ({ show }) =>
                      DisplayPopoverMsg.SetShowEmptyGroups({ show }),
                    ToggledProperty: ({ property }) =>
                      DisplayPopoverMsg.ToggledProperty({ property }),
                  },
                }),
              ),
            ),
          ),
        ),
    }),
});
