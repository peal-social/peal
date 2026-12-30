import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import { AdAccountId, AdChangeProposalId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import {
  AdChangeExecutionFailed,
  AdChangeOutcomeResolved,
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRejected,
  AdChangeRollbackFailed,
  AdChangeRolledBack,
  AdChangeVerified,
  RejectAdChange,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import { resolveAdChangeWebhookEvents } from "../src/ads/AdChangeWebhooks.policy.ts";
import { AdExecutor, Ads, AdsHandlers } from "../src/ads/Ads.model.ts";
import { PublishDispatcher } from "../src/publishing/PublishDispatcher.external.ts";
import { humanMember } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";

const wsId = WorkspaceId.make("ws_wh_policy");
const ownerId = UserId.make("usr_wh_owner");
const adAccountId = AdAccountId.make("ad_wh_1");

describe("Domain webhook policies (AdChangeWebhooks)", () => {
  it.effect("emits ad_change.rejected and ad_change.updated when RejectAdChange succeeds", () => {
    const proposalId = AdChangeProposalId.make("prop_reject_policy_1");
    const proposalRef = AdChangeProposal.ref(proposalId);
    const adsStory = Story.make(Ads, {
      layer: AdsHandlers,
      stub: [AdExecutor, PublishDispatcher],
    });

    return adsStory(
      Story.given(
        proposalRef,
        new AdChangeProposed({
          adAccountId,
          campaignId: null,
          currentValue: "$50",
          estimatedDailySpendDeltaCents: 1000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          linkedPostId: null,
          network: "meta",
          proposalId,
          proposedByKind: "agent",
          proposedDailyBudgetCents: 6000,
          proposedValue: "$60",
          rationale: "Private rationale",
          targetRef: "campaign:c1",
          workspaceId: wsId,
        }),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(
        new RejectAdChange({
          proposalId,
          reason: "Too aggressive",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        proposalRef,
        new AdChangeRejected({
          adAccountId,
          network: "meta",
          proposalId,
          reason: "Too aggressive",
          rejectedBy: ownerId,
          workspaceId: wsId,
        }),
      ),
      Story.call("rej", PublishDispatcher.emitWorkspaceEvent, {
        subjectId: proposalId,
        workspaceId: wsId,
      }),
      Story.succeed("rej", PublishDispatcher.emitWorkspaceEvent, { queued: true }),
      Story.call("upd", PublishDispatcher.emitWorkspaceEvent, {
        subjectId: proposalId,
        workspaceId: wsId,
      }),
      Story.succeed("upd", PublishDispatcher.emitWorkspaceEvent, { queued: true }),
    );
  });

  it("returns null on legacy ad change events missing adAccountId or network and emits typed events when both are present", () => {
    const at = DateTime.makeUnsafe("2026-12-22T12:00:00.000Z");
    const propId = AdChangeProposalId.make("prop_legacy_skip");

    // Legacy AdChangeRejected: missing both, missing adAccountId, missing network -> null
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeRejected({
          proposalId: propId,
          reason: "legacy",
          rejectedBy: ownerId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeRejected({
          adAccountId,
          proposalId: propId,
          reason: "legacy",
          rejectedBy: ownerId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeRejected({
          network: "meta",
          proposalId: propId,
          reason: "legacy",
          rejectedBy: ownerId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeRejected({
          adAccountId,
          network: "meta",
          proposalId: propId,
          reason: "legacy",
          rejectedBy: ownerId,
          workspaceId: wsId,
        }),
        at,
      )?.map((event) => event.type),
    ).toEqual(["ad_change.rejected", "ad_change.updated"]);

    // Legacy AdChangeExecutionFailed: missing network or missing adAccountId -> null
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeExecutionFailed({
          adAccountId,
          errorMessage: "err",
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeExecutionFailed({
          errorMessage: "err",
          network: "meta",
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeExecutionFailed({
          adAccountId,
          errorMessage: "err",
          network: "meta",
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      )?.map((event) => event.type),
    ).toEqual(["ad_change.failed", "ad_change.updated"]);

    // Without a clear answer nobody can say that the change failed, until an owner does.
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeExecutionFailed({
          adAccountId,
          errorMessage: "err",
          mayHaveRun: true,
          network: "meta",
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toEqual([
      {
        data: {
          adAccountId,
          network: "meta",
          proposalId: propId,
          status: "outcomeUnknown",
          updatedAt: at,
        },
        type: "ad_change.updated",
      },
    ]);
    const resolvedAs = (outcome: "applied" | "notApplied") =>
      resolveAdChangeWebhookEvents(
        new AdChangeOutcomeResolved({
          adAccountId,
          commitmentRef: "camp_1",
          network: "meta",
          outcome,
          proposalId: propId,
          resolvedBy: ownerId,
          workspaceId: wsId,
        }),
        at,
      )?.map(({ data, type }) => ("status" in data ? `${type} ${data.status}` : type));
    expect(resolvedAs("applied")).toEqual(["ad_change.verified", "ad_change.updated verified"]);
    expect(resolvedAs("notApplied")).toEqual(["ad_change.failed", "ad_change.updated failed"]);

    // Legacy AdChangeVerified, AdChangeRolledBack, AdChangeRollbackFailed missing metadata -> null
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeVerified({
          liveVerifiedValue: "ok",
          previousValueSnapshot: "prev",
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeRolledBack({
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
    expect(
      resolveAdChangeWebhookEvents(
        new AdChangeRollbackFailed({
          errorMessage: "err",
          proposalId: propId,
          workspaceId: wsId,
        }),
        at,
      ),
    ).toBeNull();
  });
});
