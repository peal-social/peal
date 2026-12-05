import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { Approval, ApprovalState, foldApproval } from "./Approval.aggregate.ts";
import { ApprovalNotFound } from "./Approval.rejections.ts";

/** Live read view of one human-in-the-loop approval request. */
export class ApprovalDetails extends Domain.View(
  "ApprovalDetails",
  {
    from: [Approval],
    key: Approval,
    state: ApprovalState,
    initial: { _tag: "Absent" },
    middleware: [Session],
    rejects: [MissingPermission, ApprovalNotFound],
    evolve: {
      ApprovalRequested: (s, e, { at }) => foldApproval.ApprovalRequested(s, e, at),
      ApprovalApproved: (s, e, { at }) => foldApproval.ApprovalApproved(s, e, at),
      ApprovalRejected: (s, e, { at }) => foldApproval.ApprovalRejected(s, e, at),
      ApprovalTimedOut: (s, _e, { at }) => foldApproval.ApprovalTimedOut(s, at),
      ApprovalErased: () => foldApproval.ApprovalErased(),
    },
  },
  {
    description:
      "Reads one automation approval request's status and metadata. Needs automations:read.",
  },
) {}

export const ApprovalDetailsLive = ApprovalDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Present") {
        return yield* ApprovalNotFound.make({ approvalId: request.key.id });
      }
      yield* memberWith(readAutomations, state.workspaceId);
    }),
  ),
);
