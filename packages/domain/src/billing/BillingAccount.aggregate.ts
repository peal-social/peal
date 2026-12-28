import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import {
  computeXPostUsageChargeCents,
  hasUsageMonthAdvanced,
  isXLinkPostBlocked,
  PlanTier,
  utcYearMonth,
  XBillingMode,
} from "@peal/shared/Pricing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireHumanOwner, requireSystem } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import {
  ActiveSubscriptionBlocksCardRemoval,
  BillingAccountClosed,
  BillingAlreadyInitialized,
  BillingInitialized,
  BillingNotActive,
  BillingPeriodReset,
  ByoXAppStatusUpdated,
  CancelSubscription,
  ChangePlanTier,
  CloseBillingAccount,
  ConfigureXGuardrail,
  InitializeBilling,
  NonNegativeCents,
  PaymentMethodRemoved,
  PlanTierChanged,
  RecordXPostUsage,
  ReleaseXPostUsage,
  RemovePaymentMethod,
  ResetBillingPeriod,
  SetByoXAppConfigured,
  StripeId,
  SubscriptionCanceled,
  UsageMonth,
  XGuardrailConfigured,
  XLinkPostBlockedOnCloud,
  XMonthlyCapExceeded,
  XPostUsageRecorded,
} from "./BillingAccount.command.ts";

export const BillingAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    billingEnabled: Schema.Boolean,
    byoXAppConfigured: Schema.optionalKey(Schema.Boolean),
    cancelAtPeriodEnd: Schema.Boolean,
    hasPaymentMethod: Schema.Boolean,
    stripeCustomerId: Schema.NullOr(StripeId),
    stripeSubscriptionId: Schema.NullOr(StripeId),
    tier: PlanTier,
    usageMonth: Schema.optional(UsageMonth),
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

export {
  computeXPostUsageChargeCents,
  effectiveMonthlyXUsage,
  hasUsageMonthAdvanced,
  utcYearMonth,
} from "@peal/shared/Pricing";

