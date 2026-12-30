import * as Domain from "@alchemy.run/domain";
import type { AdChangeStatus, AdNetwork } from "@peal/shared/Ads";
import type { AdAccountId, AdChangeProposalId } from "@peal/shared/Ids";
import type { ToldWebhookEvent } from "@peal/shared/WebhookEvents";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { PublishDispatcher } from "../publishing/PublishDispatcher.external.ts";
import { retryPolicyDeliveryOrDie } from "../shared/PolicyRetry.ts";
import {
  AdChangeApproved,
  AdChangeExecutionFailed,
  AdChangeOutcomeResolved,
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRejected,
  AdChangeRollbackFailed,
  AdChangeRollbackRequested,
  AdChangeRolledBack,
  AdChangeVerified,
} from "./AdChangeProposal.aggregate.ts";

type AdChangeWebhookTriggerEvent =
  | AdChangeProposed
  | AdChangeApproved
  | AdChangeVerified
  | AdChangeExecutionFailed
  | AdChangeOutcomeResolved
  | AdChangeRejected
  | AdChangeRollbackRequested
  | AdChangeRolledBack
  | AdChangeRollbackFailed;

const updatedEvent = (
  adAccountId: AdAccountId,
  network: AdNetwork,
  proposalId: AdChangeProposalId,
  status: AdChangeStatus,
  updatedAt: DateTime.Utc,
): ToldWebhookEvent => ({
  data: {
    adAccountId,
    network,
    proposalId,
    status,
    updatedAt,
  },
  type: "ad_change.updated",
});

/**
 * Maps an `AdChangeProposal` domain event to its outbound Standard Webhooks payloads,
 * or returns `null` when a legacy event lacks required `adAccountId`/`network` metadata.
 */
