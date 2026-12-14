import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArrowLeft, ExternalLink, Link2, X } from "lucide";
import { engagementOf, engagementRateOf } from "peal-domain-analytics/Metrics";
import type { PostRow, SocialAccountDayRow } from "peal-domain-analytics/Snapshots";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { PostId } from "peal-domain-shared/Post.id";
import type { ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import type { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { platformMetaOf, shortEntityCode, webAddress } from "#lib/platforms";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import { Checkbox, CheckboxRoot } from "#ui/checkbox";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";
import { Switch } from "#ui/switch";
import {
  type InsightsAggregation,
  type InsightsConfig,
  type InsightsOption,
  aggregationOptions,
  granularityOptions,
  isDateSlice,
  isDistributionMeasure,
  measureOptionsForDataset,
  segmentOptionsFor,
  sliceOptionsForDataset,
} from "./engine.ts";
import {
  type AnalyticsDataset,
  type RosterSummary,
  formatCount,
  formatRate,
  shortLinkPath,
} from "./shared.ts";
import { ShortLinkClicksInspector } from "./ShortLinkClicksInspector.ts";

const accountSummaryOf = (
  id: string,
  roster: Readonly<Record<string, RosterSummary>>,
): RosterSummary => roster[id] ?? { label: id.slice(0, 8), color: "var(--peal-accent)" };

const InsightsSelectItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const InsightsSelectProps = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  items: Schema.Array(InsightsSelectItemSchema),
  align: Schema.optionalKey(Schema.Literals(["start", "end"])),
  triggerClass: Schema.optionalKey(Schema.String),
});

const InsightsSelectMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  Picked: { value: Schema.String },
});

const InsightsSelectEvents = UiSchema.TaggedEnum({
  Changed: { value: Schema.String },
});

const isSelectString = Schema.is(Schema.String);

/**
 * Self-contained controlled `#ui/select` wrapper for Insights config controls
 * (reused in both the full-screen `InsightsRail` and compact `PostsInsightsLens`).
 */
export const InsightsSelect = Html.component({
  name: "InsightsSelect",
  restore: false,
  props: InsightsSelectProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: InsightsSelectMsg,
  events: InsightsSelectEvents,
}).make({
  init: () => ({ open: false }),
  update: {
    SetOpen: ($, { open }) => $.evolve({ open }),

    Picked: ($, { value }) =>
      $.evolve({ open: false }).emit(InsightsSelectEvents.Changed({ value })),
  },
  view: (h, model) =>
    Select(h, {
      key: `select-${h.props.label}`,
      props: {
        open: model.open,
        value: h.props.value,
        items: h.props.items.map((item) => ({ value: item.id, label: item.label })),
        side: "bottom",
        align: h.props.align ?? "end",
        sideOffset: 4,
      },
      onEmit: {
        RequestedOpen: () => InsightsSelectMsg.SetOpen({ open: true }),
        RequestedClose: () => InsightsSelectMsg.SetOpen({ open: false }),
        Picked: ({ value }) =>
          isSelectString(value) ? InsightsSelectMsg.Picked({ value }) : undefined,
        Settled: () => undefined,
      },
      view: (sel) =>
        h.div.class("relative inline-flex").children(
          SelectTrigger(h, sel, {
            label: h.props.label,
            variant: "field",
            size: "sm",
            class: cn(
              "border-subtle bg-surface-control h-[30px] w-[156px] font-medium",
              h.props.triggerClass,
            ),
          }),
          sel.mounted &&
            SelectPositioner(h, sel).children(
              SelectPopup(h, sel, { label: h.props.label }).children(
                ...h.props.items.map((item) =>
                  SelectItem(h, sel, { value: item.id, label: item.label }),
                ),
              ),
            ),
        ),
    }),
});

export interface DrilldownHeader {
  readonly sliceLabel: string;
  readonly sliceColor: string;
  readonly segmentLabel: string | null;
  readonly segmentColor: string | null;
  readonly recordCount: number;
}

