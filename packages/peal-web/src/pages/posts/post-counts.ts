import { DateTime, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import {
  uiBadge,
  uiSkeleton,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
} from "peal-ui/effect/primitives";
import { countsStateOf, likelyCharted, postCountsReadForDays } from "#analytics/post-counts.ts";
import type { Answer, Pause } from "#analytics/post-counts.ts";
import { readingTicksOf } from "#analytics/reading-ticks.ts";
import type { ReadingTick } from "#analytics/reading-ticks.ts";
import { AnalyticsUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";

const PauseSchema = Schema.Literals(["disabled", "refreshNeeded"]);

const PostTargetCountsMsg = UiSchema.TaggedEnum({});

const formatTick = (tick: ReadingTick, locale: "en" | "fr", timeZone: string): string => {
  const date = DateTime.toDateUtc(DateTime.makeUnsafe(tick.at));
  const tag = locale === "fr" ? "fr-FR" : "en-US";

  try {
    if (tick.label === "day") {
      return new Intl.DateTimeFormat(tag, {
        day: "numeric",
        month: "short",
        timeZone,
      }).format(date);
    }

    if (tick.label === "dayTime") {
      return new Intl.DateTimeFormat(tag, {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
        timeZone,
      }).format(date);
    }

    return new Intl.DateTimeFormat(tag, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16);
  }
};

const formatCount = (value: number | null, locale: "en" | "fr"): string =>
  value === null ? "—" : new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US").format(value);

/**
 * Displays organic post counts and snapshot history for one published post target.
 * Invariant: strictly organic metrics from `AnalyticsUI.PostSnapshots` (never summed with paid).
 */
export const PostTargetCountsCard = Html.component({
  message: PostTargetCountsMsg,
  model: Schema.Struct({}),
  name: "PostTargetCountsCard",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    name: Schema.String,
    paused: Schema.NullOr(PauseSchema),
    platform: PlatformName,
    publishedAtIso: Schema.NullOr(Schema.String),
    removed: Schema.Boolean,
    story: Schema.Boolean,
    targetId: Schema.String,
    timeZone: Schema.String,
  }),
  queries: {
    snapshots: {
      args: ({ props }) => ({ input: { targetId: PostTargetId.make(props.targetId) } }),
      query: AnalyticsUI.PostSnapshots,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const now = DateTime.nowUnsafe();
    const publishedAt =
      h.props.publishedAtIso === null
        ? null
        : Option.getOrNull(DateTime.make(h.props.publishedAtIso));
    const paused: Pause | undefined = h.props.paused ?? undefined;
    const target = {
      name: h.props.name,
      paused,
      platform: h.props.platform,
      publishedAt,
      removed: h.props.removed,
      story: h.props.story,
      targetId: h.props.targetId,
    };

    const valueOpt = AsyncResult.value(h.queries.snapshots);
    const errorOpt = AsyncResult.error(h.queries.snapshots);

    if (Option.isNone(valueOpt) && Option.isNone(errorOpt)) {
      return h.div
        .class("pt-1")
        .children(uiSkeleton(h, likelyCharted(target, now) ? "h-16 w-full" : "h-6 w-48"));
    }

    if (Option.isNone(valueOpt) && Option.isSome(errorOpt)) {
      const err = errorOpt.value;

      if (err._tag === "Rejected" && err.rejection._tag === "MissingPermission") {
        return h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Analytics.post.forbidden"));
      }

      if (err._tag !== "Rejected" || err.rejection._tag !== "PostNotFound") {
        return h.p
          .class("text-ui-xs text-ink-tertiary")
          .children(tr.t("Analytics.post.loadFailed"));
      }
    }

    const answer: Answer = Option.match(valueOpt, {
      onNone: () => ({ _tag: "notFound" as const }),
      onSome: (history) => ({ _tag: "found" as const, history }),
    });
    const state = countsStateOf(target, answer, now);

    if (state._tag === "toCome") {
      return h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Analytics.post.toCome"));
    }

    if (state._tag === "paused") {
      return h.p
        .class("text-ui-xs text-ink-tertiary")
        .children(tr.t("Analytics.post.paused", { status: state.status }));
    }

    if (state._tag === "story") {
      return h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Analytics.post.story"));
    }

    if (state._tag === "uncounted") {
      return h.p.class("text-ui-xs text-ink-tertiary").children(
        tr.t("Analytics.post.uncounted", {
          name: tr.t("ChannelsPage.platform", { platform: state.platform }),
          platform: state.platform,
        }),
      );
    }

    if (state._tag === "ended") {
      return h.p.class("text-ui-xs text-ink-tertiary").children(
        tr.t("Analytics.post.ended", {
          days: postCountsReadForDays,
          reason: state.reason,
        }),
      );
    }

    if (state._tag === "none") {
      return h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Analytics.post.none"));
    }

    const { ended, paused: pausedWhileRead, tracked } = state;
    const latest = tracked.latest;
    const snapshots = tracked.snapshots;
    const firstSnap = snapshots[0];
    const lastSnap = snapshots.at(-1);
    const firstMs = firstSnap !== undefined ? DateTime.toEpochMillis(firstSnap.collectedAt) : null;
    const lastMs = lastSnap !== undefined ? DateTime.toEpochMillis(lastSnap.collectedAt) : null;
    const ticks =
      firstMs !== null && lastMs !== null && lastMs > firstMs
        ? readingTicksOf(firstMs, lastMs, h.props.timeZone)
        : [];

    return h.div.class("flex flex-col gap-2 pt-1 text-ui-xs").children(
      h.div
        .class("flex flex-wrap items-center gap-1.5")
        .children(
          h.span.class("font-medium text-ink-muted").children(tr.t("Analytics.post.title")),
          latest !== null &&
            latest.impressions !== null &&
            uiBadge(
              h,
              `${tr.t("Analytics.metric", { metric: "impressions" })}: ${formatCount(latest.impressions, h.props.locale)}`,
              "outline",
            ),
          latest !== null &&
            latest.likes !== null &&
            uiBadge(
              h,
              `${tr.t("Analytics.metric", { metric: "likes" })}: ${formatCount(latest.likes, h.props.locale)}`,
              "outline",
            ),
          latest !== null &&
            latest.replies !== null &&
            uiBadge(
              h,
              `${tr.t("Analytics.metric", { metric: "replies" })}: ${formatCount(latest.replies, h.props.locale)}`,
              "outline",
            ),
          latest !== null &&
            latest.reposts !== null &&
            uiBadge(
              h,
              `${tr.t("Analytics.metric", { metric: "reposts" })}: ${formatCount(latest.reposts, h.props.locale)}`,
              "outline",
            ),
          latest !== null &&
            latest.quotes !== null &&
            uiBadge(
              h,
              `${tr.t("Analytics.metric", { metric: "quotes" })}: ${formatCount(latest.quotes, h.props.locale)}`,
              "outline",
            ),
          latest !== null &&
            latest.clicks !== null &&
            uiBadge(
              h,
              `${tr.t("Analytics.metric", { metric: "clicks" })}: ${formatCount(latest.clicks, h.props.locale)}`,
              "outline",
            ),
        ),
      ticks.length > 0 &&
        h.div.class("flex flex-wrap items-center gap-2 text-ink-tertiary").children(
          ...ticks.map((tick) =>
            h.span
              .key(`tick-${String(tick.at)}`)
              .class("font-mono text-[11px] tabular-nums")
              .children(formatTick(tick, h.props.locale, h.props.timeZone)),
          ),
        ),
      snapshots.length > 1 &&
        uiTable(
          h,
          {},
          uiTableHeader(
            h,
            uiTableRow(
              h,
              undefined,
              uiTableHead(h, undefined, tr.t("Analytics.post.readAtColumn")),
              uiTableHead(h, undefined, tr.t("Analytics.metric", { metric: "impressions" })),
              uiTableHead(h, undefined, tr.t("Analytics.metric", { metric: "likes" })),
              uiTableHead(h, undefined, tr.t("Analytics.metric", { metric: "replies" })),
            ),
          ),
          uiTableBody(
            h,
            ...snapshots
              .slice(-6)
              .map((snap) =>
                uiTableRow(
                  h,
                  undefined,
                  uiTableCell(
                    h,
                    undefined,
                    formatTick(
                      { at: DateTime.toEpochMillis(snap.collectedAt), label: "dayTime" },
                      h.props.locale,
                      h.props.timeZone,
                    ),
                  ),
                  uiTableCell(h, undefined, formatCount(snap.metrics.impressions, h.props.locale)),
                  uiTableCell(h, undefined, formatCount(snap.metrics.likes, h.props.locale)),
                  uiTableCell(h, undefined, formatCount(snap.metrics.replies, h.props.locale)),
                ).key(`snap-${String(DateTime.toEpochMillis(snap.collectedAt))}`),
              ),
          ),
        ),
      ended !== undefined &&
        h.p.class("text-ink-tertiary").children(
          tr.t("Analytics.post.ended", {
            days: postCountsReadForDays,
            reason: ended,
          }),
        ),
      pausedWhileRead !== undefined &&
        h.p
          .class("text-ink-tertiary")
          .children(tr.t("Analytics.post.paused", { status: pausedWhileRead })),
    );
  },
});
