import type { DateTime } from "effect";
import type { ApprovalStep } from "peal-domain-publishing/Approval/ApprovalHistory.view";

// A post's approvals as the review section lists them, from the
// publishing model's `ApprovalHistory`: one entry per request, newest
// first, with how it ended.

/** How a request stands: as the `Review.approval.status` catalogue names it. */
export type RequestStatus =
  | "pending"
  | "approved"
  | "changesRequested"
  | "withdrawn";

/** One approval asked for a post, and its decision once taken. */
export interface ApprovalRequestShown {
  readonly requestId: string;
  readonly status: RequestStatus;
  readonly askedBy: string;
  readonly through: "person" | "application";
  readonly askedAt: DateTime.Utc;
  readonly goesOutAt: DateTime.Utc;
  /** Who decided, when, and what they asked to change; none while it waits or once withdrawn. */
  readonly decision: {
    readonly by: string;
    readonly at: DateTime.Utc;
    readonly comment: string | null;
  } | null;
}

/** The requests of a post's approval history, newest first. */
export const requestsOf = (
  steps: readonly ApprovalStep[]
): readonly ApprovalRequestShown[] => {
  const requests: ApprovalRequestShown[] = [];

  for (const step of steps) {
    if (step._tag === "Requested") {
      requests.push({
        askedAt: step.at,
        askedBy: step.by,
        decision: null,
        goesOutAt: step.schedule.at,
        requestId: step.requestId,
        status: "pending",
        through: step.asker,
      });

      continue;
    }

    const index = requests.findIndex(
      ({ requestId }) => requestId === step.requestId
    );

    const request = requests[index];

    if (request === undefined) {
      continue;
    }

    requests[index] =
      step._tag === "Withdrawn"
        ? { ...request, status: "withdrawn" }
        : {
            ...request,
            decision: {
              at: step.at,
              by: step.by,
              comment: step._tag === "Rejected" ? step.comment : null,
            },
            status: step._tag === "Approved" ? "approved" : "changesRequested",
          };
  }

  return requests.toReversed();
};
