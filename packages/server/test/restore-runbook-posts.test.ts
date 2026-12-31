import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";
import { copyDatabase, ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { WriterFenceClaimed } from "./support/postgres-writer.ts";

const readGuide = (file: string) =>
  readFileSync(path.join(import.meta.dir, "../..", file), "utf-8");

const between = (
  text: string,
  { end, start }: { readonly end: string; readonly start: string },
): string => {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  if (from === -1 || to === -1) {
    throw new Error(`No block between "${start}" and "${end}"`);
  }

  return text.slice(from + start.length, to);
};

const runbook = readGuide("stacks/runbooks/restore-database.md");
const selfHosting = readGuide("site/src/content/docs/self-hosting/operate.mdx");

const stoppedAt = "2030-05-10T08:00:00.000Z";
const planned = "2030-05-11T10:00:00.000Z";
const movedTo = "2030-05-20T10:00:00.000Z";

const waitingPosts = between(runbook, { end: "\nSQL", start: "cat > posts.sql <<'SQL'\n" }).replace(
  "<peal-stopped-at-utc>",
  stoppedAt,
);

const holdPosts = between(runbook, { end: "\nSQL", start: "cat > hold.sql <<'SQL'\n" });
const holdSelfHostedPosts = `ALTER TABLE peal_scheduled_jobs${between(selfHosting, { end: "\nSQL", start: "ALTER TABLE peal_scheduled_jobs" })}`;

const start = (databaseUrl: string) =>
  makeReviewServer({ postgresUrl: databaseUrl, storedJobs: true });
type Server = Effect.Success<ReturnType<typeof start>>;

const inDatabase = (databaseUrl: string) =>
  Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1));

const runStatement = (statement: string) =>
  Effect.flatMap(SqlClient, (sql) => sql.unsafe(statement));

const runScript = (script: string) =>
  Effect.forEach(script.split(/;\n/u), runStatement, { concurrency: 1, discard: true });

const printStatements = Effect.map(
  runStatement(waitingPosts),
  Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ format: Schema.String }))),
);

const decodeJobs = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ run_at_ms: Schema.Finite, status: Schema.String, target_ref: Schema.String }),
  ),
);

const readJobs = Effect.map(
  runStatement(
    "SELECT target_ref, (extract(epoch FROM run_at) * 1000)::float8 AS run_at_ms, status FROM peal_scheduled_jobs WHERE kind = 'publishPost' ORDER BY target_ref",
  ),
  decodeJobs,
);

const send = (server: Server, command: string, input: { readonly [key: string]: Schema.Json }) =>
  Effect.gen(function* () {
    const response = yield* server.v1(command, {
      input: {
        ...input,
        workspaceId: reviewWorkspaceId,
      },
      token: "owner_token",
    });
    expect(response.status).toBe(200);
  });

const schedule = (server: Server, postId: string, revision: number, scheduledAt = planned) =>
  send(server, "SchedulePost", { postId, revision, scheduledAt, timeZone: "UTC" });

/** The jobs follow a command by themselves, a moment later. */
const jobsOnce = (databaseUrl: string, isReady: (jobs: ReturnType<typeof decodeJobs>) => boolean) =>
  Effect.gen(function* () {
    let jobs = yield* readJobs;
    for (let attempt = 0; !isReady(jobs) && attempt < 200; attempt += 1) {
      yield* Effect.sleep("50 millis");
      jobs = yield* readJobs;
    }
    expect(isReady(jobs)).toBe(true);
  }).pipe(inDatabase(databaseUrl));

/** Which posts Peal would send once all of them are due, and which it only settles. */
const startPeal = Effect.gen(function* () {
  yield* runStatement("UPDATE peal_scheduled_jobs SET run_at = now() - interval '1 minute'");
  const store = yield* OperationalStore;
  const settled = yield* store.reapExpiredFinalAttemptJobs("publishPost", { limit: 50 });
  const sent = yield* store.claimDueJobs("publishPost", { limit: 50 });
  yield* Effect.forEach(
    settled,
    (job) =>
      store.failJob({
        workspaceId: job.workspaceId,
        jobId: job.id,
        reason: "Not sent",
        retryAtMs: null,
        expectedAttempts: job.attempts,
      }),
    { concurrency: 1, discard: true },
  );
  const waiting = (yield* readJobs).filter((job) => job.status === "pending");

  return {
    sent: sent.map((job) => job.targetRef).toSorted(),
    settled: settled.map((job) => job.targetRef),
    waiting,
  };
}).pipe(Effect.provide(OperationalStorePostgres.pipe(Layer.provide(WriterFenceClaimed))));

