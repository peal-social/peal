import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { BarChart3, Plus, RotateCcw, TrendingUp, X } from "lucide";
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
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { Separator } from "#ui/separator";
import {
  AnalyticsChartDimensionSchema,
  AnalyticsChartKindSchema,
  AnalyticsChartMetricSchema,
  type AnalyticsWidget,
  AnalyticsWidgetSchema,
  AnalyticsWidgetSpanSchema,
  chartPresets,
  defaultTitleForChart,
  dimensionLabelOf,
  kindLabelOf,
  metricLabelOf,
  validKindsForDimension,
  validMetricsForDimension,
} from "./dashboard.ts";

const isString = Schema.is(Schema.String);

const ChannelOptionSchema = Schema.Struct({
  id: SocialAccountId,
  label: Schema.String,
});

const AddChartDialogProps = Schema.Struct({
  open: Schema.Boolean,
  customized: Schema.Boolean,
  channels: Schema.Array(ChannelOptionSchema),
  nextSeq: Schema.Int,
});

const AddChartDialogModel = Schema.Struct({
  title: Schema.String,
  dimension: AnalyticsChartDimensionSchema,
  kind: AnalyticsChartKindSchema,
  metric: AnalyticsChartMetricSchema,
  span: AnalyticsWidgetSpanSchema,
  channelId: Schema.NullOr(SocialAccountId),
  openSelect: Schema.NullOr(Schema.Literals(["dimension", "kind", "metric", "span", "channel"])),
});

const AddChartDialogMsg = UiSchema.TaggedEnum({
  Closed: {},
  PickedPreset: {
    title: Schema.String,
    kind: AnalyticsChartKindSchema,
    dimension: AnalyticsChartDimensionSchema,
    metric: AnalyticsChartMetricSchema,
    span: AnalyticsWidgetSpanSchema,
  },
  UpdatedTitle: { value: Schema.String },
  PickedDimension: { dimension: AnalyticsChartDimensionSchema },
  PickedKind: { kind: AnalyticsChartKindSchema },
  PickedMetric: { metric: AnalyticsChartMetricSchema },
  PickedSpan: { span: AnalyticsWidgetSpanSchema },
  PickedChannel: { channelId: Schema.NullOr(SocialAccountId) },
  SetOpenSelect: {
    select: Schema.NullOr(Schema.Literals(["dimension", "kind", "metric", "span", "channel"])),
  },
  SubmittedCustom: {},
  RequestedReset: {},
});

const AddChartDialogEvents = UiSchema.TaggedEnum({
  Closed: {},
  AddedWidget: { widget: AnalyticsWidgetSchema },
  ResetDefaults: {},
});

const initialBuilderModel = (): typeof AddChartDialogModel.Type => ({
  title: "",
  dimension: "daily",
  kind: "area",
  metric: "reach",
  span: "half",
  channelId: null,
  openSelect: null,
});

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
 * Calm modal for adding starter preset charts or building a custom chart
 * widget (type, breakdown, metric, width, optional channel pin) on Analytics.
 */
