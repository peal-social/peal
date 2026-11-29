import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authentication } from "./authentication.ts";
import {
  BillingIntervalSchema,
  MoneySchema,
  OrderablePlanSchema,
  PaidPlanSchema,
  PlanSchema,
} from "./billing-plans.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { ByteCountSchema, Int64Schema } from "./int64.ts";
import { MeterSchema, RateCardSchema, UnitPriceSchema } from "./rate-card.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

const describe = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotateKey({ description });

// Null for no limit.
const allowance = (what: string) =>
  describe(Schema.NullOr(Int64Schema), `${what} Null for no limit.`);

export const PlanAllowancesSchema = Schema.Struct({
  assistantRequests: allowance(
    "How many requests the writing assistant takes a day (UTC)."
  ),
  channels: allowance("How many channels may be connected."),
  mediaStorage: allowance(
    "How many bytes of media may be stored, uploads in progress included."
  ),
  members: allowance(
    "How many members the workspace may have, pending invitations counted when inviting."
  ),
  scheduledPosts: allowance(
    "How many posts may go out in a calendar month (UTC)."
  ),
}).annotate({
  description: "What a plan allows a workspace, limit by limit.",
  identifier: "PlanAllowances",
});

export type PlanAllowances = typeof PlanAllowancesSchema.Type;

export const PlanPriceSchema = Schema.Struct({
  month: describe(Schema.Int, "The price of a month."),
  year: describe(Schema.Int, "The price of a year."),
}).annotate({
  description:
    "A paid plan's prices, in cents of `Billing.currency`, excluding VAT.",
  identifier: "PlanPrice",
});

export type PlanPrice = typeof PlanPriceSchema.Type;

export const PlanOfferSchema = Schema.Struct({
  allowances: describe(
    PlanAllowancesSchema,
    "What the plan allows the billing account."
  ),
  plan: describe(PlanSchema, "The plan."),
  price: describe(
    Schema.NullOr(PlanPriceSchema),
    "The plan's prices. Null for `free` and `payAsYouGo`, which the rate card prices."
  ),
}).annotate({
  description: "A plan a workspace can be on, and what it allows.",
  identifier: "PlanOffer",
});

export type PlanOffer = typeof PlanOfferSchema.Type;

export const SubscriptionStatusSchema = Schema.Literals([
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
]).annotate({
  description: "Where a subscription stands, as Stripe names it.",
  identifier: "SubscriptionStatus",
});

export type SubscriptionStatus = typeof SubscriptionStatusSchema.Type;

export const BillingSubscriptionSchema = Schema.Struct({
  cancelAtPeriodEnd: describe(
    Schema.Boolean,
    "Whether the subscription ends when the period paid for does."
  ),
  currentPeriodEnd: describe(
    Schema.NullOr(InstantSchema),
    "When the period paid for ends, in UTC (ISO 8601): the next payment, or the end."
  ),
  endsAt: describe(
    Schema.NullOr(InstantSchema),
    "When the subscription ends once it is set to end, in UTC (ISO 8601): with the period paid for, or on the later day its cancellation asked for. Null while it renews."
  ),
  interval: describe(BillingIntervalSchema, "How often it is paid for."),
  plan: describe(PaidPlanSchema, "The plan it buys."),
  startedAt: describe(
    Schema.NullOr(InstantSchema),
    "When the contract started, in UTC (ISO 8601): the trial's first day for a trial."
  ),
  status: describe(SubscriptionStatusSchema, "Where it stands."),
  trialEnd: describe(
    Schema.NullOr(InstantSchema),
    "When its trial ends, in UTC (ISO 8601), for a subscription that started with one. Null otherwise."
  ),
}).annotate({
  description: "The subscription that buys the workspace its plan.",
  identifier: "BillingSubscription",
});

export type BillingSubscription = typeof BillingSubscriptionSchema.Type;

export const PeriodUsageSchema = Schema.Struct({
  resetsAt: describe(
    InstantSchema,
    "When the count starts again from zero, in UTC (ISO 8601)."
  ),
  used: describe(Schema.Int, "How many were used so far."),
}).annotate({
  description: "A count that starts again from zero at `resetsAt`.",
  identifier: "PeriodUsage",
});

export type PeriodUsage = typeof PeriodUsageSchema.Type;

