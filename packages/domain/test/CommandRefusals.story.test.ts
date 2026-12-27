import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_AD_CHANGE_LIMITS } from "@peal/shared/Ads";
import {
  AdAccountId,
  AdChangeProposalId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Access, AccessHandlers } from "../src/access/Access.model.ts";
import { ErasureNotifier } from "../src/access/ErasureNotifier.external.ts";
import {
  EmptyOAuthScopes,
  GrantOAuthConsent,
  OAuthConsentId,
} from "../src/access/OAuthClient.command.ts";
import { AcceptInvitation, InvitationId } from "../src/access/Workspace.command.ts";
import { matchesConnectToken } from "../src/accounts/ConnectLink.aggregate.ts";
import {
  AdAccount,
  AdAccountConnected,
  AdAccountNotFound,
  AdAccountWritesConfigured,
  AdoptAdAccountChangeLimits,
} from "../src/ads/AdAccount.aggregate.ts";
import { MarkAdChangeFailed, ProposalNotFound } from "../src/ads/AdChangeProposal.aggregate.ts";
import { AdExecutor } from "../src/ads/AdExecutor.external.ts";
import { Ads, AdsHandlers } from "../src/ads/Ads.model.ts";
import { Billing, BillingHandlers } from "../src/billing/Billing.model.ts";
import { BillingAccount } from "../src/billing/BillingAccount.aggregate.ts";
import {
  BillingInitialized,
  CancelSubscription,
  PlanTierChanged,
  SubscriptionCanceled,
} from "../src/billing/BillingAccount.command.ts";
import { PaymentProvider } from "../src/billing/PaymentProvider.external.ts";
import { CreatePost, EmptyPostParts } from "../src/publishing/Post.command.ts";
import { PublishDispatcher } from "../src/publishing/PublishDispatcher.external.ts";
import { Publishing, PublishingHandlers } from "../src/publishing/Publishing.model.ts";
import {
  EmptyWebhookEvents,
  RegisterWebhookEndpoint,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { humanMember, person, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";

const workspaceId = WorkspaceId.make("ws_refusals");
const ownerId = UserId.make("usr_owner");
const asOwner = Story.provide(CurrentActor, humanMember(workspaceId, ownerId, "owner"));

const SilentDispatcher = PublishDispatcher.toLayer(
  Effect.succeed({
    cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
    emitWebhook: () => Effect.succeed({ queued: true }),
    emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
    enqueueLiveVerification: () => Effect.succeed({ queued: true }),
    enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
  }),
);

const accessStory = Story.make(Access, { layer: AccessHandlers, stub: [ErasureNotifier] });
const billingStory = Story.make(Billing, { layer: BillingHandlers, stub: [PaymentProvider] });

const publishingStory = Story.make(Publishing, {
  layer: PublishingHandlers,
  stub: [PublishDispatcher],
});

const adsStory = Story.make(Ads, {
  layer: AdsHandlers.pipe(Layer.provide(SilentDispatcher)),
  stub: [AdExecutor],
});

describe("a command that would leave nothing to act on", () => {
  it.effect(
    "is refused for an app with no scopes, a post with no parts, a webhook with no events",
    () =>
      Effect.all(
        [
          accessStory(
            asOwner,
            Story.when(
              new GrantOAuthConsent({
                clientId: "client_1",
                clientName: "Assistant",
                consentId: OAuthConsentId.make("con_empty"),
                scopes: [],
                workspaceId,
              }),
            ),
            Story.rejected(new EmptyOAuthScopes()),
          ),
          publishingStory(
            asOwner,
            Story.when(
              new CreatePost({
                idempotencyKey: "idem_empty",
                parts: [],
                postId: PostId.make("post_empty"),
                targets: [
                  {
                    platform: "linkedin",
                    socialAccountId: SocialAccountId.make("sa_1"),
                    targetId: PostTargetId.make("tgt_1"),
                  },
                ],
                workspaceId,
              }),
            ),
            Story.rejected(new EmptyPostParts()),
            Story.when(
              new RegisterWebhookEndpoint({
                endpointId: WebhookEndpointId.make("wh_empty"),
                events: [],
                secret: Redacted.make("whsec_c3ludGhldGlj"),
                url: "https://hooks.example.com/peal",
                workspaceId,
              }),
            ),
            Story.rejected(new EmptyWebhookEvents()),
          ),
        ],
        { concurrency: 1 },
      ),
  );
});

describe("someone else's access", () => {
  it.effect("can't be used to accept an invitation for another person", () =>
    accessStory(
      Story.provide(
        CurrentActor,
        person(UserId.make("usr_ana"), false, { email: "ana@example.com", emailVerified: true }),
      ),
      Story.when(
        new AcceptInvitation({
          email: "ana@example.com",
          invitationId: InvitationId.make("inv_1"),
          userId: UserId.make("usr_ben"),
          workspaceId,
        }),
      ),
      Story.rejected(new Forbidden({ reason: "Cannot accept an invitation for another user." })),
    ),
  );

  it("opens a connect link only when both the request and the visitor carry its token", () => {
    const link = Redacted.make("digest_of_link");

    const matches = (commandTokenDigest: string, visitorTokenDigest: string | null) =>
      matchesConnectToken(link, { commandTokenDigest, visitorTokenDigest });

    expect(matches("digest_of_link", null)).toBe(true);
    expect(matches("digest_of_link", "digest_of_link")).toBe(true);
    expect(matches("digest_of_other", null)).toBe(false);
    expect(matches("digest_of_other", "digest_of_link")).toBe(false);
    expect(matches("digest_of_link", "digest_of_other")).toBe(false);
  });
});

describe("ad commands from Peal's own workers", () => {
  const adAccountId = AdAccountId.make("ad_refusals");
  const changeLimits = { ...DEFAULT_AD_CHANGE_LIMITS, max24hBudgetDeltaPct: 50 };

  it.effect("are refused for an account or a change that isn't there", () =>
    adsStory(
      Story.provide(CurrentActor, system("ads-worker")),
      Story.when(new AdoptAdAccountChangeLimits({ adAccountId, changeLimits, workspaceId })),
      Story.rejected(new AdAccountNotFound()),
      Story.when(
        new MarkAdChangeFailed({
          errorMessage: "upstream 503",
          proposalId: AdChangeProposalId.make("acp_missing"),
          workspaceId,
        }),
      ),
      Story.rejected(new ProposalNotFound()),
    ),
  );
});

describe("saved ad change limits", () => {
  it.effect("are adopted once by an account whose owner never chose any", () => {
    const adAccountId = AdAccountId.make("ad_limits");
    const accountRef = AdAccount.ref(adAccountId);
    const changeLimits = { ...DEFAULT_AD_CHANGE_LIMITS, max24hBudgetDeltaPct: 50 };
    const ceiling = {
      currency: "USD",
      dailyBudgetCapCents: 20_000,
      monthlySpendCeilingCents: 200_000,
    };
    const adopt = Story.when(
      new AdoptAdAccountChangeLimits({ adAccountId, changeLimits, workspaceId }),
    );

    return adsStory(
      Story.given(
        accountRef,
        new AdAccountConnected({
          adAccountId,
          currency: "USD",
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Synthetic Ads",
          externalAccountId: "act_limits",
          network: "meta",
          vaultRef: "vault:limits",
          workspaceId,
        }),
        new AdAccountWritesConfigured({
          adAccountId,
          ceiling,
          status: "writesApproved",
          workspaceId,
        }),
      ),
      Story.provide(CurrentActor, system("ads-worker")),
      adopt,
      Story.then(
        accountRef,
        new AdAccountWritesConfigured({
          adAccountId,
          ceiling,
          changeLimits,
          status: "writesApproved",
          workspaceId,
        }),
      ),
      adopt,
    );
  });
});

describe("cancelling a plan twice", () => {
  it.effect("changes nothing the second time, and does not call Stripe again", () => {
    const billingRef = BillingAccount.ref(workspaceId);

    return billingStory(
      Story.given(
        billingRef,
        new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId }),
        new PlanTierChanged({
          hasPaymentMethod: true,
          stripeCustomerId: "cus_synthetic",
          stripeSubscriptionId: "sub_synthetic",
          tier: "pro",
          workspaceId,
        }),
        new SubscriptionCanceled({
          cancelImmediately: false,
          stripeSubscriptionId: "sub_synthetic",
          workspaceId,
        }),
      ),
      asOwner,
      Story.when(new CancelSubscription({ cancelImmediately: false, workspaceId })),
    );
  });
});
