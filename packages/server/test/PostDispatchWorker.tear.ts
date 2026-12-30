import { EffectHostScheduler } from "@anomaly/tear/host/effect";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import {
  CancelPost,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  RetryTarget,
  SchedulePost,
  UpdatePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type {
  PublishPostInput,
  SocialAdapterErrorKind,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive, encryptSecret } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS } from "../src/db/OperationalStoreTypes.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import type { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import {
  PUBLISH_DEDUPE_WINDOW_MS,
  PublishDispatcherLive,
  runPostDispatchOnce,
} from "../src/workers/PostDispatchWorker.ts";

const WORKSPACE_ID = WorkspaceId.make("ws_tear");
const OWNER_ID = UserId.make("usr_tear_owner");
const OWNER_EMAIL = "owner@tear.example";
const ACCOUNT_A = SocialAccountId.make("soc_a");
const ACCOUNT_B = SocialAccountId.make("soc_b");
const INITIAL_NOW_MS = 1_700_000_000_000;
const LEASE_EXPIRY_WAIT_MS = DEFAULT_JOB_LEASE_MS + 1_000;
const SLOW_PUBLISH_DURATION_MS = DEFAULT_JOB_LEASE_MS + 10_000;
const SHARED_TEXT = "shared_promo_copy";
const MAX_POSTS = 4;
const TEST_ENCRYPTION_KEY = "peal-tear-post-dispatch-encryption-key-32bytes";
let aesWarmupPromise: Promise<string> | null = null;

type AccountKey = "soc_a" | "soc_b";
type TextKind = "shared" | "unique";
type TargetShape = "a" | "ab";

type AdapterMode =
  | "ok"
  | "ok_with_warning"
  | "rate_limited"
  | "network_error"
  | "content_rejected"
  | "auth_expired"
  | "slow_ok"
  | "slow_rate_limited";

type Act =
  | {
      readonly op: "createAndSchedule";
      readonly postId: string;
      readonly targets: TargetShape;
      readonly textKind: TextKind;
    }
  | { readonly op: "dispatch"; readonly worker: "w1" | "w2" }
  | { readonly delayMs: number; readonly op: "delayedDispatch" }
  | { readonly op: "cancelPost"; readonly postId: string }
  | {
      readonly op: "editPost";
      readonly postId: string;
      readonly textKind: TextKind;
    }
  | { readonly op: "reschedulePost"; readonly postId: string }
  | { readonly op: "retryTarget"; readonly postId: string; readonly target: "a" | "b" }
  | { readonly account: AccountKey; readonly mode: AdapterMode; readonly op: "setAdapterMode" }
  | { readonly deltaMs: number; readonly op: "advanceTime" };

const ReplySchema = Schema.Union([
  Schema.Struct({
    accepted: Schema.Boolean,
    kind: Schema.Literal("createAndSchedule"),
    postId: Schema.String,
    targets: Schema.Literals(["a", "ab"]),
    text: Schema.String,
  }),
  Schema.Struct({
    completedJobs: Schema.Int,
    deduplicatedTargets: Schema.Int,
    failedTargets: Schema.Int,
    kind: Schema.Literal("dispatch"),
    publishedTargets: Schema.Int,
    retriedJobs: Schema.Int,
  }),
  Schema.Struct({
    accepted: Schema.Boolean,
    kind: Schema.Literal("cancel"),
    postId: Schema.String,
    seqAtCancel: Schema.Int,
  }),
  Schema.Struct({
    accepted: Schema.Boolean,
    kind: Schema.Literal("edit"),
    postId: Schema.String,
    seqAtEdit: Schema.Int,
    text: Schema.String,
  }),
  Schema.Struct({
    accepted: Schema.Boolean,
    kind: Schema.Literal("reschedule"),
    postId: Schema.String,
  }),
  Schema.Struct({
    accepted: Schema.Boolean,
    kind: Schema.Literal("retryTarget"),
    postId: Schema.String,
    target: Schema.Literals(["a", "b"]),
  }),
  Schema.Struct({
    account: Schema.Literals(["soc_a", "soc_b"]),
    kind: Schema.Literal("mode"),
    mode: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("time"),
    nowMs: Schema.Finite,
  }),
]);

interface PublishLogEntry {
  readonly accountId: AccountKey;
  readonly atMs: number;
  readonly hasWarning?: boolean;
  readonly outcome: "published" | SocialAdapterErrorKind;
  readonly seq: number;
  readonly text: string;
}

interface JobSnap {
  readonly attempts: number;
  readonly lastError: string | null;
  readonly maxAttempts: number;
  readonly runAtMs: number;
  readonly status: string;
}

interface PostSnap {
  readonly status: string;
  readonly targetAccounts: readonly AccountKey[];
  readonly targetStatuses: Readonly<Partial<Record<"a" | "b", string>>>;
  readonly text: string;
}

interface Snap {
  readonly adapterModes: Readonly<Record<AccountKey, AdapterMode>>;
  readonly connectionStatuses: Readonly<Record<AccountKey, string>>;
  readonly jobs: Readonly<Record<string, JobSnap>>;
  readonly nowMs: number;
  readonly posts: Readonly<Record<string, PostSnap>>;
  readonly publishLog: readonly PublishLogEntry[];
  readonly unconfirmedAlertCount: number;
  readonly warningAlertCount: number;
}

interface State {
  readonly backedOffJobs: Record<string, { readonly attempts: number; readonly runAtMs: number }>;
  readonly cancelledPosts: Record<string, number>;
  readonly postMeta: Record<
    string,
    {
      readonly currentText: string;
      readonly isUnique: boolean;
      readonly targets: TargetShape;
    }
  >;
  readonly publishedPosts: string[];
  reportedPublishedTargets: number;
  sawAmbiguousOrSlowMode: boolean;
  readonly staleUniqueTexts: {
    readonly postId: string;
    readonly seqAtEdit: number;
    readonly text: string;
  }[];
  nextPost: number;
  stepStartNowMs: number;
}

