import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CommentId } from "../Comment/Comment.id.ts";
import { ThreadEnded } from "./ThreadEnded.event.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * What one read of a thread found, as the collector tells it:
 *
 * - `Read`: the comments it saw, by Peal's ids (`seen`), whether it was
 *   complete (the answer came whole and the platform gave all it has), and
 *   the platform's bound on keeping what it gave without reading it again
 *   (`refreshBy`: YouTube's 29 days, LinkedIn's day; null where there is
 *   none). The comments themselves are already in the comments' store.
 * - `PutOff`: the platform was down or slowed the social account; nothing was read.
 * - `Missing`: the platform no longer has the post.
 * - `Unsupported`: this server does not read the platform.
 */
export const ReadResult = Schema.Union([
  Schema.TaggedStruct("Read", {
    complete: Schema.Boolean,
    seen: Schema.Array(CommentId),
    refreshBy: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.TaggedStruct("PutOff", {}),
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Unsupported", {}),
]);
export type ReadResult = typeof ReadResult.Type;

/**
 * A thread was read, completely or not, at the time of the event. `received`
 * are the comments it saw for the first time (ids only: what they say is
 * in the comments' store, never here); other models tell the workspace of
 * them. `refreshBy` is when what the platform gave must be read again or
 * forgotten: moved by a complete read only, set by an incomplete one only
 * where none was, so a comment an incomplete read missed is forgotten in
 * time.
 */
export class ThreadRead extends Domain.Event("ThreadRead", {
  complete: Schema.Boolean,
  received: Schema.Array(CommentId),
  nextReadAt: Schema.DateTimeUtc,
  refreshBy: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/** A read the platform put off: the thread is due again in half an hour, behind the others. */
export class ReadPutOff extends Domain.Event("ReadPutOff", { nextReadAt: Schema.DateTimeUtc }) {}

/**
 * Record what a read found. Sent by the server's comments sweep, after it
 * wrote what it read to the comments' store, with the command id
 * `read:<threadId>:<read's instant>`. Never refused: a thread that ended
 * meanwhile (its social account left, its post removed) records nothing, and the
 * reply says `kept: false`, so the collector takes back what that read
 * wrote (`CommentStore.retract`).
 */
export class RecordRead extends Domain.Command(
  "RecordRead",
  {
    input: { threadId: ThreadId, result: ReadResult },
    events: [ThreadRead, ReadPutOff, ThreadEnded],
    reply: { kept: Schema.Boolean },
  },
  { description: "Records what a read of a thread found, and when it is due again." },
) {}