export const UsageSchema = Schema.Struct({
  assistantRequests: describe(
    PeriodUsageSchema,
    "The writing assistant's requests today (UTC)."
  ),
  channels: describe(Schema.Int, "The channels connected."),
  mediaStorage: describe(
    ByteCountSchema,
    "The bytes of media stored, uploads in progress included."
  ),
  members: describe(Schema.Int, "The workspace's members."),
  scheduledPosts: describe(
    PeriodUsageSchema,
    "The posts going out this month (UTC)."
  ),
}).annotate({
  description: "How much of each limit the workspace uses now.",
  identifier: "Usage",
});

export type Usage = typeof UsageSchema.Type;

export const TrialOfferSchema = Schema.Struct({
  available: describe(
    Schema.Boolean,
    "Whether the member asking may start it for this workspace now. Always false: no new trial is offered."
  ),
  days: describe(Schema.Int, "How many days the trial lasts."),
  plan: describe(PaidPlanSchema, "The plan the trial is of."),
}).annotate({
  description:
    "The trial a workspace could start once, without a payment method. No new trial is offered: the free accounts replace it.",
  identifier: "TrialOffer",
});

export type TrialOffer = typeof TrialOfferSchema.Type;

export const BillingTransferSchema = Schema.Struct({
  expiresAt: describe(
    InstantSchema,
    "When the offer lapses, 7 days after it was made, in UTC (ISO 8601)."
  ),
  offeredAt: describe(
    InstantSchema,
    "When the offer was made, in UTC (ISO 8601)."
  ),
  offeredBy: describe(
    Schema.String.annotate({ format: "uuid" }),
    "The user id of the payer who made the offer."
  ),
  toUserId: describe(
    Schema.String.annotate({ format: "uuid" }),
    "The user id of the other owner of the workspace, who becomes its payer by accepting."
  ),
}).annotate({
  description: "An offer to hand a workspace to another payer, not yet taken.",
  identifier: "BillingTransfer",
});

export type BillingTransfer = typeof BillingTransferSchema.Type;

export const AccountWorkspaceSchema = Schema.Struct({
  name: describe(Schema.String, "The workspace's name."),
  workspaceId: describe(
    Schema.String.annotate({ format: "uuid" }),
    "The workspace's id."
  ),
}).annotate({
  description: "Another workspace of the same billing account.",
  identifier: "AccountWorkspace",
});

export type AccountWorkspace = typeof AccountWorkspaceSchema.Type;

export const BillingAccountSchema = Schema.Struct({
  billingWorkspaceId: describe(
    Schema.String.annotate({ format: "uuid" }),
    "The id of the workspace that bills the account, where its plan is ordered."
  ),
  billingWorkspaceName: describe(
    Schema.NullOr(Schema.String),
    "The billing workspace's name, for a member of it. Null for anyone else."
  ),
  id: describe(Schema.String, "The billing account's id."),
  otherWorkspaces: describe(
    Schema.Array(AccountWorkspaceSchema),
    "The account's other workspaces that the reader is a member of."
  ),
  partner: describe(
    Schema.Boolean,
    "Whether the account is a partner's: its home workspace and the workspaces it owns."
  ),
  payer: describe(Schema.Boolean, "Whether the reader pays for the account."),
  transfer: describe(
    Schema.NullOr(BillingTransferSchema),
    "The open offer to hand this workspace to another payer, shown to the payer and to the owner it is offered to. Null otherwise."
  ),
  workspaces: describe(
    Schema.Int,
    "How many workspaces the account holds, this one included."
  ),
}).annotate({
  description:
    "The billing account a workspace is on: who pays for it, a person or a partner, across every workspace of the account, which share one plan and count their channels together. The billing workspace holds the subscription.",
  identifier: "BillingAccount",
});

export type BillingAccount = typeof BillingAccountSchema.Type;

