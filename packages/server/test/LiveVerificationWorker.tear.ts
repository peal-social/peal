import { EffectHostScheduler } from "@anomaly/tear/host/effect";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import {
  CancelPost,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  DisconnectSocialAccount,
  PealApi,
  Post,
  RecordTargetOutcome,
  SchedulePost,
  StartPostPublishing,
  UpdatePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type {
  LiveVerificationResult,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { ScheduledJobRecord } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { runLiveVerificationOnce } from "../src/workers/LiveVerificationWorker.ts";

const WS_ID = WorkspaceId.make("ws_tear_verify");
const OWNER_ID = UserId.make("usr_verify_owner");
const SOC_TT_ID = SocialAccountId.make("soc_tear_tt");
const POST_1_ID = PostId.make("post_verify_1");
const TGT_1_ID = PostTargetId.make("tgt_verify_1");
const JOB_1_ID = "verify_post_1_tgt_1";
const POST_2_ID = PostId.make("post_verify_2");
const TGT_2_ID = PostTargetId.make("tgt_verify_2");
const TGT_2_ALT_ID = PostTargetId.make("tgt_verify_2_alt");
const JOB_2_ID = "verify_post_2_tgt_2";
const BASE_EPOCH_MS = 1_767_225_600_000;
const PLANTED_BUG_NAME = "unfenced-stale-lease-read";

const WorkerStaleJobCache = Context.Reference<Map<string, ScheduledJobRecord> | null>(
  "Tear/WorkerStaleJobCache",
  {
    defaultValue: () => null,
  },
);

type VerifyOutcomeMode =
  | "auth_expired"
  | "network_error"
  | "not_found"
  | "public"
  | "rate_limited"
  | "restricted";

type PostSlot = "post_1" | "post_2";

type Act =
  | { readonly op: "runVerify"; readonly worker: "w1" | "w2" }
  | { readonly maxAttempts: 2 | 3; readonly op: "enqueueVerify"; readonly post: PostSlot }
  | { readonly deltaMs: 60_000 | 360_000; readonly op: "advanceClock" }
  | {
      readonly outcome: VerifyOutcomeMode;
      readonly op: "setOutcome";
      readonly post: PostSlot;
    }
  | {
      readonly nextOutcome: VerifyOutcomeMode;
      readonly op: "runVerifyAfterLeaseExpiry";
      readonly post: PostSlot;
    }
  | { readonly enabled: boolean; readonly op: "setTransientVaultError" }
  | { readonly op: "disconnectAccount" }
  | { readonly op: "reconnectAccount" }
  | { readonly op: "dropPost2Target" }
  | { readonly op: "cancelPost2" };

const ReplySchema = Schema.Union([
  Schema.Struct({
    checked: Schema.Int,
    kind: Schema.Literal("verify"),
    restrictedCount: Schema.Int,
    verifiedPublicCount: Schema.Int,
    worker: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("mutated"),
    op: Schema.String,
  }),
]);

interface JobSnap {
  readonly attempts: number;
  readonly lastError: string | null;
  readonly maxAttempts: number;
  readonly runAtMs: number;
  readonly status: string;
}

interface Snap {
  readonly accountConnected: boolean;
  readonly job1: JobSnap | null;
  readonly job2: JobSnap | null;
  readonly outcome1: VerifyOutcomeMode;
  readonly outcome2: VerifyOutcomeMode;
  readonly post1LiveVerification: string | null;
  readonly post1RestrictedEmails: number;
  readonly post2LiveVerification: string | null;
  readonly post2RestrictedEmails: number;
  readonly post2Status: string | null;
  readonly post2TargetPresent: boolean;
  readonly transientVaultError: boolean;
  readonly verifyCalls: number;
}

interface State {
  accountDisconnectedBeforeStep: boolean;
  accountReconnectedInStep: boolean;
  job1CompletedAttempts: number | null;
  job1CompletedBeforeStep: boolean;
  job1FailedBeforeStep: boolean;
  job2CompletedAttempts: number | null;
  job2CompletedBeforeStep: boolean;
  job2FailedBeforeStep: boolean;
  lastStep: number;
  outcome1BeforeStep: VerifyOutcomeMode;
  outcome1ChangedInStep: boolean;
  post1RestrictedBeforeStep: boolean;
  post1SettledState: string | null;
  post2CancelledBeforeStep: boolean;
  post2DroppedBeforeStep: boolean;
  post2EmailsBeforeStep: number;
  prevPost1Emails: number;
  prevVerifyCalls: number;
  totalJobsEnqueued: number;
  totalTerminalCommits: number;
  vaultErrorBeforeStep: boolean;
  vaultErrorClearedInStep: boolean;
}

interface ExternalVerifyState {
  activeVerifyWorkers: number;
  outcome1: VerifyOutcomeMode;
  outcome2: VerifyOutcomeMode;
  transientVaultError: boolean;
  verifyCalls: number;
}

type VerifyAppServices =
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier
  | Mailer
  | ServerConfig
  | typeof Post.Identifier;

interface VerifyApp {
  readonly ownerHeaders: Headers.Headers;
  readonly platform: ExternalVerifyState;
  readonly runtimeControl: { readonly drain: Effect.Effect<void> };
  readonly scheduler: EffectHostScheduler;
  readonly scope: Scope.Closeable;
  readonly services: Context.Context<VerifyAppServices>;
  snapshot: Snap;
}

const initialSnap = (): Snap => ({
  accountConnected: true,
  job1: null,
  job2: null,
  outcome1: "restricted",
  outcome2: "restricted",
  post1LiveVerification: "pending",
  post1RestrictedEmails: 0,
  post2LiveVerification: "pending",
  post2RestrictedEmails: 0,
  post2Status: "scheduled",
  post2TargetPresent: true,
  transientVaultError: false,
  verifyCalls: 0,
});

const makeVaultRunner = (scheduler: EffectHostScheduler) => {
  const runExit = Effect.runPromiseExitWith(Context.make(Clock.Clock, scheduler.runtime.clock));

  return <A, E>(eff: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    scheduler
      .localIo(() => runExit(eff), "vault")
      .pipe(
        Effect.flatMap((exit) =>
          Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause),
        ),
      );
};

const wrapLocalIoVault = (
  scheduler: EffectHostScheduler,
): Layer.Layer<TokenVault, never, TokenVault> => {
  const runVault = makeVaultRunner(scheduler);

  return Layer.effect(
    TokenVault,
    Effect.gen(function* () {
      const inner = yield* TokenVault;

      return {
        connectAdCredential: (input) => runVault(inner.connectAdCredential(input)),
        connectSocialCredential: (input, max) =>
          runVault(inner.connectSocialCredential(input, max)),
        deleteByoXAppCredentials: (ws) => runVault(inner.deleteByoXAppCredentials(ws)),
        deleteCredential: (ws, id) => runVault(inner.deleteCredential(ws, id)),
        getAdCredential: (id, exp) => runVault(inner.getAdCredential(id, exp)),
        getByoXAppCredentials: (ws) => runVault(inner.getByoXAppCredentials(ws)),
        getSocialCredential: (id, exp) => runVault(inner.getSocialCredential(id, exp)),
        listWorkspaceAdCredentials: (ws) => runVault(inner.listWorkspaceAdCredentials(ws)),
        listWorkspaceSocialCredentials: (ws, scope) =>
          runVault(inner.listWorkspaceSocialCredentials(ws, scope)),
        replaceAdCredential: (input) => runVault(inner.replaceAdCredential(input)),
        storeAdCredential: (input) => runVault(inner.storeAdCredential(input)),
        storeByoXAppCredentials: (input) => runVault(inner.storeByoXAppCredentials(input)),
        storeSocialCredential: (input) => runVault(inner.storeSocialCredential(input)),
        updateAdAccountCurrency: (ws, id, currency) =>
          runVault(inner.updateAdAccountCurrency(ws, id, currency)),
        updateSocialAccountHandle: (ws, id, handle) =>
          runVault(inner.updateSocialAccountHandle(ws, id, handle)),
        updateXAnalyticsOptIn: (ws, id, enabled) =>
          runVault(inner.updateXAnalyticsOptIn(ws, id, enabled)),
      };
    }),
  );
};

const makeFaultableStoreLayer = (
  platform: ExternalVerifyState,
  plantUnfencedLeaseBug: boolean,
): Layer.Layer<OperationalStore> =>
  Layer.effect(
    OperationalStore,
    Effect.gen(function* () {
      const inner = yield* OperationalStore;
      const reclaimedJobIds = new Set<string>();

      return {
        ...inner,
        claimDueJobs: (kind, limit, leaseMs, share) =>
          Effect.gen(function* () {
            if (!plantUnfencedLeaseBug || kind !== "liveVerification") {
              return yield* inner.claimDueJobs(kind, limit, leaseMs, share);
            }

            const [before1, before2] = yield* Effect.all(
              [inner.getJob(JOB_1_ID), inner.getJob(JOB_2_ID)],
              { concurrency: 2 },
            );
            const claimed = yield* inner.claimDueJobs(kind, limit, leaseMs, share);
            const cache = yield* WorkerStaleJobCache;

            for (const job of claimed) {
              if (cache !== null) {
                cache.set(job.id, job);
              }
              if (platform.activeVerifyWorkers > 1) {
                let prev: ScheduledJobRecord | null = null;
                if (job.id === JOB_1_ID) {
                  prev = before1;
                } else if (job.id === JOB_2_ID) {
                  prev = before2;
                }
                if (prev !== null && prev.status === "running" && job.attempts > prev.attempts) {
                  reclaimedJobIds.add(job.id);
                }
              }
            }

            return claimed;
          }),
        completeJob: (workspaceId, jobId, expectedAttempts) =>
          Effect.gen(function* () {
            if (plantUnfencedLeaseBug && reclaimedJobIds.has(jobId)) {
              const cache = yield* WorkerStaleJobCache;
              const cached = cache?.get(jobId);
              if (cache !== null && cached !== undefined) {
                cache.set(jobId, { ...cached, lastError: null, status: "completed" });
              }
              yield* inner.completeJob(workspaceId, jobId, undefined);
              return;
            }

            yield* inner.completeJob(workspaceId, jobId, expectedAttempts);
          }),
        getEncryptedToken: (accountRefId) =>
          platform.transientVaultError
            ? Effect.fail(new OperationalStoreError({ reason: "Transient vault store outage" }))
            : inner.getEncryptedToken(accountRefId),
        getJob: (jobId) =>
          Effect.gen(function* () {
            const cache = yield* WorkerStaleJobCache;
            if (plantUnfencedLeaseBug && cache !== null && reclaimedJobIds.has(jobId)) {
              const cached = cache.get(jobId);
              if (cached !== undefined) {
                return cached;
              }
            }

            return yield* inner.getJob(jobId);
          }),
      };
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));

const makeFakeSocialAdapter = (
  platform: SocialPlatform,
  state: ExternalVerifyState,
): SocialPlatformAdapter => ({
  fetchNativePosts: () => Effect.succeed([]),
  platform,
  publish: () =>
    Effect.fail(
      new SocialAdapterError({
        kind: "content_rejected",
        platform,
        reason: "Not used by LiveVerificationWorker",
      }),
    ),
  verifyLive: (_credentials, externalPostId) =>
    Effect.gen(function* () {
      state.verifyCalls += 1;
      const capturedOutcome = externalPostId === "tt_ext_1" ? state.outcome1 : state.outcome2;

      // Realistic async platform API suspension window where leases expire and mutations race.
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;

      const resolved = Match.value(capturedOutcome).pipe(
        Match.when("public", (): Effect.Effect<LiveVerificationResult, SocialAdapterError> =>
          Effect.succeed({
            externalPostId,
            permalink: `https://tiktok.example/@tear/${externalPostId}`,
            platform,
            publiclyVisible: true,
            verified: true,
          }),
        ),
        Match.when("restricted", (): Effect.Effect<LiveVerificationResult, SocialAdapterError> =>
          Effect.succeed({
            externalPostId,
            platform,
            publiclyVisible: false,
            reason: "TikTok Direct Post downgraded to Self Only",
            verified: true,
          }),
        ),
        Match.when("rate_limited", (): Effect.Effect<LiveVerificationResult, SocialAdapterError> =>
          Effect.fail(
            new SocialAdapterError({
              kind: "rate_limited",
              platform,
              reason: "429 Too Many Requests",
            }),
          ),
        ),
        Match.when("network_error", (): Effect.Effect<LiveVerificationResult, SocialAdapterError> =>
          Effect.fail(
            new SocialAdapterError({
              kind: "network_error",
              platform,
              reason: "503 Network timeout",
            }),
          ),
        ),
        Match.when("not_found", (): Effect.Effect<LiveVerificationResult, SocialAdapterError> =>
          Effect.fail(
            new SocialAdapterError({
              kind: "content_rejected",
              platform,
              reason: "NotFound: post deleted on platform",
            }),
          ),
        ),
        Match.when("auth_expired", (): Effect.Effect<LiveVerificationResult, SocialAdapterError> =>
          Effect.fail(
            new SocialAdapterError({
              kind: "auth_expired",
              platform,
              reason: "401 OAuth token revoked",
            }),
          ),
        ),
        Match.exhaustive,
      );

      return yield* resolved;
    }),
});

const makeFakeSocialRegistryLayer = (
  state: ExternalVerifyState,
): Layer.Layer<SocialAdapterRegistry> => {
  const platforms: readonly SocialPlatform[] = [
    "bluesky",
    "facebook",
    "instagram",
    "linkedin",
    "threads",
    "tiktok",
    "x",
    "youtube",
  ];
  const adapters = new Map<SocialPlatform, SocialPlatformAdapter>();
  for (const p of platforms) {
    adapters.set(p, makeFakeSocialAdapter(p, state));
  }

  return Layer.succeed(SocialAdapterRegistry, {
    all: [...adapters.values()],
    get: (platform) => adapters.get(platform) ?? makeFakeSocialAdapter(platform, state),
  });
};

const refreshSnapshot = (app: VerifyApp): Effect.Effect<void, never, VerifyAppServices> =>
  Effect.gen(function* () {
    yield* app.runtimeControl.drain;
    const store = yield* OperationalStore;
    const postClient = yield* Post;
    const mailer = yield* Mailer;
    const peal = yield* PealApi.Client;

    const [job1, job2, post1State, post2State, sentEmails, connections] = yield* Effect.all(
      [
        store.getJob(JOB_1_ID).pipe(Effect.orElseSucceed(() => null)),
        store.getJob(JOB_2_ID).pipe(Effect.orElseSucceed(() => null)),
        postClient.get(POST_1_ID),
        postClient.get(POST_2_ID),
        mailer.getSentEmails,
        peal.WorkspaceConnections.get(WS_ID, { headers: app.ownerHeaders }).pipe(
          Effect.orElseSucceed(() => null),
        ),
      ],
      { concurrency: 6 },
    );

    let post1RestrictedEmails = 0;
    let post2RestrictedEmails = 0;
    for (const rec of sentEmails) {
      if (rec.email.kind === "postPublishFailed") {
        if (rec.email.postUrl.endsWith(`/publish/${POST_1_ID}`)) {
          post1RestrictedEmails += 1;
        }
        if (rec.email.postUrl.endsWith(`/publish/${POST_2_ID}`)) {
          post2RestrictedEmails += 1;
        }
      }
    }

    const post1Target = post1State._tag === "Existing" ? post1State.targets[TGT_1_ID] : undefined;
    const post2Target = post2State._tag === "Existing" ? post2State.targets[TGT_2_ID] : undefined;
    const ttConn = connections?.connections[SOC_TT_ID];

    app.snapshot = {
      accountConnected: ttConn !== undefined && ttConn.status !== "disconnected",
      job1:
        job1 !== null
          ? {
              attempts: job1.attempts,
              lastError: job1.lastError,
              maxAttempts: job1.maxAttempts,
              runAtMs: job1.runAtMs,
              status: job1.status,
            }
          : null,
      job2:
        job2 !== null
          ? {
              attempts: job2.attempts,
              lastError: job2.lastError,
              maxAttempts: job2.maxAttempts,
              runAtMs: job2.runAtMs,
              status: job2.status,
            }
          : null,
      outcome1: app.platform.outcome1,
      outcome2: app.platform.outcome2,
      post1LiveVerification: post1Target?.liveVerification ?? null,
      post1RestrictedEmails,
      post2LiveVerification: post2Target?.liveVerification ?? null,
      post2RestrictedEmails,
      post2Status: post2State._tag === "Existing" ? post2State.status : null,
      post2TargetPresent: post2Target !== undefined,
      transientVaultError: app.platform.transientVaultError,
      verifyCalls: app.platform.verifyCalls,
    };
  });

const runOnApp = <A>(
  app: VerifyApp,
  label: string,
  effect: Effect.Effect<A, never, VerifyAppServices>,
): Promise<A> =>
  app.scheduler.run(
    effect.pipe(Effect.provideContext(Context.merge(app.services, app.scheduler.runtime.context))),
    { label },
  );

const verifyHost = host<VerifyApp, Act, typeof ReplySchema.Type, Snap>({
  act: (app, action) =>
    Match.value(action).pipe(
      Match.when({ op: "runVerify" }, (a) =>
        runOnApp(
          app,
          `runVerify:${a.worker}`,
          Effect.gen(function* () {
            const summary = yield* Effect.acquireUseRelease(
              Effect.sync(() => {
                app.platform.activeVerifyWorkers += 1;
              }),
              () =>
                runLiveVerificationOnce(10).pipe(
                  Effect.provideService(WorkerStaleJobCache, new Map<string, ScheduledJobRecord>()),
                ),
              () =>
                Effect.sync(() => {
                  app.platform.activeVerifyWorkers = Math.max(
                    0,
                    app.platform.activeVerifyWorkers - 1,
                  );
                }),
            );
            yield* refreshSnapshot(app);

            return {
              checked: summary.checked,
              kind: "verify" as const,
              restrictedCount: summary.restrictedCount,
              verifiedPublicCount: summary.verifiedPublicCount,
              worker: a.worker,
            };
          }),
        ),
      ),
      Match.when({ op: "enqueueVerify" }, (a) =>
        runOnApp(
          app,
          `enqueueVerify:${a.post}`,
          Effect.gen(function* () {
            const store = yield* OperationalStore;
            const nowMs = yield* Clock.currentTimeMillis;
            const isPost1 = a.post === "post_1";

            yield* store
              .enqueueJob({
                fingerprint: null,
                id: isPost1 ? JOB_1_ID : JOB_2_ID,
                kind: "liveVerification",
                maxAttempts: a.maxAttempts,
                payloadJson: JSON.stringify({
                  externalPostId: isPost1 ? "tt_ext_1" : "tt_ext_2",
                  platform: "tiktok",
                  postId: isPost1 ? POST_1_ID : POST_2_ID,
                  socialAccountId: SOC_TT_ID,
                  targetId: isPost1 ? TGT_1_ID : TGT_2_ID,
                  workspaceId: WS_ID,
                }),
                runAtMs: nowMs,
                targetRef: isPost1 ? TGT_1_ID : TGT_2_ID,
                workspaceId: WS_ID,
              })
              .pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "advanceClock" }, (a) =>
        runOnApp(
          app,
          "advanceClock",
          Effect.gen(function* () {
            app.scheduler.runtime.advanceClockByMs(a.deltaMs);
            yield* Effect.yieldNow;
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "setOutcome" }, (a) =>
        runOnApp(
          app,
          `setOutcome:${a.post}`,
          Effect.gen(function* () {
            if (a.post === "post_1") {
              app.platform.outcome1 = a.outcome;
            } else {
              app.platform.outcome2 = a.outcome;
            }
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "runVerifyAfterLeaseExpiry" }, (a) =>
        runOnApp(
          app,
          `runVerifyAfterLeaseExpiry:${a.post}`,
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;
            app.scheduler.runtime.advanceClockByMs(360_000);
            if (a.post === "post_1") {
              app.platform.outcome1 = a.nextOutcome;
            } else {
              app.platform.outcome2 = a.nextOutcome;
            }
            const summary = yield* Effect.acquireUseRelease(
              Effect.sync(() => {
                app.platform.activeVerifyWorkers += 1;
              }),
              () =>
                runLiveVerificationOnce(10).pipe(
                  Effect.provideService(WorkerStaleJobCache, new Map<string, ScheduledJobRecord>()),
                ),
              () =>
                Effect.sync(() => {
                  app.platform.activeVerifyWorkers = Math.max(
                    0,
                    app.platform.activeVerifyWorkers - 1,
                  );
                }),
            );
            yield* refreshSnapshot(app);

            return {
              checked: summary.checked,
              kind: "verify" as const,
              restrictedCount: summary.restrictedCount,
              verifiedPublicCount: summary.verifiedPublicCount,
              worker: "reclaim",
            };
          }),
        ),
      ),
      Match.when({ op: "setTransientVaultError" }, (a) =>
        runOnApp(
          app,
          "setTransientVaultError",
          Effect.gen(function* () {
            app.platform.transientVaultError = a.enabled;
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "disconnectAccount" }, (a) =>
        runOnApp(
          app,
          "disconnectAccount",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;

            yield* peal
              .DisconnectSocialAccount(
                new DisconnectSocialAccount({
                  socialAccountId: SOC_TT_ID,
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;
            yield* vault.deleteCredential(WS_ID, SOC_TT_ID).pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "reconnectAccount" }, (a) =>
        runOnApp(
          app,
          "reconnectAccount",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;

            yield* peal
              .ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: "Tear TikTok",
                  externalAccountId: "tt_acct_1",
                  handle: "@tear_tt",
                  loginKind: null,
                  platform: "tiktok",
                  socialAccountId: SOC_TT_ID,
                  tokenExpiresAt: null,
                  vaultRef: "vault/tt/1",
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;
            yield* vault
              .storeSocialCredential({
                accountRefId: SOC_TT_ID,
                credentials: {
                  accessToken: Redacted.make("tt_secret_token"),
                  externalAccountId: "tt_acct_1",
                  handle: "@tear_tt",
                },
                expiresAtMs: null,
                platform: "tiktok",
                refreshToken: null,
                scopes: "video.publish",
                workspaceId: WS_ID,
                xAnalyticsOptIn: false,
              })
              .pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "dropPost2Target" }, (a) =>
        runOnApp(
          app,
          "dropPost2Target",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;

            yield* peal
              .UpdatePost(
                new UpdatePost({
                  parts: [{ mediaIds: [], text: "Post 2 target retargeted" }],
                  postId: POST_2_ID,
                  targets: [
                    {
                      platform: "tiktok",
                      socialAccountId: SOC_TT_ID,
                      targetId: TGT_2_ALT_ID,
                    },
                  ],
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "cancelPost2" }, (a) =>
        runOnApp(
          app,
          "cancelPost2",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;

            yield* peal
              .CancelPost(new CancelPost({ postId: POST_2_ID, workspaceId: WS_ID }), {
                headers: app.ownerHeaders,
              })
              .pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.exhaustive,
    ),
  close: async (app) => {
    await Effect.runPromise(Scope.close(app.scope, Exit.void));
    app.scheduler.teardown();
  },
  observe: (app) => app.snapshot,
  open: async (ctx) => {
    const scheduler = new EffectHostScheduler({
      autoAdvance: false,
      maxOpsBeforeYield: 2048,
      runtime: {
        epochMillis: BASE_EPOCH_MS,
        seedWallClockAndCrypto: true,
      },
      seed: ctx.seed,
    });

    const platform: ExternalVerifyState = {
      activeVerifyWorkers: 0,
      outcome1: "restricted",
      outcome2: "restricted",
      transientVaultError: false,
      verifyCalls: 0,
    };

    const nowMs = () => BASE_EPOCH_MS + Number(scheduler.runtime.nowNs() / 1_000_000n);
    const runtimeHarness = makePealRuntimeInMemory({ manual: true, now: nowMs });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const storeLayer = makeFaultableStoreLayer(platform, ctx.bug === PLANTED_BUG_NAME);
    const baseInfra = Layer.mergeAll(
      ServerConfigTest({ appUrl: "https://app.peal.example" }),
      storeLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      makeFakeSocialRegistryLayer(platform),
    );
    const vaultRaw = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const vaultLayer = wrapLocalIoVault(scheduler).pipe(Layer.provide(vaultRaw));
    const infraWithVault = Layer.mergeAll(baseInfra, vaultLayer);
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      adExec.layer,
    ).pipe(Layer.provide(infraWithVault));
    const fullLayer = Layer.mergeAll(
      infraWithVault,
      externals,
      runtimeHarness.layer.pipe(Layer.provide(externals)),
    ).pipe(Layer.provideMerge(Layer.succeed(Clock.Clock, scheduler.runtime.clock)));

    const scope = await Effect.runPromise(Scope.make());
    const services = await Effect.runPromise(Layer.buildWithScope(fullLayer, scope));
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });
    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });

    const app: VerifyApp = {
      ownerHeaders,
      platform,
      runtimeControl: runtimeHarness.control,
      scheduler,
      scope,
      services,
      snapshot: initialSnap(),
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const store = yield* OperationalStore;
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;

        yield* store.upsertMembership({
          email: "owner@verify.example",
          mfaEnabled: true,
          name: "Verify Owner",
          role: "owner",
          userId: OWNER_ID,
          workspaceId: WS_ID,
        });
        yield* auth.registerSession({
          secondFactor: true,
          token: "tok_person",
          userId: OWNER_ID,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "tok_owner",
          userId: OWNER_ID,
          workspaceId: WS_ID,
        });

        const systemHeaders = yield* auth.internalSystemHeaders("tear-boot");

        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Tear Verify Workspace",
            ownerId: OWNER_ID,
            slug: "tear-verify",
            timeZone: TimeZone.make("UTC"),
            workspaceId: WS_ID,
          }),
          { headers: personHeaders },
        );
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Tear TikTok",
            externalAccountId: "tt_acct_1",
            handle: "@tear_tt",
            loginKind: null,
            platform: "tiktok",
            socialAccountId: SOC_TT_ID,
            tokenExpiresAt: null,
            vaultRef: "vault/tt/1",
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* vault.storeSocialCredential({
          accountRefId: SOC_TT_ID,
          credentials: {
            accessToken: Redacted.make("tt_secret_token"),
            externalAccountId: "tt_acct_1",
            handle: "@tear_tt",
          },
          expiresAtMs: null,
          platform: "tiktok",
          refreshToken: null,
          scopes: "video.publish",
          workspaceId: WS_ID,
          xAnalyticsOptIn: false,
        });

        // Post 1: Published TikTok post awaiting 5-minute live visibility verification.
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "verify_post_1_key",
            parts: [{ mediaIds: [], text: "Published TikTok clip #1" }],
            postId: POST_1_ID,
            targets: [{ platform: "tiktok", socialAccountId: SOC_TT_ID, targetId: TGT_1_ID }],
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: POST_1_ID,
            revision: 0,
            scheduledAt: DateTime.makeUnsafe(BASE_EPOCH_MS),
            timeZone: TimeZone.make("UTC"),
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.StartPostPublishing(
          new StartPostPublishing({ postId: POST_1_ID, workspaceId: WS_ID }),
          { headers: ownerHeaders },
        );
        yield* peal.RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: null,
            liveVerification: "pending",
            permalink: "https://tiktok.example/@tear/tt_ext_1",
            platformPostId: "tt_ext_1",
            postId: POST_1_ID,
            status: "published",
            targetId: TGT_1_ID,
            workspaceId: WS_ID,
          }),
          { headers: systemHeaders },
        );

        // Post 2: Scheduled TikTok post that can be cancelled or retargeted while verification races.
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: "verify_post_2_key",
            parts: [{ mediaIds: [], text: "Mutable TikTok clip #2" }],
            postId: POST_2_ID,
            targets: [{ platform: "tiktok", socialAccountId: SOC_TT_ID, targetId: TGT_2_ID }],
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.SchedulePost(
          new SchedulePost({
            postId: POST_2_ID,
            revision: 0,
            scheduledAt: DateTime.makeUnsafe(BASE_EPOCH_MS + 60_000),
            timeZone: TimeZone.make("UTC"),
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );

        yield* store.enqueueJob({
          fingerprint: null,
          id: JOB_1_ID,
          kind: "liveVerification",
          maxAttempts: 2,
          payloadJson: JSON.stringify({
            externalPostId: "tt_ext_1",
            platform: "tiktok",
            postId: POST_1_ID,
            socialAccountId: SOC_TT_ID,
            targetId: TGT_1_ID,
            workspaceId: WS_ID,
          }),
          runAtMs: BASE_EPOCH_MS,
          targetRef: TGT_1_ID,
          workspaceId: WS_ID,
        });

        yield* refreshSnapshot(app);
      }).pipe(Effect.provideContext(services)),
    );

    return app;
  },
  scheduler: (app) => app.scheduler,
});

export default test<Act, State, { readonly verify: typeof verifyHost }>({
  act(w, action) {
    if (w.state.lastStep !== w.step) {
      const snap = w.snapshots.verify;
      w.state.lastStep = w.step;
      w.state.accountDisconnectedBeforeStep = !snap.accountConnected;
      w.state.accountReconnectedInStep = false;
      w.state.prevVerifyCalls = snap.verifyCalls;
      w.state.outcome1BeforeStep = snap.outcome1;
      w.state.outcome1ChangedInStep = false;
      w.state.post1RestrictedBeforeStep = snap.post1LiveVerification === "restrictedOrPrivate";
      w.state.prevPost1Emails = snap.post1RestrictedEmails;
      w.state.post2CancelledBeforeStep = snap.post2Status === "cancelled";
      w.state.post2DroppedBeforeStep = !snap.post2TargetPresent;
      w.state.post2EmailsBeforeStep = snap.post2RestrictedEmails;
      w.state.vaultErrorBeforeStep = snap.transientVaultError;
      w.state.vaultErrorClearedInStep = false;
      w.state.job1CompletedBeforeStep = snap.job1?.status === "completed";
      w.state.job1FailedBeforeStep = snap.job1?.status === "failed";
      w.state.job2CompletedBeforeStep = snap.job2?.status === "completed";
      w.state.job2FailedBeforeStep = snap.job2?.status === "failed";
    }

    if (action.op === "reconnectAccount") {
      w.state.accountReconnectedInStep = true;
    }
    if (
      (action.op === "setOutcome" && action.post === "post_1") ||
      (action.op === "runVerifyAfterLeaseExpiry" && action.post === "post_1")
    ) {
      w.state.outcome1ChangedInStep = true;
    }
    if (action.op === "setTransientVaultError" && !action.enabled) {
      w.state.vaultErrorClearedInStep = true;
    }
    if (action.op === "enqueueVerify") {
      const snap = w.snapshots.verify;
      const existing = action.post === "post_1" ? snap.job1 : snap.job2;
      if (existing === null || (existing.status !== "completed" && existing.status !== "running")) {
        w.state.totalJobsEnqueued += 1;
      }
    }

    w.hosts.verify.send(action);
  },
  bug: PLANTED_BUG_NAME,
  check(w) {
    const snap = w.snapshots.verify;

    if (snap.job1 !== null) {
      assert(
        snap.job1.attempts <= snap.job1.maxAttempts,
        "job1-attempts-within-max",
        `Job 1 exceeded maxAttempts (${String(snap.job1.attempts)} > ${String(snap.job1.maxAttempts)})`,
      );
    }

    if (snap.job2 !== null) {
      assert(
        snap.job2.attempts <= snap.job2.maxAttempts,
        "job2-attempts-within-max",
        `Job 2 exceeded maxAttempts (${String(snap.job2.attempts)} > ${String(snap.job2.maxAttempts)})`,
      );
    }

    if (w.state.job1CompletedAttempts !== null && snap.job1 !== null) {
      expect(snap.job1.status, "job1-completed-stays-completed").toEqual("completed");
      expect(snap.job1.attempts, "job1-completed-attempts-frozen").toEqual(
        w.state.job1CompletedAttempts,
      );
    }

    if (w.state.job2CompletedAttempts !== null && snap.job2 !== null) {
      expect(snap.job2.status, "job2-completed-stays-completed").toEqual("completed");
      expect(snap.job2.attempts, "job2-completed-attempts-frozen").toEqual(
        w.state.job2CompletedAttempts,
      );
    }

    if (w.state.post1SettledState !== null) {
      expect(snap.post1LiveVerification, "post1-terminal-verification-immutable").toEqual(
        w.state.post1SettledState,
      );
    }

    assert(
      snap.post1RestrictedEmails <= 1,
      "post1-restricted-alert-at-most-once",
      `Duplicate restricted alert emails sent for post_1 (${String(snap.post1RestrictedEmails)})`,
    );

    if (snap.post1LiveVerification === "verifiedPublic") {
      expect(snap.post1RestrictedEmails, "verified-public-never-sends-restricted-alert").toEqual(0);
    }

    if (w.state.post2DroppedBeforeStep) {
      expect(snap.post2RestrictedEmails, "dropped-target-never-alerts-owner").toEqual(
        w.state.post2EmailsBeforeStep,
      );
    }

    if (w.state.post2CancelledBeforeStep) {
      expect(snap.post2RestrictedEmails, "cancelled-post-never-alerts-owner").toEqual(
        w.state.post2EmailsBeforeStep,
      );
    }

    if (
      w.state.outcome1BeforeStep === "rate_limited" &&
      !w.state.outcome1ChangedInStep &&
      !w.state.post1RestrictedBeforeStep
    ) {
      assert(
        snap.post1LiveVerification !== "restrictedOrPrivate",
        "rate-limit-never-marks-restricted",
        "Transient 429 rate_limited wrongly transitioned post_1 to restrictedOrPrivate",
      );
      expect(snap.post1RestrictedEmails, "rate-limit-never-sends-alert-email").toEqual(
        w.state.prevPost1Emails,
      );
    }

    if (
      w.state.outcome1BeforeStep === "not_found" &&
      !w.state.outcome1ChangedInStep &&
      w.state.post1SettledState === null
    ) {
      assert(
        snap.post1LiveVerification !== "verifiedPublic" &&
          snap.post1LiveVerification !== "restrictedOrPrivate",
        "not-found-never-marks-verified-or-restricted",
        `Deleted/404 post_1 wrongly transitioned to ${String(snap.post1LiveVerification)}`,
      );
    }

    if (
      w.state.vaultErrorBeforeStep &&
      !w.state.vaultErrorClearedInStep &&
      !w.state.job1CompletedBeforeStep &&
      snap.job1 !== null
    ) {
      assert(
        snap.job1.status !== "completed",
        "transient-vault-error-never-marks-completed",
        "Transient vault error wrongly marked job_1 completed",
      );
      if (!w.state.job1FailedBeforeStep && snap.job1.attempts >= snap.job1.maxAttempts) {
        expect(snap.job1.status, "transient-vault-final-attempt-dead-letters").toEqual("failed");
        assert(
          snap.job1.lastError !== null &&
            snap.job1.lastError.includes("Transient vault store outage"),
          "transient-vault-dead-letter-records-error",
          `Expected transient vault outage lastError on dead-lettered job_1, got ${String(snap.job1.lastError)}`,
        );
      }
    }

    if (
      w.state.vaultErrorBeforeStep &&
      !w.state.vaultErrorClearedInStep &&
      !w.state.job2CompletedBeforeStep &&
      snap.job2 !== null
    ) {
      assert(
        snap.job2.status !== "completed",
        "job2-transient-vault-error-never-marks-completed",
        "Transient vault error wrongly marked job_2 completed",
      );
      if (!w.state.job2FailedBeforeStep && snap.job2.attempts >= snap.job2.maxAttempts) {
        expect(snap.job2.status, "job2-transient-vault-final-attempt-dead-letters").toEqual(
          "failed",
        );
      }
    }

    if (w.state.accountDisconnectedBeforeStep && !w.state.accountReconnectedInStep) {
      expect(snap.verifyCalls, "disconnected-account-blocks-verify-call").toEqual(
        w.state.prevVerifyCalls,
      );
    }

    assert(
      w.state.totalTerminalCommits <= w.state.totalJobsEnqueued,
      "at-most-one-terminal-commit-per-job",
      `Terminal verification commits (${String(w.state.totalTerminalCommits)}) exceeded enqueued jobs (${String(w.state.totalJobsEnqueued)})`,
    );
  },
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.verify;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "runVerify", worker: "w1" }, 6),
      choice<Act>({ op: "runVerify", worker: "w2" }, 6),
      choice<Act>({ deltaMs: 60_000, op: "advanceClock" }, 3),
      choice<Act>({ deltaMs: 360_000, op: "advanceClock" }, 4),
      choice<Act>({ op: "setOutcome", outcome: "public", post: "post_1" }, 2),
      choice<Act>({ op: "setOutcome", outcome: "restricted", post: "post_1" }, 2),
      choice<Act>({ op: "setOutcome", outcome: "rate_limited", post: "post_1" }, 2),
      choice<Act>({ op: "setOutcome", outcome: "network_error", post: "post_1" }),
      choice<Act>({ op: "setOutcome", outcome: "not_found", post: "post_1" }),
      choice<Act>({ op: "setOutcome", outcome: "auth_expired", post: "post_1" }),
      choice<Act>({ nextOutcome: "public", op: "runVerifyAfterLeaseExpiry", post: "post_1" }, 4),
      choice<Act>(
        { nextOutcome: "restricted", op: "runVerifyAfterLeaseExpiry", post: "post_1" },
        3,
      ),
      choice<Act>(
        { enabled: !snap.transientVaultError, op: "setTransientVaultError" },
        snap.transientVaultError ? 1 : 4,
      ),
    ];

    if (snap.job2 === null) {
      list.push(choice<Act>({ maxAttempts: 2, op: "enqueueVerify", post: "post_2" }, 2));
    }

    if (snap.accountConnected) {
      list.push(choice<Act>({ op: "disconnectAccount" }));
    } else {
      list.push(choice<Act>({ op: "reconnectAccount" }, 2));
    }

    if (snap.post2Status !== "cancelled" && snap.post2TargetPresent) {
      list.push(choice<Act>({ op: "dropPost2Target" }, 2));
      list.push(choice<Act>({ op: "cancelPost2" }, 2));
    }

    return list;
  },
  concurrency: 3,
  hosts: { verify: verifyHost },
  id: "live-verification-worker-concurrency",
  maxSteps: 16,
  reply(w, _sent, rawReply) {
    const decoded = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(decoded)) {
      return;
    }

    const reply = decoded.value;
    const snap = w.snapshots.verify;

    if (reply.kind === "verify") {
      assert(
        reply.verifiedPublicCount >= 0 && reply.restrictedCount >= 0 && reply.checked >= 0,
        "verify-counts-non-negative",
        "Verification run summary reported negative counts",
      );
      assert(
        reply.verifiedPublicCount + reply.restrictedCount <= reply.checked,
        "verify-outcomes-bounded-by-checked",
        `verifiedPublic (${String(reply.verifiedPublicCount)}) + restricted (${String(reply.restrictedCount)}) > checked (${String(reply.checked)})`,
      );
      w.state.totalTerminalCommits += reply.verifiedPublicCount + reply.restrictedCount;
    }

    if (snap.job1 !== null && snap.job1.status === "completed") {
      if (w.state.job1CompletedAttempts === null) {
        w.state.job1CompletedAttempts = snap.job1.attempts;
      }
      if (
        w.state.post1SettledState === null &&
        snap.post1LiveVerification !== null &&
        snap.post1LiveVerification !== "pending"
      ) {
        w.state.post1SettledState = snap.post1LiveVerification;
      }
    }

    if (snap.job2 !== null && snap.job2.status === "completed") {
      if (w.state.job2CompletedAttempts === null) {
        w.state.job2CompletedAttempts = snap.job2.attempts;
      }
    }
  },
  state: () => ({
    accountDisconnectedBeforeStep: false,
    accountReconnectedInStep: false,
    job1CompletedAttempts: null,
    job1CompletedBeforeStep: false,
    job1FailedBeforeStep: false,
    job2CompletedAttempts: null,
    job2CompletedBeforeStep: false,
    job2FailedBeforeStep: false,
    lastStep: -1,
    outcome1BeforeStep: "restricted",
    outcome1ChangedInStep: false,
    post1RestrictedBeforeStep: false,
    post1SettledState: null,
    post2CancelledBeforeStep: false,
    post2DroppedBeforeStep: false,
    post2EmailsBeforeStep: 0,
    prevPost1Emails: 0,
    prevVerifyCalls: 0,
    totalJobsEnqueued: 1,
    totalTerminalCommits: 0,
    vaultErrorBeforeStep: false,
    vaultErrorClearedInStep: false,
  }),
});
