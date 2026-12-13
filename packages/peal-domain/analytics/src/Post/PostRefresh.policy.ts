import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Announcements } from "../Announcements.ts";
import { Reader } from "../Reader.external.ts";
import { same } from "../Schedule.ts";
import { Snapshots } from "../Snapshots.ts";
import { claimOf, isMetered, Usage } from "../Usage.external.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { DropPost } from "./DropPost.rewrite.ts";
import { Post } from "./Post.aggregate.ts";
import { RecordRefresh, type RefreshResult } from "./RecordRefresh.command.ts";
import { PostRefreshDue } from "./RefreshPost.command.ts";

/**
 * Whenever a post's refresh is due, read it and record how the turn ended:
 *
 * 1. A post of an erased workspace the erasure missed is removed instead.
 * 2. On a platform that bills reads, claim the read first; refused, the
 *    turn ends `paused` (the workspace does not read the platform) or
 *    `unpaid` (no room today), and nothing is asked of the platform.
 * 3. Read through the social account's gate (`Reader.post`).
 * 4. Record the turn (`RecordRefresh`), then save the metrics only if the
 *    post's reply says this turn counted and the post was not removed
 *    meanwhile: the store's own contract keeps nothing for a post erased.
 * 5. Give a fresh claim back when the platform returned nothing.
 *
 * At least once: a redelivered event reads again, records nothing new,
 * and saves the same snapshot; the claim, named after the day, counts once.
 */
export class PostRefresh extends Domain.Policy(
  "PostRefresh",
  { from: Post, on: [PostRefreshDue] },
  { description: "Reads a post whose refresh is due, records how it went and keeps its metrics." },
) {}

export const PostRefreshLive = PostRefresh.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const workspaces = yield* Workspace;
    const reader = yield* Reader;
    const usage = yield* Usage;
    const snapshots = yield* Snapshots;
    const announcements = yield* Effect.serviceOption(Announcements);

    return Effect.fn(function* ({ source, event }) {
      const targetId = source.id;
      const { workspaceId, socialAccountId, platform, platformPostId, due } = event;
      const record = (result: RefreshResult) =>
        posts.send(RecordRefresh.make({ targetId, due, result }));

      const workspace = yield* workspaces.get(workspaceId);
      if (workspace._tag === "Erased") {
        yield* snapshots.forgetPost(targetId);
        yield* posts
          .rewrite(source, DropPost.make(), { rewriteId: `drop:${targetId}` })
          .pipe(Effect.orDie);
        return;
      }

      const claim = isMetered(platform)
        ? claimOf(workspaceId, platform, "post", platformPostId, due)
        : null;
      let fresh = false;
      if (claim !== null) {
        const claimed = yield* usage.claim({ claim, workspaceId, kind: "post" }).pipe(
          Effect.map(({ fresh }) => ({ refused: null, fresh })),
          Effect.catchTags({
            ReadsOff: () => Effect.succeed({ refused: "paused" as const, fresh: false }),
            NoRoom: () => Effect.succeed({ refused: "unpaid" as const, fresh: false }),
          }),
        );
        if (claimed.refused !== null) {
          yield* record(claimed.refused);
          return;
        }
        fresh = claimed.fresh;
      }

      const found = yield* reader
        .post({ socialAccountId, workspaceId, platform, targetId, platformPostId })
        .pipe(
          Effect.map((found) => {
            switch (found._tag) {
              case "Counted":
                return { result: "counted" as const, metrics: found.metrics };
              case "Missing":
                return { result: "missing" as const, metrics: null };
              case "Failed":
                return { result: "failed" as const, metrics: null };
            }
          }),
          Effect.catchTags({
            PutOff: () => Effect.succeed({ result: "putOff" as const, metrics: null }),
            Unreadable: (e) => Effect.succeed({ result: e.reason, metrics: null }),
          }),
        );

      const { reply } = yield* record(found.result);
      if (found.metrics !== null && same(reply.refreshedAt, due) && !reply.removed) {
        yield* snapshots.savePost(targetId, due, found.metrics);
        if (Option.isSome(announcements)) {
          yield* announcements.value.synced({
            eventId: `analytics-synced:post:${targetId}:${DateTime.toEpochMillis(due)}`,
            workspaceId,
            kind: "post",
            socialAccountId,
            platform,
            targetId,
            syncedAt: due,
          });
        }
      }
      if (claim !== null && fresh && found.result !== "counted") {
        yield* usage.giveBack({ claim, workspaceId });
      }
    });
  }),
);