type AppServices =
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AuthService
  | Mailer
  | PublicHttp
  | ServerConfig
  | typeof PealApi.Client.Identifier;

interface WorkerApp {
  readonly adapterModes: Record<AccountKey, AdapterMode>;
  editSeq: number;
  readonly knownPostIds: Set<string>;
  readonly managedRuntime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly ownerHeaders: Headers.Headers;
  readonly publishLog: PublishLogEntry[];
  readonly restoreCrypto: () => void;
  readonly sched: EffectHostScheduler;
  readonly seqRef: { current: number };
  readonly services: Context.Context<AppServices>;
  snapshot: Snap;
}

// Track WebCrypto subtle promises on the active trial's EffectHostScheduler so OS thread-pool
// SHA-256 / AES-GCM completions register as local I/O and never race scheduler choice points.
let activeTrialScheduler: EffectHostScheduler | null = null;
let installedDigest: SubtleCrypto["digest"] | null = null;
let installedEncrypt: SubtleCrypto["encrypt"] | null = null;
let installedDecrypt: SubtleCrypto["decrypt"] | null = null;

const isInstalledSubtleMethod = <K extends "digest" | "encrypt" | "decrypt">(
  target: SubtleCrypto,
  key: K,
  expected: SubtleCrypto[K] | null,
): boolean => expected !== null && Object.getOwnPropertyDescriptor(target, key)?.value === expected;

const patchSubtleForTrial = (sched: EffectHostScheduler): (() => void) => {
  activeTrialScheduler = sched;
  const subtle = globalThis.crypto.subtle;

  if (!isInstalledSubtleMethod(subtle, "digest", installedDigest)) {
    const baseDigest = subtle.digest.bind(subtle);
    const wrappedDigest: SubtleCrypto["digest"] = (...args) => {
      const promise = baseDigest(...args);
      activeTrialScheduler?.trackLocalIo(promise, "crypto:digest");

      return promise;
    };
    installedDigest = wrappedDigest;
    subtle.digest = wrappedDigest;
  }

  if (!isInstalledSubtleMethod(subtle, "encrypt", installedEncrypt)) {
    const baseEncrypt = subtle.encrypt.bind(subtle);
    const wrappedEncrypt: SubtleCrypto["encrypt"] = (...args) => {
      const promise = baseEncrypt(...args);
      activeTrialScheduler?.trackLocalIo(promise, "crypto:encrypt");

      return promise;
    };
    installedEncrypt = wrappedEncrypt;
    subtle.encrypt = wrappedEncrypt;
  }

  if (!isInstalledSubtleMethod(subtle, "decrypt", installedDecrypt)) {
    const baseDecrypt = subtle.decrypt.bind(subtle);
    const wrappedDecrypt: SubtleCrypto["decrypt"] = (...args) => {
      const promise = baseDecrypt(...args);
      activeTrialScheduler?.trackLocalIo(promise, "crypto:decrypt");

      return promise;
    };
    installedDecrypt = wrappedDecrypt;
    subtle.decrypt = wrappedDecrypt;
  }

  return () => {
    if (activeTrialScheduler === sched) {
      activeTrialScheduler = null;
    }
  };
};

const jobIdForPost = (postId: string): string => publishJobId(WORKSPACE_ID, postId).id;

const accountKeyForExternalId = (externalAccountId: string): AccountKey =>
  externalAccountId === "did:plc:tear_a" ? "soc_a" : "soc_b";

const makeTargetSpecs = (postId: string, targets: TargetShape) => {
  const targetA = {
    platform: "bluesky" as const,
    socialAccountId: ACCOUNT_A,
    targetId: PostTargetId.make(`tgt_${postId}_a`),
  };
  if (targets === "a") {
    return [targetA];
  }

  return [
    targetA,
    {
      platform: "linkedin" as const,
      socialAccountId: ACCOUNT_B,
      targetId: PostTargetId.make(`tgt_${postId}_b`),
    },
  ];
};

const makeUniqueText = (postId: string, version: number): string =>
  `unique_${postId}_v${String(version)}`;

