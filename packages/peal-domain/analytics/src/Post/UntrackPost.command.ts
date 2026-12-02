import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/**
 * Why a post is no longer refreshed. Its metrics read until then are kept,
 * and reported, until its retention ends.
 *
 * - `window`: it is 30 days old and its metrics move no more, or its
 *   refreshes were put off a day past that.
 * - `disconnected`: its social account left the workspace.
 * - `unsupported`: Peal reads no metrics on its platform or social account.
 * - `removed`: it is gone from its platform: Peal deleted it at a
 *   member's request, or three refreshes in a row found the platform no longer shows it.
 *   A removed post is never tracked again.
 */
export const UntrackReason = Schema.Literals(["window", "disconnected", "unsupported", "removed"]);
export type UntrackReason = typeof UntrackReason.Type;

/** The post is no longer refreshed, for `reason`. */
export class PostUntracked extends Domain.Event("PostUntracked", { reason: UntrackReason }) {}

/**
 * Peal deleted the post from its platform before analytics tracked it
 * (publishing tells the removal and the post going live through separate
 * policies, in no order): it is never tracked.
 */
export class PostRemoved extends Domain.Event("PostRemoved", {}) {}

/**
 * Stop tracking a post Peal deleted from its platform. The server sends it
 * when publishing settles the removal, with the command id
 * `removed:<targetId>`. A refresh that finishes after it keeps nothing. A
 * post not tracked yet is recorded removed, so a late `TrackPost` finds it
 * and records nothing.
 */
export class UntrackPost extends Domain.Command(
  "UntrackPost",
  {
    input: { targetId: PostTargetId },
    events: [PostUntracked, PostRemoved],
  },
  { description: "Stops tracking a post Peal deleted from its platform; its metrics stay." },
) {}
