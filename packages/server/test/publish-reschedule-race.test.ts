import { describe, expect, it } from "@effect/vitest";
import type { PostStatus } from "@peal/domain";
import {
  PealApi,
  PublishDispatcher,
  RecordTargetOutcome,
  SchedulePost,
  StartPostPublishing,
  UpdatePost,
} from "@peal/domain";
import type { SocialAccountId } from "@peal/shared/Ids";
import { PostId, PostTargetId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { AuthService } from "../src/auth/AuthService.ts";
import type { OperationalStoreShape, ScheduledJobRecord } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { Mailer } from "../src/mail/Mailer.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import {
  decodeRequestBody,
  jsonReply,
  makeConnectionHarness,
  scheduleDueXPost,
  seedConnectionWorkspace,
  seedXAccount,
  xConfig,
} from "./connection-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const HOUR_MS = 3_600_000;
const EXPIRED_LEASE_MS = -1000;
const workspaceId = WorkspaceId.make("ws_resched");
const postId = PostId.make("post_resched");
const targetId = PostTargetId.make(`tgt_${postId}`);
const jobId = publishJobId(workspaceId, postId).id;
const headers = Headers.fromInput({ authorization: "Bearer resched_owner" });

/** A workspace with an X account, where X refuses the first post it is sent and takes the next. */
const makeServer = (
  wrapStore: (base: OperationalStoreShape) => OperationalStoreShape = (base) => base,
) =>
  Effect.gen(function* () {
    let sent = 0;
    const { runtime, sharedLayer } = yield* makeConnectionHarness({
      config: { billingEnabled: false, ...xConfig },
      onOutbound: (request) => {
        if (new URL(request.url).pathname !== "/2/tweets") {
          return jsonReply({});
        }
        sent += 1;

        return sent === 1
          ? jsonReply({ detail: "Forbidden", status: 403, title: "Forbidden" }, 403)
          : jsonReply({ data: { id: String(sent), text: "Synthetic" } });
      },
      wrapStore,
    });

    const scheduleFirst = Effect.gen(function* () {
      yield* seedConnectionWorkspace({ prefix: "resched", tier: "pro", workspaceId });
      const socialAccountId = yield* seedXAccount({
        accountId: "soc_resched",
        oauthClientId: "x_peal_client",
        prefix: "resched",
        workspaceId,
      });
      yield* scheduleDueXPost({
        postId,
        prefix: "resched",
        socialAccountId,
        text: "Synthetic",
        workspaceId,
      });
      yield* runtime.control.drain;
    });

    return {
      drain: runtime.control.drain,
      scheduleFirst,
      sentToX: () => sent,
      sharedLayer,
    };
  });

const scheduleAgain = (inMs: number) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const scheduledAtMs = (yield* Clock.currentTimeMillis) + inMs;
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(scheduledAtMs),
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers },
    );

    return scheduledAtMs;
  });

const postStatus = Effect.gen(function* () {
  const peal = yield* PealApi.Client;
  const view = yield* peal.WorkspacePosts.get(workspaceId, { headers });

  return view?.posts[postId]?.status;
});

const readJob = Effect.flatMap(OperationalStore, (store) => store.getJob(jobId));

const expectPost = (status: PostStatus) =>
  Effect.map(postStatus, (stored) => {
    expect(stored).toBe(status);
  });

const expectJob = (fields: Partial<ScheduledJobRecord>) =>
  Effect.map(readJob, (job) => {
    expect(job).toMatchObject(fields);
  });

/** What a server that stops leaves when the post has failed and its job isn't settled yet. */
const failPostAndDie = (attempts: number) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const peal = yield* PealApi.Client;
    const auth = yield* AuthService;
    const systemHeaders = yield* auth.internalSystemHeaders("reschedule-test");
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const claimed = yield* store.claimDueJobs("publishPost", {
        limit: 1,
        leaseMs: EXPIRED_LEASE_MS,
      });
      expect(claimed.map((job) => job.attempts)).toEqual([attempt]);
    }
    yield* peal.StartPostPublishing(new StartPostPublishing({ postId, workspaceId }), {
      headers: systemHeaders,
    });
    yield* peal.RecordTargetOutcome(
      new RecordTargetOutcome({
        failureReason: "Synthetic refusal",
        liveVerification: "unknown",
        permalink: null,
        platformPostId: null,
        postId,
        status: "failed",
        targetId,
        workspaceId,
      }),
      { headers: systemHeaders },
    );
  });

