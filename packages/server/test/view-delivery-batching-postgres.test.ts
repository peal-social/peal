import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const POSTS_VIEW = `Peal.WorkspacePostsView/${reviewWorkspaceId}`;

const PostListSchema = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      scheduledAt: Schema.NullOr(Schema.String),
      status: Schema.String,
    }),
  ),
});

type Server = Effect.Success<ReturnType<typeof makeReviewServer>>;

const readPosts = (server: Server) =>
  Effect.gen(function* () {
    const response = yield* server.request(
      `/v1/WorkspacePosts/${reviewWorkspaceId}`,
      undefined,
      "owner_token",
    );
    expect(response.status).toBe(200);

    return (yield* decodeJson(PostListSchema, response.text)).posts;
  });

const waitForPosts = (
  server: Server,
  predicate: (posts: (typeof PostListSchema.Type)["posts"]) => boolean,
) =>
  Effect.gen(function* () {
    let posts = yield* readPosts(server);
    for (let attempt = 0; !predicate(posts) && attempt < 200; attempt += 1) {
      yield* Effect.sleep("50 millis");
      posts = yield* readPosts(server);
    }
    expect(predicate(posts)).toBe(true);

    return posts;
  });

const inDatabase = (databaseUrl: string) =>
  Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1));

const viewLogSummary = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ key: Schema.String }),
    execute: () => sql`
      SELECT key FROM alchemy_domain_objects
      WHERE object = ${POSTS_VIEW} AND starts_with(key, 'in:')
      ORDER BY key
    `,
  })(undefined);
  const inSeqRow = yield* SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ value: Schema.String }),
    execute: () => sql`
      SELECT value FROM alchemy_domain_objects
      WHERE object = ${POSTS_VIEW} AND key = 'in-seq'
    `,
  })(undefined);

  return {
    inKeys: rows.map((row) => row.key),
    inSeq: inSeqRow._tag === "Some" ? Number(inSeqRow.value.value) : 0,
  };
});

const schedulePost = (server: Server, postId: string, day: number) =>
  server.v1("SchedulePost", "owner_token", {
    postId,
    revision: 0,
    scheduledAt: `2027-03-${String(day).padStart(2, "0")}T10:00:00.000Z`,
    timeZone: "UTC",
    workspaceId: reviewWorkspaceId,
  });

describe.skipIf(postgresUrl.length === 0)("coalesced view deliveries on PostgreSQL", () => {
  it.live(
    "preserves every event, contiguous in: rows, ordering, and identical state across restart",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const start = makeReviewServer({ postgresUrl: databaseUrl });
        const postIds = Array.from({ length: 24 }, (_, index) => `post_batch_${String(index)}`);

        const beforeRestart = yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            // Create 24 posts concurrently, then schedule all 24 concurrently and reschedule
            // one post sequentially multiple times to verify per-source ordering too.
            yield* Effect.forEach(
              postIds,
              (postId) =>
                Effect.gen(function* () {
                  const res = yield* server.createPost(postId, `Synthetic body for ${postId}`);
                  expect(res.status).toBe(200);
                }),
              { concurrency: 8, discard: true },
            );

            yield* Effect.forEach(
              postIds,
              (postId, index) =>
                Effect.gen(function* () {
                  const res = yield* schedulePost(server, postId, (index % 20) + 1);
                  expect(res.status).toBe(200);
                }),
              { concurrency: 8, discard: true },
            );

            // Sequential reschedules on post_batch_0 must finish at day 28.
            for (const day of [25, 26, 27, 28]) {
              const res = yield* schedulePost(server, "post_batch_0", day);
              expect(res.status).toBe(200);
            }

            return yield* waitForPosts(
              server,
              (posts) =>
                postIds.every((id) => posts[id]?.status === "scheduled") &&
                posts["post_batch_0"]?.scheduledAt === "2027-03-28T10:00:00.000Z",
            );
          }),
        );

        // 24 creates + 24 schedules + 4 reschedules = 52 contiguous `in:` rows.
        const log = yield* viewLogSummary.pipe(inDatabase(databaseUrl));
        const expectedKeys = Array.from(
          { length: 52 },
          (_, index) => `in:${String(index + 1).padStart(12, "0")}`,
        );
        expect(log.inSeq).toBe(52);
        expect(log.inKeys).toEqual(expectedKeys);

        // Fresh server restart over the same database must serve the exact same view state.
        const afterRestart = yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;

            return yield* readPosts(server);
          }),
        );

        expect(afterRestart).toEqual(beforeRestart);
      }).pipe(Effect.scoped),
    60_000,
  );
});
