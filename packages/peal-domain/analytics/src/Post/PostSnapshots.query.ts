import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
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