describe("a post scheduled again while its last job still runs", () => {
  it.live("goes out when it was scheduled between the failure and the end of the job", () =>
    Effect.gen(function* () {
      let beforeJobEnds: Effect.Effect<unknown> = Effect.void;
      const server = yield* makeServer((base) => ({
        ...base,
        failJob: (...args) => Effect.andThen(beforeJobEnds, base.failJob(...args)),
      }));
      yield* Effect.gen(function* () {
        yield* server.scheduleFirst;
        const context = yield* Effect.context<typeof PealApi.Client.Identifier>();
        beforeJobEnds = Effect.gen(function* () {
          beforeJobEnds = Effect.void;
          yield* server.drain;
          yield* expectPost("failed");
          yield* scheduleAgain(0);
          yield* server.drain;
        }).pipe(Effect.provide(context), Effect.orDie);

        yield* runPostDispatchOnce();
        yield* runPostDispatchOnce();
        yield* server.drain;

        yield* expectPost("published");
        expect(server.sentToX()).toBe(2);
      }).pipe(Effect.provide(server.sharedLayer));
    }).pipe(Effect.scoped),
  );

  it.live("is free to go out before the owners' mail about the failure is sent", () =>
    Effect.gen(function* () {
      const server = yield* makeServer();
      yield* Effect.gen(function* () {
        yield* server.scheduleFirst;
        const mailer = yield* Mailer;
        const store = yield* OperationalStore;
        const statuses: (string | undefined)[] = [];
        yield* runPostDispatchOnce().pipe(
          Effect.provideService(Mailer, {
            ...mailer,
            send: (mail) =>
              Effect.gen(function* () {
                const job = yield* store.getJob(jobId).pipe(Effect.orDie);
                statuses.push(job?.status);

                return yield* mailer.send(mail);
              }),
          }),
        );

        expect(statuses).toEqual(["failed"]);
      }).pipe(Effect.provide(server.sharedLayer));
    }).pipe(Effect.scoped),
  );

  for (const attempts of [1, 3]) {
    it.live(
      `goes out at its new time when the server stopped during attempt ${String(attempts)}`,
      () =>
        Effect.gen(function* () {
          const server = yield* makeServer();
          yield* Effect.gen(function* () {
            yield* server.scheduleFirst;
            yield* failPostAndDie(attempts);
            yield* server.drain;
            const newTimeMs = yield* scheduleAgain(HOUR_MS);
            yield* server.drain;

            yield* runPostDispatchOnce();
            yield* server.drain;

            expect(server.sentToX()).toBe(0);
            yield* expectPost("scheduled");
            yield* expectJob({
              attempts: 0,
              runAtMs: newTimeMs,
              status: "pending",
            });
          }).pipe(Effect.provide(server.sharedLayer));
        }).pipe(Effect.scoped),
    );
  }

  it.live("keeps its job when the failure can't be recorded, instead of staying in progress", () =>
    Effect.gen(function* () {
      const server = yield* makeServer();
      yield* Effect.gen(function* () {
        yield* server.scheduleFirst;
        const peal = yield* PealApi.Client;
        yield* runPostDispatchOnce().pipe(
          Effect.provideService(PealApi.Client, {
            ...peal,
            RecordTargetOutcome: () => Effect.die(new Error("the database is away")),
          }),
        );
        yield* server.drain;

        yield* expectPost("publishing");
        expect((yield* readJob)?.status).toBe("running");
        const mailer = yield* Mailer;
        const kinds = (yield* mailer.getSentEmails).map((mail) => mail.email.kind);
        expect(kinds).not.toContain("postPublishFailed");
      }).pipe(Effect.provide(server.sharedLayer));
    }).pipe(Effect.scoped),
  );
});

