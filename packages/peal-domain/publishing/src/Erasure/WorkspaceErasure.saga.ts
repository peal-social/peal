import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DropPost } from "../Post/DropPost.rewrite.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { PostIndex } from "../Post/PostIndex.ts";
import { hasCallInFlight } from "../Post/Target.ts";
import { DropThread } from "../Review/DropThread.rewrite.ts";
import { PostThreads } from "../Review/PostThreads.view.ts";
import { Thread } from "../Review/Thread.aggregate.ts";
import { Erasure } from "./Erasure.aggregate.ts";
import { EndErasure } from "./EraseWorkspace.command.ts";

/** How long a post whose call is in flight is left before it is looked at again. */
export const inFlightWait = Duration.seconds(30);

/**
 * Erases a deleted workspace's posts. `list` reads their ids from the
 * index, a page at a time; for each, `quiet/<post>/<n>` waits until no
 * call to a platform is in flight for it (one that went may have gone
 * live: it ends first, and is never cut short), then its review threads
 * and itself are removed (`DropThread`, `DropPost`), each waiting until
 * every view and the index have caught up. A post deleted while a round
 * waits makes that round stop at its next step. Ids only in the run.
 */
export class WorkspaceErasure extends Domain.Saga(
  "WorkspaceErasure",
  { key: WorkspaceId, input: {} },
  { description: "Erases a deleted workspace's posts and their review threads, each once no call is in flight." },
) {}

export const WorkspaceErasureLive = WorkspaceErasure.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const threads = yield* Thread;
    const erasures = yield* Erasure;
    const index = yield* PostIndex;
    const postThreads = yield* PostThreads;

    return Effect.fn(function* ({ key }) {
      const ids = yield* Activity.make({
        name: "list",
        success: Schema.Array(PostId),
        execute: Effect.gen(function* () {
          const found: Array<PostId> = [];
          let after = Option.none<{ readonly createdAt: number; readonly id: string }>();
          for (;;) {
            const page = yield* index.page(key, Option.none(), { after, take: 500 });
            for (const row of page.entries) found.push(row.postId);
            const last = page.entries.at(-1);
            if (page.entries.length < 500 || last === undefined) return found;
            after = Option.some({ createdAt: last.createdAt.epochMilliseconds, id: last.postId });
          }
        }),
      });

      for (const postId of ids) {
        for (let n = 1; ; n += 1) {
          const quiet = yield* Activity.make({
            name: `quiet/${postId}/${n}`,
            success: Schema.Boolean,
            execute: Effect.map(posts.get(postId), (s) => s._tag !== "Created" || !s.targets.some(hasCallInFlight)),
          });
          if (quiet) break;
          yield* DurableClock.sleep({ name: `in-flight/${postId}/${n}`, duration: inFlightWait, inMemoryThreshold: Duration.zero });
        }
        const ofPost = yield* Activity.make({
          name: `threads/${postId}`,
          success: Schema.Array(Schema.String),
          execute: Effect.map(postThreads.get(postId).pipe(Effect.orDie), (view) =>
            Option.match(view, { onNone: () => [], onSome: (v) => v.threads }),
          ),
        });
        for (const threadId of ofPost) {
          yield* Activity.make({
            name: `drop-thread/${threadId}`,
            execute: threads
              .rewrite(threadId as never, new DropThread())
              .pipe(Effect.flatMap(threads.rewritten), Effect.orDie),
          });
        }
        yield* Activity.make({
          name: `drop/${postId}`,
          execute: posts.rewrite(postId, new DropPost()).pipe(Effect.flatMap(posts.rewritten), Effect.orDie),
        });
      }

      yield* Activity.make({
        name: "erased",
        execute: erasures.send(new EndErasure({ workspaceId: key }), { commandId: `erased:${key}` }).pipe(Effect.orDie),
      });
    });
  }),
);