export interface InsightsRailOptions<Msg> {
  readonly dataset: AnalyticsDataset;
  readonly config: InsightsConfig;
  readonly isCustomized: boolean;
  readonly drilldown: DrilldownHeader | null;
  readonly drillPosts: ReadonlyArray<PostRow>;
  readonly drillDays: ReadonlyArray<SocialAccountDayRow>;
  readonly drillThreads: ReadonlyArray<ThreadRow>;
  readonly drillLinks: ReadonlyArray<ListedLink>;
  readonly inspectedShortLinkCode: ShortCode | null;
  readonly roster: Readonly<Record<string, RosterSummary>>;
  readonly onChangeMeasure: (measure: string) => Msg;
  readonly onChangeSlice: (slice: string) => Msg;
  readonly onChangeGranularity: (granularity: string) => Msg;
  readonly onChangeSegment: (segment: string) => Msg;
  readonly onToggleAggregation: (agg: string) => Msg;
  readonly onChangeChartStyle: (style: string) => Msg;
  readonly onToggleHideEmpty: (checked: boolean) => Msg;
  readonly onToggleLogScale: (checked: boolean) => Msg;
  readonly onChangeColorMode: (mode: string) => Msg;
  readonly onSaveDefault: Msg;
  readonly onResetDefault: Msg;
  readonly onCloseDrilldown: Msg;
  readonly onOpenPost: (postId: PostId) => Msg;
  readonly onInspectShortLink: (code: ShortCode | null) => Msg;
}

const renderRailSelect = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    readonly items: ReadonlyArray<InsightsOption>;
    readonly indented?: boolean | undefined;
    readonly onChange: (value: string) => Msg;
  },
) =>
  h.div.class("flex items-center justify-between gap-2").children(
    options.indented === true
      ? h.div
          .class("flex items-center gap-1.5 pl-3 text-xs text-ink-tertiary")
          .children(
            h.span
              .attr("aria-hidden", "true")
              .class("inline-block h-3 w-2.5 rounded-bl-[3px] border-b border-l border-subtle"),
            h.span.children(options.label),
          )
      : h.span.class("text-xs text-ink-secondary").children(options.label),
    InsightsSelect(h, {
      key: options.key,
      props: {
        label: options.label,
        value: options.value,
        items: [...options.items],
      },
      onEmit: {
        Changed: ({ value }) => options.onChange(value),
      },
    }),
  );

/**
 * Fixed 300px right-hand Insights inspector rail that seamlessly morphs between:
 * 1. Composable Query Config (`Measure × Slice × [by Granularity] × Segment / Aggregations`
 *    plus contextual Chart Style, Hide Empty, Log Scale, and Color Palette options).
 * 2. Live Drill-Down Records List when clicking any bar segment or pivot table cell,
 *    with zero page navigation (`Esc` returns straight back to Config).
 */
