import * as Schema from "effect/Schema";
import { Command, UiSchema, type View } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { ArrowLeft, Check, ChevronRight, ListFilter, Plus, Search, X } from "lucide";
import {
  CollectionIconSchema,
  resolveCollectionIcon,
  type CollectionIcon,
} from "#collection/icons";
import {
  countFacetOptions,
  FilterRuleSchema,
  type FacetSpec,
  type FilterRule,
} from "#collection/model";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button, buttonVariants } from "#ui/button";
import { Kbd } from "#ui/kbd";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";
import { PopoverTriggerTooltip, resetSuppressedTooltipSub, type TooltipParts } from "#ui/tooltip";

export const FilterOptionViewSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  color: Schema.optionalKey(Schema.String),
  count: Schema.Finite,
});

export type FilterOptionView = typeof FilterOptionViewSchema.Type;

export const FilterDateRangePickerSchema = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  max: Schema.optionalKey(Schema.String),
  maxDays: Schema.optionalKey(Schema.Finite),
});

export type FilterDateRangePicker = typeof FilterDateRangePickerSchema.Type;

export const FilterFacetViewSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  icon: CollectionIconSchema,
  options: Schema.Array(FilterOptionViewSchema),
  dateRangePicker: Schema.optionalKey(FilterDateRangePickerSchema),
});

export type FilterFacetView = typeof FilterFacetViewSchema.Type;

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const DAY_MS = 24 * 60 * 60_000;

const isValidCustomDateRange = (from: string, to: string, maxDays: number): boolean => {
  if (!ISO_DAY_RE.test(from) || !ISO_DAY_RE.test(to)) {
    return false;
  }
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) {
    return false;
  }
  return (toMs - fromMs) / DAY_MS + 1 <= maxDays;
};

const formatFilterOptionValueLabel = (facet: FilterFacetView, value: string): string => {
  const match = facet.options.find((opt) => opt.value === value);
  if (match !== undefined) {
    return match.label;
  }
  const parts = value.split("..");
  if (parts.length === 2 && ISO_DAY_RE.test(parts[0] ?? "") && ISO_DAY_RE.test(parts[1] ?? "")) {
    return `${parts[0]} → ${parts[1]}`;
  }
  return value;
};

const renderCustomDateRangeSection = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly from: string;
    readonly to: string;
    readonly max?: string | undefined;
    readonly maxDays: number;
    readonly onFrom: (value: string) => Msg;
    readonly onTo: (value: string) => Msg;
    readonly onApply: Msg;
  },
) => {
  const valid = isValidCustomDateRange(options.from, options.to, options.maxDays);
  const inputCls =
    "h-7 w-full min-w-0 rounded-control border border-control bg-canvas px-2 text-[11px] " +
    "text-ink-primary tabular-nums focus-visible:outline-2 focus-visible:outline-brand";

  return h.div
    .class("mt-1 flex flex-col gap-2 border-t-[0.5px] border-hairline px-2 pt-2 pb-1.5")
    .children(
      h.span
        .class("text-[11px] font-medium text-ink-tertiary")
        .children(t("analytics.range.custom")),
      h.div.class("grid grid-cols-2 gap-1.5").children(
        h.label.class("flex flex-col gap-0.5").children(
          h.span.class("text-[10px] text-ink-tertiary").children(t("analytics.range.startDate")),
          h.input
            .attrs({
              type: "date",
              "aria-label": t("analytics.range.startDate"),
              ...(options.max !== undefined ? { max: options.max } : {}),
            })
            .prop("value", options.from)
            .class(inputCls)
            .on("input", (event) => options.onFrom(event.value)),
        ),
        h.label.class("flex flex-col gap-0.5").children(
          h.span.class("text-[10px] text-ink-tertiary").children(t("analytics.range.endDate")),
          h.input
            .attrs({
              type: "date",
              "aria-label": t("analytics.range.endDate"),
              ...(options.max !== undefined ? { max: options.max } : {}),
            })
            .prop("value", options.to)
            .class(inputCls)
            .on("input", (event) => options.onTo(event.value)),
        ),
      ),
      !valid && h.span.class("text-[11px] text-danger-text").children(t("analytics.range.invalid")),
      Button(h, {
        variant: "default",
        size: "sm",
        class: "w-full justify-center",
        onPress: options.onApply,
      })
        .prop("disabled", !valid)
        .children(t("analytics.range.apply")),
    );
};

