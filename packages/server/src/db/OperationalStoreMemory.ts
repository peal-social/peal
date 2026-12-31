import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { isIndependentBlueskyServer } from "../shared/BlueskyServers.ts";
import { makeJobWake } from "../workers/JobWake.ts";
import { redactDeveloperLogUrls } from "./DeveloperLogRedaction.ts";
import {
  hashInMailAllowanceKey,
  mailAllowanceHashes,
  mailSubjectsOfUser,
} from "./MailAllowanceKeys.ts";
import { OPERATIONAL_WORKSPACE_PURGED_TABLE_COUNT } from "./OperationalStoreDdl.ts";
import type {
  ApiKeyAuthContextRecord,
  AuditEventRecord,
  ByoXAppRecord,
  ConnectTokenOutcome,
  DeveloperLogRecord,
  DomainSyncMark,
  EncryptedOAuthTokenRecord,
  EnterpriseOAuthAppRecord,
  EnterpriseSamlRecord,
  EnterpriseScimRecord,
  JobShare,
  MediaAssetRecord,
  MemberAuthContextRecord,
  MetaDeletionRequestRecord,
  OAuthConnectStateRecord,
  PersistedApiKeyRecord,
  ScheduledJobKind,
  ScheduledJobRecord,
  SocialServerScope,
  UserDeletionSafetyResult,
  VisitorTokenRecord,
  WebhookDeliveryRecord,
  WebhookEndpointRecord,
  WorkspaceBillingSnapshot,
  WorkspaceMembershipRecord,
} from "./OperationalStoreTypes.ts";
import {
  CONNECT_SESSION_CLAIM_MS,
  DEFAULT_JOB_LEASE_MS,
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  UNLIMITED_JOB_SHARE,
  foreignJobIdError,
  OperationalStore,
  OperationalStoreError,
  evaluateUserDeletionSafety,
  utcDayStartMs,
  JOB_ROUND_DELAY_MS,
  LASTING_JOB_KINDS,
} from "./OperationalStoreTypes.ts";

interface MemoryJobEntry {
  readonly createdAtMs: number;
  readonly job: ScheduledJobRecord;
  readonly leaseExpiresAtMs: number | null;
  /** Asked for while the job was running. */
  readonly nextRunAtMs?: number;
  readonly updatedAtMs: number;
}

const TERMINAL_SCHEDULED_JOB_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

const MetadataRecordJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

const stripAsidHashFromMetadata = (metadataJson: string): string => {
  const maybeMetadata = Schema.decodeOption(MetadataRecordJson)(metadataJson);
  if (Option.isNone(maybeMetadata)) {
    return metadataJson;
  }
  const next: Record<string, Schema.Json> = {};
  for (const [key, value] of Object.entries(maybeMetadata.value)) {
    if (key !== "asidHash") {
      next[key] = value;
    }
  }

  return Option.getOrElse(Schema.encodeOption(MetadataRecordJson)(next), () => metadataJson);
};

type MemoryMediaAssetEntry =
  | { readonly _tag: "active"; readonly record: MediaAssetRecord }
  | { readonly _tag: "deleted"; readonly deletedAtMs: number };

interface MemoryVisitorTokenEntry {
  readonly createdAtMs: number;
  readonly record: VisitorTokenRecord;
}

interface MemoryWebhookDeliveryEntry {
  readonly createdAtMs: number;
  readonly record: WebhookDeliveryRecord;
}

interface MemoryStoreState {
  readonly analyticsOptOuts: ReadonlySet<string>;
  readonly apiKeys: ReadonlyMap<string, PersistedApiKeyRecord>;
  readonly auditEvents: readonly AuditEventRecord[];
  readonly byoXApps: ReadonlyMap<string, ByoXAppRecord>;
  readonly claimedConnectSessions: ReadonlyMap<string, number>;
  readonly developerLogs: readonly DeveloperLogRecord[];
  readonly fingerprints: ReadonlyMap<
    string,
    {
      readonly confirmed: boolean;
      readonly expiresAtMs: number;
      readonly postId: string;
      readonly targetId: string;
      readonly workspaceId: string;
    }
  >;
  readonly jobs: ReadonlyMap<string, MemoryJobEntry>;
  /** When each workspace last had a job of each kind claimed, as the number of that claim. */
  readonly jobTurns: ReadonlyMap<
    string,
    { readonly claimNumber: number; readonly kind: string; readonly workspaceId: string }
  >;
  readonly mailAllowances: ReadonlyMap<
    string,
    { readonly dayStartMs: number; readonly sent: number }
  >;
  /** Tombstones mark deleted files until retention pruning removes them. */
  readonly mediaAssets: ReadonlyMap<string, MemoryMediaAssetEntry>;
  readonly memberships: ReadonlyMap<string, WorkspaceMembershipRecord>;
  readonly metaDeletionRequests: ReadonlyMap<string, MetaDeletionRequestRecord>;
  readonly oauthApps: ReadonlyMap<string, EnterpriseOAuthAppRecord>;
  readonly oauthStates: ReadonlyMap<string, OAuthConnectStateRecord>;
  readonly samlConfigs: ReadonlyMap<string, EnterpriseSamlRecord>;
  readonly scimConfigs: ReadonlyMap<string, EnterpriseScimRecord>;
  readonly stripeEvents: ReadonlyMap<string, number>;
  readonly tokenAlerts: ReadonlyMap<
    string,
    { readonly accountRefId: string; readonly alertedAtMs: number; readonly workspaceId: string }
  >;
  readonly tokens: ReadonlyMap<string, EncryptedOAuthTokenRecord>;
  readonly visitorTokens: ReadonlyMap<string, MemoryVisitorTokenEntry>;
  readonly webhookDeliveries: readonly MemoryWebhookDeliveryEntry[];
  readonly webhookEndpoints: ReadonlyMap<string, WebhookEndpointRecord>;
  readonly workspaceBilling: ReadonlyMap<string, WorkspaceBillingSnapshot>;
}

/** Sets one token row, keeping the optional columns a new record leaves out (as the SQL does). */
const withToken = (
  tokens: MemoryStoreState["tokens"],
  record: EncryptedOAuthTokenRecord,
): MemoryStoreState["tokens"] => {
  const existing = tokens.get(record.accountRefId);
  const next = new Map(tokens);
  next.set(record.accountRefId, {
    ...record,
    currency: record.currency ?? existing?.currency ?? null,
    keepOnDowngrade: existing?.keepOnDowngrade ?? false,
    oauthClientId: record.oauthClientId ?? existing?.oauthClientId ?? null,
    paused: existing?.paused ?? false,
    providerUserId: record.providerUserId ?? existing?.providerUserId ?? null,
  });

  return next;
};

const emptyMemoryState: MemoryStoreState = {
  analyticsOptOuts: new Set(),
  apiKeys: new Map(),
  auditEvents: [],
  byoXApps: new Map(),
  claimedConnectSessions: new Map(),
  developerLogs: [],
  fingerprints: new Map(),
  jobs: new Map(),
  jobTurns: new Map(),
  mailAllowances: new Map(),
  mediaAssets: new Map(),
  memberships: new Map(),
  metaDeletionRequests: new Map(),
  oauthApps: new Map(),
  oauthStates: new Map(),
  samlConfigs: new Map(),
  scimConfigs: new Map(),
  stripeEvents: new Map(),
  tokenAlerts: new Map(),
  tokens: new Map(),
  visitorTokens: new Map(),
  webhookDeliveries: [],
  webhookEndpoints: new Map(),
  workspaceBilling: new Map(),
};

const findWorkspaceJob = (
  state: MemoryStoreState,
  { workspaceId, jobId }: { readonly workspaceId: string; readonly jobId: string },
): MemoryJobEntry | undefined => {
  const entry = state.jobs.get(jobId);

  return entry?.job.workspaceId === workspaceId ? entry : undefined;
};

/** Whether the attempt that reports on a job no longer holds it. A caller that names no attempt always may. */
const hasLostClaim = (job: ScheduledJobRecord, expectedAttempts: number | undefined): boolean =>
  expectedAttempts !== undefined && (job.status !== "running" || job.attempts !== expectedAttempts);

/** Replaces a job of this workspace with what `next` makes of it. A job that isn't there stays absent. */
const replaceWorkspaceJob = (
  stateRef: Ref.Ref<MemoryStoreState>,
  { workspaceId, jobId }: { readonly workspaceId: string; readonly jobId: string },
  next: (entry: MemoryJobEntry, now: number) => MemoryJobEntry,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;

    yield* Ref.update(stateRef, (state) => {
      const entry = findWorkspaceJob(state, { workspaceId, jobId });

      return entry === undefined
        ? state
        : { ...state, jobs: new Map(state.jobs).set(jobId, next(entry, now)) };
    });
  });

const membershipKey = (workspaceId: string, userId: string): string => `${workspaceId}:${userId}`;

const evaluateMemoryUserDeletionSafety = (
  state: MemoryStoreState,
  userId: string,
): UserDeletionSafetyResult => {
  const userWorkspaceIds = new Set<string>();
  for (const rec of state.memberships.values()) {
    if (rec.userId === userId) {
      userWorkspaceIds.add(rec.workspaceId);
    }
  }

  const workspaceIds = globalThis.Array.from(userWorkspaceIds).toSorted();
  if (Array.isReadonlyArrayEmpty(workspaceIds)) {
    return { allowed: true, survivingOwnersByWorkspace: {}, workspaceIds };
  }

  const relevantMembers: WorkspaceMembershipRecord[] = [];
  for (const rec of state.memberships.values()) {
    if (userWorkspaceIds.has(rec.workspaceId)) {
      relevantMembers.push(rec);
    }
  }

  const erasingWorkspaceIds = new Set(
    pipe(
      Array.fromIterable(state.jobs.values()),
      Array.filter((rec) => rec.job.kind === "erasure"),
      Array.map((rec) => rec.job.workspaceId),
    ),
  );
  const safety = evaluateUserDeletionSafety(userId, relevantMembers, erasingWorkspaceIds);
  if (safety.blockedWorkspaceIds.length > 0) {
    return { allowed: false, blockedWorkspaceIds: safety.blockedWorkspaceIds };
  }

  return {
    allowed: true,
    survivingOwnersByWorkspace: safety.survivingOwnersByWorkspace,
    workspaceIds,
  };
};

