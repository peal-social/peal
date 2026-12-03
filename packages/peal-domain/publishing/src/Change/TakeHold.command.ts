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
  {
    httpApiStatus: 409,
    description: "The post is being deleted from a platform: it cannot be held.",
  },
) {}

/**
 * An edit of the post on a platform is under way: held now, the edit would
 * go out while a boost shows the post. It ends within minutes, so the
 * holder asks again later.
 */
export class EditUnderWay extends Domain.Rejection(
  "EditUnderWay",
  {},
  {
    httpApiStatus: 409,
    description: "The post is being edited on a platform: it cannot be held until the edit ends.",
  },
) {}

/**
 * Hold a post while something outside publishing shows it (a boost): no
 * change of it on a platform starts until every hold is let go. Taking a
 * hold the post already has does nothing. Refused while a deletion or an
 * edit of the post on a platform is under way, so no change asked before
 * the hold goes on under it. Internal: the ads model's policy sends it,
 * with the boost's id.
 */
export class TakeHold extends Domain.Command(
  "TakeHold",
  {
    input: { postId: PostId, holdId: Schema.String },
    events: [HoldTaken],
    rejects: [PostNotFound, RemovalUnderWay, EditUnderWay],
  },
  { description: "Holds a post while a boost shows it, so no change on a platform starts." },
) {}
