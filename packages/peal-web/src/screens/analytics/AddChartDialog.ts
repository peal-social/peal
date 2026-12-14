import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  Activity,
  BarChart3,
  Check,
  Inbox,
  Link2,
  Plus,
  RotateCcw,
  Table2,
  TrendingUp,
  X,
} from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Input } from "#ui/input";
import { type WidgetColSpan, WidgetColSpanSchema, WidgetRowSpanSchema } from "#ui/resize-handle";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { Separator } from "#ui/separator";
import {
  AnalyticsChartDimensionSchema,
  type AnalyticsChartKind,
  AnalyticsChartKindSchema,
  AnalyticsChartMetricSchema,
  type AnalyticsWidget,
  AnalyticsWidgetSchema,
  chartPresets,
  colSpanLabelOf,
  defaultRowSpanForKind,
  defaultTitleForChart,
  dimensionLabelOf,
  kindLabelOf,
  metricLabelOf,
  validKindsForDimension,
  validMetricsForDimension,
} from "./dashboard.ts";

const isString = Schema.is(Schema.String);
const isColSpan = Schema.is(WidgetColSpanSchema);

const COL_SPAN_CHOICES: ReadonlyArray<WidgetColSpan> = [3, 4, 6, 8, 12];

const ChannelOptionSchema = Schema.Struct({
  id: SocialAccountId,
  label: Schema.String,
});

const AddChartDialogProps = Schema.Struct({
  open: Schema.Boolean,
  customized: Schema.Boolean,
  channels: Schema.Array(ChannelOptionSchema),
  nextSeq: Schema.Int,
  editingWidget: Schema.NullOr(AnalyticsWidgetSchema),
});

const AddChartDialogModel = Schema.Struct({
  title: Schema.String,
  dimension: AnalyticsChartDimensionSchema,
  kind: AnalyticsChartKindSchema,
  metric: AnalyticsChartMetricSchema,
  colSpan: WidgetColSpanSchema,
  channelId: Schema.NullOr(SocialAccountId),
  openSelect: Schema.NullOr(Schema.Literals(["dimension", "kind", "metric", "colSpan", "channel"])),
});

const AddChartDialogMsg = UiSchema.TaggedEnum({
  Closed: {},
  PickedPreset: {
    title: Schema.String,
    kind: AnalyticsChartKindSchema,
    dimension: AnalyticsChartDimensionSchema,
    metric: AnalyticsChartMetricSchema,
    colSpan: WidgetColSpanSchema,
    rowSpan: WidgetRowSpanSchema,
  },
  UpdatedTitle: { value: Schema.String },
  PickedDimension: { dimension: AnalyticsChartDimensionSchema },
  PickedKind: { kind: AnalyticsChartKindSchema },
  PickedMetric: { metric: AnalyticsChartMetricSchema },
  PickedColSpan: { colSpan: WidgetColSpanSchema },
  PickedChannel: { channelId: Schema.NullOr(SocialAccountId) },
  SetOpenSelect: {
    select: Schema.NullOr(Schema.Literals(["dimension", "kind", "metric", "colSpan", "channel"])),
  },
  SubmittedCustom: {},
  RequestedReset: {},
});

const AddChartDialogEvents = UiSchema.TaggedEnum({
  Closed: {},
  AddedWidget: { widget: AnalyticsWidgetSchema },
  UpdatedWidget: { widget: AnalyticsWidgetSchema },
  ResetDefaults: {},
});

const initialBuilderModel = (editing: AnalyticsWidget | null): typeof AddChartDialogModel.Type =>
  editing !== null
    ? {
        title: editing.title,
        dimension: editing.dimension,
        kind: editing.kind,
        metric: editing.metric,
        colSpan: editing.colSpan,
        channelId: editing.channelId,
        openSelect: null,
      }
    : {
        title: "",
        dimension: "daily",
        kind: "area",
        metric: "reach",
        colSpan: 6,
        channelId: null,
        openSelect: null,
      };

const presetIconFor = (kind: AnalyticsChartKind, dimension: AnalyticsWidget["dimension"]) => {
  if (dimension === "short-links") {
    return Link2;
  }
  if (dimension === "inbox") {
    return Inbox;
  }
  if (kind === "kpi") {
    return Activity;
  }
  if (kind === "area") {
    return TrendingUp;
  }
  if (kind === "table") {
    return Table2;
  }
  return BarChart3;
};