export const BillingAccountsUsageSchema = Schema.Struct({
  accountDays: describe(
    Schema.NullOr(Int64Schema),
    "The month's account-days so far, today's included. Null on a server that does not bill, which counts none."
  ),
  connected: describe(
    Schema.Int,
    "The accounts this workspace connected itself."
  ),
  estimate: describe(
    Schema.NullOr(MoneySchema),
    "What the month's account-days cost so far, by the rate card's ladder, in US dollar cents excluding tax. Null on a server that does not bill."
  ),
  nextAccount: describe(
    Schema.NullOr(MoneySchema),
    "What one more account would cost a month, at the band it falls in, in US dollar cents excluding tax. Null on a server that does not bill."
  ),
  pooled: describe(
    Schema.Int,
    "The accounts connected across the billing account's workspaces."
  ),
}).annotate({
  description:
    "The connected accounts of a workspace's billing account this calendar month (UTC), which per-account pricing bills: each day counts the most accounts connected at once across the account's workspaces, for days 1 to 30 (the 31st is free), and the month's account-days go through the rate card's ladder.",
  identifier: "BillingAccountsUsage",
});

export type BillingAccountsUsage = typeof BillingAccountsUsageSchema.Type;

export const SpendGroupSchema = Schema.Literals(["assistant", "x"]).annotate({
  description:
    "A group of meters a billing account bounds with a monthly ceiling of its own. `assistant`: the writing assistant's requests and images together; `x`: X's API.",
  identifier: "SpendGroup",
});

export type SpendGroup = typeof SpendGroupSchema.Type;

export const BillingMeterSchema = Schema.Struct({
  allowance: describe(Schema.Int, "The units the month includes."),
  billable: describe(
    Schema.NullOr(Schema.Int),
    "The units past the allowance billed this month: none without a payment method, which never passes it. Null for a workspace that does not bill the account, which reads no money of it."
  ),
  ceiling: describe(
    Schema.NullOr(MoneySchema),
    "The most the account spends past the allowance a month, for a meter whose group has a ceiling. Null for none, and for a workspace that does not bill the account."
  ),
  estimate: describe(
    Schema.NullOr(MoneySchema),
    "What `billable` costs so far, excluding tax. Null for a workspace that does not bill the account."
  ),
  group: describe(
    Schema.NullOr(SpendGroupSchema),
    "The group whose ceiling bounds the meter. Null for none."
  ),
  meter: describe(MeterSchema, "The meter."),
  most: describe(
    Schema.NullOr(Schema.Int),
    "The most units the account may use this month. Null for no end."
  ),
  price: describe(
    UnitPriceSchema,
    "What units past the allowance cost: `cents` for every `per`."
  ),
  priceConfirmed: describe(
    Schema.Boolean,
    "Whether the allowance and the price are decided. When false they are placeholders, shown as coming."
  ),
  resetsAt: describe(
    InstantSchema,
    "When the meter counts from zero: the first of next month, 00:00 UTC (ISO 8601)."
  ),
  used: describe(Schema.Int, "The units used this month."),
}).annotate({
  description:
    "A meter of the billing account this calendar month (UTC), across its workspaces. Without a payment method, the meter pauses at its allowance until `resetsAt`.",
  identifier: "BillingMeter",
});

export type BillingMeter = typeof BillingMeterSchema.Type;

