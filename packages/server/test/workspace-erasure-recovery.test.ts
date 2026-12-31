import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, EraseWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import type { DirectoryMembers } from "../src/auth/DirectoryMembers.ts";
import {
  DirectoryMembersError,
  makeDirectoryMembers,
  removeMembersWithoutAccount,
} from "../src/auth/DirectoryMembers.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorage, MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  PealRuntimePostgres,
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogService, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive, runErasureOnce } from "../src/workers/ErasureWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"]?.trim() ?? "";
const ownerId = UserId.make("usr_recovery_owner");

interface Boundaries {
  /** Runs before every media deletion. */
  readonly beforeMedia?: Effect.Effect<void>;
  /** Runs before every PostHog erasure. */
  readonly beforePostHog?: Effect.Effect<void>;
  readonly wrapStore?: (store: OperationalStoreShape) => OperationalStoreShape;
}

const runSql = (url: string, statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    yield* sql.unsafe(statement);
  }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(url), 1)), Effect.orDie);

/** A database of its own: these tests claim every due erasure job they find. */
const ownDatabase = Effect.acquireRelease(
  Effect.gen(function* () {
    const name = `t_erasure_${crypto.randomUUID().slice(0, 8)}`;
    yield* runSql(postgresUrl, `CREATE DATABASE ${name}`);
    const url = new URL(postgresUrl);
    url.pathname = `/${name}`;

    return { name, url: url.href };
  }),
  ({ name }) => runSql(postgresUrl, `DROP DATABASE ${name} WITH (FORCE)`),
).pipe(Effect.map(({ url }) => url));

const serverLayer = (databaseUrl: string, boundaries: Boundaries) => {
  const url = Redacted.make(databaseUrl);
  const sql = makePostgresWriterLayer(url, 6);
  const store = Layer.effect(
    OperationalStore,
    Effect.map(OperationalStore, (inner) => boundaries.wrapStore?.(inner) ?? inner),
  ).pipe(Layer.provide(OperationalStorePostgres.pipe(Layer.provide(sql))));
  const posthog = Layer.effect(
    PostHogService,
    Effect.map(PostHogService, (inner) => ({
      ...inner,
      erasePersons: (ids: readonly string[]) =>
        Effect.andThen(boundaries.beforePostHog ?? Effect.void, inner.erasePersons(ids)),
    })),
  ).pipe(Layer.provide(PostHogServiceMemory));
  const media = Layer.effect(
    MediaStorage,
    Effect.map(MediaStorage, (inner) => ({
      ...inner,
      deleteWorkspaceMedia: (workspaceId: WorkspaceId) =>
        Effect.andThen(
          boundaries.beforeMedia ?? Effect.void,
          inner.deleteWorkspaceMedia(workspaceId),
        ),
    })),
  ).pipe(Layer.provide(MediaStorageMemory));
  const base = Layer.mergeAll(
    ServerConfigTest({ billingEnabled: false, databaseUrl: Option.some(url) }),
    sql,
    store,
    PlatformStoreLive.pipe(Layer.provide(sql)),
    MailerMemory,
    posthog,
    media,
  );
  const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(Layer.provide(base));
  const infra = Layer.mergeAll(
    base,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, authAndVault))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sql, externals))),
  );
};

