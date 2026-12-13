import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { Approval } from "./Approval.aggregate.ts";
import {
  ApprovalApproved,
  ApprovalErased,
  ApprovalRejected,
  ApprovalRequested,
  ApprovalTimedOut,
} from "./Approval.commands.ts";
import { ApprovalStore } from "./ApprovalStore.ts";

/** Projection keeping `ApprovalStore` status synchronized with `Approval` aggregate events. */
export class ApprovalLedger extends Domain.Projection(
  "ApprovalLedger",
  {
    from: [Approval],
    key: Approval,
    on: [ApprovalRequested, ApprovalApproved, ApprovalRejected, ApprovalTimedOut, ApprovalErased],
  },
  {
    description: "Maintains queryable automation approval requests.",
  },
) {}

export const ApprovalLedgerLive = ApprovalLedger.toLayer(
  Effect.gen(function* () {
    const store = yield* ApprovalStore;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        yield* Match.valueTags(event, {
          ApprovalRequested: (e) =>
            store.insertApprovalIfAbsent({
              approvalId: key.id,
              workspaceId: e.workspaceId,
              automationId: e.automationId,
              runId: e.runId,
              stepIndex: e.stepIndex,
              actionType: e.actionType,
              title: e.title,
              summary: null,
              status: "pending",
              decidedBy: null,
              decisionReason: null,
              remainingSteps: [],
              facts: {},
              subjectId: null,
              expiresAt: e.expiresAt,
              decidedAt: null,
              createdAt: envelope.at,
            }),
          ApprovalApproved: (e) =>
            store.getApproval(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null ||
                (existing.status !== "pending" && existing.status !== "approved")
                  ? Effect.void
                  : store.putApproval({
                      ...existing,
                      status: "approved",
                      decidedBy: e.decidedBy,
                      decisionReason: e.note ?? existing.decisionReason,
                      decidedAt: existing.decidedAt ?? envelope.at,
                    }),
              ),
            ),
          ApprovalRejected: (e) =>
            store.getApproval(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null ||
                (existing.status !== "pending" && existing.status !== "rejected")
                  ? Effect.void
                  : store.putApproval({
                      ...existing,
                      status: "rejected",
                      decidedBy: e.decidedBy,
                      decisionReason: e.reason ?? existing.decisionReason,
                      decidedAt: existing.decidedAt ?? envelope.at,
                    }),
              ),
            ),
          ApprovalTimedOut: () =>
            store.getApproval(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null ||
                (existing.status !== "pending" && existing.status !== "expired")
                  ? Effect.void
                  : store.putApproval({
                      ...existing,
                      status: "expired",
                      decidedAt: existing.decidedAt ?? envelope.at,
                    }),
              ),
            ),
          ApprovalErased: () => Effect.void,
        });
      }
    });
  }),
);