const renderBuilderSelect = (
  h: Html.H<typeof AddChartDialogMsg.Type>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly open: boolean;
    readonly value: string;
    readonly items: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    readonly onOpenChange: (open: boolean) => typeof AddChartDialogMsg.Type;
    readonly onPick: (value: string) => typeof AddChartDialogMsg.Type | undefined;
  },
) =>
  h.div.class("flex flex-col gap-1").children(
    h.span.class("text-[11px] font-medium text-ink-tertiary").children(options.label),
    Select(h, {
      key: options.key,
      props: {
        open: options.open,
        modal: false,
        value: options.value,
        alignItemWithTrigger: false,
        side: "bottom",
        align: "start",
        sideOffset: 4,
        items: [...options.items],
      },
      onEmit: {
        RequestedOpen: () => options.onOpenChange(true),
        RequestedClose: () => options.onOpenChange(false),
        Picked: ({ value }) => (isString(value) ? options.onPick(value) : undefined),
        Settled: () => undefined,
      },
      view: (select) =>
        h.div.class("inline-flex w-full").children(
          SelectTrigger(h, select, {
            label: options.label,
            class: "w-full justify-between",
          }),
          select.mounted &&
            SelectPositioner(h, select).children(
              SelectPopup(h, select, { label: options.label }).children(
                ...options.items.map((item) =>
                  SelectItem(h, select, { value: item.value, label: item.label }),
                ),
              ),
            ),
        ),
    }),
  );

/**
 * Unified modal for adding starter preset widgets OR configuring an existing
 * widget (data source, metric, visualization, width, optional account pin).
 */