const makePlantedNonAtomicFingerprintStoreLayer = (): Layer.Layer<OperationalStore> =>
  Layer.effect(
    OperationalStore,
    Effect.gen(function* () {
      const inner = yield* OperationalStore;
      // Planted bug: non-atomic check-then-act on publish fingerprints (peek -> yield -> record)
      // instead of atomic Ref.modify / PostgreSQL ON CONFLICT DO NOTHING.
      const seenFingerprints = new Map<
        string,
        {
          readonly confirmed: boolean;
          readonly expiresAtMs: number;
          readonly postId: string;
          readonly targetId: string;
        }
      >();

      return {
        ...inner,
        checkAndRecordFingerprint: (input) =>
          Effect.gen(function* () {
            const existing = seenFingerprints.get(input.fingerprint);
            // Simulate a 1ms non-atomic DB SELECT-then-INSERT window so overlapping fibers both pass.
            yield* Effect.sleep(Duration.millis(1));
            if (existing !== undefined) {
              return {
                confirmed: existing.confirmed,
                duplicate: true,
                existingPostId: existing.postId,
                existingTargetId: existing.targetId,
              };
            }
            seenFingerprints.set(input.fingerprint, {
              confirmed: false,
              expiresAtMs: INITIAL_NOW_MS + input.ttlMs,
              postId: input.postId,
              targetId: input.targetId,
            });

            return {
              confirmed: false,
              duplicate: false,
              existingPostId: null,
              existingTargetId: null,
            };
          }),
        confirmPublishFingerprint: ({ fingerprint }) =>
          Effect.sync(() => {
            const existing = seenFingerprints.get(fingerprint);
            if (existing !== undefined) {
              seenFingerprints.set(fingerprint, { ...existing, confirmed: true });
            }
          }),
        releaseFingerprint: (fingerprint, postId) =>
          Effect.sync(() => {
            const existing = seenFingerprints.get(fingerprint);
            if (existing !== undefined && existing.postId === postId) {
              seenFingerprints.delete(fingerprint);
            }
          }),
      };
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));

const makeFakeSocialAdapterRegistry = (input: {
  readonly adapterModes: Record<AccountKey, AdapterMode>;
  readonly getNowMs: () => number;
  readonly nextSeq: () => number;
  readonly publishLog: PublishLogEntry[];
}): Layer.Layer<SocialAdapterRegistry> => {
  const makeAdapter = (platform: SocialPlatform): SocialPlatformAdapter => ({
    fetchNativePosts: () => Effect.succeed([]),
    platform,
    publish: (pub: PublishPostInput) =>
      Effect.gen(function* () {
        const accountId = accountKeyForExternalId(pub.credentials.externalAccountId);
        const mode = input.adapterModes[accountId];

        if (mode === "slow_ok" || mode === "slow_rate_limited") {
          yield* Effect.sleep(Duration.millis(SLOW_PUBLISH_DURATION_MS));
        } else {
          yield* Effect.yieldNow;
        }

        const atMs = input.getNowMs();
        const seq = input.nextSeq();

        if (mode === "ok" || mode === "ok_with_warning" || mode === "slow_ok") {
          const hasWarning = mode === "ok_with_warning";
          input.publishLog.push({
            accountId,
            atMs,
            ...(hasWarning ? { hasWarning: true } : {}),
            outcome: "published",
            seq,
            text: pub.text,
          });

          return {
            externalPostId: `ext_${accountId}_${String(seq)}`,
            liveVerified: true,
            mode: "direct" as const,
            permalink: `https://social.tear.example/${accountId}/${String(seq)}`,
            platform,
            threadIds: [],
            warnings: hasWarning ? ["Optional first comment failed on platform"] : [],
          };
        }

        let errKind: SocialAdapterErrorKind = "rate_limited";
        let reason = "429 Too Many Requests";
        if (mode === "network_error") {
          errKind = "network_error";
          reason = "504 Gateway Timeout";
        } else if (mode === "content_rejected") {
          errKind = "content_rejected";
          reason = "422 Content rejected by platform";
        } else if (mode === "auth_expired") {
          errKind = "auth_expired";
          reason = "401 Access token expired";
        }

        input.publishLog.push({
          accountId,
          atMs,
          outcome: errKind,
          seq,
          text: pub.text,
        });

        return yield* new SocialAdapterError({
          kind: errKind,
          platform,
          reason,
        });
      }),
    verifyLive: (_creds, externalPostId) =>
      Effect.succeed({
        externalPostId,
        platform,
        publiclyVisible: true,
        verified: true,
      }),
  });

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
  const adapters = new Map<SocialPlatform, SocialPlatformAdapter>(
    platforms.map((platform) => [platform, makeAdapter(platform)]),
  );
  const all = [...adapters.values()];
  const fallback = makeAdapter("bluesky");

  return Layer.succeed(SocialAdapterRegistry, {
    all,
    get: (platform) => adapters.get(platform) ?? fallback,
  });
};

const runActionOnScheduler = (app: WorkerApp, action: Act): Promise<typeof ReplySchema.Type> => {
  if (action.op === "setAdapterMode") {
    const eff = Effect.sync((): typeof ReplySchema.Type => {
      app.adapterModes[action.account] = action.mode;

      return { account: action.account, kind: "mode", mode: action.mode };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `mode:${action.account}:${action.mode}`,
    });
  }

  if (action.op === "advanceTime") {
    const eff = Effect.gen(function* () {
      yield* Effect.sleep(Duration.millis(action.deltaMs));

      return {
        kind: "time" as const,
        nowMs: app.sched.runtime.clock.currentTimeMillisUnsafe(),
      };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `advance:${String(action.deltaMs)}`,
    });
  }

  if (action.op === "createAndSchedule") {
    app.knownPostIds.add(action.postId);
    const eff = Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const postId = PostId.make(action.postId);
      const text = action.textKind === "shared" ? SHARED_TEXT : makeUniqueText(action.postId, 0);
      const created = yield* peal
        .CreatePost(
          new CreatePost({
            idempotencyKey: `idem_${action.postId}`,
            parts: [{ mediaIds: [], text }],
            postId,
            targets: makeTargetSpecs(action.postId, action.targets),
            workspaceId: WORKSPACE_ID,
          }),
          { headers: app.ownerHeaders },
        )
        .pipe(Effect.result);

      if (Result.isFailure(created)) {
        return {
          accepted: false,
          kind: "createAndSchedule" as const,
          postId: action.postId,
          targets: action.targets,
          text,
        };
      }

      const nowMs = app.sched.runtime.clock.currentTimeMillisUnsafe();
      const scheduled = yield* peal
        .SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: DateTime.makeUnsafe(nowMs),
            timeZone: TimeZone.make("UTC"),
            workspaceId: WORKSPACE_ID,
          }),
          { headers: app.ownerHeaders },
        )
        .pipe(Effect.result);

      return {
        accepted: Result.isSuccess(scheduled),
        kind: "createAndSchedule" as const,
        postId: action.postId,
        targets: action.targets,
        text,
      };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `create:${action.postId}`,
    });
  }

  if (action.op === "dispatch") {
    const eff = runPostDispatchOnce(10).pipe(
      Effect.map((summary): typeof ReplySchema.Type => ({
        completedJobs: summary.completedJobs,
        deduplicatedTargets: summary.deduplicatedTargets,
        failedTargets: summary.failedTargets,
        kind: "dispatch",
        publishedTargets: summary.publishedTargets,
        retriedJobs: summary.retriedJobs,
      })),
    );

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `dispatch:${action.worker}`,
    });
  }

  if (action.op === "delayedDispatch") {
    const eff = Effect.gen(function* () {
      yield* Effect.sleep(Duration.millis(action.delayMs));
      const summary = yield* runPostDispatchOnce(10);

      return {
        completedJobs: summary.completedJobs,
        deduplicatedTargets: summary.deduplicatedTargets,
        failedTargets: summary.failedTargets,
        kind: "dispatch" as const,
        publishedTargets: summary.publishedTargets,
        retriedJobs: summary.retriedJobs,
      };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `delayed-dispatch:${String(action.delayMs)}`,
    });
  }

  if (action.op === "cancelPost") {
    const eff = Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const outcome = yield* peal
        .CancelPost(
          new CancelPost({
            postId: PostId.make(action.postId),
            workspaceId: WORKSPACE_ID,
          }),
          { headers: app.ownerHeaders },
        )
        .pipe(Effect.result);

      return {
        accepted: Result.isSuccess(outcome),
        kind: "cancel" as const,
        postId: action.postId,
        seqAtCancel: app.seqRef.current,
      };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `cancel:${action.postId}`,
    });
  }

  if (action.op === "editPost") {
    const eff = Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const view = yield* peal.WorkspacePosts.get(WORKSPACE_ID, {
        headers: app.ownerHeaders,
      }).pipe(Effect.orElseSucceed(() => null));
      const existing = view?.posts[action.postId];
      const existingTargetAccounts = (existing?.targets ?? []).map(
        (target) => target.socialAccountId,
      );
      const targets: TargetShape = existingTargetAccounts.includes(ACCOUNT_B) ? "ab" : "a";
      app.editSeq += 1;
      const text =
        action.textKind === "shared" ? SHARED_TEXT : makeUniqueText(action.postId, app.editSeq);
      const outcome = yield* peal
        .UpdatePost(
          new UpdatePost({
            parts: [{ mediaIds: [], text }],
            postId: PostId.make(action.postId),
            targets: makeTargetSpecs(action.postId, targets),
            workspaceId: WORKSPACE_ID,
          }),
          { headers: app.ownerHeaders },
        )
        .pipe(Effect.result);

      return {
        accepted: Result.isSuccess(outcome),
        kind: "edit" as const,
        postId: action.postId,
        seqAtEdit: app.seqRef.current,
        text,
      };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `edit:${action.postId}`,
    });
  }

  if (action.op === "retryTarget") {
    const eff = Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const outcome = yield* peal
        .RetryTarget(
          new RetryTarget({
            postId: PostId.make(action.postId),
            targetId: PostTargetId.make(`tgt_${action.postId}_${action.target}`),
            workspaceId: WORKSPACE_ID,
          }),
          { headers: app.ownerHeaders },
        )
        .pipe(Effect.result);

      return {
        accepted: Result.isSuccess(outcome),
        kind: "retryTarget" as const,
        postId: action.postId,
        target: action.target,
      };
    });

    return app.sched.run(eff.pipe(Effect.provide(app.services)), {
      label: `retryTarget:${action.postId}:${action.target}`,
    });
  }

  const eff = Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const nowMs = app.sched.runtime.clock.currentTimeMillisUnsafe();
    const outcome = yield* peal
      .SchedulePost(
        new SchedulePost({
          postId: PostId.make(action.postId),
          scheduledAt: DateTime.makeUnsafe(nowMs),
          timeZone: TimeZone.make("UTC"),
          workspaceId: WORKSPACE_ID,
        }),
        { headers: app.ownerHeaders },
      )
      .pipe(Effect.result);

    return {
      accepted: Result.isSuccess(outcome),
      kind: "reschedule" as const,
      postId: action.postId,
    };
  });

  return app.sched.run(eff.pipe(Effect.provide(app.services)), {
    label: `reschedule:${action.postId}`,
  });
};

