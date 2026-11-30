import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "./Post.aggregate.ts";
import { PostBroughtForward } from "./PostBroughtForward.event.ts";

/**
 * Replaces a post's history with one event carrying its state, once it is
 * no longer refreshed: a post is kept up to two years after its 30 days of
 * turns, and its 150-odd events would be kept with it.
 */
export class Settle extends Domain.Compaction(
  "Settle",
  { of: Post, rollup: (post) => [new PostBroughtForward({ state: post })] },
  { description: "Replaces an untracked post's history with its state." },
) {}

/**
 * The replaced events are let go: they hold ids and due times only, and
 * the metrics they led to are in the `Snapshots` store.
 */
export const SettleLive = Settle.toLayer(Effect.succeed(() => Effect.void));
