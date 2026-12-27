import * as Domain from "@alchemy.run/domain";
import { entitlementsFor, PlanTier, XBillingMode } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { BillingAccount } from "./BillingAccount.aggregate.ts";
import { NonNegativeCents, UsageMonth } from "./BillingAccount.command.ts";

export const WorkspaceEntitlementsViewState = Schema.Struct({
  billingEnabled: Schema.Boolean,
  byoXAppConfigured: Schema.optionalKey(Schema.Boolean),
  cancelAtPeriodEnd: Schema.Boolean,
  closed: Schema.Boolean,
  hasPaymentMethod: Schema.Boolean,
  paymentOverdue: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "A renewal payment failed, and Stripe is still trying to collect it.",
    }),
  ),
  tier: PlanTier,
  usageMonth: Schema.optionalKey(UsageMonth),
  xBillingMode: XBillingMode,
  xMonthSpendCents: NonNegativeCents,
  xMonthlyCapCents: NonNegativeCents,
  xStandardPostsUsed: NonNegativeCents,
});

export class WorkspaceEntitlements extends Domain.View("WorkspaceEntitlements", {
  computed: {
    extraSocialAccountUsdCents: (view) =>
      entitlementsFor(view.tier, view.billingEnabled).extraSocialAccountUsdCents,
    includedSocialAccounts: (view) =>
      entitlementsFor(view.tier, view.billingEnabled).includedSocialAccounts,
    maxSocialAccounts: (view) => entitlementsFor(view.tier, view.billingEnabled).maxSocialAccounts,
    monthlyPriceUsdCents: (view) =>
      entitlementsFor(view.tier, view.billingEnabled).monthlyPriceUsdCents,
    unlimitedWeeklyReviewLinks: (view) =>
      entitlementsFor(view.tier, view.billingEnabled).unlimitedWeeklyReviewLinks,
  },
  events: [],
  evolve: {
    BillingAccountClosed: (view) => ({
      ...view,
      cancelAtPeriodEnd: false,
      closed: true,
      hasPaymentMethod: false,
      paymentOverdue: false,
      tier: "free" as const,
    }),
    BillingInitialized: (_, event) => ({
      billingEnabled: event.billingEnabled,
      cancelAtPeriodEnd: false,
      closed: false,
      hasPaymentMethod: false,
      tier: event.tier,
      xBillingMode: "includedAllowance" as const,
      xMonthSpendCents: 0,
      xMonthlyCapCents: 0,
      xStandardPostsUsed: 0,
    }),
    BillingPeriodReset: (view, event) => ({
      ...view,
      ...(event.usageMonth !== undefined ? { usageMonth: event.usageMonth } : {}),
      xMonthSpendCents: 0,
      xStandardPostsUsed: 0,
    }),
    ByoXAppStatusUpdated: (view, event) => ({
      ...view,
      byoXAppConfigured: event.configured,
      xBillingMode:
        !event.configured && view.billingEnabled && view.xBillingMode === "byoApp"
          ? ("includedAllowance" as const)
          : view.xBillingMode,
    }),
    PaymentMethodRemoved: (view) => ({
      ...view,
      hasPaymentMethod: false,
    }),
    PlanTierChanged: (view, event) => ({
      ...view,
      cancelAtPeriodEnd: event.cancelAtPeriodEnd ?? false,
      hasPaymentMethod: event.hasPaymentMethod,
      paymentOverdue: event.paymentOverdue ?? false,
      tier: event.tier,
    }),
    SubscriptionCanceled: (view, event) => ({
      ...view,
      cancelAtPeriodEnd: !event.cancelImmediately,
      ...(event.cancelImmediately ? { paymentOverdue: false } : {}),
      tier: event.cancelImmediately ? ("free" as const) : view.tier,
    }),
    XGuardrailConfigured: (view, event) => ({
      ...view,
      xBillingMode: event.mode,
      xMonthlyCapCents: event.monthlyCapCents,
    }),
    XPostUsageRecorded: (view, event) => ({
      ...view,
      ...(event.usageMonth !== undefined ? { usageMonth: event.usageMonth } : {}),
      xMonthSpendCents: event.monthSpendAfterCents,
      xStandardPostsUsed: event.standardPostsUsedAfter,
    }),
  },
  from: [BillingAccount],
  initial: {
    billingEnabled: true,
    cancelAtPeriodEnd: false,
    closed: false,
    hasPaymentMethod: false,
    tier: "free",
    xBillingMode: "includedAllowance",
    xMonthSpendCents: 0,
    xMonthlyCapCents: 0,
    xStandardPostsUsed: 0,
  },
  key: BillingAccount,
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceEntitlementsViewState,
}) {}

export const WorkspaceEntitlementsLive = WorkspaceEntitlements.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key.id, "workspace:read", "workspace:read");
    }),
  ),
);