const readSnapshot = (app: WorkerApp): Effect.Effect<Snap, never, AppServices> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const peal = yield* PealApi.Client;
    const mailer = yield* Mailer;

    // Sequential reads keep observe/settle single-fiber so zero extra scheduler choices are logged.
    const postsView = yield* peal.WorkspacePosts.get(WORKSPACE_ID, {
      headers: app.ownerHeaders,
    }).pipe(Effect.orElseSucceed(() => null));
    const connectionsView = yield* peal.WorkspaceConnections.get(WORKSPACE_ID, {
      headers: app.ownerHeaders,
    }).pipe(Effect.orElseSucceed(() => null));
    const sentEmails = yield* mailer.getSentEmails;

    const sortedPostIds = [...app.knownPostIds].toSorted();
    const jobEntries = yield* Effect.forEach(
      sortedPostIds,
      (postId) =>
        store.getJob(jobIdForPost(postId)).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((job) => [postId, job] as const),
        ),
      { concurrency: 1 },
    );

    const jobs: Record<string, JobSnap> = {};
    for (const [postId, job] of jobEntries) {
      if (job !== null) {
        jobs[postId] = {
          attempts: job.attempts,
          lastError: job.lastError,
          maxAttempts: job.maxAttempts,
          runAtMs: job.runAtMs,
          status: job.status,
        };
      }
    }

    const posts: Record<string, PostSnap> = {};
    for (const postId of sortedPostIds) {
      const summary = postsView?.posts[postId];
      if (summary !== undefined) {
        const targetAccounts: AccountKey[] = (summary.targets ?? []).map((spec) =>
          spec.socialAccountId === ACCOUNT_A ? "soc_a" : "soc_b",
        );
        const targetStatuses: Partial<Record<"a" | "b", string>> = {};
        for (const spec of summary.targets ?? []) {
          const slot = spec.socialAccountId === ACCOUNT_A ? "a" : "b";
          if (spec.status !== undefined) {
            targetStatuses[slot] = spec.status;
          }
        }
        posts[postId] = {
          status: summary.status,
          targetAccounts,
          targetStatuses,
          text: summary.parts?.[0]?.text ?? summary.previewText,
        };
      }
    }

    const connectionStatuses: Record<AccountKey, string> = {
      soc_a: connectionsView?.connections[ACCOUNT_A]?.status ?? "missing",
      soc_b: connectionsView?.connections[ACCOUNT_B]?.status ?? "missing",
    };

    const unconfirmedAlertCount = sentEmails.filter(
      (entry) =>
        entry.to === OWNER_EMAIL &&
        entry.email.kind === "postPublishFailed" &&
        entry.email.failures.some((failure) => failure.unconfirmed),
    ).length;

    const warningAlertCount = sentEmails.filter(
      (entry) => entry.to === OWNER_EMAIL && entry.email.kind === "postPublishWarnings",
    ).length;

    return {
      adapterModes: { soc_a: app.adapterModes.soc_a, soc_b: app.adapterModes.soc_b },
      connectionStatuses,
      jobs,
      nowMs: app.sched.runtime.clock.currentTimeMillisUnsafe(),
      posts,
      publishLog: [...app.publishLog],
      unconfirmedAlertCount,
      warningAlertCount,
    };
  });

