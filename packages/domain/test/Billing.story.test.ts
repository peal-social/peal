import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { entitlementsFor } from "@peal/shared/Pricing";
import { Billing, BillingHandlers } from "../src/billing/Billing.model.ts";
import { BillingAccount } from "../src/billing/BillingAccount.aggregate.ts";
import {
  ActiveSubscriptionBlocksCardRemoval,
  BillingInitialized,
  ByoXAppStatusUpdated,
  CancelSubscription,
  ChangePlanTier,
  ConfigureXGuardrail,
  InitializeBilling,
  PaymentMethodRemoved,
  PlanTierChanged,
  RecordXPostUsage,
  RemovePaymentMethod,
  SetByoXAppConfigured,
  SubscriptionCanceled,
  XGuardrailConfigured,
  XLinkPostBlockedOnCloud,
  XPostUsageRecorded,
} from "../src/billing/BillingAccount.command.ts";
import { PaymentProvider } from "../src/billing/PaymentProvider.external.ts";
import { WorkspaceEntitlements } from "../src/billing/WorkspaceEntitlements.view.ts";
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
        Story.when(new RecordXPostUsage({ hasLink: false, workspaceId: wsId })),
        Story.then(
          billingRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 1,
            workspaceId: wsId,
          }),
        ),
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.rejected(new XLinkPostBlockedOnCloud()),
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
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.rejected(new XLinkPostBlockedOnCloud()),
        // Switching to BYO X App on Cloud is blocked until real BYO credentials are configured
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
              "Configure and save BYO X Developer App credentials in Connections settings before switching to byoApp mode.",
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
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.then(
          billingRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: true,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: 1,
            workspaceId: wsId,
          }),
        ),
        // Removing BYO credentials reverts Cloud mode to includedAllowance and re-blocks link posts
        Story.provide(CurrentActor, system("oauth-byo-x")),
        Story.when(new SetByoXAppConfigured({ configured: false, workspaceId: wsId })),
        Story.then(billingRef, new ByoXAppStatusUpdated({ configured: false, workspaceId: wsId })),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: wsId })),
        Story.rejected(new XLinkPostBlockedOnCloud()),
        // Card removal refused while paid subscription is active; allowed after 1-click cancel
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
      Story.when(new RecordXPostUsage({ hasLink: true, workspaceId: selfWs })),
      Story.then(
        selfRef,
        new XPostUsageRecorded({
          billedCents: 0,
          hasLink: true,
          monthSpendAfterCents: 0,
          standardPostsUsedAfter: 0,
          workspaceId: selfWs,
        }),
      ),
    );
  });
});
