"use client";

import { DateTime } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "peal-ui/components/badge";

import type { ApprovalRequestShown } from "#review/approval-history.ts";

import type { MemberName } from "./comment-threads-view.tsx";

// The catalogue's way the request was asked: an application, a member
// named, or one the page cannot name.
const askedVia = (
  through: ApprovalRequestShown["through"],
  asker: string | null
): "application" | "member" | "unknown" => {
  if (through === "application") {
    return "application";
  }

  return asker === null ? "unknown" : "member";
};

/**
 * The approvals asked for a post, newest first: when each was asked to go
 * out, who asked, and who decided what, and when, with what a reviewer
 * asked to change (plain text). A member the page cannot name reads as a
 * former member.
 */
export const ApprovalHistoryView = ({
  memberName,
  requests,
}: {
  readonly memberName: MemberName;
  readonly requests: readonly ApprovalRequestShown[];
}) => {
  const t = useTranslations("Review");
  const format = useFormatter();

  const instant = (at: DateTime.Utc) =>
    format.dateTime(DateTime.toDate(at), {
      dateStyle: "medium",
      timeStyle: "short",
    });

  if (requests.length === 0) {
    return null;
  }

  return (
    <ul className="flex flex-col gap-2">
      {requests.map((request) => {
        const asker = memberName(request.askedBy);

        return (
          <li
            key={request.requestId}
            className="flex flex-col gap-1 rounded-lg border p-3 text-sm"
          >
            <span className="flex flex-wrap items-center gap-2">
              <Badge
                variant={request.status === "pending" ? "default" : "outline"}
              >
                {t("approval.status", { status: request.status })}
              </Badge>
              <span>
                {t("approval.askedFor", { at: instant(request.goesOutAt) })}
              </span>
            </span>
            <span className="text-muted-foreground text-xs">
              {t("approval.askedBy", {
                at: instant(request.askedAt),
                name: asker ?? "",
                via: askedVia(request.through, asker),
              })}
            </span>
            {request.decision === null ? null : (
              <span className="text-muted-foreground text-xs">
                {t("approval.decidedBy", {
                  at: instant(request.decision.at),
                  kind: "member",
                  name:
                    memberName(request.decision.by) ??
                    t("reviewer.formerMember"),
                })}
              </span>
            )}
            {request.decision?.comment === null ||
            request.decision === null ? null : (
              <p className="whitespace-pre-wrap" dir="auto">
                {request.decision.comment}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
};
