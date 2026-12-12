import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Popover } from "effect/ui/kit";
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
import { PopoverPopup, PopoverPositioner } from "#ui/popover";

export const FilterOptionViewSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  color: Schema.optionalKey(Schema.String),
  count: Schema.Finite,
});

export type FilterOptionView = typeof FilterOptionViewSchema.Type;

export const FilterFacetViewSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  icon: CollectionIconSchema,
  options: Schema.Array(FilterOptionViewSchema),
});

export type FilterFacetView = typeof FilterFacetViewSchema.Type;

const FilterMenuProps = Schema.Struct({
  open: Schema.Boolean,
  facets: Schema.Array(FilterFacetViewSchema),
  rules: Schema.Array(FilterRuleSchema),
  triggerMode: Schema.Literals(["header", "inline-add"]),
});

const FilterMenuMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  UpdatedQuery: { query: Schema.String },
  DrilledFacet: { facetId: Schema.NullOr(Schema.String) },
  ToggledOption: { facet: Schema.String, value: Schema.String },
});

const FilterMenuEvents = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ToggledValue: { facet: Schema.String, value: Schema.String },
});

const renderOptionBadge = <Msg>(h: Html.H<Msg>, color: string | undefined) =>
  color === undefined
    ? undefined
    : h.span
        .attr("aria-hidden", "true")
        .class("size-2 shrink-0 rounded-full")
        .style({ backgroundColor: color });

/**
 * Drill-down Filter Menu popover (`w-[220px]`, `rounded-canvas`, `0.5px` border).
 * - Level 1: Searchable facet picker + instant direct matches across option values
 * - Level 2: Multi-select value checklist with live per-option item counts
 */
