import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { entitlementsFor, PlanTier, xApiCostCents, XBillingMode } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireHumanOwner, requireWorkspaceAccess } from "../shared/Authorization.ts";
import {
  ActiveSubscriptionBlocksCardRemoval,
  BillingAccountClosed,
  BillingAlreadyInitialized,
  BillingInitialized,
  BillingNotActive,
  BillingPeriodReset,
  CancelSubscription,
  ChangePlanTier,
  CloseBillingAccount,
  ConfigureXGuardrail,
  InitializeBilling,
  NonNegativeCents,
  PaymentMethodRemoved,
  PlanTierChanged,
  RecordXPostUsage,
  RemovePaymentMethod,
  ResetBillingPeriod,
  StripeId,
  SubscriptionCanceled,
  XGuardrailConfigured,
  XMonthlyCapExceeded,
  XPostUsageRecorded,
} from "./BillingAccount.command.ts";

export const BillingAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    billingEnabled: Schema.Boolean,
    cancelAtPeriodEnd: Schema.Boolean,
    hasPaymentMethod: Schema.Boolean,
    stripeCustomerId: Schema.NullOr(StripeId),
    stripeSubscriptionId: Schema.NullOr(StripeId),
    tier: PlanTier,
    xBillingMode: XBillingMode,
    xMonthSpendCents: NonNegativeCents,
    xMonthlyCapCents: NonNegativeCents,
    xStandardPostsUsed: NonNegativeCents,
  }),
  Schema.TaggedStruct("Closed", {}),
]);
export type BillingAccountState = typeof BillingAccountState.Type;

type ActiveBilling = Extract<BillingAccountState, { readonly _tag: "Active" }>;

const activeBilling = (
  state: BillingAccountState,
): Effect.Effect<ActiveBilling, BillingNotActive> =>
  state._tag === "Active" ? Effect.succeed(state) : Effect.fail(new BillingNotActive());

// Compute whole-cent pass-through charge for one X post under the active guardrail.
// Uses integer cent ceilings (Math.ceil(1.5) = 2 cents for over-allowance standard post, 20 cents for link post).
const computeXPostChargeCents = (active: ActiveBilling, hasLink: boolean): number => {
  if (!active.billingEnabled || active.tier === "selfHosted" || active.xBillingMode === "byoApp") {
    return 0;
  }

  if (hasLink) {
    return xApiCostCents.linkPost;
  }

  const allowance = entitlementsFor(
    active.tier,
    active.billingEnabled,
  ).includedMonthlyStandardXPosts;

  if (allowance === null || active.xStandardPostsUsed < allowance) {
    return 0;
  }

  return Math.ceil(xApiCostCents.standardPost);
};