/** What a member set a group's ceiling to. */
export const SpendCeilingPayloadSchema = Schema.Struct({
  // US dollar cents excluding tax, a month, past the allowances.
  cents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({ identifier: "SpendCeilingPayload" });

export type SpendCeilingPayload = typeof SpendCeilingPayloadSchema.Type;

/** A billing account's ceiling on a group of meters. */
export const SpendCeilingSchema = Schema.Struct({
  ceiling: MoneySchema,
  group: SpendGroupSchema,
  setAt: InstantSchema,
}).annotate({ identifier: "SpendCeiling" });

export type SpendCeiling = typeof SpendCeilingSchema.Type;

/** Whether a workspace reads its X channels' counts at X's rates. */
export const XReadsPayloadSchema = Schema.Struct({
  reads: Schema.Boolean,
}).annotate({ identifier: "XReadsPayload" });

export type XReadsPayload = typeof XReadsPayloadSchema.Type;

export const XUsageSchema = Schema.Struct({
  reads: describe(
    Schema.Boolean,
    "Whether the workspace reads its X channels' counts, which X bills."
  ),
  setAt: describe(
    Schema.NullOr(InstantSchema),
    "When `reads` last changed, in UTC (ISO 8601). Null when it never did, so it is off."
  ),
}).annotate({
  description:
    "A workspace's use of X's API on a server that bills, which X bills per call and Peal passes through at X's published rates (the rate card's `x.rates`), within the billing account's `x` ceiling: publishing to an X channel always counts, reading its counts only when `reads` is on.",
  identifier: "XUsage",
});

export type XUsage = typeof XUsageSchema.Type;

export const BillingSchema = Schema.Struct({
  account: describe(
    Schema.optionalKey(BillingAccountSchema),
    "The billing account the workspace is on, on a server that does not bill too. Older servers leave it out."
  ),
  accounts: describe(
    BillingAccountsUsageSchema,
    "The billing account's connected accounts this month, and their cost."
  ),
  allowances: describe(
    PlanAllowancesSchema,
    "What the plan allows the billing account. Every allowance is null on a server that does not bill."
  ),
  currency: describe(
    Schema.String,
    "The currency of the prices of the plans priced by tiers of channels. Per-account pricing is in US dollars."
  ),
  enabled: describe(
    Schema.Boolean,
    "Whether the server bills. When false, nothing is limited."
  ),
  estimate: describe(
    Schema.NullOr(MoneySchema),
    "What the month so far costs, excluding tax, from the server's own counts and the rate card (the connected accounts and the meters). The invoice is the one that counts. Null on a server that does not bill, and for a workspace that does not bill its account."
  ),
  meters: describe(
    Schema.NullOr(Schema.Array(BillingMeterSchema)),
    "The billing account's meters this month, on a server that bills. Null elsewhere, where nothing is metered."
  ),
  paymentFailed: describe(
    Schema.optionalKey(Schema.Boolean),
    "Whether the last payment of the billing account's per-account subscription failed: past due while Stripe retries (it still entitles), or unpaid once Stripe gave up (it no longer entitles). The payment method is updated in the customer portal. Told to the workspace that bills the account only, false elsewhere; older servers leave it out."
  ),
  paymentMethod: describe(
    Schema.Boolean,
    "Whether the billing account pays with a payment method: its per-account subscription is active or past due."
  ),
  plan: describe(
    Schema.NullOr(PlanSchema),
    "The workspace's plan. Null on a server that does not bill."
  ),
  plans: describe(
    Schema.Array(PlanOfferSchema),
    "The plans a workspace can be on, from the smallest, with what each allows the billing account. Empty on a server that does not bill."
  ),
  rateCard: describe(
    Schema.NullOr(RateCardSchema),
    "Per-account pricing's rates. Null on a server that does not bill."
  ),
  subscription: describe(
    Schema.NullOr(BillingSubscriptionSchema),
    "The subscription that buys the workspace its plan. Null without one, on a server that does not bill, and for a workspace that does not bill its account."
  ),
  trial: describe(
    Schema.NullOr(TrialOfferSchema),
    "The trial the workspace could start. Null on a server that does not bill."
  ),
  upcomingInvoice: describe(
    Schema.NullOr(MoneySchema),
    "What the payment provider's next invoice of the subscription takes, tax included, when it can say. Null otherwise."
  ),
  usage: describe(
    UsageSchema,
    "How much of each limit the workspace uses now."
  ),
  vatRate: describe(
    Schema.Int,
    "The VAT rate, in percent, that prices are shown with first."
  ),
  withdrawableUntil: describe(
    Schema.NullOr(InstantSchema),
    "Until when a consumer may withdraw from the subscription, in UTC (ISO 8601). Null otherwise."
  ),
  x: describe(
    Schema.optionalKey(Schema.NullOr(XUsageSchema)),
    "The workspace's use of X's API, passed through at X's rates. Null on a server that does not bill, where X's reads are the operator's switch. Older servers leave it out."
  ),
}).annotate({
  description:
    "A workspace's billing. On a server that bills, a workspace is on the free tier (`free`, no payment method) or on per-account pricing (`payAsYouGo`: each account past the free ones and each use past its allowance billed monthly at the rate card's prices); a subscription to a plan priced by tiers of channels keeps its plan until it ends. A workspace whose billing account another of its workspaces bills shares that account's plan and reads its pool and limits, but none of its money or contract. `account.billingWorkspaceId` names the workspace that bills.",
  identifier: "Billing",
});

export type Billing = typeof BillingSchema.Type;

export const HeldLimitSchema = Schema.Literals([
  "channels",
  "members",
  "mediaStorage",
]).annotate({
  description:
    "A limit a workspace holds things against, which a plan can shrink under: `channels` connected, `members`, or `mediaStorage` in bytes.",
  identifier: "HeldLimit",
});

export type HeldLimit = typeof HeldLimitSchema.Type;

export const ExcessSchema = Schema.Struct({
  allowed: describe(Int64Schema, "How much of it the plan allows."),
  limit: describe(HeldLimitSchema, "The limit."),
  used: describe(Int64Schema, "How much of it the workspace holds."),
}).annotate({
  description:
    "Something a workspace holds more of than its plan allows: `used` of `limit`, where the plan allows `allowed`.",
  identifier: "Excess",
});

export type Excess = typeof ExcessSchema.Type;

export const StandingSchema = Schema.Struct({
  account: describe(
    Schema.optionalKey(BillingAccountSchema),
    "The billing account the workspace is on, whose workspaces count their channels together, on a server that bills. Left out on one that does not, and by older servers."
  ),
  graceUntil: describe(
    Schema.optionalKey(Schema.NullOr(InstantSchema)),
    "Until when a workspace on the free tier that holds more accounts than it allows still schedules and publishes, in UTC (ISO 8601). It connects no more meanwhile, and must reduce or add a payment method by then; only the accounts it had connected before the grace started are graced. Null when no grace applies; older servers leave it out."
  ),
  mustReduce: describe(
    Schema.Boolean,
    "Whether the workspace must come back within its plan before anything else: it holds more channels or members than the plan allows, and schedules and publishes nothing until it does. Media over the plan only refuses uploads."
  ),
  over: describe(
    Schema.Array(ExcessSchema),
    "What the workspace holds beyond its plan. Empty on a server that does not bill."
  ),
  plan: describe(
    Schema.NullOr(PlanSchema),
    "The workspace's plan. Null on a server that does not bill."
  ),
  planWithRoom: describe(
    Schema.NullOr(PaidPlanSchema),
    "The plan that holds everything the workspace has, when it is over its own: `payAsYouGo`, with a payment method. Null within its plan, or when no plan holds that much."
  ),
  scheduledPosts: describe(
    Schema.Int,
    "The posts scheduled to go out this month (UTC). While `mustReduce`, each fails when due, with `planLimit` as its reason, and can be posted again once the workspace is within its plan."
  ),
}).annotate({
  description:
    "Where a workspace stands against its plan. A plan that shrinks under a workspace (its trial ends, its subscription is cancelled or left unpaid) deletes nothing, so the workspace can hold more than the plan allows.",
  identifier: "Standing",
});

export type Standing = typeof StandingSchema.Type;

/** Whom a workspace's payer offers it to. */
export const TransferPayloadSchema = Schema.Struct({
  // Another owner of the workspace, by user id.
  toUserId: Schema.String,
}).annotate({ identifier: "TransferPayload" });

export type TransferPayload = typeof TransferPayloadSchema.Type;

/** What stays in a workspace that must come back within its plan. */
export const ReductionPayloadSchema = Schema.Struct({
  // The channels that stay connected, by id: every other is disconnected.
  // Read only while the workspace is over its plan's channels.
  keepChannelIds: Schema.Array(Schema.String),
  // The members who stay, by user id, whoever chooses among them: every
  // other is removed, and the pending invitations are revoked. Read only
  // while the workspace is over its plan's members.
  keepMemberIds: Schema.Array(Schema.String),
}).annotate({ identifier: "ReductionPayload" });

export type ReductionPayload = typeof ReductionPayloadSchema.Type;

/** What choosing what stays did, and where the workspace then stands. */
export const ReductionSchema = Schema.Struct({
  disconnectedChannels: Schema.Int,
  removedMembers: Schema.Int,
  revokedInvitations: Schema.Int,
  standing: StandingSchema,
}).annotate({ identifier: "Reduction" });

export type Reduction = typeof ReductionSchema.Type;

/**
 * What a member orders before Stripe's checkout: a plan and how often it is
 * paid for, or the trial; and that they ask for it to start now, knowing
 * that as a consumer they may withdraw within 14 days and then pay only for
 * the days used (the box on the billing page, which must be ticked).
 */
export const OrderPayloadSchema = Schema.Struct({
  // The version of the box's words the client showed (`orderConsentVersion`
  // in `peal-contract/billing-plans`); a per-account order without it,
  // or with another than the server's, is refused (ConsentChanged). Kept
  // optional for the legacy plans, which answer PlanNotSold as before.
  consentVersion: Schema.optionalKey(Schema.String),
  interval: BillingIntervalSchema,
  plan: OrderablePlanSchema,
  startNow: Schema.Literal(true),
  trial: Schema.Boolean,
}).annotate({ identifier: "OrderPayload" });

export type OrderPayload = typeof OrderPayloadSchema.Type;

/** An order, which the checkout that follows names. */
export const OrderSchema = Schema.Struct({
  createdAt: InstantSchema,
  id: Schema.String,
  interval: BillingIntervalSchema,
  plan: PaidPlanSchema,
  trial: Schema.Boolean,
}).annotate({ identifier: "Order" });

export type Order = typeof OrderSchema.Type;

/** What cancelling did. */
/** What a member says when cancelling, signed in. */
export const CancelPayloadSchema = Schema.Struct({
  // The day the contract should end (UTC, as `2026-12-31`), if later than
  // the period paid for; null or absent is as soon as the contract allows.
  desiredOn: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.check(
        Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u, {
          description: "a day, as YYYY-MM-DD",
          expected: "a day, as YYYY-MM-DD",
        })
      )
    )
  ),
}).annotate({ identifier: "CancelPayload" });

