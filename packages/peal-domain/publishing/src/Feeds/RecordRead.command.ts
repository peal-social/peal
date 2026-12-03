import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Entry, ItemReason, ReadFailure } from "./Entry.ts";
import { FeedId } from "./Feed.id.ts";
import { Answer } from "./Reader.external.ts";
import { FeedStopped } from "./StopFeed.command.ts";

/**
 * A read gave the feed (or told nothing changed: `validators` null, the old
 * ones kept): no longer failing, read again at `nextReadAt`.
 */
export class FeedRead extends Domain.Event("FeedRead", {
  read: Schema.Int,
  title: Schema.NullOr(Schema.String),
  validators: Schema.NullOr(
    Schema.Struct({
      etag: Schema.NullOr(Schema.String),
      lastModified: Schema.NullOr(Schema.String),
    }),
  ),
  nextReadAt: Schema.DateTimeUtc,
}) {}

/**
 * A read failed (`failure`, a code, never what the host said): the feed
 * fails since `failingSince`, and is read again at `nextReadAt`, or never
 * when it stops in the same step.
 */
export class FeedFailed extends Domain.Event("FeedFailed", {
  read: Schema.Int,
  failure: ReadFailure,
  failingSince: Schema.DateTimeUtc,
  nextReadAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * What a read's items become: `make`, the new ones, oldest first, each
 * made a post by the `Making` policy; `skipped`, the ones never made, with
 * why (held when the feed was added, moved or resumed; more than a read or
 * a day makes). Each digest is the feed's from then on, so no later read
 * makes it. The entries are what the feed says, the workspace's own, as a
 * post's text is.
 */
export class ItemsFound extends Domain.Event("ItemsFound", {
  make: Schema.Array(Entry),
  skipped: Schema.Array(Schema.Struct({ digest: Schema.String, reason: ItemReason })),
}) {}

/**
 * Record what the `read`-th read gave, as the `Fetching` policy read it. A
 * number other than the read under way records nothing, so a read
 * recorded twice counts once.
 */
export class RecordRead extends Domain.Command(
  "RecordRead",
  {
    input: { feedId: FeedId, read: Schema.Int, answer: Answer },
    events: [FeedRead, FeedFailed, ItemsFound, FeedStopped],
  },
  {
    description:
      "Records what a read of a feed gave: its new items, that nothing changed, or that it failed.",
  },
) {}