const renderOptionBadge = <Msg>(h: Html.H<Msg>, color: string | undefined) =>
  color === undefined
    ? undefined
    : h.span
        .attr("aria-hidden", "true")
        .class("size-2 shrink-0 rounded-full")
        .style({ backgroundColor: color });

/**
 * Shared accessible option row (`role="checkbox"` inside `role="group"`) reused
 * by both `FilterMenuPopover` and inline `FilterChip` editors.
 */
const renderFilterOptionRow = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly checked: boolean;
    readonly label: string;
    readonly prefix?: string | undefined;
    readonly color?: string | undefined;
    readonly count: number;
    readonly onClick: Msg;
  },
) =>
  h.button
    .key(options.key)
    .attrs({
      type: "button",
      role: "checkbox",
      "aria-checked": options.checked ? "true" : "false",
    })
    .class(
      "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 " +
        "text-left text-xs text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
    )
    .on("click", options.onClick)
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class(
          cn(
            "inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border",
            options.checked
              ? "border-brand bg-brand text-brand-foreground"
              : "border-control bg-transparent",
          ),
        )
        .children(options.checked && icon(h, Check, { class: "size-2.5", strokeWidth: 2.5 })),
      renderOptionBadge(h, options.color),
      options.prefix !== undefined &&
        h.span.class("shrink-0 text-[11px] text-ink-tertiary").children(`${options.prefix}:`),
      h.span.class("min-w-0 flex-1 truncate").children(options.label),
      h.span
        .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
        .children(String(options.count)),
    );

const FilterSearchRef = Html.ref("FilterSearchInput", "input");

const FilterMenuBodyProps = Schema.Struct({
  facets: Schema.Array(FilterFacetViewSchema),
  rules: Schema.Array(FilterRuleSchema),
});

const FilterMenuBodyMsg = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  DrilledFacet: { facetId: Schema.NullOr(Schema.String) },
  ToggledOption: { facet: Schema.String, value: Schema.String },
  UpdatedCustomFrom: { value: Schema.String },
  UpdatedCustomTo: { value: Schema.String },
  AppliedCustomRange: { facet: Schema.String },
});

const FilterMenuBodyEvents = UiSchema.TaggedEnum({
  ToggledValue: { facet: Schema.String, value: Schema.String },
});

/**
 * Mounted inside `FilterMenuPopover`'s portal so closing the popover — whether
 * via outside click, Escape, or parent prop change (`f` / opening Display) —
 * unmounts and resets `query` and `activeFacet` cleanly.
 */
