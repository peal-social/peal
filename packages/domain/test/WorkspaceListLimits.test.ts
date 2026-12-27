import { describe, expect, it } from "@effect/vitest";
import {
  AdAccountId,
  AdChangeProposalId,
  ConnectLinkId,
  PostId,
  ReviewBatchId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { ConnectLink } from "../src/accounts/ConnectLink.aggregate.ts";
import { ConnectLinkCreated } from "../src/accounts/ConnectLink.command.ts";
import { WorkspaceConnections } from "../src/accounts/WorkspaceConnections.view.ts";
import {
  AdAccount,
  AdAccountConnected,
  AdAccountDisconnected,
} from "../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRejected,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import { WorkspaceAds } from "../src/ads/Ads.model.ts";
import {
  cleanedUpAdAccountName,
  maxAdProposalsLength,
  maxListedAdAccounts,
  maxListedAdProposals,
  shortenAdAccounts,
  shortenAdProposals,
} from "../src/ads/WorkspaceAdsLimit.ts";
import {
  WebhookEndpoint,
  WebhookEndpointRegistered,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { WorkspaceWebhooks } from "../src/publishing/WorkspaceWebhooks.view.ts";
import { ReviewBatch, ReviewBatchCreated } from "../src/reviews/ReviewBatch.aggregate.ts";
import { maxListedReviewBatches, WorkspaceReviews } from "../src/reviews/Reviews.model.ts";
import { maxOpenConnectLinks } from "../src/shared/WorkspaceListLimits.ts";

const workspaceId = WorkspaceId.make("ws_limits");
const now = DateTime.makeUnsafe("2026-12-24T08:00:00.000Z");
const later = DateTime.add(now, { days: 7 });
const earlier = DateTime.subtract(now, { hours: 1 });

const envelopeOf = (id: string) => ({
  at: now,
  commandId: "cmd_limits",
  correlationId: "cmd_limits",
  id,
  seq: 1,
  stream: `Any/${id}`,
});

const idsOf = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => `${prefix}_${String(index)}`);

type Ads = (typeof WorkspaceAds)["~state"];

/** The input the view is given for an event of an ad change. */
const inputOf = <Event extends { readonly proposalId: AdChangeProposalId }>(event: Event) => ({
  envelope: envelopeOf(event.proposalId),
  event,
  name: "AdChangeProposal" as const,
  source: AdChangeProposal.ref(event.proposalId),
});

const applyToAds = (view: Ads | null, input: Parameters<(typeof WorkspaceAds)["evolve"]>[1]): Ads =>
  WorkspaceAds.evolve(view, input) ?? { accounts: {}, proposals: {} };

const proposed = (proposalId: string, text = "Short") =>
  inputOf(
    new AdChangeProposed({
      adAccountId: AdAccountId.make("ad_1"),
      campaignId: null,
      currentValue: "",
      estimatedDailySpendDeltaCents: 0,
      field: text,
      kind: "pauseCampaign",
      linkedPostId: null,
      network: "meta",
      proposalId: AdChangeProposalId.make(proposalId),
      proposedByKind: "agent",
      proposedDailyBudgetCents: 0,
      proposedValue: text,
      rationale: text,
      targetRef: text,
      workspaceId,
    }),
  );

const rejected = (proposalId: string) =>
  inputOf(
    new AdChangeRejected({
      proposalId: AdChangeProposalId.make(proposalId),
      reason: "No",
      rejectedBy: UserId.make("usr_1"),
      workspaceId,
    }),
  );

/** The input the view is given for an event of an ad account. */
const accountInputOf = <Event extends { readonly adAccountId: AdAccountId }>(event: Event) => ({
  envelope: envelopeOf(event.adAccountId),
  event,
  name: "AdAccount" as const,
  source: AdAccount.ref(event.adAccountId),
});

const connected = (id: string, displayName = "Synthetic") =>
  accountInputOf(
    new AdAccountConnected({
      adAccountId: AdAccountId.make(id),
      defaultAttributionWindow: "7d_click",
      displayName,
      externalAccountId: "act_1",
      network: "meta",
      vaultRef: "vault",
      workspaceId,
    }),
  );

const disconnected = (id: string) =>
  accountInputOf(new AdAccountDisconnected({ adAccountId: AdAccountId.make(id), workspaceId }));

describe("how many entries a workspace's lists get", () => {
  it("ad accounts that are cleaned up make room for new ones, and no others do", () => {
    let view = applyToAds(applyToAds(null, connected("ad_kept")), connected("ad_waiting"));
    view = applyToAds(view, disconnected("ad_waiting"));
    // The log is folded again once an account is cleaned up: its name is gone from the start.
    for (const id of idsOf(maxListedAdAccounts, "ad")) {
      view = applyToAds(applyToAds(view, connected(id, cleanedUpAdAccountName)), disconnected(id));
    }

    expect(Object.keys(view.accounts)).toHaveLength(maxListedAdAccounts);
    expect(view.accounts["ad_kept"]?.status).toBe("connectedReadOnly");
    // The hourly cleanup only finds it here.
    expect(view.accounts["ad_waiting"]?.displayName).toBe("Synthetic");
    expect(view.accounts["ad_1"]).toBeUndefined();
    expect(view.accounts["ad_2"]?.status).toBe("disconnected");
  });

  it("an ad account connected before the list caught up is left out of a full one", () => {
    let view: Ads | null = null;
    for (const id of idsOf(maxListedAdAccounts + 5, "ad")) {
      view = applyToAds(view, connected(id));
    }
    view = applyToAds(view, connected("ad_0", "Renamed"));

    expect(Object.keys(view.accounts)).toEqual(idsOf(maxListedAdAccounts, "ad"));
    expect(view.accounts["ad_0"]?.displayName).toBe("Renamed");
  });

  it("a list from before the limits keeps its connected ad accounts first", () => {
    const account = (index: number, displayName: string) => ({
      currentMonthSpendCents: 0,
      displayName,
      status: index % 2 === 0 ? ("connectedReadOnly" as const) : ("disconnected" as const),
    });
    const listOf = (displayName: string) =>
      Object.fromEntries(
        idsOf(1000, "ad").map((id, index) => [id, account(index, displayName)] as const),
      );

    // A workspace that has a thousand of them keeps them all.
    expect(Object.keys(shortenAdAccounts(listOf("Synthetic")))).toHaveLength(1000);

    const kept = Object.values(shortenAdAccounts(listOf("x".repeat(4000))));
    expect(JSON.stringify(kept).length).toBeLessThan(maxAdProposalsLength + 10_000);
    expect(kept.filter(({ status }) => status === "connectedReadOnly")).toHaveLength(500);
  });

  it("the oldest ad changes that are done leave first, and open ones never do", () => {
    let view = applyToAds(null, proposed("prop_open"));
    for (const id of idsOf(maxListedAdProposals, "prop")) {
      view = applyToAds(applyToAds(view, proposed(id)), rejected(id));
    }

    expect(Object.keys(view.proposals)).toHaveLength(maxListedAdProposals);
    expect(view.proposals["prop_open"]?.status).toBe("pendingApproval");
    expect(view.proposals["prop_0"]).toBeUndefined();
    expect(view.proposals["prop_1"]?.status).toBe("rejected");
  });

  it("an ad change proposed before the list caught up is left out once open ones fill it", () => {
    let view: Ads | null = null;
    for (const id of idsOf(maxListedAdProposals + 5, "prop")) {
      view = applyToAds(view, proposed(id));
    }
    expect(Object.keys(view?.proposals ?? {})).toEqual(idsOf(maxListedAdProposals, "prop"));

    let long: Ads | null = null;
    for (const id of idsOf(maxListedAdProposals, "prop")) {
      long = applyToAds(long, proposed(id, "x".repeat(5000)));
    }
    expect(JSON.stringify(long?.proposals).length).toBeLessThan(maxAdProposalsLength + 10_000);
    expect(Object.keys(long?.proposals ?? {}).length).toBeGreaterThan(100);
  });

  it("a list from before the limits keeps the newest open ad changes, in their order", () => {
    const status = (index: number) => (index % 2 === 0 ? "pendingApproval" : "verified");
    const listed = Object.fromEntries(
      idsOf(300, "prop").map((id, index) => [id, { status: status(index) }] as const),
    );
    const kept = Object.keys(shortenAdProposals(listed));

    // All 150 open ones, and the 50 newest others.
    expect(kept).toEqual(idsOf(300, "prop").filter((_, index) => index % 2 === 0 || index >= 200));
    expect(Object.keys(shortenAdProposals({ prop_1: { status: "failed" } }))).toEqual(["prop_1"]);
  });

  it("review links and connect links that are over make room for new ones", () => {
    type Reviews = (typeof WorkspaceReviews)["~state"];
    const reviewed = (view: Reviews | null, id: string, expiresAt: DateTime.Utc): Reviews =>
      WorkspaceReviews.evolve(view, {
        envelope: envelopeOf(id),
        event: new ReviewBatchCreated({
          expiresAt,
          postIds: [PostId.make("post_1")],
          reviewBatchId: ReviewBatchId.make(id),
          title: "December",
          tokenDigest: Redacted.make("digest"),
          workspaceId,
        }),
        name: "ReviewBatch",
        source: ReviewBatch.ref(ReviewBatchId.make(id)),
      }) ?? { batches: {} };
    let reviews = reviewed(reviewed(null, "rev_open", later), "rev_over", earlier);
    for (const id of idsOf(maxListedReviewBatches, "rev")) {
      reviews = reviewed(reviews, id, later);
    }
    expect(reviews.batches["rev_over"]).toBeUndefined();
    expect(reviews.batches["rev_open"]).toBeDefined();

    type Connections = (typeof WorkspaceConnections)["~state"];
    const linked = (view: Connections | null, id: string, expiresAt: DateTime.Utc): Connections =>
      WorkspaceConnections.evolve(view, {
        envelope: envelopeOf(id),
        event: new ConnectLinkCreated({
          allowedAdNetworks: [],
          allowedPlatforms: ["x"],
          connectLinkId: ConnectLinkId.make(id),
          expiresAt,
          label: "Client",
          maxUses: 1,
          tokenDigest: Redacted.make("digest"),
          workspaceId,
        }),
        name: "ConnectLink",
        source: ConnectLink.ref(ConnectLinkId.make(id)),
      }) ?? { connectLinks: {}, connections: {} };
    let links = linked(linked(null, "clk_open", later), "clk_over", earlier);
    for (const id of idsOf(maxOpenConnectLinks - 1, "clk")) {
      links = linked(links, id, later);
    }
    expect(Object.keys(links.connectLinks)).toHaveLength(maxOpenConnectLinks);
    expect(links.connectLinks["clk_over"]).toBeUndefined();
    expect(links.connectLinks["clk_open"]).toBeDefined();
  });

  it("an event a webhook endpoint names many times is listed once", () => {
    const endpointId = WebhookEndpointId.make("wh_1");
    const view = WorkspaceWebhooks.evolve(null, {
      envelope: envelopeOf(endpointId),
      event: new WebhookEndpointRegistered({
        endpointId,
        events: ["post.published", "post.failed", "post.published"],
        secret: Redacted.make("whsec_synthetic_limits_0123456789"),
        url: "https://hooks.limits.example/peal",
        workspaceId,
      }),
      name: "WebhookEndpoint",
      source: WebhookEndpoint.ref(endpointId),
    });

    expect(view?.endpoints[endpointId]?.events).toEqual(["post.published", "post.failed"]);
  });
});