const withoutMailOf = (
  mailAllowances: MemoryStoreState["mailAllowances"],
  hashes: readonly string[],
): MemoryStoreState["mailAllowances"] =>
  new Map([...mailAllowances].filter(([key]) => !hashes.includes(hashInMailAllowanceKey(key))));

const removeUserFromMemoryState = (state: MemoryStoreState, userId: string) => {
  let deletedMemberships = 0;
  const nextMemberships = new Map<string, WorkspaceMembershipRecord>();
  for (const [key, rec] of state.memberships) {
    if (rec.userId === userId) {
      deletedMemberships += 1;
    } else {
      nextMemberships.set(key, rec);
    }
  }

  let revokedApiKeys = 0;
  const nextApiKeys = new Map<string, PersistedApiKeyRecord>();
  for (const [id, rec] of state.apiKeys) {
    if (rec.userId === userId && !rec.revoked) {
      revokedApiKeys += 1;
      nextApiKeys.set(id, { ...rec, revoked: true });
    } else {
      nextApiKeys.set(id, rec);
    }
  }

  const nextAnalyticsOptOuts = new Set(state.analyticsOptOuts);
  nextAnalyticsOptOuts.delete(userId);
  const nextAuditEvents = state.auditEvents.filter(
    (event) => !(event.workspaceId === "_account" && event.actorId === userId),
  );

  return {
    deletedMemberships,
    nextState: {
      ...state,
      analyticsOptOuts: nextAnalyticsOptOuts,
      apiKeys: nextApiKeys,
      auditEvents: nextAuditEvents,
      memberships: nextMemberships,
    },
    revokedApiKeys,
  };
};

const isExpiredFinalAttemptEntry = (
  entry: MemoryJobEntry,
  kind: ScheduledJobRecord["kind"],
  now: number,
): boolean =>
  entry.job.kind === kind &&
  entry.job.status === "running" &&
  entry.leaseExpiresAtMs !== null &&
  entry.leaseExpiresAtMs <= now &&
  entry.job.attempts >= entry.job.maxAttempts;

const settleExpiredEntry = (entry: MemoryJobEntry, now: number) => {
  const lastError = entry.job.lastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR;
  const updated: ScheduledJobRecord = LASTING_JOB_KINDS.includes(entry.job.kind)
    ? {
        ...entry.job,
        attempts: 0,
        lastError,
        runAtMs: now + JOB_ROUND_DELAY_MS,
        status: "pending",
      }
    : { ...entry.job, lastError, status: "failed" };
  const nextEntry: MemoryJobEntry = {
    createdAtMs: entry.createdAtMs,
    job: updated,
    leaseExpiresAtMs: null,
    updatedAtMs: now,
  };
  return {
    entry: nextEntry,
    job: updated,
  };
};

/** Stores a billing snapshot, or returns `state` unchanged when a newer Stripe event is stored. */
const withWorkspaceBilling = (
  state: MemoryStoreState,
  snapshot: WorkspaceBillingSnapshot,
): MemoryStoreState => {
  const existing = state.workspaceBilling.get(snapshot.workspaceId);
  const existingWatermark = existing?.lastStripeEventCreated ?? null;
  const incomingWatermark = snapshot.lastStripeEventCreated ?? null;
  if (
    existing !== undefined &&
    existingWatermark !== null &&
    incomingWatermark !== null &&
    incomingWatermark < existingWatermark
  ) {
    return state;
  }

  let nextWatermark: number | null;
  if (existingWatermark !== null && incomingWatermark !== null) {
    nextWatermark = Math.max(existingWatermark, incomingWatermark);
  } else {
    nextWatermark = incomingWatermark ?? existingWatermark;
  }

  const boughtAsBusiness = snapshot.boughtAsBusiness ?? existing?.boughtAsBusiness;
  const next = new Map(state.workspaceBilling);
  next.set(snapshot.workspaceId, {
    billingEnabled: snapshot.billingEnabled,
    ...(boughtAsBusiness !== undefined ? { boughtAsBusiness } : {}),
    byoXAppConfigured: snapshot.byoXAppConfigured,
    ...(nextWatermark !== null ? { lastStripeEventCreated: nextWatermark } : {}),
    stripeCustomerId: snapshot.stripeCustomerId,
    stripeSubscriptionId: snapshot.stripeSubscriptionId,
    tier: snapshot.tier,
    workspaceId: snapshot.workspaceId,
  });

  return { ...state, workspaceBilling: next };
};

const compareDueJobsAsc = (left: MemoryJobEntry, right: MemoryJobEntry): number => {
  if (left.job.runAtMs !== right.job.runAtMs) {
    return left.job.runAtMs - right.job.runAtMs;
  }

  if (left.job.id < right.job.id) {
    return -1;
  }

  if (left.job.id > right.job.id) {
    return 1;
  }

  return 0;
};

const shareHolderOf = (state: MemoryStoreState, workspaceId: string): string => {
  const billing = state.workspaceBilling.get(workspaceId);
  const founder =
    billing?.billingEnabled === true && billing.tier === "free"
      ? founderOf(state, workspaceId)
      : undefined;

  return founder === undefined ? workspaceId : `user:${founder}`;
};

/** Orders due jobs so holders take turns, and leaves out those over the caller's limits. */
const shareDueJobs = (input: {
  readonly due: readonly MemoryJobEntry[];
  readonly kind: ScheduledJobRecord["kind"];
  readonly now: number;
  readonly share: JobShare;
  readonly state: MemoryStoreState;
}): readonly MemoryJobEntry[] => {
  const { due, kind, now, share, state } = input;
  const independent = new Set(
    pipe(
      Array.fromIterable(state.tokens.values()),
      Array.filter((token) => isIndependentBlueskyServer(token.serviceUrl)),
      Array.map((token) => token.workspaceId),
    ),
  );
  const servedAt = new Map<string, number>();
  for (const turn of state.jobTurns.values()) {
    if (turn.kind === kind) {
      const holder = shareHolderOf(state, turn.workspaceId);
      servedAt.set(holder, Math.max(servedAt.get(holder) ?? 0, turn.claimNumber));
    }
  }
  const turns = new Map<string, number>();
  let independentJobs = 0;
  for (const { job, leaseExpiresAtMs } of state.jobs.values()) {
    if (job.kind === kind && job.status === "running" && (leaseExpiresAtMs ?? 0) > now) {
      const holder = shareHolderOf(state, job.workspaceId);
      turns.set(holder, (turns.get(holder) ?? 0) + 1);
      independentJobs += independent.has(job.workspaceId) ? 1 : 0;
    }
  }

  return due
    .toSorted(compareDueJobsAsc)
    .map((entry) => {
      const holder = shareHolderOf(state, entry.job.workspaceId);
      const turn = (turns.get(holder) ?? 0) + 1;
      turns.set(holder, turn);

      return {
        dueSince: Math.max(entry.job.runAtMs, entry.createdAtMs),
        entry,
        servedAt: servedAt.get(holder) ?? 0,
        turn,
      };
    })
    .filter(({ turn }) => turn <= share.perWorkspace)
    .toSorted(
      (left, right) =>
        left.turn - right.turn || left.servedAt - right.servedAt || left.dueSince - right.dueSince,
    )
    .filter(({ entry }) => {
      if (!independent.has(entry.job.workspaceId)) {
        return true;
      }
      independentJobs += 1;

      return independentJobs <= share.independentServers;
    })
    .map(({ entry }) => entry);
};

/** The membership someone gets without naming a workspace: the one whose id sorts first. */
const firstMembershipOf = (
  state: MemoryStoreState,
  userId: string,
): WorkspaceMembershipRecord | undefined => {
  let first: WorkspaceMembershipRecord | undefined;
  for (const candidate of state.memberships.values()) {
    if (
      candidate.userId === userId &&
      (first === undefined || candidate.workspaceId < first.workspaceId)
    ) {
      first = candidate;
    }
  }

  return first;
};

const isLiveScaleSubscription = (
  billing: WorkspaceBillingSnapshot,
): billing is WorkspaceBillingSnapshot & { readonly stripeSubscriptionId: string } =>
  billing.tier === "scale" && billing.billingEnabled && billing.stripeSubscriptionId !== null;

const isActiveSocialToken = (token: EncryptedOAuthTokenRecord, workspaceId: string): boolean =>
  token.workspaceId === workspaceId && token.accountKind === "social" && token.paused !== true;

/** Memberships keep insertion order, which stands in for `created_at`. */
const founderOf = (state: MemoryStoreState, workspaceId: string): string | undefined =>
  globalThis.Array.from(state.memberships.values()).find(
    (membership) => membership.workspaceId === workspaceId && membership.role === "owner",
  )?.userId;