export type CancelPayload = typeof CancelPayloadSchema.Type;

export const CancellationSchema = Schema.Struct({
  // When the subscription ends: its period's end, the later day asked
  // for, or now for a trial.
  endsAt: InstantSchema,
  plan: PaidPlanSchema,
}).annotate({ identifier: "Cancellation" });

export type Cancellation = typeof CancellationSchema.Type;

/** What withdrawing would do now. */
export const WithdrawalPreviewSchema = Schema.Struct({
  // Until when the member may withdraw.
  endsAt: InstantSchema,
  plan: PaidPlanSchema,
  // What would be paid back now, excluding nothing: the part of the
  // payment for the rest of the period.
  refund: MoneySchema,
  startedAt: InstantSchema,
}).annotate({ identifier: "WithdrawalPreview" });

export type WithdrawalPreview = typeof WithdrawalPreviewSchema.Type;

/** What withdrawing did. */
export const WithdrawalSchema = Schema.Struct({
  plan: PaidPlanSchema,
  refunded: MoneySchema,
  withdrawnAt: InstantSchema,
}).annotate({ identifier: "Withdrawal" });

export type Withdrawal = typeof WithdrawalSchema.Type;

/**
 * A workspace's plan and what it uses of it. Checkout and the customer
 * portal are Better Auth's Stripe routes (`/api/auth/subscription/upgrade`
 * and `/api/auth/subscription/billing-portal`, with the workspace as
 * `referenceId` and `customerType: "organization"`), for members with
 * billing:manage; a checkout needs an order (`BillingActionsApi`).
 */
