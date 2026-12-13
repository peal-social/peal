import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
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
        switch (event._tag) {
          case "ApprovalRequested": {
            yield* store.insertApprovalIfAbsent({
              approvalId: key.id,
              workspaceId: event.workspaceId,
              automationId: event.automationId,
              runId: event.runId,
              stepIndex: event.stepIndex,
              actionType: event.actionType,
              title: event.title,
              summary: null,
              status: "pending",
              decidedBy: null,
              decisionReason: null,
              remainingSteps: [],
              facts: {},
              subjectId: null,
              expiresAt: event.expiresAt,
              decidedAt: null,
              createdAt: envelope.at,
            });
            break;
          }
          case "ApprovalApproved": {
            const existing = yield* store.getApproval(key.id);
            if (
              existing === null ||
              (existing.status !== "pending" && existing.status !== "approved")
            ) {
              break;
            }
            yield* store.putApproval({
              ...existing,
              status: "approved",
              decidedBy: event.decidedBy,
              decisionReason: event.note ?? existing.decisionReason,
              decidedAt: existing.decidedAt ?? envelope.at,
            });
            break;
          }
          case "ApprovalRejected": {
            const existing = yield* store.getApproval(key.id);
            if (
              existing === null ||
              (existing.status !== "pending" && existing.status !== "rejected")
            ) {
              break;
            }
            yield* store.putApproval({
              ...existing,
              status: "rejected",
              decidedBy: event.decidedBy,
              decisionReason: event.reason ?? existing.decisionReason,
              decidedAt: existing.decidedAt ?? envelope.at,
            });
            break;
          }
          case "ApprovalTimedOut": {
            const existing = yield* store.getApproval(key.id);
            if (
              existing === null ||
              (existing.status !== "pending" && existing.status !== "expired")
            ) {
              break;
            }
            yield* store.putApproval({
              ...existing,
              status: "expired",
              decidedAt: existing.decidedAt ?? envelope.at,
            });
            break;
          }
          case "ApprovalErased":
            break;
        }
      }
    });
  }),
);
