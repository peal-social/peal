import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readAnalytics } from "../Permissions.ts";
import { PostHistory, Snapshots } from "../Snapshots.ts";
import { PostLedger } from "./PostLedger.projection.ts";

/** The workspace tracks no such post. */
export class PostNotFound extends Domain.Rejection(
  "PostNotFound",
  { targetId: PostTargetId },
  { httpApiStatus: 404, description: "The workspace tracks no such post." },
) {}

/** One post's metrics over time, as its workspace's members read them. */
export class PostSnapshots extends Domain.Query(
  "PostSnapshots",
  {
    input: { targetId: PostTargetId },
    success: PostHistory,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
  },
  {
    description:
      "One post on one account: where it lives, why it is no longer refreshed if it is not, its latest metrics and every snapshot, oldest first. A count the platform does not give is null, never zero. Needs analytics:read.",
  },
) {}

/** A member with analytics:read reads their own workspace's posts; any other post is not found. */
export const PostSnapshotsLive = PostSnapshots.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ targetId }) {
      const actor = yield* memberWith(readAnalytics);
      const found = yield* snapshots.post(actor.workspaceId, targetId);
      if (Option.isNone(found)) return yield* PostNotFound.make({ targetId });

      return found.value;
    });
  }),
);

/**
 * One post's metrics timeline, resolved by either its `targetId` or its
 * publishing `postId` (optionally narrowed by `socialAccountId`).
 */
export class PostTimeline extends Domain.Query(
  "PostTimeline",
  {
    input: {
      id: Schema.NonEmptyString,
      socialAccountId: SocialAccountId.pipe(Schema.NullOr, Schema.optional),
    },
    success: PostHistory,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
  },
  {
    description:
      "One tracked post's snapshot timeline, oldest first, looked up by target id or publishing post id (optionally narrowed by socialAccountId). Needs analytics:read.",
  },
) {}

/** A member with analytics:read reads their own workspace's post timelines; any other is not found. */
export const PostTimelineLive = PostTimeline.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ id, socialAccountId }) {
      const actor = yield* memberWith(readAnalytics);
      const targetId = PostTargetId.make(id);
      const byTarget = yield* snapshots.post(actor.workspaceId, targetId);
      if (Option.isSome(byTarget)) {
        if (
          socialAccountId === undefined ||
          socialAccountId === null ||
          byTarget.value.socialAccountId === socialAccountId
        ) {
          return byTarget.value;
        }
      }
      const byPost = yield* snapshots.postByPostId(
        actor.workspaceId,
        PostId.make(id),
        socialAccountId ?? null,
      );
      if (Option.isNone(byPost)) return yield* PostNotFound.make({ targetId });

      return byPost.value;
    });
  }),
);
