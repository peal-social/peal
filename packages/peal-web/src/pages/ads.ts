import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink, Plus, Trash2 } from "lucide";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { Network, networkOf } from "peal-domain-ads/Network";
import { uiBarChart } from "peal-ui/effect/chart";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiListFrame,
  uiMetricTile,
  uiSkeleton,
  uiStatusDot,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { digitsOfCurrency, formatMoney } from "#ads/money.ts";
import { rememberAdSignIn, signInErrorOf, startAdSignIn } from "#ads/sign-in.ts";
import { AdsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, loadAnew } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";

const lastDaysFromCalendarDay = (
  today: string,
  days = 30,
): { readonly since: string; readonly until: string } => {
  const parts = today.split("-");
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  const untilDate = new Date(
    Date.UTC(
      Number.isFinite(y) ? y : 2026,
      Number.isFinite(m) ? m - 1 : 0,
      Number.isFinite(d) ? d : 1,
    ),
  );
  const sinceDate = new Date(untilDate.getTime() - (days - 1) * 86_400_000);
  const fmt = (date: Date) =>
    `${String(date.getUTCFullYear()).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;

  return {
    since: fmt(sinceDate),
    until: fmt(untilDate),
  };
};

const formatInt = (n: number, locale: "en" | "fr"): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US").format(n);

const formatDateShort = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(at));

const boostStateKeyOf = (status: string): string => {
  switch (status) {
    case "Active": {
      return "active";
    }

    case "Completed": {
      return "ended";
    }

    case "Failed": {
      return "failed";
    }

    case "Paused": {
      return "paused";
    }

    case "Requested": {
      return "requested";
    }

    case "Stopped": {
      return "stopped";
    }

    case "Unconfirmed": {
      return "unconfirmed";
    }

    default: {
      return status.toLowerCase();
    }
  }
};

// ---------------------------------------------------------------------------
// Per-account Campaigns & Daily Spend Insights panel (7d / 30d / 90d window)
// ---------------------------------------------------------------------------

const AdAccountInsightsMsg = UiSchema.TaggedEnum({
  ChangedDays: { days: Schema.Number },
  ClickedLoadMoreCampaigns: {},
});

const AdAccountInsightsPanel = Html.component({
  message: AdAccountInsightsMsg,
  model: Schema.Struct({
    days: Schema.Number,
  }),
  name: "AdAccountInsightsPanel",
  props: Schema.Struct({
    adAccountId: Schema.String,
    currency: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    network: Network,
    timeZone: Schema.String,
  }),
  queries: {
    accountInsights: {
      args: ({ model, props, queries }) => {
        const today = AsyncResult.value(queries.today);

        if (Option.isNone(today)) {
          return;
        }

        const range = lastDaysFromCalendarDay(today.value, model.days);

        return {
          input: {
            adAccountId: AdAccountId.make(props.adAccountId),
            since: range.since,
            until: range.until,
          },
        };
      },
      query: AdsUI.AccountInsights,
    },
    campaignInsights: {
      args: ({ model, props, queries }) => {
        const today = AsyncResult.value(queries.today);

        if (Option.isNone(today)) {
          return;
        }

        const range = lastDaysFromCalendarDay(today.value, model.days);

        return {
          input: {
            adAccountId: AdAccountId.make(props.adAccountId),
            since: range.since,
            until: range.until,
          },
        };
      },
      query: AdsUI.CampaignInsights,
    },
    campaigns: {
      args: ({ props }) => ({
        input: { adAccountId: AdAccountId.make(props.adAccountId) },
      }),
      query: AdsUI.Campaigns,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({ days: 30 }),
  update: {
    ChangedDays: ($, { days }) => {
      const normalized = days === 7 || days === 90 ? days : 30;

      return $.evolve({ days: normalized });
    },
    ClickedLoadMoreCampaigns: ($) => $.loadMore("campaigns"),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";
    const digits = digitsOfCurrency(h.props.currency);
    const fmtMoney = (amount: number) => formatMoney(intlLocale, amount, h.props.currency, digits);
    const daySuffix = h.props.locale === "fr" ? "j" : "d";

    const campaignsValue = AsyncResult.value(h.queries.campaigns);
    const listedCampaigns = Option.match(campaignsValue, {
      onNone: () => [],
      onSome: (value) => value.items,
    });
    const hasMoreCampaigns = Option.match(campaignsValue, {
      onNone: () => false,
      onSome: (value) => value.more._tag === "Available",
    });

    const insightCampaigns = Option.match(AsyncResult.value(h.queries.campaignInsights), {
      onNone: () => [],
      onSome: (value) => value.campaigns,
    });

    const byId = new Map(insightCampaigns.map((c) => [c.campaignId, c]));
    const mergedCampaigns = [
      ...insightCampaigns,
      ...listedCampaigns
        .filter((c) => !byId.has(c.campaignId))
        .map((c) => ({
          campaignId: c.campaignId,
          clicks: 0,
          impressions: 0,
          name: c.name,
          results: null,
          spend: 0,
          status: c.status,
        })),
    ];

    const campaignsLoading =
      AsyncResult.isInitial(h.queries.campaigns) &&
      AsyncResult.isInitial(h.queries.campaignInsights);

    return h.div.class("hairline-t flex min-w-0 flex-col gap-5 pt-4").children(
      // Campaigns section backed by peal-ui uiTable*
      h.div.class("flex min-w-0 flex-col gap-2.5").children(
        h.div.class("flex flex-wrap items-start justify-between gap-2").children(
          h.div
            .class("flex min-w-0 flex-col gap-0.5")
            .children(
              h.h3
                .class("text-sm font-semibold text-foreground")
                .children(tr.t("Ads.campaigns.title")),
              h.p
                .class("text-xs text-muted-foreground")
                .children(tr.t("Ads.campaigns.description", { network: h.props.network })),
            ),
          uiToggleGroup(h, {
            ariaLabel: tr.t("Lists.period"),
            items: [
              { label: `7${daySuffix}`, value: "7" },
              { label: `30${daySuffix}`, value: "30" },
              { label: `90${daySuffix}`, value: "90" },
            ],
            key: `ads-range-${h.props.adAccountId}`,
            onChange: (values) => {
              const parsed = Number(values[0] ?? "30");

              return AdAccountInsightsMsg.ChangedDays({
                days: parsed === 7 || parsed === 90 ? parsed : 30,
              });
            },
            value: [String(model.days)],
            variant: "pill",
          }),
        ),
        campaignsLoading
          ? uiSkeleton(h, "h-16 w-full")
          : mergedCampaigns.length === 0
            ? h.p.class("text-xs text-muted-foreground").children(tr.t("Ads.campaigns.empty"))
            : h.div.class("flex min-w-0 flex-col gap-2.5").children(
                uiTable(
                  h,
                  { className: "text-xs" },
                  uiTableHeader(
                    h,
                    uiTableRow(
                      h,
                      undefined,
                      uiTableHead(h, undefined, tr.t("Ads.campaigns.name")),
                      uiTableHead(h, undefined, tr.t("Ads.campaigns.status")),
                      uiTableHead(h, "text-right", tr.t("Ads.campaigns.spend")),
                      uiTableHead(h, "text-right", tr.t("Ads.campaigns.impressions")),
                      uiTableHead(h, "text-right", tr.t("Ads.campaigns.clicks")),
                      uiTableHead(h, "text-right", tr.t("Ads.campaigns.results")),
                    ),
                  ),
                  uiTableBody(
                    h,
                    ...mergedCampaigns.map((camp) =>
                      uiTableRow(
                        h,
                        undefined,
                        uiTableCell(h, "font-medium text-foreground", camp.name),
                        uiTableCell(
                          h,
                          undefined,
                          uiBadge(
                            h,
                            tr.t("Ads.campaigns.statusValue", { status: camp.status }),
                            camp.status === "active" ? "outline" : "secondary",
                          ),
                        ),
                        uiTableCell(h, "text-right font-mono tabular-nums", fmtMoney(camp.spend)),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          formatInt(camp.impressions, h.props.locale),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          formatInt(camp.clicks, h.props.locale),
                        ),
                        uiTableCell(
                          h,
                          "text-right font-mono tabular-nums",
                          camp.results === null
                            ? tr.t("Ads.campaigns.noResults")
                            : formatInt(camp.results, h.props.locale),
                        ),
                      ).key(camp.campaignId),
                    ),
                  ),
                ),
                hasMoreCampaigns &&
                  h.div.class("flex justify-center").children(
                    uiButton(h, {
                      onPress: AdAccountInsightsMsg.ClickedLoadMoreCampaigns(),
                      size: "xs",
                      variant: "outline",
                    }).children(tr.t("InboxList.showMore")),
                  ),
              ),
      ),
      // Daily spend section (paid metrics kept strictly separate from organic analytics)
      h.div.class("flex min-w-0 flex-col gap-2.5").children(
        h.div
          .class("flex flex-wrap items-baseline justify-between gap-2")
          .children(
            h.div
              .class("flex min-w-0 flex-col gap-0.5")
              .children(
                h.h3
                  .class("text-sm font-semibold text-foreground")
                  .children(tr.t("Ads.insights.title")),
                h.p
                  .class("text-xs text-muted-foreground")
                  .children(tr.t("Ads.insights.description", { network: h.props.network })),
              ),
            h.span
              .class("font-mono text-xs tabular-nums text-ink-tertiary")
              .children(tr.t("Lists.lastDays", { days: model.days })),
          ),
        Option.match(AsyncResult.value(h.queries.accountInsights), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.accountInsights)
              ? h.p.class("text-xs text-muted-foreground").children(tr.t("Ads.insights.empty"))
              : uiSkeleton(h, "h-36 w-full"),
          onSome: (value) => {
            if (value.days.length === 0) {
              return h.p
                .class("text-xs text-muted-foreground")
                .children(tr.t("Ads.insights.empty"));
            }

            const chartData = value.days.map((d) => ({
              label: d.day.slice(5),
              value: d.spend,
            }));

            return h.div.class("flex min-w-0 flex-col gap-3").children(
              h.div.class("grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-4").children(
                uiMetricTile(h, {
                  label: tr.t("Ads.insights.spend"),
                  value: fmtMoney(value.totals.spend),
                }),
                uiMetricTile(h, {
                  label: tr.t("Ads.insights.impressions"),
                  value: formatInt(value.totals.impressions, h.props.locale),
                }),
                uiMetricTile(h, {
                  label: tr.t("Ads.insights.clicks"),
                  value: formatInt(value.totals.clicks, h.props.locale),
                }),
                uiMetricTile(h, {
                  label: tr.t("Ads.insights.results"),
                  value:
                    value.totals.results === null
                      ? tr.t("Ads.insights.noResults")
                      : formatInt(value.totals.results, h.props.locale),
                }),
              ),
              h.div
                .class("hairline rounded-card min-w-0 overflow-hidden bg-surface-2/35 p-3")
                .children(
                  uiBarChart(h, chartData, {
                    ariaLabel: tr.t("Ads.insights.caption", {
                      currency: value.currency,
                      from: lastDaysFromCalendarDay(
                        Option.getOrElse(AsyncResult.value(h.queries.today), () => "2026-01-01"),
                        model.days,
                      ).since,
                      to: lastDaysFromCalendarDay(
                        Option.getOrElse(AsyncResult.value(h.queries.today), () => "2026-01-01"),
                        model.days,
                      ).until,
                    }),
                    height: 160,
                  }),
                ),
            );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Main Ads Page (/ads)
// ---------------------------------------------------------------------------

const decodeNetwork = Schema.decodeUnknownOption(Network);

const AdsCommandError = Schema.Union([AdsUI.DisconnectAdAccount.error, AdsUI.StopBoost.error]);

const AdsRetryAction = Schema.Union([
  Schema.TaggedStruct("Disconnect", { adAccountId: Schema.String }),
  Schema.TaggedStruct("StopBoost", { boostId: Schema.String }),
]);

const AdsMsg = UiSchema.TaggedEnum({
  ClickedConnectNetwork: { network: Network },
  ClickedDisconnectAccount: { adAccountId: Schema.String },
  ClickedLoadMoreAccounts: {},
  ClickedLoadMoreBoosts: {},
  ClickedOpenGoogleDisclosure: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStopBoost: { boostId: Schema.String },
  ClosedDisconnectConfirm: {},
  ClosedGoogleDisclosure: {},
  ClosedStopBoostConfirm: {},
  CommandFailed: { action: AdsRetryAction, failure: AdsCommandError },
  Done: {},
  Failed: { message: Schema.String },
  OpenedDisconnectConfirm: { adAccountId: Schema.String, name: Schema.String },
  OpenedStopBoostConfirm: { boostId: Schema.String },
});

const startAdSignInCmd = Command.make(
  "Ads/StartSignIn",
  {
    args: Schema.Struct({
      locale: Schema.Literals(["en", "fr"]),
      network: Network,
      workspaceId: Schema.String,
    }),
  },
  ({ locale, network, workspaceId }) => {
    const tr = createTranslator(locale);
    const parsed = decodeNetwork(network);

    if (Option.isNone(parsed)) {
      return Effect.succeed(AdsMsg.Failed({ message: tr.t("Ads.errors.unknown") }));
    }

    rememberAdSignIn({ network: parsed.value, workspaceId });

    return startAdSignIn(workspaceId, parsed.value).pipe(
      Effect.match({
        onFailure: (refused) => {
          const err = signInErrorOf(refused);
          const msg =
            err.key === "signInFailed"
              ? tr.t("Ads.errors.signInFailed", { reason: err.reason })
              : tr.has(`Ads.errors.${err.key}`)
                ? tr.t(`Ads.errors.${err.key}`)
                : tr.t("Ads.errors.unknown");

          return AdsMsg.Failed({ message: msg });
        },
        onSuccess: (url) => {
          loadAnew(url);

          return AdsMsg.Done();
        },
      }),
    );
  },
);

export const AdsPage = Html.component({
  message: AdsMsg,
  model: Schema.Struct({
    commandFailure: Schema.NullOr(
      Schema.Struct({
        action: AdsRetryAction,
        error: AdsCommandError,
      }),
    ),
    confirmDisconnect: Schema.NullOr(
      Schema.Struct({
        adAccountId: Schema.String,
        name: Schema.String,
      }),
    ),
    confirmStopBoostId: Schema.NullOr(Schema.String),
    connectingNetwork: Schema.NullOr(Network),
    error: Schema.NullOr(Schema.String),
    googleDisclosureOpen: Schema.Boolean,
  }),
  name: "AdsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    accounts: {
      args: () => ({ input: {} }),
      query: AdsUI.Accounts,
    },
    boosts: {
      args: () => ({ input: {} }),
      query: AdsUI.Boosts,
    },
    networks: {
      args: () => ({ input: {} }),
      query: AdsUI.Networks,
    },
  },
}).make({
  init: () => ({
    commandFailure: null,
    confirmDisconnect: null,
    confirmStopBoostId: null,
    connectingNetwork: null,
    error: null,
    googleDisclosureOpen: false,
  }),
  update: {
    ClickedConnectNetwork: ($, { network }) => {
      if ($.model.connectingNetwork !== null) {
        return $.model;
      }

      return $.evolve({
        commandFailure: null,
        connectingNetwork: network,
        error: null,
        googleDisclosureOpen: false,
      }).run(
        startAdSignInCmd.make({
          locale: $.props.locale,
          network,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
    ClickedDisconnectAccount: ($, { adAccountId }) => {
      const action = { _tag: "Disconnect" as const, adAccountId };

      return $.evolve({ commandFailure: null, confirmDisconnect: null, error: null }).run(
        AdsUI.DisconnectAdAccount.make({
          input: { adAccountId: AdAccountId.make(adAccountId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
            onSuccess: () => AdsMsg.Done(),
          }),
        ),
      );
    },
    ClickedLoadMoreAccounts: ($) => $.loadMore("accounts"),
    ClickedLoadMoreBoosts: ($) => $.loadMore("boosts"),
    ClickedOpenGoogleDisclosure: ($) =>
      $.evolve({ commandFailure: null, error: null, googleDisclosureOpen: true }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.commandFailure === null) {
        return $.model;
      }

      const { action } = $.model.commandFailure;

      if (action._tag === "Disconnect") {
        return $.evolve({ commandFailure: null, error: null }).run(
          AdsUI.DisconnectAdAccount.make({
            commandId,
            input: { adAccountId: AdAccountId.make(action.adAccountId) },
          }).pipe(
            Command.match({
              onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
              onSuccess: () => AdsMsg.Done(),
            }),
          ),
        );
      }

      return $.evolve({ commandFailure: null, error: null }).run(
        AdsUI.StopBoost.make({
          commandId,
          input: { boostId: BoostId.make(action.boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
            onSuccess: () => AdsMsg.Done(),
          }),
        ),
      );
    },
    ClickedStopBoost: ($, { boostId }) => {
      const action = { _tag: "StopBoost" as const, boostId };

      return $.evolve({ commandFailure: null, confirmStopBoostId: null, error: null }).run(
        AdsUI.StopBoost.make({
          input: { boostId: BoostId.make(boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
            onSuccess: () => AdsMsg.Done(),
          }),
        ),
      );
    },
    ClosedDisconnectConfirm: ($) => $.evolve({ confirmDisconnect: null }),
    ClosedGoogleDisclosure: ($) => $.evolve({ googleDisclosureOpen: false }),
    ClosedStopBoostConfirm: ($) => $.evolve({ confirmStopBoostId: null }),
    CommandFailed: ($, { action, failure }) =>
      $.evolve({
        commandFailure: { action, error: failure },
        connectingNetwork: null,
        error: null,
      }),
    Done: ($) => $.evolve({ commandFailure: null, connectingNetwork: null, error: null }),
    Failed: ($, { message }) =>
      $.evolve({ commandFailure: null, connectingNetwork: null, error: message }),
    OpenedDisconnectConfirm: ($, { adAccountId, name }) =>
      $.evolve({ confirmDisconnect: { adAccountId, name } }),
    OpenedStopBoostConfirm: ($, { boostId }) => $.evolve({ confirmStopBoostId: boostId }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";
    const accountsFailure = readFailureOf(h.queries.accounts);

    const enabledNetworks = Option.match(AsyncResult.value(h.queries.networks), {
      onNone: () => [],
      onSome: (value) => value.filter((n) => n.mode !== "off"),
    });

    const accountsById = Option.match(AsyncResult.value(h.queries.accounts), {
      onNone: () => new Map<string, string>(),
      onSome: (value) => new Map(value.items.map((acc) => [acc.adAccountId, acc.name])),
    });

    const anySpend = enabledNetworks.some((n) => n.mode === "spend" && n.spends);

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: h.span
          .class("text-xs font-medium text-ink-muted")
          .children(tr.t("Ads.accounts.title")),
        right:
          enabledNetworks.length > 0
            ? enabledNetworks.map((offer) => {
                const networkLabel = tr.t("Ads.network", { network: offer.network });
                const label = tr.t("Ads.connections.connect", {
                  network: networkLabel,
                  several: "true",
                });

                return uiButton(h, {
                  className: "h-7 px-3 text-xs",
                  corners: "round",
                  disabled: model.connectingNetwork !== null,
                  onPress:
                    offer.network === "google"
                      ? AdsMsg.ClickedOpenGoogleDisclosure()
                      : AdsMsg.ClickedConnectNetwork({ network: offer.network }),
                  size: "xs",
                  variant: offer.network === "meta" ? "brand" : "outline",
                }).children(
                  icon(h, Plus, "size-3.5"),
                  model.connectingNetwork === offer.network
                    ? tr.t("Ads.connections.connecting")
                    : label,
                );
              })
            : undefined,
      }),
      h.div.class("mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-5 p-6").children(
        h.p
          .class("text-xs leading-relaxed text-ink-tertiary")
          .children(tr.t("Ads.page.description")),
        enabledNetworks.length > 0 &&
          !anySpend &&
          h.p.class("text-xs text-muted-foreground").children(tr.t("Ads.page.readOnlyServer")),
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        model.commandFailure !== null &&
          commandFailureAlert(h, model.commandFailure.error, {
            locale: h.props.locale,
            onRetry: (commandId) => AdsMsg.ClickedRetryCommand({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        // Mandatory Google Ads disclosure before redirecting to Google OAuth
        model.googleDisclosureOpen &&
          uiCard(h, "border-brand/40 bg-surface-2/65 p-5").children(
            h.h2.class("text-sm font-semibold text-foreground").children(tr.t("Ads.google.title")),
            h.div
              .class("flex flex-col gap-2 text-xs text-muted-foreground")
              .children(
                h.p(tr.t("Ads.google.reads")),
                h.p(tr.t("Ads.google.changes")),
                h.p(tr.t("Ads.google.every")),
                h.p(tr.t("Ads.google.passkey")),
                h.p(tr.t("Ads.google.remove")),
              ),
            h.div.class("flex flex-wrap items-center justify-end gap-2 pt-2").children(
              uiButton(h, {
                onPress: AdsMsg.ClosedGoogleDisclosure(),
                size: "sm",
                variant: "outline",
              }).children(tr.t("Ads.google.cancel")),
              uiButton(h, {
                disabled: model.connectingNetwork !== null,
                onPress: AdsMsg.ClickedConnectNetwork({ network: "google" }),
                size: "sm",
                variant: "brand",
              }).children(icon(h, ExternalLink, "size-3.5"), tr.t("Ads.google.continue")),
            ),
          ),
        // Connected ad accounts
        h.section.class("flex min-w-0 flex-col gap-4").children(
          h.h2.class("text-sm font-medium text-foreground").children(tr.t("Ads.accounts.title")),
          AsyncResult.isFailure(h.queries.accounts) &&
            readFailureAlert(h, accountsFailure, {
              fallbackKey: "Ads.errors.unknown",
              locale: h.props.locale,
              tr,
              workspaceId: h.props.workspaceId,
            }),
          Option.match(AsyncResult.value(h.queries.accounts), {
            onNone: () =>
              AsyncResult.isFailure(h.queries.accounts) ? null : uiSkeleton(h, "h-24 w-full"),
            onSome: (value) => {
              const list = value.items;

              if (list.length === 0) {
                return uiEmptyState(h, { title: tr.t("Ads.accounts.empty") });
              }

              return h.div.class("flex min-w-0 flex-col gap-4").children(
                ...list.map((acc) => {
                  const digits = digitsOfCurrency(acc.currency);
                  const fmt = (amount: number) =>
                    formatMoney(intlLocale, amount, acc.currency, digits);
                  const network = networkOf(acc.networkAccountId);

                  return uiCard(h, "min-w-0 gap-4 p-5")
                    .key(acc.adAccountId)
                    .children(
                      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                        h.div
                          .class("flex min-w-0 flex-wrap items-center gap-2")
                          .children(
                            uiStatusDot(h, acc.status === "active" ? "success" : "destructive"),
                            h.span
                              .class("truncate text-base font-semibold text-foreground")
                              .children(acc.name),
                            uiBadge(h, tr.t("Ads.network", { network }), "secondary"),
                            uiBadge(
                              h,
                              tr.t("Ads.accounts.status", { status: acc.status }),
                              acc.status === "active" ? "outline" : "destructive",
                            ),
                          ),
                        uiButton(h, {
                          ariaLabel: `${tr.t("Ads.accounts.disconnect")} ${acc.name}`,
                          onPress: AdsMsg.OpenedDisconnectConfirm({
                            adAccountId: acc.adAccountId,
                            name: acc.name,
                          }),
                          size: "xs",
                          variant: "ghost",
                        }).children(icon(h, Trash2, "size-3.5"), tr.t("Ads.accounts.disconnect")),
                      ),
                      h.dl
                        .class("grid grid-cols-2 gap-3 text-xs sm:grid-cols-4")
                        .children(
                          h.div
                            .class("flex min-w-0 flex-col gap-0.5")
                            .children(
                              h.dt
                                .class("text-muted-foreground")
                                .children(tr.t("Ads.accounts.currency")),
                              h.dd
                                .class("font-mono font-medium tabular-nums text-foreground")
                                .children(acc.currency),
                            ),
                          h.div
                            .class("flex min-w-0 flex-col gap-0.5")
                            .children(
                              h.dt
                                .class("text-muted-foreground")
                                .children(tr.t("Ads.accounts.timeZone")),
                              h.dd
                                .class("truncate font-mono font-medium text-foreground")
                                .children(acc.timeZone),
                            ),
                          h.div
                            .class("flex min-w-0 flex-col gap-0.5")
                            .children(
                              h.dt
                                .class("text-muted-foreground")
                                .children(tr.t("Ads.accounts.spendCap")),
                              h.dd
                                .class("font-mono font-medium tabular-nums text-foreground")
                                .children(
                                  acc.spendCap === null
                                    ? tr.t("Ads.accounts.noSpendCap")
                                    : fmt(acc.spendCap),
                                ),
                            ),
                          h.div
                            .class("flex min-w-0 flex-col gap-0.5")
                            .children(
                              h.dt
                                .class("text-muted-foreground")
                                .children(tr.t("Ads.accounts.amountSpent")),
                              h.dd
                                .class("font-mono font-medium tabular-nums text-foreground")
                                .children(
                                  acc.amountSpent === null
                                    ? tr.t("Ads.accounts.neverSynced")
                                    : fmt(acc.amountSpent),
                                ),
                            ),
                        ),
                      AdAccountInsightsPanel(h, {
                        key: `insights-${acc.adAccountId}`,
                        props: {
                          adAccountId: acc.adAccountId,
                          currency: acc.currency,
                          locale: h.props.locale,
                          network,
                          timeZone: acc.timeZone,
                        },
                      }),
                    );
                }),
                value.more._tag === "Available" &&
                  h.div.class("flex justify-center").children(
                    uiButton(h, {
                      onPress: AdsMsg.ClickedLoadMoreAccounts(),
                      size: "xs",
                      variant: "outline",
                    }).children(tr.t("InboxList.showMore")),
                  ),
              );
            },
          }),
        ),
        // Boosts section (shown when spend mode is on or boosts exist)
        Option.match(AsyncResult.value(h.queries.boosts), {
          onNone: () => null,
          onSome: (value) => {
            const list = value.items;

            if (!anySpend && list.length === 0) {
              return null;
            }

            return h.section.class("flex min-w-0 flex-col gap-3").children(
              h.h2
                .class("text-sm font-medium text-foreground")
                .children(tr.t("Ads.paid.boostsTitle")),
              list.length === 0
                ? uiEmptyState(h, { title: tr.t("Ads.paid.noBoosts") })
                : h.div.class("flex min-w-0 flex-col gap-3").children(
                    uiListFrame(
                      h,
                      ...list.map((boost) => {
                        const accountName =
                          accountsById.get(boost.adAccountId) ?? tr.t("Ads.paid.unknownAccount");
                        const committedLabel = formatMoney(
                          intlLocale,
                          boost.committed,
                          boost.currency,
                          digitsOfCurrency(boost.currency),
                        );
                        const stateKey = boostStateKeyOf(boost.status);

                        return h.div
                          .key(boost.boostId)
                          .class(
                            "flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                          )
                          .children(
                            h.div
                              .class("flex min-w-0 flex-col gap-0.5")
                              .children(
                                h.div
                                  .class("flex flex-wrap items-center gap-2")
                                  .children(
                                    h.span
                                      .class("truncate font-medium text-foreground")
                                      .children(accountName),
                                    uiBadge(
                                      h,
                                      tr.t("Ads.paid.state", { state: stateKey }),
                                      boost.status === "Active"
                                        ? "success"
                                        : boost.status === "Failed"
                                          ? "destructive"
                                          : boost.status === "Unconfirmed"
                                            ? "unconfirmed"
                                            : "secondary",
                                    ),
                                  ),
                                h.span
                                  .class("font-mono text-xs tabular-nums text-ink-tertiary")
                                  .children(
                                    `${committedLabel} · ${formatDateShort(boost.endsAt, h.props.locale)}`,
                                  ),
                              ),
                            boost.status === "Active" &&
                              uiButton(h, {
                                onPress: AdsMsg.OpenedStopBoostConfirm({
                                  boostId: boost.boostId,
                                }),
                                size: "xs",
                                variant: "destructive",
                              }).children(tr.t("Ads.paid.stop")),
                          );
                      }),
                    ),
                    value.more._tag === "Available" &&
                      h.div.class("flex justify-center").children(
                        uiButton(h, {
                          onPress: AdsMsg.ClickedLoadMoreBoosts(),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("InboxList.showMore")),
                      ),
                  ),
            );
          },
        }),
        uiAlertDialog(h, {
          cancelLabel: tr.t("Ads.google.cancel"),
          confirmLabel: tr.t("Ads.accounts.disconnect"),
          description: tr.t("Ads.accounts.disconnectDescription"),
          destructive: true,
          key: "ads-disconnect-confirm",
          onCancel: () => AdsMsg.ClosedDisconnectConfirm(),
          onConfirm: () =>
            model.confirmDisconnect !== null
              ? AdsMsg.ClickedDisconnectAccount({
                  adAccountId: model.confirmDisconnect.adAccountId,
                })
              : AdsMsg.ClosedDisconnectConfirm(),
          open: model.confirmDisconnect !== null,
          title: tr.t("Ads.accounts.disconnectTitle", {
            name: model.confirmDisconnect?.name ?? "",
          }),
        }),
        uiAlertDialog(h, {
          cancelLabel: tr.t("Ads.paid.keep"),
          confirmLabel: tr.t("Ads.paid.stop"),
          description: tr.t("Ads.paid.stopDescription"),
          destructive: true,
          key: "ads-stop-boost-confirm",
          onCancel: () => AdsMsg.ClosedStopBoostConfirm(),
          onConfirm: () =>
            model.confirmStopBoostId !== null
              ? AdsMsg.ClickedStopBoost({ boostId: model.confirmStopBoostId })
              : AdsMsg.ClosedStopBoostConfirm(),
          open: model.confirmStopBoostId !== null,
          title: tr.t("Ads.paid.stopTitle"),
        }),
      ),
    );
  },
});