export const InsightsRail = <Msg>(h: Html.H<Msg>, options: InsightsRailOptions<Msg>) => {
  const { dataset, config, drilldown, roster } = options;

  if (drilldown !== null) {
    const inspectedLink =
      options.inspectedShortLinkCode === null
        ? null
        : (options.drillLinks.find((l) => l.code === options.inspectedShortLinkCode) ??
          (options.drillLinks.length === 1 ? options.drillLinks[0]! : null));

    const renderDrillBody = () => {
      if (dataset === "short-links") {
        if (inspectedLink !== null) {
          const acc = accountSummaryOf(inspectedLink.socialAccountId, roster);
          return h.div.class("flex flex-col gap-3 p-4").children(
            options.drillLinks.length > 1 &&
              Button(h, {
                variant: "ghost",
                size: "sm",
                class: "h-6 self-start px-1.5 text-xs text-ink-secondary",
                onPress: options.onInspectShortLink(null),
              }).children(
                icon(h, ArrowLeft, { class: "size-3" }),
                t("analytics.drilldown.backToList"),
              ),
            ShortLinkClicksInspector(h, {
              key: `drill-short-link-${inspectedLink.code}`,
              props: {
                code: inspectedLink.code,
                channelLabel: acc.label,
                channelColor: acc.color,
                fallbackDestination: inspectedLink.destination,
                fallbackCreatedMs: DateTime.toEpochMillis(inspectedLink.createdAt),
                fallbackDisabled: inspectedLink.disabled,
              },
            }),
          );
        }
        if (options.drillLinks.length === 0) {
          return h.p
            .class("m-0 p-4 text-xs text-ink-tertiary")
            .children(t("analytics.drilldown.empty"));
        }
        return h.div.class("flex flex-col divide-y divide-hairline").children(
          ...options.drillLinks.map((link) => {
            const acc = accountSummaryOf(link.socialAccountId, roster);
            return h.button
              .attrs({ type: "button" })
              .class(
                "flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left " +
                  "transition-colors duration-120 hover:bg-surface-active/60",
              )
              .on("click", options.onInspectShortLink(link.code))
              .children(
                h.div
                  .class("flex min-w-0 flex-col gap-0.5")
                  .children(
                    h.span
                      .class(
                        "inline-flex items-center gap-1.5 text-xs font-medium text-ink-primary",
                      )
                      .children(
                        icon(h, Link2, { class: "size-3 shrink-0 text-ink-tertiary" }),
                        h.span.class("font-mono text-[11px]").children(shortLinkPath(link.code)),
                      ),
                    h.span
                      .class("inline-flex items-center gap-1.5 text-[11px] text-ink-tertiary")
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("size-1.5 shrink-0 rounded-full")
                          .style({ backgroundColor: acc.color }),
                        h.span.class("truncate").children(link.destination),
                      ),
                  ),
                h.span
                  .class("shrink-0 text-xs font-semibold text-ink-primary tabular-nums")
                  .children(link.clicks.toLocaleString("en-US")),
              );
          }),
        );
      }

      if (dataset === "inbox") {
        if (options.drillThreads.length === 0) {
          return h.p
            .class("m-0 p-4 text-xs text-ink-tertiary")
            .children(t("analytics.drilldown.empty"));
        }
        return h.div.class("flex flex-col divide-y divide-hairline").children(
          ...options.drillThreads.map((thread) => {
            const acc = accountSummaryOf(thread.socialAccountId, roster);
            const lastMs = DateTime.toEpochMillis(thread.lastCommentAt ?? thread.publishedAt);
            return h.div
              .class("flex items-center justify-between gap-2 px-4 py-2.5")
              .children(
                h.div
                  .class("flex min-w-0 flex-col gap-0.5")
                  .children(
                    h.span
                      .class(
                        "inline-flex items-center gap-1.5 text-xs font-medium text-ink-primary",
                      )
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("size-2 shrink-0 rounded-full")
                          .style({ backgroundColor: acc.color }),
                        h.span.class("truncate").children(acc.label),
                      ),
                    h.span
                      .class("text-[11px] text-ink-tertiary tabular-nums")
                      .children(`${thread.comments} comments · ${formatShortDate(lastMs)}`),
                  ),
                thread.unanswered > 0
                  ? Badge(h, { variant: "warning" }).children(`${thread.unanswered} unanswered`)
                  : Badge(h, { variant: "neutral" }).children(`${thread.openComments} open`),
              );
          }),
        );
      }

      if (dataset === "audience") {
        if (options.drillDays.length === 0) {
          return h.p
            .class("m-0 p-4 text-xs text-ink-tertiary")
            .children(t("analytics.drilldown.empty"));
        }
        return h.div.class("flex flex-col divide-y divide-hairline").children(
          ...options.drillDays.slice(0, 40).map((day) => {
            const acc = accountSummaryOf(day.socialAccountId, roster);
            return h.div
              .class("flex items-center justify-between gap-2 px-4 py-2")
              .children(
                h.div
                  .class("flex min-w-0 flex-col gap-0.5")
                  .children(
                    h.span
                      .class(
                        "inline-flex items-center gap-1.5 text-xs font-medium text-ink-primary",
                      )
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("size-2 shrink-0 rounded-full")
                          .style({ backgroundColor: acc.color }),
                        h.span.class("truncate").children(acc.label),
                      ),
                    h.span.class("text-[11px] text-ink-tertiary tabular-nums").children(day.day),
                  ),
                h.div
                  .class("flex flex-col items-end text-[11px] tabular-nums")
                  .children(
                    h.span
                      .class("font-medium text-ink-primary")
                      .children(`${formatCount(day.views)} views`),
                    h.span
                      .class("text-ink-tertiary")
                      .children(`${formatCount(day.followers)} followers`),
                  ),
              );
          }),
        );
      }

      if (options.drillPosts.length === 0) {
        return h.p
          .class("m-0 p-4 text-xs text-ink-tertiary")
          .children(t("analytics.drilldown.empty"));
      }
      return h.div.class("flex flex-col divide-y divide-hairline").children(
        ...options.drillPosts.map((post) => {
          const plat = platformMetaOf(post.platform);
          const acc = accountSummaryOf(post.socialAccountId, roster);
          const code = shortEntityCode(post.postId ?? post.targetId);
          const safeLink = webAddress(post.permalink);
          const eng = post.latest === null ? null : engagementOf(post.latest);
          const rate = post.latest === null ? null : engagementRateOf(post.latest);
          const title = `${plat.label} ${code}`;
          return h.div
            .class(
              "flex flex-col gap-1.5 px-4 py-2.5 transition-colors duration-120 hover:bg-surface-active/50",
            )
            .children(
              h.div.class("flex items-center justify-between gap-2").children(
                post.postId !== null
                  ? h.button
                      .attrs({ type: "button" })
                      .class(
                        "inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left " +
                          "text-xs font-medium text-ink-primary hover:text-brand-text",
                      )
                      .on("click", options.onOpenPost(post.postId))
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("size-2 shrink-0 rounded-full")
                          .style({ backgroundColor: plat.color }),
                        h.span.class("truncate").children(title),
                      )
                  : h.span
                      .class(
                        "inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-primary",
                      )
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("size-2 shrink-0 rounded-full")
                          .style({ backgroundColor: plat.color }),
                        h.span.class("truncate").children(title),
                      ),
                safeLink !== null &&
                  h.a
                    .attrs({
                      href: safeLink,
                      target: "_blank",
                      rel: "noopener noreferrer",
                      "aria-label": t("analytics.drilldown.openPost", { title }),
                    })
                    .class(
                      "inline-flex size-6 shrink-0 items-center justify-center rounded-control " +
                        "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                    )
                    .children(icon(h, ExternalLink, { class: "size-3" })),
              ),
              h.div
                .class(
                  "flex items-center justify-between gap-2 text-[11px] text-ink-tertiary tabular-nums",
                )
                .children(
                  h.span
                    .class("truncate")
                    .children(
                      `${acc.label} · ${formatShortDate(DateTime.toEpochMillis(post.publishedAt))}`,
                    ),
                  h.span
                    .class("shrink-0 text-ink-secondary")
                    .children(
                      `${formatCount(post.latest?.impressions ?? null)} imp · ${formatCount(eng)} eng · ${formatRate(rate)}`,
                    ),
                ),
            );
        }),
      );
    };

    return h.aside
      .attrs({
        "aria-label": `${drilldown.sliceLabel}${drilldown.segmentLabel === null ? "" : ` · ${drilldown.segmentLabel}`}`,
        "data-insights-rail": "drilldown",
      })
      .class(
        "flex w-full shrink-0 flex-col border-t-[0.5px] border-hairline bg-canvas " +
          "desktop:w-[300px] desktop:border-t-0 desktop:border-l-[0.5px]",
      )
      .children(
        h.div
          .class(
            "flex h-11 shrink-0 items-center justify-between gap-2 border-b-[0.5px] border-hairline px-4",
          )
          .children(
            h.div
              .class("flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-primary")
              .children(
                h.span
                  .attr("aria-hidden", "true")
                  .class("size-2 shrink-0 rounded-full")
                  .style({ backgroundColor: drilldown.sliceColor }),
                h.span.class("truncate").children(drilldown.sliceLabel),
                drilldown.segmentLabel !== null &&
                  h.span.class("text-ink-quaternary").children("·"),
                drilldown.segmentLabel !== null &&
                  drilldown.segmentColor !== null &&
                  h.span
                    .attr("aria-hidden", "true")
                    .class("size-2 shrink-0 rounded-full")
                    .style({ backgroundColor: drilldown.segmentColor }),
                drilldown.segmentLabel !== null &&
                  h.span.class("truncate").children(drilldown.segmentLabel),
              ),
            Button(h, {
              variant: "ghost",
              size: "icon-xs",
              onPress: options.onCloseDrilldown,
            })
              .attr("aria-label", t("analytics.drilldown.close"))
              .children(icon(h, X, { class: "size-3.5" })),
          ),
        h.div.class("min-h-0 flex-1 overflow-y-auto").children(renderDrillBody()),
      );
  }

  const measureOpts = measureOptionsForDataset(dataset);
  const sliceOpts = sliceOptionsForDataset(dataset);
  const segmentOpts = segmentOptionsFor(dataset, config.measure, config.slice);
  const showGranularity = isDateSlice(config.slice);
  const showAggregations = isDistributionMeasure(config.measure);
  const showLogScale = !showAggregations;
  const showColors =
    config.segment !== "none" || config.slice === "platform" || config.slice === "account";

  return h.aside
    .attrs({
      "aria-label": t("analytics.insights"),
      "data-insights-rail": "config",
    })
    .class(
      "flex w-full shrink-0 flex-col justify-between border-t-[0.5px] border-hairline bg-canvas " +
        "desktop:w-[300px] desktop:border-t-0 desktop:border-l-[0.5px]",
    )
    .children(
      h.div.class("flex flex-col gap-3.5 p-4").children(
        renderRailSelect(h, {
          key: `insights-measure-${dataset}-${config.measure}`,
          label: t("analytics.rail.measure"),
          value: config.measure,
          items: measureOpts,
          onChange: options.onChangeMeasure,
        }),
        renderRailSelect(h, {
          key: `insights-slice-${dataset}-${config.slice}`,
          label: t("analytics.rail.slice"),
          value: config.slice,
          items: sliceOpts,
          onChange: options.onChangeSlice,
        }),
        showGranularity &&
          renderRailSelect(h, {
            key: `insights-granularity-${dataset}-${config.granularity}`,
            label: t("analytics.rail.by"),
            value: config.granularity,
            items: granularityOptions,
            indented: true,
            onChange: options.onChangeGranularity,
          }),
        showAggregations
          ? h.div.class("flex flex-col gap-2").children(
              h.span.class("text-xs text-ink-secondary").children(t("analytics.rail.aggregations")),
              h.div.class("grid grid-cols-2 gap-1.5").children(
                ...aggregationOptions.map((agg) => {
                  const checked = config.aggregations.some(
                    (a: InsightsAggregation) => a === agg.id,
                  );
                  return h.div
                    .class(
                      cn(
                        "rounded-control flex items-center gap-2 border-[0.5px] px-2.5 py-1.5 text-xs transition-colors",
                        checked
                          ? "border-brand/50 bg-brand-soft/20 text-ink-primary"
                          : "border-subtle bg-surface-control text-ink-secondary hover:bg-surface-active/60",
                      ),
                    )
                    .children(
                      Checkbox(h, {
                        key: `agg-${agg.id}`,
                        props: { checked },
                        onEmit: { Toggled: () => options.onToggleAggregation(agg.id) },
                        view: (cb) => CheckboxRoot(h, cb, { label: agg.label }),
                      }),
                      h.span.children(agg.label),
                    );
                }),
              ),
            )
          : renderRailSelect(h, {
              key: `insights-segment-${dataset}-${config.measure}-${config.slice}-${config.segment}`,
              label: t("analytics.rail.segment"),
              value: config.segment,
              items: segmentOpts,
              onChange: options.onChangeSegment,
            }),
        h.div.class("mt-1 flex flex-col gap-3 border-t-[0.5px] border-hairline pt-3.5").children(
          showGranularity &&
            !showAggregations &&
            renderRailSelect(h, {
              key: `insights-chart-style-${config.chartStyle}`,
              label: t("analytics.rail.chartStyle"),
              value: config.chartStyle,
              items: [
                { id: "bars", label: t("analytics.rail.chartBars") },
                { id: "line", label: t("analytics.rail.chartLine") },
              ],
              onChange: options.onChangeChartStyle,
            }),
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class("text-xs text-ink-secondary").children(t("analytics.rail.hideEmpty")),
            Switch(h, {
              props: { checked: config.hideEmpty },
              size: "sm",
              label: t("analytics.rail.hideEmpty"),
              onToggle: ({ checked }) => options.onToggleHideEmpty(checked),
            }),
          ),
          showLogScale &&
            h.div.class("flex items-center justify-between gap-2").children(
              h.span.class("text-xs text-ink-secondary").children(t("analytics.rail.logScale")),
              Switch(h, {
                props: { checked: config.logScale },
                size: "sm",
                label: t("analytics.rail.logScale"),
                onToggle: ({ checked }) => options.onToggleLogScale(checked),
              }),
            ),
          showColors &&
            renderRailSelect(h, {
              key: `insights-colors-${config.colorMode}`,
              label: t("analytics.rail.colors"),
              value: config.colorMode,
              items: [
                { id: "semantic", label: t("analytics.rail.platformColors") },
                { id: "auto", label: t("analytics.rail.autoColors") },
              ],
              onChange: options.onChangeColorMode,
            }),
        ),
      ),
      h.div
        .class("flex items-center justify-end gap-2 border-t-[0.5px] border-hairline px-4 py-2.5")
        .children(
          options.isCustomized &&
            Button(h, {
              variant: "ghost",
              size: "sm",
              class: "h-7 text-xs",
              onPress: options.onResetDefault,
            }).children(t("analytics.rail.resetDefault")),
          Button(h, {
            variant: "ghost",
            size: "sm",
            class: "h-7 text-xs text-brand-text hover:text-brand-text",
            onPress: options.onSaveDefault,
          }).children(t("analytics.rail.saveDefault")),
        ),
    );
};
