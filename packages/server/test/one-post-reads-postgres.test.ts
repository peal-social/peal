import { Internals } from "@alchemy.run/domain/Model";
import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, EraseWorkspace, PealApi, WorkspacePosts } from "@peal/domain";
import { PostId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { AuthService } from "../src/auth/AuthService.ts";
import { CommittedDomain } from "../src/runtime/CommittedDomain.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { StoredPosts } from "../src/runtime/StoredPosts.ts";
import { BatchCreated, decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";
import { readUntil } from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";
import { postsOf } from "./support/publish-post.ts";

const PAST = "2026-01-05T10:00:00.000Z";

const Page = Schema.Struct({
  posts: Schema.Array(
    Schema.Struct({ postId: Schema.String, previewText: Schema.String, status: Schema.String }),
  ),
});

const Usage = Schema.Struct({ data: Schema.Struct({ postsPublishedThisMonth: Schema.Int }) });

describe.skipIf(postgresUrl.length === 0)("a request about one post on PostgreSQL", () => {
  it.live(
    "still answers after a restart, also about a post its full list had to drop or omit targets for",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const start = makeReviewServer({ postgresUrl: databaseUrl });
        const retry = (server: Effect.Success<typeof start>, postId: string) =>
          server.request(
            `/v1/posts/${postId}/targets/tgt_0/retry`,
            { body: null, headers: { "x-peal-workspace-id": reviewWorkspaceId } },
            "owner_token",
          );
        const usage = (server: Effect.Success<typeof start>) =>
          server.request("/v1/usage", undefined, "owner_token").pipe(
            Effect.flatMap(({ text }) => decodeJson(Usage, text)),
            Effect.map(({ data }) => data.postsPublishedThisMonth),
          );

        const { token } = yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const headers = yield* server.auth.internalSystemHeaders("one-post-reads-test");
            const posts = postsOf(server.peal, headers, reviewWorkspaceId);
            for (const [id, outcome] of [
              ["post_dropped", "published"],
              ["post_published", "published"],
              ["post_failed", "failed"],
            ] as const) {
              yield* posts.create(id);
              yield* posts.schedule(id, PAST);
              yield* posts.publish(id, [outcome]);
            }
            const publishedCount = yield* readUntil(usage(server), (count) => count === 2);
            expect(publishedCount).toBe(2);

            const batch = yield* server.createBatch(["post_dropped", "post_published"]);
            expect(batch.status).toBe(201);

            return yield* decodeJson(BatchCreated, batch.text);
          }),
        );

        // Simulate `fitWorkspacePosts` dropping `post_dropped` and a legacy `post_failed` summary missing `targets`.
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* sql`
            UPDATE alchemy_domain_objects
            SET value = ((value::jsonb #- '{state,posts,post_dropped}') #- '{state,posts,post_failed,targets}')::text
            WHERE object = ${`Peal.WorkspacePostsView/${reviewWorkspaceId}`} AND key = 'snapshot'
          `;
        }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1)));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            for (const id of ["post_dropped", "post_published"]) {
              const answer = yield* retry(server, id);
              expect(answer.status).toBe(409);
              expect(answer.text).toContain("TARGET_ALREADY_PUBLISHED");
            }
            // Even though the stored list summary lacks `targets`, the Post aggregate has the real target.
            const failedRetry = yield* retry(server, "post_failed");
            const unknownRetry = yield* retry(server, "post_unknown");
            expect(failedRetry.status).toBe(200);
            expect(unknownRetry.status).toBe(404);

            // The count and the review page say what the list says.
            const afterUsage = yield* usage(server);
            expect(afterUsage).toBe(1);
            const page = yield* server.request(`/api/public/review/${token}`);
            const decodedPage = yield* decodeJson(Page, page.text);
            expect(decodedPage.posts).toEqual([
              { postId: "post_dropped", previewText: "", status: "draft" },
              {
                postId: "post_published",
                previewText: "Synthetic copy of post_published",
                status: "published",
              },
            ]);
          }),
        );
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "finds nothing of an erased workspace, and everything of the others",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const committed = yield* CommittedDomain;
          const peal = yield* PealApi.Client;
          const stored = yield* StoredPosts;
          const headers = yield* auth.internalSystemHeaders("one-post-reads-test");
          const workspaces = ["ws_erased", "ws_kept"].map((id) => WorkspaceId.make(id));
          const read = Effect.forEach(
            workspaces,
            (workspaceId) =>
              Effect.gen(function* () {
                const id = `post_of_${workspaceId}`;
                const post = yield* committed.post(PostId.make(id));
                const listed = yield* stored.find(workspaceId, [id]);

                return `${post._tag} ${String(Object.keys(listed).length)}`;
              }),
            { concurrency: 1 },
          );
          for (const workspaceId of workspaces) {
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: workspaceId,
                ownerId: UserId.make("usr_owner"),
                slug: workspaceId.replace("_", "-"),
                timeZone: TimeZone.make("UTC"),
                workspaceId,
              }),
              { headers },
            );
            yield* postsOf(peal, headers, workspaceId).create(`post_of_${workspaceId}`);
          }
          const before = ["Existing 1", "Existing 1"];
          const foundBefore = yield* readUntil(read, (found) => found.join() === before.join());
          expect(foundBefore).toEqual(before);

          yield* peal.EraseWorkspace(
            new EraseWorkspace({ workspaceId: WorkspaceId.make("ws_erased") }),
            { headers },
          );
          const after = ["Absent 0", "Existing 1"];
          const foundAfter = yield* readUntil(read, (found) => found.join() === after.join());
          expect(foundAfter).toEqual(after);
        }).pipe(Effect.provide(Layer.fresh(buildPostgresRuntime(databaseUrl))));
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "reuses the memoized parsed snapshot across warm reads and invalidates it on write",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const { views } = yield* Internals;
          const peal = yield* PealApi.Client;
          const headers = yield* auth.internalSystemHeaders("one-post-reads-test");
          const workspaceId = WorkspaceId.make("ws_memo_check");
          const postsView = views.get(WorkspacePosts.viewName);
          if (postsView === undefined) {
            return yield* Effect.die("WorkspacePosts view missing");
          }

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Memo Check",
              ownerId: UserId.make("usr_owner"),
              slug: "memo-check",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers },
          );
          yield* postsOf(peal, headers, workspaceId).create("post_memo_1");
          yield* readUntil(
            postsView.read(workspaceId),
            ({ state }) =>
              Predicate.isReadonlyObject(state) && JSON.stringify(state).includes("post_memo_1"),
          );

          const first = yield* postsView.read(workspaceId);
          const second = yield* postsView.read(workspaceId);
          expect(second.state).toBe(first.state);
          const beforeJson = JSON.stringify(first.state);

          yield* postsOf(peal, headers, workspaceId).create("post_memo_2");
          const updated = yield* readUntil(
            postsView.read(workspaceId),
            ({ state }) => state !== first.state && JSON.stringify(state).includes("post_memo_2"),
          );
          expect(updated.state).not.toBe(first.state);
          expect(JSON.stringify(first.state)).toBe(beforeJson);
        }).pipe(Effect.provide(Layer.fresh(buildPostgresRuntime(databaseUrl))));
      }).pipe(Effect.scoped),
    30_000,
  );
});
