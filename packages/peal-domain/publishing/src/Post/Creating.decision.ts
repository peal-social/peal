import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { createPosts } from "../Permissions.ts";
import { draftViolations } from "../Rules/Check.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { Known } from "../Rules/Known.context.ts";
import { Saved, type SavedState } from "../Saved/Saved.aggregate.ts";
import { textsChanged, withDefaultSignatures } from "../Signature/Signing.ts";
import type { Content } from "./Content.ts";
import {
  CreatePost,
  DuplicateSocialAccount,
  PostCreated,
  PostExists,
  repeats,
} from "./CreatePost.command.ts";
import { originOf } from "./Origin.ts";
import { standingOf } from "./Placement.ts";
import { Post } from "./Post.aggregate.ts";
import type { Destination } from "./Target.ts";

/**
 * The content a new post is written with: signed with the workspace's
 * default signatures when asked, each social account's platform as the
 * social accounts model knows it (`Known`), as it is otherwise.
 */
export const signedIfAsked = Effect.fn(function* (
  content: Content,
  targets: ReadonlyArray<Destination>,
  saved: SavedState,
  asked: boolean | undefined,
) {
  if (asked !== true) return content;
  const known = yield* Known;
  return withDefaultSignatures(
    content,
    targets.map((target) => ({
      socialAccountId: target.socialAccountId,
      platform:
        known.socialAccounts.find((each) => each.socialAccountId === target.socialAccountId)
          ?.platform ?? null,
    })),
    saved,
  );
});

/** Whether a new post's links go out shortened: as it says, or as its workspace does by default (`Known`). */
export const shortensLinks = Effect.fn(function* (asked: boolean | undefined) {
  if (asked !== undefined) return asked;
  const known = yield* Known;
  return known.shortenLinks === true;
});

/**
 * Write a draft as one decision across the post and the workspace's saved
 * things, which hold the default signatures it is signed with when it asks
 * for them. A draft is checked only for what it says of itself (an
 * account's own text on an account it does not go to); the platforms'
 * rules wait for its time.
 */
export class Creating extends Domain.Decision(CreatePost, {
  reads: { post: Post, saved: Saved },
  keyOf: (cmd) => ({ post: cmd.postId, saved: cmd.workspaceId }),
  decide: Effect.fn(function* ({ post, saved }, cmd) {
    const actor = yield* memberWith(createPosts, cmd.workspaceId);
    if (post.state._tag !== "Absent") return yield* PostExists.make({ postId: cmd.postId });
    if (repeats(cmd.targets)) return yield* DuplicateSocialAccount.make();
    const content = yield* signedIfAsked(
      cmd.content,
      cmd.targets,
      saved.state,
      cmd.defaultSignatures,
    );
    const violations = draftViolations(content, cmd.targets);
    if (violations.length > 0) return yield* ContentRejected.make({ violations });
    const shortened = yield* shortensLinks(cmd.shortenLinks);
    const via = originOf(actor.via);
    return [
      post.record(
        PostCreated.make({
          workspaceId: cmd.workspaceId,
          authorId: actor.userId,
          content,
          targets: cmd.targets,
          ...(via === undefined ? {} : { via }),
          ...(shortened ? { shortenLinks: true } : {}),
          ...(textsChanged(cmd.content, content) ? { signed: true } : {}),
        }),
      ),
    ];
  }),
  reply: ({ post }, events) => ({
    ...standingOf(post),
    signed: events.some((event) => event._tag === "PostCreated" && event.signed === true),
  }),
}) {}