/** One server process. `stop` ends it as a deploy does, with whatever it was doing cut short. */
const startServer = (databaseUrl: string, boundaries: Boundaries = {}) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer((exit) => Scope.close(scope, exit));
    const context = yield* Layer.buildWithScope(serverLayer(databaseUrl, boundaries), scope);
    const peal = Context.get(context, PealApi.Client);
    const store = Context.get(context, OperationalStore);
    const auth = Context.get(context, AuthService);
    const sql = Context.get(context, SqlClient);
    const headers = yield* auth.internalSystemHeaders("erasure-recovery");

    const createWorkspace = Effect.fn(function* (workspaceId: WorkspaceId) {
      yield* peal.CreateWorkspace(
        new CreateWorkspace({
          name: "Recovery",
          ownerId,
          slug: "recovery",
          timeZone: TimeZone.make("UTC"),
          workspaceId,
        }),
        { headers },
      );
      yield* store.upsertMembership({
        email: "owner@recovery.example",
        mfaEnabled: false,
        name: "Synthetic Owner",
        role: "owner",
        userId: ownerId,
        workspaceId,
      });
      yield* store.saveApiKey({
        createdAtIso: "2026-01-01T00:00:00.000Z",
        id: `key_${workspaceId}`,
        lastUsedAtIso: null,
        name: "Synthetic key",
        prefix: "peal_sk_1",
        revoked: false,
        role: "owner",
        scopes: ["workspace:read"],
        secretHash: `hash_${workspaceId}`,
        userId: ownerId,
        workspaceId,
      });
      yield* store.saveEncryptedToken({
        accessTokenCiphertext: "v1:synthetic",
        accountKind: "social",
        accountRefId: `soc_${workspaceId}`,
        expiresAtMs: null,
        externalAccountId: `ext_${workspaceId}`,
        handle: "@recovery",
        loginCustomerId: null,
        platform: "linkedin",
        refreshTokenCiphertext: null,
        scopes: "",
        serviceUrl: null,
        workspaceId,
        xAnalyticsOptIn: false,
      });
    });

    const leftovers = Effect.fn(function* (workspaceId: string) {
      const members = yield* store.listWorkspaceMembers(workspaceId);
      const tokens = yield* store.listWorkspaceTokens(workspaceId);

      return {
        apiKeyWorks: (yield* store.resolveApiKeyAuthContext(`hash_${workspaceId}`)) !== null,
        members: members.length,
        tokens: tokens.length,
      };
    });

    /** Kinds and states of the jobs the workspace has left. */
    const jobs = (workspaceId: string) =>
      SqlSchema.findAll({
        Request: Schema.String,
        Result: Schema.Struct({ kind: Schema.String, status: Schema.String }),
        execute: (id) =>
          sql`SELECT kind, status FROM peal_scheduled_jobs WHERE workspace_id = ${id}`,
      })(workspaceId);

    const members = yield* makeDirectoryMembers.pipe(Effect.provideContext(context));

    return {
      createWorkspace,
      members,
      erase: (workspaceId: WorkspaceId) =>
        peal.EraseWorkspace(new EraseWorkspace({ workspaceId }), { headers }),
      jobs,
      leftovers,
      run: <A, E>(effect: Effect.Effect<A, E, OperationalStore | PostHogService>) =>
        Effect.provideContext(effect, context),
      /** Runs the erasure worker as if every waiting job's time had come. */
      runDueErasures: Effect.gen(function* () {
        yield* sql`UPDATE peal_scheduled_jobs SET run_at = now() - interval '1 second'`;

        return yield* runErasureOnce();
      }).pipe(Effect.provideContext(context)),
      sql,
      stop: Scope.close(scope, Exit.void),
    };
  });

const NOTHING_LEFT = { apiKeyWorks: false, members: 0, tokens: 0 };
/** Deletes the files stored since with an upload address given out before the erasure. */
const LATE_MEDIA_PASS = [{ kind: "mediaDeletion", status: "pending" }];
const EVERYTHING_LEFT = { apiKeyWorks: true, members: 1, tokens: 1 };

const newWorkspaceId = () => WorkspaceId.make(`ws_${crypto.randomUUID().slice(0, 12)}`);

/** An effect that never ends, and a signal that it was reached. */
const makeHold = Effect.map(Deferred.make<void>(), (reached) => ({
  hold: Effect.andThen(Deferred.succeed(reached, undefined), Effect.never),
  reached: Deferred.await(reached),
}));

