import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";

/**
 * Something outside publishing shows the post, a boost of the ads model:
 * while one holds it, the post is neither deleted nor edited on its
 * platforms. `holdId` is the holder's own id, the boost's.
 */
export class HoldTaken extends Domain.Event("HoldTaken", { holdId: Schema.String }) {}

/** The post's deletion from a platform is under way: a boost would show a post about to go. */
export class RemovalUnderWay extends Domain.Rejection(
  "RemovalUnderWay",
  {},
  { httpApiStatus: 409, description: "The post is being deleted from a platform: it cannot be held." },
) {}

/**
 * Hold a post while something outside publishing shows it (a boost): no
 * change of it on a platform starts until every hold is let go. Taking a
 * hold the post already has does nothing. Refused while a deletion of the
 * post is under way. Internal: the ads model's policy sends it, with the
 * boost's id.
 */
export class TakeHold extends Domain.Command(
  "TakeHold",
  {
    input: { postId: PostId, holdId: Schema.String },
    events: [HoldTaken],
    rejects: [PostNotFound, RemovalUnderWay],
  },
  { description: "Holds a post while a boost shows it, so no change on a platform starts." },
) {}
