import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { SocialAccountGone } from "./ForgetSocialAccount.command.ts";
import { MailboxIndex } from "./MailboxIndex.ts";
import { MessagesTurnedOff } from "./MessagesTurnedOff.event.ts";
import { MessagesNudged } from "./NudgeMessages.command.ts";
import { MessagesRead, MessagesReadPutOff } from "./RecordMessagesRead.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { MessagesTurnedOn } from "./TurnOnMessages.command.ts";

/**
 * When each social account's messages are due, in the index the messages
 * sweep reads (a `Cluster.Cron` of the server, every minute, so a platform's
 * event is read within a minute). Writing a row again leaves it as the last
 * event says, so a replay converges.
 */
export class MailboxSchedule extends Domain.Projection(
  "MailboxSchedule",
  {
    from: [SocialAccount],
    key: SocialAccount,
    on: [
      MessagesTurnedOn,
      MessagesRead,
      MessagesReadPutOff,
      MessagesNudged,
      MessagesTurnedOff,
      SocialAccountGone,
    ],
  },
  { description: "When each social account's messages are next due, for the messages sweep." },
) {}

export const MailboxScheduleLive = MailboxSchedule.toLayer(
  Effect.gen(function* () {
    const index = yield* MailboxIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          switch (event._tag) {
            case "MessagesTurnedOn":
              yield* index.put({
                socialAccountId: key.id,
                workspaceId: event.workspaceId,
                platform: event.platform,
                since: envelope.at,
                nextReadAt: envelope.at,
              });
              break;
            case "MessagesRead":
            case "MessagesReadPutOff":
            case "MessagesNudged":
              yield* index.reschedule(key.id, event.nextReadAt);
              break;
            case "MessagesTurnedOff":
            case "SocialAccountGone":
              yield* index.remove(key.id);
              break;
          }
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch) if (after === undefined) yield* index.remove(key.id);
      }),
    };
  }),
);