const isFreeAllowanceTaken = (state: MemoryStoreState, workspaceId: string): boolean => {
  const founder = founderOf(state, workspaceId);
  if (founder === undefined) {
    return false;
  }

  for (const membership of state.memberships.values()) {
    if (membership.workspaceId === workspaceId && membership.userId === founder) {
      return false;
    }

    const billing = state.workspaceBilling.get(membership.workspaceId);
    if (
      membership.userId === founder &&
      billing?.billingEnabled === true &&
      billing.tier === "free" &&
      founderOf(state, membership.workspaceId) === founder
    ) {
      return true;
    }
  }

  return false;
};

const matchesSocialServerScope = (
  serviceUrl: string | null,
  serverScope: SocialServerScope | undefined,
): boolean => {
  if (serverScope === undefined || serverScope === "all") {
    return true;
  }

  return isIndependentBlueskyServer(serviceUrl) === (serverScope === "independent");
};

const billingSnapshotOf = (
  state: MemoryStoreState,
  workspaceId: string,
): WorkspaceBillingSnapshot | null => {
  const billing = state.workspaceBilling.get(workspaceId);

  return billing === undefined
    ? null
    : { ...billing, freeAllowanceTaken: isFreeAllowanceTaken(state, workspaceId) };
};

/**
 * Deterministic in-memory `OperationalStore` backing local dev and fast test suites.
 */
