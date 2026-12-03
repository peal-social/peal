import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

// From packages/peal-server/src/engagement/domain/message-box.ts on main.

/**
 * A social account's direct messages as the inbox reads them: `Off` until
 * a member turns them on, in person; then `On`, in that workspace, read on
 * a schedule (`nextReadAt`), never before a hold the platform put on the
 * social account (`notBefore`), faster while messages came in the last day
 * (`lastMessageAt`).
 */
export const Mailbox = Schema.Union([
  Schema.TaggedStruct("Off", {}),
  Schema.TaggedStruct("On", {
    workspaceId: WorkspaceId,
    turnedOnBy: UserId,
    nextReadAt: Schema.DateTimeUtc,
    notBefore: Schema.NullOr(Schema.DateTimeUtc),
    lastMessageAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
]);
export type Mailbox = typeof Mailbox.Type;

/** How long a read the platform put off waits, at least. */
export const messagesPutOffFor = Duration.minutes(30);

/** How long a conversation, its messages and the messages sent in it are kept after the last of them. */
export const conversationsKeptForDays = 30;

/** How often a social account's messages are read: every 20 minutes while one came in the last day, hourly otherwise. */
export const mailboxIntervalOf = (
  lastMessageAt: DateTime.Utc | null,
  now: DateTime.Utc,
): Duration.Duration =>
  lastMessageAt !== null &&
  DateTime.toEpochMillis(now) - DateTime.toEpochMillis(lastMessageAt) <
    Duration.toMillis(Duration.days(1))
    ? Duration.minutes(20)
    : Duration.hours(1);

/** The later of two instants. */
export const later = (a: DateTime.Utc, b: DateTime.Utc): DateTime.Utc =>
  DateTime.toEpochMillis(a) >= DateTime.toEpochMillis(b) ? a : b;
