import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { Conversation } from "../Conversation/Conversation.aggregate.ts";
import { Sessions } from "../Sessions.external.ts";
import { ApprovalExpired } from "./ApprovalExpired.event.ts";
import { ChangeRejected } from "./RejectChange.command.ts";
import { ApprovalSettled } from "./SettleApproval.command.ts";
import { ApprovalWithdrawn } from "./WithdrawApproval.command.ts";

/**
 * Whenever a change the agent asked for ends, tell the conversation's
 * session what became of it, as data: made, not made and why. The session
 * reads it under one request id per approval, so it is told once.
 */
export class Report extends Domain.Policy(
  "Report",
  { from: Conversation, on: [ApprovalSettled, ChangeRejected, ApprovalExpired, ApprovalWithdrawn] },
  { description: "Tells the agent's session what became of each change it asked for." },
) {}

export const ReportLive = Report.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const sessions = yield* Sessions;

    return Effect.fn(function* ({ source, event }) {
      const conversation = yield* conversations.get(source);
      if (conversation._tag !== "Open") return;
      const result = Match.valueTags(event, {
        ApprovalSettled: (settled) => {
          if (settled.outcome._tag === "Applied") return { made: true };
          return {
            made: false,
            why: settled.outcome._tag === "Changed" ? "changedSinceShown" : settled.outcome.reason,
          };
        },
        ChangeRejected: () => ({ made: false, why: "rejectedByPerson" }),
        ApprovalExpired: (expired) => ({
          made: false,
          why: expired.why === "newMessage" ? "personWroteAgain" : "notAnsweredInTime",
        }),
        ApprovalWithdrawn: (withdrawn) => ({ made: false, why: withdrawn.reason }),
      });
      yield* sessions.tell({
        conversationId: source.id,
        as: { workspaceId: conversation.workspaceId, userId: conversation.userId },
        requestId: `approval:${event.approvalId}`,
        message: yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Json))({
          approval: event.approvalId,
          ...result,
        }).pipe(Effect.orDie),
      });
    });
  }),
);
