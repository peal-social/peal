import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, PealApi, RenameWorkspace } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import { AuthService } from "../src/auth/AuthService.ts";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import type { WriterFencedError } from "../src/db/WriterFence.ts";
import { makeWriterFenceLayer, WriterFence } from "../src/db/WriterFence.ts";
import { shortenAdChangeLists } from "../src/runtime/AdChangeLists.ts";
import { deleteWorkspaceDomainObjects } from "../src/runtime/DomainObjectOwnership.ts";
import { deleteKeysWhen, upsertRowsWhen } from "../src/runtime/ObjectRows.ts";
import {
  makePostgresSqlLayer,
  prunePostgresDomainRetentionOnce,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { runErasureOnce, runUserCleanupOnce } from "../src/workers/ErasureWorker.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";
import { runMediaDeletionOnce } from "../src/workers/MediaDeletionWorker.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runWebhookDeliveryOnce } from "../src/workers/WebhookDeliveryWorker.ts";
import { runWithdrawalEmailRetryOnce } from "../src/workers/WithdrawalEmailWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { countPending, readUntil, selectTexts } from "./support/domain-rows.ts";
import { withDuePost } from "./support/double-fire-operations.ts";
import { startDoubleFireServer } from "./support/double-fire-server.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const NEVER_POLLS: Duration.Input = "1 hour";

/** The claim and the job store of one server, and what its exit hook was told. */
const startServer = (databaseUrl: string, pollInterval: Duration.Input = NEVER_POLLS) =>
  Effect.gen(function* () {
    const fencedBy: WriterFencedError[] = [];
    const exited = yield* Deferred.make<void>();
    const context = yield* Layer.build(
      OperationalStorePostgres.pipe(
        Layer.provideMerge(
          makeWriterFenceLayer({
            onFenced: (error) => {
              fencedBy.push(error);

              return Effect.asVoid(Deferred.succeed(exited, undefined));
            },
            pollInterval,
          }),
        ),
        Layer.provideMerge(makePostgresSqlLayer(Redacted.make(databaseUrl), 10)),
      ),
    );

    return {
      exited: Deferred.await(exited),
      fence: Context.get(context, WriterFence),
      fencedBy,
      sql: Context.get(context, SqlClient),
      store: Context.get(context, OperationalStore),
    };
  });
type Server = Effect.Success<ReturnType<typeof startServer>>;

const storedRows = (databaseUrl: string) =>
  selectTexts(
    databaseUrl,
    "SELECT object || ' ' || key || ' ' || md5(value) || ' ' || COALESCE(at::text, '-') AS text FROM alchemy_domain_objects ORDER BY object, key",
  );

const storedJobs = (databaseUrl: string) =>
  selectTexts(
    databaseUrl,
    "SELECT id || ' ' || status || ' ' || attempts AS text FROM peal_scheduled_jobs ORDER BY id",
  );

const storedGeneration = (databaseUrl: string) =>
  selectTexts(databaseUrl, "SELECT generation::text AS text FROM peal_writer");

const enqueueDueJobs = ({ store }: Server, count: number) =>
  Effect.forEach(
    Array.from({ length: count }, (_, index) => `job_${String(index)}`),
    (id) =>
      store.enqueueJob({
        fingerprint: null,
        id,
        kind: "publishPost",
        maxAttempts: 3,
        payloadJson: "{}",
        runAtMs: 1_000,
        targetRef: id,
        workspaceId: "ws_fence",
      }),
    { concurrency: 1, discard: true },
  );

const createObjectsTable = ({ sql }: Server) => sql`
  CREATE TABLE IF NOT EXISTS alchemy_domain_objects (
    object TEXT COLLATE "C" NOT NULL,
    key TEXT COLLATE "C" NOT NULL,
    value TEXT NOT NULL,
    at BIGINT,
    PRIMARY KEY (object, key)
  )
`;

/** One statement that stores a row, `seconds` after it has started. */
const storeRowIn =
  ({ fence, sql }: Server, seconds: number) =>
  (key: string) =>
    fence.writeStatement(
      (isCurrent) => sql`
        INSERT INTO alchemy_domain_objects (object, key, value)
        SELECT 'o', ${key}::text, '1' FROM pg_sleep(${seconds}::float8) WHERE ${isCurrent}
      `,
    );

/** Every direct write to the domain objects, with a row that it changes when nothing stops it. */
const directWrites: readonly {
  /** False when the write leaves this row as it was. */
  readonly isVisible?: boolean;
  readonly name: string;
  readonly row: { readonly at: number | null; readonly key: string; readonly object: string };
  readonly value: string;
  readonly write: (server: Server) => Effect.Effect<unknown, unknown>;
}[] = [
  {
    name: "deleting an erased workspace",
    row: { at: 1, key: "meta", object: "Peal.QueueAggregate/ws_fence" },
    value: "{}",
    write: ({ fence, sql }) =>
      deleteWorkspaceDomainObjects(sql, { fence, workspaceId: "ws_fence" }),
  },
  {
    name: "deleting rows past their retention",
    row: { at: 1, key: "receipt:old", object: "Peal.QueueAggregate/ws_fence" },
    value: "{}",
    write: ({ fence, sql }) => prunePostgresDomainRetentionOnce(sql, fence),
  },
  {
    isVisible: false,
    name: "shortening a list of ad changes",
    row: { at: 1, key: "snapshot", object: "Peal.WorkspaceAdsView/ws_fence" },
    value: JSON.stringify({
      padding: "x".repeat(9 * 1024 * 1024),
      state: { accounts: {}, proposals: {} },
    }),
    write: ({ fence, sql }) => shortenAdChangeLists(sql, fence),
  },
  {
    name: "deleting rows of an object with one statement",
    row: { at: 1, key: "outbox:1", object: "Peal.QueueAggregate/ws_fence" },
    value: "{}",
    write: ({ fence, sql }) =>
      fence.writeStatement((isCurrent) =>
        deleteKeysWhen(sql, isCurrent, {
          keys: ["outbox:1"],
          object: "Peal.QueueAggregate/ws_fence",
        }),
      ),
  },
  {
    name: "storing rows of an object with one statement",
    row: { at: 1, key: "meta", object: "Peal.QueueAggregate/ws_fence" },
    value: '{"state":"new"}',
    write: ({ fence, sql }) =>
      fence.writeStatement((isCurrent) =>
        upsertRowsWhen(sql, isCurrent, {
          at: 2,
          entries: [
            ["meta", '{"state":"stale"}'],
            ["event:1", "{}"],
          ],
          object: "Peal.QueueAggregate/ws_fence",
        }),
      ),
  },
];

describe.skipIf(postgresUrl.length === 0)(
  "a PostgreSQL database that a second server claims",
  () => {
    for (const { isVisible = true, name, row, value, write } of directWrites) {
      it.live(`keeps the first server from ${name}`, () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const first = yield* startServer(databaseUrl);
          yield* createObjectsTable(first);
          yield* first.sql`INSERT INTO alchemy_domain_objects ${first.sql.insert({ ...row, value })}`;
          const second = yield* startServer(databaseUrl);
          const before = yield* storedRows(databaseUrl);

          const error = yield* Effect.flip(write(first));

          expect(error).toMatchObject({
            _tag: "WriterFencedError",
            currentGeneration: 2,
            expectedGeneration: 1,
          });
          expect(first.fencedBy).toHaveLength(1);
          const after = yield* storedRows(databaseUrl);
          expect(after).toEqual(before);

          yield* write(second);
          expect(second.fencedBy).toEqual([]);
          if (isVisible) {
            const after = yield* storedRows(databaseUrl);
            expect(after).not.toEqual(before);
          }
        }).pipe(Effect.scoped),
      );
    }

    it.live("keeps the first server's commands from overwriting the state of the second", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const workspaceId = WorkspaceId.make("ws_fence");
        const userId = UserId.make("usr_fence");
        const start = Effect.gen(function* () {
          const context = yield* Layer.build(Layer.fresh(buildPostgresRuntime(databaseUrl)));
          const auth = Context.get(context, AuthService);
          const token = "owner_fence";
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token,
            userId,
            workspaceId,
          });
          yield* auth.registerSession({ secondFactor: true, token: "person_fence", userId });
          const peal = Context.get(context, PealApi.Client);

          return {
            check: Context.get(context, WriterFence).check,
            create: peal.CreateWorkspace(
              new CreateWorkspace({
                name: "First",
                ownerId: userId,
                slug: "fence",
                timeZone: TimeZone.make("UTC"),
                workspaceId,
              }),
              { headers: Headers.fromInput({ authorization: "Bearer person_fence" }) },
            ),
            rename: (name: string) =>
              peal.RenameWorkspace(
                new RenameWorkspace({ name, timeZone: TimeZone.make("UTC"), workspaceId }),
                {
                  headers: Headers.fromInput({ authorization: `Bearer ${token}` }),
                },
              ),
          };
        });
        const metaOfWorkspace = selectTexts(
          databaseUrl,
          `SELECT value AS text FROM alchemy_domain_objects
         WHERE object = 'Peal.WorkspaceAggregate/${workspaceId}' AND key = 'meta'`,
        );

        const first = yield* start;
        yield* first.create;
        const second = yield* start;
        yield* second.rename("Second");

        yield* readUntil(countPending(databaseUrl), (pending) => pending === 0);
        const before = yield* storedRows(databaseUrl);

        // The first server still holds the workspace as it was before the second renamed it.
        const outcome = yield* Effect.exit(first.rename("Stale"));

        expect(Exit.isFailure(outcome)).toBe(true);
        const fencedError = yield* Effect.flip(first.check);
        expect(fencedError).toMatchObject({ _tag: "WriterFencedError" });
        const after = yield* storedRows(databaseUrl);
        expect(after).toEqual(before);
        const [meta] = yield* metaOfWorkspace;
        expect(meta).toContain('"name":"Second"');
        yield* second.rename("Third");
        const [renamed] = yield* metaOfWorkspace;
        expect(renamed).toContain('"name":"Third"');
      }).pipe(Effect.scoped),
    );

    it.live("leases each due job to the second server only", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const first = yield* startServer(databaseUrl);
        yield* enqueueDueJobs(first, 3);
        const second = yield* startServer(databaseUrl);

        const error = yield* Effect.flip(first.store.claimDueJobs("publishPost", { limit: 3 }));

        expect(error).toMatchObject({ _tag: "WriterFencedError", expectedGeneration: 1 });
        expect(first.fencedBy).toEqual([error]);
        const jobs = yield* storedJobs(databaseUrl);
        expect(jobs).toEqual(["job_0 pending 0", "job_1 pending 0", "job_2 pending 0"]);
        const claimed = yield* second.store.claimDueJobs("publishPost", { limit: 3 });
        expect(claimed.map((job) => [job.id, job.attempts])).toEqual([
          ["job_0", 1],
          ["job_1", 1],
          ["job_2", 1],
        ]);
      }).pipe(Effect.scoped),
    );

    it.live("tells the first server to exit once, also when that one is idle", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const first = yield* startServer(databaseUrl, "50 millis");
        yield* enqueueDueJobs(first, 2);
        yield* Effect.sleep("200 millis");
        expect(first.fencedBy).toEqual([]);
        yield* first.fence.check;

        const second = yield* startServer(databaseUrl, "50 millis");
        yield* first.exited.pipe(Effect.timeout("10 seconds"));
        yield* Effect.sleep("200 millis");

        expect(first.fencedBy.map((error) => error.currentGeneration)).toEqual([2]);
        expect(second.fencedBy).toEqual([]);
        const generation = yield* storedGeneration(databaseUrl);
        expect(generation).toEqual(["2"]);
        const claims = yield* Effect.forEach(
          [first, second],
          ({ store }) =>
            store.claimDueJobs("publishPost", { limit: 2 }).pipe(
              Effect.map((jobs) => jobs.map((job) => job.id)),
              Effect.catchTag("WriterFencedError", () => Effect.succeed(["fenced"])),
            ),
          { concurrency: 2 },
        );
        expect(claims).toEqual([["fenced"], ["job_0", "job_1"]]);
      }).pipe(Effect.scoped),
    );

    it.live("keeps its server through failed polls, and fences it when the claim is gone", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const server = yield* startServer(databaseUrl, "50 millis");
        yield* server.sql`ALTER TABLE peal_writer RENAME TO peal_writer_away`;
        yield* Effect.sleep("300 millis");
        yield* server.sql`ALTER TABLE peal_writer_away RENAME TO peal_writer`;
        yield* Effect.sleep("300 millis");
        expect(server.fencedBy).toEqual([]);

        yield* server.sql`DELETE FROM peal_writer`;
        yield* server.exited.pipe(Effect.timeout("10 seconds"));
        expect(server.fencedBy.map((error) => error.currentGeneration)).toEqual([null]);
      }).pipe(Effect.scoped),
    );

    it.live("is claimed only once the statement that is under way has ended", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const first = yield* startServer(databaseUrl);
        yield* createObjectsTable(first);
        const write = yield* Effect.forkScoped(storeRowIn(first, 1)("k"));
        yield* Effect.sleep("300 millis");

        const claim = yield* Effect.forkScoped(startServer(databaseUrl));
        yield* Effect.sleep("300 millis");
        const heldGeneration = yield* storedGeneration(databaseUrl);
        expect(heldGeneration).toEqual(["1"]);

        yield* Fiber.join(claim);
        const rows = yield* storedRows(databaseUrl);
        expect(rows).toHaveLength(1);
        yield* Fiber.join(write);
      }).pipe(Effect.scoped),
    );

    it.live("takes no statement that waited for the claim of another server", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const first = yield* startServer(databaseUrl);
        yield* createObjectsTable(first);
        const claiming = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        const claim = yield* first.sql
          .withTransaction(
            Effect.gen(function* () {
              yield* first.sql`LOCK TABLE peal_writer IN EXCLUSIVE MODE`;
              yield* first.sql`UPDATE peal_writer SET generation = generation + 1`;
              yield* Deferred.succeed(claiming, undefined);
              yield* Deferred.await(finish);
            }),
          )
          .pipe(Effect.forkScoped);
        yield* Deferred.await(claiming);

        const write = yield* storeRowIn(first, 0)("k").pipe(Effect.flip, Effect.forkScoped);
        yield* Effect.sleep("300 millis");
        expect(write.pollUnsafe()).toBeUndefined();

        yield* Deferred.succeed(finish, undefined);
        yield* Fiber.join(claim);
        const error = yield* Fiber.join(write);
        expect(error).toMatchObject({ _tag: "WriterFencedError", currentGeneration: 2 });
        expect(first.fencedBy).toEqual([error]);
        const rows = yield* storedRows(databaseUrl);
        expect(rows).toEqual([]);
      }).pipe(Effect.scoped),
    );

    it.live(
      "refuses a server after ten seconds when a write hangs, and goes on with the first",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const first = yield* startServer(databaseUrl);
          yield* createObjectsTable(first);
          const holding = yield* Deferred.make<void>();
          yield* first.fence
            .write(Effect.andThen(Deferred.succeed(holding, undefined), Effect.never))
            .pipe(Effect.forkScoped);
          yield* Deferred.await(holding);

          const error = yield* startServer(databaseUrl).pipe(
            Effect.timeout("20 seconds"),
            Effect.flip,
          );
          expect(error._tag).toBe("SqlError");

          yield* storeRowIn(first, 0)("k").pipe(Effect.timeout("5 seconds"));
          const generation = yield* storedGeneration(databaseUrl);
          expect(generation).toEqual(["1"]);
          expect(first.fencedBy).toEqual([]);
        }).pipe(Effect.scoped),
      40_000,
    );

    it.live("settles expired jobs through the second server only", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const first = yield* startServer(databaseUrl);
        yield* enqueueDueJobs(first, 1);
        yield* first.sql`
          UPDATE peal_scheduled_jobs
          SET status = 'running', attempts = max_attempts, lease_expires_at = now() - interval '1 hour'
        `;
        const leases = selectTexts(
          databaseUrl,
          "SELECT (lease_expires_at > now())::text AS text FROM peal_scheduled_jobs",
        );
        const second = yield* startServer(databaseUrl);

        const error = yield* Effect.flip(first.store.reapExpiredFinalAttemptJobs("publishPost"));
        expect(error._tag).toBe("WriterFencedError");
        const untouched = yield* leases;
        expect(untouched).toEqual(["false"]);

        const reaped = yield* second.store.reapExpiredFinalAttemptJobs("publishPost");
        expect(reaped.map((job) => job.id)).toEqual(["job_0"]);
        const renewed = yield* leases;
        expect(renewed).toEqual(["true"]);
      }).pipe(Effect.scoped),
    );

    it.live("is claimed only once the write that is under way has ended", () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const first = yield* startServer(databaseUrl);
        yield* createObjectsTable(first);
        const writing = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        const write = yield* first.fence
          .write(
            Effect.gen(function* () {
              yield* Deferred.succeed(writing, undefined);
              yield* Deferred.await(finish);
              yield* first.sql`INSERT INTO alchemy_domain_objects (object, key, value) VALUES ('o', 'k', '1')`;
            }),
          )
          .pipe(Effect.forkScoped);
        yield* Deferred.await(writing);

        const claim = yield* Effect.forkScoped(startServer(databaseUrl));
        yield* Effect.sleep("500 millis");
        const heldGeneration = yield* storedGeneration(databaseUrl);
        expect(heldGeneration).toEqual(["1"]);

        yield* Deferred.succeed(finish, undefined);
        yield* Fiber.join(write);
        yield* Fiber.join(claim);
        const claimedGeneration = yield* storedGeneration(databaseUrl);
        expect(claimedGeneration).toEqual(["2"]);
        const rows = yield* storedRows(databaseUrl);
        expect(rows).toHaveLength(1);
      }).pipe(Effect.scoped),
    );

    it.live(
      "is claimed while the first server writes without a pause, and takes no write since",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const first = yield* startServer(databaseUrl);
          yield* createObjectsTable(first);
          const countWrites = selectTexts(
            databaseUrl,
            "SELECT count(*)::text AS text FROM alchemy_domain_objects",
          );
          // They take differently long, so one always holds the generation when another one ends.
          const writers = yield* Effect.forEach(
            [0.05, 0.06, 0.07, 0.08, 0.09, 0.1, 0.11, 0.12],
            (seconds) =>
              first.fence
                .write(
                  Effect.gen(function* () {
                    yield* first.sql`
                INSERT INTO alchemy_domain_objects (object, key, value)
                VALUES ('o', gen_random_uuid()::text, '1')
              `;
                    yield* first.sql`SELECT pg_sleep(${seconds}::float8)`;
                  }),
                )
                .pipe(Effect.forever, Effect.flip, Effect.forkScoped),
            { concurrency: 1 },
          );
          yield* Effect.sleep("500 millis");

          yield* startServer(databaseUrl).pipe(Effect.timeout("4 seconds"));
          const written = yield* countWrites;
          const errors = yield* Effect.forEach(writers, Fiber.join, { concurrency: 1 });

          expect(Number(written[0])).toBeGreaterThan(0);
          const writtenSince = yield* countWrites;
          expect(writtenSince).toEqual(written);
          expect(errors.map((error) => error._tag)).toEqual(errors.map(() => "WriterFencedError"));
          expect(first.fencedBy).toHaveLength(1);
        }).pipe(Effect.scoped),
    );

    it.live(
      "ends each worker of the first server that asks for jobs, with no warning",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const first = yield* startDoubleFireServer(databaseUrl);
          const kinds = [
            "erasure",
            "liveVerification",
            "mediaDeletion",
            "publishPost",
            "userCleanup",
            "webhookDelivery",
            "withdrawalEmailRetry",
          ] as const;
          for (const kind of kinds) {
            yield* first.store.enqueueJob({
              fingerprint: null,
              id: `job_${kind}`,
              kind,
              maxAttempts: 3,
              payloadJson: "{}",
              runAtMs: 1_000,
              targetRef: kind,
              workspaceId: "ws_fence",
            });
          }
          yield* startServer(databaseUrl);
          const warnings: unknown[] = [];
          const recorder = Logger.make(({ logLevel, message }) => {
            if (logLevel === "Warn") {
              warnings.push(message);
            }
          });

          const runs: readonly Effect.Effect<unknown, WriterFencedError>[] = [
            Effect.provideContext(runErasureOnce(), first.context),
            Effect.provideContext(runLiveVerificationOnce(), first.context),
            Effect.provideContext(runMediaDeletionOnce(), first.context),
            Effect.provideContext(runPostDispatchOnce(), first.context),
            Effect.provideContext(runUserCleanupOnce(), first.context),
            Effect.provideContext(runWebhookDeliveryOnce(), first.context),
            Effect.provideContext(runWithdrawalEmailRetryOnce(), first.context),
            Effect.provideContext(runScheduledJobRetentionOnce(), first.context),
          ];
          for (const run of runs) {
            const error = yield* run.pipe(Effect.provide(Logger.layer([recorder])), Effect.flip);
            expect(error._tag).toBe("WriterFencedError");
          }

          expect(warnings).toEqual([]);
          const jobs = yield* storedJobs(databaseUrl);
          expect(jobs).toEqual(kinds.map((kind) => `job_${kind} pending 0`));
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "gets no post from the first server, which leaves the job it had claimed as it is",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const first = yield* startDoubleFireServer(databaseUrl);
          for (const tag of ["fencea", "fenceb"]) {
            const world = yield* first.makeWorld(tag);
            yield* withDuePost(first, world).pipe(Effect.provideContext(first.context));
          }
          const postsOf = Effect.map(first.sentOut, (sent) =>
            sent.filter((entry) => entry.startsWith("publish ")),
          );
          const jobsOf = selectTexts(
            databaseUrl,
            "SELECT status || ' ' || attempts AS text FROM peal_scheduled_jobs WHERE kind = 'publishPost'",
          );
          const runDispatch = (store: OperationalStore["Service"]) =>
            runPostDispatchOnce().pipe(
              Effect.provideService(OperationalStore, store),
              Effect.provideContext(first.context),
            );

          // The second server starts between the claim of the jobs and the start of their posts.
          const error = yield* Effect.flip(
            runDispatch({
              ...first.store,
              claimDueJobs: (...request) =>
                first.store
                  .claimDueJobs(...request)
                  .pipe(
                    Effect.tap((jobs) =>
                      jobs.length === 0
                        ? Effect.void
                        : Effect.orDie(Effect.scoped(startServer(databaseUrl))),
                    ),
                  ),
            }),
          );

          expect(error._tag).toBe("WriterFencedError");
          const posts = yield* postsOf;
          expect(posts).toEqual([]);
          const jobs = yield* jobsOf;
          expect(jobs).toEqual(["running 1", "running 1"]);
          const fingerprints = yield* selectTexts(
            databaseUrl,
            "SELECT post_id AS text FROM peal_publish_fingerprints",
          );
          expect(fingerprints).toEqual([]);
        }).pipe(Effect.scoped),
      60_000,
    );
  },
);
