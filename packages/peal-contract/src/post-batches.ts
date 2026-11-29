import { Schema } from "effect";

import { ChannelSetNotFound } from "./channel-set-not-found.ts";
import { DuplicatePost } from "./duplicate-post.ts";
import { Forbidden } from "./forbidden.ts";
import { IdempotencyKeyReused } from "./idempotency-key-reused.ts";
import { InvalidTimeZone } from "./invalid-time-zone.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { PostContentInvalid } from "./post-content-invalid.ts";
import { PostNotFound } from "./post-not-found.ts";
import { QueueHasNoRoom } from "./queue-has-no-room.ts";
import { QueueNotFound } from "./queue-not-found.ts";
import { ScheduleInPast } from "./schedule-in-past.ts";
import { SignatureNotFound } from "./signature-not-found.ts";
import { UnknownChannels } from "./unknown-channels.ts";
import { UnknownMedia } from "./unknown-media.ts";
import { UnknownTags } from "./unknown-tags.ts";

/** The most posts one bulk request makes. */
export const maxBulkPosts = 50;

/** The most rows one CSV import takes, its first line apart. */
export const maxImportRows = 100;

/** The longest CSV file an import takes, in characters. */
export const maxImportLength = 1_000_000;

export const PostRefusalSchema = Schema.Union([
  PostContentInvalid,
  UnknownChannels,
  UnknownMedia,
  ScheduleInPast,
  InvalidTimeZone,
  PlanLimitReached,
  IdempotencyKeyReused,
  PostNotFound,
  DuplicatePost,
  Forbidden,
  UnknownTags,
  ChannelSetNotFound,
  SignatureNotFound,
  QueueNotFound,
  QueueHasNoRoom,
]).annotate({
  description:
    "Why one post of several was not made: the error `posts.create` would have answered for it alone, with the same fields. `Forbidden` is a post that needs a permission the others do not, such as media:read for one that shows media.",
  identifier: "PostRefusal",
});

export type PostRefusal = typeof PostRefusalSchema.Type;

/** The columns a CSV import reads. */
export const importColumns = [
  "text",
  "channels",
  "media",
  "at",
  "time_zone",
  "allow_duplicate",
  "idempotency_key",
] as const;

export const ImportColumnSchema = Schema.Literals(importColumns).annotate({
  description: "A column of a CSV import, as its first line names it.",
  identifier: "ImportColumn",
});

export type ImportColumn = typeof ImportColumnSchema.Type;

export const ImportCellProblemSchema = Schema.Struct({
  column: ImportColumnSchema.annotateKey({
    description: "The cell's column.",
  }),
  problem: Schema.Literals(["missing", "invalid"]).annotateKey({
    description:
      "`missing`: the row needs the cell, and it is empty. `invalid`: what it holds is not valid for its column.",
  }),
}).annotate({
  description: "A cell of a CSV row that cannot be read, and why.",
  identifier: "ImportCellProblem",
});

export type ImportCellProblem = typeof ImportCellProblemSchema.Type;
