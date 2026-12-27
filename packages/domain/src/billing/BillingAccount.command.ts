import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { PlanTier, XBillingMode } from "@peal/shared/Pricing";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

export const StripeId = Schema.NonEmptyString.check(Schema.isMaxLength(128));
export const NonNegativeCents = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const PositivePostCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

export const UsageMonth = Schema.String.annotate({
  description: "UTC calendar month in YYYY-MM format",
});

export class BillingAlreadyInitialized extends Domain.Rejection("BillingAlreadyInitialized") {}
export class BillingNotActive extends Domain.Rejection("BillingNotActive") {}
export class ActiveSubscriptionBlocksCardRemoval extends Domain.Rejection(
  "ActiveSubscriptionBlocksCardRemoval",
) {}
export class XLinkPostBlockedOnCloud extends Domain.Rejection("XLinkPostBlockedOnCloud") {}

export class XMonthlyCapExceeded extends Domain.Rejection("XMonthlyCapExceeded", {
  capCents: NonNegativeCents,
  projectedSpendCents: NonNegativeCents,
}) {}

export class BillingInitialized extends Domain.Event("BillingInitialized", {
  billingEnabled: Schema.Boolean,
  tier: PlanTier,
  workspaceId: WorkspaceId,
}) {}

export class PlanTierChanged extends Domain.Event("PlanTierChanged", {
  cancelAtPeriodEnd: Schema.optionalKey(Schema.Boolean),
  hasPaymentMethod: Schema.Boolean,
  paymentOverdue: Schema.optionalKey(Schema.Boolean),
  stripeCustomerId: Schema.NullOr(StripeId),
  stripeSubscriptionId: Schema.NullOr(StripeId),
  tier: PlanTier,
  workspaceId: WorkspaceId,
}) {}

export class SubscriptionCanceled extends Domain.Event("SubscriptionCanceled", {
  cancelImmediately: Schema.Boolean,
  stripeSubscriptionId: Schema.NullOr(StripeId),
  workspaceId: WorkspaceId,
}) {}

export class PaymentMethodRemoved extends Domain.Event("PaymentMethodRemoved", {
  stripeCustomerId: Schema.NullOr(StripeId),
  workspaceId: WorkspaceId,
}) {}

export class XGuardrailConfigured extends Domain.Event("XGuardrailConfigured", {
  mode: XBillingMode,
  monthlyCapCents: NonNegativeCents,
  workspaceId: WorkspaceId,
}) {}

export class XPostUsageRecorded extends Domain.Event("XPostUsageRecorded", {
  billedCents: NonNegativeCents,
  hasLink: Schema.Boolean,
  monthSpendAfterCents: NonNegativeCents,
  standardPostsUsedAfter: NonNegativeCents,
  stripeCustomerId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  usageMonth: Schema.optionalKey(UsageMonth),
  workspaceId: WorkspaceId,
}) {}

export class BillingPeriodReset extends Domain.Event("BillingPeriodReset", {
  usageMonth: Schema.optionalKey(UsageMonth),
  workspaceId: WorkspaceId,
}) {}

export class ByoXAppStatusUpdated extends Domain.Event("ByoXAppStatusUpdated", {
  configured: Schema.Boolean,
  workspaceId: WorkspaceId,
}) {}

export class BillingAccountClosed extends Domain.Event("BillingAccountClosed", {
  stripeCustomerId: Schema.NullOr(StripeId),
  stripeSubscriptionId: Schema.NullOr(StripeId),
  workspaceId: WorkspaceId,
}) {}

export class InitializeBilling extends Domain.Command("InitializeBilling", {
  events: [BillingInitialized],
  input: {
    billingEnabled: Schema.Boolean,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingAlreadyInitialized],
}) {}

export class ChangePlanTier extends Domain.Command("ChangePlanTier", {
  events: [PlanTierChanged],
  input: {
    cancelAtPeriodEnd: Schema.optionalKey(Schema.Boolean),
    hasPaymentMethod: Schema.Boolean,
    paymentOverdue: Schema.optionalKey(Schema.Boolean),
    stripeCustomerId: Schema.NullOr(StripeId),
    stripeSubscriptionId: Schema.NullOr(StripeId),
    tier: PlanTier,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingNotActive],
}) {}

export class CancelSubscription extends Domain.Command("CancelSubscription", {
  events: [SubscriptionCanceled],
  input: {
    cancelImmediately: Schema.Boolean,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, BillingNotActive],
}) {}

export class RemovePaymentMethod extends Domain.Command("RemovePaymentMethod", {
  events: [PaymentMethodRemoved],
  input: {
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, BillingNotActive, ActiveSubscriptionBlocksCardRemoval],
}) {}

export class ConfigureXGuardrail extends Domain.Command("ConfigureXGuardrail", {
  events: [XGuardrailConfigured],
  input: {
    mode: XBillingMode,
    monthlyCapCents: NonNegativeCents,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, BillingNotActive],
}) {}

/** Counts X posts against the plan, or refuses them. Sent before the posts go out. */
export class RecordXPostUsage extends Domain.Command("RecordXPostUsage", {
  events: [XPostUsageRecorded],
  input: {
    hasLink: Schema.Boolean,
    postCount: Schema.optionalKey(PositivePostCount),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingNotActive, XLinkPostBlockedOnCloud, XMonthlyCapExceeded],
}) {}

/** Gives back posts counted by `RecordXPostUsage` that never went out. */
export class ReleaseXPostUsage extends Domain.Command("ReleaseXPostUsage", {
  events: [XPostUsageRecorded],
  input: {
    postCount: PositivePostCount,
    /** The month the posts were counted in. A later month starts from zero without them. */
    usageMonth: UsageMonth,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingNotActive],
}) {}

export class ResetBillingPeriod extends Domain.Command("ResetBillingPeriod", {
  events: [BillingPeriodReset],
  input: {
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingNotActive],
}) {}

export class SetByoXAppConfigured extends Domain.Command("SetByoXAppConfigured", {
  events: [ByoXAppStatusUpdated],
  input: {
    configured: Schema.Boolean,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingNotActive],
}) {}

export class CloseBillingAccount extends Domain.Command("CloseBillingAccount", {
  events: [BillingAccountClosed],
  input: {
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, BillingNotActive],
}) {}