const FilterMenuBody = Html.component({
  name: "FilterMenuBody",
  props: FilterMenuBodyProps,
  model: Schema.Struct({
    query: Schema.String,
    activeFacet: Schema.NullOr(Schema.String),
    customFrom: Schema.String,
    customTo: Schema.String,
  }),
  message: FilterMenuBodyMsg,
  events: FilterMenuBodyEvents,
}).make({
  init: () => ({ query: "", activeFacet: null, customFrom: "", customTo: "" }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),

    DrilledFacet: ($, { facetId }) => {
      const target =
        facetId === null ? undefined : $.props.facets.find((facet) => facet.id === facetId);
      const picker = target?.dateRangePicker;
      return $.evolve({
        activeFacet: facetId,
        query: "",
        customFrom: picker?.from ?? $.model.customFrom,
        customTo: picker?.to ?? $.model.customTo,
      }).run(HtmlCommand.Focus.make({ ref: FilterSearchRef }).pipe(Command.asNoop));
    },

    ToggledOption: ($, { facet, value }) =>
      $.emit(FilterMenuBodyEvents.ToggledValue({ facet, value })),

    UpdatedCustomFrom: ($, { value }) => $.evolve({ customFrom: value }),

    UpdatedCustomTo: ($, { value }) => $.evolve({ customTo: value }),

    AppliedCustomRange: ($, { facet }) => {
      const target = $.props.facets.find((f) => f.id === facet);
      const maxDays = target?.dateRangePicker?.maxDays ?? 366;
      if (!isValidCustomDateRange($.model.customFrom, $.model.customTo, maxDays)) {
        return $.model;
      }
      return $.emit(
        FilterMenuBodyEvents.ToggledValue({
          facet,
          value: `${$.model.customFrom}..${$.model.customTo}`,
        }),
      );
    },
  },
  view: (h, model) => {
    const trimmed = model.query.trim().toLowerCase();
    const drilledFacet =
      model.activeFacet === null
        ? undefined
        : h.props.facets.find((f) => f.id === model.activeFacet);

    const selectedValuesFor = (facetId: string): ReadonlyArray<string> =>
      h.props.rules.find((r) => r.facet === facetId)?.values ?? [];

    return h.div.class("flex flex-col").children(
      // Header search input
      drilledFacet !== undefined
        ? h.div
            .class("flex h-9 items-center gap-1.5 border-b-[0.5px] border-hairline px-2")
            .children(
              h.button
                .attrs({
                  type: "button",
                  "aria-label": t("collection.filterBack"),
                })
                .class(
                  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center " +
                    "rounded-control text-ink-tertiary hover:bg-surface-overlay-control hover:text-ink-primary",
                )
                .on("click", FilterMenuBodyMsg.DrilledFacet({ facetId: null }))
                .children(icon(h, ArrowLeft, { class: "size-3.5" })),
              h.input
                .ref(FilterSearchRef)
                .attrs({
                  type: "text",
                  "aria-label": drilledFacet.label,
                  placeholder: drilledFacet.label,
                })
                .prop("value", model.query)
                .class(
                  "h-full w-full min-w-0 border-0 bg-transparent text-xs text-ink-primary " +
                    "placeholder:text-ink-tertiary focus:outline-none",
                )
                .on("input", (event) => FilterMenuBodyMsg.UpdatedQuery({ query: event.value })),
            )
        : h.div
            .class("flex h-9 items-center gap-1.5 border-b-[0.5px] border-hairline px-2.5")
            .children(
              icon(h, Search, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
              h.input
                .ref(FilterSearchRef)
                .attrs({
                  type: "text",
                  "aria-label": t("collection.addFilter"),
                  placeholder: t("collection.addFilter"),
                  autofocus: "",
                })
                .prop("value", model.query)
                .class(
                  "h-full w-full min-w-0 border-0 bg-transparent text-xs text-ink-primary " +
                    "placeholder:text-ink-tertiary focus:outline-none",
                )
                .on("input", (event) => FilterMenuBodyMsg.UpdatedQuery({ query: event.value })),
              Kbd(h, { class: "shrink-0" }).children("F"),
            ),
      // Level 2 value checklist OR Level 1 facet picker + direct option matches
      drilledFacet !== undefined
        ? (() => {
            const selected = selectedValuesFor(drilledFacet.id);
            const visibleOptions =
              trimmed === ""
                ? drilledFacet.options
                : drilledFacet.options.filter((opt) => opt.label.toLowerCase().includes(trimmed));
            return h.div
              .attrs({ role: "group", "aria-label": drilledFacet.label })
              .class("max-h-80 overflow-y-auto p-1")
              .children(
                visibleOptions.length === 0 &&
                  drilledFacet.dateRangePicker === undefined &&
                  h.div
                    .class("px-2.5 py-4 text-center text-xs text-ink-tertiary")
                    .children(t("collection.filterEmpty")),
                ...visibleOptions.map((opt) =>
                  renderFilterOptionRow(h, {
                    key: `opt-${drilledFacet.id}-${opt.value}`,
                    checked: selected.includes(opt.value),
                    label: opt.label,
                    color: opt.color,
                    count: opt.count,
                    onClick: FilterMenuBodyMsg.ToggledOption({
                      facet: drilledFacet.id,
                      value: opt.value,
                    }),
                  }),
                ),
                drilledFacet.dateRangePicker !== undefined &&
                  renderCustomDateRangeSection(h, {
                    from: model.customFrom,
                    to: model.customTo,
                    max: drilledFacet.dateRangePicker.max,
                    maxDays: drilledFacet.dateRangePicker.maxDays ?? 366,
                    onFrom: (value) => FilterMenuBodyMsg.UpdatedCustomFrom({ value }),
                    onTo: (value) => FilterMenuBodyMsg.UpdatedCustomTo({ value }),
                    onApply: FilterMenuBodyMsg.AppliedCustomRange({ facet: drilledFacet.id }),
                  }),
              );
          })()
        : (() => {
            const matchingFacets =
              trimmed === ""
                ? h.props.facets
                : h.props.facets.filter((f) => f.label.toLowerCase().includes(trimmed));

            const directOptionHits =
              trimmed === ""
                ? []
                : h.props.facets.flatMap((facet) =>
                    facet.options
                      .filter((opt) => opt.label.toLowerCase().includes(trimmed))
                      .map((opt) => ({ facet, opt })),
                  );

            return h.div.class("max-h-64 overflow-y-auto p-1").children(
              matchingFacets.length === 0 &&
                directOptionHits.length === 0 &&
                h.div
                  .class("px-2.5 py-4 text-center text-xs text-ink-tertiary")
                  .children(t("collection.filterEmpty")),
              ...matchingFacets.map((facet) => {
                const selectedCount = selectedValuesFor(facet.id).length;
                return h.button
                  .key(`facet-${facet.id}`)
                  .attrs({ type: "button" })
                  .class(
                    "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 " +
                      "text-left text-xs text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                  )
                  .on("click", FilterMenuBodyMsg.DrilledFacet({ facetId: facet.id }))
                  .children(
                    icon(h, resolveCollectionIcon(facet.icon), {
                      class: "size-3.5 text-ink-tertiary",
                    }),
                    h.span.class("min-w-0 flex-1 truncate").children(facet.label),
                    selectedCount > 0 &&
                      h.span
                        .class("text-[11px] font-medium text-brand tabular-nums")
                        .children(String(selectedCount)),
                    icon(h, ChevronRight, {
                      class: "size-3 shrink-0 text-ink-tertiary",
                    }),
                  );
              }),
              directOptionHits.length > 0 &&
                h.div
                  .attrs({
                    role: "group",
                    "aria-label": t("collection.filterDirectResults"),
                  })
                  .class("flex flex-col")
                  .children(
                    ...directOptionHits.map(({ facet, opt }) =>
                      renderFilterOptionRow(h, {
                        key: `hit-${facet.id}-${opt.value}`,
                        checked: selectedValuesFor(facet.id).includes(opt.value),
                        prefix: facet.label,
                        label: opt.label,
                        color: opt.color,
                        count: opt.count,
                        onClick: FilterMenuBodyMsg.ToggledOption({
                          facet: facet.id,
                          value: opt.value,
                        }),
                      }),
                    ),
                  ),
            );
          })(),
    );
  },
});

const FilterMenuProps = Schema.Struct({
  open: Schema.Boolean,
  facets: Schema.Array(FilterFacetViewSchema),
  rules: Schema.Array(FilterRuleSchema),
  triggerMode: Schema.Literals(["header", "inline-add"]),
  triggerLabel: Schema.optionalKey(Schema.String),
  badgeCount: Schema.optionalKey(Schema.Int),
});

const FilterMenuMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  SetTipOpen: { open: Schema.Boolean },
  ToggledOption: { facet: Schema.String, value: Schema.String },
});

const FilterMenuEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ToggledValue: { facet: Schema.String, value: Schema.String },
});

/**
 * Drill-down Filter Menu popover (`w-[220px]`, `rounded-canvas`, `0.5px` border,
 * `modal: "trap-focus"` so background document shortcuts never steal Escape/keys
 * while scrolling and outside-click dismissal keep working).
 */
export const FilterMenuPopover = Html.component({
  name: "FilterMenuPopover",
  restore: false,
  props: FilterMenuProps,
  model: Schema.Struct({ tipOpen: Schema.Boolean }),
  message: FilterMenuMsg,
  events: FilterMenuEvents,
}).make({
  init: () => ({ tipOpen: false }),
  update: {
    SetOpen: ($, { open }) =>
      open
        ? $.evolve({ tipOpen: false }).emit(FilterMenuEvents.RequestedOpen())
        : $.evolve({ tipOpen: false }).emit(FilterMenuEvents.RequestedClose()),

    SetTipOpen: ($, { open }) => ($.model.tipOpen === open ? $.model : $.evolve({ tipOpen: open })),

    ToggledOption: ($, { facet, value }) => $.emit(FilterMenuEvents.ToggledValue({ facet, value })),
  },
  subscriptions: ({ model, props }) =>
    resetSuppressedTooltipSub(model.tipOpen, props.open, FilterMenuMsg.SetTipOpen({ open: false })),
  view: (h, model) => {
    const activeRuleCount = h.props.badgeCount ?? h.props.rules.length;
    const triggerAriaLabel = h.props.triggerLabel ?? t("common.filter");
    const triggerId = h.id("filter-trigger");

    const renderPopover = (tooltip?: TooltipParts) =>
      Popover(h, {
        key: `filter-menu-${h.props.triggerMode}`,
        props: {
          open: h.props.open,
          modal: "trap-focus",
          side: "bottom",
          align: h.props.triggerMode === "header" ? "end" : "start",
          sideOffset: 6,
        },
        onEmit: {
          RequestedOpen: () => FilterMenuMsg.SetOpen({ open: true }),
          RequestedClose: () => FilterMenuMsg.SetOpen({ open: false }),
          Settled: () => undefined,
        },
        view: (popover) =>
          h.div.class("inline-flex").children(
            h.props.triggerMode === "header"
              ? popover
                  .trigger({
                    element: (tooltip !== undefined
                      ? tooltip.trigger(
                          h.button.attrs({
                            type: "button",
                            "aria-label": triggerAriaLabel,
                          }),
                        )
                      : h.button.attrs({
                          type: "button",
                          "aria-label": triggerAriaLabel,
                        })
                    )
                      .id(triggerId)
                      .class(
                        cn(
                          buttonVariants({
                            variant: activeRuleCount > 0 ? "pill-active" : "pill",
                            size: "icon-pill",
                          }),
                          "relative",
                        ),
                      ),
                  })
                  .children(
                    icon(h, ListFilter),
                    activeRuleCount > 0 &&
                      h.span
                        .attr("aria-hidden", "true")
                        .class("absolute top-1 right-1 size-1.5 rounded-full bg-brand"),
                  )
              : popover
                  .trigger({
                    element: h.button
                      .id(triggerId)
                      .attrs({
                        type: "button",
                        "aria-label": t("collection.addFilter"),
                      })
                      .class(
                        buttonVariants({
                          variant: "pill",
                          size: "icon-xs",
                        }),
                      ),
                  })
                  .children(icon(h, Plus, { class: "size-3" })),
            PopoverPortal(h, popover)?.children(
              PopoverPositioner(h, popover).children(
                PopoverPopup(h, popover, { size: "filter" }).children(
                  FilterMenuBody(h, {
                    key: "filter-menu-body",
                    props: {
                      facets: [...h.props.facets],
                      rules: [...h.props.rules],
                    },
                    onEmit: {
                      ToggledValue: ({ facet, value }) =>
                        FilterMenuMsg.ToggledOption({ facet, value }),
                    },
                  }),
                ),
              ),
            ),
          ),
      });

    return h.props.triggerMode === "header"
      ? PopoverTriggerTooltip(h, {
          key: "filter-header-tooltip",
          open: model.tipOpen,
          popoverOpen: h.props.open,
          label: h.props.triggerLabel ?? t("collection.addFilter"),
          keys: h.props.triggerLabel === undefined ? ["F"] : undefined,
          onTipOpenChange: (open) => FilterMenuMsg.SetTipOpen({ open }),
          renderPopover: (tooltip) => renderPopover(tooltip),
        })
      : renderPopover();
  },
});

