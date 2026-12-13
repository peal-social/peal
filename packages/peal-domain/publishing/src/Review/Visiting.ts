import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import type { PostState } from "../Post/PostState.ts";
import { type Access, allows } from "./Access.ts";
import { CommentRejected } from "./AddComment.command.ts";
import { type LinkState, standingOf } from "./Link.aggregate.ts";
import { LinkId } from "./Link.id.ts";
import { LinkAccessDenied } from "./LinkAccessDenied.rejection.ts";
import { LinkClosed } from "./LinkClosed.rejection.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { visitorName } from "./PlainText.ts";
import { closureOf, reviewable } from "./Reviewable.ts";
import { Visitor } from "./Visitor.context.ts";
import { VisitorRefused } from "./VisitorRefused.rejection.ts";
import { limitOf, type WindowKey, windowOf } from "./VisitorWindow.aggregate.ts";

/**
 * What every visitor's write names: the link (its token's digest), its
 * post, the visitor's address digest and the ten minutes the write falls
 * in (both as `VisitorCheck` saw them, which the decision checks), and the
 * name the visitor gives.
 */
export const VisitorWrite = {
  linkId: LinkId,
  postId: PostId,
  addressDigest: Schema.String,
  window: Schema.String,
  name: Schema.String,
};

/**
 * Let a visitor's write through a link in, or say why not, in the order a
 * visitor can do something about: the link works and is the post's, the
 * post may still be reviewed, the link lets them do this, the name they
 * gave is one, the request is the one the server saw, and neither their
 * address's ten minutes nor the link's hour is full.
 */
export const admitted = Effect.fn(function* (
  link: LinkState,
  post: PostState,
  windows: ReadonlyArray<{ readonly id: WindowKey; readonly state: { readonly writes: number } }>,
  cmd: {
    readonly postId: PostId;
    readonly addressDigest: string;
    readonly window: string;
    readonly name: string;
  },
  now: DateTime.Utc,
  needed: Access,
) {
  const standing = standingOf(link, now);
  if (link._tag === "Absent" || link.postId !== cmd.postId) return yield* LinkNotFound.make();
  if (standing === "expired" || standing === "revoked")
    return yield* LinkClosed.make({ reason: standing });
  if (post._tag !== "Created") return yield* LinkClosed.make({ reason: "deleted" });
  if (!reviewable(post)) return yield* LinkClosed.make({ reason: closureOf(post) });
  if (!allows(link.access, needed)) return yield* LinkAccessDenied.make({ needed });
  const name = visitorName(cmd.name);
  if (name === undefined) return yield* CommentRejected.make({ problem: "name" });
  const visitor = yield* Visitor;
  if (visitor.addressDigest !== cmd.addressDigest || cmd.window !== windowOf(now)) {
    return yield* VisitorRefused.make({ reason: "unverified" });
  }
  if (windows.some((window) => window.state.writes >= limitOf(window.id))) {
    return yield* VisitorRefused.make({ reason: "tooManyRequests" });
  }

  return { link, post, name };
});
