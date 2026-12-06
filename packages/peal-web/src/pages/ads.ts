import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink, Plus, Trash2 } from "lucide";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { Network, networkOf } from "peal-domain-ads/Network";
import { icon } from "peal-ui/effect/icon";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { digitsOfCurrency, formatMoney } from "#ads/money.ts";
import { rememberAdSignIn, signInErrorOf, startAdSignIn } from "#ads/sign-in.ts";
import { AdsUI } from "#api/domain-ui.ts";
import { loadAnew } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { svgBarChart } from "#ui/widgets.ts";

const lastDaysIn = (
  now: DateTime.Utc,
  timeZone: string,
  days = 30,
): { readonly since: string; readonly until: string } => {
  const dayIn = (at: DateTime.Utc) =>
    new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      month: "2-digit",
      timeZone,
      year: "numeric",
    }).format(DateTime.toDateUtc(at));

  return {
    since: dayIn(DateTime.subtract(now, { days: days - 1 })),
    until: dayIn(now),
  };
};

const formatInt = (n: number, locale: "en" | "fr"): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US").format(n);

// ---------------------------------------------------------------------------
// Per-account Campaigns & Daily Spend Insights panel (30-day window)
// ---------------------------------------------------------------------------

const AdAccountInsightsPanel = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({
    since: Schema.String,
    until: Schema.String,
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
      args: ({ model, props }) => ({
        input: {
          adAccountId: AdAccountId.make(props.adAccountId),
          since: model.since,
          until: model.until,
        },
      }),
      query: AdsUI.AccountInsights,
    },
    campaignInsights: {
      args: ({ model, props }) => ({
        input: {
          adAccountId: AdAccountId.make(props.adAccountId),
          since: model.since,
          until: model.until,
        },
      }),
      query: AdsUI.CampaignInsights,
    },
    campaigns: {
      args: ({ props }) => ({
        input: { adAccountId: AdAccountId.make(props.adAccountId) },
      }),
      query: AdsUI.Campaigns,
    },
  },
}).make({
  init: ($) => {
    const range = lastDaysIn(DateTime.nowUnsafe(), $.props.timeZone, 30);

    return { since: range.since, until: range.until };
  },
  update: {},
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";
    const digits = digitsOfCurrency(h.props.currency);
    const fmtMoney = (amount: number) => formatMoney(intlLocale, amount, h.props.currency, digits);

    const listedCampaigns = AsyncResult.match(h.queries.campaigns, {
      onFailure: () => [],
      onInitial: () => [],
      onSuccess: ({ value }) => value.items,
    });

    const insightCampaigns = AsyncResult.match(h.queries.campaignInsights, {
      onFailure: () => [],
      onInitial: () => [],
      onSuccess: ({ value }) => value.campaigns,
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

    return h.div.class("flex flex-col gap-5 border-t border-border pt-4").children(
      // Campaigns section
      h.div
        .class("flex flex-col gap-2.5")
        .children(
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              h.h3
                .class("text-sm font-semibold text-foreground")
                .children(tr.t("Ads.campaigns.title")),
              h.p
                .class("text-xs text-muted-foreground")
                .children(tr.t("Ads.campaigns.description", { network: h.props.network })),
            ),
          campaignsLoading
            ? uiSkeleton(h, "h-16 w-full")
            : mergedCampaigns.length === 0
              ? h.p.class("text-xs text-muted-foreground").children(tr.t("Ads.campaigns.empty"))
              : h.div
                  .class("overflow-x-auto rounded-lg border border-border")
                  .children(
                    h.table
                      .class("w-full text-left text-xs")
                      .children(
                        h.thead
                          .class("border-b border-border bg-muted/40 text-muted-foreground")
                          .children(
                            h.tr.children(
                              h.th
                                .class("px-3 py-2 font-medium")
                                .children(tr.t("Ads.campaigns.name")),
                              h.th
                                .class("px-3 py-2 font-medium")
                                .children(tr.t("Ads.campaigns.status")),
                              h.th
                                .class("px-3 py-2 text-right font-medium")
                                .children(tr.t("Ads.campaigns.spend")),
                              h.th
                                .class("px-3 py-2 text-right font-medium")
                                .children(tr.t("Ads.campaigns.impressions")),
                              h.th
                                .class("px-3 py-2 text-right font-medium")
                                .children(tr.t("Ads.campaigns.clicks")),
                              h.th
                                .class("px-3 py-2 text-right font-medium")
                                .children(tr.t("Ads.campaigns.results")),
                            ),
                          ),
                        h.tbody
                          .class("divide-y divide-border")
                          .children(
                            ...mergedCampaigns.map((camp) =>
                              h.tr
                                .key(camp.campaignId)
                                .children(
                                  h.td
                                    .class("px-3 py-2 font-medium text-foreground")
                                    .children(camp.name),
                                  h.td
                                    .class("px-3 py-2")
                                    .children(
                                      uiBadge(
                                        h,
                                        tr.t("Ads.campaigns.statusValue", { status: camp.status }),
                                        camp.status === "active" ? "outline" : "secondary",
                                      ),
                                    ),
                                  h.td
                                    .class("px-3 py-2 text-right font-mono")
                                    .children(fmtMoney(camp.spend)),
                                  h.td
                                    .class("px-3 py-2 text-right font-mono")
                                    .children(formatInt(camp.impressions, h.props.locale)),
                                  h.td
                                    .class("px-3 py-2 text-right font-mono")
                                    .children(formatInt(camp.clicks, h.props.locale)),
                                  h.td
                                    .class("px-3 py-2 text-right font-mono")
                                    .children(
                                      camp.results === null
                                        ? tr.t("Ads.campaigns.noResults")
                                        : formatInt(camp.results, h.props.locale),
                                    ),
                                ),
                            ),
                          ),
                      ),
                  ),
        ),
      // Daily spend section
      h.div.class("flex flex-col gap-2.5").children(
        h.div
          .class("flex flex-col gap-0.5")
          .children(
            h.h3
              .class("text-sm font-semibold text-foreground")
              .children(tr.t("Ads.insights.title")),
            h.p
              .class("text-xs text-muted-foreground")
              .children(tr.t("Ads.insights.description", { network: h.props.network })),
          ),
        AsyncResult.match(h.queries.accountInsights, {
          onFailure: () =>
            h.p.class("text-xs text-muted-foreground").children(tr.t("Ads.insights.empty")),
          onInitial: () => uiSkeleton(h, "h-36 w-full"),
          onSuccess: ({ value }) => {
            if (value.days.length === 0) {
              return h.p
                .class("text-xs text-muted-foreground")
                .children(tr.t("Ads.insights.empty"));
            }

            const chartData = value.days.map((d) => ({
              label: d.day.slice(5),
              value: d.spend,
            }));

            return h.div.class("flex flex-col gap-3").children(
              h.div
                .class("grid gap-2 sm:grid-cols-4")
                .children(
                  uiCard(h, "p-3", "sm").children(
                    h.span
                      .class("text-xs text-muted-foreground")
                      .children(tr.t("Ads.insights.spend")),
                    h.span
                      .class("font-mono text-base font-semibold text-foreground")
                      .children(fmtMoney(value.totals.spend)),
                  ),
                  uiCard(h, "p-3", "sm").children(
                    h.span
                      .class("text-xs text-muted-foreground")
                      .children(tr.t("Ads.insights.impressions")),
                    h.span
                      .class("font-mono text-base font-semibold text-foreground")
                      .children(formatInt(value.totals.impressions, h.props.locale)),
                  ),
                  uiCard(h, "p-3", "sm").children(
                    h.span
                      .class("text-xs text-muted-foreground")
                      .children(tr.t("Ads.insights.clicks")),
                    h.span
                      .class("font-mono text-base font-semibold text-foreground")
                      .children(formatInt(value.totals.clicks, h.props.locale)),
                  ),
                  uiCard(h, "p-3", "sm").children(
                    h.span
                      .class("text-xs text-muted-foreground")
                      .children(tr.t("Ads.insights.results")),
                    h.span
                      .class("font-mono text-base font-semibold text-foreground")
                      .children(
                        value.totals.results === null
                          ? tr.t("Ads.insights.noResults")
                          : formatInt(value.totals.results, h.props.locale),
                      ),
                  ),
                ),
              svgBarChart(h, chartData, {
                ariaLabel: tr.t("Ads.insights.caption", {
                  currency: value.currency,
                  from: model.since,
                  to: model.until,
                }),
                height: 160,
              }),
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

const AdsMsg = UiSchema.TaggedEnum({
  ClosedGoogleDisclosure: {},
  ClickedConnectNetwork: { network: Network },
  ClickedDisconnectAccount: { adAccountId: Schema.String },
  ClickedOpenGoogleDisclosure: {},
  ClickedStopBoost: { boostId: Schema.String },
  Done: {},
  Failed: { message: Schema.String },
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
    ClickedDisconnectAccount: ($, { adAccountId }) =>
      $.evolve({ error: null }).run(
        AdsUI.DisconnectAdAccount.make({
          input: { adAccountId: AdAccountId.make(adAccountId) },
        }).pipe(
          Command.match({
            onFailure: (f) => AdsMsg.Failed({ message: f._tag }),
            onSuccess: () => AdsMsg.Done(),
          }),
        ),
      ),
    ClickedOpenGoogleDisclosure: ($) => $.evolve({ error: null, googleDisclosureOpen: true }),
    ClickedStopBoost: ($, { boostId }) =>
      $.evolve({ error: null }).run(
        AdsUI.StopBoost.make({
          input: { boostId: boostId as never },
        }).pipe(
          Command.match({
            onFailure: (f) => AdsMsg.Failed({ message: f._tag }),
            onSuccess: () => AdsMsg.Done(),
          }),
        ),
      ),
    ClosedGoogleDisclosure: ($) => $.evolve({ googleDisclosureOpen: false }),
    Done: ($) => $.evolve({ connectingNetwork: null, error: null }),
    Failed: ($, { message }) => $.evolve({ connectingNetwork: null, error: message }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";

    const enabledNetworks = AsyncResult.match(h.queries.networks, {
      onFailure: () => [],
      onInitial: () => [],
      onSuccess: ({ value }) => value.filter((n) => n.mode !== "off"),
    });

    const anySpend = enabledNetworks.some((n) => n.mode === "spend" && n.spends);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-6 p-6").children(
      // Intro + connect buttons
      h.div.class("flex flex-wrap items-start justify-between gap-4").children(
        h.div
          .class("flex max-w-2xl flex-col gap-1")
          .children(
            h.p.class("text-sm text-muted-foreground").children(tr.t("Ads.page.description")),
            enabledNetworks.length > 0 &&
              !anySpend &&
              h.p.class("text-xs text-muted-foreground").children(tr.t("Ads.page.readOnlyServer")),
          ),
        enabledNetworks.length > 0 &&
          h.div.class("flex flex-wrap items-center gap-2").children(
            ...enabledNetworks.map((offer) => {
              const networkLabel = tr.t("Ads.network", { network: offer.network });
              const label = tr.t("Ads.connections.connect", {
                network: networkLabel,
                several: "true",
              });

              return uiButton(h, {
                disabled: model.connectingNetwork !== null,
                onPress:
                  offer.network === "google"
                    ? AdsMsg.ClickedOpenGoogleDisclosure()
                    : AdsMsg.ClickedConnectNetwork({ network: offer.network }),
                size: "sm",
                variant: offer.network === "meta" ? "default" : "outline",
              }).children(
                icon(h, Plus, "size-3.5"),
                model.connectingNetwork === offer.network
                  ? tr.t("Ads.connections.connecting")
                  : label,
              );
            }),
          ),
      ),
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      // Mandatory Google Ads disclosure before redirecting to Google OAuth
      model.googleDisclosureOpen &&
        uiCard(h, "border-primary/40 bg-card p-5").children(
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
            }).children(icon(h, ExternalLink, "size-3.5"), tr.t("Ads.google.continue")),
          ),
        ),
      // Connected ad accounts
      h.section.class("flex flex-col gap-4").children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Ads.accounts.title")),
        AsyncResult.match(h.queries.accounts, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Ads.errors.unknown"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-24 w-full"),
          onSuccess: ({ value }) => {
            const list = value.items;

            if (list.length === 0) {
              return uiEmptyState(h, { title: tr.t("Ads.accounts.empty") });
            }

            return h.div.class("flex flex-col gap-4").children(
              ...list.map((acc) => {
                const digits = digitsOfCurrency(acc.currency);
                const fmt = (amount: number) =>
                  formatMoney(intlLocale, amount, acc.currency, digits);
                const network = networkOf(acc.networkAccountId);

                return uiCard(h, "gap-4 p-5")
                  .key(acc.adAccountId)
                  .children(
                    h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                      h.div
                        .class("flex flex-wrap items-center gap-2")
                        .children(
                          h.span
                            .class("text-base font-semibold text-foreground")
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
                        onPress: AdsMsg.ClickedDisconnectAccount({ adAccountId: acc.adAccountId }),
                        size: "xs",
                        variant: "ghost",
                      }).children(icon(h, Trash2, "size-3.5"), tr.t("Ads.accounts.disconnect")),
                    ),
                    h.dl
                      .class("grid gap-3 text-xs sm:grid-cols-4")
                      .children(
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.dt
                              .class("text-muted-foreground")
                              .children(tr.t("Ads.accounts.currency")),
                            h.dd
                              .class("font-mono font-medium text-foreground")
                              .children(acc.currency),
                          ),
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.dt
                              .class("text-muted-foreground")
                              .children(tr.t("Ads.accounts.timeZone")),
                            h.dd
                              .class("font-mono font-medium text-foreground")
                              .children(acc.timeZone),
                          ),
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.dt
                              .class("text-muted-foreground")
                              .children(tr.t("Ads.accounts.spendCap")),
                            h.dd
                              .class("font-medium text-foreground")
                              .children(
                                acc.spendCap === null
                                  ? tr.t("Ads.accounts.noSpendCap")
                                  : fmt(acc.spendCap),
                              ),
                          ),
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.dt
                              .class("text-muted-foreground")
                              .children(tr.t("Ads.accounts.amountSpent")),
                            h.dd
                              .class("font-medium text-foreground")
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
            );
          },
        }),
      ),
      // Boosts section (shown when spend mode is on or boosts exist)
      AsyncResult.match(h.queries.boosts, {
        onFailure: () => null,
        onInitial: () => null,
        onSuccess: ({ value }) => {
          const list = value.items;

          if (!anySpend && list.length === 0) {
            return null;
          }

          return h.section.class("flex flex-col gap-3").children(
            h.h2
              .class("text-sm font-medium text-foreground")
              .children(tr.t("Ads.paid.boostsTitle")),
            list.length === 0
              ? uiEmptyState(h, { title: tr.t("Ads.paid.noBoosts") })
              : uiListFrame(
                  h,
                  ...list.map((boost) =>
                    h.div
                      .key(boost.boostId)
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.div
                          .class("flex items-center gap-2")
                          .children(
                            h.span.class("font-medium").children(boost.boostId),
                            uiBadge(h, boost.status, "secondary"),
                          ),
                        boost.status === "Active" &&
                          uiButton(h, {
                            onPress: AdsMsg.ClickedStopBoost({
                              boostId: boost.boostId,
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children(tr.t("Ads.paid.stop")),
                      ),
                  ),
                ),
          );
        },
      }),
    );
  },
});