export const AddChartDialog = Html.component({
  name: "AddChartDialog",
  restore: false,
  props: AddChartDialogProps,
  model: AddChartDialogModel,
  message: AddChartDialogMsg,
  events: AddChartDialogEvents,
}).make({
  init: () => initialBuilderModel(),
  update: {
    Closed: ($) => $.set(initialBuilderModel()).emit(AddChartDialogEvents.Closed()),

    PickedPreset: ($, { title, kind, dimension, metric, span }) => {
      const widget: AnalyticsWidget = {
        id: `chart-${$.props.nextSeq}-${dimension}-${metric}`,
        title,
        kind,
        dimension,
        metric,
        span,
        channelId: null,
      };
      return $.set(initialBuilderModel()).emit(AddChartDialogEvents.AddedWidget({ widget }));
    },

    UpdatedTitle: ($, { value }) => $.evolve({ title: value }),

    PickedDimension: ($, { dimension }) => {
      const validMetrics = validMetricsForDimension(dimension);
      const validKinds = validKindsForDimension(dimension);
      const nextMetric = validMetrics.includes($.model.metric)
        ? $.model.metric
        : (validMetrics[0] ?? "views");
      const nextKind = validKinds.includes($.model.kind) ? $.model.kind : (validKinds[0] ?? "area");
      return $.evolve({
        dimension,
        metric: nextMetric,
        kind: nextKind,
        openSelect: null,
      });
    },

    PickedKind: ($, { kind }) => $.evolve({ kind, openSelect: null }),

    PickedMetric: ($, { metric }) => $.evolve({ metric, openSelect: null }),

    PickedSpan: ($, { span }) => $.evolve({ span, openSelect: null }),

    PickedChannel: ($, { channelId }) => $.evolve({ channelId, openSelect: null }),

    SetOpenSelect: ($, { select }) => $.evolve({ openSelect: select }),

    SubmittedCustom: ($) => {
      const trimmed = $.model.title.trim();
      const title =
        trimmed.length > 0 ? trimmed : defaultTitleForChart($.model.dimension, $.model.metric);
      const widget: AnalyticsWidget = {
        id: `chart-${$.props.nextSeq}-${$.model.dimension}-${$.model.metric}`,
        title,
        kind: $.model.kind,
        dimension: $.model.dimension,
        metric: $.model.metric,
        span: $.model.span,
        channelId: $.model.channelId,
      };
      return $.set(initialBuilderModel()).emit(AddChartDialogEvents.AddedWidget({ widget }));
    },

    RequestedReset: ($) => $.set(initialBuilderModel()).emit(AddChartDialogEvents.ResetDefaults()),
  },
  view: (h, model) => {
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
            DialogPopup(h, dialog, { class: "max-w-[560px]" }).children(
              h.div.class("flex items-start justify-between gap-3").children(
                h.div
                  .class("flex flex-col gap-0.5")
                  .children(
                    DialogTitle(h, dialog).children(t("analytics.dialog.title")),
                    DialogDescription(h, dialog).children(t("analytics.dialog.description")),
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
                // Starter preset grid
                h.div.class("flex flex-col gap-2").children(
                  h.span
                    .class("text-[11px] font-medium text-ink-tertiary")
                    .children(t("analytics.dialog.presets")),
                  h.div.class("grid grid-cols-1 gap-1.5 tablet:grid-cols-3").children(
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
                            span: preset.span,
                          }),
                        )
                        .children(
                          icon(h, preset.kind === "area" ? TrendingUp : BarChart3, {
                            class: "size-3.5 shrink-0 text-ink-tertiary",
                          }),
                          h.span
                            .class("min-w-0 flex-1 truncate text-xs font-medium text-ink-primary")
                            .children(preset.title),
                        ),
                    ),
                  ),
                ),
                Separator(h),
                // Custom chart builder
                h.div.class("flex flex-col gap-3").children(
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
                        placeholder: defaultTitleForChart(model.dimension, model.metric),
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
                      items: (["daily", "channel", "post"] as const).map((dim) => ({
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
                      key: "builder-span",
                      label: t("analytics.dialog.fieldWidth"),
                      open: model.openSelect === "span",
                      value: model.span,
                      items: [
                        { value: "half", label: t("analytics.dialog.widthHalf") },
                        { value: "full", label: t("analytics.dialog.widthFull") },
                      ],
                      onOpenChange: (open) =>
                        AddChartDialogMsg.SetOpenSelect({ select: open ? "span" : null }),
                      onPick: (raw) => {
                        const decoded = Schema.decodeUnknownOption(AnalyticsWidgetSpanSchema)(raw);
                        return Option.isSome(decoded)
                          ? AddChartDialogMsg.PickedSpan({ span: decoded.value })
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
                  }).children(icon(h, Plus, { class: "size-3.5" }), t("analytics.dialog.add")),
                ),
              ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
