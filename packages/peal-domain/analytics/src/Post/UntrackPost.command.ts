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
 * - `removed`: Peal deleted it from its platform at a member's request.
 */
export const UntrackReason = Schema.Literals(["window", "disconnected", "unsupported", "removed"]);
export type UntrackReason = typeof UntrackReason.Type;

/** The post is no longer refreshed, for `reason`. */
export class PostUntracked extends Domain.Event("PostUntracked", { reason: UntrackReason }) {}

/**
 * Stop tracking a post Peal deleted from its platform. The server sends it
 * when publishing settles the removal, with the command id
 * `removed:<targetId>`. A refresh that finishes after it keeps nothing.
 */
export class UntrackPost extends Domain.Command(
  "UntrackPost",
  {
    input: { targetId: PostTargetId },
    events: [PostUntracked],
  },
  { description: "Stops tracking a post Peal deleted from its platform; its metrics stay." },
) {}