describe.skipIf(postgresUrl.length === 0)("workspace erasure survives a server stop", () => {
  it.live(
    "finishes an erasure that was cut short after its domain objects were deleted",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const workspaceId = newWorkspaceId();
        const posthog = yield* makeHold;
        const first = yield* startServer(databaseUrl, { beforePostHog: posthog.hold });
        yield* first.createWorkspace(workspaceId);
        yield* first.erase(workspaceId);
        yield* posthog.reached;
        yield* first.stop;

        const second = yield* startServer(databaseUrl);
        const before = yield* second.leftovers(workspaceId);
        expect(before).toEqual(EVERYTHING_LEFT);
        const summary = yield* second.runDueErasures;

        expect(summary).toMatchObject({ erasedWorkspaces: 1, failedErasures: 0 });
        const after = yield* second.leftovers(workspaceId);
        expect(after).toEqual(NOTHING_LEFT);
        const jobsAfter = yield* second.jobs(workspaceId);
        expect(jobsAfter).toEqual(LATE_MEDIA_PASS);
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );

  it.live(
    "deletes files that landed during the erasure when it was cut short after its rows were deleted",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const workspaceId = newWorkspaceId();
        const secondPass = yield* makeHold;
        let passes = 0;
        const first = yield* startServer(databaseUrl, {
          beforeMedia: Effect.suspend(() => {
            passes += 1;

            return passes === 2 ? secondPass.hold : Effect.void;
          }),
        });
        yield* first.createWorkspace(workspaceId);
        yield* first.erase(workspaceId);
        yield* secondPass.reached;
        const rowsAtStop = yield* first.leftovers(workspaceId);
        expect(rowsAtStop).toEqual(NOTHING_LEFT);
        yield* first.stop;

        let laterPasses = 0;
        const second = yield* startServer(databaseUrl, {
          beforeMedia: Effect.sync(() => {
            laterPasses += 1;
          }),
        });
        const summary = yield* second.runDueErasures;

        expect(summary).toMatchObject({ erasedWorkspaces: 1, failedErasures: 0 });
        expect(laterPasses).toBeGreaterThan(0);
        const jobsAfter = yield* second.jobs(workspaceId);
        expect(jobsAfter).toEqual(LATE_MEDIA_PASS);
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );

  it.live(
    "deletes nothing until the erasure is recorded, and tries again by itself",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const workspaceId = newWorkspaceId();
        let refusals = 0;
        let erasuresBeforeRecord = 0;
        const server = yield* startServer(databaseUrl, {
          wrapStore: (inner) => ({
            ...inner,
            deleteWorkspaceData: (...args) => {
              erasuresBeforeRecord += refusals < 2 ? 1 : 0;

              return inner.deleteWorkspaceData(...args);
            },
            enqueueJob: (job) => {
              if (job.kind === "erasure" && refusals < 2) {
                refusals += 1;

                return Effect.fail(new OperationalStoreError({ reason: "database is away" }));
              }

              return inner.enqueueJob(job);
            },
          }),
        });
        yield* server.createWorkspace(workspaceId);
        yield* server.erase(workspaceId);
        const left = yield* server.leftovers(workspaceId).pipe(
          Effect.repeat({
            schedule: Schedule.spaced("200 millis"),
            times: 100,
            until: ({ members }) => members === 0,
          }),
        );

        expect(left).toEqual(NOTHING_LEFT);
        expect(refusals).toBe(2);
        expect(erasuresBeforeRecord).toBe(0);
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );

  it.live(
    "picks up erasures that an earlier version lost, and only those",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const lost = newWorkspaceId();
        const kept = newWorkspaceId();
        const posthog = yield* makeHold;
        const first = yield* startServer(databaseUrl, { beforePostHog: posthog.hold });
        yield* first.createWorkspace(lost);
        yield* first.createWorkspace(kept);
        yield* first.erase(lost);
        yield* posthog.reached;
        yield* first.stop;

        const second = yield* startServer(databaseUrl);
        yield* second.sql`
          UPDATE peal_scheduled_jobs SET status = 'completed' WHERE workspace_id = ${lost}
        `;
        const retention = yield* second.run(runScheduledJobRetentionOnce());
        const repeated = yield* second.run(runScheduledJobRetentionOnce());
        const summary = yield* second.runDueErasures;

        expect(retention.lostErasuresResumed).toBe(1);
        expect(repeated.lostErasuresResumed).toBe(0);
        expect(summary).toMatchObject({ erasedWorkspaces: 1, failedErasures: 0 });
        const lostAfter = yield* second.leftovers(lost);
        expect(lostAfter).toEqual(NOTHING_LEFT);
        const keptAfter = yield* second.leftovers(kept);
        expect(keptAfter).toEqual(EVERYTHING_LEFT);
        const settled = yield* second.run(runScheduledJobRetentionOnce());
        expect(settled.lostErasuresResumed).toBe(0);
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );
});

describe.skipIf(postgresUrl.length === 0)(
  "members whose account an earlier version deleted",
  () => {
    it.live(
      "leave their workspaces, except as the only owner",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const { createWorkspace, members, sql } = yield* startServer(databaseUrl);
          const [shared, orphaned] = [newWorkspaceId(), newWorkspaceId()];
          yield* createWorkspace(shared);
          yield* createWorkspace(orphaned);
          const deleted = { userId: "usr_deleted", workspaceId: shared };
          const joining = { userId: "usr_joining", workspaceId: shared };
          yield* members.provision({ ...deleted, role: "owner" });
          yield* members.provision({ ...joining, role: "owner" });
          yield* sql`
          INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
          VALUES (${ownerId}, 'Synthetic Owner', 'owner@recovery.example', true, now(), now())
        `;
          // Their directory writes the row first, and the account is not saved yet.
          yield* sql`
          INSERT INTO peal_workspace_memberships
          SELECT * FROM jsonb_populate_record(
            (SELECT row FROM peal_workspace_memberships AS row WHERE workspace_id = ${shared}),
            jsonb_build_object('user_id', ${joining.userId}::text)
          )
        `;
          const orphan = { userId: "usr_orphan", workspaceId: orphaned };
          yield* members.provision({ ...orphan, role: "owner" });
          yield* members.remove({ userId: ownerId, workspaceId: orphaned });

          // The domain may not take commands yet when the server has just started.
          const refusals = [
            new DirectoryMembersError({ conflict: false, reason: "The runtime is starting." }),
          ];
          const starting: DirectoryMembers = {
            ...members,
            remove: (member) =>
              Effect.suspend(() => {
                const refusal = refusals.pop();

                return refusal === undefined ? members.remove(member) : Effect.fail(refusal);
              }),
          };
          yield* removeMembersWithoutAccount(starting, sql);
          const roles = yield* Effect.forEach(
            [deleted, joining, { userId: ownerId, workspaceId: shared }, orphan],
            (member) => members.roleOf(member),
            { concurrency: 1 },
          );
          expect(roles).toEqual([null, "owner", "owner", "owner"]);
        }).pipe(Effect.scoped),
      { timeout: 60_000 },
    );
  },
);
