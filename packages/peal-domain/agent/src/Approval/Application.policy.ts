import * as Domain from "@alchemy.run/domain";
import type { Options } from "@alchemy.run/domain/Policy";
import * as Effect from "effect/Effect";
import { Conversation } from "../Conversation/Conversation.aggregate.ts";
import { ChangeApproved } from "./ApproveChange.command.ts";
import type { Outcome } from "./Change.ts";
import { Changes } from "./Changes.external.ts";
import { ConfirmChange } from "./ConfirmChange.command.ts";
import { SettleApproval } from "./SettleApproval.command.ts";

/**
 * Whenever the person approves a change, make it, as them and with their
 * permissions then, only if what it acts on still shows exactly as they
 * saw it; then record how it ended. The check is recorded before the
 * change is made (`ConfirmChange`, with the version it read), and the
 * change is made under the approval's id: a redelivered event does not
 * check again a post its first run moved, it makes the change again under
 * that id, which makes it once, and records it made.
 */
export class Application extends Domain.Policy(
  "Application",
  { from: Conversation, on: [ChangeApproved] },
  {
    description:
      "Makes a change its person approved, if it still reads as they saw it, and records how it ended.",
  },
) {}

/** The policy's handler, run as `options` say (a story reruns a run that stopped, as the platform redelivers it). */
export const applicationLive = (options?: Options) =>
  Application.toLayer(
    Effect.gen(function* () {
      const conversations = yield* Conversation;
      const changes = yield* Changes;

      return Effect.fn(function* ({ source, event }) {
        const conversation = yield* conversations.get(source);
        const approval =
          conversation._tag === "Open" ? conversation.approvals[event.approvalId] : undefined;
        if (conversation._tag !== "Open" || approval === undefined) return;
        const settle = (outcome: Outcome) =>
          conversations
            .send(
              SettleApproval.make({
                conversationId: source.id,
                approvalId: event.approvalId,
                outcome,
              }),
              {
                commandId: `settle:${event.approvalId}`,
              },
            )
            // An earlier run settled this approval: its outcome stands.
            .pipe(Effect.catchTag("CommandIdReused", () => Effect.void));
        let version = approval.confirmed;
        if (version === undefined) {
          const shown = yield* changes
            .show({
              workspaceId: conversation.workspaceId,
              userId: conversation.userId,
              change: approval.change,
            })
            .pipe(Effect.option);
          if (shown._tag === "None" || shown.value.digest !== event.digest) {
            yield* settle({ _tag: "Changed" });
            return;
          }
          const read = shown.value.version;
          version = yield* conversations
            .send(
              ConfirmChange.make({
                conversationId: source.id,
                approvalId: event.approvalId,
                version: read,
              }),
              {
                commandId: `confirm:${event.approvalId}`,
              },
            )
            .pipe(
              Effect.as(read),
              // An earlier run confirmed this approval at the version it read: that version stands, never this run's.
              Effect.catchTag("CommandIdReused", () =>
                conversations.get(source).pipe(
                  Effect.flatMap((again) => {
                    const confirmed =
                      again._tag === "Open"
                        ? again.approvals[event.approvalId]?.confirmed
                        : undefined;
                    return confirmed === undefined
                      ? Effect.die("a reused confirmation with no version recorded")
                      : Effect.succeed(confirmed);
                  }),
                ),
              ),
            );
        }
        const outcome = yield* changes
          .apply({
            change: approval.change,
            actor: event.approvedBy,
            digest: event.digest,
            version,
            commandId: `approval:${event.approvalId}`,
          })
          .pipe(
            Effect.as<Outcome>({ _tag: "Applied" }),
            Effect.catchTags({
              SubjectChanged: () => Effect.succeed<Outcome>({ _tag: "Changed" }),
              ChangeRefused: ({ reason }) => Effect.succeed<Outcome>({ _tag: "Refused", reason }),
            }),
          );
        yield* settle(outcome);
      });
    }),
    options,
  );

export const ApplicationLive = applicationLive();