const ChipEditorProps = Schema.Struct({
  facet: FilterFacetViewSchema,
  rule: FilterRuleSchema,
});

const ChipEditorMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  ToggledOperator: {},
  ToggledValue: { value: Schema.String },
  UpdatedCustomFrom: { value: Schema.String },
  UpdatedCustomTo: { value: Schema.String },
  AppliedCustomRange: {},
  Removed: {},
});

const ChipEditorEvents = UiSchema.TaggedEnum({
  ToggledOperator: { facet: Schema.String },
  ToggledValue: { facet: Schema.String, value: Schema.String },
  Removed: { facet: Schema.String },
});

/**
 * Editable segmented compound filter chip:
 * `[Icon + Facet] | [is / is not] | [Value(s) popover] | [×]`
 */
const FilterChip = Html.component({
  name: "CollectionFilterChip",
  props: ChipEditorProps,
  model: Schema.Struct({
    open: Schema.Boolean,
    customFrom: Schema.String,
    customTo: Schema.String,
  }),
  message: ChipEditorMsg,
  events: ChipEditorEvents,
}).make({
  init: ({ props }) => ({
    open: false,
    customFrom: props.facet.dateRangePicker?.from ?? "",
    customTo: props.facet.dateRangePicker?.to ?? "",
  }),
  update: {
    SetOpen: ($, { open }) =>
      $.evolve({
        open,
        ...(open && $.props.facet.dateRangePicker !== undefined
          ? {
              customFrom: $.props.facet.dateRangePicker.from,
              customTo: $.props.facet.dateRangePicker.to,
            }
          : {}),
      }),

    ToggledOperator: ($) => $.emit(ChipEditorEvents.ToggledOperator({ facet: $.props.facet.id })),

    ToggledValue: ($, { value }) =>
      $.emit(ChipEditorEvents.ToggledValue({ facet: $.props.facet.id, value })),

    UpdatedCustomFrom: ($, { value }) => $.evolve({ customFrom: value }),

    UpdatedCustomTo: ($, { value }) => $.evolve({ customTo: value }),

    AppliedCustomRange: ($) => {
      const maxDays = $.props.facet.dateRangePicker?.maxDays ?? 366;
      if (!isValidCustomDateRange($.model.customFrom, $.model.customTo, maxDays)) {
        return $.model;
      }
      return $.evolve({ open: false }).emit(
        ChipEditorEvents.ToggledValue({
          facet: $.props.facet.id,
          value: `${$.model.customFrom}..${$.model.customTo}`,
        }),
      );
    },

    Removed: ($) =>
      $.evolve({ open: false }).emit(ChipEditorEvents.Removed({ facet: $.props.facet.id })),
  },
  view: (h, model) => {
    const { facet, rule } = h.props;
    const optionLabels = rule.values.map((v) => formatFilterOptionValueLabel(facet, v));
    const summaryLabel =
      optionLabels.length <= 2
        ? optionLabels.join(", ")
        : `${optionLabels[0]} +${optionLabels.length - 1}`;
    const firstColor =
      rule.values.length === 1
        ? facet.options.find((opt) => opt.value === rule.values[0])?.color
        : undefined;

    return h.div
      .class(
        "inline-flex h-6 items-stretch overflow-hidden rounded-control border-[0.5px] " +
          "border-subtle bg-surface-control text-xs text-ink-primary shadow-xs",
      )
      .children(
        // Segment 1: Facet icon + label
        h.span
          .class(
            "inline-flex items-center gap-1.5 border-r-[0.5px] border-hairline px-2 text-ink-secondary select-none",
          )
          .children(
            icon(h, resolveCollectionIcon(facet.icon), { class: "size-3 text-ink-tertiary" }),
            h.span.children(facet.label),
          ),
        // Segment 2: Clickable operator toggle (is / is not)
        h.button
          .attrs({
            type: "button",
            "aria-label": t("collection.filterToggleOperator", { facet: facet.label }),
          })
          .class(
            "inline-flex cursor-pointer items-center border-r-[0.5px] border-hairline px-1.5 " +
              "text-ink-tertiary transition-[background-color,color] duration-120 " +
              "hover:bg-surface-active hover:text-ink-primary",
          )
          .on("click", ChipEditorMsg.ToggledOperator())
          .children(
            rule.operator === "is"
              ? t("collection.filterOperatorIs")
              : t("collection.filterOperatorIsNot"),
          ),
        // Segment 3: Clickable value selector popover
        Popover(h, {
          key: `chip-popover-${facet.id}`,
          props: {
            open: model.open,
            modal: "trap-focus",
            side: "bottom",
            align: "start",
            sideOffset: 6,
          },
          onEmit: {
            RequestedOpen: () => ChipEditorMsg.SetOpen({ open: true }),
            RequestedClose: () => ChipEditorMsg.SetOpen({ open: false }),
            Settled: () => undefined,
          },
          view: (popover) =>
            h.span.class("inline-flex items-stretch").children(
              popover
                .trigger({
                  element: h.button
                    .attrs({
                      type: "button",
                      "aria-label": t("collection.filterEditValues", { facet: facet.label }),
                    })
                    .class(
                      "inline-flex cursor-pointer items-center gap-1.5 border-r-[0.5px] border-hairline " +
                        "px-2 font-medium text-ink-primary transition-[background-color] duration-120 " +
                        "hover:bg-surface-active",
                    ),
                })
                .children(
                  renderOptionBadge(h, firstColor),
                  h.span.class("max-w-[160px] truncate").children(summaryLabel),
                ),
              PopoverPortal(h, popover)?.children(
                PopoverPositioner(h, popover).children(
                  PopoverPopup(h, popover, { size: "filter" }).children(
                    h.div
                      .attrs({ role: "group", "aria-label": facet.label })
                      .class("max-h-80 overflow-y-auto p-1")
                      .children(
                        ...facet.options.map((opt) =>
                          renderFilterOptionRow(h, {
                            key: `chip-opt-${facet.id}-${opt.value}`,
                            checked: rule.values.includes(opt.value),
                            label: opt.label,
                            color: opt.color,
                            count: opt.count,
                            onClick: ChipEditorMsg.ToggledValue({ value: opt.value }),
                          }),
                        ),
                        facet.dateRangePicker !== undefined &&
                          renderCustomDateRangeSection(h, {
                            from: model.customFrom,
                            to: model.customTo,
                            max: facet.dateRangePicker.max,
                            maxDays: facet.dateRangePicker.maxDays ?? 366,
                            onFrom: (value) => ChipEditorMsg.UpdatedCustomFrom({ value }),
                            onTo: (value) => ChipEditorMsg.UpdatedCustomTo({ value }),
                            onApply: ChipEditorMsg.AppliedCustomRange(),
                          }),
                      ),
                  ),
                ),
              ),
            ),
        }),
        // Segment 4: Remove chip button
        h.button
          .attrs({
            type: "button",
            "aria-label": t("collection.filterRemove", { facet: facet.label }),
          })
          .class(
            "inline-flex w-6 cursor-pointer items-center justify-center text-ink-tertiary " +
              "transition-[background-color,color] duration-120 hover:bg-surface-active hover:text-ink-primary",
          )
          .on("click", ChipEditorMsg.Removed())
          .children(icon(h, X, { class: "size-3" })),
      );
  },
});

