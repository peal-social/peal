import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Conversation } from "../Conversation/Conversation.aggregate.ts";
import { ChangeApproved } from "./ApproveChange.command.ts";
import type { Outcome } from "./Change.ts";
import { Changes } from "./Changes.external.ts";
import { SettleApproval } from "./SettleApproval.command.ts";

/**
 * Whenever the person approves a change, make it, as them and with their
 * permissions then, only if what it acts on still shows exactly as they
 * saw it; then record how it ended. The change is made under the
 * approval's id, so a redelivered event makes it once.
 */
export class Application extends Domain.Policy(
  "Application",
  { from: Conversation, on: [ChangeApproved] },
  { description: "Makes a change its person approved, if it still reads as they saw it, and records how it ended." },
) {}

export const ApplicationLive = Application.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const changes = yield* Changes;
    return Effect.fn(function* ({ source, event }) {
      const conversation = yield* conversations.get(source);
      const approval = conversation._tag === "Open" ? conversation.approvals[event.approvalId] : undefined;
      if (conversation._tag !== "Open" || approval === undefined) return;
      const settle = (outcome: Outcome) =>
        conversations
          .send(new SettleApproval({ conversationId: source.id, approvalId: event.approvalId, outcome }), {
            commandId: `settle:${event.approvalId}`,
          })
          // An earlier run settled this approval: its outcome stands.
          .pipe(Effect.catchTag("CommandIdReused", () => Effect.void));
      const shown = yield* changes
        .show({ workspaceId: conversation.workspaceId, userId: conversation.userId, change: approval.change })
        .pipe(Effect.option);
      if (shown._tag === "None" || shown.value.digest !== event.digest) {
        yield* settle({ _tag: "Changed" });
        return;
      }
      const outcome = yield* changes
        .apply({ change: approval.change, actor: event.approvedBy, digest: event.digest, commandId: `approval:${event.approvalId}` })
        .pipe(
          Effect.as<Outcome>({ _tag: "Applied" }),
          Effect.catchTag("SubjectChanged", () => Effect.succeed<Outcome>({ _tag: "Changed" })),
          Effect.catchTag("ChangeRefused", ({ reason }) => Effect.succeed<Outcome>({ _tag: "Refused", reason })),
        );
      yield* settle(outcome);
    });
  }),
);
