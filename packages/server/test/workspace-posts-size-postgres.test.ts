import { describe, expect, it } from "@effect/vitest";
import { maxOpenPostsLength, maxWorkspacePostsLength } from "@peal/domain";
import { maxPostParts, maxPostTextLength } from "@peal/shared/PostText";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { WriterFence } from "../src/db/WriterFence.ts";
import {
  makePostgresSqlLayer,
  prunePostgresDomainRetentionOnce,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const VIEW = `Peal.WorkspacePostsView/${reviewWorkspaceId}`;
/** More than PostgreSQL may send the server in one message. */
const UNREADABLE = 65 * 1024 * 1024;

const PostList = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      parts: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String }))),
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

    return (yield* decodeJson(PostList, response.text)).posts;
  });

/** The list follows a command by itself, a moment later. */
const postsOnce = (server: Server, isReady: (posts: (typeof PostList.Type)["posts"]) => boolean) =>
  Effect.gen(function* () {
    let posts = yield* readPosts(server);
    for (let attempt = 0; !isReady(posts) && attempt < 200; attempt += 1) {
      yield* Effect.sleep("50 millis");
      posts = yield* readPosts(server);
    }
    expect(isReady(posts)).toBe(true);

    return posts;
  });

const inDatabase = (databaseUrl: string) =>
  Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1));

const rowsOfView = Effect.gen(function* () {
  const sql = yield* SqlClient;

  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ log: Schema.String, rows: Schema.Int }),
    execute: () => sql`
      SELECT split_part(key, ':', 1) AS log, count(*)::int AS rows
      FROM alchemy_domain_objects
      WHERE object = ${VIEW} AND split_part(key, ':', 1) IN ('entry', 'in')
      GROUP BY 1 ORDER BY 1
    `,
  })(undefined);
});

const schedule = (
  server: Server,
  { postId, scheduledAt }: { readonly postId: string; readonly scheduledAt: string },
) =>
  server.v1("SchedulePost", {
    input: {
      postId,
      revision: 0,
      scheduledAt,
      timeZone: "UTC",
      workspaceId: reviewWorkspaceId,
    },
    token: "owner_token",
  });

const partsOf = (count: number, character: string) =>
  Array.from({ length: count }, () => ({
    mediaIds: [],
    text: character.repeat(maxPostTextLength),
  }));

/** The most parts of the longest text one request can hold, in characters of three bytes each. */
const widePartCount = 9;
const wideParts = partsOf(widePartCount, "\u754c");
const widePostLength = widePartCount * maxPostTextLength;

const createWidePost = (server: Server, postId: string) =>
  server.v1("CreatePost", {
    input: {
      idempotencyKey: `idem_${postId}`,
      parts: wideParts,
      postId,
      targets: [{ platform: "linkedin", socialAccountId: "sa_li_1", targetId: `tgt_${postId}` }],
      workspaceId: reviewWorkspaceId,
    },
    token: "owner_token",
  });