export const FilterMenuPopover = Html.component({
  name: "FilterMenuPopover",
  props: FilterMenuProps,
  model: Schema.Struct({
    query: Schema.String,
    activeFacet: Schema.NullOr(Schema.String),
  }),
  message: FilterMenuMsg,
  events: FilterMenuEvents,
}).make({
  init: () => ({ query: "", activeFacet: null }),
  update: {
    SetOpen: ($, { open }) =>
      open
        ? $.evolve({ query: "", activeFacet: null }).emit(FilterMenuEvents.RequestedOpen())
        : $.evolve({ query: "", activeFacet: null }).emit(FilterMenuEvents.RequestedClose()),
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    DrilledFacet: ($, { facetId }) => $.evolve({ activeFacet: facetId, query: "" }),
    ToggledOption: ($, { facet, value }) => $.emit(FilterMenuEvents.ToggledValue({ facet, value })),
  },
  view: (h, model) => {
    const activeRuleCount = h.props.rules.length;
    const trimmed = model.query.trim().toLowerCase();
    const drilledFacet =
      model.activeFacet === null
        ? undefined
        : h.props.facets.find((f) => f.id === model.activeFacet);

    const selectedValuesFor = (facetId: string): ReadonlyArray<string> =>
      h.props.rules.find((r) => r.facet === facetId)?.values ?? [];

    return Popover(h, {
      key: `filter-menu-${h.props.triggerMode}`,
      props: {
        open: h.props.open,
        side: "bottom",
        align: h.props.triggerMode === "header" ? "end" : "start",
        sideOffset: 6,
      },
      onEmit: (event) => {
        switch (event._tag) {
          case "RequestedOpen":
            return FilterMenuMsg.SetOpen({ open: true });
          case "RequestedClose":
            return FilterMenuMsg.SetOpen({ open: false });
          default:
            return undefined;
        }
      },
      view: (popover) =>
        h.div.class("inline-flex").children(
          h.props.triggerMode === "header"
            ? popover
                .trigger({
                  element: h.button
                    .attrs({
                      type: "button",
                      "aria-label": t("common.filter"),
                    })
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
                  activeRuleCount > 0
                    ? h.span
                        .attr("aria-hidden", "true")
                        .class("absolute top-1 right-1 size-1.5 rounded-full bg-brand")
                    : undefined,
                )
            : popover
                .trigger({
                  element: h.button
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
          popover.portal(h.div)?.children(
            PopoverPositioner(h, popover).children(
              PopoverPopup(h, popover, { size: "filter" }).children(
                // Top header / search input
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
                          .on("click", FilterMenuMsg.DrilledFacet({ facetId: null }))
                          .children(icon(h, ArrowLeft, { class: "size-3.5" })),
                        h.input
                          .attrs({
                            type: "text",
                            "aria-label": drilledFacet.label,
                            placeholder: drilledFacet.label,
                            autofocus: "",
                          })
                          .prop("value", model.query)
                          .class(
                            "h-full w-full min-w-0 border-0 bg-transparent text-xs text-ink-primary " +
                              "placeholder:text-ink-tertiary focus:outline-none",
                          )
                          .on("input", (event) =>
                            FilterMenuMsg.UpdatedQuery({ query: event.value }),
                          ),
                      )
                  : h.div
                      .class(
                        "flex h-9 items-center gap-1.5 border-b-[0.5px] border-hairline px-2.5",
                      )
                      .children(
                        icon(h, Search, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
                        h.input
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
                          .on("input", (event) =>
                            FilterMenuMsg.UpdatedQuery({ query: event.value }),
                          ),
                        Kbd(h, { class: "shrink-0" }).children("F"),
                      ),
                // Body: Level 2 checklist OR Level 1 facet list (+ direct value hits when searching)
                drilledFacet !== undefined
                  ? (() => {
                      const selected = selectedValuesFor(drilledFacet.id);
                      const visibleOptions =
                        trimmed === ""
                          ? drilledFacet.options
                          : drilledFacet.options.filter((opt) =>
                              opt.label.toLowerCase().includes(trimmed),
                            );
                      return h.div
                        .attrs({ role: "group", "aria-label": drilledFacet.label })
                        .class("max-h-64 overflow-y-auto p-1")
                        .children(
                          visibleOptions.length === 0
                            ? h.div
                                .class("px-2.5 py-4 text-center text-xs text-ink-tertiary")
                                .children(t("collection.filterEmpty"))
                            : undefined,
                          ...visibleOptions.map((opt) => {
                            const checked = selected.includes(opt.value);
                            return h.button
                              .key(`opt-${drilledFacet.id}-${opt.value}`)
                              .attrs({
                                type: "button",
                                role: "menuitemcheckbox",
                                "aria-checked": checked ? "true" : "false",
                              })
                              .class(
                                "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 " +
                                  "text-left text-xs text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                              )
                              .on(
                                "click",
                                FilterMenuMsg.ToggledOption({
                                  facet: drilledFacet.id,
                                  value: opt.value,
                                }),
                              )
                              .children(
                                h.span
                                  .attr("aria-hidden", "true")
                                  .class(
                                    cn(
                                      "inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border",
                                      checked
                                        ? "border-brand bg-brand text-brand-foreground"
                                        : "border-control bg-transparent",
                                    ),
                                  )
                                  .children(
                                    checked
                                      ? icon(h, Check, { class: "size-2.5", strokeWidth: 2.5 })
                                      : undefined,
                                  ),
                                renderOptionBadge(h, opt.color),
                                h.span.class("min-w-0 flex-1 truncate").children(opt.label),
                                h.span
                                  .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                                  .children(String(opt.count)),
                              );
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
                        matchingFacets.length === 0 && directOptionHits.length === 0
                          ? h.div
                              .class("px-2.5 py-4 text-center text-xs text-ink-tertiary")
                              .children(t("collection.filterEmpty"))
                          : undefined,
                        ...matchingFacets.map((facet) => {
                          const selectedCount = selectedValuesFor(facet.id).length;
                          return h.button
                            .key(`facet-${facet.id}`)
                            .attrs({ type: "button" })
                            .class(
                              "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 " +
                                "text-left text-xs text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                            )
                            .on("click", FilterMenuMsg.DrilledFacet({ facetId: facet.id }))
                            .children(
                              icon(h, resolveCollectionIcon(facet.icon), {
                                class: "size-3.5 text-ink-tertiary",
                              }),
                              h.span.class("min-w-0 flex-1 truncate").children(facet.label),
                              selectedCount > 0
                                ? h.span
                                    .class("text-[11px] font-medium text-brand tabular-nums")
                                    .children(String(selectedCount))
                                : undefined,
                              icon(h, ChevronRight, {
                                class: "size-3 shrink-0 text-ink-tertiary",
                              }),
                            );
                        }),
                        ...directOptionHits.map(({ facet, opt }) => {
                          const checked = selectedValuesFor(facet.id).includes(opt.value);
                          return h.button
                            .key(`hit-${facet.id}-${opt.value}`)
                            .attrs({
                              type: "button",
                              role: "menuitemcheckbox",
                              "aria-checked": checked ? "true" : "false",
                            })
                            .class(
                              "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 " +
                                "text-left text-xs text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                            )
                            .on(
                              "click",
                              FilterMenuMsg.ToggledOption({
                                facet: facet.id,
                                value: opt.value,
                              }),
                            )
                            .children(
                              renderOptionBadge(h, opt.color),
                              h.span
                                .class("shrink-0 text-[11px] text-ink-tertiary")
                                .children(`${facet.label}:`),
                              h.span.class("min-w-0 flex-1 truncate").children(opt.label),
                              h.span
                                .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                                .children(String(opt.count)),
                            );
                        }),
                      );
                    })(),
              ),
            ),
          ),
        ),
    });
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
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ChipEditorMsg,
  events: ChipEditorEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => $.evolve({ open }),
    ToggledOperator: ($) => $.emit(ChipEditorEvents.ToggledOperator({ facet: $.props.facet.id })),
    ToggledValue: ($, { value }) =>
      $.emit(ChipEditorEvents.ToggledValue({ facet: $.props.facet.id, value })),
    Removed: ($) =>
      $.evolve({ open: false }).emit(ChipEditorEvents.Removed({ facet: $.props.facet.id })),
  },
  view: (h, model) => {
    const { facet, rule } = h.props;
    const optionLabels = rule.values.map(
      (v) => facet.options.find((opt) => opt.value === v)?.label ?? v,
    );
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
            side: "bottom",
            align: "start",
            sideOffset: 6,
          },
          onEmit: (event) => {
            switch (event._tag) {
              case "RequestedOpen":
                return ChipEditorMsg.SetOpen({ open: true });
              case "RequestedClose":
                return ChipEditorMsg.SetOpen({ open: false });
              default:
                return undefined;
            }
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
              popover.portal(h.div)?.children(
                PopoverPositioner(h, popover).children(
                  PopoverPopup(h, popover, { size: "filter" }).children(
                    h.div
                      .attrs({ role: "group", "aria-label": facet.label })
                      .class("max-h-64 overflow-y-auto p-1")
                      .children(
                        ...facet.options.map((opt) => {
                          const checked = rule.values.includes(opt.value);
                          return h.button
                            .key(`chip-opt-${facet.id}-${opt.value}`)
                            .attrs({
                              type: "button",
                              role: "menuitemcheckbox",
                              "aria-checked": checked ? "true" : "false",
                            })
                            .class(
                              "flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 " +
                                "text-left text-xs text-ink-secondary hover:bg-surface-overlay-control hover:text-ink-primary",
                            )
                            .on("click", ChipEditorMsg.ToggledValue({ value: opt.value }))
                            .children(
                              h.span
                                .attr("aria-hidden", "true")
                                .class(
                                  cn(
                                    "inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border",
                                    checked
                                      ? "border-brand bg-brand text-brand-foreground"
                                      : "border-control bg-transparent",
                                  ),
                                )
                                .children(
                                  checked
                                    ? icon(h, Check, { class: "size-2.5", strokeWidth: 2.5 })
                                    : undefined,
                                ),
                              renderOptionBadge(h, opt.color),
                              h.span.class("min-w-0 flex-1 truncate").children(opt.label),
                              h.span
                                .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                                .children(String(opt.count)),
                            );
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
    ToggledValue: ($, { facet, value }) =>
      $.emit(ActiveFilterBarEvents.ToggledValue({ facet, value })),
    RemovedFacet: ($, { facet }) => $.emit(ActiveFilterBarEvents.RemovedFacet({ facet })),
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
          "border-[0.5px] border-hairline bg-surface-subtle p-2.5",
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
            open: model.addOpen,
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