const refreshSnapshot = async (app: WorkerApp): Promise<void> => {
  const started = await app.sched.start(readSnapshot(app).pipe(Effect.provide(app.services)), {
    label: "observe",
  });
  if (started.done) {
    app.snapshot = started.value;
  } else {
    await app.sched.settle();
    app.snapshot = await started.result;
  }
};

const workerHost = host<WorkerApp, Act, typeof ReplySchema.Type, Snap>({
  act: (app, action) => runActionOnScheduler(app, action),
  close: (app) => {
    app.sched.purge();
    app.restoreCrypto();
  },
  observe: (app) => app.snapshot,
  open: async (context) => {
    // Pre-warm TokenVault's module-level AES CryptoKey cache outside EffectHostScheduler so Trial 1
    // and every subsequent trial / `--replay --twice` run produce identical dispatcher IDs.
    aesWarmupPromise ??= Effect.runPromise(encryptSecret(TEST_ENCRYPTION_KEY, "warmup"));
    await aesWarmupPromise;

    const sched = new EffectHostScheduler({
      maxOpsBeforeYield: 12,
      runtime: {
        epochMillis: INITIAL_NOW_MS,
      },
      seed: context.seed,
      settleHorizonMs: 1_000,
    });
    const restoreCrypto = patchSubtleForTrial(sched);

    const adapterModes: Record<AccountKey, AdapterMode> = {
      soc_a: "ok",
      soc_b: "ok",
    };
    const publishLog: PublishLogEntry[] = [];
    const seqRef = { current: 0 };

    const storeLayer =
      context.bug === "non-atomic-fingerprint-check"
        ? makePlantedNonAtomicFingerprintStoreLayer()
        : OperationalStoreMemory;

    const baseInfra = Layer.mergeAll(
      sched.runtime.layer,
      Logger.layer([]),
      PublicHttpFake(() => ({ body: "{}", status: 200 })),
      ServerConfigTest({
        billingEnabled: false,
        encryptionKey: Redacted.make(TEST_ENCRYPTION_KEY),
      }),
      storeLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      makeFakeSocialAdapterRegistry({
        adapterModes,
        getNowMs: () => sched.runtime.clock.currentTimeMillisUnsafe(),
        nextSeq: () => {
          seqRef.current += 1;

          return seqRef.current;
        },
        publishLog,
      }),
    );

    const vaultAndSession = Layer.mergeAll(
      TokenVaultLive.pipe(Layer.provide(baseInfra)),
      SessionLive.pipe(Layer.provide(baseInfra)),
    );
    const fullInfra = Layer.mergeAll(baseInfra, vaultAndSession);

    const payments = makePaymentProviderMemory();
    const adExec = makeAdExecutorMemory();
    const externals = Layer.mergeAll(
      PublishDispatcherLive,
      ReconnectAlertsLive,
      ErasureCascadeLive,
      payments.layer,
      adExec.layer,
    ).pipe(Layer.provide(fullInfra));

    const domainRuntime = makePealRuntimeInMemory({
      manual: false,
      now: () => sched.runtime.clock.currentTimeMillisUnsafe(),
    });

    const appLayer = Layer.mergeAll(
      fullInfra,
      externals,
      domainRuntime.layer.pipe(Layer.provide(Layer.mergeAll(fullInfra, externals))),
    );

    const managedRuntime = ManagedRuntime.make(appLayer);
    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_tear_person" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_tear_owner" });

    const bootEffect = Effect.gen(function* () {
      const services = yield* managedRuntime.contextEffect;

      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        const auth = yield* AuthService;
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;

        yield* store.upsertMembership({
          email: OWNER_EMAIL,
          mfaEnabled: true,
          name: "Tear Owner",
          role: "owner",
          userId: OWNER_ID,
          workspaceId: WORKSPACE_ID,
        });
        yield* auth.registerSession({
          secondFactor: true,
          token: "tok_tear_person",
          userId: OWNER_ID,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "tok_tear_owner",
          userId: OWNER_ID,
          workspaceId: WORKSPACE_ID,
        });

        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Tear Dispatch Workspace",
            ownerId: OWNER_ID,
            slug: "tear-dispatch",
            timeZone: TimeZone.make("UTC"),
            workspaceId: WORKSPACE_ID,
          }),
          { headers: personHeaders },
        );

        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Tear Bluesky A",
            externalAccountId: "did:plc:tear_a",
            handle: "@alpha.bsky.social",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: ACCOUNT_A,
            tokenExpiresAt: null,
            vaultRef: "vault/tear/a",
            workspaceId: WORKSPACE_ID,
          }),
          { headers: ownerHeaders },
        );

        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Tear LinkedIn B",
            externalAccountId: "urn:li:person:tear_b",
            handle: "@beta-li",
            loginKind: null,
            platform: "linkedin",
            socialAccountId: ACCOUNT_B,
            tokenExpiresAt: null,
            vaultRef: "vault/tear/b",
            workspaceId: WORKSPACE_ID,
          }),
          { headers: ownerHeaders },
        );

        yield* vault.storeSocialCredential({
          accountRefId: ACCOUNT_A,
          credentials: {
            accessToken: Redacted.make("tok_tear_a"),
            externalAccountId: "did:plc:tear_a",
            handle: "@alpha.bsky.social",
            serviceUrl: "https://bsky.social",
          },
          expiresAtMs: null,
          platform: "bluesky",
          refreshToken: null,
          scopes: "atproto",
          workspaceId: WORKSPACE_ID,
          xAnalyticsOptIn: false,
        });

        yield* vault.storeSocialCredential({
          accountRefId: ACCOUNT_B,
          credentials: {
            accessToken: Redacted.make("tok_tear_b"),
            externalAccountId: "urn:li:person:tear_b",
            handle: "@beta-li",
          },
          expiresAtMs: null,
          platform: "linkedin",
          refreshToken: null,
          scopes: "w_member_social",
          workspaceId: WORKSPACE_ID,
          xAnalyticsOptIn: false,
        });

        // Warm AES-GCM decrypt path during open() so Trial 1 and replay runs share identical microtask shape.
        yield* vault.getSocialCredential(ACCOUNT_A, {
          platform: "bluesky",
          workspaceId: WORKSPACE_ID,
        });
      }).pipe(Effect.provide(services));

      return services;
    });

    const services = await sched.run(bootEffect, { label: "boot" });
    await sched.settle();

    const app: WorkerApp = {
      adapterModes,
      editSeq: 0,
      knownPostIds: new Set<string>(),
      managedRuntime,
      ownerHeaders,
      publishLog,
      restoreCrypto,
      sched,
      seqRef,
      services,
      snapshot: {
        adapterModes: { soc_a: "ok", soc_b: "ok" },
        connectionStatuses: { soc_a: "connected", soc_b: "connected" },
        jobs: {},
        nowMs: INITIAL_NOW_MS,
        posts: {},
        publishLog: [],
        unconfirmedAlertCount: 0,
        warningAlertCount: 0,
      },
    };
    await refreshSnapshot(app);

    return app;
  },
  round: (app, actions) => Promise.all(actions.map((action) => runActionOnScheduler(app, action))),
  scheduler: (app) => app.sched,
  settle: (app) => refreshSnapshot(app),
});