export const resolveAdChangeWebhookEvents = (
  event: AdChangeWebhookTriggerEvent,
  occurredAt: DateTime.Utc,
): readonly ToldWebhookEvent[] | null =>
  Match.value(event).pipe(
    Match.tagsExhaustive({
      AdChangeApproved: (approved): readonly ToldWebhookEvent[] => [
        {
          data: {
            adAccountId: approved.adAccountId,
            network: approved.network,
            proposalId: approved.proposalId,
            updatedAt: occurredAt,
          },
          type: "ad_change.approved",
        },
        updatedEvent(
          approved.adAccountId,
          approved.network,
          approved.proposalId,
          "approved",
          occurredAt,
        ),
      ],
      AdChangeExecutionFailed: (failed): readonly ToldWebhookEvent[] | null => {
        const { adAccountId, network, proposalId } = failed;
        if (adAccountId === undefined || network === undefined) {
          return null;
        }

        // Nobody knows yet whether it failed, so a receiver is only told the new status.
        return failed.mayHaveRun === true
          ? [updatedEvent(adAccountId, network, proposalId, "outcomeUnknown", occurredAt)]
          : [
              {
                data: {
                  adAccountId,
                  network,
                  proposalId,
                  reason: failed.errorMessage,
                  updatedAt: occurredAt,
                },
                type: "ad_change.failed",
              },
              updatedEvent(adAccountId, network, proposalId, "failed", occurredAt),
            ];
      },
      AdChangeOutcomeResolved: ({
        adAccountId,
        network,
        outcome,
        proposalId,
      }): readonly ToldWebhookEvent[] =>
        outcome === "applied"
          ? [
              {
                data: { adAccountId, network, proposalId, updatedAt: occurredAt },
                type: "ad_change.verified",
              },
              updatedEvent(adAccountId, network, proposalId, "verified", occurredAt),
            ]
          : [
              {
                data: {
                  adAccountId,
                  network,
                  proposalId,
                  reason: "An owner confirmed that the ad network did not apply this change.",
                  updatedAt: occurredAt,
                },
                type: "ad_change.failed",
              },
              updatedEvent(adAccountId, network, proposalId, "failed", occurredAt),
            ],
      AdChangeProposed: (proposed): readonly ToldWebhookEvent[] => [
        {
          data: {
            adAccountId: proposed.adAccountId,
            kind: proposed.kind,
            network: proposed.network,
            proposalId: proposed.proposalId,
          },
          type: "ad_change.proposed",
        },
      ],
      AdChangeRejected: (rejected): readonly ToldWebhookEvent[] | null =>
        rejected.adAccountId === undefined || rejected.network === undefined
          ? null
          : [
              {
                data: {
                  adAccountId: rejected.adAccountId,
                  network: rejected.network,
                  proposalId: rejected.proposalId,
                  updatedAt: occurredAt,
                },
                type: "ad_change.rejected",
              },
              updatedEvent(
                rejected.adAccountId,
                rejected.network,
                rejected.proposalId,
                "rejected",
                occurredAt,
              ),
            ],
      AdChangeRollbackFailed: (failed): readonly ToldWebhookEvent[] | null =>
        failed.adAccountId === undefined || failed.network === undefined
          ? null
          : [
              updatedEvent(
                failed.adAccountId,
                failed.network,
                failed.proposalId,
                "verified",
                occurredAt,
              ),
            ],
      AdChangeRollbackRequested: (rollback): readonly ToldWebhookEvent[] => [
        updatedEvent(
          rollback.adAccountId,
          rollback.network,
          rollback.proposalId,
          rollback.twoPhase === true ? "executing" : "rolledBack",
          occurredAt,
        ),
      ],
      AdChangeRolledBack: (rolledBack): readonly ToldWebhookEvent[] | null =>
        rolledBack.adAccountId === undefined || rolledBack.network === undefined
          ? null
          : [
              {
                data: {
                  adAccountId: rolledBack.adAccountId,
                  network: rolledBack.network,
                  proposalId: rolledBack.proposalId,
                  updatedAt: occurredAt,
                },
                type: "ad_change.rolled_back",
              },
              updatedEvent(
                rolledBack.adAccountId,
                rolledBack.network,
                rolledBack.proposalId,
                "rolledBack",
                occurredAt,
              ),
            ],
      AdChangeVerified: (verified): readonly ToldWebhookEvent[] | null =>
        verified.adAccountId === undefined || verified.network === undefined
          ? null
          : [
              {
                data: {
                  adAccountId: verified.adAccountId,
                  network: verified.network,
                  proposalId: verified.proposalId,
                  updatedAt: occurredAt,
                },
                type: "ad_change.verified",
              },
              updatedEvent(
                verified.adAccountId,
                verified.network,
                verified.proposalId,
                "verified",
                occurredAt,
              ),
            ],
    }),
  );

/** Emits Standard Webhooks for every Ad Change Sheet proposal lifecycle transition. */
export class AdChangeWebhooks extends Domain.Policy("AdChangeWebhooks", {
  from: AdChangeProposal,
  on: [
    AdChangeProposed,
    AdChangeApproved,
    AdChangeVerified,
    AdChangeExecutionFailed,
    AdChangeOutcomeResolved,
    AdChangeRejected,
    AdChangeRollbackRequested,
    AdChangeRolledBack,
    AdChangeRollbackFailed,
  ],
}) {}

export const AdChangeWebhooksLive = AdChangeWebhooks.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ envelope, event }) {
      const webhookEvents = resolveAdChangeWebhookEvents(event, envelope.at);
      if (webhookEvents === null) {
        yield* Effect.logWarning(
          `AdChangeWebhooks skipped: missing adAccountId or network on legacy ${event._tag}`,
        ).pipe(
          Effect.annotateLogs({
            eventTag: event._tag,
            proposalId: event.proposalId,
            workspaceId: event.workspaceId,
          }),
        );
        return;
      }

      const eventIdentity = `seq_${String(envelope.seq)}`;
      for (const webhookEvent of webhookEvents) {
        yield* retryPolicyDeliveryOrDie(
          "AdChangeWebhooks.emitWorkspaceEvent",
          {
            eventType: webhookEvent.type,
            proposalId: event.proposalId,
            workspaceId: event.workspaceId,
          },
          dispatcher.emitWorkspaceEvent({
            event: webhookEvent,
            eventIdentity,
            occurredAt: envelope.at,
            subjectId: event.proposalId,
            workspaceId: event.workspaceId,
          }),
        );
      }
    });
  }),
);
