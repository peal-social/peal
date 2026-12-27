import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { Access, AccessHandlers } from "../src/access/Access.model.ts";
import { ErasureDeliveryFailed, ErasureNotifier } from "../src/access/ErasureNotifier.external.ts";
import { Workspace } from "../src/access/Workspace.aggregate.ts";
import {
  EraseWorkspace,
  WorkspaceCreated,
  WorkspaceErased,
} from "../src/access/Workspace.command.ts";
import {
  AdAccount,
  AdAccountChangeSettled,
  AdAccountCommittedSpendUpdated,
  AdAccountConnected,
  AdAccountWritesConfigured,
  AdAccountWriteStarted,
} from "../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeApproved,
  AdChangeExecutionFailed,
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRollbackRequested,
  AdChangeRolledBack,
  AdChangeVerified,
  MarkAdChangeFailed,
  RollbackAdChange,
  rollbackChangeId,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import { AdExecutor, Ads, AdsHandlers, WorkspaceAds } from "../src/ads/Ads.model.ts";
import { Billing, BillingHandlers } from "../src/billing/Billing.model.ts";
import { BillingAccount } from "../src/billing/BillingAccount.aggregate.ts";
import {
  BillingInitialized,
  CancelSubscription,
  PlanTierChanged,
  SubscriptionCanceled,
} from "../src/billing/BillingAccount.command.ts";
import { PaymentProvider, PaymentSyncFailed } from "../src/billing/PaymentProvider.external.ts";
import { Post } from "../src/publishing/Post.aggregate.ts";
import { PostCreated, PostScheduled, SchedulePost } from "../src/publishing/Post.command.ts";
import {
  PublishDispatcher,
  PublishDispatchFailed,
  Publishing,
  PublishingHandlers,
} from "../src/publishing/Publishing.model.ts";
import { humanMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { retryPolicyDeliveryOrDie } from "../src/shared/PolicyRetry.ts";

const wsId = WorkspaceId.make("ws_policy_guard");
const ownerId = UserId.make("usr_policy_owner");

const accessStory = Story.make(Access, {
  layer: AccessHandlers,
  stub: [ErasureNotifier],
});

const publishingStory = Story.make(Publishing, {
  layer: PublishingHandlers,
  stub: [PublishDispatcher],
});

const NoopPublishDispatcher = PublishDispatcher.toLayer(
  Effect.succeed({
    cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
    emitWebhook: () => Effect.succeed({ queued: true }),
    emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
    enqueueLiveVerification: () => Effect.succeed({ queued: true }),
    enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
  }),
);

let webhookTagSeq = 0;

const expectWorkspaceWebhooks = (subjectId: string, count: number) =>
  Array.from({ length: count }, () => {
    webhookTagSeq += 1;
    const tag = `wh_${String(webhookTagSeq)}`;
    return [
      Story.call(tag, PublishDispatcher.emitWorkspaceEvent, { subjectId, workspaceId: wsId }),
      Story.returned(tag, PublishDispatcher.emitWorkspaceEvent, { queued: true }),
    ];
  }).flat();

/** Peal reads the live budget again before it rolls one back. */
const expectRollbackStart = (
  proposalId: AdChangeProposalId,
  targetRef: string,
  dailyBudgetCents: number,
) => [
  Story.call(AdExecutor.readCampaignBudget, { proposalId, targetRef }),
  Story.succeed(AdExecutor.readCampaignBudget, {
    active: true,
    budgetRef: targetRef,
    dailyBudgetCents,
  }),
];

const adsStory = Story.make(Ads, {
  layer: AdsHandlers.pipe(Layer.provide(NoopPublishDispatcher)),
  stub: [AdExecutor],
});

describe("Policy retry guards & pre-upgrade rollback safety", () => {
  it.effect("ErasureCleanupLive invokes purgeWorkspace once instead of retry-looping 3x", () => {
    const wsRef = Workspace.ref(wsId);

    return accessStory(
      Story.given(
        wsRef,
        new WorkspaceCreated({
          name: "Policy Guard WS",
          ownerId,
          slug: "policy-guard-ws",
          timeZone: TimeZone.make("UTC"),
          workspaceId: wsId,
        }),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(new EraseWorkspace({ workspaceId: wsId })),
      Story.then(wsRef, new WorkspaceErased({ erasedBy: ownerId, workspaceId: wsId })),
      Story.call(ErasureNotifier.purgeWorkspace, { erasedBy: ownerId, workspaceId: wsId }),
      Story.fail(
        ErasureNotifier.purgeWorkspace,
        new ErasureDeliveryFailed({ reason: "transient failure" }),
      ),
    );
  });

  it.live(
    "PublishNotificationsLive tries the publish job and the webhook again after a failure",
    () => {
      const postId = PostId.make("post_policy_retry_1");
      const postRef = Post.ref(postId);
      const scheduledAt = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

      return publishingStory(
        Story.given(
          postRef,
          new PostCreated({
            idempotencyKey: "idem_policy_retry",
            parts: [{ mediaIds: [], text: "Scheduled post" }],
            postId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId: SocialAccountId.make("sa_policy_li"),
                targetId: PostTargetId.make("tgt_policy_li"),
              },
            ],
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new SchedulePost({
            postId,
            revision: 0,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          postRef,
          new PostScheduled({
            approvedByHuman: true,
            postId,
            scheduledAt,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.fail(
          PublishDispatcher.enqueueScheduledPublish,
          new PublishDispatchFailed({ reason: "transient queue outage" }),
        ),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId,
          workspaceId: wsId,
        }),
        Story.fail(
          PublishDispatcher.emitWebhook,
          new PublishDispatchFailed({ reason: "partial webhook failure" }),
        ),
        Story.call(PublishDispatcher.enqueueScheduledPublish, {
          postId,
          scheduledAt,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
        Story.call(PublishDispatcher.emitWebhook, {
          eventType: "post.scheduled",
          postId,
          workspaceId: wsId,
        }),
        Story.succeed(PublishDispatcher.emitWebhook, { queued: true }),
      );
    },
  );

  it.effect(
    "omits previousTargetDailyBudgetCents on pre-upgrade proposals and skips spend release",
    () => {
      const adAccountId = AdAccountId.make("ad_legacy_1");
      const rollbackPropId = AdChangeProposalId.make("prop_legacy_rollback");
      const failedPropId = AdChangeProposalId.make("prop_legacy_failed");
      const accountRef = AdAccount.ref(adAccountId);
      const rollbackRef = AdChangeProposal.ref(rollbackPropId);
      const failedRef = AdChangeProposal.ref(failedPropId);
      const ceiling = {
        currency: "USD" as const,
        dailyBudgetCapCents: 10_000,
        monthlySpendCeilingCents: 200_000,
      };

      return adsStory(
        Story.given(
          accountRef,
          new AdAccountConnected({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Legacy Meta Ads",
            externalAccountId: "act_legacy",
            network: "meta",
            vaultRef: "vault:meta:legacy",
            workspaceId: wsId,
          }),
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling,
            status: "writesApproved",
            workspaceId: wsId,
          }),
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
        ),
        Story.given(
          rollbackRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: AdCampaignId.make("camp_legacy"),
            currentValue: "$50.00/day",
            estimatedDailySpendDeltaCents: 2500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: rollbackPropId,
            proposedByKind: "member",
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            rationale: "Pre-upgrade verified proposal",
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
          new AdChangeApproved({
            adAccountId,
            approvedBy: ownerId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            proposalId: rollbackPropId,
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
          new AdChangeVerified({
            liveVerifiedValue: "$75.00/day",
            previousValueSnapshot: "$50.00/day",
            proposalId: rollbackPropId,
            workspaceId: wsId,
          }),
        ),
        Story.given(
          failedRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: AdCampaignId.make("camp_legacy"),
            currentValue: "$50.00/day",
            estimatedDailySpendDeltaCents: 2500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: failedPropId,
            proposedByKind: "member",
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            rationale: "Pre-upgrade approved proposal",
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
          new AdChangeApproved({
            adAccountId,
            approvedBy: ownerId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            proposalId: failedPropId,
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
        ),
        // Rolling back a pre-upgrade proposal omits previousTargetDailyBudgetCents and skips spend release.
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new RollbackAdChange({ adAccountId, proposalId: rollbackPropId, workspaceId: wsId }),
        ),
        Story.then(
          rollbackRef,
          new AdChangeRollbackRequested({
            adAccountId,
            commitmentRef: "campaign:camp_legacy",
            currentDailyBudgetCents: 7500,
            expectedTargetDailyBudgetCents: 7500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            // Nothing recorded what it ran on before, so the rollback may only lower the budget.
            maxDailyBudgetCents: 7500,
            network: "meta",
            previousValueSnapshot: "$50.00/day",
            proposalId: rollbackPropId,
            requestedBy: ownerId,
            targetRef: "campaign:camp_legacy",
            twoPhase: true,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdAccount.ref(adAccountId),
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_legacy", previousDailyBudgetCents: 7500 },
            changeId: rollbackChangeId(rollbackPropId),
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
        ),
        ...expectRollbackStart(rollbackPropId, "campaign:camp_legacy", 7500),
        Story.call(AdExecutor.rollbackChange, {
          adAccountId,
          field: "dailyBudgetCents",
          network: "meta",
          previousValueSnapshot: "$50.00/day",
          proposalId: rollbackPropId,
          targetRef: "campaign:camp_legacy",
          workspaceId: wsId,
        }),
        Story.succeed(AdExecutor.rollbackChange, { reverted: true }),
        Story.then(
          AdAccount.ref(adAccountId),
          new AdAccountWriteStarted({
            adAccountId,
            changeId: rollbackChangeId(rollbackPropId),
            workspaceId: wsId,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: rollbackChangeId(rollbackPropId),
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          rollbackRef,
          new AdChangeRolledBack({
            adAccountId,
            network: "meta",
            proposalId: rollbackPropId,
            workspaceId: wsId,
          }),
        ),
        ...expectWorkspaceWebhooks(rollbackPropId, 3),
        // Marking a pre-upgrade proposal failed omits previousTargetDailyBudgetCents and skips spend release.
        Story.provide(CurrentActor, system("ads-executor")),
        Story.when(
          new MarkAdChangeFailed({
            errorMessage: "upstream timeout",
            proposalId: failedPropId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          failedRef,
          new AdChangeExecutionFailed({
            adAccountId,
            errorMessage: "upstream timeout",
            expectedTargetDailyBudgetCents: 7500,
            kind: "updateBudget",
            network: "meta",
            proposalId: failedPropId,
            targetRef: "campaign:camp_legacy",
            workspaceId: wsId,
          }),
        ),
        ...expectWorkspaceWebhooks(failedPropId, 2),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAds, wsId, (view) => {
          expect(view.accounts[adAccountId]?.committedDailyBudgetCents).toBe(7500);
          expect(view.proposals[rollbackPropId]?.status).toBe("rolledBack");
          expect(view.proposals[failedPropId]?.status).toBe("failed");
        }),
      );
    },
  );

  it.live(
    "retryPolicyDeliveryOrDie and BillingSyncLive retry transient Stripe errors and propagate exhaustion as a defect for runtime redelivery",
    () =>
      Effect.gen(function* () {
        let attempts = 0;
        const exhaustedExit = yield* Effect.exit(
          retryPolicyDeliveryOrDie(
            "BillingSync.cancelSubscription",
            { stripeSubscriptionId: "sub_retry_fail_1", workspaceId: wsId },
            Effect.sync(() => {
              attempts += 1;
            }).pipe(
              Effect.andThen(
                Effect.fail(new PaymentSyncFailed({ reason: "Stripe 503 Service Unavailable" })),
              ),
            ),
          ),
        );

        expect(attempts).toBe(3);
        expect(Exit.isFailure(exhaustedExit)).toBe(true);
        if (Exit.isFailure(exhaustedExit)) {
          expect(Cause.hasDies(exhaustedExit.cause)).toBe(true);
        }

        // BillingSyncLive retries transient PaymentProvider failures and succeeds when Stripe recovers
        const billingStory = Story.make(Billing, {
          layer: BillingHandlers,
          stub: [PaymentProvider],
        });
        const billingRef = BillingAccount.ref(wsId);
        yield* billingStory(
          Story.given(
            billingRef,
            new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: wsId }),
            new PlanTierChanged({
              hasPaymentMethod: true,
              stripeCustomerId: "cus_retry_ok_1",
              stripeSubscriptionId: "sub_retry_ok_1",
              tier: "pro",
              workspaceId: wsId,
            }),
          ),
          Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
          Story.when(new CancelSubscription({ cancelImmediately: false, workspaceId: wsId })),
          Story.then(
            billingRef,
            new SubscriptionCanceled({
              cancelImmediately: false,
              stripeSubscriptionId: "sub_retry_ok_1",
              workspaceId: wsId,
            }),
          ),
          Story.call(PaymentProvider.cancelSubscription, {
            cancelImmediately: false,
            stripeSubscriptionId: "sub_retry_ok_1",
            workspaceId: wsId,
          }),
          Story.fail(
            PaymentProvider.cancelSubscription,
            new PaymentSyncFailed({ reason: "Stripe 503 transient" }),
          ),
          Story.call(PaymentProvider.cancelSubscription, {
            cancelImmediately: false,
            stripeSubscriptionId: "sub_retry_ok_1",
            workspaceId: wsId,
          }),
          Story.succeed(PaymentProvider.cancelSubscription, { canceled: true }),
        );
      }),
  );
});
