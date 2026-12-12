import { DateTime, Effect, Exit, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink, Pause, Play, Plus, SlidersHorizontal, Trash2, TrendingUp } from "lucide";
import { AccountListed } from "peal-domain-ads/AdAccount/Accounts.query";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { NetworkOffer } from "peal-domain-ads/AdAccount/Networks.query";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { BoostRow } from "peal-domain-ads/Boost/BoostIndex";
import {
  calendarDays,
  dailyOverspendPercent,
  weeklySpendLimitDays,
} from "peal-domain-ads/Boost/Budget";
import { maxRunDays, maxStartAheadDays, planOf } from "peal-domain-ads/Boost/Plan";
import { maxAge, maxCountries, minAge } from "peal-domain-ads/Boost/Targeting";
import { Currency } from "peal-domain-ads/Money";
import { Network, NetworkAccountId } from "peal-domain-ads/Network";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { uiBarChart } from "peal-ui/effect/chart";
import { emptyAdsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiDialog, uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiRadioGroup,
  uiSettingsCard,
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
import { uiWidgetCard, uiWidgetMetric } from "peal-ui/effect/workspace/widget-card";
import { checkBoost, emptyBoostDraft, parseCountries, targetsEu } from "#ads/boost-draft.ts";
import type { BoostDraft, BoostProblem } from "#ads/boost-draft.ts";
import { adsErrorOf, explainAdsError } from "#ads/errors.ts";
import type { AdsError } from "#ads/errors.ts";
import { decimalOf, digitsOfCurrency, formatMoney, parseAmount } from "#ads/money.ts";
import { adAccountOf, boostOf, signInsOf } from "#ads/shapes.ts";
import { AdsUI, PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import {
  denialKindOf,
  readFailureOf,
  wordCommandFailure,
  wordReadFailure,
} from "#api/ui-errors.ts";
import type { AnyCommandFailure, AnyReadFailure } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, loadAnew } from "#app-context.ts";
import { RemoveAdSignInCommand, StartAdSignInCommand } from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import type { CalendarDate } from "#posts/zoned-time.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";

// ---------------------------------------------------------------------------
// Date, money, and localized Ads error helpers
// ---------------------------------------------------------------------------

const calendarDateFromIso = (today: string): CalendarDate => {
  const parts = today.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  return {
    day: Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1,
    month: Number.isFinite(month) && month >= 1 && month <= 12 ? month : 1,
    year: Number.isFinite(year) && year >= 2000 ? year : 2026,
  };
};

// Midday UTC guarantees the same calendar day across UTC-12..UTC+12 zones when computing monthIn.
const middayUtcFromDay = (today: string): DateTime.Utc => {
  const { day, month, year } = calendarDateFromIso(today);

  return DateTime.makeUnsafe({ day, hour: 12, month, year });
};

const lastDaysFromCalendarDay = (
  today: string,
  days = 30,
): { readonly since: string; readonly until: string } => {
  const { day, month, year } = calendarDateFromIso(today);
  const untilDate = DateTime.makeUnsafe({ day, month, year });
  const sinceDate = DateTime.subtract(untilDate, { days: days - 1 });

  return {
    since: DateTime.formatIsoDateUtc(sinceDate),
    until: DateTime.formatIsoDateUtc(untilDate),
  };
};

const formatInt = (n: number, locale: Locale): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US").format(n);

const formatDateShort = (at: DateTime.Utc, locale: Locale): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(at));

const formatDateInZone = (at: DateTime.Utc, locale: Locale, timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
      dateStyle: "medium",
      timeZone,
    }).format(DateTime.toDateUtc(at));
  } catch {
    return formatDateShort(at, locale);
  }
};

const formatAdsError = (err: AdsError, tr: Translator, intlLocale: string): string => {
  switch (err.key) {
    case "ceilingExceeded": {
      const digits = digitsOfCurrency(err.currency);
      const fmt = (amount: number) => formatMoney(intlLocale, amount, err.currency, digits);

      return tr.t("Ads.errors.ceilingExceeded", {
        ceiling: fmt(err.ceiling),
        committed: fmt(err.committed),
        requested: fmt(err.requested),
      });
    }

    case "currencyMismatch": {
      return tr.t("Ads.errors.currencyMismatch", { currency: err.accountCurrency });
    }

    case "boostInvalid": {
      if (err.violations.length === 0) {
        return tr.t("Ads.errors.boostInvalid", {
          maxAhead: maxStartAheadDays,
          maxDays: maxRunDays,
          violation: "other",
        });
      }

      return err.violations
        .map((violation) =>
          tr.t("Ads.errors.boostInvalid", {
            maxAhead: maxStartAheadDays,
            maxDays: maxRunDays,
            violation,
          }),
        )
        .join(" ");
    }

    case "limitReached": {
      return tr.t("Ads.errors.limitReached", {
        reason: err.reason,
        resetsAt: err.resetsAt,
      });
    }

    case "accountUnusable": {
      return tr.t("Ads.errors.accountUnusable", { reason: err.reason });
    }

    case "signInFailed": {
      return tr.t("Ads.errors.signInFailed", { reason: err.reason });
    }

    case "networkUnavailable": {
      return tr.t("Ads.errors.networkUnavailable", { seconds: 0, wait: "other" });
    }

    default: {
      return tr.has(`Ads.errors.${err.key}`)
        ? tr.t(`Ads.errors.${err.key}`)
        : tr.t("Ads.errors.unknown");
    }
  }
};

const adsCommandErrorOf = (failure: AnyCommandFailure): AdsError => {
  switch (failure._tag) {
    case "Rejected": {
      return explainAdsError(failure.rejection);
    }

    case "Denied": {
      return Option.getOrElse(adsErrorOf(Exit.fail(failure.error)), (): AdsError => ({
        key: "unknown",
      }));
    }

    case "TimedOut":
    case "Unknown": {
      return { key: "lost" };
    }
  }
};

const adsReadErrorOf = (failure: AnyReadFailure | undefined): Option.Option<AdsError> => {
  if (failure === undefined) {
    return Option.none();
  }

  switch (failure._tag) {
    case "Rejected": {
      return adsErrorOf(Exit.fail(failure.rejection));
    }

    case "Denied": {
      return Option.some(explainAdsError(failure.error));
    }

    case "TimedOut":
    case "Unknown": {
      return Option.none();
    }
  }
};

const adsCommandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly tr: Translator;
    readonly workspaceId: string;
  },
) => {
  const { locale, onRetry, tr, workspaceId } = options;
  const intlLocale = locale === "fr" ? "fr-FR" : "en-US";
  const denial = denialKindOf(failure);
  const explained = adsCommandErrorOf(failure);
  const description =
    explained.key === "unknown" && denial !== "none"
      ? wordCommandFailure(failure, tr)
      : formatAdsError(explained, tr, intlLocale);

  return h.div.class("flex flex-col gap-2").children(
    uiAlert(h, { description, variant: "destructive" }),
    failure._tag === "Unknown" &&
      onRetry !== undefined &&
      h.div.class("flex justify-end").children(
        uiButton(h, {
          onPress: onRetry(failure.commandId),
          size: "xs",
          variant: "outline",
        }).children(tr.t("ChannelsPage.retry")),
      ),
    denial === "signIn" &&
      h.div.class("flex justify-end").children(
        uiLinkButton(h, {
          href: localizePath("/login", locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("UserMenu.signIn")),
      ),
    denial === "twoStep" &&
      h.div.class("flex justify-end").children(
        uiLinkButton(h, {
          href: localizePath(`/${workspaceId}/settings/account/security`, locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("WorkspaceShell.pages.accountSecurity")),
      ),
  );
};

const adsReadFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyReadFailure | undefined,
  options: {
    readonly fallbackKey?: string | undefined;
    readonly locale: Locale;
    readonly tr: Translator;
    readonly workspaceId: string;
  },
) => {
  const { fallbackKey, locale, tr, workspaceId } = options;
  const intlLocale = locale === "fr" ? "fr-FR" : "en-US";
  const denial = denialKindOf(failure);
  const explained = adsReadErrorOf(failure);
  const description = Option.match(explained, {
    onNone: () => wordReadFailure(failure, tr, fallbackKey ?? "Ads.errors.unknown"),
    onSome: (err) =>
      err.key === "unknown" && denial !== "none"
        ? wordReadFailure(failure, tr, fallbackKey ?? "Ads.errors.unknown")
        : formatAdsError(err, tr, intlLocale),
  });

  return h.div.class("flex flex-col gap-2").children(
    uiAlert(h, { description, variant: "destructive" }),
    denial === "signIn" &&
      h.div.class("flex justify-end").children(
        uiLinkButton(h, {
          href: localizePath("/login", locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("UserMenu.signIn")),
      ),
    denial === "twoStep" &&
      h.div.class("flex justify-end").children(
        uiLinkButton(h, {
          href: localizePath(`/${workspaceId}/settings/account/security`, locale),
          size: "xs",
          variant: "outline",
        }).children(tr.t("WorkspaceShell.pages.accountSecurity")),
      ),
  );
};

const problemMessage = (problem: BoostProblem, tr: Translator): string =>
  tr.t("Ads.boost.problem", {
    max: maxAge,
    maxCountries,
    min: minAge,
    problem: problem === "declaration" ? "other" : problem,
  });

const boostField = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly control: View.Input<Msg, R>;
    readonly error?: string | null;
    readonly hint?: string | undefined;
    readonly id: string;
    readonly label: string;
    readonly labelFor?: boolean;
    readonly required?: boolean;
  },
) =>
  h.div.class("flex flex-col gap-1").children(
    options.labelFor === false
      ? h.span
          .attr("aria-hidden", "true")
          .class(labelClasses)
          .children(
            options.label,
            options.required === true &&
              h.span
                .attr("aria-hidden", "true")
                .class("ml-0.5 text-destructive-text")
                .children("*"),
          )
      : h.label
          .attr("for", options.id)
          .class(labelClasses)
          .children(
            options.label,
            options.required === true &&
              h.span
                .attr("aria-hidden", "true")
                .class("ml-0.5 text-destructive-text")
                .children("*"),
          ),
    options.control,
    options.hint !== undefined &&
      h.p.class("text-mini leading-copy text-muted-foreground").children(options.hint),
    options.error !== undefined &&
      options.error !== null &&
      options.error !== "" &&
      h.p
        .attr("role", "alert")
        .class("text-mini leading-copy font-medium text-destructive-text")
        .children(options.error),
  );

// ---------------------------------------------------------------------------
// Per-account Campaigns & Daily Spend Insights panel (7d / 30d / 90d window)
// Paid metrics are kept strictly labeled and never summed with organic counts.
// ---------------------------------------------------------------------------

const AdAccountInsightsMsg = UiSchema.TaggedEnum({
  ChangedDays: { days: Schema.Finite },
  ClickedLoadMoreCampaigns: {},
});

const AdAccountInsightsPanel = Html.component({
  message: AdAccountInsightsMsg,
  model: Schema.Struct({
    days: Schema.Finite,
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
              h.h4
                .class("text-ui font-medium text-foreground")
                .children(tr.t("Ads.campaigns.title")),
              h.p
                .class("text-mini leading-copy text-muted-foreground")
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
            ? h.p
                .class("text-mini leading-copy text-muted-foreground")
                .children(tr.t("Ads.campaigns.empty"))
            : h.div.class("flex min-w-0 flex-col gap-2.5").children(
                uiTable(
                  h,
                  {},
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
                        uiTableCell(h, "text-right text-mini tabular-nums", fmtMoney(camp.spend)),
                        uiTableCell(
                          h,
                          "text-right text-mini tabular-nums",
                          formatInt(camp.impressions, h.props.locale),
                        ),
                        uiTableCell(
                          h,
                          "text-right text-mini tabular-nums",
                          formatInt(camp.clicks, h.props.locale),
                        ),
                        uiTableCell(
                          h,
                          "text-right text-mini tabular-nums",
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
                h.h4
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("Ads.insights.title")),
                h.p
                  .class("text-mini leading-copy text-muted-foreground")
                  .children(tr.t("Ads.insights.description", { network: h.props.network })),
              ),
            h.span
              .class("text-mini tabular-nums text-ink-tertiary")
              .children(tr.t("Lists.lastDays", { days: model.days })),
          ),
        Option.match(AsyncResult.value(h.queries.accountInsights), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.accountInsights)
              ? h.p
                  .class("text-mini leading-copy text-muted-foreground")
                  .children(tr.t("Ads.insights.empty"))
              : uiSkeleton(h, "h-36 w-full"),
          onSome: (value) => {
            if (value.days.length === 0) {
              return h.p
                .class("text-mini leading-copy text-muted-foreground")
                .children(tr.t("Ads.insights.empty"));
            }

            const chartData = value.days.map((d) => ({
              label: d.day.slice(5),
              value: d.spend,
            }));

            return h.div.class("flex min-w-0 flex-col gap-3").children(
              h.div.class("grid min-w-0 grid-cols-2 gap-4 lg:grid-cols-4").children(
                uiWidgetMetric(h, {
                  label: tr.t("Ads.insights.spend"),
                  value: fmtMoney(value.totals.spend),
                }),
                uiWidgetMetric(h, {
                  label: tr.t("Ads.insights.impressions"),
                  value: formatInt(value.totals.impressions, h.props.locale),
                }),
                uiWidgetMetric(h, {
                  label: tr.t("Ads.insights.clicks"),
                  value: formatInt(value.totals.clicks, h.props.locale),
                }),
                uiWidgetMetric(h, {
                  label: tr.t("Ads.insights.results"),
                  value:
                    value.totals.results === null
                      ? tr.t("Ads.insights.noResults")
                      : formatInt(value.totals.results, h.props.locale),
                }),
              ),
              h.div
                .class("min-w-0 overflow-hidden rounded-card border border-hairline bg-card p-3")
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
// Per-account card wired to `adAccountOf`, `AdsUI.Spending`, and spending controls
// ---------------------------------------------------------------------------

const SpendingCommandError = Schema.Union([AdsUI.AllowSpending.error, AdsUI.StopSpending.error]);

const SpendingRetryAction = Schema.Union([
  Schema.TaggedStruct("Allow", { amount: Schema.Finite, currency: Schema.String }),
  Schema.TaggedStruct("Stop", {}),
]);

const AdAccountCardMsg = UiSchema.TaggedEnum({
  ChangedCeilingInput: { value: Schema.String },
  ClickedAllowSpending: {
    amount: Schema.Finite,
    currency: Schema.String,
    wasEnabled: Schema.Boolean,
  },
  ClickedBoost: {},
  ClickedDisconnect: {},
  ClickedRetry: { commandId: Schema.String },
  ClickedStopSpending: {},
  ClickedToggleSpendingForm: { prefill: Schema.String },
  InvalidCeiling: {},
  SpendingFailed: { action: SpendingRetryAction, failure: SpendingCommandError },
  SpendingSaved: { notice: Schema.String },
});

const AdAccountCardEvents = UiSchema.TaggedEnum({
  RequestedBoost: { adAccountId: Schema.String },
  RequestedDisconnect: { adAccountId: Schema.String, name: Schema.String },
});

const AdAccountCard = Html.component({
  events: AdAccountCardEvents,
  message: AdAccountCardMsg,
  model: Schema.Struct({
    busy: Schema.Boolean,
    ceilingInput: Schema.String,
    ceilingInvalid: Schema.Boolean,
    commandFailure: Schema.NullOr(
      Schema.Struct({
        action: SpendingRetryAction,
        error: SpendingCommandError,
      }),
    ),
    editingSpending: Schema.Boolean,
    notice: Schema.NullOr(Schema.String),
  }),
  name: "AdAccountCard",
  props: Schema.Struct({
    account: AccountListed,
    locale: Schema.Literals(["en", "fr"]),
    offers: Schema.Array(NetworkOffer),
    workspaceId: Schema.String,
  }),
  queries: {
    spending: {
      args: ({ props }) => ({ key: NetworkAccountId.make(props.account.networkAccountId) }),
      query: AdsUI.Spending,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({
    busy: false,
    ceilingInput: "",
    ceilingInvalid: false,
    commandFailure: null,
    editingSpending: false,
    notice: null,
  }),
  update: {
    ChangedCeilingInput: ($, { value }) =>
      $.evolve({ ceilingInput: value, ceilingInvalid: false, commandFailure: null, notice: null }),
    ClickedAllowSpending: ($, { amount, currency, wasEnabled }) => {
      const tr = createTranslator($.props.locale);
      const intlLocale = $.props.locale === "fr" ? "fr-FR" : "en-US";
      const ceilingFormatted = formatMoney(
        intlLocale,
        amount,
        currency,
        digitsOfCurrency(currency),
      );
      const action = { _tag: "Allow" as const, amount, currency };

      return $.evolve({
        busy: true,
        ceilingInvalid: false,
        commandFailure: null,
        notice: null,
      }).run(
        AdsUI.AllowSpending.make({
          input: {
            adAccountId: AdAccountId.make($.props.account.adAccountId),
            ceiling: { amount, currency: Currency.make(currency) },
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdAccountCardMsg.SpendingFailed({ action, failure }),
            onSuccess: () =>
              AdAccountCardMsg.SpendingSaved({
                notice: tr.t(wasEnabled ? "Ads.spending.changed" : "Ads.spending.turnedOn", {
                  ceiling: ceilingFormatted,
                  name: $.props.account.name,
                }),
              }),
          }),
        ),
      );
    },
    ClickedBoost: ($) =>
      $.emit(AdAccountCardEvents.RequestedBoost({ adAccountId: $.props.account.adAccountId })),
    ClickedDisconnect: ($) =>
      $.emit(
        AdAccountCardEvents.RequestedDisconnect({
          adAccountId: $.props.account.adAccountId,
          name: $.props.account.name,
        }),
      ),
    ClickedRetry: ($, { commandId }) => {
      if ($.model.commandFailure === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);
      const { action } = $.model.commandFailure;

      if (action._tag === "Allow") {
        const intlLocale = $.props.locale === "fr" ? "fr-FR" : "en-US";
        const ceilingFormatted = formatMoney(
          intlLocale,
          action.amount,
          action.currency,
          digitsOfCurrency(action.currency),
        );

        return $.evolve({ busy: true, commandFailure: null }).run(
          AdsUI.AllowSpending.make({
            commandId,
            input: {
              adAccountId: AdAccountId.make($.props.account.adAccountId),
              ceiling: { amount: action.amount, currency: Currency.make(action.currency) },
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => AdAccountCardMsg.SpendingFailed({ action, failure }),
              onSuccess: () =>
                AdAccountCardMsg.SpendingSaved({
                  notice: tr.t("Ads.spending.changed", {
                    ceiling: ceilingFormatted,
                    name: $.props.account.name,
                  }),
                }),
            }),
          ),
        );
      }

      return $.evolve({ busy: true, commandFailure: null }).run(
        AdsUI.StopSpending.make({
          commandId,
          input: { adAccountId: AdAccountId.make($.props.account.adAccountId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdAccountCardMsg.SpendingFailed({ action, failure }),
            onSuccess: () =>
              AdAccountCardMsg.SpendingSaved({
                notice: tr.t("Ads.spending.turnedOff", { name: $.props.account.name }),
              }),
          }),
        ),
      );
    },
    ClickedStopSpending: ($) => {
      const tr = createTranslator($.props.locale);
      const action = { _tag: "Stop" as const };

      return $.evolve({ busy: true, commandFailure: null, notice: null }).run(
        AdsUI.StopSpending.make({
          input: { adAccountId: AdAccountId.make($.props.account.adAccountId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdAccountCardMsg.SpendingFailed({ action, failure }),
            onSuccess: () =>
              AdAccountCardMsg.SpendingSaved({
                notice: tr.t("Ads.spending.turnedOff", { name: $.props.account.name }),
              }),
          }),
        ),
      );
    },
    ClickedToggleSpendingForm: ($, { prefill }) =>
      $.evolve({
        ceilingInput: $.model.editingSpending ? $.model.ceilingInput : prefill,
        ceilingInvalid: false,
        commandFailure: null,
        editingSpending: !$.model.editingSpending,
        notice: null,
      }),
    InvalidCeiling: ($) => $.evolve({ ceilingInvalid: true }),
    SpendingFailed: ($, { action, failure }) =>
      $.evolve({
        busy: false,
        commandFailure: { action, error: failure },
      }),
    SpendingSaved: ($, { notice }) =>
      $.evolve({
        busy: false,
        ceilingInvalid: false,
        commandFailure: null,
        editingSpending: false,
        notice,
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";
    const todayIso = Option.getOrElse(AsyncResult.value(h.queries.today), () => "2026-01-01");
    const now = middayUtcFromDay(todayIso);

    const ceiling = Option.match(AsyncResult.value(h.queries.spending), {
      onNone: () => null,
      onSome: ({ state }) => Option.getOrNull(state),
    });

    const account = adAccountOf(h.props.account, ceiling, h.props.offers, h.props.workspaceId, now);

    const fmt = (amount: number) =>
      formatMoney(intlLocale, amount, account.currency, account.minorUnitDigits);

    const parsedCeiling = parseAmount(model.ceilingInput, account.minorUnitDigits).pipe(
      Option.filter((minor) => minor > 0),
    );

    const spendingSummary =
      account.spendingEnabled && account.monthlyCeiling !== null
        ? tr.t("Ads.accounts.spendingOn", { ceiling: fmt(account.monthlyCeiling) })
        : account.serverReadsOnly
          ? tr.t("Ads.accounts.readOnlyServer")
          : account.boosts
            ? tr.t("Ads.accounts.spendingOff")
            : tr.t("Ads.accounts.readOnly");

    return uiWidgetCard(
      h,
      {
        headingLevel: 3,
        title: account.name,
      },
      h.div.class("flex min-w-0 flex-wrap items-center justify-between gap-2").children(
        h.div
          .class("flex min-w-0 flex-wrap items-center gap-2")
          .children(
            uiStatusDot(h, account.status === "active" ? "success" : "destructive"),
            uiBadge(h, tr.t("Ads.network", { network: account.network }), "secondary"),
            uiBadge(
              h,
              tr.t("Ads.accounts.status", { status: account.status }),
              account.status === "active" ? "outline" : "destructive",
            ),
          ),
        h.div.class("flex min-w-0 flex-wrap items-center gap-1.5").children(
          account.boosts &&
            account.spendingEnabled &&
            uiButton(h, {
              onPress: AdAccountCardMsg.ClickedBoost(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, TrendingUp, "size-3.5"), tr.t("Ads.boost.open")),
          account.boosts &&
            uiButton(h, {
              onPress: AdAccountCardMsg.ClickedToggleSpendingForm({
                prefill:
                  account.monthlyCeiling === null
                    ? ""
                    : decimalOf(account.monthlyCeiling, account.minorUnitDigits),
              }),
              size: "xs",
              variant: "outline",
            }).children(icon(h, SlidersHorizontal, "size-3.5"), tr.t("Ads.spending.title")),
          uiButton(h, {
            ariaLabel: `${tr.t("Ads.accounts.disconnect")} ${account.name}`,
            onPress: AdAccountCardMsg.ClickedDisconnect(),
            size: "xs",
            variant: "ghost",
          }).children(icon(h, Trash2, "size-3.5"), tr.t("Ads.accounts.disconnect")),
        ),
      ),
      h.dl.class("grid grid-cols-2 gap-3 text-mini sm:grid-cols-3").children(
        h.div
          .class("flex min-w-0 flex-col gap-0.5")
          .children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.accounts.currency")),
            h.dd
              .class("text-ui font-medium tabular-nums text-foreground")
              .children(account.currency),
          ),
        h.div
          .class("flex min-w-0 flex-col gap-0.5")
          .children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.accounts.timeZone")),
            h.dd.class("truncate text-ui font-medium text-foreground").children(account.timeZone),
          ),
        h.div
          .class("flex min-w-0 flex-col gap-0.5")
          .children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.accounts.spending")),
            h.dd
              .class("text-ui font-medium tabular-nums text-foreground")
              .children(spendingSummary),
          ),
        h.div
          .class("flex min-w-0 flex-col gap-0.5")
          .children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.accounts.spendCap")),
            h.dd
              .class("text-ui font-medium tabular-nums text-foreground")
              .children(
                account.spendCap === null ? tr.t("Ads.accounts.noSpendCap") : fmt(account.spendCap),
              ),
          ),
        h.div
          .class("flex min-w-0 flex-col gap-0.5")
          .children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.accounts.amountSpent")),
            h.dd
              .class("text-ui font-medium tabular-nums text-foreground")
              .children(
                account.amountSpent === null
                  ? tr.t("Ads.accounts.neverSynced")
                  : fmt(account.amountSpent),
              ),
          ),
        h.div.class("flex min-w-0 flex-col gap-0.5").children(
          h.dt
            .class("text-muted-foreground")
            .children(
              account.committedThisMonth !== null
                ? tr.t("Ads.accounts.committed")
                : tr.t("Ads.accounts.synced"),
            ),
          h.dd.class("text-ui font-medium tabular-nums text-foreground").children(
            account.committedThisMonth !== null
              ? fmt(account.committedThisMonth)
              : account.syncedAt === null
                ? tr.t("Ads.accounts.neverSynced")
                : tr.t("Ads.accounts.syncedAt", {
                    date: DateTime.toDateUtc(account.syncedAt),
                  }),
          ),
        ),
      ),
      model.notice !== null && uiAlert(h, { description: model.notice, variant: "default" }),
      model.commandFailure !== null &&
        adsCommandFailureAlert(h, model.commandFailure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => AdAccountCardMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      account.boosts &&
        model.editingSpending &&
        h.div
          .class("flex flex-col gap-3 rounded-card border border-hairline bg-card p-4 text-ui")
          .children(
            h.div
              .class("flex flex-col gap-1")
              .children(
                h.h4
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("Ads.spending.title")),
                h.p
                  .class("text-mini leading-copy text-muted-foreground")
                  .children(tr.t("Ads.spending.ownersOnly")),
              ),
            boostField(h, {
              control: uiInput(h, {
                disabled: model.busy,
                id: `ceiling-${account.id}`,
                inputMode: account.minorUnitDigits === 0 ? "numeric" : "decimal",
                invalid: model.ceilingInvalid,
                onUpdate: (value) => AdAccountCardMsg.ChangedCeilingInput({ value }),
                placeholder: account.minorUnitDigits === 0 ? "5000" : "50.00",
                type: "text",
                value: model.ceilingInput,
              }),
              error: model.ceilingInvalid
                ? tr.t("Ads.spending.ceilingInvalid", { digits: String(account.minorUnitDigits) })
                : null,
              hint: tr.t("Ads.spending.ceilingHint", { digits: String(account.minorUnitDigits) }),
              id: `ceiling-${account.id}`,
              label: tr.t("Ads.spending.ceiling", { currency: account.currency }),
            }),
            h.p.class("text-mini leading-copy tabular-nums text-muted-foreground").children(
              tr.t("Ads.spending.notice", {
                amount: Option.match(parsedCeiling, {
                  onNone: () => "",
                  onSome: fmt,
                }),
                known: Option.isSome(parsedCeiling) ? "true" : "false",
              }),
            ),
            h.p
              .class("text-mini leading-copy text-muted-foreground")
              .children(tr.t("Ads.spending.lowering")),
            h.div.class("flex flex-wrap items-center justify-end gap-2").children(
              account.spendingEnabled &&
                uiButton(h, {
                  disabled: model.busy,
                  onPress: AdAccountCardMsg.ClickedStopSpending(),
                  size: "xs",
                  variant: "destructive",
                }).children(tr.t("Ads.spending.turnOff")),
              uiButton(h, {
                disabled: model.busy,
                onPress: Option.match(parsedCeiling, {
                  onNone: () => AdAccountCardMsg.InvalidCeiling(),
                  onSome: (amount) =>
                    AdAccountCardMsg.ClickedAllowSpending({
                      amount,
                      currency: account.currency,
                      wasEnabled: account.spendingEnabled,
                    }),
                }),
                size: "xs",
                variant: "brand",
              }).children(
                tr.t(account.spendingEnabled ? "Ads.spending.change" : "Ads.spending.turnOn"),
              ),
            ),
          ),
      AdAccountInsightsPanel(h, {
        key: `insights-${account.id}`,
        props: {
          adAccountId: account.id,
          currency: account.currency,
          locale: h.props.locale,
          network: account.network,
          timeZone: account.timeZone,
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Per-boost row wired to `boostOf`, `AdsUI.Details`, Pause / Resume / Stop
// ---------------------------------------------------------------------------

const BoostControlError = Schema.Union([AdsUI.PauseBoost.error, AdsUI.ResumeBoost.error]);

const BoostControlAction = Schema.Literals(["pause", "resume"]);

const BoostListRowMsg = UiSchema.TaggedEnum({
  ClickedPause: {},
  ClickedResume: {},
  ClickedRetry: { commandId: Schema.String },
  ClickedStop: {},
  ControlFailed: { action: BoostControlAction, failure: BoostControlError },
  ControlSucceeded: { action: BoostControlAction },
});

const BoostListRowEvents = UiSchema.TaggedEnum({
  RequestedStop: { boostId: Schema.String },
});

const BoostListRow = Html.component({
  events: BoostListRowEvents,
  message: BoostListRowMsg,
  model: Schema.Struct({
    busy: Schema.Boolean,
    commandFailure: Schema.NullOr(
      Schema.Struct({
        action: BoostControlAction,
        error: BoostControlError,
      }),
    ),
    notice: Schema.NullOr(Schema.String),
  }),
  name: "BoostListRow",
  props: Schema.Struct({
    accountName: Schema.String,
    boost: BoostRow,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) => ({ key: BoostId.make(props.boost.boostId) }),
      query: AdsUI.Details,
    },
  },
}).make({
  init: () => ({
    busy: false,
    commandFailure: null,
    notice: null,
  }),
  update: {
    ClickedPause: ($) =>
      $.evolve({ busy: true, commandFailure: null, notice: null }).run(
        AdsUI.PauseBoost.make({
          input: { boostId: BoostId.make($.props.boost.boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => BoostListRowMsg.ControlFailed({ action: "pause", failure }),
            onSuccess: () => BoostListRowMsg.ControlSucceeded({ action: "pause" }),
          }),
        ),
      ),
    ClickedResume: ($) =>
      $.evolve({ busy: true, commandFailure: null, notice: null }).run(
        AdsUI.ResumeBoost.make({
          input: { boostId: BoostId.make($.props.boost.boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => BoostListRowMsg.ControlFailed({ action: "resume", failure }),
            onSuccess: () => BoostListRowMsg.ControlSucceeded({ action: "resume" }),
          }),
        ),
      ),
    ClickedRetry: ($, { commandId }) => {
      if ($.model.commandFailure === null) {
        return $.model;
      }

      const { action } = $.model.commandFailure;

      if (action === "pause") {
        return $.evolve({ busy: true, commandFailure: null }).run(
          AdsUI.PauseBoost.make({
            commandId,
            input: { boostId: BoostId.make($.props.boost.boostId) },
          }).pipe(
            Command.match({
              onFailure: (failure) => BoostListRowMsg.ControlFailed({ action, failure }),
              onSuccess: () => BoostListRowMsg.ControlSucceeded({ action }),
            }),
          ),
        );
      }

      return $.evolve({ busy: true, commandFailure: null }).run(
        AdsUI.ResumeBoost.make({
          commandId,
          input: { boostId: BoostId.make($.props.boost.boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => BoostListRowMsg.ControlFailed({ action, failure }),
            onSuccess: () => BoostListRowMsg.ControlSucceeded({ action }),
          }),
        ),
      );
    },
    ClickedStop: ($) =>
      $.emit(BoostListRowEvents.RequestedStop({ boostId: $.props.boost.boostId })),
    ControlFailed: ($, { action, failure }) =>
      $.evolve({
        busy: false,
        commandFailure: { action, error: failure },
      }),
    ControlSucceeded: ($, { action }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        busy: false,
        commandFailure: null,
        notice: tr.t("Ads.paid.done", { control: action }),
      });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";
    const details = Option.match(AsyncResult.value(h.queries.details), {
      onNone: () => null,
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => null,
          onSome: (s) => (s._tag === "Asked" ? s : null),
        }),
    });

    const boost = boostOf(h.props.boost, details);
    const digits = digitsOfCurrency(boost.currency);
    const fmt = (amount: number) => formatMoney(intlLocale, amount, boost.currency, digits);
    const committedLabel = fmt(boost.committed);

    const canPause = boost.state === "active" && !boost.stopping;
    const canResume = boost.state === "paused" && !boost.stopping;
    const canStop =
      (boost.state === "active" ||
        boost.state === "paused" ||
        boost.state === "requested" ||
        boost.state === "unconfirmed") &&
      !boost.stopping;

    return h.div.class("flex flex-col gap-2 px-4 py-3 text-ui").children(
      h.div.class("flex flex-wrap items-center justify-between gap-3").children(
        h.div.class("flex min-w-0 flex-col gap-1").children(
          h.div
            .class("flex flex-wrap items-center gap-2")
            .children(
              h.span.class("truncate font-medium text-foreground").children(h.props.accountName),
              uiBadge(
                h,
                tr.t("Ads.paid.state", { state: boost.state }),
                boost.state === "active"
                  ? "success"
                  : boost.state === "failed"
                    ? "destructive"
                    : boost.state === "unconfirmed"
                      ? "unconfirmed"
                      : "secondary",
              ),
            ),
          h.span.class("text-mini leading-copy tabular-nums text-ink-tertiary").children(
            boost.budget !== null
              ? tr.t("Ads.paid.boostLine", {
                  account: h.props.accountName,
                  budget: fmt(boost.budget.amount),
                  committed: committedLabel,
                  endsAt: DateTime.toDateUtc(boost.endsAt),
                  kind: boost.budget.kind,
                })
              : `${committedLabel} · ${formatDateShort(boost.endsAt, h.props.locale)}`,
          ),
          boost.state === "requested" &&
            h.p
              .class("text-mini leading-copy text-muted-foreground")
              .children(tr.t("Ads.paid.requested")),
          boost.stopping &&
            h.p
              .class("text-mini leading-copy text-muted-foreground")
              .children(tr.t("Ads.paid.stopping")),
          boost.state === "unconfirmed" &&
            h.p
              .class("text-mini leading-copy font-medium text-destructive-text")
              .children(tr.t("Ads.paid.unconfirmed")),
          boost.state === "failed" &&
            h.p.class("text-mini leading-copy text-destructive-text").children(
              [
                tr.t("Ads.paid.failed", {
                  reason: tr.t("Ads.paid.failureReason", {
                    reason: boost.failureReason ?? "other",
                  }),
                }),
                ...(boost.networkCode === null
                  ? []
                  : [tr.t("Ads.paid.networkCode", { code: boost.networkCode })]),
              ].join(" "),
            ),
        ),
        h.div.class("flex flex-wrap items-center gap-1.5").children(
          canPause &&
            uiButton(h, {
              disabled: model.busy,
              onPress: BoostListRowMsg.ClickedPause(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, Pause, "size-3"), tr.t("Ads.paid.pause")),
          canResume &&
            uiButton(h, {
              disabled: model.busy,
              onPress: BoostListRowMsg.ClickedResume(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, Play, "size-3"), tr.t("Ads.paid.resume")),
          canStop &&
            uiButton(h, {
              disabled: model.busy,
              onPress: BoostListRowMsg.ClickedStop(),
              size: "xs",
              variant: "destructive",
            }).children(tr.t("Ads.paid.stop")),
        ),
      ),
      model.notice !== null && uiAlert(h, { description: model.notice, variant: "default" }),
      model.commandFailure !== null &&
        adsCommandFailureAlert(h, model.commandFailure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => BoostListRowMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
    );
  },
});

// ---------------------------------------------------------------------------
// Boost Composer & Review Dialog wired to `#ads/boost-draft.ts` (`checkBoost`,
// `parseCountries`, `targetsEu`, `emptyBoostDraft`), EU DSA disclosures,
// `planOf`, `AllocateIdCommand`, and `AdsUI.RequestBoost`.
// ---------------------------------------------------------------------------

const BoostSubmitPayload = Schema.Struct({
  adAccountId: Schema.String,
  ageMax: Schema.Finite,
  ageMin: Schema.Finite,
  beneficiary: Schema.NullOr(Schema.String),
  budgetAmount: Schema.Finite,
  budgetKind: Schema.Literals(["daily", "total"]),
  countries: Schema.Array(Schema.String),
  currency: Schema.String,
  endsAt: Schema.DateTimeUtc,
  payer: Schema.NullOr(Schema.String),
  postId: Schema.String,
  startsAt: Schema.NullOr(Schema.DateTimeUtc),
  targetId: Schema.String,
});

const BoostComposerMsg = UiSchema.TaggedEnum({
  AllocatedBoostId: { boostId: Schema.String },
  ChangedAccount: { value: Schema.String },
  ChangedAgeMax: { value: Schema.String },
  ChangedAgeMin: { value: Schema.String },
  ChangedAmount: { value: Schema.String },
  ChangedBeneficiary: { value: Schema.String },
  ChangedCountries: { value: Schema.String },
  ChangedDeclared: { checked: Schema.Boolean },
  ChangedEndDate: { value: Schema.String },
  ChangedKind: { value: Schema.Literals(["daily", "total"]) },
  ChangedPayer: { value: Schema.String },
  ChangedPost: { value: Schema.String },
  ChangedStartDate: { value: Schema.String },
  ChangedTarget: { value: Schema.String },
  ClickedBack: {},
  ClickedClose: {},
  ClickedConfirm: { payload: BoostSubmitPayload },
  ClickedRetryConfirm: { commandId: Schema.String },
  ClickedReviewInvalid: {},
  ClickedReviewReady: { postId: Schema.String, targetId: Schema.String },
  ClosedAccountSelect: {},
  ClosedPostSelect: {},
  ClosedTargetSelect: {},
  OpenedAccountSelect: {},
  OpenedPostSelect: {},
  OpenedTargetSelect: {},
  RequestFailed: { failure: AdsUI.RequestBoost.error },
  RequestSucceeded: {},
});

const BoostComposerEvents = UiSchema.TaggedEnum({
  Closed: {},
  Created: {},
});

const invalidateBoostsCmd = Command.make("Ads/InvalidateBoosts", { args: Schema.Struct({}) }, () =>
  AdsUI.Boosts.invalidate(),
);

const buildRequestBoostInput = (boostId: string, payload: typeof BoostSubmitPayload.Type) => ({
  adAccountId: AdAccountId.make(payload.adAccountId),
  beneficiary: payload.beneficiary,
  boostId: BoostId.make(boostId),
  budget:
    payload.budgetKind === "daily"
      ? ({ _tag: "Daily", amount: payload.budgetAmount } as const)
      : ({ _tag: "Lifetime", amount: payload.budgetAmount } as const),
  currency: Currency.make(payload.currency),
  endsAt: payload.endsAt,
  payer: payload.payer,
  postId: PostId.make(payload.postId),
  specialAdCategory: "none" as const,
  startsAt: payload.startsAt,
  targetId: PostTargetId.make(payload.targetId),
  targeting: {
    ageMax: payload.ageMax,
    ageMin: payload.ageMin,
    countries: payload.countries,
  },
});

const BoostComposerDialog = Html.component({
  events: BoostComposerEvents,
  message: BoostComposerMsg,
  model: Schema.Struct({
    accountId: Schema.String,
    accountSelectOpen: Schema.Boolean,
    ageMax: Schema.String,
    ageMin: Schema.String,
    amount: Schema.String,
    beneficiary: Schema.String,
    boostId: Schema.NullOr(Schema.String),
    commandFailure: Schema.NullOr(AdsUI.RequestBoost.error),
    countries: Schema.String,
    declared: Schema.Boolean,
    endDate: Schema.String,
    kind: Schema.Literals(["daily", "total"]),
    lastSubmit: Schema.NullOr(BoostSubmitPayload),
    payer: Schema.String,
    postId: Schema.String,
    postSelectOpen: Schema.Boolean,
    showProblems: Schema.Boolean,
    startDate: Schema.String,
    step: Schema.Literals(["edit", "review"]),
    submitting: Schema.Boolean,
    targetId: Schema.String,
    targetSelectOpen: Schema.Boolean,
  }),
  name: "BoostComposerDialog",
  props: Schema.Struct({
    accounts: Schema.Array(AccountListed),
    initialAccountId: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    offers: Schema.Array(NetworkOffer),
    workspaceId: Schema.String,
  }),
  queries: {
    postDetails: {
      args: ({ model }) => (model.postId === "" ? undefined : { key: PostId.make(model.postId) }),
      query: PublishingUI.Details,
    },
    posts: {
      args: () => ({ input: { status: "finished" as const } }),
      query: PublishingUI.List,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    spending: {
      args: ({ model, props }) => {
        const chosen = props.accounts.find((a) => a.adAccountId === model.accountId);

        return chosen === undefined
          ? undefined
          : { key: NetworkAccountId.make(chosen.networkAccountId) };
      },
      query: AdsUI.Spending,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
  restore: (model) => ({
    ...model,
    accountSelectOpen: false,
    postSelectOpen: false,
    targetSelectOpen: false,
  }),
}).make({
  init: ($) => ({
    accountId: $.props.initialAccountId,
    accountSelectOpen: false,
    ageMax: emptyBoostDraft.ageMax,
    ageMin: emptyBoostDraft.ageMin,
    amount: emptyBoostDraft.amount,
    beneficiary: emptyBoostDraft.beneficiary,
    boostId: null,
    commandFailure: null,
    countries: emptyBoostDraft.countries,
    declared: emptyBoostDraft.declared,
    endDate: emptyBoostDraft.endDate,
    kind: emptyBoostDraft.kind,
    lastSubmit: null,
    payer: emptyBoostDraft.payer,
    postId: "",
    postSelectOpen: false,
    showProblems: false,
    startDate: emptyBoostDraft.startDate,
    step: "edit" as const,
    submitting: false,
    targetId: "",
    targetSelectOpen: false,
  }),
  update: {
    AllocatedBoostId: ($, { boostId }) =>
      $.evolve({
        accountSelectOpen: false,
        boostId,
        commandFailure: null,
        postSelectOpen: false,
        showProblems: false,
        step: "review" as const,
        targetSelectOpen: false,
      }),
    ChangedAccount: ($, { value }) =>
      $.evolve({ accountId: value, accountSelectOpen: false, commandFailure: null }),
    ChangedAgeMax: ($, { value }) => $.evolve({ ageMax: value, commandFailure: null }),
    ChangedAgeMin: ($, { value }) => $.evolve({ ageMin: value, commandFailure: null }),
    ChangedAmount: ($, { value }) => $.evolve({ amount: value, commandFailure: null }),
    ChangedBeneficiary: ($, { value }) => $.evolve({ beneficiary: value, commandFailure: null }),
    ChangedCountries: ($, { value }) => $.evolve({ commandFailure: null, countries: value }),
    ChangedDeclared: ($, { checked }) => $.evolve({ commandFailure: null, declared: checked }),
    ChangedEndDate: ($, { value }) => $.evolve({ commandFailure: null, endDate: value }),
    ChangedKind: ($, { value }) => $.evolve({ commandFailure: null, kind: value }),
    ChangedPayer: ($, { value }) => $.evolve({ commandFailure: null, payer: value }),
    ChangedPost: ($, { value }) =>
      $.evolve({
        commandFailure: null,
        postId: value,
        postSelectOpen: false,
        targetId: "",
        targetSelectOpen: false,
      }),
    ChangedStartDate: ($, { value }) => $.evolve({ commandFailure: null, startDate: value }),
    ChangedTarget: ($, { value }) =>
      $.evolve({ commandFailure: null, targetId: value, targetSelectOpen: false }),
    ClickedBack: ($) =>
      $.evolve({
        accountSelectOpen: false,
        commandFailure: null,
        postSelectOpen: false,
        step: "edit" as const,
        targetSelectOpen: false,
      }),
    ClickedClose: ($) => $.emit(BoostComposerEvents.Closed()),
    ClickedConfirm: ($, { payload }) => {
      if ($.model.submitting || $.model.boostId === null) {
        return $.model;
      }

      return $.evolve({
        commandFailure: null,
        lastSubmit: payload,
        submitting: true,
      }).run(
        AdsUI.RequestBoost.make({
          input: buildRequestBoostInput($.model.boostId, payload),
        }).pipe(
          Command.match({
            onFailure: (failure) => BoostComposerMsg.RequestFailed({ failure }),
            onSuccess: () => BoostComposerMsg.RequestSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryConfirm: ($, { commandId }) => {
      if ($.model.submitting || $.model.boostId === null || $.model.lastSubmit === null) {
        return $.model;
      }

      return $.evolve({ commandFailure: null, submitting: true }).run(
        AdsUI.RequestBoost.make({
          commandId,
          input: buildRequestBoostInput($.model.boostId, $.model.lastSubmit),
        }).pipe(
          Command.match({
            onFailure: (failure) => BoostComposerMsg.RequestFailed({ failure }),
            onSuccess: () => BoostComposerMsg.RequestSucceeded(),
          }),
        ),
      );
    },
    ClickedReviewInvalid: ($) =>
      $.evolve({
        accountSelectOpen: false,
        postSelectOpen: false,
        showProblems: true,
        targetSelectOpen: false,
      }),
    ClickedReviewReady: ($, { postId, targetId }) => {
      if ($.model.boostId !== null) {
        return $.evolve({
          accountSelectOpen: false,
          commandFailure: null,
          postId,
          postSelectOpen: false,
          showProblems: false,
          step: "review" as const,
          targetId,
          targetSelectOpen: false,
        });
      }

      return $.evolve({
        accountSelectOpen: false,
        commandFailure: null,
        postId,
        postSelectOpen: false,
        showProblems: false,
        targetId,
        targetSelectOpen: false,
      }).run(
        AllocateIdCommand.make({ prefix: "bst" }).pipe(
          Command.map((boostId) => BoostComposerMsg.AllocatedBoostId({ boostId })),
        ),
      );
    },
    ClosedAccountSelect: ($) => $.evolve({ accountSelectOpen: false }),
    ClosedPostSelect: ($) => $.evolve({ postSelectOpen: false }),
    ClosedTargetSelect: ($) => $.evolve({ targetSelectOpen: false }),
    OpenedAccountSelect: ($) =>
      $.evolve({ accountSelectOpen: true, postSelectOpen: false, targetSelectOpen: false }),
    OpenedPostSelect: ($) =>
      $.evolve({ accountSelectOpen: false, postSelectOpen: true, targetSelectOpen: false }),
    OpenedTargetSelect: ($) =>
      $.evolve({ accountSelectOpen: false, postSelectOpen: false, targetSelectOpen: true }),
    RequestFailed: ($, { failure }) => $.evolve({ commandFailure: failure, submitting: false }),
    RequestSucceeded: ($) =>
      $.evolve({ commandFailure: null, submitting: false })
        .run(invalidateBoostsCmd.make({}).pipe(Command.asNoop))
        .emit(BoostComposerEvents.Created()),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const intlLocale = h.props.locale === "fr" ? "fr-FR" : "en-US";
    const todayIso = Option.getOrElse(AsyncResult.value(h.queries.today), () => "2026-01-01");
    const today = calendarDateFromIso(todayIso);
    const now = middayUtcFromDay(todayIso);

    const spendableAccounts = h.props.accounts.filter(
      (row) => adAccountOf(row, null, h.props.offers, h.props.workspaceId, now).boosts,
    );

    const selectedRow = spendableAccounts.find((a) => a.adAccountId === model.accountId);
    const selectedCeiling = Option.match(AsyncResult.value(h.queries.spending), {
      onNone: () => null,
      onSome: ({ state }) => Option.getOrNull(state),
    });
    const selectedAccount =
      selectedRow === undefined
        ? undefined
        : adAccountOf(selectedRow, selectedCeiling, h.props.offers, h.props.workspaceId, now);

    const rosterById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
              }
            >(),
          onSome: (roster) => new Map(Object.entries(roster.accounts)),
        }),
    });

    const channelLabelOf = (socialAccountId: string): string => {
      const entry = rosterById.get(socialAccountId);

      if (entry === undefined) {
        return tr.t("Ads.paid.unknownChannel");
      }

      const name = entry.label ?? entry.displayName ?? entry.handle;

      return `${name} (${entry.platform})`;
    };

    const publishedPosts = Option.match(AsyncResult.value(h.queries.posts), {
      onNone: () => [],
      onSome: (page) =>
        page.items.filter(
          (post) => post.result === "published" || post.result === "partiallyPublished",
        ),
    });

    const postDetails = Option.match(AsyncResult.value(h.queries.postDetails), {
      onNone: () => null,
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => null,
          onSome: (post) => (post._tag === "Created" ? post : null),
        }),
    });

    const publishedTargets =
      postDetails === null
        ? []
        : postDetails.targets.filter(
            (target) => target.status._tag === "Published" || target.liveParts.length > 0,
          );

    const effectiveTarget =
      publishedTargets.find((t) => t.targetId === model.targetId) ?? publishedTargets[0];
    const effectiveTargetId = effectiveTarget?.targetId ?? "";
    const effectiveChannelLabel =
      effectiveTarget === undefined
        ? tr.t("Ads.paid.unknownChannel")
        : channelLabelOf(effectiveTarget.socialAccountId);

    const draft: BoostDraft = {
      accountId: model.accountId,
      ageMax: model.ageMax,
      ageMin: model.ageMin,
      amount: model.amount,
      beneficiary: model.beneficiary,
      countries: model.countries,
      declared: model.declared,
      endDate: model.endDate,
      kind: model.kind,
      payer: model.payer,
      startDate: model.startDate,
    };

    const checked = checkBoost(draft, {
      account: selectedAccount,
      boostId: model.boostId ?? "bst_preview",
      postId: model.postId,
      targetId: effectiveTargetId,
      today,
    });

    const problemSet = new Set<BoostProblem>(model.showProblems ? checked.problems : []);
    const problemOf = (...keys: readonly BoostProblem[]): string | null => {
      for (const key of keys) {
        if (problemSet.has(key)) {
          return problemMessage(key, tr);
        }
      }

      return null;
    };

    const euTargeted = targetsEu(model.countries);
    const parsedCountryCodes = parseCountries(model.countries);
    const canProceedToReview =
      Option.isSome(checked.boost) &&
      checked.problems.length === 0 &&
      model.postId !== "" &&
      effectiveTargetId !== "";

    const rawPostText = postDetails?.content.parts[0]?.text.trim() ?? "";
    const excerptCut = rawPostText.length > 140;
    const excerptText =
      rawPostText === ""
        ? tr.t("Ads.boost.summary.noText")
        : tr.t("Ads.boost.summary.excerpt", {
            cut: excerptCut ? "true" : "false",
            text: excerptCut ? rawPostText.slice(0, 140) : rawPostText,
          });

    const reviewBoost = Option.getOrUndefined(checked.boost);
    const reviewPlan =
      reviewBoost !== undefined && selectedAccount !== undefined
        ? planOf(
            {
              beneficiary: reviewBoost.beneficiary,
              budget: reviewBoost.budget,
              endsAt: reviewBoost.endsAt,
              payer: reviewBoost.payer,
              specialAdCategory: reviewBoost.specialAdCategory,
              startsAt: reviewBoost.startsAt,
              targeting: reviewBoost.targeting,
            },
            TimeZone.make(selectedAccount.timeZone),
            now,
          )
        : undefined;

    const editContent = h.div.class("flex flex-col gap-4").children(
      spendableAccounts.length === 0 &&
        uiAlert(h, { description: tr.t("Ads.boost.noAccount"), variant: "default" }),
      boostField(h, {
        control: uiSelect(h, {
          ariaLabel: tr.t("Ads.boost.account"),
          disabled: spendableAccounts.length === 0,
          invalid: problemSet.has("account"),
          items: [
            { label: tr.t("Ads.boost.accountPlaceholder"), value: "" },
            ...spendableAccounts.map((acc) => ({
              label: tr.t("Ads.boost.accountChoice", {
                currency: acc.currency,
                name: acc.name,
              }),
              value: acc.adAccountId,
            })),
          ],
          key: "boost-account-select",
          onChange: (value) => BoostComposerMsg.ChangedAccount({ value }),
          onClose: () => BoostComposerMsg.ClosedAccountSelect(),
          onOpen: () => BoostComposerMsg.OpenedAccountSelect(),
          open: model.accountSelectOpen,
          size: "sm",
          value: model.accountId,
        }),
        error: problemOf("account"),
        id: "boost-account-select",
        label: tr.t("Ads.boost.account"),
        labelFor: false,
        required: true,
      }),
      selectedAccount !== undefined &&
        !selectedAccount.spendingEnabled &&
        uiAlert(h, {
          description: tr.t("Ads.errors.spendingNotEnabled"),
          variant: "default",
        }),
      publishedPosts.length === 0
        ? uiAlert(h, {
            description: tr.t("Ads.boost.noPublishedPosts"),
            variant: "default",
          })
        : boostField(h, {
            control: uiSelect(h, {
              ariaLabel: tr.t("Ads.boost.summary.post"),
              invalid: model.showProblems && model.postId === "",
              items: [
                { label: tr.t("Ads.boost.postPlaceholder"), value: "" },
                ...publishedPosts.map((post) => ({
                  label: `${formatDateShort(post.scheduledAt ?? post.createdAt, h.props.locale)} · ${post.socialAccountIds.map(channelLabelOf).join(", ")}`,
                  value: post.postId,
                })),
              ],
              key: "boost-post-select",
              onChange: (value) => BoostComposerMsg.ChangedPost({ value }),
              onClose: () => BoostComposerMsg.ClosedPostSelect(),
              onOpen: () => BoostComposerMsg.OpenedPostSelect(),
              open: model.postSelectOpen,
              size: "sm",
              value: model.postId,
            }),
            error:
              model.showProblems && model.postId === "" ? tr.t("Ads.boost.postPlaceholder") : null,
            id: "boost-post-select",
            label: tr.t("Ads.boost.summary.post"),
            labelFor: false,
            required: true,
          }),
      model.postId !== "" &&
        (AsyncResult.isInitial(h.queries.postDetails)
          ? uiSkeleton(h, "h-9 w-full")
          : publishedTargets.length === 0
            ? uiAlert(h, {
                description: tr.t("Ads.boost.noPromotableTargets"),
                variant: "default",
              })
            : boostField(h, {
                control: uiSelect(h, {
                  ariaLabel: tr.t("Ads.boost.summary.channel"),
                  invalid: model.showProblems && effectiveTargetId === "",
                  items: [
                    { label: tr.t("Ads.boost.targetPlaceholder"), value: "" },
                    ...publishedTargets.map((target) => ({
                      label: channelLabelOf(target.socialAccountId),
                      value: target.targetId,
                    })),
                  ],
                  key: "boost-target-select",
                  onChange: (value) => BoostComposerMsg.ChangedTarget({ value }),
                  onClose: () => BoostComposerMsg.ClosedTargetSelect(),
                  onOpen: () => BoostComposerMsg.OpenedTargetSelect(),
                  open: model.targetSelectOpen,
                  size: "sm",
                  value: effectiveTargetId,
                }),
                error:
                  model.showProblems && effectiveTargetId === ""
                    ? tr.t("Ads.boost.targetPlaceholder")
                    : null,
                id: "boost-target-select",
                label: tr.t("Ads.boost.summary.channel"),
                labelFor: false,
                required: true,
              })),
      h.div.class("flex flex-col gap-1.5").children(
        h.span.class(labelClasses).children(tr.t("Ads.boost.kind")),
        uiRadioGroup(h, {
          ariaLabel: tr.t("Ads.boost.kind"),
          items: [
            { label: tr.t("Ads.boost.kindValue", { kind: "total" }), value: "total" },
            { label: tr.t("Ads.boost.kindValue", { kind: "daily" }), value: "daily" },
          ],
          key: "boost-budget-kind",
          onChange: (value) =>
            BoostComposerMsg.ChangedKind({ value: value === "daily" ? "daily" : "total" }),
          orientation: "horizontal",
          value: model.kind,
        }),
      ),
      boostField(h, {
        control: uiInput(h, {
          id: "boost-amount-input",
          inputMode: selectedAccount?.minorUnitDigits === 0 ? "numeric" : "decimal",
          invalid: problemSet.has("amount"),
          onUpdate: (value) => BoostComposerMsg.ChangedAmount({ value }),
          placeholder: selectedAccount?.minorUnitDigits === 0 ? "5000" : "50.00",
          type: "text",
          value: model.amount,
        }),
        error: problemOf("amount"),
        id: "boost-amount-input",
        label:
          selectedAccount === undefined
            ? tr.t("Ads.boost.amountNoCurrency")
            : tr.t("Ads.boost.amount", { currency: selectedAccount.currency }),
        required: true,
      }),
      h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
        boostField(h, {
          control: uiInput(h, {
            id: "boost-start-date",
            invalid: problemSet.has("start"),
            onUpdate: (value) => BoostComposerMsg.ChangedStartDate({ value }),
            type: "date",
            value: model.startDate,
          }),
          error: problemOf("start"),
          hint: tr.t("Ads.boost.startHint"),
          id: "boost-start-date",
          label: tr.t("Ads.boost.start"),
        }),
        boostField(h, {
          control: uiInput(h, {
            id: "boost-end-date",
            invalid: problemSet.has("end") || problemSet.has("endBeforeStart"),
            onUpdate: (value) => BoostComposerMsg.ChangedEndDate({ value }),
            type: "date",
            value: model.endDate,
          }),
          error: problemOf("end", "endBeforeStart"),
          hint: tr.t("Ads.boost.endHint", {
            max: maxRunDays,
            zone: selectedAccount?.timeZone ?? "",
            zoned: selectedAccount === undefined ? "false" : "true",
          }),
          id: "boost-end-date",
          label: tr.t("Ads.boost.end"),
          required: true,
        }),
      ),
      boostField(h, {
        control: uiInput(h, {
          id: "boost-countries-input",
          invalid: problemSet.has("countries"),
          onUpdate: (value) => BoostComposerMsg.ChangedCountries({ value }),
          placeholder: "FR, DE, ES",
          type: "text",
          value: model.countries,
        }),
        error: problemOf("countries"),
        hint: tr.t("Ads.boost.countriesHint", { max: maxCountries }),
        id: "boost-countries-input",
        label: tr.t("Ads.boost.countries"),
        required: true,
      }),
      h.div.class("grid grid-cols-2 gap-3").children(
        boostField(h, {
          control: uiInput(h, {
            id: "boost-age-min",
            inputMode: "numeric",
            invalid: problemSet.has("ages"),
            onUpdate: (value) => BoostComposerMsg.ChangedAgeMin({ value }),
            type: "text",
            value: model.ageMin,
          }),
          id: "boost-age-min",
          label: tr.t("Ads.boost.ageMin"),
        }),
        boostField(h, {
          control: uiInput(h, {
            id: "boost-age-max",
            inputMode: "numeric",
            invalid: problemSet.has("ages"),
            onUpdate: (value) => BoostComposerMsg.ChangedAgeMax({ value }),
            type: "text",
            value: model.ageMax,
          }),
          id: "boost-age-max",
          label: tr.t("Ads.boost.ageMax"),
        }),
      ),
      h.p
        .class("text-mini leading-copy text-muted-foreground")
        .children(tr.t("Ads.boost.agesHint", { max: maxAge, min: minAge })),
      problemSet.has("ages") &&
        h.p
          .attr("role", "alert")
          .class("text-mini leading-copy font-medium text-destructive-text")
          .children(problemMessage("ages", tr)),
      // Mandatory EU Digital Services Act (DSA) beneficiary & payer disclosure
      euTargeted &&
        h.div.class("flex flex-col gap-3 rounded-card border border-hairline bg-card p-4").children(
          h.p
            .class("text-mini leading-copy font-medium text-foreground")
            .children(tr.t("Ads.boost.partiesHint")),
          boostField(h, {
            control: uiInput(h, {
              id: "boost-beneficiary-input",
              invalid: problemSet.has("beneficiary"),
              maxLength: 512,
              onUpdate: (value) => BoostComposerMsg.ChangedBeneficiary({ value }),
              type: "text",
              value: model.beneficiary,
            }),
            error: problemOf("beneficiary"),
            id: "boost-beneficiary-input",
            label: tr.t("Ads.boost.beneficiary"),
            required: true,
          }),
          boostField(h, {
            control: uiInput(h, {
              id: "boost-payer-input",
              invalid: problemSet.has("payer"),
              maxLength: 512,
              onUpdate: (value) => BoostComposerMsg.ChangedPayer({ value }),
              type: "text",
              value: model.payer,
            }),
            error: problemOf("payer"),
            id: "boost-payer-input",
            label: tr.t("Ads.boost.payer"),
            required: true,
          }),
        ),
      // Mandatory special ad category / political ad declaration (undeclared draft is never sent)
      h.div.class("flex flex-col gap-1.5 rounded-card border border-hairline bg-card p-4").children(
        h.label
          .class("flex cursor-pointer items-start gap-2.5 text-mini leading-copy text-foreground")
          .children(
            uiCheckbox(h, {
              checked: model.declared,
              id: "boost-declaration-checkbox",
              onToggle: (checked) => BoostComposerMsg.ChangedDeclared({ checked }),
            }),
            h.span.children(tr.t("Ads.boost.declaration")),
          ),
        h.p
          .class("pl-6 text-mini leading-copy text-muted-foreground")
          .children(tr.t("Ads.boost.declarationHint")),
        problemSet.has("declaration") &&
          h.p
            .attr("role", "alert")
            .class("pl-6 text-mini leading-copy font-medium text-destructive-text")
            .children(problemMessage("declaration", tr)),
      ),
    );

    const reviewContent = (() => {
      if (reviewBoost === undefined || selectedAccount === undefined || reviewPlan === undefined) {
        return uiAlert(h, { description: tr.t("Ads.errors.unknown"), variant: "destructive" });
      }

      const fmt = (amount: number) =>
        formatMoney(intlLocale, amount, selectedAccount.currency, selectedAccount.minorUnitDigits);
      const countriesDisplay = Option.match(parsedCountryCodes, {
        onNone: () => reviewBoost.targeting.countries.join(", "),
        onSome: (codes) => codes.join(", "),
      });
      const planValid = reviewPlan._tag === "Plan" ? reviewPlan.plan : null;
      const runDays =
        planValid === null
          ? 0
          : calendarDays(
              planValid.startsAt,
              planValid.endsAt,
              TimeZone.make(selectedAccount.timeZone),
            );
      const budgetKind = reviewBoost.budget._tag === "Daily" ? "daily" : "total";

      return h.div.class("flex flex-col gap-4 text-mini leading-copy").children(
        reviewPlan._tag === "Invalid" &&
          uiAlert(h, {
            description: formatAdsError(
              { key: "boostInvalid", violations: reviewPlan.violations },
              tr,
              intlLocale,
            ),
            variant: "destructive",
          }),
        model.commandFailure !== null &&
          adsCommandFailureAlert(h, model.commandFailure, {
            locale: h.props.locale,
            onRetry: (commandId) => BoostComposerMsg.ClickedRetryConfirm({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        h.dl.class("grid grid-cols-1 gap-2.5 sm:grid-cols-2").children(
          h.div
            .class("flex flex-col gap-0.5 sm:col-span-2")
            .children(
              h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.post")),
              h.dd.class("text-foreground").children(excerptText),
            ),
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.channel")),
              h.dd.class("font-medium text-foreground").children(effectiveChannelLabel),
            ),
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.account")),
              h.dd.class("font-medium text-foreground").children(selectedAccount.name),
            ),
          h.div.class("flex flex-col gap-0.5 sm:col-span-2").children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.audience")),
            h.dd.class("text-foreground").children(
              tr.t("Ads.boost.summary.audienceValue", {
                ageMax: reviewBoost.targeting.ageMax,
                ageMin: reviewBoost.targeting.ageMin,
                countries: countriesDisplay,
                open: reviewBoost.targeting.ageMax >= maxAge ? "true" : "false",
              }),
            ),
          ),
          reviewBoost.beneficiary !== null &&
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.beneficiary")),
                h.dd.class("font-medium text-foreground").children(reviewBoost.beneficiary),
              ),
          reviewBoost.payer !== null &&
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.payer")),
                h.dd.class("font-medium text-foreground").children(reviewBoost.payer),
              ),
          planValid !== null &&
            h.div.class("flex flex-col gap-0.5 sm:col-span-2").children(
              h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.run")),
              h.dd.class("text-foreground").children(
                tr.t("Ads.boost.summary.runValue", {
                  days: runDays,
                  end: formatDateInZone(planValid.endsAt, h.props.locale, selectedAccount.timeZone),
                  start: formatDateInZone(
                    planValid.startsAt,
                    h.props.locale,
                    selectedAccount.timeZone,
                  ),
                  zone: selectedAccount.timeZone,
                }),
              ),
            ),
          h.div.class("flex flex-col gap-0.5").children(
            h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.budget")),
            h.dd.class("text-ui font-medium tabular-nums text-foreground").children(
              tr.t("Ads.boost.summary.budgetValue", {
                amount: fmt(reviewBoost.budget.amount),
                kind: budgetKind,
              }),
            ),
          ),
          planValid !== null &&
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.most")),
                h.dd
                  .class("text-ui font-semibold tabular-nums text-foreground")
                  .children(fmt(planValid.committed)),
              ),
          selectedAccount.monthlyCeiling !== null &&
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.ceiling")),
                h.dd
                  .class("text-ui tabular-nums text-foreground")
                  .children(fmt(selectedAccount.monthlyCeiling)),
              ),
          selectedAccount.committedThisMonth !== null &&
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.dt.class("text-muted-foreground").children(tr.t("Ads.boost.summary.committed")),
                h.dd
                  .class("text-ui tabular-nums text-foreground")
                  .children(fmt(selectedAccount.committedThisMonth)),
              ),
        ),
        planValid !== null &&
          h.p.class("text-mini leading-copy text-muted-foreground").children(
            tr.t("Ads.boost.summary.mostExplained", {
              days: runDays,
              kind: budgetKind,
              percent: dailyOverspendPercent,
              week: weeklySpendLimitDays,
            }),
          ),
        h.p
          .class("text-mini leading-copy text-muted-foreground")
          .children(tr.t("Ads.boost.summary.billing")),
        h.p
          .class("text-mini leading-copy text-muted-foreground")
          .children(tr.t("Ads.boost.summary.after")),
      );
    })();

    const footerButtons =
      model.step === "edit"
        ? [
            uiButton(h, {
              onPress: BoostComposerMsg.ClickedClose(),
              size: "sm",
              variant: "outline",
            }).children(tr.t("Ads.boost.closeDialog")),
            uiButton(h, {
              disabled: spendableAccounts.length === 0 || publishedPosts.length === 0,
              onPress: canProceedToReview
                ? BoostComposerMsg.ClickedReviewReady({
                    postId: model.postId,
                    targetId: effectiveTargetId,
                  })
                : BoostComposerMsg.ClickedReviewInvalid(),
              size: "sm",
              variant: "brand",
            }).children(tr.t("Ads.boost.review")),
          ]
        : [
            uiButton(h, {
              disabled: model.submitting,
              onPress: BoostComposerMsg.ClickedBack(),
              size: "sm",
              variant: "outline",
            }).children(tr.t("Ads.boost.summary.back")),
            (() => {
              const valid =
                reviewBoost !== undefined &&
                selectedAccount !== undefined &&
                reviewPlan?._tag === "Plan" &&
                model.boostId !== null;
              const confirmLabel = model.submitting
                ? tr.t("Ads.boost.summary.confirming")
                : valid
                  ? tr.t("Ads.boost.summary.confirm", {
                      amount: formatMoney(
                        intlLocale,
                        reviewPlan.plan.committed,
                        selectedAccount.currency,
                        selectedAccount.minorUnitDigits,
                      ),
                      date: formatDateInZone(
                        reviewPlan.plan.endsAt,
                        h.props.locale,
                        selectedAccount.timeZone,
                      ),
                    })
                  : tr.t("Ads.boost.review");

              return uiButton(h, {
                disabled: !valid || model.submitting,
                onPress: valid
                  ? BoostComposerMsg.ClickedConfirm({
                      payload: {
                        adAccountId: reviewBoost.accountId,
                        ageMax: reviewBoost.targeting.ageMax,
                        ageMin: reviewBoost.targeting.ageMin,
                        beneficiary: reviewBoost.beneficiary,
                        budgetAmount: reviewBoost.budget.amount,
                        budgetKind: reviewBoost.budget._tag === "Daily" ? "daily" : "total",
                        countries: reviewBoost.targeting.countries,
                        currency: reviewBoost.currency,
                        endsAt: reviewBoost.endsAt,
                        payer: reviewBoost.payer,
                        postId: reviewBoost.postId,
                        startsAt: reviewBoost.startsAt,
                        targetId: reviewBoost.targetId,
                      },
                    })
                  : BoostComposerMsg.ClickedBack(),
                size: "sm",
                variant: "brand",
              }).children(confirmLabel);
            })(),
          ];

    return uiDialog(h, {
      closeLabel: tr.t("Ads.boost.closeDialog"),
      content: model.step === "edit" ? editContent : reviewContent,
      ...(model.step === "edit" ? { description: tr.t("Ads.boost.description") } : {}),
      footer: footerButtons,
      key: "ads-boost-composer-dialog",
      onClose: () => BoostComposerMsg.ClickedClose(),
      open: true,
      size: "composer",
      title:
        model.step === "edit"
          ? tr.t("Ads.boost.title", { channel: effectiveChannelLabel })
          : tr.t("Ads.boost.summary.title"),
    });
  },
});

// ---------------------------------------------------------------------------
// Main Ads Page (/ads)
// ---------------------------------------------------------------------------

const AdsCommandError = Schema.Union([AdsUI.DisconnectAdAccount.error, AdsUI.StopBoost.error]);

const AdsRetryAction = Schema.Union([
  Schema.TaggedStruct("Disconnect", { adAccountId: Schema.String }),
  Schema.TaggedStruct("StopBoost", { boostId: Schema.String }),
]);

const AdsMsg = UiSchema.TaggedEnum({
  BoostCreated: {},
  ClickedConnectNetwork: { network: Network },
  ClickedDisconnectAccount: { adAccountId: Schema.String },
  ClickedLoadMoreAccounts: {},
  ClickedLoadMoreBoosts: {},
  ClickedOpenGoogleDisclosure: {},
  ClickedRemoveSignIn: { signInId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStopBoost: { boostId: Schema.String },
  ClosedBoostDialog: {},
  ClosedDisconnectConfirm: {},
  ClosedGoogleDisclosure: {},
  ClosedRemoveSignInConfirm: {},
  ClosedStopBoostConfirm: {},
  CommandFailed: { action: AdsRetryAction, failure: AdsCommandError },
  Done: { notice: Schema.NullOr(Schema.String) },
  Failed: { message: Schema.String },
  OpenedBoostDialog: { accountId: Schema.String },
  OpenedDisconnectConfirm: { adAccountId: Schema.String, name: Schema.String },
  OpenedRemoveSignInConfirm: { network: Network, signInId: Schema.String },
  OpenedStopBoostConfirm: { boostId: Schema.String },
  RedirectReady: { url: Schema.String },
  SignInRemoved: {},
});

const navigateAdsExternalCmd = Command.make(
  "Ads/NavigateExternal",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      loadAnew(url);
    }),
);

const refreshAfterSignInRemovalCmd = Command.make(
  "Ads/RefreshAfterSignInRemoval",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    AdsUI.SignIns.invalidate({ key: WorkspaceId.make(workspaceId) }).pipe(
      Effect.andThen(AdsUI.Accounts.invalidate()),
    ),
);

export const AdsPage = Html.component({
  message: AdsMsg,
  model: Schema.Struct({
    boostDialog: Schema.NullOr(
      Schema.Struct({
        accountId: Schema.String,
        nonce: Schema.Finite,
      }),
    ),
    boostDialogNonce: Schema.Finite,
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
    confirmRemoveSignIn: Schema.NullOr(
      Schema.Struct({
        network: Network,
        signInId: Schema.String,
      }),
    ),
    confirmStopBoostId: Schema.NullOr(Schema.String),
    connectingNetwork: Schema.NullOr(Network),
    error: Schema.NullOr(Schema.String),
    googleDisclosureOpen: Schema.Boolean,
    notice: Schema.NullOr(Schema.String),
    removingSignInId: Schema.NullOr(Schema.String),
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
    signIns: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AdsUI.SignIns,
    },
  },
}).make({
  init: () => ({
    boostDialog: null,
    boostDialogNonce: 0,
    commandFailure: null,
    confirmDisconnect: null,
    confirmRemoveSignIn: null,
    confirmStopBoostId: null,
    connectingNetwork: null,
    error: null,
    googleDisclosureOpen: false,
    notice: null,
    removingSignInId: null,
  }),
  update: {
    BoostCreated: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        boostDialog: null,
        commandFailure: null,
        error: null,
        notice: tr.t("Ads.boost.summary.accepted"),
      });
    },
    ClickedConnectNetwork: ($, { network }) => {
      if ($.model.connectingNetwork !== null) {
        return $.model;
      }

      return $.evolve({
        commandFailure: null,
        connectingNetwork: network,
        error: null,
        googleDisclosureOpen: false,
        notice: null,
      }).run(
        StartAdSignInCommand.make({
          locale: $.props.locale,
          network,
          workspaceId: $.props.workspaceId,
        }).pipe(
          Command.map((outcome) =>
            outcome._tag === "Redirect"
              ? AdsMsg.RedirectReady({ url: outcome.url })
              : AdsMsg.Failed({ message: outcome.message }),
          ),
        ),
      );
    },
    ClickedDisconnectAccount: ($, { adAccountId }) => {
      const tr = createTranslator($.props.locale);
      const name = $.model.confirmDisconnect?.name ?? "";
      const action = { _tag: "Disconnect" as const, adAccountId };

      return $.evolve({
        commandFailure: null,
        confirmDisconnect: null,
        error: null,
        notice: null,
      }).run(
        AdsUI.DisconnectAdAccount.make({
          input: { adAccountId: AdAccountId.make(adAccountId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
            onSuccess: () =>
              AdsMsg.Done({
                notice: name === "" ? null : tr.t("Ads.accounts.disconnected", { name }),
              }),
          }),
        ),
      );
    },
    ClickedLoadMoreAccounts: ($) => $.loadMore("accounts"),
    ClickedLoadMoreBoosts: ($) => $.loadMore("boosts"),
    ClickedOpenGoogleDisclosure: ($) =>
      $.evolve({ commandFailure: null, error: null, googleDisclosureOpen: true }),
    ClickedRemoveSignIn: ($, { signInId }) => {
      if ($.model.removingSignInId !== null) {
        return $.model;
      }

      return $.evolve({
        commandFailure: null,
        confirmRemoveSignIn: null,
        error: null,
        notice: null,
        removingSignInId: signInId,
      }).run(
        RemoveAdSignInCommand.make({
          locale: $.props.locale,
          signInId,
          workspaceId: $.props.workspaceId,
        }).pipe(
          Command.map((outcome) =>
            outcome._tag === "Removed"
              ? AdsMsg.SignInRemoved()
              : AdsMsg.Failed({ message: outcome.message }),
          ),
        ),
      );
    },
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
              onSuccess: () => AdsMsg.Done({ notice: null }),
            }),
          ),
        );
      }

      const tr = createTranslator($.props.locale);

      return $.evolve({ commandFailure: null, error: null }).run(
        AdsUI.StopBoost.make({
          commandId,
          input: { boostId: BoostId.make(action.boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
            onSuccess: () => AdsMsg.Done({ notice: tr.t("Ads.paid.done", { control: "stop" }) }),
          }),
        ),
      );
    },
    ClickedStopBoost: ($, { boostId }) => {
      const tr = createTranslator($.props.locale);
      const action = { _tag: "StopBoost" as const, boostId };

      return $.evolve({
        commandFailure: null,
        confirmStopBoostId: null,
        error: null,
        notice: null,
      }).run(
        AdsUI.StopBoost.make({
          input: { boostId: BoostId.make(boostId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AdsMsg.CommandFailed({ action, failure }),
            onSuccess: () => AdsMsg.Done({ notice: tr.t("Ads.paid.done", { control: "stop" }) }),
          }),
        ),
      );
    },
    ClosedBoostDialog: ($) => $.evolve({ boostDialog: null }),
    ClosedDisconnectConfirm: ($) => $.evolve({ confirmDisconnect: null }),
    ClosedGoogleDisclosure: ($) => $.evolve({ googleDisclosureOpen: false }),
    ClosedRemoveSignInConfirm: ($) => $.evolve({ confirmRemoveSignIn: null }),
    ClosedStopBoostConfirm: ($) => $.evolve({ confirmStopBoostId: null }),
    CommandFailed: ($, { action, failure }) =>
      $.evolve({
        commandFailure: { action, error: failure },
        connectingNetwork: null,
        error: null,
        removingSignInId: null,
      }),
    Done: ($, { notice }) =>
      $.evolve({
        commandFailure: null,
        connectingNetwork: null,
        error: null,
        notice,
        removingSignInId: null,
      }),
    Failed: ($, { message }) =>
      $.evolve({
        commandFailure: null,
        connectingNetwork: null,
        error: message,
        removingSignInId: null,
      }),
    OpenedBoostDialog: ($, { accountId }) => {
      const nextNonce = $.model.boostDialogNonce + 1;

      return $.evolve({
        boostDialog: { accountId, nonce: nextNonce },
        boostDialogNonce: nextNonce,
        commandFailure: null,
        error: null,
        notice: null,
      });
    },
    OpenedDisconnectConfirm: ($, { adAccountId, name }) =>
      $.evolve({ confirmDisconnect: { adAccountId, name } }),
    OpenedRemoveSignInConfirm: ($, { network, signInId }) =>
      $.evolve({ confirmRemoveSignIn: { network, signInId } }),
    OpenedStopBoostConfirm: ($, { boostId }) => $.evolve({ confirmStopBoostId: boostId }),
    RedirectReady: ($, { url }) =>
      $.evolve({ connectingNetwork: null }).run(
        navigateAdsExternalCmd.make({ url }).pipe(Command.asNoop),
      ),
    SignInRemoved: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        commandFailure: null,
        error: null,
        notice: tr.t("Ads.connections.removed"),
        removingSignInId: null,
      }).run(
        refreshAfterSignInRemovalCmd
          .make({ workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const accountsFailure = readFailureOf(h.queries.accounts);
    const signInsFailure = readFailureOf(h.queries.signIns);

    const networkOffers = Option.match(AsyncResult.value(h.queries.networks), {
      onNone: () => [],
      onSome: (value) => value,
    });
    const enabledNetworks = networkOffers.filter((n) => n.mode !== "off");

    const accountList = Option.match(AsyncResult.value(h.queries.accounts), {
      onNone: () => [],
      onSome: (value) => value.items,
    });
    const accountsById = new Map(accountList.map((acc) => [acc.adAccountId, acc.name]));

    const signInsList = Option.match(AsyncResult.value(h.queries.signIns), {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (view) => signInsOf(view.signIns, networkOffers),
        }),
    });

    const anySpend = enabledNetworks.some((n) => n.mode === "spend" && n.spends);
    const readOnlyServer = enabledNetworks.length > 0 && !anySpend;
    // Nobody signed in, no ad account and no boost: the page empty state
    // takes the sections' place (DESIGN.md, Empty states: Page). Only once
    // the networks are read, as the sign-ins listed are those of the
    // networks on offer, and once the boosts are read (or can't be).
    const networksRead = AsyncResult.value(h.queries.networks);
    const signInsRead = AsyncResult.value(h.queries.signIns);
    const accountsRead = AsyncResult.value(h.queries.accounts);
    const boostsRead = AsyncResult.value(h.queries.boosts);
    const signInsResolved = Option.isSome(signInsRead) || AsyncResult.isFailure(h.queries.signIns);
    const accountsResolved =
      Option.isSome(accountsRead) || AsyncResult.isFailure(h.queries.accounts);
    const boostsResolved = Option.isSome(boostsRead) || AsyncResult.isFailure(h.queries.boosts);
    const pageEmpty =
      Option.isSome(networksRead) &&
      Option.isSome(signInsRead) &&
      Option.isSome(accountsRead) &&
      !AsyncResult.isFailure(h.queries.networks) &&
      !AsyncResult.isFailure(h.queries.signIns) &&
      !AsyncResult.isFailure(h.queries.accounts) &&
      signInsList.length === 0 &&
      accountList.length === 0 &&
      Option.match(boostsRead, {
        onNone: () => AsyncResult.isFailure(h.queries.boosts),
        onSome: (value) => value.items.length === 0,
      });
    // Wait until signIns, accounts, and boosts resolve before rendering the
    // view bar so Connect buttons never flash ahead of an empty state.
    const showViewBar =
      !pageEmpty &&
      enabledNetworks.length > 0 &&
      signInsResolved &&
      accountsResolved &&
      boostsResolved;
    const hasMeta = enabledNetworks.some((offer) => offer.network === "meta");
    // Keep a single brand CTA per view: while the Google disclosure card is
    // open its Continue button is the sole brand CTA; otherwise when the
    // Boosts section renders its brand Boost button, Connect buttons stay
    // outline; when empty (or without a Boost section CTA), Meta Connect (or
    // the first enabled network when Meta is off) is the brand CTA.
    const hasBoostSectionCta =
      !pageEmpty && anySpend && accountList.length > 0 && Option.isSome(boostsRead);
    const connectButtons = (size: "sm" | "xs", emphasizePrimary: boolean) =>
      enabledNetworks.map((offer, index) => {
        const networkLabel = tr.t("Ads.network", { network: offer.network });
        const label = tr.t("Ads.connections.connect", {
          network: networkLabel,
          several: "true",
        });
        const isPrimaryOffer = hasMeta ? offer.network === "meta" : index === 0;

        return uiButton(h, {
          corners: "round",
          disabled: model.connectingNetwork !== null,
          onPress:
            offer.network === "google"
              ? AdsMsg.ClickedOpenGoogleDisclosure()
              : AdsMsg.ClickedConnectNetwork({ network: offer.network }),
          size,
          variant: emphasizePrimary && isPrimaryOffer ? "brand" : "outline",
        })
          .key(`connect-${offer.network}`)
          .children(
            icon(h, Plus, "size-3.5"),
            model.connectingNetwork === offer.network ? tr.t("Ads.connections.connecting") : label,
          );
      });

    // Mandatory Google Ads disclosure before redirecting to Google OAuth
    const googleDisclosure = () =>
      uiWidgetCard(
        h,
        {
          title: tr.t("Ads.google.title"),
        },
        h.div
          .class("flex flex-col gap-2 text-mini leading-copy text-muted-foreground")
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
      );

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      showViewBar &&
        uiViewBar(h, {
          right: h.div
            .class(
              "no-scrollbar -m-1 flex max-w-full min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto p-1",
            )
            .children(connectButtons("xs", !hasBoostSectionCta && !model.googleDisclosureOpen)),
        }),
      pageEmpty &&
        (model.notice !== null ||
          model.error !== null ||
          model.commandFailure !== null ||
          model.googleDisclosureOpen) &&
        h.div
          .class("mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-5 px-4 pt-4 sm:px-6 sm:pt-6")
          .children(
            model.notice !== null && uiAlert(h, { description: model.notice, variant: "default" }),
            model.error !== null &&
              uiAlert(h, { description: model.error, variant: "destructive" }),
            model.commandFailure !== null &&
              adsCommandFailureAlert(h, model.commandFailure.error, {
                locale: h.props.locale,
                onRetry: (commandId) => AdsMsg.ClickedRetryCommand({ commandId }),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            model.googleDisclosureOpen && googleDisclosure(),
          ),
      pageEmpty &&
        uiEmptyState(h, {
          ...(enabledNetworks.length > 0
            ? { action: connectButtons("sm", !model.googleDisclosureOpen) }
            : {}),
          // The required disclosure: the ad network bills each ad account
          // directly and Peal never handles the money.
          description: tr.t("Ads.page.description"),
          illustration: emptyAdsIllustration(h),
          ...(readOnlyServer ? { note: tr.t("Ads.page.readOnlyServer") } : {}),
          title: tr.t("Ads.accounts.empty"),
          variant: "page",
        }),
      // With the page empty state only the dialogs are left in the column,
      // so it keeps no room of its own.
      h.div
        .class(
          pageEmpty
            ? "contents"
            : "mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-5 p-4 sm:p-6",
        )
        .children(
          !pageEmpty &&
            h.p
              .class("text-mini leading-copy text-ink-tertiary")
              .children(tr.t("Ads.page.description")),
          !pageEmpty &&
            readOnlyServer &&
            h.p
              .class("text-mini leading-copy text-muted-foreground")
              .children(tr.t("Ads.page.readOnlyServer")),
          !pageEmpty &&
            model.notice !== null &&
            uiAlert(h, { description: model.notice, variant: "default" }),
          !pageEmpty &&
            model.error !== null &&
            uiAlert(h, { description: model.error, variant: "destructive" }),
          !pageEmpty &&
            model.commandFailure !== null &&
            adsCommandFailureAlert(h, model.commandFailure.error, {
              locale: h.props.locale,
              onRetry: (commandId) => AdsMsg.ClickedRetryCommand({ commandId }),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          // Mandatory Google Ads disclosure before redirecting to Google OAuth
          !pageEmpty && model.googleDisclosureOpen && googleDisclosure(),
          // Sign-ins section wired to `AdsUI.SignIns`, `signInsOf`, and `RemoveAdSignInCommand`
          !pageEmpty &&
            h.section.class("flex min-w-0 flex-col gap-3").children(
              h.div
                .class("flex flex-col gap-0.5")
                .children(
                  h.h2
                    .class("text-ui font-medium text-foreground")
                    .children(tr.t("Ads.connections.title")),
                  h.p
                    .class("text-mini leading-copy text-muted-foreground")
                    .children(tr.t("Ads.connections.description")),
                ),
              AsyncResult.isFailure(h.queries.signIns) &&
                adsReadFailureAlert(h, signInsFailure, {
                  fallbackKey: "Ads.errors.unknown",
                  locale: h.props.locale,
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              Option.match(AsyncResult.value(h.queries.signIns), {
                onNone: () =>
                  AsyncResult.isFailure(h.queries.signIns) ? null : uiSkeleton(h, "h-16 w-full"),
                onSome: () =>
                  signInsList.length === 0
                    ? uiEmptyState(h, {
                        headingLevel: 3,
                        title: tr.t("Ads.connections.empty"),
                        variant: "list",
                      })
                    : uiSettingsCard(
                        h,
                        ...signInsList.map((signIn) => {
                          const networkLabel = tr.t("Ads.network", { network: signIn.network });
                          const removingThis = model.removingSignInId === signIn.id;

                          return h.div
                            .key(signIn.id)
                            .class(
                              "flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                            )
                            .children(
                              h.div.class("flex min-w-0 flex-col gap-1").children(
                                h.div.class("flex flex-wrap items-center gap-2").children(
                                  uiStatusDot(
                                    h,
                                    signIn.access === "working" ? "success" : "destructive",
                                  ),
                                  h.span.class("font-medium text-foreground").children(
                                    tr.t("Ads.connections.item", {
                                      date: DateTime.toDateUtc(signIn.signedInAt),
                                      network: networkLabel,
                                    }),
                                  ),
                                  uiBadge(
                                    h,
                                    tr.t("Ads.connections.access", { access: signIn.access }),
                                    signIn.access === "working" ? "outline" : "destructive",
                                  ),
                                ),
                                h.p.class("text-mini leading-copy text-muted-foreground").children(
                                  tr.t("Ads.connections.maySpend", {
                                    maySpend: signIn.maySpend ? "true" : "false",
                                  }),
                                ),
                                signIn.access === "reconnectNeeded" &&
                                  h.p
                                    .class("text-mini leading-copy text-destructive-text")
                                    .children(tr.t("Ads.connections.reconnect")),
                              ),
                              uiButton(h, {
                                disabled: model.removingSignInId !== null,
                                onPress: AdsMsg.OpenedRemoveSignInConfirm({
                                  network: signIn.network,
                                  signInId: signIn.id,
                                }),
                                size: "xs",
                                variant: "ghost",
                              }).children(
                                icon(h, Trash2, "size-3.5"),
                                removingThis
                                  ? tr.t("Ads.connections.removing")
                                  : tr.t("Ads.connections.remove"),
                              ),
                            );
                        }),
                      ),
              }),
            ),
          // Connected ad accounts
          !pageEmpty &&
            h.section.class("flex min-w-0 flex-col gap-4").children(
              h.h2
                .class("text-ui font-medium text-foreground")
                .children(tr.t("Ads.accounts.title")),
              AsyncResult.isFailure(h.queries.accounts) &&
                adsReadFailureAlert(h, accountsFailure, {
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
                    return uiEmptyState(h, {
                      headingLevel: 3,
                      title: tr.t("Ads.accounts.empty"),
                      variant: "list",
                    });
                  }

                  return h.div.class("flex min-w-0 flex-col gap-4").children(
                    ...list.map((acc) =>
                      AdAccountCard(h, {
                        key: `account-${acc.adAccountId}`,
                        onEmit: {
                          RequestedBoost: ({ adAccountId }) =>
                            AdsMsg.OpenedBoostDialog({ accountId: adAccountId }),
                          RequestedDisconnect: ({ adAccountId, name }) =>
                            AdsMsg.OpenedDisconnectConfirm({ adAccountId, name }),
                        },
                        props: {
                          account: acc,
                          locale: h.props.locale,
                          offers: networkOffers,
                          workspaceId: h.props.workspaceId,
                        },
                      }),
                    ),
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
          // Boosts section (paid metrics strictly separate from organic analytics)
          Option.match(AsyncResult.value(h.queries.boosts), {
            onNone: () => null,
            onSome: (value) => {
              const list = value.items;

              if (pageEmpty || (!anySpend && list.length === 0)) {
                return null;
              }

              return h.section.class("flex min-w-0 flex-col gap-3").children(
                h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                  h.div
                    .class("flex flex-col gap-0.5")
                    .children(
                      h.h2
                        .class("text-ui font-medium text-foreground")
                        .children(tr.t("Ads.paid.boostsTitle")),
                      h.p
                        .class("text-mini leading-copy text-muted-foreground")
                        .children(tr.t("Ads.paid.note")),
                    ),
                  anySpend &&
                    accountList.length > 0 &&
                    uiButton(h, {
                      onPress: AdsMsg.OpenedBoostDialog({ accountId: "" }),
                      size: "xs",
                      variant: model.googleDisclosureOpen ? "outline" : "brand",
                    }).children(icon(h, TrendingUp, "size-3.5"), tr.t("Ads.boost.open")),
                ),
                list.length === 0
                  ? uiEmptyState(h, {
                      headingLevel: 3,
                      title: tr.t("Ads.paid.noBoosts"),
                      variant: "list",
                    })
                  : h.div.class("flex min-w-0 flex-col gap-3").children(
                      uiSettingsCard(
                        h,
                        ...list.map((boost) =>
                          BoostListRow(h, {
                            key: boost.boostId,
                            onEmit: {
                              RequestedStop: ({ boostId }) =>
                                AdsMsg.OpenedStopBoostConfirm({ boostId }),
                            },
                            props: {
                              accountName:
                                accountsById.get(boost.adAccountId) ??
                                tr.t("Ads.paid.unknownAccount"),
                              boost,
                              locale: h.props.locale,
                              workspaceId: h.props.workspaceId,
                            },
                          }),
                        ),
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
          model.boostDialog !== null &&
            BoostComposerDialog(h, {
              key: `boost-composer-${String(model.boostDialog.nonce)}`,
              onEmit: {
                Closed: () => AdsMsg.ClosedBoostDialog(),
                Created: () => AdsMsg.BoostCreated(),
              },
              props: {
                accounts: accountList,
                initialAccountId: model.boostDialog.accountId,
                locale: h.props.locale,
                offers: networkOffers,
                workspaceId: h.props.workspaceId,
              },
            }),
          uiAlertDialog(h, {
            cancelLabel: tr.t("Ads.google.cancel"),
            confirmLabel: tr.t("Ads.connections.remove"),
            description: tr.t("Ads.connections.removeDescription"),
            destructive: true,
            key: "ads-remove-sign-in-confirm",
            onCancel: () => AdsMsg.ClosedRemoveSignInConfirm(),
            onConfirm: () =>
              model.confirmRemoveSignIn !== null
                ? AdsMsg.ClickedRemoveSignIn({
                    signInId: model.confirmRemoveSignIn.signInId,
                  })
                : AdsMsg.ClosedRemoveSignInConfirm(),
            open: model.confirmRemoveSignIn !== null,
            title: tr.t("Ads.connections.removeTitle", {
              network:
                model.confirmRemoveSignIn === null
                  ? ""
                  : tr.t("Ads.network", { network: model.confirmRemoveSignIn.network }),
            }),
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
