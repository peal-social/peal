import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CreatePost,
  ForgetOrganicPostMetrics,
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  SchedulePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService } from "../src/auth/AuthService.ts";
import { deleteWorkspaceDomainObjects } from "../src/runtime/DomainObjectOwnership.ts";
import {
  invalidatePostgresObjectCacheForWorkspace,
  makePostgresSqlLayer,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { isSnapshotDeltaKey, MAX_SNAPSHOT_DELTAS } from "../src/runtime/ViewSnapshotDelta.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const wsId = WorkspaceId.make("ws_delta_pg");
const POSTS_VIEW = `Peal.WorkspacePostsView/${wsId}`;
const ORGANIC_VIEW = `Peal.WorkspaceOrganicAnalyticsView/${wsId}`;

const ownerHeaders = Effect.gen(function* () {
  const auth = yield* AuthService;
  yield* auth.registerSession({
    role: "owner",
    secondFactor: true,
    token: "owner_delta_pg",
    userId: UserId.make("usr_delta_owner"),
    workspaceId: wsId,
  });

  return Headers.fromInput({ authorization: "Bearer owner_delta_pg" });
});

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("view-snapshot-delta-pg-test"),
);

const listViewKeys = (databaseUrl: string, objectName: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;

    return yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ key: Schema.String }),
      execute: () => sql`
        SELECT key FROM alchemy_domain_objects
        WHERE object = ${objectName}
        ORDER BY key
      `,
    })(undefined);
  }).pipe(
    Effect.map((rows) => rows.map((row) => row.key)),
    Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1)),
    Effect.scoped,
  );

const makeCreatePost = (id: string, body: string) =>
  new CreatePost({
    idempotencyKey: `idem_${id}`,
    parts: [{ mediaIds: [], text: body }],
    postId: PostId.make(id),
    targets: [
      {
        platform: "bluesky",
        socialAccountId: SocialAccountId.make("sa_bsky_1"),
        targetId: PostTargetId.make(`tgt_${id}`),
      },
    ],
    workspaceId: wsId,
  });

const makeSchedulePost = (id: string, dayOffset: number) =>
  new SchedulePost({
    postId: PostId.make(id),
    revision: 0,
    scheduledAt: DateTime.makeUnsafe(Date.UTC(2027, 3, 1, 10) + dayOffset * 3_600_000),
    timeZone: TimeZone.make("UTC"),
    workspaceId: wsId,
  });

const makeMetric = (externalId: string, views: number) =>
  new RecordOrganicPostMetrics({
    clicks: 1,
    comments: 2,
    externalPostId: externalId,
    impressions: 100,
    likes: 5,
    metricKey: PostMetricKey.make(`sa_bsky_1:${externalId}`),
    platform: "bluesky",
    postId: null,
    publishedAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 1)),
    saves: 0,
    shares: 0,
    socialAccountId: SocialAccountId.make("sa_bsky_1"),
    source: "native",
    syncedAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 25) + views * 1000),
    views,
    workspaceId: wsId,
  });