export class BillingAccount extends Domain.Aggregate("BillingAccount", {
  commands: [
    InitializeBilling,
    ChangePlanTier,
    CancelSubscription,
    RemovePaymentMethod,
    ConfigureXGuardrail,
    SetByoXAppConfigured,
    RecordXPostUsage,
    ReleaseXPostUsage,
    ResetBillingPeriod,
    CloseBillingAccount,
  ],
  decide: {
    CancelSubscription: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "cancel the subscription");
      const active = yield* activeBilling(state);

      if (active.tier === "free" || active.tier === "selfHosted") {
        return [];
      }

      if (!command.cancelImmediately && active.cancelAtPeriodEnd) {
        return [];
      }

      return [
        new SubscriptionCanceled({
          cancelImmediately: command.cancelImmediately,
          stripeSubscriptionId: active.stripeSubscriptionId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ChangePlanTier: Effect.fn(function* (state, command) {
      yield* requireSystem("change billing tier");
      const active = yield* activeBilling(state);
      const nextTier: PlanTier = active.billingEnabled ? command.tier : "selfHosted";

      return [
        new PlanTierChanged({
          ...(command.cancelAtPeriodEnd !== undefined
            ? { cancelAtPeriodEnd: command.cancelAtPeriodEnd }
            : {}),
          hasPaymentMethod: command.hasPaymentMethod,
          ...(command.paymentOverdue !== undefined
            ? { paymentOverdue: command.paymentOverdue }
            : {}),
          stripeCustomerId: command.stripeCustomerId,
          stripeSubscriptionId: command.stripeSubscriptionId,
          tier: nextTier,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    CloseBillingAccount: Effect.fn(function* (state, command) {
      yield* requireSystem("close billing account");

      if (state._tag === "Closed") {
        return [];
      }

      const active = yield* activeBilling(state);

      return [
        new BillingAccountClosed({
          stripeCustomerId: active.stripeCustomerId,
          stripeSubscriptionId: active.stripeSubscriptionId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ConfigureXGuardrail: Effect.fn(function* (state, command) {
      const actor = yield* requireHumanOwner(
        command.workspaceId,
        "configure X API spend guardrails",
      );
      const active = yield* activeBilling(state);

      if (
        actor._tag !== "System" &&
        active.billingEnabled &&
        active.tier !== "selfHosted" &&
        command.mode === "byoApp" &&
        active.byoXAppConfigured !== true
      ) {
        return yield* new Forbidden({
          reason:
            "Save your X app's Client ID and Client Secret in Settings → Billing before switching to BYO X App.",
        });
      }

      // Under Managed Payments, Stripe never bills a charge added next to the subscription.
      if (command.mode === "atCostCapped") {
        return yield* new Forbidden({
          reason:
            "Peal doesn't sell extra X posts. To post more, choose a bigger plan or use your own X app.",
        });
      }

      if (
        active.xBillingMode === command.mode &&
        active.xMonthlyCapCents === command.monthlyCapCents
      ) {
        return [];
      }

      return [
        new XGuardrailConfigured({
          mode: command.mode,
          monthlyCapCents: command.monthlyCapCents,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    SetByoXAppConfigured: Effect.fn(function* (state, command) {
      yield* requireSystem("update BYO X App credential status");
      const active = yield* activeBilling(state);

      // Without the app, `byoApp` billing still has to end, whatever the status said before.
      if (
        active.byoXAppConfigured === command.configured &&
        (command.configured || active.xBillingMode !== "byoApp")
      ) {
        return [];
      }

      return [
        new ByoXAppStatusUpdated({
          configured: command.configured,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    InitializeBilling: Effect.fn(function* (state, command) {
      yield* requireSystem("initialize billing");

      if (state._tag !== "Absent") {
        return yield* new BillingAlreadyInitialized();
      }

      const tier: PlanTier = command.billingEnabled ? "free" : "selfHosted";

      return [
        new BillingInitialized({
          billingEnabled: command.billingEnabled,
          tier,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RecordXPostUsage: Effect.fn(function* (state, command) {
      yield* requireSystem("record X post usage");
      const active = yield* activeBilling(state);

      if (command.hasLink && isXLinkPostBlocked(active)) {
        return yield* new XLinkPostBlockedOnCloud();
      }

      const now = yield* DateTime.now;
      const currentMonth = utcYearMonth(now);
      // Coalescing missing `usageMonth` to `""` preserves identical legacy rollover semantics
      // (`hasUsageMonthAdvanced` treats both `undefined` and `""` as rolled over) while avoiding
      // an extra optional-union split in `BillingAccount.prove.test.ts`.
      const previousMonth = active.usageMonth ?? "";
      let baseMonthSpendCents = active.xMonthSpendCents;
      let baseStandardPostsUsed = active.xStandardPostsUsed;
      if (hasUsageMonthAdvanced(previousMonth, currentMonth)) {
        baseMonthSpendCents = 0;
        baseStandardPostsUsed = 0;
      }

      if (command.hasLink) {
        return [
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: true,
            monthSpendAfterCents: baseMonthSpendCents,
            standardPostsUsedAfter: baseStandardPostsUsed,
            usageMonth: currentMonth,
            workspaceId: command.workspaceId,
          }),
        ];
      }

      const postCount = command.postCount ?? 1;
      const chargeCents = computeXPostUsageChargeCents({
        billingEnabled: active.billingEnabled,
        postCount,
        standardPostsUsed: baseStandardPostsUsed,
        tier: active.tier,
        xBillingMode: active.xBillingMode,
      });
      if (chargeCents > 0) {
        return yield* new XMonthlyCapExceeded({
          capCents: 0,
          projectedSpendCents: baseMonthSpendCents + chargeCents,
        });
      }

      return [
        new XPostUsageRecorded({
          billedCents: 0,
          hasLink: false,
          monthSpendAfterCents: baseMonthSpendCents,
          standardPostsUsedAfter: baseStandardPostsUsed + postCount,
          stripeCustomerId: active.stripeCustomerId ?? "",
          usageMonth: currentMonth,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ReleaseXPostUsage: Effect.fn(function* (state, command) {
      yield* requireSystem("release X post usage");
      const active = yield* activeBilling(state);

      if (active.usageMonth !== command.usageMonth) {
        return [];
      }

      return [
        new XPostUsageRecorded({
          billedCents: 0,
          hasLink: false,
          monthSpendAfterCents: active.xMonthSpendCents,
          standardPostsUsedAfter: Math.max(0, active.xStandardPostsUsed - command.postCount),
          usageMonth: command.usageMonth,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RemovePaymentMethod: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "remove payment method");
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
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ResetBillingPeriod: Effect.fn(function* (state, command) {
      yield* requireSystem("reset billing period");
      const active = yield* activeBilling(state);
      const now = yield* DateTime.now;
      const currentMonth = utcYearMonth(now);
      // Coalescing missing `usageMonth` to `""` preserves identical legacy rollover semantics
      // (`hasUsageMonthAdvanced` treats both `undefined` and `""` as rolled over) while avoiding
      // an extra optional-union split in `BillingAccount.prove.test.ts`.
      const previousMonth = active.usageMonth ?? "";

      if (!hasUsageMonthAdvanced(previousMonth, currentMonth)) {
        return [];
      }

      return [
        new BillingPeriodReset({
          usageMonth: currentMonth,
          workspaceId: command.workspaceId,
        }),
      ];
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
    BillingPeriodReset: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            usageMonth: event.usageMonth,
            xMonthSpendCents: 0,
            xStandardPostsUsed: 0,
          }
        : state,
    ByoXAppStatusUpdated: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            byoXAppConfigured: event.configured,
            // Removing BYO X credentials on Cloud reverts xBillingMode to includedAllowance so
            // $0.20 link posts are immediately blocked again.
            xBillingMode:
              !event.configured && state.billingEnabled && state.xBillingMode === "byoApp"
                ? ("includedAllowance" as const)
                : state.xBillingMode,
          }
        : state,
    PaymentMethodRemoved: (state) =>
      state._tag === "Active" ? { ...state, hasPaymentMethod: false } : state,
    PlanTierChanged: (state, event) =>
      state._tag === "Active"
        ? {
            ...state,
            cancelAtPeriodEnd: event.cancelAtPeriodEnd ?? false,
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
            usageMonth: event.usageMonth,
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
  keyOf: (command) => command.workspaceId,
  state: BillingAccountState,
  transitions: {
    ClosedAccountStaysClosed: ({ after, before }) =>
      before._tag !== "Closed" || after._tag === "Closed",
  },
}) {}