/** Runs `change` once, after the worker has read the post and before it starts publishing it. */
const makeChangingServer = Effect.gen(function* () {
  const sentTexts: string[] = [];
  const change = { run: Effect.void as Effect.Effect<unknown> };
  const { runtime, sharedLayer } = yield* makeConnectionHarness({
    config: { billingEnabled: false, ...xConfig },
    onOutbound: (request) => {
      if (new URL(request.url).pathname !== "/2/tweets") {
        return jsonReply({});
      }
      sentTexts.push(decodeRequestBody(request));

      return jsonReply({ data: { id: "1", text: "x" } });
    },
    wrapStore: (base) => ({
      ...base,
      getByoXApp: (id) =>
        Effect.suspend(() => {
          const { run } = change;
          change.run = Effect.void;

          return Effect.andThen(run, base.getByoXApp(id));
        }),
    }),
  });

  return { change, drain: runtime.control.drain, sentTexts, sharedLayer };
});

const editPost = (text: string, socialAccountId: SocialAccountId) =>
  Effect.flatMap(PealApi.Client, (peal) =>
    peal.UpdatePost(
      new UpdatePost({
        parts: [{ mediaIds: [], text }],
        postId,
        targets: [{ options: { platform: "x" }, platform: "x", socialAccountId, targetId }],
        workspaceId,
      }),
      { headers },
    ),
  );

describe("a post changed between the moment its job reads it and the start of publishing", () => {
  for (const { edited, inMs, label } of [
    { edited: true, inMs: HOUR_MS, label: "edited and moved" },
    { edited: false, inMs: HOUR_MS, label: "moved" },
    { edited: true, inMs: -1000, label: "edited and still due" },
  ]) {
    it.effect(`goes out as it is now, at its new time, when it was ${label}`, () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_800_000_000_000);
        const server = yield* makeChangingServer;
        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "resched", tier: "pro", workspaceId });
          const socialAccountId = yield* seedXAccount({
            accountId: "soc_resched",
            expiresInMs: 24 * HOUR_MS,
            oauthClientId: "x_peal_client",
            prefix: "resched",
            workspaceId,
          });
          yield* scheduleDueXPost({
            postId,
            prefix: "resched",
            socialAccountId,
            text: "OLD text",
            workspaceId,
          });
          yield* server.drain;
          const context = yield* Effect.context<typeof PealApi.Client.Identifier>();
          server.change.run = Effect.gen(function* () {
            if (edited) {
              yield* editPost("NEW text", socialAccountId);
            }
            yield* scheduleAgain(inMs);
            yield* server.drain;
          }).pipe(Effect.provide(context), Effect.orDie);

          yield* runPostDispatchOnce();
          yield* server.drain;
          expect(server.sentTexts.join()).not.toContain("OLD text");
          if (inMs > 0) {
            expect(server.sentTexts).toEqual([]);
            yield* expectPost("scheduled");
          }

          yield* TestClock.adjust("2 hours");
          yield* runPostDispatchOnce();
          yield* server.drain;
          expect(server.sentTexts).toHaveLength(1);
          expect(server.sentTexts[0]).toContain(edited ? "NEW text" : "OLD text");
          yield* expectPost("published");
        }).pipe(Effect.provide(server.sharedLayer));
      }).pipe(Effect.scoped),
    );
  }
});

const TestRuntimeContext = Layer.succeed(RuntimeContext, {
  Type: "Peal.TestRuntimeContext",
  env: {},
  get: <T>() => Effect.succeed<T | undefined>(undefined),
  id: "publish-reschedule-race",
  set: (key: string) => Effect.succeed(key),
});

const postgresStore = Layer.unwrap(
  Effect.map(ownDatabase, (url) =>
    OperationalStorePostgres.pipe(Layer.provide(makePostgresSqlLayer(Redacted.make(url), 2))),
  ),
).pipe(Layer.orDie);

const FIRST_MS = Date.parse("2000-01-01T00:00:00.000Z");
const SECOND_MS = FIRST_MS + HOUR_MS;