describe.skipIf(postgresUrl.length === 0)("scheduled posts after a restore on PostgreSQL", () => {
  it.live(
    "go out only when nothing happened to them since the backup",
    () =>
      Effect.gen(function* () {
        const restored = yield* ownDatabase;
        const posts = [
          "post_cancelled",
          "post_edited",
          "post_in_review",
          "post_kept",
          "post_moved",
          "post_published_early",
          "post_sending",
        ];
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start(restored);
            for (const postId of [...posts, "post_overdue"]) {
              expect((yield* server.createPost(postId, { text: "Synthetic copy" })).status).toBe(
                200,
              );
              yield* schedule(
                server,
                postId,
                0,
                postId === "post_overdue" ? "2030-05-09T10:00:00.000Z" : planned,
              );
            }
            yield* jobsOnce(restored, (jobs) => jobs.length === posts.length + 1);
          }),
        );
        yield* runStatement(
          "UPDATE peal_scheduled_jobs SET status = 'running', attempts = 1, lease_expires_at = now(), next_run_at = now() WHERE target_ref = 'post_sending'",
        ).pipe(inDatabase(restored));

        const damaged = yield* copyDatabase(restored);
        const selfHosted = yield* copyDatabase(restored);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start(damaged);
            yield* send(server, "CancelPost", { postId: "post_cancelled" });
            yield* jobsOnce(damaged, (jobs) => jobs.length === posts.length);
            // Edited and planned again for the same time: only the content tells.
            expect((yield* server.updatePost("post_edited", "Corrected copy")).status).toBe(200);
            yield* jobsOnce(damaged, (jobs) => jobs.length === posts.length - 1);
            yield* schedule(server, "post_edited", 1);
            yield* schedule(server, "post_moved", 0, movedTo);
            // Its job stays, and Peal skips it because of the post's status.
            yield* send(server, "SubmitPostForReview", { postId: "post_in_review" });
            yield* jobsOnce(
              damaged,
              (jobs) =>
                jobs.length === posts.length &&
                jobs.some(
                  (job) => job.target_ref === "post_moved" && job.run_at_ms === Date.parse(movedTo),
                ),
            );
          }),
        );
        yield* runStatement(
          "UPDATE peal_scheduled_jobs SET status = 'completed', attempts = 1 WHERE target_ref = 'post_published_early'",
        ).pipe(inDatabase(damaged));

        const waitingBefore = yield* printStatements.pipe(inDatabase(damaged));
        const stillWaiting = new Set(waitingBefore.map((row) => row.format));
        const afterRestore = yield* Effect.gen(function* () {
          const statements = yield* printStatements;
          yield* runScript(holdPosts);
          const held = yield* readJobs;
          expect(held.filter((job) => job.status === "pending")).toEqual([]);
          for (const { format } of statements) {
            if (stillWaiting.has(format)) {
              yield* runStatement(format);
            }
          }

          return yield* startPeal;
        }).pipe(inDatabase(restored));

        expect(afterRestore).toEqual({
          sent: ["post_kept"],
          settled: ["post_sending"],
          waiting: [],
        });

        // A self-hosted server has nothing to compare with.
        const afterSelfHostedRestore = yield* Effect.andThen(
          runScript(holdSelfHostedPosts),
          startPeal,
        ).pipe(inDatabase(selfHosted));

        expect(afterSelfHostedRestore).toEqual({
          sent: [],
          settled: ["post_sending"],
          waiting: [],
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it("are held by the self-hosting guide before Peal starts", () => {
    const restore = selfHosting.slice(selfHosting.indexOf("## Restore"));

    expect(restore.indexOf("WHERE kind = 'publishPost'")).toBeGreaterThan(0);
    expect(restore.indexOf("WHERE kind = 'publishPost'")).toBeLessThan(
      restore.indexOf("start Peal with `docker compose up -d`"),
    );
  });
});
