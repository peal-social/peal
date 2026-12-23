import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { entitlementsFor } from "@peal/shared/Pricing";
import * as Schema from "effect/Schema";
import { Billing, BillingHandlers } from "../src/billing/Billing.model.ts";
import {
  BillingAccount,
  BillingAccountState,
  effectiveMonthlyXUsage,
} from "../src/billing/BillingAccount.aggregate.ts";
import {
  ActiveSubscriptionBlocksCardRemoval,
  BillingInitialized,
  BillingPeriodReset,
  ByoXAppStatusUpdated,
  CancelSubscription,
  ChangePlanTier,
  ConfigureXGuardrail,
  InitializeBilling,
  PaymentMethodRemoved,
  PlanTierChanged,
  RecordXPostUsage,
  RemovePaymentMethod,
  ResetBillingPeriod,
  SetByoXAppConfigured,
  SubscriptionCanceled,
  XGuardrailConfigured,
  XLinkPostBlockedOnCloud,
  XMonthlyCapExceeded,
  XPostUsageRecorded,
} from "../src/billing/BillingAccount.command.ts";
import { PaymentProvider, PaymentSyncFailed } from "../src/billing/PaymentProvider.external.ts";
import {
  WorkspaceEntitlements,
  WorkspaceEntitlementsViewState,
} from "../src/billing/WorkspaceEntitlements.view.ts";
import { apiKeyMember, humanMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";

const story = Story.make(Billing, {
  layer: BillingHandlers,
  stub: [PaymentProvider],
});

const wsId = WorkspaceId.make("ws_billing");
const ownerId = UserId.make("usr_owner");
const billingRef = BillingAccount.ref(wsId);

describe("Billing model", () => {
  it.effect(
    "manages flat $29/$49/$99 tiers, 1-click self-serve cancel & card removal, and X link-post cost caps",
    () =>
      story(
        Story.clock("2026-12-15T12:00:00Z"),
        Story.provide(CurrentActor, system("workspace-init")),
        Story.when(new InitializeBilling({ billingEnabled: true, workspaceId: wsId })),
        Story.then(
          billingRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: wsId }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceEntitlements, billingRef, (view) => {
          const limits = entitlementsFor(view.tier, view.billingEnabled);

          return (
            view.tier === "free" &&
            !limits.adsWriteApprovalEnabled &&
            limits.maxSocialAccounts === 3 &&
            limits.monthlyPriceUsdCents === 0
          );
        }),
        // Human owner cannot self-upgrade plan tier directly; only verified System billing webhook may
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_synthetic_1",
            stripeSubscriptionId: "sub_synthetic_1",
            tier: "pro",
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new Forbidden({ reason: "Only system workers may change billing tier." })),
        Story.provide(CurrentActor, system("stripe-webhook")),
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_synthetic_1",
            stripeSubscriptionId: "sub_synthetic_1",
            tier: "pro",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          billingRef,
          new PlanTierChanged({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_synthetic_1",
            stripeSubscriptionId: "sub_synthetic_1",
            tier: "pro",
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceEntitlements, billingRef, (view) => {
          const limits = entitlementsFor(view.tier, view.billingEnabled);

          return (
            view.tier === "pro" &&
            limits.adsWriteApprovalEnabled &&
            limits.maxSocialAccounts === 10 &&
            limits.monthlyPriceUsdCents === 2900
          );
        }),
        // X API margin guardrail: standard post is included ($0); link posts ($0.20) are hard-blocked on Peal Cloud
        // under both includedAllowance and atCostCapped, and only permitted with BYO X App or self-hosted.
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: wsId })),
        Story.then(
          billingRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 1,
            stripeCustomerId: "cus_synthetic_1",
            usageMonth: "2026-12",
            workspaceId: wsId,
          }),
        ),
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.rejected(new XLinkPostBlockedOnCloud()),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({
            mode: "atCostCapped",
            monthlyCapCents: 30,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          billingRef,
          new XGuardrailConfigured({
            mode: "atCostCapped",
            monthlyCapCents: 30,
            workspaceId: wsId,
          }),
        ),
        // Even with atCostCapped configured, $0.20 link posts stay blocked on Peal Cloud
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.rejected(new XLinkPostBlockedOnCloud()),
        // Switching to BYO X App on Cloud is blocked until real BYO credentials are configured
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({
            mode: "byoApp",
            monthlyCapCents: 0,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason:
              "Save your X app's Client ID and Client Secret in Settings → Billing before switching to BYO X App.",
          }),
        ),
        // Server registers verified BYO X credentials, then owner switches to byoApp
        Story.provide(CurrentActor, system("oauth-byo-x")),
        Story.when(new SetByoXAppConfigured({ configured: true, workspaceId: wsId })),
        Story.then(billingRef, new ByoXAppStatusUpdated({ configured: true, workspaceId: wsId })),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({
            mode: "byoApp",
            monthlyCapCents: 0,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          billingRef,
          new XGuardrailConfigured({
            mode: "byoApp",
            monthlyCapCents: 0,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.then(
          billingRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: true,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 1,
            usageMonth: "2026-12",
            workspaceId: wsId,
          }),
        ),
        // Removing BYO credentials reverts Cloud mode to includedAllowance and re-blocks link posts
        Story.provide(CurrentActor, system("oauth-byo-x")),
        Story.when(new SetByoXAppConfigured({ configured: false, workspaceId: wsId })),
        Story.then(billingRef, new ByoXAppStatusUpdated({ configured: false, workspaceId: wsId })),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.rejected(new XLinkPostBlockedOnCloud()),
        // Card removal refused while paid subscription is active; allowed after 1-click cancel
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new RemovePaymentMethod({ workspaceId: wsId })),
        Story.rejected(new ActiveSubscriptionBlocksCardRemoval()),
        // API key cannot cancel subscription
        Story.provide(
          CurrentActor,
          apiKeyMember(wsId, ownerId, "owner", ApiKeyId.make("k1"), ["workspace:write"]),
        ),
        Story.when(new CancelSubscription({ cancelImmediately: false, workspaceId: wsId })),
        Story.rejected(new HumanSessionRequired({ action: "cancel the subscription" })),
        // Human owner 1-click cancel + card removal
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new CancelSubscription({ cancelImmediately: false, workspaceId: wsId })),
        Story.then(
          billingRef,
          new SubscriptionCanceled({
            cancelImmediately: false,
            stripeSubscriptionId: "sub_synthetic_1",
            workspaceId: wsId,
          }),
        ),
        Story.call(PaymentProvider.cancelSubscription, {
          cancelImmediately: false,
          stripeSubscriptionId: "sub_synthetic_1",
          workspaceId: wsId,
        }),
        Story.succeed(PaymentProvider.cancelSubscription, { canceled: true }),
        Story.when(new RemovePaymentMethod({ workspaceId: wsId })),
        Story.then(
          billingRef,
          new PaymentMethodRemoved({ stripeCustomerId: "cus_synthetic_1", workspaceId: wsId }),
        ),
        Story.call(PaymentProvider.detachPaymentMethods, {
          stripeCustomerId: "cus_synthetic_1",
          workspaceId: wsId,
        }),
        Story.succeed(PaymentProvider.detachPaymentMethods, { detachedCount: 1 }),
        Story.view(WorkspaceEntitlements, billingRef, {
          cancelAtPeriodEnd: true,
          hasPaymentMethod: false,
        }),
        // Stripe subscription.updated webhook carrying cancelAtPeriodEnd: true must preserve cancellation state
        Story.provide(CurrentActor, system("stripe-webhook")),
        Story.when(
          new ChangePlanTier({
            cancelAtPeriodEnd: true,
            hasPaymentMethod: false,
            stripeCustomerId: "cus_synthetic_1",
            stripeSubscriptionId: "sub_synthetic_1",
            tier: "pro",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          billingRef,
          new PlanTierChanged({
            cancelAtPeriodEnd: true,
            hasPaymentMethod: false,
            stripeCustomerId: "cus_synthetic_1",
            stripeSubscriptionId: "sub_synthetic_1",
            tier: "pro",
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceEntitlements, billingRef, {
          cancelAtPeriodEnd: true,
        }),
      ),
  );

  it.effect("grants unlimited entitlements with zero X charges in self-hosted mode", () => {
    const selfWs = WorkspaceId.make("ws_self_hosted");
    const selfRef = BillingAccount.ref(selfWs);

    return story(
      Story.clock("2026-12-15T12:00:00Z"),
      Story.provide(CurrentActor, system("self-host-init")),
      Story.when(new InitializeBilling({ billingEnabled: false, workspaceId: selfWs })),
      Story.then(
        selfRef,
        new BillingInitialized({ billingEnabled: false, tier: "selfHosted", workspaceId: selfWs }),
      ),
      Story.provide(CurrentActor, humanMember(selfWs, ownerId, "owner")),
      Story.view(WorkspaceEntitlements, selfRef, (view) => {
        const limits = entitlementsFor(view.tier, view.billingEnabled);

        return (
          view.tier === "selfHosted" &&
          limits.adsWriteApprovalEnabled &&
          limits.clientConnectLinksIncluded &&
          limits.maxSocialAccounts === null &&
          limits.monthlyPriceUsdCents === 0 &&
          limits.unlimitedWeeklyReviewLinks
        );
      }),
      Story.provide(CurrentActor, system("post-dispatch-worker")),
      Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: selfWs })),
      Story.then(
        selfRef,
        new XPostUsageRecorded({
          billedCents: 0,
          hasLink: true,
          monthSpendAfterCents: 0,
          standardPostsUsedAfter: 0,
          usageMonth: "2026-12",
          workspaceId: selfWs,
        }),
      ),
      Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: selfWs })),
      Story.then(
        selfRef,
        new XPostUsageRecorded({
          billedCents: 0,
          hasLink: false,
          monthSpendAfterCents: 0,
          standardPostsUsedAfter: 1,
          stripeCustomerId: "",
          usageMonth: "2026-12",
          workspaceId: selfWs,
        }),
      ),
    );
  });

  it.effect(
    "gives Free workspaces no X posts on Cloud, and allows them with the workspace's own X app",
    () => {
      const freeWs = WorkspaceId.make("ws_free_no_x");
      const freeRef = BillingAccount.ref(freeWs);

      return story(
        Story.clock("2026-12-31T12:00:00Z"),
        Story.provide(CurrentActor, system("workspace-init")),
        Story.when(new InitializeBilling({ billingEnabled: true, workspaceId: freeWs })),
        Story.then(
          freeRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: freeWs }),
        ),
        Story.provide(CurrentActor, humanMember(freeWs, ownerId, "owner")),
        // The very first post is over the allowance, and a new month doesn't change that
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: freeWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 0, projectedSpendCents: 2 })),
        Story.clock("2027-01-01T00:05:00Z"),
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: freeWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 0, projectedSpendCents: 2 })),
        // Free workspaces without a paid plan/payment method cannot enable atCostCapped
        Story.provide(CurrentActor, humanMember(freeWs, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({
            mode: "atCostCapped",
            monthlyCapCents: 4,
            workspaceId: freeWs,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason: "At-cost capped X publishing requires a paid plan with a saved payment method.",
          }),
        ),
        // With its own X app, Free publishes standard and link posts at no charge from Peal
        Story.provide(CurrentActor, system("oauth-byo-x")),
        Story.when(new SetByoXAppConfigured({ configured: true, workspaceId: freeWs })),
        Story.then(freeRef, new ByoXAppStatusUpdated({ configured: true, workspaceId: freeWs })),
        Story.provide(CurrentActor, humanMember(freeWs, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({ mode: "byoApp", monthlyCapCents: 0, workspaceId: freeWs }),
        ),
        Story.then(
          freeRef,
          new XGuardrailConfigured({ mode: "byoApp", monthlyCapCents: 0, workspaceId: freeWs }),
        ),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 3, workspaceId: freeWs })),
        Story.then(
          freeRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 3,
            stripeCustomerId: "",
            usageMonth: "2027-01",
            workspaceId: freeWs,
          }),
        ),
        // Removing the app takes X posting away again
        Story.provide(CurrentActor, system("oauth-byo-x")),
        Story.when(new SetByoXAppConfigured({ configured: false, workspaceId: freeWs })),
        Story.then(freeRef, new ByoXAppStatusUpdated({ configured: false, workspaceId: freeWs })),
        Story.provide(CurrentActor, humanMember(freeWs, ownerId, "owner")),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: freeWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 0, projectedSpendCents: 2 })),
      );
    },
  );

  it.effect(
    "rolls over monthly X allowance automatically on new UTC months for Pro workspaces and counts multi-part threads",
    () => {
      const proWs = WorkspaceId.make("ws_pro_rollover");
      const proRef = BillingAccount.ref(proWs);

      return story(
        Story.clock("2026-12-20T12:00:00Z"),
        Story.provide(CurrentActor, system("workspace-init")),
        Story.when(new InitializeBilling({ billingEnabled: true, workspaceId: proWs })),
        Story.then(
          proRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: proWs }),
        ),
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_pro_rollover",
            stripeSubscriptionId: "sub_pro_rollover",
            tier: "pro",
            workspaceId: proWs,
          }),
        ),
        Story.then(
          proRef,
          new PlanTierChanged({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_pro_rollover",
            stripeSubscriptionId: "sub_pro_rollover",
            tier: "pro",
            workspaceId: proWs,
          }),
        ),
        Story.provide(CurrentActor, humanMember(proWs, ownerId, "owner")),
        // Publishing a 4-part X thread consumes 4 of the 200 monthly included standard posts
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 4, workspaceId: proWs })),
        Story.then(
          proRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 4,
            stripeCustomerId: "cus_pro_rollover",
            usageMonth: "2026-12",
            workspaceId: proWs,
          }),
        ),
        // Publishing 194 more brings December usage to 198/200
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 194, workspaceId: proWs })),
        Story.then(
          proRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 198,
            stripeCustomerId: "cus_pro_rollover",
            usageMonth: "2026-12",
            workspaceId: proWs,
          }),
        ),
        // A 4-part thread at 198/200 exceeds the 200-post allowance by 2 posts (4 cents > 0 cap)
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 4, workspaceId: proWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 0, projectedSpendCents: 4 })),
        // A 2-part thread fits cleanly to reach 200/200
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 2, workspaceId: proWs })),
        Story.then(
          proRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 200,
            stripeCustomerId: "cus_pro_rollover",
            usageMonth: "2026-12",
            workspaceId: proWs,
          }),
        ),
        // Next post in the same month is rejected
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: proWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 0, projectedSpendCents: 2 })),
        // Advancing to January 2027 automatically rolls over the allowance with zero invoice.paid events
        Story.clock("2027-01-01T00:05:00Z"),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 3, workspaceId: proWs })),
        Story.then(
          proRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 3,
            stripeCustomerId: "cus_pro_rollover",
            usageMonth: "2027-01",
            workspaceId: proWs,
          }),
        ),
        Story.view(WorkspaceEntitlements, proRef, (view) => {
          expect(view.usageMonth).toBe("2027-01");
          expect(view.xStandardPostsUsed).toBe(3);
          expect(view.xMonthSpendCents).toBe(0);
        }),
      );
    },
  );

  it.effect(
    "unlocks legacy Pro workspaces stuck at 200/200 without usageMonth by rolling over to 1 on the next post",
    () => {
      const legacyWs = WorkspaceId.make("ws_legacy_capped");
      const legacyRef = BillingAccount.ref(legacyWs);

      return story(
        Story.clock("2026-12-20T12:00:00Z"),
        Story.given(
          legacyRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: legacyWs }),
          new PlanTierChanged({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_legacy",
            stripeSubscriptionId: "sub_legacy",
            tier: "pro",
            workspaceId: legacyWs,
          }),
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 200,
            workspaceId: legacyWs,
          }),
        ),
        Story.provide(CurrentActor, humanMember(legacyWs, ownerId, "owner")),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: legacyWs })),
        Story.then(
          legacyRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 1,
            stripeCustomerId: "cus_legacy",
            usageMonth: "2026-12",
            workspaceId: legacyWs,
          }),
        ),
      );
    },
  );

  it.live(
    "restricts atCostCapped to paid plans with a saved payment method, bills Stripe invoice items for overages, and enforces includedAllowance after downgrade or card removal",
    () => {
      const paidWs = WorkspaceId.make("ws_paid_guardrail");
      const paidRef = BillingAccount.ref(paidWs);

      return story(
        Story.clock("2026-12-15T12:00:00Z"),
        Story.provide(CurrentActor, system("workspace-init")),
        Story.when(new InitializeBilling({ billingEnabled: true, workspaceId: paidWs })),
        Story.then(
          paidRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: paidWs }),
        ),
        // Paid tier WITHOUT a saved payment method must still be rejected for atCostCapped
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_paid_guardrail",
            stripeSubscriptionId: "sub_paid_guardrail",
            tier: "pro",
            workspaceId: paidWs,
          }),
        ),
        Story.then(
          paidRef,
          new PlanTierChanged({
            hasPaymentMethod: false,
            stripeCustomerId: "cus_paid_guardrail",
            stripeSubscriptionId: "sub_paid_guardrail",
            tier: "pro",
            workspaceId: paidWs,
          }),
        ),
        Story.provide(CurrentActor, humanMember(paidWs, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({
            mode: "atCostCapped",
            monthlyCapCents: 4,
            workspaceId: paidWs,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason: "At-cost capped X publishing requires a paid plan with a saved payment method.",
          }),
        ),
        // Paid tier WITH a saved payment method succeeds
        Story.provide(CurrentActor, system("stripe-webhook")),
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_paid_guardrail",
            stripeSubscriptionId: "sub_paid_guardrail",
            tier: "pro",
            workspaceId: paidWs,
          }),
        ),
        Story.then(
          paidRef,
          new PlanTierChanged({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_paid_guardrail",
            stripeSubscriptionId: "sub_paid_guardrail",
            tier: "pro",
            workspaceId: paidWs,
          }),
        ),
        Story.provide(CurrentActor, humanMember(paidWs, ownerId, "owner")),
        Story.when(
          new ConfigureXGuardrail({
            mode: "atCostCapped",
            monthlyCapCents: 4,
            workspaceId: paidWs,
          }),
        ),
        Story.then(
          paidRef,
          new XGuardrailConfigured({
            mode: "atCostCapped",
            monthlyCapCents: 4,
            workspaceId: paidWs,
          }),
        ),
        // Consume all 200 included Pro posts (0 billed cents -> no Stripe invoice item)
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 200, workspaceId: paidWs })),
        Story.then(
          paidRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 200,
            stripeCustomerId: "cus_paid_guardrail",
            usageMonth: "2026-12",
            workspaceId: paidWs,
          }),
        ),
        // 2 overage posts cost 4 cents (exact cap 4 === 4) and create a Stripe invoice item with retry
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 2, workspaceId: paidWs })),
        Story.then(
          paidRef,
          new XPostUsageRecorded({
            billedCents: 4,
            hasLink: false,
            monthSpendAfterCents: 4,
            standardPostsUsedAfter: 202,
            stripeCustomerId: "cus_paid_guardrail",
            usageMonth: "2026-12",
            workspaceId: paidWs,
          }),
        ),
        Story.call(PaymentProvider.createInvoiceItem, {
          amountCents: 4,
          stripeCustomerId: "cus_paid_guardrail",
          usageMonth: "2026-12",
          workspaceId: paidWs,
        }),
        Story.fail(
          PaymentProvider.createInvoiceItem,
          new PaymentSyncFailed({ reason: "Stripe 503 transient" }),
        ),
        Story.call(PaymentProvider.createInvoiceItem, {
          amountCents: 4,
          stripeCustomerId: "cus_paid_guardrail",
          usageMonth: "2026-12",
          workspaceId: paidWs,
        }),
        Story.succeed(PaymentProvider.createInvoiceItem, { invoiceItemId: "ii_overage_1" }),
        // Next post exceeds the 4-cent cap (6 > 4)
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: paidWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 4, projectedSpendCents: 6 })),
        // Downgrade to Free while atCostCapped is still stored -> next month, the first
        // X post is blocked with capCents: 0 even though xBillingMode remained atCostCapped
        Story.provide(CurrentActor, system("stripe-webhook")),
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_paid_guardrail",
            stripeSubscriptionId: null,
            tier: "free",
            workspaceId: paidWs,
          }),
        ),
        Story.then(
          paidRef,
          new PlanTierChanged({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_paid_guardrail",
            stripeSubscriptionId: null,
            tier: "free",
            workspaceId: paidWs,
          }),
        ),
        Story.clock("2027-01-05T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(paidWs, ownerId, "owner")),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: paidWs })),
        Story.rejected(new XMonthlyCapExceeded({ capCents: 0, projectedSpendCents: 2 })),
      );
    },
  );

  it.effect(
    "ignores ResetBillingPeriod within the same UTC month so paid workspaces cannot get 2x allowance",
    () => {
      const resetWs = WorkspaceId.make("ws_same_month_reset");
      const resetRef = BillingAccount.ref(resetWs);

      return story(
        Story.clock("2026-12-15T12:00:00Z"),
        Story.provide(CurrentActor, system("workspace-init")),
        Story.when(new InitializeBilling({ billingEnabled: true, workspaceId: resetWs })),
        Story.then(
          resetRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: resetWs }),
        ),
        Story.when(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_reset_1",
            stripeSubscriptionId: "sub_reset_1",
            tier: "pro",
            workspaceId: resetWs,
          }),
        ),
        Story.then(
          resetRef,
          new PlanTierChanged({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_reset_1",
            stripeSubscriptionId: "sub_reset_1",
            tier: "pro",
            workspaceId: resetWs,
          }),
        ),
        Story.provide(CurrentActor, humanMember(resetWs, ownerId, "owner")),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 15, workspaceId: resetWs })),
        Story.then(
          resetRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 15,
            stripeCustomerId: "cus_reset_1",
            usageMonth: "2026-12",
            workspaceId: resetWs,
          }),
        ),
        // Same-month ResetBillingPeriod (e.g. mid-month invoice.paid) must be a no-op
        Story.clock("2026-12-20T12:00:00Z"),
        Story.provide(CurrentActor, system("stripe-webhook")),
        Story.when(new ResetBillingPeriod({ workspaceId: resetWs })),
        Story.provide(CurrentActor, humanMember(resetWs, ownerId, "owner")),
        Story.view(WorkspaceEntitlements, resetRef, (view) => {
          expect(view.usageMonth).toBe("2026-12");
          expect(view.xStandardPostsUsed).toBe(15);
        }),
        // Next-month ResetBillingPeriod resets usage and stamps the new UTC month
        Story.clock("2027-01-02T12:00:00Z"),
        Story.provide(CurrentActor, system("stripe-webhook")),
        Story.when(new ResetBillingPeriod({ workspaceId: resetWs })),
        Story.then(
          resetRef,
          new BillingPeriodReset({ usageMonth: "2027-01", workspaceId: resetWs }),
        ),
        Story.provide(CurrentActor, humanMember(resetWs, ownerId, "owner")),
        Story.view(WorkspaceEntitlements, resetRef, (view) => {
          expect(view.usageMonth).toBe("2027-01");
          expect(view.xStandardPostsUsed).toBe(0);
        }),
      );
    },
  );

  it("decodes legacy BillingAccountState and WorkspaceEntitlementsViewState snapshots without usageMonth", () => {
    const legacyAccount = Schema.decodeSync(BillingAccountState)({
      _tag: "Active",
      billingEnabled: true,
      cancelAtPeriodEnd: false,
      hasPaymentMethod: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier: "free",
      xBillingMode: "includedAllowance",
      xMonthSpendCents: 0,
      xMonthlyCapCents: 0,
      xStandardPostsUsed: 12,
    });
    expect(legacyAccount._tag).toBe("Active");
    if (legacyAccount._tag === "Active") {
      expect(legacyAccount.usageMonth).toBeUndefined();
      const usage = effectiveMonthlyXUsage(legacyAccount, Date.UTC(2026, 11, 20));
      expect(usage.rolledOver).toBe(true);
      expect(usage.xStandardPostsUsed).toBe(0);
      expect(usage.xMonthSpendCents).toBe(0);
      expect(usage.currentMonth).toBe("2026-12");
    }

    const legacyView = Schema.decodeSync(WorkspaceEntitlementsViewState)({
      billingEnabled: true,
      cancelAtPeriodEnd: false,
      closed: false,
      hasPaymentMethod: false,
      tier: "free",
      xBillingMode: "includedAllowance",
      xMonthSpendCents: 0,
      xMonthlyCapCents: 0,
      xStandardPostsUsed: 12,
    });
    expect(legacyView.usageMonth).toBeUndefined();
    expect(legacyView.xStandardPostsUsed).toBe(12);
  });
});