const jobSuite = (name: string, store: Layer.Layer<OperationalStore>) => {
  const layer = PublishDispatcherLive.pipe(
    Layer.provideMerge(store),
    Layer.provideMerge(TestRuntimeContext),
  );
  const deliver = (eventIdentity: string, scheduledAtMs: number) =>
    Effect.flatMap(PublishDispatcher, (dispatcher) =>
      dispatcher.enqueueScheduledPublish({
        eventIdentity,
        postId,
        scheduledAt: DateTime.makeUnsafe(scheduledAtMs),
        workspaceId,
      }),
    );
  const claim = Effect.gen(function* () {
    const jobs = yield* OperationalStore;
    const [job] = yield* jobs.claimDueJobs("publishPost", { limit: 1 });

    return job;
  });

  describe(`the publish job of a post (${name})`, () => {
    it.live("runs again for a schedule that arrived while it ran", () =>
      Effect.gen(function* () {
        const jobs = yield* OperationalStore;
        yield* deliver("seq_1", FIRST_MS);
        const claimed = yield* claim;
        expect(claimed).toMatchObject({ attempts: 1, runAtMs: FIRST_MS });

        yield* deliver("seq_2", SECOND_MS);
        yield* expectJob({
          attempts: 1,
          runAtMs: FIRST_MS,
          status: "running",
        });

        // A retry belongs to the attempt that is under way.
        yield* jobs.failJob({
          workspaceId,
          jobId,
          reason: "try again",
          retryAtMs: FIRST_MS + 1,
          expectedAttempts: 1,
        });
        yield* expectJob({
          attempts: 1,
          runAtMs: FIRST_MS + 1,
          status: "pending",
        });
        yield* claim;
        yield* jobs.failJob({
          workspaceId,
          jobId,
          reason: "refused",
          retryAtMs: null,
          expectedAttempts: 2,
        });
        yield* expectJob({
          attempts: 0,
          lastError: null,
          runAtMs: SECOND_MS,
          status: "pending",
        });

        yield* claim;
        yield* jobs.failJob({
          workspaceId,
          jobId,
          reason: "refused",
          retryAtMs: null,
          expectedAttempts: 1,
        });
        yield* expectJob({ runAtMs: SECOND_MS, status: "failed" });
      }).pipe(Effect.provide(layer)),
    );

    it.live("doesn't run again for a schedule that is delivered twice", () =>
      Effect.gen(function* () {
        const jobs = yield* OperationalStore;
        yield* deliver("seq_1", FIRST_MS);
        yield* claim;
        yield* deliver("seq_1", FIRST_MS);
        yield* jobs.failJob({
          workspaceId,
          jobId,
          reason: "refused",
          retryAtMs: null,
          expectedAttempts: 1,
        });
        expect((yield* readJob)?.status).toBe("failed");
        yield* deliver("seq_1", FIRST_MS);
        expect((yield* readJob)?.status).toBe("failed");

        yield* deliver("seq_2", SECOND_MS);
        yield* claim;
        yield* deliver("seq_3", SECOND_MS);
        yield* jobs.completeJob({ workspaceId, jobId, expectedAttempts: 1 });
        expect((yield* readJob)?.status).toBe("completed");
      }).pipe(Effect.provide(layer)),
    );

    it.live("runs again when an earlier version stored the one that still runs", () =>
      Effect.gen(function* () {
        const jobs = yield* OperationalStore;
        const { legacyId } = publishJobId(workspaceId, postId);
        yield* jobs.enqueueJob({
          fingerprint: null,
          id: legacyId,
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: JSON.stringify({ postId, workspaceId }),
          runAtMs: FIRST_MS,
          targetRef: postId,
          workspaceId,
        });
        yield* claim;
        yield* deliver("seq_2", SECOND_MS);
        const newer = yield* readJob;
        expect(newer).toBeNull();
        yield* jobs.failJob({
          workspaceId,
          jobId: legacyId,
          reason: "refused",
          retryAtMs: null,
          expectedAttempts: 1,
        });
        const legacy = yield* jobs.getJob(legacyId);
        expect(legacy).toMatchObject({
          runAtMs: SECOND_MS,
          status: "pending",
        });
      }).pipe(Effect.provide(layer)),
    );
  });
};

jobSuite("memory", OperationalStoreMemory);
if (postgresUrl.length > 0) {
  jobSuite("postgres", postgresStore);
}
