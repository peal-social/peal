import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { ItemReason } from "./Entry.ts";
import { ItemKey } from "./Item.id.ts";

/**
 * How long a claim stands: a run that finds a younger one makes the post
 * again under its command id, and is answered the first post; an older one
 * is abandoned, never tried again.
 */
export const claimLifetime = Duration.hours(23);

/** A run is making the item's post. */
export class ItemClaimed extends Domain.Event("ItemClaimed", {}) {}

/** The item's making was never confirmed within `claimLifetime`: it is not tried again. */
export class ItemAbandoned extends Domain.Event("ItemAbandoned", {}) {}

/** What became of the item: a post made, a draft held back instead, or nothing (`skipped`), with why. */
export class ItemRecorded extends Domain.Event("ItemRecorded", {
  outcome: Schema.Literals(["made", "heldBack", "skipped"]),
  reason: Schema.NullOr(ItemReason),
  postId: Schema.NullOr(PostId),
}) {}

/** Record what became of an item. One recorded already stays as it was. */
export class RecordItem extends Domain.Command(
  "RecordItem",
  {
    input: {
      itemKey: ItemKey,
      outcome: Schema.Literals(["made", "heldBack", "skipped"]),
      reason: Schema.NullOr(ItemReason),
      postId: Schema.NullOr(PostId),
    },
    events: [ItemRecorded],
  },
  {
    description:
      "Records what became of a feed's item: a post made, a draft held back instead, or nothing.",
  },
) {}

export const ItemState = Schema.Union([
  Schema.TaggedStruct("Unseen", {}),
  Schema.TaggedStruct("Claimed", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Done", {
    outcome: Schema.Literals(["made", "heldBack", "skipped", "abandoned"]),
    reason: Schema.NullOr(ItemReason),
    postId: Schema.NullOr(PostId),
  }),
]);
export type ItemState = typeof ItemState.Type;

/**
 * One item of one feed, keyed by the feed and the item's digest: the value
 * made into a post once. Whoever runs the feed claims it first, so a post
 * is made from it once, whatever run makes it, and a claim left by a run
 * that stopped is made again under the same command id, or abandoned.
 */
export class Item extends Domain.Aggregate(
  "Item",
  {
    id: ItemKey,
    state: ItemState,
    initial: { _tag: "Unseen" },
    // Claimed with its feed (`ClaimingItem`).
    events: [ItemClaimed, ItemAbandoned],
    commands: [RecordItem],
    keyOf: (command) => command.itemKey,
    decide: {
      RecordItem: (s, cmd) =>
        s._tag === "Done"
          ? []
          : [ItemRecorded.make({ outcome: cmd.outcome, reason: cmd.reason, postId: cmd.postId })],
    },
    evolve: {
      ItemClaimed: (_, __, { at }) => ({ _tag: "Claimed" as const, at }),
      ItemAbandoned: () => ({
        _tag: "Done" as const,
        outcome: "abandoned" as const,
        reason: null,
        postId: null,
      }),
      ItemRecorded: (_, e) => ({
        _tag: "Done" as const,
        outcome: e.outcome,
        reason: e.reason,
        postId: e.postId,
      }),
    },
  },
  { description: "One item of a feed, and what became of it: made into a post once." },
) {}