export default test<Act, State, { readonly worker: typeof workerHost }>({
  act(world, action) {
    world.state.stepStartNowMs = world.snapshots.worker.nowMs;
    world.hosts.worker.send(action);
  },
  bug: "non-atomic-fingerprint-check",
  check(world) {
    const snap = world.snapshots.worker;

    // 1. No duplicate external publish for the same (account, text) inside the 23-hour dedupe window.
    const publishedByKey = new Map<string, number>();
    for (const entry of snap.publishLog) {
      if (entry.outcome !== "published") {
        continue;
      }
      const key = `${entry.accountId}:${entry.text}`;
      const prevAtMs = publishedByKey.get(key);
      if (prevAtMs !== undefined) {
        assert(
          entry.atMs - prevAtMs >= PUBLISH_DEDUPE_WINDOW_MS,
          "no-duplicate-external-publish-within-dedupe-window",
          `Duplicate external publish for ${key} at ${String(entry.atMs)}ms (previous at ${String(prevAtMs)}ms)`,
        );
      }
      publishedByKey.set(key, entry.atMs);
    }

    // 2. Previously published posts must stay published; previously cancelled posts must stay cancelled.
    for (const postId of world.state.publishedPosts) {
      const current = snap.posts[postId];
      expect(current?.status, "published-post-stays-published").toEqual("published");
    }

    for (const postId of Object.keys(world.state.cancelledPosts)) {
      const current = snap.posts[postId];
      expect(current?.status, "cancelled-post-stays-cancelled").toEqual("cancelled");
    }

    // 3. Per-post lifecycle & job-queue consistency invariants at quiet.
    let hasUnconfirmedPost = false;
    for (const [postId, post] of Object.entries(snap.posts)) {
      const job = snap.jobs[postId];
      const meta = world.state.postMeta[postId];

      if (post.status === "unconfirmed") {
        hasUnconfirmedPost = true;
      }

      if (job !== undefined) {
        assert(
          job.status !== "running",
          "no-zombie-running-job-at-quiet",
          `Job for ${postId} remained stuck in running status at quiet`,
        );
        assert(
          job.attempts <= job.maxAttempts,
          "job-attempts-within-max",
          `Job for ${postId} exceeded maxAttempts (${String(job.attempts)} > ${String(job.maxAttempts)})`,
        );
        if (job.status === "failed") {
          assert(
            job.lastError !== null && job.lastError.length > 0,
            "dead-letter-error-recorded",
            `Dead-lettered job for ${postId} is missing lastError`,
          );
        }
        if (job.status === "completed") {
          assert(
            post.status === "published" ||
              post.status === "cancelled" ||
              post.status === "unconfirmed",
            "completed-job-matches-settled-post",
            `Job for ${postId} is completed while post is still re-schedulable/active (${post.status})`,
          );
        }
        if (job.status === "pending" && job.attempts > 0) {
          const prevBackoff = world.state.backedOffJobs[postId];
          if (prevBackoff === undefined || job.attempts > prevBackoff.attempts) {
            const minBackoffMs = Math.min(
              30_000 * 2 ** Math.max(0, job.attempts - 1),
              30 * 60 * 1000,
            );
            assert(
              job.runAtMs >= world.state.stepStartNowMs + minBackoffMs,
              "rate-limit-backoff-respected",
              `Retry job ${postId} (attempt ${String(job.attempts)}) scheduled too early: runAt=${String(job.runAtMs)} < ${String(world.state.stepStartNowMs + minBackoffMs)}`,
            );
          }
        }
        const prevBackoff = world.state.backedOffJobs[postId];
        if (
          prevBackoff !== undefined &&
          post.status === "publishing" &&
          snap.nowMs < prevBackoff.runAtMs
        ) {
          assert(
            job.attempts === prevBackoff.attempts,
            "backoff-not-claimed-early",
            `Backed-off job ${postId} was claimed before runAtMs (${String(snap.nowMs)} < ${String(prevBackoff.runAtMs)})`,
          );
        }
      }

      // Scheduled posts must have a pending dispatchable job (never orphaned by a prior completed job).
      if (post.status === "scheduled") {
        assert(
          job !== undefined && job.status === "pending",
          "scheduled-post-has-dispatchable-job",
          `Scheduled post ${postId} has non-pending job status=${String(job?.status ?? "missing")}`,
        );
      }

      // Publishing posts must have either a pending retry job or a dead-lettered failed job, never completed.
      if (post.status === "publishing") {
        assert(
          job !== undefined && (job.status === "pending" || job.status === "failed"),
          "publishing-post-has-active-retry-or-dead-letter",
          `Publishing post ${postId} is stranded with job status=${String(job?.status ?? "missing")}`,
        );
      }

      // Unique-text posts give exact attribution from external adapter calls to a single post.
      if (meta !== undefined && meta.isUnique) {
        const postUniquePrefix = `unique_${postId}_v`;
        const publishedForCurrentText = snap.publishLog.filter(
          (entry) => entry.outcome === "published" && entry.text === post.text,
        );
        const publishedForPost = snap.publishLog.filter(
          (entry) => entry.outcome === "published" && entry.text.startsWith(postUniquePrefix),
        );

        if (post.status === "cancelled") {
          const seqAtCancel = world.state.cancelledPosts[postId] ?? 0;
          const publishedAfterCancel = publishedForPost.filter((entry) => entry.seq > seqAtCancel);
          assert(
            Array.isReadonlyArrayEmpty(publishedAfterCancel),
            "cancelled-post-never-publishes-externally",
            `Cancelled post ${postId} was externally published after cancel (${String(publishedAfterCancel.length)} times)`,
          );
        }

        if (post.status === "draft") {
          assert(
            Array.isReadonlyArrayEmpty(publishedForCurrentText),
            "draft-post-never-publishes-externally",
            `Draft post ${postId} was externally published (${String(publishedForCurrentText.length)} times)`,
          );
        }

        if (post.status === "published") {
          const accountsPublished = new Set(publishedForPost.map((entry) => entry.accountId));
          for (const account of post.targetAccounts) {
            assert(
              accountsPublished.has(account),
              "published-post-all-targets-published-externally",
              `Published post ${postId} missing external publish on ${account}`,
            );
          }
          assert(
            publishedForPost.length === post.targetAccounts.length,
            "single-target-never-published-twice",
            `Published post ${postId} had ${String(publishedForPost.length)} external publishes for ${String(post.targetAccounts.length)} targets`,
          );
        }
      }
    }

    // 4. Stale pre-edit unique texts must never appear in external publishes after edit succeeded.
    for (const stale of world.state.staleUniqueTexts) {
      const currentText = snap.posts[stale.postId]?.text;
      if (currentText === stale.text) {
        continue;
      }
      for (const entry of snap.publishLog) {
        if (
          entry.outcome === "published" &&
          entry.text === stale.text &&
          entry.seq > stale.seqAtEdit
        ) {
          assert(
            false,
            "edited-post-never-publishes-stale-text",
            `Stale pre-edit text ${entry.text} was published externally on ${entry.accountId} after edit`,
          );
        }
      }
    }

    // 5. Unconfirmed settlement must alert the workspace owner and only occur after ambiguity/lease expiry.
    if (hasUnconfirmedPost) {
      assert(
        snap.unconfirmedAlertCount >= 1,
        "unconfirmed-alerts-owner",
        "Unconfirmed post settled without sending owner failure alert email",
      );
      assert(
        world.state.sawAmbiguousOrSlowMode,
        "unconfirmed-requires-ambiguous-error-or-lease-expiry",
        "Post settled as unconfirmed without any network_error or lease-expiry slow publish",
      );
    }

    // 6. Total external publishes must exactly match worker summary accounting across all ticks.
    const externalPublishedCount = snap.publishLog.filter(
      (entry) => entry.outcome === "published",
    ).length;
    expect(externalPublishedCount, "publish-count-conserved-with-dispatch-replies").toEqual(
      world.state.reportedPublishedTargets,
    );

    // 7. Any auth_expired outcome recorded on a social account must transition it to needsReconnect.
    const authExpiredAccounts = new Set<AccountKey>();
    for (const entry of snap.publishLog) {
      if (entry.outcome === "auth_expired") {
        authExpiredAccounts.add(entry.accountId);
      }
    }
    for (const account of authExpiredAccounts) {
      expect(snap.connectionStatuses[account], "auth-expired-marks-needs-reconnect").toEqual(
        "needsReconnect",
      );
    }

    // 8. Any settled publish with warnings must alert the workspace owner (never silent green).
    const hasSettledWarningPublish = snap.publishLog.some(
      (entry) => entry.outcome === "published" && entry.hasWarning === true,
    );
    if (
      hasSettledWarningPublish &&
      Object.values(snap.posts).every((post) => post.status !== "publishing")
    ) {
      assert(
        snap.warningAlertCount >= 1,
        "warning-publish-alerts-owner",
        "Published target with warnings settled without sending owner warning alert email",
      );
    }
  },
  choices(world): Choice<Act>[] {
    const snap = world.snapshots.worker;
    const hasSlowAdapter =
      snap.adapterModes.soc_a === "slow_ok" ||
      snap.adapterModes.soc_a === "slow_rate_limited" ||
      snap.adapterModes.soc_b === "slow_ok" ||
      snap.adapterModes.soc_b === "slow_rate_limited";

    const list: Choice<Act>[] = [
      choice<Act>({ op: "dispatch", worker: "w1" }, 3),
      choice<Act>({ op: "dispatch", worker: "w2" }, 3),
      choice<Act>({ delayMs: LEASE_EXPIRY_WAIT_MS, op: "delayedDispatch" }, hasSlowAdapter ? 4 : 2),
      choice<Act>({ deltaMs: 5_000, op: "advanceTime" }),
      choice<Act>({ deltaMs: 35_000, op: "advanceTime" }, 2),
      choice<Act>({ deltaMs: 65_000, op: "advanceTime" }),
      choice<Act>({ account: "soc_a", mode: "ok", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_a", mode: "ok_with_warning", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_a", mode: "rate_limited", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_a", mode: "network_error", op: "setAdapterMode" }),
      choice<Act>({ account: "soc_a", mode: "content_rejected", op: "setAdapterMode" }),
      choice<Act>({ account: "soc_a", mode: "auth_expired", op: "setAdapterMode" }),
      choice<Act>({ account: "soc_a", mode: "slow_ok", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_a", mode: "slow_rate_limited", op: "setAdapterMode" }),
      choice<Act>({ account: "soc_b", mode: "ok", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_b", mode: "ok_with_warning", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_b", mode: "rate_limited", op: "setAdapterMode" }, 2),
      choice<Act>({ account: "soc_b", mode: "network_error", op: "setAdapterMode" }),
      choice<Act>({ account: "soc_b", mode: "content_rejected", op: "setAdapterMode" }),
    ];

    if (world.state.nextPost < MAX_POSTS) {
      const postId = `post_${String(world.state.nextPost)}`;
      const createWeight = world.state.nextPost < 2 ? 5 : 3;
      list.push(
        choice<Act>(
          { op: "createAndSchedule", postId, targets: "a", textKind: "unique" },
          createWeight,
        ),
      );
      list.push(
        choice<Act>(
          { op: "createAndSchedule", postId, targets: "ab", textKind: "unique" },
          createWeight,
        ),
      );
      list.push(
        choice<Act>(
          { op: "createAndSchedule", postId, targets: "a", textKind: "shared" },
          createWeight + 1,
        ),
      );
    }

    for (const job of Object.values(snap.jobs)) {
      if (job.status === "pending" && job.runAtMs > snap.nowMs) {
        const remainingMs = job.runAtMs - snap.nowMs;
        list.push(choice<Act>({ deltaMs: remainingMs, op: "advanceTime" }, 4));
        break;
      }
    }

    const postEntries = Object.entries(snap.posts);
    for (const [postId, post] of postEntries) {
      if (
        post.status === "scheduled" ||
        post.status === "failed" ||
        post.status === "partialFailure"
      ) {
        list.push(choice<Act>({ op: "cancelPost", postId }, 2));
        list.push(choice<Act>({ op: "editPost", postId, textKind: "unique" }, 2));
      }
      if (post.status === "draft" || post.status === "failed" || post.status === "partialFailure") {
        list.push(choice<Act>({ op: "reschedulePost", postId }, 2));
      }
      if (
        post.status === "failed" ||
        post.status === "partialFailure" ||
        post.status === "unconfirmed" ||
        post.status === "publishing"
      ) {
        if (post.targetStatuses.a === "failed") {
          list.push(choice<Act>({ op: "retryTarget", postId, target: "a" }, 3));
        }
        if (post.targetStatuses.b === "failed") {
          list.push(choice<Act>({ op: "retryTarget", postId, target: "b" }, 3));
        }
      }
    }

    return list;
  },
  concurrency: 2,
  hosts: { worker: workerHost },
  id: "post-dispatch-worker-concurrency",
  maxSteps: 18,
  reply(world, _sent, rawReply) {
    // Capture prior-step backed-off retry jobs and published posts for monotonicity & backoff checks.
    for (const [postId, job] of Object.entries(world.snapshots.worker.jobs)) {
      if (job.status === "pending" && job.attempts > 0) {
        world.state.backedOffJobs[postId] = { attempts: job.attempts, runAtMs: job.runAtMs };
      } else {
        delete world.state.backedOffJobs[postId];
      }
    }
    for (const [postId, post] of Object.entries(world.snapshots.worker.posts)) {
      if (post.status === "published" && !world.state.publishedPosts.includes(postId)) {
        world.state.publishedPosts.push(postId);
      }
    }

    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;

    if (reply.kind === "dispatch") {
      world.state.reportedPublishedTargets += reply.publishedTargets;
      return;
    }

    if (reply.kind === "mode") {
      if (
        reply.mode === "network_error" ||
        reply.mode === "slow_ok" ||
        reply.mode === "slow_rate_limited"
      ) {
        world.state.sawAmbiguousOrSlowMode = true;
      }
      return;
    }

    if (reply.kind === "createAndSchedule" && reply.accepted) {
      if (world.state.postMeta[reply.postId] === undefined) {
        world.state.nextPost += 1;
        world.state.postMeta[reply.postId] = {
          currentText: reply.text,
          isUnique: reply.text !== SHARED_TEXT,
          targets: reply.targets,
        };
      }
      return;
    }

    if (reply.kind === "cancel" && reply.accepted) {
      if (world.state.cancelledPosts[reply.postId] === undefined) {
        world.state.cancelledPosts[reply.postId] = reply.seqAtCancel;
      }
      return;
    }

    if (reply.kind === "edit" && reply.accepted) {
      const prevSnapText = world.snapshots.worker.posts[reply.postId]?.text;
      if (
        prevSnapText !== undefined &&
        prevSnapText.startsWith(`unique_${reply.postId}_v`) &&
        prevSnapText !== reply.text
      ) {
        world.state.staleUniqueTexts.push({
          postId: reply.postId,
          seqAtEdit: reply.seqAtEdit,
          text: prevSnapText,
        });
      }
      const meta = world.state.postMeta[reply.postId];
      if (meta !== undefined) {
        world.state.postMeta[reply.postId] = {
          ...meta,
          currentText: reply.text,
          isUnique: reply.text !== SHARED_TEXT,
        };
      }
    }
  },
  state: () => ({
    backedOffJobs: {},
    cancelledPosts: {},
    nextPost: 0,
    postMeta: {},
    publishedPosts: [],
    reportedPublishedTargets: 0,
    sawAmbiguousOrSlowMode: false,
    staleUniqueTexts: [],
    stepStartNowMs: INITIAL_NOW_MS,
  }),
});
