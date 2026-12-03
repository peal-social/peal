import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { MessagesTurnedOff } from "./MessagesTurnedOff.event.ts";

/**
 * What one read of a social account's messages found, as the messages sweep
 * tells it, once it wrote what it read to the conversations' store:
 *
 * - `Read`: the conversations in which others wrote something new since
 *   the account's messages were on (`received`, by Peal's ids: what they
 *   say is in the store, never here), and when the latest message of any
 *   of its conversations was sent (`lastMessageAt`).
 * - `PutOff`: the platform was down or slowed the social account; nothing
 *   was read, and nothing is read before `until` (half an hour at least).
 * - `Refused`: the platform, or Peal, refused the social account's sign-in
 *   (a token revoked, an account waiting for a reconnect); nothing was
 *   read. The next read waits half an hour, as a put-off one, but no hold
 *   is put on the social account: once a member connects it again, the
 *   platform's next event reads it at once.
 * - `Ungranted`: the social account's sign-in no longer grants its messages.
 */
export const MessagesResult = Schema.Union([
  Schema.TaggedStruct("Read", {
    received: Schema.Array(ConversationId),
    lastMessageAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.TaggedStruct("PutOff", { until: Schema.NullOr(Schema.DateTimeUtc) }),
  Schema.TaggedStruct("Refused", {}),
  Schema.TaggedStruct("Ungranted", {}),
]);
export type MessagesResult = typeof MessagesResult.Type;

/**
 * The social account's messages were read. `received` names the
 * conversations with new messages from others, which other models tell the
 * workspace of (`message.received`); `nextReadAt` is when they are due
 * again.
 */
export class MessagesRead extends Domain.Event("MessagesRead", {
  received: Schema.Array(ConversationId),
  lastMessageAt: Schema.NullOr(Schema.DateTimeUtc),
  nextReadAt: Schema.DateTimeUtc,
}) {}

/**
 * The read was put off: nothing is read before `notBefore`, not even on the
 * platform's events (the platform's hold; the read's own instant when there
 * is none, as after a refused sign-in).
 */
export class MessagesReadPutOff extends Domain.Event("MessagesReadPutOff", {
  nextReadAt: Schema.DateTimeUtc,
  notBefore: Schema.DateTimeUtc,
}) {}

/**
 * Record what a read of a social account's messages found. Sent by the
 * server's messages sweep, with the command id `messages:<socialAccountId>:<read's
 * instant>`. Never refused: messages turned off meanwhile record nothing,
 * and the reply says `kept: false`, so the sweep forgets what that read
 * wrote.
 */
export class RecordMessagesRead extends Domain.Command(
  "RecordMessagesRead",
  {
    input: { socialAccountId: SocialAccountId, result: MessagesResult },
    events: [MessagesRead, MessagesReadPutOff, MessagesTurnedOff],
    reply: { kept: Schema.Boolean },
  },
  {
    description:
      "Records what a read of a social account's messages found, and when they are due again.",
  },
) {}