export const AddChartDialog = Html.component({
  name: "AddChartDialog",
  restore: false,
  props: AddChartDialogProps,
  model: AddChartDialogModel,
  message: AddChartDialogMsg,
  events: AddChartDialogEvents,
}).make({
  init: ({ props }) => initialBuilderModel(props.editingWidget),
  update: {
    Closed: ($) => $.set(initialBuilderModel(null)).emit(AddChartDialogEvents.Closed()),

    PickedPreset: ($, { title, kind, dimension, metric, colSpan, rowSpan }) => {
      const widget: AnalyticsWidget = {
        id: `widget-${$.props.nextSeq}-${dimension}-${metric}`,
        title,
        kind,
        dimension,
        metric,
        colSpan,
        rowSpan,
        channelId: null,
        platform: null,
      };
      return $.set(initialBuilderModel(null)).emit(AddChartDialogEvents.AddedWidget({ widget }));
    },

    UpdatedTitle: ($, { value }) => $.evolve({ title: value }),

    PickedDimension: ($, { dimension }) => {
      const validMetrics = validMetricsForDimension(dimension);
      const validKinds = validKindsForDimension(dimension);
      const nextMetric = validMetrics.includes($.model.metric)
        ? $.model.metric
        : (validMetrics[0] ?? "views");
      const nextKind = validKinds.includes($.model.kind) ? $.model.kind : (validKinds[0] ?? "area");
      let nextColSpan: WidgetColSpan = $.model.colSpan;
      if (dimension === "kpi") {
        nextColSpan = 3;
      } else if (nextKind === "table") {
        nextColSpan = 12;
      }
      return $.evolve({
        dimension,
        metric: nextMetric,
        kind: nextKind,
        colSpan: nextColSpan,
        openSelect: null,
      });
    },

    PickedKind: ($, { kind }) => $.evolve({ kind, openSelect: null }),

    PickedMetric: ($, { metric }) => $.evolve({ metric, openSelect: null }),

    PickedColSpan: ($, { colSpan }) => $.evolve({ colSpan, openSelect: null }),

    PickedChannel: ($, { channelId }) => $.evolve({ channelId, openSelect: null }),

    SetOpenSelect: ($, { select }) => $.evolve({ openSelect: select }),

    SubmittedCustom: ($) => {
      const editing = $.props.editingWidget;
      const trimmed = $.model.title.trim();
      const title =
        trimmed.length > 0
          ? trimmed
          : defaultTitleForChart($.model.dimension, $.model.metric, $.model.kind);
      if (editing !== null) {
        const updated: AnalyticsWidget = {
          ...editing,
          title,
          kind: $.model.kind,
          dimension: $.model.dimension,
          metric: $.model.metric,
          colSpan: $.model.colSpan,
          rowSpan:
            editing.kind !== $.model.kind ? defaultRowSpanForKind($.model.kind) : editing.rowSpan,
          channelId: $.model.channelId,
        };
        return $.set(initialBuilderModel(null)).emit(
          AddChartDialogEvents.UpdatedWidget({ widget: updated }),
        );
      }
      const widget: AnalyticsWidget = {
        id: `widget-${$.props.nextSeq}-${$.model.dimension}-${$.model.metric}`,
        title,
        kind: $.model.kind,
        dimension: $.model.dimension,
        metric: $.model.metric,
        colSpan: $.model.colSpan,
        rowSpan: defaultRowSpanForKind($.model.kind),
        channelId: $.model.channelId,
        platform: null,
      };
      return $.set(initialBuilderModel(null)).emit(AddChartDialogEvents.AddedWidget({ widget }));
    },

    RequestedReset: ($) =>
      $.set(initialBuilderModel(null)).emit(AddChartDialogEvents.ResetDefaults()),
  },
  view: (h, model) => {
    const editing = h.props.editingWidget;
    const isEditing = editing !== null;
    const presets = chartPresets();
    const metrics = validMetricsForDimension(model.dimension);
    const kinds = validKindsForDimension(model.dimension);
    const channelItems = [
      { value: "__all__", label: t("analytics.dialog.allFilteredChannels") },
      ...h.props.channels.map((c) => ({ value: c.id, label: c.label })),
    ];

    return Dialog(h, {
      key: "add-analytics-chart-dialog",
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => AddChartDialogMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog, { class: "max-w-[580px]" }).children(
              h.div.class("flex items-start justify-between gap-3").children(
                h.div
                  .class("flex flex-col gap-0.5")
                  .children(
                    DialogTitle(h, dialog).children(
                      isEditing ? t("analytics.dialog.editTitle") : t("analytics.dialog.title"),
                    ),
                    DialogDescription(h, dialog).children(
                      isEditing
                        ? t("analytics.dialog.editDescription")
                        : t("analytics.dialog.description"),
                    ),
                  ),
                Button(h, {
                  variant: "pill-ghost",
                  size: "icon-xs",
                  onPress: AddChartDialogMsg.Closed(),
                })
                  .attr("aria-label", t("common.close"))
                  .children(icon(h, X, { class: "size-3.5" })),
              ),
              h.div.class("mt-4 flex flex-col gap-4").children(
                !isEditing &&
                  h.div.class("flex flex-col gap-2").children(
                    h.span
                      .class("text-[11px] font-medium text-ink-tertiary")
                      .children(t("analytics.dialog.presets")),
                    h.div
                      .class(
                        "grid max-h-[208px] grid-cols-1 gap-1.5 overflow-y-auto tablet:grid-cols-3",
                      )
                      .children(
                        ...presets.map((preset) =>
                          h.button
                            .key(`preset-${preset.presetId}`)
                            .attrs({ type: "button" })
                            .class(
                              cn(
                                "rounded-control flex cursor-pointer items-center gap-2 border-[0.5px] " +
                                  "border-hairline bg-surface-overlay-control/60 px-2.5 py-2 text-left " +
                                  "hover:border-subtle hover:bg-surface-overlay-active transition-colors duration-120",
                              ),
                            )
                            .on(
                              "click",
                              AddChartDialogMsg.PickedPreset({
                                title: preset.title,
                                kind: preset.kind,
                                dimension: preset.dimension,
                                metric: preset.metric,
                                colSpan: preset.colSpan,
                                rowSpan: preset.rowSpan,
                              }),
                            )
                            .children(
                              icon(h, presetIconFor(preset.kind, preset.dimension), {
                                class: "size-3.5 shrink-0 text-ink-tertiary",
                              }),
                              h.span
                                .class(
                                  "min-w-0 flex-1 truncate text-xs font-medium text-ink-primary",
                                )
                                .children(preset.title),
                            ),
                        ),
                      ),
                  ),
                !isEditing && Separator(h),
                // Custom / Configure widget form
                h.div.class("flex flex-col gap-3").children(
                  !isEditing &&
                    h.span
                      .class("text-[11px] font-medium text-ink-tertiary")
                      .children(t("analytics.dialog.custom")),
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attrs({ for: "analytics-chart-title" })
                      .class("text-[11px] font-medium text-ink-tertiary")
                      .children(t("analytics.dialog.fieldTitle")),
                    Input(h, {
                      element: h.input.attrs({
                        id: "analytics-chart-title",
                        name: "chart-title",
                        placeholder: defaultTitleForChart(
                          model.dimension,
                          model.metric,
                          model.kind,
                        ),
                      }),
                      props: {
                        value: model.title,
                      },
                      onUpdate: ({ value }) => AddChartDialogMsg.UpdatedTitle({ value }),
                    }),
                  ),
                  h.div.class("grid grid-cols-2 gap-2.5").children(
                    renderBuilderSelect(h, {
                      key: "builder-dimension",
                      label: t("analytics.dialog.fieldDimension"),
                      open: model.openSelect === "dimension",
                      value: model.dimension,
                      items: (
                        [
                          "kpi",
                          "daily",
                          "channel",
                          "engagement",
                          "post",
                          "inbox",
                          "short-links",
                        ] as const
                      ).map((dim) => ({
                        value: dim,
                        label: dimensionLabelOf(dim),
                      })),
                      onOpenChange: (open) =>
                        AddChartDialogMsg.SetOpenSelect({ select: open ? "dimension" : null }),
                      onPick: (raw) => {
                        const decoded = Schema.decodeUnknownOption(AnalyticsChartDimensionSchema)(
                          raw,
                        );
                        return Option.isSome(decoded)
                          ? AddChartDialogMsg.PickedDimension({ dimension: decoded.value })
                          : undefined;
                      },
                    }),
                    renderBuilderSelect(h, {
                      key: "builder-metric",
                      label: t("analytics.dialog.fieldMetric"),
                      open: model.openSelect === "metric",
                      value: model.metric,
                      items: metrics.map((m) => ({
                        value: m,
                        label: metricLabelOf(m),
                      })),
                      onOpenChange: (open) =>
                        AddChartDialogMsg.SetOpenSelect({ select: open ? "metric" : null }),
                      onPick: (raw) => {
                        const decoded = Schema.decodeUnknownOption(AnalyticsChartMetricSchema)(raw);
                        return Option.isSome(decoded)
                          ? AddChartDialogMsg.PickedMetric({ metric: decoded.value })
                          : undefined;
                      },
                    }),
                    renderBuilderSelect(h, {
                      key: "builder-kind",
                      label: t("analytics.dialog.fieldKind"),
                      open: model.openSelect === "kind",
                      value: model.kind,
                      items: kinds.map((k) => ({
                        value: k,
                        label: kindLabelOf(k),
                      })),
                      onOpenChange: (open) =>
                        AddChartDialogMsg.SetOpenSelect({ select: open ? "kind" : null }),
                      onPick: (raw) => {
                        const decoded = Schema.decodeUnknownOption(AnalyticsChartKindSchema)(raw);
                        return Option.isSome(decoded)
                          ? AddChartDialogMsg.PickedKind({ kind: decoded.value })
                          : undefined;
                      },
                    }),
                    renderBuilderSelect(h, {
                      key: "builder-col-span",
                      label: t("analytics.dialog.fieldWidth"),
                      open: model.openSelect === "colSpan",
                      value: String(model.colSpan),
                      items: COL_SPAN_CHOICES.map((span) => ({
                        value: String(span),
                        label: colSpanLabelOf(span),
                      })),
                      onOpenChange: (open) =>
                        AddChartDialogMsg.SetOpenSelect({ select: open ? "colSpan" : null }),
                      onPick: (raw) => {
                        const num = Number(raw);
                        return isColSpan(num)
                          ? AddChartDialogMsg.PickedColSpan({ colSpan: num })
                          : undefined;
                      },
                    }),
                  ),
                  h.props.channels.length > 0 &&
                    renderBuilderSelect(h, {
                      key: "builder-channel",
                      label: t("analytics.dialog.fieldChannel"),
                      open: model.openSelect === "channel",
                      value: model.channelId ?? "__all__",
                      items: channelItems,
                      onOpenChange: (open) =>
                        AddChartDialogMsg.SetOpenSelect({ select: open ? "channel" : null }),
                      onPick: (raw) => {
                        if (raw === "__all__") {
                          return AddChartDialogMsg.PickedChannel({ channelId: null });
                        }
                        const decoded = Schema.decodeOption(SocialAccountId)(raw);
                        return Option.isSome(decoded)
                          ? AddChartDialogMsg.PickedChannel({ channelId: decoded.value })
                          : undefined;
                      },
                    }),
                ),
              ),
              DialogFooter(h, { class: "mt-5 flex items-center justify-between gap-2" }).children(
                h.div.children(
                  !isEditing &&
                    h.props.customized &&
                    Button(h, {
                      variant: "pill-ghost",
                      size: "sm",
                      onPress: AddChartDialogMsg.RequestedReset(),
                    }).children(
                      icon(h, RotateCcw, { class: "size-3.5" }),
                      t("analytics.widget.resetDefaults"),
                    ),
                ),
                h.div.class("flex items-center gap-2").children(
                  Button(h, {
                    variant: "secondary",
                    size: "sm",
                    onPress: AddChartDialogMsg.Closed(),
                  }).children(t("common.cancel")),
                  Button(h, {
                    variant: "default",
                    size: "sm",
                    onPress: AddChartDialogMsg.SubmittedCustom(),
                  }).children(
                    icon(h, isEditing ? Check : Plus, { class: "size-3.5" }),
                    isEditing ? t("analytics.dialog.save") : t("analytics.dialog.add"),
                  ),
                ),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