export const OperationalStoreMemory: Layer.Layer<OperationalStore> = Layer.effect(
  OperationalStore,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<MemoryStoreState>(emptyMemoryState);
    const jobWake = makeJobWake<ScheduledJobKind>();
    let claimCount = 0;
    const syncMarks = new Map<string, DomainSyncMark>();
    const syncMarkLock = Semaphore.makeUnsafe(1);
    const isBehindVersion = (mark: DomainSyncMark): boolean => {
      const current = syncMarks.get(mark.key);

      return (
        current === undefined ||
        current.version < mark.version ||
        (current.version === mark.version && mark.allowSameVersion === true)
      );
    };

    return {
      jobWake,
      applyAtVersion: (mark, apply) =>
        syncMarkLock.withPermits(1)(
          Effect.suspend(() =>
            isBehindVersion(mark)
              ? Effect.map(apply, () => {
                  syncMarks.set(mark.key, mark);
                  return true;
                })
              : Effect.succeed(false),
          ),
        ),

      cancelJob: (workspaceId, jobId) =>
        Ref.update(stateRef, (state) => {
          const entry = findWorkspaceJob(state, { workspaceId, jobId });
          if (entry === undefined || entry.job.status === "completed") {
            return state;
          }

          const next = new Map(state.jobs);
          next.delete(jobId);

          return { ...state, jobs: next };
        }),

      deleteCompletedJob: (workspaceId, jobId) =>
        Ref.update(stateRef, (state) => {
          const entry = findWorkspaceJob(state, { workspaceId, jobId });
          if (entry === undefined || entry.job.status !== "completed") {
            return state;
          }

          const next = new Map(state.jobs);
          next.delete(jobId);

          return { ...state, jobs: next };
        }),

      checkAndRecordFingerprint: ({ fingerprint, postId, targetId, ttlMs, workspaceId }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify<
            MemoryStoreState,
            {
              readonly confirmed: boolean;
              readonly duplicate: boolean;
              readonly existingPostId: string | null;
              readonly existingTargetId: string | null;
            }
          >(stateRef, (state) => {
            const existing = state.fingerprints.get(fingerprint);

            if (existing !== undefined && existing.expiresAtMs > now) {
              return [
                {
                  confirmed: existing.confirmed,
                  duplicate: true,
                  existingPostId: existing.postId,
                  existingTargetId: existing.targetId,
                },
                state,
              ];
            }

            const next = new Map(state.fingerprints);
            next.set(fingerprint, {
              confirmed: false,
              expiresAtMs: now + ttlMs,
              postId,
              targetId,
              workspaceId,
            });

            return [
              { confirmed: false, duplicate: false, existingPostId: null, existingTargetId: null },
              { ...state, fingerprints: next },
            ];
          });
        }),

      confirmPublishFingerprint: ({ workspaceId, fingerprint }) =>
        Ref.update(stateRef, (state) => {
          const existing = state.fingerprints.get(fingerprint);
          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.fingerprints);
          next.set(fingerprint, { ...existing, confirmed: true });

          return { ...state, fingerprints: next };
        }),

      getPublishFingerprint: (fingerprint) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const state = yield* Ref.get(stateRef);
          const existing = state.fingerprints.get(fingerprint);
          if (existing === undefined || existing.expiresAtMs <= now) {
            return null;
          }

          return { confirmed: existing.confirmed, postId: existing.postId };
        }),

      reapExpiredFinalAttemptJobs: (kind, { limit = 20, leaseMs = DEFAULT_JOB_LEASE_MS } = {}) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(stateRef, (state) => {
            const next = new Map(state.jobs);
            const expired = globalThis.Array.from(state.jobs.values())
              .filter((entry) => isExpiredFinalAttemptEntry(entry, kind, now))
              .toSorted(compareDueJobsAsc)
              .slice(0, Math.max(0, limit));

            const reaped: ScheduledJobRecord[] = [];
            for (const item of expired) {
              if (kind === "publishPost") {
                const updated: ScheduledJobRecord = {
                  ...item.job,
                  lastError: item.job.lastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
                };
                next.set(updated.id, {
                  ...item,
                  job: updated,
                  leaseExpiresAtMs: now + leaseMs,
                  updatedAtMs: now,
                });
                reaped.push(updated);
              } else {
                const settled = settleExpiredEntry(item, now);
                next.set(settled.job.id, settled.entry);
                reaped.push(settled.job);
              }
            }

            return [reaped, { ...state, jobs: next }] as const;
          });
        }),

      checkUserDeletionSafety: (userId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => evaluateMemoryUserDeletionSafety(state, userId)),
        ),

      claimDueJobs: (
        kind,
        { limit = 20, leaseMs = DEFAULT_JOB_LEASE_MS, share = UNLIMITED_JOB_SHARE } = {},
      ) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(stateRef, (state) => {
            const next = new Map(state.jobs);
            const eligible: MemoryJobEntry[] = [];

            for (const [id, entry] of state.jobs) {
              const job = entry.job;
              if (job.kind !== kind) {
                continue;
              }

              // Settle expired final-attempt running jobs so they cannot remain zombie rows.
              // `publishPost` is excluded so `reapExpiredFinalAttemptJobs` always settles domain
              // outcomes before transitioning rows to `failed`.
              if (kind !== "publishPost" && isExpiredFinalAttemptEntry(entry, kind, now)) {
                next.set(id, settleExpiredEntry(entry, now).entry);
                continue;
              }

              const isDuePending = job.status === "pending" && job.runAtMs <= now;
              const isStaleRunning =
                job.status === "running" &&
                entry.leaseExpiresAtMs !== null &&
                entry.leaseExpiresAtMs <= now &&
                job.attempts < job.maxAttempts;

              if (isDuePending || isStaleRunning) {
                eligible.push(entry);
              }
            }

            const claimed: ScheduledJobRecord[] = [];
            const jobTurns = new Map(state.jobTurns);
            claimCount += 1;
            const taken = shareDueJobs({ due: eligible, kind, now, share, state })
              .slice(0, Math.max(0, limit))
              .toSorted(compareDueJobsAsc);
            for (const entry of taken) {
              const updated: ScheduledJobRecord = {
                ...entry.job,
                attempts: entry.job.attempts + 1,
                status: "running",
              };
              next.set(updated.id, {
                ...entry,
                job: updated,
                leaseExpiresAtMs: now + leaseMs,
                updatedAtMs: now,
              });
              claimed.push(updated);
              jobTurns.set(`${kind}:${updated.workspaceId}`, {
                claimNumber: claimCount,
                kind,
                workspaceId: updated.workspaceId,
              });
            }

            return [claimed, { ...state, jobs: next, jobTurns }] as const;
          });
        }),

      countOverdueJobs: (kind, overdueForMs) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const state = yield* Ref.get(stateRef);
          const overdueByMs = globalThis.Array.from(state.jobs.values())
            .filter(
              ({ job }) =>
                job.kind === kind && (job.status === "pending" || job.status === "running"),
            )
            .map(({ createdAtMs, job }) => now - Math.max(job.runAtMs, createdAtMs))
            .filter((lateByMs) => lateByMs > overdueForMs);

          return { count: overdueByMs.length, oldestOverdueMs: Math.max(0, ...overdueByMs) };
        }),

      getShareHolder: (workspaceId) =>
        Effect.map(Ref.get(stateRef), (state) => shareHolderOf(state, workspaceId)),

      renewJobLease: ({ workspaceId, jobId, expectedAttempts, leaseMs = DEFAULT_JOB_LEASE_MS }) =>
        replaceWorkspaceJob(stateRef, { workspaceId, jobId }, (entry, now) =>
          hasLostClaim(entry.job, expectedAttempts)
            ? entry
            : { ...entry, leaseExpiresAtMs: now + leaseMs, updatedAtMs: now },
        ),

      completeJob: ({ workspaceId, jobId, expectedAttempts }) =>
        replaceWorkspaceJob(stateRef, { workspaceId, jobId }, (entry, now) =>
          hasLostClaim(entry.job, expectedAttempts)
            ? entry
            : {
                createdAtMs: entry.createdAtMs,
                job: { ...entry.job, lastError: null, status: "completed" },
                leaseExpiresAtMs: null,
                updatedAtMs: now,
              },
        ),

      consumeOAuthState: (oauthState, expected) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(stateRef, (state) => {
            const found = state.oauthStates.get(oauthState);
            if (found === undefined) {
              return [null, state] as const;
            }

            if (
              expected !== undefined &&
              (found.kind !== expected.kind || found.provider !== expected.provider)
            ) {
              return [null, state] as const;
            }

            const next = new Map(state.oauthStates);
            next.delete(oauthState);

            return [
              found.expiresAtMs > now ? found : null,
              { ...state, oauthStates: next },
            ] as const;
          });
        }),

      peekOAuthState: (oauthState) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const state = yield* Ref.get(stateRef);
          const found = state.oauthStates.get(oauthState);

          return found !== undefined && found.expiresAtMs > now ? found : null;
        }),

      claimConnectSession: (tokenHash) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(
            stateRef,
            (state): readonly [number | null, MemoryStoreState] => {
              const found = state.visitorTokens.get(tokenHash)?.record;
              const heldSince = state.claimedConnectSessions.get(tokenHash);
              if (
                found === undefined ||
                found.kind !== "connect" ||
                found.revoked ||
                found.expiresAtMs <= now ||
                (heldSince !== undefined && heldSince > now - CONNECT_SESSION_CLAIM_MS)
              ) {
                return [null, state];
              }

              return [
                now,
                {
                  ...state,
                  claimedConnectSessions: new Map(state.claimedConnectSessions).set(tokenHash, now),
                },
              ];
            },
          );
        }),

      connectEncryptedToken: (record, maxAccounts) =>
        Ref.modify(stateRef, (state): readonly [ConnectTokenOutcome, MemoryStoreState] => {
          let previous: EncryptedOAuthTokenRecord | null = null;
          let activeCount = 0;
          for (const token of state.tokens.values()) {
            if (
              token.workspaceId === record.workspaceId &&
              token.accountKind === record.accountKind
            ) {
              activeCount += token.paused === true ? 0 : 1;
              if (
                previous === null &&
                token.platform === record.platform &&
                token.externalAccountId === record.externalAccountId
              ) {
                previous = token;
              }
            }
          }
          if (previous === null && maxAccounts !== null && activeCount >= maxAccounts) {
            return [{ _tag: "LimitReached" }, state];
          }

          const connected: EncryptedOAuthTokenRecord =
            previous === null
              ? record
              : {
                  ...record,
                  accountRefId: previous.accountRefId,
                  xAnalyticsOptIn: previous.xAnalyticsOptIn,
                };

          return [
            { _tag: "Connected", previous, record: connected },
            { ...state, tokens: withToken(state.tokens, connected) },
          ];
        }),

      countWorkspaceMembers: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => {
            let count = 0;

            for (const member of state.memberships.values()) {
              if (member.workspaceId === workspaceId) {
                count += 1;
              }
            }

            return count;
          }),
        ),

      countWorkspaceTokens: (workspaceId, accountKind) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => {
            let count = 0;

            for (const token of state.tokens.values()) {
              if (
                token.workspaceId === workspaceId &&
                token.accountKind === accountKind &&
                token.paused !== true
              ) {
                count += 1;
              }
            }

            return count;
          }),
        ),

      createOAuthApp: (app) =>
        Effect.flatten(
          Ref.modify(
            stateRef,
            (state): readonly [Effect.Effect<void, OperationalStoreError>, MemoryStoreState] => {
              const existing = state.oauthApps.get(app.id);
              if (existing !== undefined && existing.workspaceId !== app.workspaceId) {
                return [
                  Effect.fail(
                    new OperationalStoreError({
                      reason: `OAuth app "${app.id}" belongs to another workspace`,
                    }),
                  ),
                  state,
                ];
              }

              for (const other of state.oauthApps.values()) {
                if (other.id !== app.id && other.clientId === app.clientId) {
                  return [
                    Effect.fail(
                      new OperationalStoreError({
                        reason: `OAuth app client_id "${app.clientId}" already exists`,
                      }),
                    ),
                    state,
                  ];
                }
              }

              const next = new Map(state.oauthApps);
              next.set(
                app.id,
                existing !== undefined
                  ? {
                      ...existing,
                      name: app.name,
                      redirectUri: app.redirectUri,
                      scopes: app.scopes,
                      status: app.status,
                    }
                  : app,
              );

              return [Effect.void, { ...state, oauthApps: next }];
            },
          ),
        ),

      deleteByoXApp: (workspaceId) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.byoXApps);
          next.delete(workspaceId);

          return { ...state, byoXApps: next };
        }),

      deleteEncryptedToken: ({ workspaceId, accountRefId, expectedAccessTokenCiphertext }) =>
        Ref.update(stateRef, (state) => {
          const existing = state.tokens.get(accountRefId);
          if (
            existing === undefined ||
            existing.workspaceId !== workspaceId ||
            (expectedAccessTokenCiphertext !== undefined &&
              existing.accessTokenCiphertext !== expectedAccessTokenCiphertext)
          ) {
            return state;
          }

          const next = new Map(state.tokens);
          next.delete(accountRefId);

          return { ...state, tokens: next };
        }),

      deleteMembership: (workspaceId, userId) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.memberships);
          next.delete(membershipKey(workspaceId, userId));

          return { ...state, memberships: next };
        }),

      deleteOAuthApp: (workspaceId, appId) =>
        Ref.update(stateRef, (state) => {
          const existing = state.oauthApps.get(appId);

          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.oauthApps);
          next.delete(appId);

          return { ...state, oauthApps: next };
        }),

      deleteUserData: (userId, email) =>
        Effect.gen(function* () {
          const { memberships } = yield* Ref.get(stateRef);
          const memberEmails = pipe(
            [...memberships.values()],
            Array.filter((membership) => membership.userId === userId),
            Array.map((membership) => membership.email),
          );
          const mailHashes = yield* mailAllowanceHashes(
            mailSubjectsOfUser(userId, [...(email !== undefined ? [email] : []), ...memberEmails]),
          );

          return yield* Ref.modify(stateRef, (state) => {
            const { deletedMemberships, nextState, revokedApiKeys } = removeUserFromMemoryState(
              state,
              userId,
            );

            return [
              { deletedMemberships, revokedApiKeys },
              { ...nextState, mailAllowances: withoutMailOf(state.mailAllowances, mailHashes) },
            ] as const;
          });
        }),

      deleteWorkspaceData: Effect.fnUntraced(function* (workspaceId, keptJobId) {
        const mailHashes = yield* mailAllowanceHashes([workspaceId]);

        return yield* Ref.modify(stateRef, (state) => {
          for (const mark of syncMarks.values()) {
            if (mark.workspaceId === workspaceId) {
              syncMarks.delete(mark.key);
            }
          }

          const nextMemberships = new Map(
            globalThis.Array.from(state.memberships.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextApiKeys = new Map(
            globalThis.Array.from(state.apiKeys.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextTokens = new Map(
            globalThis.Array.from(state.tokens.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextJobs = new Map(
            globalThis.Array.from(state.jobs.entries()).filter(
              ([id, rec]) => rec.job.workspaceId !== workspaceId || id === keptJobId,
            ),
          );
          const nextApps = new Map(
            globalThis.Array.from(state.oauthApps.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextFingerprints = new Map(
            globalThis.Array.from(state.fingerprints.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextVisitorTokens = new Map(
            globalThis.Array.from(state.visitorTokens.entries()).filter(
              ([, entry]) => entry.record.workspaceId !== workspaceId,
            ),
          );
          const nextWebhookEndpoints = new Map(
            globalThis.Array.from(state.webhookEndpoints.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextOAuthStates = new Map(
            globalThis.Array.from(state.oauthStates.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextTokenAlerts = new Map(
            globalThis.Array.from(state.tokenAlerts.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextMediaAssets = new Map(
            globalThis.Array.from(state.mediaAssets.entries()).filter(
              ([key]) => !key.startsWith(`${workspaceId}:`),
            ),
          );
          const nextSaml = new Map(state.samlConfigs);
          nextSaml.delete(workspaceId);
          const nextScim = new Map(state.scimConfigs);
          nextScim.delete(workspaceId);
          const nextByoXApps = new Map(state.byoXApps);
          nextByoXApps.delete(workspaceId);
          const nextBilling = new Map(state.workspaceBilling);
          nextBilling.delete(workspaceId);
          const nextAnalyticsOptOuts = new Set(state.analyticsOptOuts);
          nextAnalyticsOptOuts.delete(workspaceId);

          return [
            { purgedTables: OPERATIONAL_WORKSPACE_PURGED_TABLE_COUNT },
            {
              ...state,
              analyticsOptOuts: nextAnalyticsOptOuts,
              apiKeys: nextApiKeys,
              auditEvents: state.auditEvents.filter((event) => event.workspaceId !== workspaceId),
              byoXApps: nextByoXApps,
              developerLogs: state.developerLogs.filter((log) => log.workspaceId !== workspaceId),
              fingerprints: nextFingerprints,
              jobs: nextJobs,
              jobTurns: new Map(
                globalThis.Array.from(state.jobTurns).filter(
                  ([, turn]) => turn.workspaceId !== workspaceId,
                ),
              ),
              mailAllowances: withoutMailOf(state.mailAllowances, mailHashes),
              mediaAssets: nextMediaAssets,
              memberships: nextMemberships,
              oauthApps: nextApps,
              oauthStates: nextOAuthStates,
              samlConfigs: nextSaml,
              scimConfigs: nextScim,
              tokenAlerts: nextTokenAlerts,
              tokens: nextTokens,
              visitorTokens: nextVisitorTokens,
              webhookDeliveries: state.webhookDeliveries.filter(
                (entry) => entry.record.workspaceId !== workspaceId,
              ),
              webhookEndpoints: nextWebhookEndpoints,
              workspaceBilling: nextBilling,
            },
          ] as const;
        });
      }),

      enqueueJob: (job) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          const outcome = yield* Ref.modify(stateRef, (state) => {
            const existing = state.jobs.get(job.id);
            if (existing !== undefined && existing.job.workspaceId !== job.workspaceId) {
              return ["foreign", state] as const;
            }
            const isRunning = existing?.job.status === "running";
            const isRepeated =
              job.fingerprint === null ? isRunning : existing?.job.fingerprint === job.fingerprint;
            if (existing?.job.status === "completed" || isRepeated) {
              return ["unchanged", state] as const;
            }

            const next = new Map(state.jobs);
            if (existing !== undefined && isRunning) {
              next.set(job.id, {
                ...existing,
                job: { ...existing.job, ...job, runAtMs: existing.job.runAtMs },
                nextRunAtMs: job.runAtMs,
                updatedAtMs: now,
              });

              return ["queuedNext", { ...state, jobs: next }] as const;
            }
            next.set(job.id, {
              createdAtMs: existing?.createdAtMs ?? now,
              job: {
                ...job,
                attempts: 0,
                lastError: null,
                status: "pending",
              },
              leaseExpiresAtMs: null,
              updatedAtMs: now,
            });

            return ["written", { ...state, jobs: next }] as const;
          });
          if (outcome === "foreign") {
            return yield* foreignJobIdError(job.id);
          }
          if (outcome === "written") {
            yield* jobWake.notify(job.kind, job.runAtMs);
          }
        }),

      failJob: ({ workspaceId, jobId, reason, retryAtMs, expectedAttempts }) =>
        replaceWorkspaceJob(stateRef, { workspaceId, jobId }, (entry, now) => {
          const { job } = entry;
          if (job.status === "completed" || hasLostClaim(job, expectedAttempts)) {
            return entry;
          }

          const shouldRetry = retryAtMs !== null && job.attempts < job.maxAttempts;
          if (!shouldRetry && entry.nextRunAtMs !== undefined) {
            return {
              createdAtMs: entry.createdAtMs,
              job: {
                ...job,
                attempts: 0,
                lastError: null,
                runAtMs: entry.nextRunAtMs,
                status: "pending",
              },
              leaseExpiresAtMs: null,
              updatedAtMs: now,
            };
          }

          return {
            ...entry,
            job: {
              ...job,
              lastError: reason,
              runAtMs: shouldRetry ? retryAtMs : job.runAtMs,
              status: shouldRetry ? "pending" : "failed",
            },
            leaseExpiresAtMs: null,
            updatedAtMs: now,
          };
        }),

      restartJob: ({ workspaceId, jobId, reason, runAtMs, expectedAttempts }) =>
        replaceWorkspaceJob(stateRef, { workspaceId, jobId }, (entry, now) =>
          hasLostClaim(entry.job, expectedAttempts)
            ? entry
            : {
                createdAtMs: entry.createdAtMs,
                job: { ...entry.job, attempts: 0, lastError: reason, runAtMs, status: "pending" },
                leaseExpiresAtMs: null,
                updatedAtMs: now,
              },
        ),

      findApiKeyByHash: (secretHash) =>
        Ref.get(stateRef).pipe(
          Effect.map(
            (state) =>
              globalThis.Array.from(state.apiKeys.values()).find(
                (key) => key.secretHash === secretHash,
              ) ?? null,
          ),
        ),

      findOAuthAppByClientId: (clientId) =>
        Ref.get(stateRef).pipe(
          Effect.map(
            (state) =>
              globalThis.Array.from(state.oauthApps.values()).find(
                (app) => app.clientId === clientId,
              ) ?? null,
          ),
        ),

      findScimByTokenHash: (tokenHash) =>
        Ref.get(stateRef).pipe(
          Effect.map(
            (state) =>
              globalThis.Array.from(state.scimConfigs.values()).find(
                (config) => config.enabled && config.tokenHash === tokenHash,
              ) ?? null,
          ),
        ),

      findVisitorTokenByHash: (tokenHash) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => state.visitorTokens.get(tokenHash)?.record ?? null),
        ),

      getByoXApp: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.byoXApps.get(workspaceId) ?? null)),

      getEncryptedToken: (accountRefId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.tokens.get(accountRefId) ?? null)),

      getJob: (jobId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.jobs.get(jobId)?.job ?? null)),

      deleteMediaAsset: (workspaceId, mediaAssetId) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.update(stateRef, (state) => {
            const key = `${workspaceId}:${mediaAssetId}`;
            const existing = state.mediaAssets.get(key);
            if (existing === undefined || existing._tag === "deleted") {
              return state;
            }
            const next = new Map(state.mediaAssets);
            next.set(key, { _tag: "deleted", deletedAtMs: now });

            return { ...state, mediaAssets: next };
          });
        }),

      getMediaAsset: (workspaceId, mediaAssetId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => {
            const entry = state.mediaAssets.get(`${workspaceId}:${mediaAssetId}`);

            return entry?._tag === "active" ? entry.record : null;
          }),
        ),

      listMediaAssets: (workspaceId, limit = 200) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => {
            const capped = Math.max(1, Math.min(500, Math.trunc(limit)));
            const items: MediaAssetRecord[] = [];
            for (const entry of state.mediaAssets.values()) {
              if (entry._tag === "active" && entry.record.workspaceId === workspaceId) {
                items.push(entry.record);
              }
            }

            return items
              .toSorted((left, right) => right.createdAtIso.localeCompare(left.createdAtIso))
              .slice(0, capped);
          }),
        ),

      listMediaAssetsByIds: (workspaceId, mediaAssetIds) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => {
            const found: MediaAssetRecord[] = [];
            for (const mediaAssetId of new Set(mediaAssetIds)) {
              const entry = state.mediaAssets.get(`${workspaceId}:${mediaAssetId}`);
              if (entry?._tag === "active") {
                found.push(entry.record);
              }
            }

            return found;
          }),
        ),

      getMembership: (workspaceId, userId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => state.memberships.get(membershipKey(workspaceId, userId)) ?? null),
        ),

      getSamlConfig: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.samlConfigs.get(workspaceId) ?? null)),

      getScimConfig: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.scimConfigs.get(workspaceId) ?? null)),

      findWorkspaceBillingByCustomerId: (stripeCustomerId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => {
            for (const workspaceId of state.workspaceBilling.keys()) {
              const billing = billingSnapshotOf(state, workspaceId);
              if (billing?.stripeCustomerId === stripeCustomerId) {
                return billing;
              }
            }

            return null;
          }),
        ),

      getWorkspaceBilling: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => billingSnapshotOf(state, workspaceId))),

      hasStripeEvent: (eventId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.stripeEvents.has(eventId))),

      isBehindVersion: (mark) => Effect.sync(() => isBehindVersion(mark)),

      listActiveWebhookEndpoints: (workspaceId, eventType) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.webhookEndpoints.values()).filter(
              (endpoint) =>
                endpoint.workspaceId === workspaceId &&
                !endpoint.revoked &&
                (eventType === undefined || endpoint.events.includes(eventType)),
            ),
          ),
        ),

      listApiKeys: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.apiKeys.values()).filter(
              (key) => key.workspaceId === workspaceId && !key.revoked,
            ),
          ),
        ),

      listAuditEvents: (workspaceId, limit = 100) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            state.auditEvents.filter((event) => event.workspaceId === workspaceId).slice(0, limit),
          ),
        ),

      listAuditEventsByAction: (workspaceId, actions) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            state.auditEvents.filter(
              (event) => event.workspaceId === workspaceId && actions.includes(event.action),
            ),
          ),
        ),

      listDeauthorizations: (action, asidHash) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            state.auditEvents.filter(
              (event) =>
                event.action === action && event.metadataJson.includes(`"asidHash":"${asidHash}"`),
            ),
          ),
        ),

      scrubDeauthorizationAsidHash: (action, asidHash) =>
        Ref.modify(stateRef, (state) => {
          let scrubbed = 0;
          const nextEvents = state.auditEvents.map((event) => {
            if (
              event.action === action &&
              event.metadataJson.includes(`"asidHash":"${asidHash}"`)
            ) {
              scrubbed += 1;

              return {
                ...event,
                metadataJson: stripAsidHashFromMetadata(event.metadataJson),
              };
            }

            return event;
          });

          return [scrubbed, scrubbed > 0 ? { ...state, auditEvents: nextEvents } : state] as const;
        }),

      listDeveloperLogs: (workspaceId, limit = 100) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            state.developerLogs.filter((log) => log.workspaceId === workspaceId).slice(0, limit),
          ),
        ),

      listAllAdTokenAccountRefs: Ref.get(stateRef).pipe(
        Effect.map((state) =>
          pipe(
            Array.fromIterable(state.tokens.values()),
            Array.filter((token) => token.accountKind === "ad"),
            Array.map(({ accountRefId, workspaceId }) => ({ accountRefId, workspaceId })),
          ),
        ),
      ),

      listDistinctTokenWorkspaces: Ref.get(stateRef).pipe(
        Effect.map((state) =>
          globalThis.Array.from(
            new Set(globalThis.Array.from(state.tokens.values()).map((token) => token.workspaceId)),
          ),
        ),
      ),

      listDistinctTokenWorkspacesForParts: (parts) => {
        const partSet = new Set(parts);
        if (partSet.size === 0) {
          return Effect.succeed([]);
        }

        return Ref.get(stateRef).pipe(
          Effect.map((state) => {
            const workspaceIds = new Set<string>();
            for (const token of state.tokens.values()) {
              const matches =
                (token.accountKind === "ad" && partSet.has("ads")) ||
                (token.accountKind === "social" &&
                  partSet.has(
                    isIndependentBlueskyServer(token.serviceUrl)
                      ? "independentServers"
                      : "platforms",
                  ));
              if (matches) {
                workspaceIds.add(token.workspaceId);
              }
            }

            return globalThis.Array.from(workspaceIds);
          }),
        );
      },

      listDistinctWorkspaces: Ref.get(stateRef).pipe(
        Effect.map((state) => {
          const workspaceIds = new Set<string>();
          for (const membership of state.memberships.values()) {
            workspaceIds.add(membership.workspaceId);
          }
          for (const token of state.tokens.values()) {
            workspaceIds.add(token.workspaceId);
          }
          for (const workspaceId of state.workspaceBilling.keys()) {
            workspaceIds.add(workspaceId);
          }

          return globalThis.Array.from(workspaceIds);
        }),
      ),

      listAccountAllowances: Ref.get(stateRef).pipe(
        Effect.map((state) =>
          globalThis.Array.from(state.workspaceBilling.values()).flatMap((billing) => {
            const social = globalThis.Array.from(state.tokens.values()).filter(
              (token) =>
                token.workspaceId === billing.workspaceId && token.accountKind === "social",
            );

            return billing.billingEnabled && Array.isReadonlyArrayNonEmpty(social)
              ? [
                  {
                    activeAccounts: social.filter((token) => token.paused !== true).length,
                    freeAllowanceTaken: isFreeAllowanceTaken(state, billing.workspaceId),
                    pausedAccounts: social.filter((token) => token.paused === true).length,
                    tier: billing.tier,
                    workspaceId: billing.workspaceId,
                  },
                ]
              : [];
          }),
        ),
      ),

      listScaleSubscriptions: Ref.get(stateRef).pipe(
        Effect.map((state) =>
          pipe(
            Array.fromIterable(state.workspaceBilling.values()),
            Array.filter(isLiveScaleSubscription),
            Array.map((billing) => ({
              connectedAccounts: globalThis.Array.from(state.tokens.values()).filter((token) =>
                isActiveSocialToken(token, billing.workspaceId),
              ).length,
              stripeSubscriptionId: billing.stripeSubscriptionId,
              workspaceId: billing.workspaceId,
            })),
          ),
        ),
      ),

      listExpiringTokens: (withinMs) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const cutoff = now + withinMs;
          const state = yield* Ref.get(stateRef);

          return globalThis.Array.from(state.tokens.values()).filter(
            (token) => token.expiresAtMs !== null && token.expiresAtMs <= cutoff,
          );
        }),

      listMembershipsForUser: (userId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.memberships.values()).filter(
              (member) => member.userId === userId,
            ),
          ),
        ),

      listOAuthApps: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.oauthApps.values()).filter(
              (app) => app.workspaceId === workspaceId,
            ),
          ),
        ),

      listOwnerEmails: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.memberships.values())
              .filter((member) => member.workspaceId === workspaceId && member.role === "owner")
              .map((member) => member.email),
          ),
        ),

      listSyncMarksByPrefix: (prefix) =>
        Effect.sync(() =>
          globalThis.Array.from(syncMarks.values())
            .filter((mark) => mark.key.startsWith(prefix))
            .map((mark) => ({ key: mark.key, workspaceId: mark.workspaceId })),
        ),

      listWorkspaceMembers: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.memberships.values()).filter(
              (member) => member.workspaceId === workspaceId,
            ),
          ),
        ),

      listWorkspaceTokens: (workspaceId, accountKind, serverScope) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            globalThis.Array.from(state.tokens.values()).filter(
              (token) =>
                token.workspaceId === workspaceId &&
                (accountKind === undefined || token.accountKind === accountKind) &&
                matchesSocialServerScope(token.serviceUrl, serverScope),
            ),
          ),
        ),

      recordAuditEvent: (event) =>
        Ref.update(stateRef, (state) => {
          if (state.auditEvents.some((existing) => existing.id === event.id)) {
            return state;
          }

          return {
            ...state,
            // A deauthorization is looked up however old it is.
            auditEvents: [event, ...state.auditEvents].filter(
              ({ action }, index) =>
                index < 500 ||
                action === "compliance.meta.deauthorized" ||
                action === "compliance.threads.deauthorized",
            ),
          };
        }),

      recordDeveloperLog: (log) =>
        Ref.update(stateRef, (state) => ({
          ...state,
          developerLogs: [redactDeveloperLogUrls(log), ...state.developerLogs].slice(0, 500),
        })),

      recordStripeEvent: (eventId) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.update(stateRef, (state) => {
            if (state.stripeEvents.has(eventId)) {
              return state;
            }
            const next = new Map(state.stripeEvents);
            next.set(eventId, now);

            return { ...state, stripeEvents: next };
          });
        }),

      hasRecentTokenAlert: ({ alertKey, withinMs }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const { tokenAlerts } = yield* Ref.get(stateRef);
          const existing = tokenAlerts.get(alertKey);

          return existing !== undefined && now - existing.alertedAtMs < withinMs;
        }),

      recordTokenAlertIfNew: ({ accountRefId, alertKey, cooldownMs, workspaceId }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(stateRef, (state) => {
            const existing = state.tokenAlerts.get(alertKey);
            if (existing !== undefined && now - existing.alertedAtMs < cooldownMs) {
              return [false, state] as const;
            }

            const next = new Map(state.tokenAlerts);
            next.set(alertKey, { accountRefId, alertedAtMs: now, workspaceId });

            return [true, { ...state, tokenAlerts: next }] as const;
          });
        }),

      pruneMailAllowances: (beforeMs) =>
        Ref.modify(stateRef, (state) => {
          const kept = new Map(
            [...state.mailAllowances].filter(([, entry]) => entry.dayStartMs >= beforeMs),
          );

          return [state.mailAllowances.size - kept.size, { ...state, mailAllowances: kept }];
        }),

      resetMailAllowance: (key) =>
        Ref.update(stateRef, (state) => {
          const kept = new Map(state.mailAllowances);
          kept.delete(key);

          return { ...state, mailAllowances: kept };
        }),

      takeMailAllowance: (allowances, nowMs) =>
        Ref.modify(stateRef, (state) => {
          const dayStartMs = utcDayStartMs(nowMs);
          const next = new Map(state.mailAllowances);

          for (const { key, limit } of allowances) {
            const entry = next.get(key);
            const sent = (entry?.dayStartMs === dayStartMs ? entry.sent : 0) + 1;
            if (sent > limit) {
              return [false, state];
            }
            next.set(key, { dayStartMs, sent });
          }

          return [true, { ...state, mailAllowances: next }];
        }),

      pruneExpiredOAuthStates: (nowMs) =>
        Ref.modify(stateRef, (state) => {
          let deleted = 0;
          const next = new Map(state.oauthStates);

          for (const [stateKey, record] of state.oauthStates) {
            if (record.expiresAtMs <= nowMs) {
              next.delete(stateKey);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? { ...state, oauthStates: next } : state] as const;
        }),

      pruneExpiredPublishFingerprints: (nowMs) =>
        Ref.modify(stateRef, (state) => {
          let deleted = 0;
          const next = new Map(state.fingerprints);

          for (const [fp, entry] of state.fingerprints) {
            if (entry.expiresAtMs <= nowMs) {
              next.delete(fp);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? { ...state, fingerprints: next } : state] as const;
        }),

      pruneExpiredVisitorTokens: (olderThanMs) =>
        Ref.modify(stateRef, (state) => {
          let deleted = 0;
          const next = new Map(state.visitorTokens);

          for (const [hash, entry] of state.visitorTokens) {
            if (
              entry.record.expiresAtMs < olderThanMs ||
              (entry.record.revoked && entry.createdAtMs < olderThanMs)
            ) {
              next.delete(hash);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? { ...state, visitorTokens: next } : state] as const;
        }),

      pruneOldDeveloperLogs: (olderThanMs) =>
        Ref.modify(stateRef, (state) => {
          const kept = state.developerLogs.filter((entry) => {
            const parsed = Date.parse(entry.createdAtIso);

            return Number.isNaN(parsed) || parsed >= olderThanMs;
          });
          const deleted = state.developerLogs.length - kept.length;

          return [deleted, deleted > 0 ? { ...state, developerLogs: kept } : state] as const;
        }),

      pruneOldScheduledJobs: (olderThanMs) =>
        Ref.modify(stateRef, (state) => {
          let deleted = 0;
          const next = new Map(state.jobs);

          for (const [id, entry] of state.jobs) {
            if (
              TERMINAL_SCHEDULED_JOB_STATUSES.has(entry.job.status) &&
              entry.updatedAtMs < olderThanMs
            ) {
              next.delete(id);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? { ...state, jobs: next } : state] as const;
        }),

      pruneOldStripeEvents: (olderThanMs) =>
        Ref.modify(stateRef, (state) => {
          let deleted = 0;
          const next = new Map(state.stripeEvents);

          for (const [eventId, processedAtMs] of state.stripeEvents) {
            if (processedAtMs < olderThanMs) {
              next.delete(eventId);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? { ...state, stripeEvents: next } : state] as const;
        }),

      pruneOldWebhookDeliveries: (olderThanMs) =>
        Ref.modify(stateRef, (state) => {
          const kept = state.webhookDeliveries.filter((entry) => entry.createdAtMs >= olderThanMs);
          const deleted = state.webhookDeliveries.length - kept.length;

          return [deleted, deleted > 0 ? { ...state, webhookDeliveries: kept } : state] as const;
        }),

      pruneSoftDeletedMediaAssets: (olderThanMs) =>
        Ref.modify(stateRef, (state) => {
          let deleted = 0;
          const next = new Map(state.mediaAssets);

          for (const [key, entry] of state.mediaAssets) {
            if (entry._tag === "deleted" && entry.deletedAtMs < olderThanMs) {
              next.delete(key);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? { ...state, mediaAssets: next } : state] as const;
        }),

      recordWebhookDelivery: (record) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.update(stateRef, (state) => ({
            ...state,
            webhookDeliveries: [{ createdAtMs: now, record }, ...state.webhookDeliveries].slice(
              0,
              500,
            ),
          }));
        }),

      releaseFingerprint: (fingerprint, postId) =>
        Ref.update(stateRef, (state) => {
          const existing = state.fingerprints.get(fingerprint);
          if (existing === undefined || existing.postId !== postId) {
            return state;
          }

          const next = new Map(state.fingerprints);
          next.delete(fingerprint);

          return { ...state, fingerprints: next };
        }),

      resolveApiKeyAuthContext: (secretHash) =>
        Ref.get(stateRef).pipe(
          Effect.map((state): ApiKeyAuthContextRecord | null => {
            let foundKey: PersistedApiKeyRecord | null = null;

            for (const key of state.apiKeys.values()) {
              if (key.secretHash === secretHash) {
                foundKey = key;
                break;
              }
            }

            if (foundKey === null || foundKey.revoked) {
              return null;
            }

            const membership = state.memberships.get(
              membershipKey(foundKey.workspaceId, foundKey.userId),
            );

            if (membership === undefined) {
              return null;
            }

            let activeSocialAccountCount = 0;

            for (const token of state.tokens.values()) {
              if (isActiveSocialToken(token, foundKey.workspaceId)) {
                activeSocialAccountCount += 1;
              }
            }

            return {
              activeSocialAccountCount,
              apiKey: foundKey,
              billing: billingSnapshotOf(state, foundKey.workspaceId),
              membershipRole: membership.role,
            };
          }),
        ),

      resolveMemberAuthContext: (userId, requestedWorkspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state): MemberAuthContextRecord | null => {
            const requested = requestedWorkspaceId?.trim() ?? "";
            const membership =
              requested.length > 0
                ? state.memberships.get(membershipKey(requested, userId))
                : firstMembershipOf(state, userId);

            if (membership === undefined) {
              return null;
            }

            let activeSocialAccountCount = 0;

            for (const token of state.tokens.values()) {
              if (isActiveSocialToken(token, membership.workspaceId)) {
                activeSocialAccountCount += 1;
              }
            }

            return {
              activeSocialAccountCount,
              billing: billingSnapshotOf(state, membership.workspaceId),
              membership,
            };
          }),
        ),

      revokeApiKey: (workspaceId, id) =>
        Ref.update(stateRef, (state) => {
          const existing = state.apiKeys.get(id);

          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.apiKeys);
          next.set(id, { ...existing, revoked: true });

          return { ...state, apiKeys: next };
        }),

      revokeOAuthApp: (workspaceId, appId) =>
        Ref.update(stateRef, (state) => {
          const existing = state.oauthApps.get(appId);

          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.oauthApps);
          next.set(appId, { ...existing, status: "revoked" });

          return { ...state, oauthApps: next };
        }),

      revokeVisitorTokenByResource: (workspaceId, kind, resourceId) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.visitorTokens);
          for (const [hash, entry] of state.visitorTokens) {
            if (
              entry.record.workspaceId === workspaceId &&
              entry.record.kind === kind &&
              entry.record.resourceId === resourceId
            ) {
              next.set(hash, { ...entry, record: { ...entry.record, revoked: true } });
            }
          }

          return { ...state, visitorTokens: next };
        }),

      revokeWebhookEndpoint: (workspaceId, endpointId) =>
        Ref.update(stateRef, (state) => {
          const existing = state.webhookEndpoints.get(endpointId);
          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.webhookEndpoints);
          next.set(endpointId, { ...existing, revoked: true });

          return { ...state, webhookEndpoints: next };
        }),

      saveApiKey: (record) =>
        Effect.flatten(
          Ref.modify(
            stateRef,
            (state): readonly [Effect.Effect<void, OperationalStoreError>, MemoryStoreState] => {
              const existing = state.apiKeys.get(record.id);
              if (existing !== undefined && existing.workspaceId !== record.workspaceId) {
                return [
                  Effect.fail(
                    new OperationalStoreError({
                      reason: `API key "${record.id}" belongs to another workspace`,
                    }),
                  ),
                  state,
                ];
              }

              for (const other of state.apiKeys.values()) {
                if (other.id !== record.id && other.secretHash === record.secretHash) {
                  return [
                    Effect.fail(
                      new OperationalStoreError({
                        reason: `API key secret hash already exists for another key`,
                      }),
                    ),
                    state,
                  ];
                }
              }

              const next = new Map(state.apiKeys);
              next.set(
                record.id,
                existing !== undefined
                  ? {
                      ...existing,
                      lastUsedAtIso: record.lastUsedAtIso ?? existing.lastUsedAtIso,
                      name: record.name,
                      prefix: record.prefix,
                      revoked: existing.revoked || record.revoked,
                      role: record.role,
                      scopes: record.scopes,
                      secretHash: record.secretHash,
                    }
                  : record,
              );

              return [Effect.void, { ...state, apiKeys: next }];
            },
          ),
        ),

      saveByoXApp: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.byoXApps);
          next.set(record.workspaceId, record);

          return { ...state, byoXApps: next };
        }),

      releaseConnectSession: (tokenHash, claimedAtMs) =>
        Ref.update(stateRef, (state) => {
          if (state.claimedConnectSessions.get(tokenHash) !== claimedAtMs) {
            return state;
          }

          const next = new Map(state.claimedConnectSessions);
          next.delete(tokenHash);

          return { ...state, claimedConnectSessions: next };
        }),

      replaceEncryptedToken: (record, expectedAccessTokenCiphertext) =>
        Ref.modify(stateRef, (state): readonly [boolean, MemoryStoreState] => {
          const existing = state.tokens.get(record.accountRefId);
          if (
            existing === undefined ||
            existing.workspaceId !== record.workspaceId ||
            (expectedAccessTokenCiphertext !== undefined &&
              existing.accessTokenCiphertext !== expectedAccessTokenCiphertext)
          ) {
            return [false, state];
          }

          return [
            true,
            {
              ...state,
              tokens: withToken(state.tokens, {
                ...record,
                xAnalyticsOptIn: existing.xAnalyticsOptIn,
              }),
            },
          ];
        }),

      saveEncryptedToken: (record) =>
        Effect.flatten(
          Ref.modify(
            stateRef,
            (state): readonly [Effect.Effect<void, OperationalStoreError>, MemoryStoreState] => {
              const existing = state.tokens.get(record.accountRefId);
              if (existing !== undefined && existing.workspaceId !== record.workspaceId) {
                return [
                  Effect.fail(
                    new OperationalStoreError({
                      reason: `OAuth token "${record.accountRefId}" belongs to another workspace`,
                    }),
                  ),
                  state,
                ];
              }

              return [Effect.void, { ...state, tokens: withToken(state.tokens, record) }];
            },
          ),
        ),

      saveMediaAsset: (record) =>
        Ref.modify(stateRef, (state) => {
          const key = `${record.workspaceId}:${record.mediaAssetId}`;
          if (state.mediaAssets.has(key)) {
            return ["exists" as const, state];
          }
          const next = new Map(state.mediaAssets);
          next.set(key, { _tag: "active", record });

          return ["saved" as const, { ...state, mediaAssets: next }];
        }),

      saveOAuthState: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.oauthStates);
          next.set(record.state, record);

          return { ...state, oauthStates: next };
        }),

      saveVisitorToken: (record) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Effect.flatten(
            Ref.modify(
              stateRef,
              (state): readonly [Effect.Effect<void, OperationalStoreError>, MemoryStoreState] => {
                const existing = state.visitorTokens.get(record.tokenHash);
                if (existing !== undefined && existing.record.workspaceId !== record.workspaceId) {
                  return [
                    Effect.fail(
                      new OperationalStoreError({
                        reason: "Visitor token belongs to another workspace",
                      }),
                    ),
                    state,
                  ];
                }

                const next = new Map(state.visitorTokens);
                next.set(
                  record.tokenHash,
                  existing !== undefined
                    ? {
                        ...existing,
                        record: {
                          ...existing.record,
                          expiresAtMs: record.expiresAtMs,
                          metadataJson: record.metadataJson,
                          revoked: existing.record.revoked || record.revoked,
                        },
                      }
                    : { createdAtMs: now, record },
                );

                return [Effect.void, { ...state, visitorTokens: next }];
              },
            ),
          );
        }),

      saveWebhookEndpoint: (record) =>
        Effect.flatten(
          Ref.modify(
            stateRef,
            (state): readonly [Effect.Effect<void, OperationalStoreError>, MemoryStoreState] => {
              const existing = state.webhookEndpoints.get(record.id);
              if (existing !== undefined && existing.workspaceId !== record.workspaceId) {
                return [
                  Effect.fail(
                    new OperationalStoreError({
                      reason: `Webhook endpoint "${record.id}" belongs to another workspace`,
                    }),
                  ),
                  state,
                ];
              }

              const next = new Map(state.webhookEndpoints);
              next.set(
                record.id,
                existing !== undefined
                  ? {
                      ...existing,
                      events: record.events,
                      revoked: existing.revoked || record.revoked,
                      secretCiphertext: record.secretCiphertext,
                      url: record.url,
                    }
                  : record,
              );

              return [Effect.void, { ...state, webhookEndpoints: next }];
            },
          ),
        ),

      touchApiKeyLastUsed: (id) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

          yield* Ref.update(stateRef, (state) => {
            const existing = state.apiKeys.get(id);

            if (existing === undefined) {
              return state;
            }

            const next = new Map(state.apiKeys);
            next.set(id, { ...existing, lastUsedAtIso: nowIso });

            return { ...state, apiKeys: next };
          });
        }),

      updateScimSyncStatus: (workspaceId, lastSyncedAt) =>
        Ref.update(stateRef, (state) => {
          const existing = state.scimConfigs.get(workspaceId);
          if (existing === undefined) {
            return state;
          }

          let syncedMembersCount = 0;
          for (const member of state.memberships.values()) {
            if (member.workspaceId === workspaceId) {
              syncedMembersCount += 1;
            }
          }

          const next = new Map(state.scimConfigs);
          next.set(workspaceId, {
            ...existing,
            lastSyncedAt,
            syncedMembersCount,
          });

          return { ...state, scimConfigs: next };
        }),

      stampMissingXClientId: (workspaceId, clientId) =>
        Ref.update(stateRef, (state) => {
          let changed = false;
          const next = new Map(state.tokens);
          for (const [id, rec] of state.tokens) {
            if (
              rec.workspaceId === workspaceId &&
              rec.accountKind === "social" &&
              rec.platform === "x" &&
              (rec.oauthClientId === undefined || rec.oauthClientId === null)
            ) {
              next.set(id, { ...rec, oauthClientId: clientId });
              changed = true;
            }
          }

          return changed ? { ...state, tokens: next } : state;
        }),

      updateTokenCurrency: ({ workspaceId, accountRefId, currency }) =>
        Ref.update(stateRef, (state) => {
          const existing = state.tokens.get(accountRefId);
          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.tokens);
          next.set(accountRefId, { ...existing, currency });

          return { ...state, tokens: next };
        }),

      updateTokenHandle: ({ workspaceId, accountRefId, handle }) =>
        Ref.update(stateRef, (state) => {
          const existing = state.tokens.get(accountRefId);
          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.tokens);
          next.set(accountRefId, { ...existing, handle });

          return { ...state, tokens: next };
        }),

      setKeptAccounts: (workspaceId, accountRefIds) =>
        Ref.update(stateRef, (state) => {
          const kept = new Set(accountRefIds);
          const next = new Map(state.tokens);
          for (const [id, token] of state.tokens) {
            if (token.workspaceId === workspaceId && token.accountKind === "social") {
              next.set(id, { ...token, keepOnDowngrade: kept.has(id) });
            }
          }

          return { ...state, tokens: next };
        }),

      resumeToken: ({ workspaceId, accountRefId, maxAccounts }) =>
        Ref.modify(stateRef, (state): readonly [boolean, MemoryStoreState] => {
          const existing = state.tokens.get(accountRefId);
          if (
            existing === undefined ||
            existing.workspaceId !== workspaceId ||
            existing.accountKind !== "social" ||
            existing.paused !== true
          ) {
            return [true, state];
          }

          const activeCount = globalThis.Array.from(state.tokens.values()).filter((token) =>
            isActiveSocialToken(token, workspaceId),
          ).length;
          if (maxAccounts !== null && activeCount >= maxAccounts) {
            return [false, state];
          }

          const next = new Map(state.tokens);
          next.set(accountRefId, { ...existing, paused: false });

          return [true, { ...state, tokens: next }];
        }),

      setTokenPaused: ({ workspaceId, accountRefId, paused }) =>
        Ref.update(stateRef, (state) => {
          const existing = state.tokens.get(accountRefId);
          if (
            existing === undefined ||
            existing.workspaceId !== workspaceId ||
            existing.accountKind !== "social"
          ) {
            return state;
          }

          const next = new Map(state.tokens);
          next.set(accountRefId, { ...existing, paused });

          return { ...state, tokens: next };
        }),

      updateTokenXAnalyticsOptIn: ({ workspaceId, accountRefId, enabled }) =>
        Ref.update(stateRef, (state) => {
          const existing = state.tokens.get(accountRefId);
          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.tokens);
          next.set(accountRefId, { ...existing, xAnalyticsOptIn: enabled });

          return { ...state, tokens: next };
        }),

      saveMemberProfile: (record) =>
        Ref.modify(stateRef, (state) => {
          const key = membershipKey(record.workspaceId, record.userId);
          const existing = state.memberships.get(key);
          const saved =
            existing === undefined
              ? record
              : { ...existing, email: record.email, name: record.name };

          return [
            { added: existing === undefined, role: saved.role },
            { ...state, memberships: new Map(state.memberships).set(key, saved) },
          ] as const;
        }),

      upsertMembership: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.memberships);
          next.set(membershipKey(record.workspaceId, record.userId), record);

          return { ...state, memberships: next };
        }),

      setByoXAppConfigured: (workspaceId, configured) =>
        Ref.update(stateRef, (state) => {
          const existing = state.workspaceBilling.get(workspaceId);
          const next = new Map(state.workspaceBilling);
          if (existing !== undefined) {
            next.set(workspaceId, {
              ...existing,
              byoXAppConfigured: configured,
            });
          } else {
            next.set(workspaceId, {
              billingEnabled: false,
              byoXAppConfigured: configured,
              stripeCustomerId: null,
              stripeSubscriptionId: null,
              tier: "free",
              workspaceId,
            });
          }

          return { ...state, workspaceBilling: next };
        }),

      upsertSamlConfig: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.samlConfigs);
          next.set(record.workspaceId, record);

          return { ...state, samlConfigs: next };
        }),

      upsertScimConfig: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.scimConfigs);
          next.set(record.workspaceId, record);

          return { ...state, scimConfigs: next };
        }),

      updateWorkspaceBilling: (snapshot) =>
        Ref.modify(stateRef, (state) => {
          if (!state.workspaceBilling.has(snapshot.workspaceId)) {
            return [false, state] as const;
          }

          const nextState = withWorkspaceBilling(state, snapshot);

          return [nextState !== state, nextState] as const;
        }),

      isAnalyticsOptedOut: (subjectIds) =>
        Effect.map(Ref.get(stateRef), (state) =>
          subjectIds.some((id) => {
            const trimmed = id.trim();
            return trimmed.length > 0 && state.analyticsOptOuts.has(trimmed);
          }),
        ),

      recordAnalyticsOptOut: (subjectId) => {
        const trimmed = subjectId.trim();
        if (trimmed.length === 0) {
          return Effect.void;
        }

        return Ref.update(stateRef, (state) => {
          if (state.analyticsOptOuts.has(trimmed)) {
            return state;
          }

          const next = new Set(state.analyticsOptOuts);
          next.add(trimmed);

          return { ...state, analyticsOptOuts: next };
        });
      },

      removeAnalyticsOptOut: (subjectId) => {
        const trimmed = subjectId.trim();
        if (trimmed.length === 0) {
          return Effect.void;
        }

        return Ref.update(stateRef, (state) => {
          if (!state.analyticsOptOuts.has(trimmed)) {
            return state;
          }

          const next = new Set(state.analyticsOptOuts);
          next.delete(trimmed);

          return { ...state, analyticsOptOuts: next };
        });
      },

      upsertWorkspaceBilling: (snapshot) =>
        Ref.update(stateRef, (state) => withWorkspaceBilling(state, snapshot)),

      activateMetaDeletionRequest: (confirmationCode, readyAtIso) =>
        Ref.update(stateRef, (state) => {
          const existing = state.metaDeletionRequests.get(confirmationCode);
          if (existing === undefined || existing.status !== "revoking") {
            return state;
          }

          const next = new Map(state.metaDeletionRequests);
          next.set(confirmationCode, {
            ...existing,
            createdAtIso: readyAtIso,
            status: "pending_purge",
          });

          return { ...state, metaDeletionRequests: next };
        }),

      completePendingMetaDeletionRequests: (createdBeforeMs, completedAtMs) =>
        Ref.modify(stateRef, (state) => {
          const completedAtIso = DateTime.formatIso(DateTime.makeUnsafe(completedAtMs));
          let completed = 0;
          const next = new Map(state.metaDeletionRequests);

          for (const [code, entry] of state.metaDeletionRequests) {
            const createdAtMs = Date.parse(entry.createdAtIso);
            if (
              entry.status === "pending_purge" &&
              !Number.isNaN(createdAtMs) &&
              createdAtMs <= createdBeforeMs
            ) {
              next.set(code, {
                ...entry,
                completedAtIso,
                status: "completed",
              });
              completed += 1;
            }
          }

          return [
            completed,
            completed > 0 ? { ...state, metaDeletionRequests: next } : state,
          ] as const;
        }),

      deleteMetaDeletionRequest: (confirmationCode) =>
        Ref.update(stateRef, (state) => {
          const existing = state.metaDeletionRequests.get(confirmationCode);
          if (existing === undefined || existing.status !== "revoking") {
            return state;
          }

          const next = new Map(state.metaDeletionRequests);
          next.delete(confirmationCode);

          return { ...state, metaDeletionRequests: next };
        }),

      getMetaDeletionRequest: (confirmationCode) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => state.metaDeletionRequests.get(confirmationCode) ?? null),
        ),

      recordMetaDeletionRequest: (record) =>
        Ref.update(stateRef, (state) => {
          if (state.metaDeletionRequests.has(record.confirmationCode)) {
            return state;
          }

          const next = new Map(state.metaDeletionRequests);
          next.set(record.confirmationCode, record);

          return { ...state, metaDeletionRequests: next };
        }),
    };
  }),
);
