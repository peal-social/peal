import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, Copy, ExternalLink } from "lucide";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { webAddress } from "#lib/platforms";
import { ShortLinksUI } from "#sync/domain";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { BarChart, type ChartBarItem } from "#ui/chart";
import { ToastProvider, toastSuccess } from "#ui/toast";
import { shortLinkFullUrl, shortLinkPath } from "./shared.ts";

const CopyShortLinkCommand = Command.make(
  "peal/analytics/CopyShortLink",
  { args: { code: Schema.String } },
  ({ code }) =>
    Effect.promise(async () => {
      try {
        const url = shortLinkFullUrl(code);
        const clipboard = globalThis.navigator?.clipboard;
        if (clipboard !== undefined) {
          await clipboard.writeText(url);
        }
      } catch {
        // Ignore clipboard errors in headless or restricted contexts.
      }
      return code;
    }),
);

const ClicksInspectorProps = Schema.Struct({
  code: ShortCode,
  channelLabel: Schema.String,
  channelColor: Schema.String,
  fallbackDestination: Schema.String,
  fallbackCreatedMs: Schema.Finite,
  fallbackDisabled: Schema.Boolean,
});

const ClicksInspectorMsg = UiSchema.TaggedEnum({
  CopyRequested: {},
  Copied: {},
});

/**
 * Per-day short link click inspector mounted directly inside the morphing
 * Insights right rail when drilling into a tracked short link.
 */
export const ShortLinkClicksInspector = Html.component({
  name: "ShortLinkClicksInspector",
  restore: false,
  props: ClicksInspectorProps,
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: ClicksInspectorMsg,
  queries: {
    clicks: {
      query: ShortLinksUI.Clicks,
      args: ({ props }) => ({ key: props.code }),
      restore: false,
    },
  },
}).make({
  init: () => ({ copied: false }),
  update: {
    CopyRequested: ($) =>
      $.run(
        CopyShortLinkCommand.make({ code: $.props.code }).pipe(
          Command.map(() => ClicksInspectorMsg.Copied()),
        ),
      ),

    Copied: ($) =>
      $.evolve({ copied: true }).send(
        ToastProvider,
        toastSuccess(`short-link-copy-${$.props.code}`, t("analytics.shortLinks.copied")),
      ),
  },
  view: (h, model) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.clicks));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    const destination = state?.destination ?? h.props.fallbackDestination;
    const safeDestination = webAddress(destination);
    const createdMs =
      state === undefined || state.createdAt === null
        ? h.props.fallbackCreatedMs
        : DateTime.toEpochMillis(state.createdAt);
    const disabled = state?.disabled ?? h.props.fallbackDisabled;
    const daysMap = state?.days ?? {};
    const dailyBars: ReadonlyArray<ChartBarItem> = Object.entries(daysMap)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([day, count]) => ({
        id: day,
        label: day.slice(5),
        value: count,
        color: h.props.channelColor,
      }));
    const totalAllTime = dailyBars.reduce((sum, item) => sum + item.value, 0);

    return h.div.class("flex flex-col gap-3").children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div
          .class("flex items-center gap-1.5")
          .children(
            Badge(h, { variant: "neutral" }).children(
              BadgeDot(h, h.props.channelColor),
              h.props.channelLabel,
            ),
            Badge(h, { variant: disabled ? "warning" : "success" }).children(
              disabled
                ? t("analytics.shortLinks.statusDisabled")
                : t("analytics.shortLinks.statusActive"),
            ),
          ),
        Button(h, {
          variant: "secondary",
          size: "sm",
          onPress: ClicksInspectorMsg.CopyRequested(),
        }).children(
          icon(h, model.copied ? Check : Copy, { class: "size-3" }),
          model.copied ? t("analytics.shortLinks.copied") : shortLinkPath(h.props.code),
        ),
      ),
      Card(h, {
        class: "flex flex-col gap-2 rounded-control bg-surface-subtle/50 p-2.5 shadow-none",
      }).children(
        h.div.class("flex flex-col gap-0.5").children(
          h.span
            .class("text-[11px] font-medium text-ink-tertiary")
            .children(t("analytics.shortLinks.inspectorDestination")),
          safeDestination !== null
            ? h.a
                .attrs({
                  href: safeDestination,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex items-center gap-1 break-all text-xs text-brand-text hover:underline",
                )
                .children(destination, icon(h, ExternalLink, { class: "size-3 shrink-0" }))
            : h.span.class("break-all text-xs text-ink-secondary").children(destination),
        ),
        h.div
          .class("grid grid-cols-2 gap-2 border-t-[0.5px] border-hairline pt-2")
          .children(
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.span
                  .class("text-[11px] text-ink-tertiary")
                  .children(t("analytics.shortLinks.inspectorCreated")),
                h.span
                  .class("text-xs font-medium text-ink-primary tabular-nums")
                  .children(formatShortDate(createdMs)),
              ),
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.span
                  .class("text-[11px] text-ink-tertiary")
                  .children(t("analytics.shortLinks.inspectorTotalClicks")),
                h.span
                  .class("text-xs font-semibold text-ink-primary tabular-nums")
                  .children(totalAllTime.toLocaleString("en-US")),
              ),
          ),
      ),
      Card(h, {
        class: "flex flex-col gap-2 rounded-control bg-surface-subtle/50 p-2.5 shadow-none",
      }).children(
        h.h3
          .class("m-0 text-xs font-medium text-ink-primary")
          .children(t("analytics.shortLinks.inspectorClicksTitle")),
        BarChart(h, {
          key: `short-link-daily-${h.props.code}`,
          props: {
            items: [...dailyBars],
            ariaLabel: t("analytics.shortLinks.inspectorClicksLabel", { code: h.props.code }),
            valueLabel: t("analytics.shortLinks.col.clicks"),
            emptyLabel: t("analytics.shortLinks.inspectorClicksEmpty"),
            orientation: "vertical",
            height: 148,
          },
        }),
      ),
    );
  },
});