const ActiveFilterBarProps = Schema.Struct({
  facets: Schema.Array(FilterFacetViewSchema),
  rules: Schema.Array(FilterRuleSchema),
});

const ActiveFilterBarMsg = UiSchema.TaggedEnum({
  SetAddOpen: { open: Schema.Boolean },
  ToggledOperator: { facet: Schema.String },
  ToggledValue: { facet: Schema.String, value: Schema.String },
  RemovedFacet: { facet: Schema.String },
  ClearedAll: {},
});

const ActiveFilterBarEvents = UiSchema.TaggedEnum({
  ToggledOperator: { facet: Schema.String },
  ToggledValue: { facet: Schema.String, value: Schema.String },
  RemovedFacet: { facet: Schema.String },
  ClearedAll: {},
});

/**
 * Inset rounded Active Filter Card (`mx-2 mb-1.5 min-h-[45px] rounded-control
 * border-[0.5px] border-hairline bg-surface-subtle p-2.5`) mounted only when
 * at least one filter rule is active.
 */
export const ActiveFilterCard = Html.component({
  name: "ActiveFilterCard",
  props: ActiveFilterBarProps,
  model: Schema.Struct({ addOpen: Schema.Boolean }),
  message: ActiveFilterBarMsg,
  events: ActiveFilterBarEvents,
}).make({
  init: () => ({ addOpen: false }),
  update: {
    SetAddOpen: ($, { open }) => $.evolve({ addOpen: open }),

    ToggledOperator: ($, { facet }) => $.emit(ActiveFilterBarEvents.ToggledOperator({ facet })),

    ToggledValue: ($, { facet, value }) => {
      const targetRule = $.props.rules.find((r) => r.facet === facet);
      const removesLastRule =
        $.props.rules.length === 1 &&
        targetRule !== undefined &&
        targetRule.values.length === 1 &&
        targetRule.values[0] === value;
      return (removesLastRule ? $.evolve({ addOpen: false }) : $).emit(
        ActiveFilterBarEvents.ToggledValue({ facet, value }),
      );
    },

    RemovedFacet: ($, { facet }) => {
      const removesLastRule = $.props.rules.every((r) => r.facet === facet);
      return (removesLastRule ? $.evolve({ addOpen: false }) : $).emit(
        ActiveFilterBarEvents.RemovedFacet({ facet }),
      );
    },

    ClearedAll: ($) => $.evolve({ addOpen: false }).emit(ActiveFilterBarEvents.ClearedAll()),
  },
  view: (h, model) => {
    if (h.props.rules.length === 0) {
      return h.div.class("hidden");
    }
    const facetById = new Map(h.props.facets.map((f) => [f.id, f]));

    return h.div
      .attrs({ role: "region", "aria-label": t("common.filter") })
      .class(
        "mx-2 mb-1.5 flex min-h-[45px] shrink-0 flex-wrap items-center gap-1.5 rounded-control " +
          "border-[0.5px] border-hairline bg-surface-subtle p-2.5 " +
          "animate-[peal-fade-slide-down_150ms_var(--peal-ease-out)]",
      )
      .children(
        ...h.props.rules.flatMap((rule) => {
          const facet = facetById.get(rule.facet);
          if (facet === undefined) {
            return [];
          }
          return [
            FilterChip(h, {
              key: `chip-${rule.facet}`,
              props: { facet, rule },
              onEmit: {
                ToggledOperator: ({ facet: f }) => ActiveFilterBarMsg.ToggledOperator({ facet: f }),
                ToggledValue: ({ facet: f, value }) =>
                  ActiveFilterBarMsg.ToggledValue({ facet: f, value }),
                Removed: ({ facet: f }) => ActiveFilterBarMsg.RemovedFacet({ facet: f }),
              },
            }),
          ];
        }),
        FilterMenuPopover(h, {
          key: "inline-add-filter",
          props: {
            open: model.addOpen && h.props.rules.length > 0,
            facets: h.props.facets,
            rules: h.props.rules,
            triggerMode: "inline-add",
          },
          onEmit: {
            RequestedOpen: () => ActiveFilterBarMsg.SetAddOpen({ open: true }),
            RequestedClose: () => ActiveFilterBarMsg.SetAddOpen({ open: false }),
            ToggledValue: ({ facet, value }) => ActiveFilterBarMsg.ToggledValue({ facet, value }),
          },
        }),
        h.div.class("ml-auto flex items-center gap-1.5").children(
          Button(h, {
            variant: "pill",
            size: "pill-compact",
            onPress: ActiveFilterBarMsg.ClearedAll(),
          }).children(t("collection.filterClearAll")),
        ),
      );
  },
});