describe.skipIf(postgresUrl.length === 0)("the posts of a workspace on PostgreSQL", () => {
  it.live(
    "are not copied for each change, and what they went through is never read to list them",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const start = makeReviewServer({ postgresUrl: databaseUrl });
        const lastTime = "2027-03-05T10:00:00.000Z";
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            expect((yield* server.createPost("post_1", { text: "Synthetic copy" })).status).toBe(
              200,
            );
            for (const day of ["01", "02", "03", "04", "05"]) {
              const scheduled = yield* schedule(server, {
                postId: "post_1",
                scheduledAt: `2027-03-${day}T10:00:00.000Z`,
              });
              expect(scheduled.status).toBe(200);
            }
            yield* postsOnce(server, ({ post_1 }) => post_1?.scheduledAt === lastTime);
          }),
        );

        // One creation and five times.
        const rows = yield* rowsOfView.pipe(inDatabase(databaseUrl));
        expect(rows).toEqual([{ log: "in", rows: 6 }]);

        // Logs too large to load, as earlier versions left them.
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          for (const [object, key] of [
            [VIEW, "entry:000000000001"],
            [VIEW, "in:000000000099"],
            ["Peal.PostAggregate/post_1", "event:000000000099"],
          ] as const) {
            yield* sql`
              INSERT INTO alchemy_domain_objects (object, key, value, at)
              VALUES (${object}, ${key}, repeat('x', ${UNREADABLE}::int), 1)
            `;
          }
        }).pipe(inDatabase(databaseUrl));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const posts = yield* readPosts(server);
            expect(posts["post_1"]?.scheduledAt).toBe(lastTime);
            const again = yield* schedule(server, {
              postId: "post_1",
              scheduledAt: "2027-04-01T10:00:00.000Z",
            });
            expect(again.status).toBe(200);
          }),
        );

        // Nothing reads the copies of earlier versions, so they go. The rest stays.
        const pruned = yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          const fence = yield* WriterFence;

          return yield* prunePostgresDomainRetentionOnce(sql, fence);
        }).pipe(Effect.provide(makePostgresWriterLayer(Redacted.make(databaseUrl), 1)));
        expect(pruned.viewEntriesPruned).toBe(1);
        const kept = yield* rowsOfView.pipe(inDatabase(databaseUrl));
        expect(kept.map(({ log }) => log)).toEqual(["in"]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "can still be read after a restart when they fill the list, and no more are taken",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const start = makeReviewServer({ postgresUrl: databaseUrl });
        const openCount = Math.floor(maxOpenPostsLength / widePostLength);
        const listedCount = Math.floor(maxWorkspacePostsLength / widePostLength);
        const open = Array.from({ length: openCount }, (_, index) => `post_${String(index + 1)}`);
        const finished = Array.from(
          { length: listedCount + 1 - openCount },
          (_, index) => `post_old_${String(index + 1)}`,
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            for (const postId of finished) {
              expect((yield* createWidePost(server, postId)).status).toBe(200);
              const cancelled = yield* server.v1("CancelPost", {
                input: {
                  postId,
                  workspaceId: reviewWorkspaceId,
                },
                token: "owner_token",
              });
              expect(cancelled.status).toBe(200);
            }
            for (const postId of open) {
              expect((yield* createWidePost(server, postId)).status).toBe(200);
              yield* postsOnce(server, (posts) => posts[postId] !== undefined);
            }

            const refused = yield* createWidePost(server, "post_new");
            expect(refused.status).toBe(409);
            expect(refused.text).toContain("WorkspacePostsFull");
            const other = yield* server.v1("UpdatePost", {
              input: {
                parts: partsOf(maxPostParts, "a"),
                postId: "post_1",
                targets: [{ platform: "linkedin", socialAccountId: "sa_li_1", targetId: "tgt_1" }],
                workspaceId: reviewWorkspaceId,
              },
              token: "agent_token",
            });
            expect(other.text).toContain("WorkspacePostsFull");
            // Someone who may not write here is not told how much the workspace holds.
            const outsider = yield* server.v1("CreatePost", {
              input: {
                idempotencyKey: "idem_outsider",
                parts: wideParts,
                postId: "post_outsider",
                targets: [{ platform: "linkedin", socialAccountId: "sa_li_1", targetId: "tgt_1" }],
                workspaceId: reviewWorkspaceId,
              },
              token: "person_token",
            });
            expect(outsider.status).not.toBe(200);
            expect(outsider.text).not.toContain("WorkspacePostsFull");
          }),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const posts = yield* readPosts(server);
            expect(Object.keys(posts).toSorted()).toEqual([...open, ...finished].toSorted());
            expect(posts[`post_${String(openCount)}`]?.parts).toHaveLength(widePartCount);
            // The oldest finished post made room with its text.
            expect(posts["post_old_1"]?.parts).toBeUndefined();

            // Cancelling a post gives its room back.
            const cancelled = yield* server.v1("CancelPost", {
              input: {
                postId: "post_1",
                workspaceId: reviewWorkspaceId,
              },
              token: "owner_token",
            });
            expect(cancelled.status).toBe(200);
            yield* postsOnce(server, ({ post_1 }) => post_1?.status === "cancelled");
            expect((yield* createWidePost(server, "post_new")).status).toBe(200);
          }),
        );
      }).pipe(Effect.scoped),
    120_000,
  );
});