export class BillingAccount extends Domain.Aggregate("BillingAccount", {
  commands: [
    InitializeBilling,
    ChangePlanTier,
    CancelSubscription,
    RemovePaymentMethod,
    ConfigureXGuardrail,
    RecordXPostUsage,
    ResetBillingPeriod,
    CloseBillingAccount,
  ],
  decide: {
    CancelSubscription: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "cancel the subscription");
      const active = yield* activeBilling(state);

      if (active.tier === "free" || active.tier === "selfHosted") {
        return [];
      }

      if (!cmd.cancelImmediately && active.cancelAtPeriodEnd) {
        return [];
      }

      return [
        new SubscriptionCanceled({
          cancelImmediately: cmd.cancelImmediately,
          stripeSubscriptionId: active.stripeSubscriptionId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ChangePlanTier: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "change billing tier");
      const active = yield* activeBilling(state);
      const nextTier: PlanTier = active.billingEnabled ? cmd.tier : "selfHosted";

      return [
        new PlanTierChanged({
          hasPaymentMethod: cmd.hasPaymentMethod,
          stripeCustomerId: cmd.stripeCustomerId,
          stripeSubscriptionId: cmd.stripeSubscriptionId,
          tier: nextTier,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    CloseBillingAccount: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "close billing account");

      if (state._tag === "Closed") {
        return [];
      }

      const active = yield* activeBilling(state);

      return [
        new BillingAccountClosed({
          stripeCustomerId: active.stripeCustomerId,
          stripeSubscriptionId: active.stripeSubscriptionId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ConfigureXGuardrail: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "configure X API spend guardrails");
      const active = yield* activeBilling(state);

      if (active.xBillingMode === cmd.mode && active.xMonthlyCapCents === cmd.monthlyCapCents) {
        return [];
      }

      return [
        new XGuardrailConfigured({
          mode: cmd.mode,
          monthlyCapCents: cmd.monthlyCapCents,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    InitializeBilling: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "billing:manage");

      if (state._tag !== "Absent") {
        return yield* new BillingAlreadyInitialized();
      }

      const tier: PlanTier = cmd.billingEnabled ? "free" : "selfHosted";

      return [
        new BillingInitialized({
          billingEnabled: cmd.billingEnabled,
          tier,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RecordXPostUsage: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:publish", "workspace:publish");
      const active = yield* activeBilling(state);
      const chargeCents = computeXPostChargeCents(active, cmd.hasLink);
      const projectedSpendCents = active.xMonthSpendCents + chargeCents;

      if (chargeCents > 0) {
        const effectiveCap = active.xBillingMode === "atCostCapped" ? active.xMonthlyCapCents : 0;

        if (projectedSpendCents > effectiveCap) {
          return yield* new XMonthlyCapExceeded({
            capCents: effectiveCap,
            projectedSpendCents,
          });
        }
      }

      const nextStandardCount = cmd.hasLink
        ? active.xStandardPostsUsed
        : active.xStandardPostsUsed + 1;

      return [
        new XPostUsageRecorded({
          billedCents: chargeCents,
          hasLink: cmd.hasLink,
          monthSpendAfterCents: projectedSpendCents,
          standardPostsUsedAfter: nextStandardCount,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RemovePaymentMethod: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "remove payment method");
      const active = yield* activeBilling(state);

      if (!active.hasPaymentMethod) {
        return [];
      }

      const paidRunning =
        active.tier !== "free" && active.tier !== "selfHosted" && !active.cancelAtPeriodEnd;

      if (paidRunning) {
        return yield* new ActiveSubscriptionBlocksCardRemoval();
      }

      return [
        new PaymentMethodRemoved({
          stripeCustomerId: active.stripeCustomerId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ResetBillingPeriod: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "billing:manage");
      yield* activeBilling(state);

      return [new BillingPeriodReset({ workspaceId: cmd.workspaceId })];
    }),
  },
  evolve: {
    BillingAccountClosed: () => ({ _tag: "Closed" as const }),
    BillingInitialized: (_, event) => ({
      _tag: "Active" as const,
      billingEnabled: event.billingEnabled,
      cancelAtPeriodEnd: false,
      hasPaymentMethod: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier: event.tier,
      xBillingMode: "includedAllowance" as const,
      xMonthSpendCents: 0,
      xMonthlyCapCents: 0,
      xStandardPostsUsed: 0,
    }),
    BillingPeriodReset: (state) =>
      state._tag === "Active" ? { ...state, xMonthSpendCents: 0, xStandardPostsUsed: 0 } : state,
    PaymentMethodRemoved: (state) =>
      state._tag === "Active" ? { ...state, hasPaymentMethod: false } : state,
    PlanTierChanged: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            cancelAtPeriodEnd: false,
            hasPaymentMethod: event.hasPaymentMethod,
            stripeCustomerId: event.stripeCustomerId,
            stripeSubscriptionId: event.stripeSubscriptionId,
            tier: event.tier,
          }
        : state,
    SubscriptionCanceled: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            cancelAtPeriodEnd: !event.cancelImmediately,
            stripeSubscriptionId: event.cancelImmediately ? null : state.stripeSubscriptionId,
            tier: event.cancelImmediately ? ("free" as const) : state.tier,
          }
        : state,
    XGuardrailConfigured: (state, event) =>
      state._tag === "Active"
        ? { ...state, xBillingMode: event.mode, xMonthlyCapCents: event.monthlyCapCents }
        : state,
    XPostUsageRecorded: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            xMonthSpendCents: event.monthSpendAfterCents,
            xStandardPostsUsed: event.standardPostsUsedAfter,
          }
        : state,
  },
  id: WorkspaceId,
  initial: { _tag: "Absent" },
  invariants: {
    SelfHostedIsAlwaysSelfHostedTier: (state) =>
      state._tag !== "Active" || state.billingEnabled || state.tier === "selfHosted",
    XMonthSpendNeverNegative: (state) => state._tag !== "Active" || state.xMonthSpendCents >= 0,
  },
  keyOf: (cmd) => cmd.workspaceId,
  state: BillingAccountState,
  transitions: {
    ClosedAccountStaysClosed: ({ after, before }) =>
      before._tag !== "Closed" || after._tag === "Closed",
  },
}) {}
