import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ChevronRight, KeyRound, SlidersHorizontal } from "lucide";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cx } from "peal-ui/effect/cx";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiLinkButton,
  uiProgress,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsTitle,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { BillingUI, MediaUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery } from "#app-context.ts";
import {
  daysUntilResetOf,
  estimatedAccountChargeCents,
  formatStorageBytes,
  formatUsdCents,
  formatUsdExactCents,
  formatWholeCount,
  meterSummaryOf,
  peakAccountsOf,
  storageAllowanceOf,
} from "#billing/usage-summary.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Usage Page (/:workspaceId/usage) — Current UTC period meters
// ---------------------------------------------------------------------------

const UsagePanelMsg = UiSchema.TaggedEnum({
  ClickedRetryViews: {},
});

const retryUsageViewsCmd = Command.make(
  "Usage/RetryViews",
  {
    args: Schema.Struct({
      customerId: WorkspaceId,
      month: CalendarMonth,
      workspaceId: WorkspaceId,
    }),
  },
  ({ customerId, month, workspaceId }) =>
    Effect.all(
      [
        BillingUI.Standing.invalidate({ key: customerId }),
        BillingUI.Usage.invalidate({ key: periodId(customerId, month) }),
        BillingUI.AccountDays.invalidate({ key: periodId(customerId, month) }),
        MediaUI.Usage.invalidate({ key: workspaceId }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

const progressToneClass = (percent: number): string =>
  percent >= 100
    ? "[&_[data-slot=progress-indicator]]:bg-destructive"
    : percent >= 80
      ? "[&_[data-slot=progress-indicator]]:bg-warning"
      : "";

const usageMeterRow = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly badge?:
      | {
          readonly label: string;
          readonly variant: "brand" | "destructive" | "secondary" | "warning";
        }
      | undefined;
    readonly footer?: string;
    readonly key: string;
    readonly label: string;
    readonly max: number;
    readonly percent: number;
    readonly rightLabel: string;
    readonly subtitle: string;
    readonly value: number;
  },
) =>
  h.div
    .key(options.key)
    .class("flex flex-col gap-2.5 border-b border-border px-4 py-3.5 last:border-b-0")
    .children(
      h.div
        .class("flex flex-wrap items-start justify-between gap-2")
        .children(
          h.div
            .class("flex min-w-0 flex-col gap-0.5")
            .children(
              h.div
                .class("flex flex-wrap items-center gap-2")
                .children(
                  h.span.class("text-ui font-medium text-foreground").children(options.label),
                  options.badge !== undefined &&
                    uiBadge(h, options.badge.label, options.badge.variant),
                ),
              h.span.class("text-ui-xs text-ink-tertiary").children(options.subtitle),
            ),
          h.span
            .class("shrink-0 font-mono text-ui-xs font-medium text-foreground")
            .children(options.rightLabel),
        ),
      uiProgress(
        h,
        options.value,
        Math.max(1, options.max),
        cx("w-full", progressToneClass(options.percent)),
        options.label,
      ),
      options.footer !== undefined &&
        h.p.class("text-ui-xs text-ink-tertiary").children(options.footer),
    );

export const UsageCustomerPanel = Html.component({
  message: UsagePanelMsg,
  model: Schema.Struct({}),
  name: "UsageCustomerPanel",
  props: Schema.Struct({
    customerId: WorkspaceId,
    locale: Schema.Literals(["en", "fr"]),
    month: CalendarMonth,
    today: Schema.String,
    workspaceId: WorkspaceId,
  }),
  queries: {
    accountDays: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.AccountDays,
    },
    media: {
      args: ({ props }) => ({ key: props.workspaceId }),
      query: MediaUI.Usage,
    },
    standing: {
      args: ({ props }) => ({ key: props.customerId }),
      query: BillingUI.Standing,
    },
    usage: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.Usage,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryViews: ($) =>
      $.run(
        retryUsageViewsCmd
          .make({
            customerId: $.props.customerId,
            month: $.props.month,
            workspaceId: $.props.workspaceId,
          })
          .pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const standingFailure = readFailureOf(h.queries.standing);

    const standingState = Option.flatMap(
      AsyncResult.value(h.queries.standing),
      (snap) => snap.state,
    );
    const usageState = Option.flatMap(AsyncResult.value(h.queries.usage), (snap) => snap.state);
    const accountDaysState = Option.flatMap(
      AsyncResult.value(h.queries.accountDays),
      (snap) => snap.state,
    );
    const mediaState = Option.flatMap(AsyncResult.value(h.queries.media), (snap) => snap.state);

    const standing = Option.isSome(standingState) ? standingState.value.standing : "free";
    const hasPaymentMethod = standing !== "free";
    const connected = Option.isSome(standingState) ? standingState.value.connected : 0;
    const dailyPeaks = Option.isSome(accountDaysState) ? accountDaysState.value.peaks : undefined;
    const peak = peakAccountsOf(connected, dailyPeaks);
    const accountDays = Option.isSome(accountDaysState) ? accountDaysState.value.accountDays : 0;
    const estAccountCharge = estimatedAccountChargeCents(accountDays);
    const daysLeft = daysUntilResetOf(h.props.today);

    const meters = Option.isSome(usageState) ? usageState.value.meters : null;
    const assistantCapCents = Option.isSome(standingState)
      ? (standingState.value.spendCaps.assistant ?? rateCard.meters.assistantRequests.ceiling ?? 0)
      : (rateCard.meters.assistantRequests.ceiling ?? 0);
    const xCapCents = Option.isSome(standingState)
      ? (standingState.value.spendCaps.x ?? rateCard.x.defaultCeiling)
      : rateCard.x.defaultCeiling;

    const aiRequests = meterSummaryOf({
      billed: meters?.assistantRequests.billed ?? 0,
      chargeCents: meters?.assistantRequests.charge ?? 0,
      hasPaymentMethod,
      meter: "assistantRequests",
      peakAccounts: peak,
      used: meters?.assistantRequests.used ?? 0,
    });
    const aiImages = meterSummaryOf({
      billed: meters?.assistantImages.billed ?? 0,
      chargeCents: meters?.assistantImages.charge ?? 0,
      hasPaymentMethod,
      meter: "assistantImages",
      peakAccounts: peak,
      used: meters?.assistantImages.used ?? 0,
    });
    const automationRuns = meterSummaryOf({
      billed: meters?.automationRuns.billed ?? 0,
      chargeCents: meters?.automationRuns.charge ?? 0,
      hasPaymentMethod,
      meter: "automationRuns",
      peakAccounts: peak,
      used: meters?.automationRuns.used ?? 0,
    });
    const outboundMessages = meterSummaryOf({
      billed: meters?.outboundMessages.billed ?? 0,
      chargeCents: meters?.outboundMessages.charge ?? 0,
      hasPaymentMethod,
      meter: "outboundMessages",
      peakAccounts: peak,
      used: meters?.outboundMessages.used ?? 0,
    });
    const managedAds = meterSummaryOf({
      billed: meters?.managedAds.billed ?? 0,
      chargeCents: meters?.managedAds.charge ?? 0,
      hasPaymentMethod,
      meter: "managedAds",
      peakAccounts: peak,
      used: meters?.managedAds.used ?? 0,
    });

    const aiSpendCents = aiRequests.chargeCents + aiImages.chargeCents;
    const xSpendCents = meters?.xApi.charge ?? 0;
    const xPercent =
      xCapCents <= 0
        ? xSpendCents > 0
          ? 100
          : 0
        : Math.min(100, Math.round((xSpendCents / xCapCents) * 100));

    const storageBytes = Option.isSome(mediaState) ? mediaState.value.bytes : 0;
    const storageAllowance = storageAllowanceOf(connected, hasPaymentMethod);
    const storagePercent =
      storageAllowance <= 0
        ? 0
        : Math.min(100, Math.round((storageBytes / storageAllowance) * 100));

    const billingHref = localizePath(`/${h.props.workspaceId}/billing`, h.props.locale);
    const assistantSettingsHref = localizePath(
      `/${h.props.workspaceId}/settings/assistant`,
      h.props.locale,
    );

    const aiCapFooter = !hasPaymentMethod
      ? tr.t("Usage.ai.requiresPaymentMethod")
      : assistantCapCents > 0
        ? tr.t("Usage.ai.spendVsCap", {
            cap: formatUsdExactCents(h.props.locale, assistantCapCents),
            spent: formatUsdExactCents(h.props.locale, aiSpendCents),
          })
        : tr.t("Usage.ai.pausedAtCap");

    const aiRequestBadge = !hasPaymentMethod
      ? { label: tr.t("Usage.badges.paymentRequired"), variant: "secondary" as const }
      : aiRequests.remaining === 0 && assistantCapCents === 0
        ? { label: tr.t("Usage.badges.paused"), variant: "destructive" as const }
        : aiRequests.percent >= 80
          ? {
              label: tr.t("Usage.badges.remaining", {
                count: formatWholeCount(h.props.locale, aiRequests.remaining),
              }),
              variant: "warning" as const,
            }
          : {
              label: tr.t("Usage.badges.remaining", {
                count: formatWholeCount(h.props.locale, aiRequests.remaining),
              }),
              variant: "secondary" as const,
            };

    const aiImageBadge = !hasPaymentMethod
      ? { label: tr.t("Usage.badges.paymentRequired"), variant: "secondary" as const }
      : aiImages.remaining === 0 && assistantCapCents === 0
        ? { label: tr.t("Usage.badges.paused"), variant: "destructive" as const }
        : aiImages.percent >= 80
          ? {
              label: tr.t("Usage.badges.remaining", {
                count: formatWholeCount(h.props.locale, aiImages.remaining),
              }),
              variant: "warning" as const,
            }
          : {
              label: tr.t("Usage.badges.remaining", {
                count: formatWholeCount(h.props.locale, aiImages.remaining),
              }),
              variant: "secondary" as const,
            };

    const freeAccounts = freeAccountsOf();

    return h.div.class("flex flex-col gap-6").children(
      AsyncResult.isFailure(h.queries.standing) &&
        readFailureAlert(h, standingFailure, {
          fallbackKey: "Billing.loadFailed",
          locale: h.props.locale,
          onRetry: UsagePanelMsg.ClickedRetryViews(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      // Billing period bar + quick link to Billing settings
      h.div
        .class(
          "hairline rounded-card flex flex-wrap items-center justify-between gap-3 bg-surface-1 px-4 py-3",
        )
        .children(
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              h.span
                .class("text-ui font-medium text-foreground")
                .children(tr.t("Usage.period.title", { month: h.props.month })),
              h.span
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("Usage.period.resetsIn", { days: daysLeft })),
            ),
          uiLinkButton(h, {
            href: billingHref,
            size: "xs",
            variant: "outline",
          }).children(
            icon(h, SlidersHorizontal, "size-3.5"),
            tr.t("Usage.period.manageBilling"),
            icon(h, ChevronRight, "size-3.5"),
          ),
        ),

      // Connected accounts & account-days
      uiSettingsGroup(
        h,
        {
          description: tr.t("Usage.accounts.description", {
            days: rateCard.daysPerMonth,
            free: freeAccounts,
          }),
          title: tr.t("Usage.accounts.title"),
        },
        uiSettingsCard(
          h,
          h.div
            .class(
              "grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0",
            )
            .children(
              h.div
                .class("flex flex-col gap-1 px-4 py-3.5")
                .children(
                  h.span
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Usage.accounts.current")),
                  h.span
                    .class("font-mono text-ui-lg font-medium text-foreground")
                    .children(formatWholeCount(h.props.locale, connected)),
                ),
              h.div
                .class("flex flex-col gap-1 px-4 py-3.5")
                .children(
                  h.span
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Usage.accounts.peak")),
                  h.span
                    .class("font-mono text-ui-lg font-medium text-foreground")
                    .children(formatWholeCount(h.props.locale, peak)),
                ),
              h.div
                .class("flex flex-col gap-1 px-4 py-3.5")
                .children(
                  h.span
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Usage.accounts.accountDays")),
                  h.span
                    .class("font-mono text-ui-lg font-medium text-foreground")
                    .children(formatWholeCount(h.props.locale, accountDays)),
                ),
              h.div
                .class("flex flex-col gap-1 px-4 py-3.5")
                .children(
                  h.span
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Usage.accounts.estimatedCharge")),
                  h.span
                    .class("font-mono text-ui-lg font-medium text-foreground")
                    .children(formatUsdExactCents(h.props.locale, estAccountCharge)),
                ),
            ),
          uiSettingsCardBody(
            h,
            h.p.class("text-ui-xs leading-relaxed text-ink-tertiary").children(
              tr.t("Usage.accounts.monotonicNote", {
                cap: rateCard.meters.assistantRequests.perAccountCap ?? 100,
              }),
            ),
          ),
        ),
      ),

      // AI Copilot & AI Images
      uiSettingsGroup(
        h,
        {
          description: tr.t("Usage.ai.description", {
            cap: rateCard.meters.assistantRequests.perAccountCap ?? 100,
            imagesPerAccount: rateCard.meters.assistantImages.allowance,
            requestsPerAccount: rateCard.meters.assistantRequests.allowance,
          }),
          title: tr.t("Usage.ai.title"),
        },
        uiSettingsCard(
          h,
          usageMeterRow(h, {
            badge: aiRequestBadge,
            footer: aiCapFooter,
            key: "meter-ai-requests",
            label: tr.t("Usage.meters.assistantRequests"),
            max: hasPaymentMethod ? aiRequests.included : 1,
            percent: aiRequests.percent,
            rightLabel: hasPaymentMethod
              ? tr.t("Billing.meters.usedOf", {
                  most: aiRequests.included,
                  used: aiRequests.used,
                })
              : tr.t("Usage.ai.zeroIncluded"),
            subtitle: hasPaymentMethod
              ? tr.t("Usage.ai.perAccountFormula", {
                  accounts: aiRequests.effectiveAccounts,
                  perAccount:
                    aiRequests.perAccountAllowance ?? rateCard.meters.assistantRequests.allowance,
                  rate: formatUsdExactCents(
                    h.props.locale,
                    rateCard.prices.usd.meters.assistantRequests.cents,
                  ),
                })
              : tr.t("Usage.ai.freeHint", {
                  perAccount: rateCard.meters.assistantRequests.allowance,
                }),
            value: aiRequests.used,
          }),
          usageMeterRow(h, {
            badge: aiImageBadge,
            footer: aiCapFooter,
            key: "meter-ai-images",
            label: tr.t("Usage.meters.assistantImages"),
            max: hasPaymentMethod ? aiImages.included : 1,
            percent: aiImages.percent,
            rightLabel: hasPaymentMethod
              ? tr.t("Billing.meters.usedOf", {
                  most: aiImages.included,
                  used: aiImages.used,
                })
              : tr.t("Usage.ai.zeroIncluded"),
            subtitle: hasPaymentMethod
              ? tr.t("Usage.ai.perAccountFormula", {
                  accounts: aiImages.effectiveAccounts,
                  perAccount:
                    aiImages.perAccountAllowance ?? rateCard.meters.assistantImages.allowance,
                  rate: formatUsdExactCents(
                    h.props.locale,
                    rateCard.prices.usd.meters.assistantImages.cents,
                  ),
                })
              : tr.t("Usage.ai.freeHint", {
                  perAccount: rateCard.meters.assistantImages.allowance,
                }),
            value: aiImages.used,
          }),
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-wrap items-center justify-between gap-2").children(
              h.span
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("Billing.byok.description")),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiLinkButton(h, {
                  href: `${billingHref}#spend-caps`,
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("Usage.ai.adjustSpendCap")),
                uiLinkButton(h, {
                  href: assistantSettingsHref,
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, KeyRound, "size-3.5"), tr.t("Billing.byok.action")),
              ),
            ),
          ),
        ),
      ),

      // Platform & Workspace Meters
      uiSettingsGroup(
        h,
        {
          description: tr.t("Usage.platform.description"),
          title: tr.t("Usage.platform.title"),
        },
        uiSettingsCard(
          h,
          usageMeterRow(h, {
            key: "meter-automation-runs",
            label: tr.t("Usage.meters.automationRuns"),
            max: automationRuns.included,
            percent: automationRuns.percent,
            rightLabel: tr.t("Billing.meters.usedOf", {
              most: automationRuns.included,
              used: automationRuns.used,
            }),
            subtitle: tr.t("Usage.platform.overagePer", {
              per: formatWholeCount(h.props.locale, rateCard.prices.usd.meters.automationRuns.per),
              price: formatUsdCents(
                h.props.locale,
                rateCard.prices.usd.meters.automationRuns.cents,
              ),
            }),
            value: automationRuns.used,
          }),
          usageMeterRow(h, {
            key: "meter-outbound-messages",
            label: tr.t("Usage.meters.outboundMessages"),
            max: outboundMessages.included,
            percent: outboundMessages.percent,
            rightLabel: tr.t("Billing.meters.usedOf", {
              most: outboundMessages.included,
              used: outboundMessages.used,
            }),
            subtitle: tr.t("Usage.platform.overagePer", {
              per: formatWholeCount(
                h.props.locale,
                rateCard.prices.usd.meters.outboundMessages.per,
              ),
              price: formatUsdCents(
                h.props.locale,
                rateCard.prices.usd.meters.outboundMessages.cents,
              ),
            }),
            value: outboundMessages.used,
          }),
          usageMeterRow(h, {
            key: "meter-managed-ads",
            label: tr.t("Usage.meters.managedAds"),
            max: managedAds.included,
            percent: managedAds.percent,
            rightLabel: tr.t("Billing.meters.usedOf", {
              most: managedAds.included,
              used: managedAds.used,
            }),
            subtitle: tr.t("Usage.platform.overageEach", {
              price: formatUsdExactCents(
                h.props.locale,
                rateCard.prices.usd.meters.managedAds.cents,
              ),
            }),
            value: managedAds.used,
          }),
          usageMeterRow(h, {
            badge: !hasPaymentMethod
              ? { label: tr.t("Usage.badges.paymentRequired"), variant: "secondary" as const }
              : undefined,
            key: "meter-x-api",
            label: tr.t("Usage.meters.xApi"),
            max: Math.max(1, xCapCents),
            percent: xPercent,
            rightLabel: tr.t("Billing.meters.usedOfMoney", {
              most: formatUsdExactCents(h.props.locale, xCapCents),
              used: formatUsdExactCents(h.props.locale, xSpendCents),
            }),
            subtitle: tr.t("Usage.platform.xApiSubtitle"),
            value: xSpendCents,
          }),
          usageMeterRow(h, {
            key: "meter-media-storage",
            label: tr.t("Usage.meters.mediaStorage"),
            max: Math.max(1, storageAllowance),
            percent: storagePercent,
            rightLabel: tr.t("Billing.usage.ofStorage", {
              allowed: formatStorageBytes(h.props.locale, storageAllowance),
              used: formatStorageBytes(h.props.locale, storageBytes),
            }),
            subtitle: hasPaymentMethod
              ? tr.t("Usage.platform.storagePaying", {
                  minimum: formatStorageBytes(h.props.locale, rateCard.storage.minimum),
                  perAccount: formatStorageBytes(h.props.locale, rateCard.storage.perAccount),
                })
              : tr.t("Usage.platform.storageFree", {
                  limit: formatStorageBytes(h.props.locale, rateCard.storage.withoutPaymentMethod),
                }),
            value: storageBytes,
          }),
        ),
      ),
    );
  },
});

const UsagePageMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryUsagePageCmd = Command.make(
  "UsagePage/Retry",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.all(
      [
        BillingUI.Prices.invalidate({ input: {} }),
        BillingUI.Billed.invalidate({ key: WorkspaceId.make(workspaceId) }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

export const UsagePage = Html.component({
  message: UsagePageMsg,
  model: Schema.Struct({}),
  name: "UsagePage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    billed: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: BillingUI.Billed,
    },
    prices: {
      args: () => ({ input: {} }),
      query: BillingUI.Prices,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryUsagePageCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.prices);
    const wsId = WorkspaceId.make(h.props.workspaceId);
    const customerId = Option.match(AsyncResult.value(h.queries.billed), {
      onNone: () => wsId,
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => wsId,
          onSome: (s) => s.customerId ?? wsId,
        }),
    });
    const today = Option.match(AsyncResult.value(h.queries.today), {
      onNone: () => "2026-12-01",
      onSome: (day) => String(day),
    });
    const month = CalendarMonth.make(today.slice(0, 7));

    return uiSettingsPage(
      h,
      uiSettingsTitle(h, {
        description: tr.t("Usage.description"),
        title: tr.t("WorkspaceShell.pages.usage"),
      }),
      Option.match(AsyncResult.value(h.queries.prices), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.prices)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Billing.loadFailed",
                locale: h.props.locale,
                onRetry: UsagePageMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-40 w-full"),
        onSome: (value) =>
          h.div.class("flex flex-col gap-6").children(
            AsyncResult.isFailure(h.queries.prices) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Billing.loadFailed",
                locale: h.props.locale,
                onRetry: UsagePageMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            value._tag === "Metered"
              ? UsageCustomerPanel(h, {
                  key: `usage-customer-${customerId}-${month}`,
                  props: {
                    customerId,
                    locale: h.props.locale,
                    month,
                    today,
                    workspaceId: wsId,
                  },
                })
              : uiSettingsGroup(
                  h,
                  { title: tr.t("Billing.off.title") },
                  uiSettingsCard(
                    h,
                    uiSettingsCardBody(
                      h,
                      h.p
                        .class("text-ui-xs text-ink-tertiary")
                        .children(tr.t("Billing.off.description")),
                    ),
                  ),
                ),
          ),
      }),
    );
  },
});
