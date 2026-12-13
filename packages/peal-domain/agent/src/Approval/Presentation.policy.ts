import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Conversation } from "../Conversation/Conversation.aggregate.ts";
import { Changes } from "./Changes.external.ts";
import { ExpireApproval } from "./ExpireApproval.command.ts";
import { ApprovalPresented, PresentApproval } from "./PresentApproval.command.ts";
import { ApprovalRequested } from "./RequestApproval.command.ts";
import { WithdrawApproval } from "./WithdrawApproval.command.ts";

/**
 * Whenever the agent asks for a change, read what it acts on as the person
 * may read it and show them all of it, or withdraw it when it cannot be
 * shown whole; once shown, arm its expiry. Each command's id names the
 * approval, so a redelivered event does each once.
 */
export class Presentation extends Domain.Policy(
  "Presentation",
  { from: Conversation, on: [ApprovalRequested, ApprovalPresented] },
  {
    description:
      "Shows the person exactly what a change the agent asked for does, and arms its expiry.",
  },
) {}

export const PresentationLive = Presentation.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const changes = yield* Changes;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "ApprovalPresented") {
        yield* conversations.schedule(
          ExpireApproval.make({ conversationId: source.id, approvalId: event.approvalId }),
          {
            at: event.until,
            commandId: `expire:${event.approvalId}`,
          },
        );
        return;
      }
      const conversation = yield* conversations.get(source);
      if (conversation._tag !== "Open") return;
      yield* changes
        .show({
          workspaceId: conversation.workspaceId,
          userId: conversation.userId,
          change: event.change,
        })
        .pipe(
          Effect.flatMap(({ summary, digest }) =>
            conversations.send(
              PresentApproval.make({
                conversationId: source.id,
                approvalId: event.approvalId,
                summary,
                digest,
              }),
              { commandId: `present:${event.approvalId}` },
            ),
          ),
          Effect.catchTag("Unshowable", ({ reason }) =>
            conversations.send(
              WithdrawApproval.make({
                conversationId: source.id,
                approvalId: event.approvalId,
                reason,
              }),
              {
                commandId: `withdraw:${event.approvalId}`,
              },
            ),
          ),
          // An earlier run presented or withdrew this approval: that stands.
          Effect.catchTag("CommandIdReused", () => Effect.void),
        );
    });
  }),
);