export class BillingApi extends HttpApiGroup.make("workspace.billing")
  .add(
    HttpApiEndpoint.get("get", "/", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: BillingSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers with the workspace's plan (`free`, `payAsYouGo`, or a plan priced by tiers of channels a subscription still holds), the subscription that buys it, what each limit allows its billing account, how much of it the workspace uses, and the plans it can be on. On a server that does not bill, nothing is limited. Needs billing:read.",
        externalDocs: docsLink(
          "/guides/workspace/billing",
          "Plans and billing"
        ),
        summary: "Get the workspace's billing",
      })
    )
  )
  .add(
    HttpApiEndpoint.get("standing", "/standing", {
      headers: workspaceHeaders,

      success: StandingSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers where the workspace stands against its plan: what it holds beyond it, as on the free tier with more than 2 connected accounts across its billing account after a subscription ended, whether it must come back within it before anything else (more channels or members than the plan allows: nothing is scheduled or published until then, and posts already scheduled fail when due with `planLimit`), until when a grace keeps it publishing (`graceUntil`), the plan that holds everything (`payAsYouGo`, with a payment method), and how many posts wait. Those who manage billing add a payment method, or choose what stays, in the web app. For every member of the workspace.",
        externalDocs: docsLink(
          "/guides/workspace/billing",
          "Plans and billing"
        ),
        summary: "Get the workspace's standing",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/workspace/billing") {}
