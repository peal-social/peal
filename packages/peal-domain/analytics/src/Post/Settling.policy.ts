import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "./Post.aggregate.ts";
import { Settle } from "./Settle.compaction.ts";
import { PostSettled } from "./SettlePost.command.ts";

/**
 * Whenever a post settles, a day after it was last refreshed, compact it:
 * what stays of it for the rest of its retention is one event. A
 * redelivered event compacts what little came since, which changes
 * nothing.
 */
export class Settling extends Domain.Policy(
  "Settling",
  { from: Post, on: [PostSettled] },
  { description: "Compacts a post a day after it is no longer refreshed." },
) {}

export const SettlingLive = Settling.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    return Effect.fn(function* ({ source }) {
      yield* posts.compact(source, Settle).pipe(Effect.orDie);
    });
  }),
);