describe.skipIf(postgresUrl.length === 0)("view snapshot delta persistence on PostgreSQL", () => {
  it.live(
    "crosses compaction boundaries over 150+ updates, stops mid-delta-chain, and restarts to identical state",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtimeLayer = buildPostgresRuntime(databaseUrl);

        // Phase 1: write 20 posts, then 140 SchedulePost updates (crossing MAX_SNAPSHOT_DELTAS = 128).
        const liveState = yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const headers = yield* ownerHeaders;

          for (let idx = 0; idx < 20; idx += 1) {
            yield* peal.CreatePost(
              makeCreatePost(
                `post_${String(idx)}`,
                `Synthetic post copy ${String(idx)} `.repeat(12),
              ),
              { headers },
            );
          }
          for (let step = 0; step < 140; step += 1) {
            yield* peal.SchedulePost(makeSchedulePost(`post_${String(step % 20)}`, step + 1), {
              headers,
            });
          }
          // Strong final command ensures every prior event has settled into WorkspacePostsView.
          yield* peal.SchedulePost(makeSchedulePost("post_19", 999), {
            consistency: "strong",
            headers,
          });

          const view = yield* peal.WorkspacePosts.get(wsId, { headers });
          expect(view).not.toBeNull();

          return view;
        }).pipe(Effect.provide(runtimeLayer), Effect.scoped);

        // Verify Postgres actually holds snapshot + active mid-chain snapshot+NNNNNN rows (bounded <= 128).
        const keys = yield* listViewKeys(databaseUrl, POSTS_VIEW);
        expect(keys).toContain("snapshot");
        const deltaKeys = keys.filter(isSnapshotDeltaKey);
        expect(deltaKeys.length).toBeGreaterThan(0);
        expect(deltaKeys.length).toBeLessThanOrEqual(MAX_SNAPSHOT_DELTAS);

        // Phase 2: fresh runtime cold-loads from Postgres and reconstructs identical state.
        const reloadedState = yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const headers = yield* ownerHeaders;

          return yield* peal.WorkspacePosts.get(wsId, { headers });
        }).pipe(Effect.provide(runtimeLayer), Effect.scoped);

        expect(reloadedState).toEqual(liveState);
        expect(Object.keys(reloadedState?.posts ?? {})).toHaveLength(20);
        expect(reloadedState?.posts["post_19"]?.scheduledAt).toEqual(
          DateTime.makeUnsafe(Date.UTC(2027, 3, 1, 10) + 999 * 3_600_000),
        );

        // Phase 3: GDPR workspace erasure deletes snapshot AND all snapshot+* rows cleanly.
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          const deleted = yield* deleteWorkspaceDomainObjects(sql, wsId);
          expect(deleted.map((row) => row.object)).toContain(POSTS_VIEW);
          yield* invalidatePostgresObjectCacheForWorkspace(
            wsId,
            new Set(deleted.map((row) => row.object)),
          );
        }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1)), Effect.scoped);

        const keysAfterErasure = yield* listViewKeys(databaseUrl, POSTS_VIEW);
        expect(keysAfterErasure).toEqual([]);
      }).pipe(Effect.scoped),
    90_000,
  );

  it.live(
    "recovers exact committed state after SIGKILL (kill -9) mid-delta-chain and compacts on deletion",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const runtimeLayer = buildPostgresRuntime(databaseUrl);
        const serverDir = path.resolve(import.meta.dir, "..");

        // Spawn a real child Bun process that writes posts & mid-chain deltas, prints READY, then hangs.
        const childScript = `
          import { CreatePost, PealApi, SchedulePost } from "@peal/domain";
          import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
          import { TimeZone } from "@peal/shared/TimeZone";
          import * as DateTime from "effect/DateTime";
          import * as Effect from "effect/Effect";
          import * as Headers from "effect/http/Headers";
          import { AuthService } from "./src/auth/AuthService.ts";
          import { buildPostgresRuntime } from "./test/support/postgres-runtime.ts";

          const wsId = WorkspaceId.make("ws_delta_pg");
          const dbUrl = process.env.CRASH_TEST_DB_URL;
          await Effect.runPromise(
            Effect.gen(function* () {
              const auth = yield* AuthService;
              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: "crash_tok",
                userId: UserId.make("usr_crash"),
                workspaceId: wsId,
              });
              const headers = Headers.fromInput({ authorization: "Bearer crash_tok" });
              const peal = yield* PealApi.Client;
              for (let i = 0; i < 12; i += 1) {
                yield* peal.CreatePost(
                  new CreatePost({
                    idempotencyKey: "idem_crash_" + i,
                    parts: [{ mediaIds: [], text: ("Crash test post " + i + " ").repeat(12) }],
                    postId: PostId.make("crash_" + i),
                    targets: [{ platform: "bluesky", socialAccountId: SocialAccountId.make("sa_bsky_1"), targetId: PostTargetId.make("tgt_crash_" + i) }],
                    workspaceId: wsId,
                  }),
                  { consistency: "strong", headers, timeout: "30 seconds" },
                );
              }
              for (let i = 0; i < 8; i += 1) {
                yield* peal.SchedulePost(
                  new SchedulePost({
                    postId: PostId.make("crash_" + i),
                    revision: 0,
                    scheduledAt: DateTime.makeUnsafe(Date.UTC(2027, 5, i + 1, 10)),
                    timeZone: TimeZone.make("UTC"),
                    workspaceId: wsId,
                  }),
                  { consistency: "strong", headers, timeout: "30 seconds" },
                );
              }
              process.stdout.write("READY\\n");
              yield* Effect.never;
            }).pipe(Effect.provide(buildPostgresRuntime(dbUrl)), Effect.scoped),
          );
        `;

        yield* Effect.promise(async () => {
          const proc = Bun.spawn(["bun", "-e", childScript], {
            cwd: serverDir,
            env: { ...process.env, CRASH_TEST_DB_URL: databaseUrl },
            stderr: "pipe",
            stdout: "pipe",
          });
          const reader = proc.stdout.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!buffer.includes("READY")) {
            const chunk = await reader.read();
            if (chunk.done) {
              const errText = await new Response(proc.stderr).text();
              throw new Error(`Child exited before READY: ${errText}`);
            }
            buffer += decoder.decode(chunk.value);
          }
          // Hard crash the process mid-delta-chain with SIGKILL (kill -9).
          proc.kill("SIGKILL");
          await proc.exited;
        });

        // Confirm Postgres holds snapshot + delta rows left by the crashed process.
        const postCrashKeys = yield* listViewKeys(databaseUrl, POSTS_VIEW);
        expect(postCrashKeys).toContain("snapshot");
        expect(postCrashKeys.filter(isSnapshotDeltaKey).length).toBeGreaterThan(0);

        // Fresh runtime reconstructs every committed post and scheduled time, and handles deletion compaction.
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const headers = yield* ownerHeaders;
          const sysHeaders = yield* systemHeaders;

          const postsView = yield* peal.WorkspacePosts.get(wsId, { headers });
          expect(Object.keys(postsView?.posts ?? {})).toHaveLength(12);
          for (let idx = 0; idx < 8; idx += 1) {
            expect(postsView?.posts[`crash_${String(idx)}`]?.status).toBe("scheduled");
          }
          for (let idx = 8; idx < 12; idx += 1) {
            expect(postsView?.posts[`crash_${String(idx)}`]?.status).toBe("draft");
          }

          // Also verify removal compaction on WorkspaceOrganicAnalyticsView:
          for (let idx = 0; idx < 10; idx += 1) {
            yield* peal.RecordOrganicPostMetrics(makeMetric(`ext_post_${String(idx)}`, idx + 1), {
              consistency: "strong",
              headers: sysHeaders,
            });
          }
          // Ensure at least one active delta row exists before triggering ForgetOrganicPostMetrics
          // (in case the 10th insert itself just hit the geometric byte-budget compaction boundary).
          let keysBeforeForget = yield* listViewKeys(databaseUrl, ORGANIC_VIEW);
          for (
            let bump = 0;
            bump < 3 && keysBeforeForget.filter(isSnapshotDeltaKey).length === 0;
            bump += 1
          ) {
            yield* peal.RecordOrganicPostMetrics(makeMetric("ext_post_0", 99 + bump), {
              consistency: "strong",
              headers: sysHeaders,
            });
            keysBeforeForget = yield* listViewKeys(databaseUrl, ORGANIC_VIEW);
          }
          expect(keysBeforeForget.filter(isSnapshotDeltaKey).length).toBeGreaterThan(0);

          // Forgetting a post forces atomic compaction so deleted metrics disappear from ALL rows.
          yield* peal.ForgetOrganicPostMetrics(
            new ForgetOrganicPostMetrics({
              metricKey: PostMetricKey.make("sa_bsky_1:ext_post_0"),
              workspaceId: wsId,
            }),
            { consistency: "strong", headers: sysHeaders },
          );
          const keysAfterForget = yield* listViewKeys(databaseUrl, ORGANIC_VIEW);
          expect(keysAfterForget.filter(isSnapshotDeltaKey)).toEqual([]);

          const sql = yield* SqlClient;
          const leaking = yield* SqlSchema.findAll({
            Request: Schema.Void,
            Result: Schema.Struct({ key: Schema.String }),
            execute: () => sql`
              SELECT key FROM alchemy_domain_objects
              WHERE object = ${ORGANIC_VIEW}
                AND value LIKE '%"externalPostId":"ext_post_0"%'
            `,
          })(undefined);
          expect(leaking).toEqual([]);
        }).pipe(Effect.provide(runtimeLayer), Effect.scoped);
      }).pipe(Effect.scoped),
    90_000,
  );
});