/**
 * Quiet bottom footer rendered beneath a filtered list when items are hidden
 * by active filter rules (`"N items hidden by filters   Clear filters ×"`).
 */
export const FilteredFooter = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly hiddenCount: number;
    readonly onClear: Msg;
  },
): View.Content<Msg> | undefined => {
  if (options.hiddenCount <= 0) {
    return undefined;
  }
  const message =
    options.hiddenCount === 1
      ? t("collection.filterHiddenSingular", { count: 1 })
      : t("collection.filterHiddenPlural", { count: options.hiddenCount });

  return h.div
    .class(
      "mx-2 mt-2 mb-4 flex items-center justify-center gap-3 py-2 text-xs text-ink-tertiary select-none",
    )
    .children(
      h.span.children(message),
      h.button
        .attrs({ type: "button" })
        .class(
          "inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-xs " +
            "font-medium text-ink-secondary hover:bg-surface-active hover:text-ink-primary",
        )
        .on("click", options.onClear)
        .children(t("collection.filterClearFilters"), icon(h, X, { class: "size-3" })),
    );
};

export const buildFacetViews = <T>(
  items: ReadonlyArray<T>,
  rules: ReadonlyArray<FilterRule>,
  facets: ReadonlyArray<FacetSpec<T> & { readonly icon: CollectionIcon }>,
): ReadonlyArray<FilterFacetView> =>
  facets.map((facet) => {
    const counts = countFacetOptions(items, rules, facet.id, facets);
    return {
      id: facet.id,
      label: facet.label,
      icon: facet.icon,
      options: facet.options.map((opt) => ({
        value: opt.value,
        label: opt.label,
        ...(opt.color === undefined ? {} : { color: opt.color }),
        count: counts.get(opt.value) ?? 0,
      })),
    };
  });
