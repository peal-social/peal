import type { PlanTier } from "@peal/shared/Pricing";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

export type AuditCategory = "ads" | "auth" | "keys" | "connections" | "workspace";
export type AuditActorKind = "human" | "agent" | "system";
export type ScheduledJobKind = "publishPost" | "liveVerification" | "webhookDelivery" | "erasure";
export type ScheduledJobStatus = "pending" | "running" | "completed" | "failed";

export interface WorkspaceMembershipRecord {
  readonly email: string;
  readonly mfaEnabled: boolean;
  readonly name: string;
  readonly role: WorkspaceRole;
  readonly userId: string;
  readonly workspaceId: string;
}

export interface PersistedApiKeyRecord {
  readonly createdAtIso: string;
  readonly id: string;
  readonly lastUsedAtIso: string | null;
  readonly name: string;
  readonly prefix: string;
  readonly revoked: boolean;
  readonly role: WorkspaceRole;
  readonly scopes: readonly ApiScope[];
  readonly secretHash: string;
  readonly userId: string;
  readonly workspaceId: string;
}

export interface EncryptedOAuthTokenRecord {
  readonly accessTokenCiphertext: string;
  readonly accountKind: "social" | "ad";
  readonly accountRefId: string;
  readonly expiresAtMs: number | null;
  readonly externalAccountId: string;
  readonly handle: string;
  readonly loginCustomerId: string | null;
  readonly platform: string;
  readonly refreshTokenCiphertext: string | null;
  readonly scopes: string;
  readonly serviceUrl: string | null;
  readonly workspaceId: string;
  readonly xAnalyticsOptIn: boolean;
}

export interface ScheduledJobRecord {
  readonly attempts: number;
  readonly fingerprint: string | null;
  readonly id: string;
  readonly kind: ScheduledJobKind;
  readonly lastError: string | null;
  readonly maxAttempts: number;
  readonly payloadJson: string;
  readonly runAtMs: number;
  readonly status: ScheduledJobStatus;
  readonly targetRef: string;
  readonly workspaceId: string;
}

export interface AuditEventRecord {
  readonly action: string;
  readonly actorId: string;
  readonly actorKind: AuditActorKind;
  readonly actorLabel: string;
  readonly category: AuditCategory;
  readonly createdAtIso: string;
  readonly id: string;
  readonly ipAddress: string;
  readonly metadataJson: string;
  readonly targetId: string;
  readonly workspaceId: string;
}

export interface DeveloperLogRecord {
  readonly createdAtIso: string;
  readonly endpoint: string;
  readonly id: string;
  readonly kind: "api" | "webhook";
  readonly latencyMs: number;
  readonly method: string;
  readonly requestSummary: string;
  readonly responseSummary: string;
  readonly statusCode: number;
  readonly workspaceId: string;
}

export interface EnterpriseSamlRecord {
  readonly acsUrl: string;
  readonly certificate: string;
  readonly domain: string;
  readonly domainVerified: boolean;
  readonly enabled: boolean;
  readonly entityId: string;
  readonly entryPoint?: string;
  readonly issuer: string;
  readonly metadataUrl: string;
  readonly providerId: string;
  readonly verificationToken?: string;
  readonly workspaceId: string;
}

export interface WebhookEndpointRecord {
  readonly createdAtIso: string;
  readonly events: readonly string[];
  readonly id: string;
  readonly revoked: boolean;
  readonly secretCiphertext: string;
  readonly url: string;
  readonly workspaceId: string;
}

export interface WebhookDeliveryRecord {
  readonly attempt: number;
  readonly deliveredAtIso: string | null;
  readonly endpointId: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly id: string;
  readonly lastError: string | null;
  readonly latencyMs: number;
  readonly requestSummary: string;
  readonly responseSummary: string;
  readonly statusCode: number | null;
  readonly workspaceId: string;
}

export interface VisitorTokenRecord {
  readonly expiresAtMs: number;
  readonly kind: "review" | "connect";
  readonly metadataJson: string;
  readonly resourceId: string;
  readonly revoked: boolean;
  readonly tokenHash: string;
  readonly workspaceId: string;
}

export interface ByoXAppRecord {
  readonly clientId: string;
  readonly clientSecretCiphertext: string;
  readonly updatedAtIso: string;
  readonly workspaceId: string;
}

export interface OAuthConnectStateRecord {
  readonly codeVerifier: string;
  readonly connectTokenHash: string | null;
  readonly expiresAtMs: number;
  readonly kind: "social" | "ad";
  readonly provider: string;
  readonly redirectAfter: string;
  readonly state: string;
  readonly workspaceId: string;
}

export interface WorkspaceBillingSnapshot {
  readonly billingEnabled: boolean;
  readonly byoXAppConfigured: boolean;
  readonly stripeCustomerId: string | null;
  readonly stripeSubscriptionId: string | null;
  readonly tier: PlanTier;
  readonly workspaceId: string;
}

export interface EnterpriseScimRecord {
  readonly connectionId: string;
  readonly enabled: boolean;
  readonly endpointUrl: string;
  readonly lastSyncedAt: string;
  readonly syncedMembersCount: number;
  readonly tokenHash: string;
  readonly tokenPrefix: string;
  readonly workspaceId: string;
}

export interface EnterpriseOAuthAppRecord {
  readonly clientId: string;
  readonly createdAtIso: string;
  readonly createdByUserId: string;
  readonly id: string;
  readonly name: string;
  readonly redirectUri: string;
  readonly scopes: readonly string[];
  readonly status: "active" | "revoked";
  readonly workspaceId: string;
}

export interface MediaAssetRecord {
  readonly byteSize: number;
  readonly contentType: string;
  readonly createdAtIso: string;
  readonly fileName: string;
  readonly mediaAssetId: string;
  readonly objectKey: string;
  readonly publicUrl: string;
  readonly workspaceId: string;
}

export class OperationalStoreError extends Schema.TaggedError<
  OperationalStoreError,
  { readonly brand: unique symbol }
>()("OperationalStoreError", {
  reason: Schema.String,
}) {}

const StringArrayJson = Schema.fromJsonString(Schema.Array(Schema.String));

const encodeStringArrayEffect = (items: readonly string[]): Effect.Effect<string> =>
  Schema.encodeEffect(StringArrayJson)([...items]).pipe(Effect.orElseSucceed(() => "[]"));

const decodeStringArrayOption = (raw: string): readonly string[] =>
  Option.getOrElse(Schema.decodeOption(StringArrayJson)(raw), () => []);

const isApiScope = (value: string): value is ApiScope =>
  value === "workspace:read" ||
  value === "workspace:write" ||
  value === "workspace:publish" ||
  value === "ads:read" ||
  value === "ads:propose";

const isWorkspaceRole = (value: string): value is WorkspaceRole =>
  value === "owner" || value === "editor" || value === "approver";

const decodeApiScopes = (raw: string): readonly ApiScope[] =>
  decodeStringArrayOption(raw).filter(isApiScope);

const utf8Encoder = new TextEncoder();

export const sha256Hex = (value: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", utf8Encoder.encode(value));

    return Buffer.from(digest).toString("hex");
  });

export interface ApiKeyAuthContextRecord {
  readonly activeSocialAccountCount: number;
  readonly apiKey: PersistedApiKeyRecord;
  readonly billing: WorkspaceBillingSnapshot | null;
  readonly membershipRole: WorkspaceRole;
}

export interface MemberAuthContextRecord {
  readonly activeSocialAccountCount: number;
  readonly billing: WorkspaceBillingSnapshot | null;
  readonly membership: WorkspaceMembershipRecord;
}

export type DeleteUserDataIfSafeResult =
  | {
      readonly blockedWorkspaceIds: readonly string[];
      readonly deleted: false;
    }
  | {
      readonly deleted: true;
      readonly deletedMemberships: number;
      readonly revokedApiKeys: number;
      readonly survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>>;
    };

export interface OperationalStoreShape {
  // Memberships & RBAC
  readonly countWorkspaceMembers: (
    workspaceId: string,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly deleteMembership: (
    workspaceId: string,
    userId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly deleteUserData: (
    userId: string,
  ) => Effect.Effect<
    { readonly deletedMemberships: number; readonly revokedApiKeys: number },
    OperationalStoreError
  >;
  readonly deleteUserDataIfNotSoleOwner: (
    userId: string,
  ) => Effect.Effect<DeleteUserDataIfSafeResult, OperationalStoreError>;
  readonly deleteWorkspaceData: (
    workspaceId: string,
  ) => Effect.Effect<{ readonly purgedTables: number }, OperationalStoreError>;
  readonly getMembership: (
    workspaceId: string,
    userId: string,
  ) => Effect.Effect<WorkspaceMembershipRecord | null, OperationalStoreError>;
  readonly listMembershipsForUser: (
    userId: string,
  ) => Effect.Effect<readonly WorkspaceMembershipRecord[], OperationalStoreError>;
  readonly listOwnerEmails: (
    workspaceId: string,
  ) => Effect.Effect<readonly string[], OperationalStoreError>;
  readonly listWorkspaceMembers: (
    workspaceId: string,
  ) => Effect.Effect<readonly WorkspaceMembershipRecord[], OperationalStoreError>;
  readonly resolveApiKeyAuthContext: (
    secretHash: string,
  ) => Effect.Effect<ApiKeyAuthContextRecord | null, OperationalStoreError>;
  readonly resolveMemberAuthContext: (
    userId: string,
    requestedWorkspaceId?: string,
  ) => Effect.Effect<MemberAuthContextRecord | null, OperationalStoreError>;
  readonly upsertMembership: (
    record: WorkspaceMembershipRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Hashed API keys
  readonly findApiKeyByHash: (
    secretHash: string,
  ) => Effect.Effect<PersistedApiKeyRecord | null, OperationalStoreError>;
  readonly listApiKeys: (
    workspaceId: string,
  ) => Effect.Effect<readonly PersistedApiKeyRecord[], OperationalStoreError>;
  readonly revokeApiKey: (id: string) => Effect.Effect<void, OperationalStoreError>;
  readonly saveApiKey: (
    record: PersistedApiKeyRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly touchApiKeyLastUsed: (id: string) => Effect.Effect<void, OperationalStoreError>;

  // Encrypted OAuth credential vault
  readonly countWorkspaceTokens: (
    workspaceId: string,
    accountKind: "social" | "ad",
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly deleteEncryptedToken: (
    accountRefId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly getEncryptedToken: (
    accountRefId: string,
  ) => Effect.Effect<EncryptedOAuthTokenRecord | null, OperationalStoreError>;
  readonly listDistinctTokenWorkspaces: Effect.Effect<readonly string[], OperationalStoreError>;
  readonly listExpiringTokens: (
    withinMs: number,
  ) => Effect.Effect<readonly EncryptedOAuthTokenRecord[], OperationalStoreError>;
  readonly listWorkspaceTokens: (
    workspaceId: string,
    accountKind?: "social" | "ad",
  ) => Effect.Effect<readonly EncryptedOAuthTokenRecord[], OperationalStoreError>;
  readonly saveEncryptedToken: (
    record: EncryptedOAuthTokenRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly updateTokenXAnalyticsOptIn: (
    workspaceId: string,
    accountRefId: string,
    enabled: boolean,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Scheduled jobs + 23h publish dedupe fingerprint
  readonly cancelJob: (jobId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly checkAndRecordFingerprint: (input: {
    readonly fingerprint: string;
    readonly postId: string;
    readonly targetId: string;
    readonly ttlMs: number;
    readonly workspaceId: string;
  }) => Effect.Effect<
    { readonly duplicate: boolean; readonly existingPostId: string | null },
    OperationalStoreError
  >;
  readonly claimDueJobs: (
    kind: ScheduledJobKind,
    limit?: number,
    leaseMs?: number,
  ) => Effect.Effect<readonly ScheduledJobRecord[], OperationalStoreError>;
  readonly completeJob: (jobId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly enqueueJob: (
    job: Omit<ScheduledJobRecord, "attempts" | "lastError" | "status">,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly failJob: (
    jobId: string,
    reason: string,
    retryAtMs: number | null,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly releaseFingerprint: (
    fingerprint: string,
    postId: string,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Audit & Developer logs
  readonly listAuditEvents: (
    workspaceId: string,
    limit?: number,
  ) => Effect.Effect<readonly AuditEventRecord[], OperationalStoreError>;
  readonly listDeveloperLogs: (
    workspaceId: string,
    limit?: number,
  ) => Effect.Effect<readonly DeveloperLogRecord[], OperationalStoreError>;
  readonly recordAuditEvent: (
    event: AuditEventRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly recordDeveloperLog: (
    log: DeveloperLogRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Enterprise SAML, SCIM & OAuth Apps
  readonly createOAuthApp: (
    app: EnterpriseOAuthAppRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly deleteOAuthApp: (
    workspaceId: string,
    appId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly findOAuthAppByClientId: (
    clientId: string,
  ) => Effect.Effect<EnterpriseOAuthAppRecord | null, OperationalStoreError>;
  readonly findScimByTokenHash: (
    tokenHash: string,
  ) => Effect.Effect<EnterpriseScimRecord | null, OperationalStoreError>;
  readonly getSamlConfig: (
    workspaceId: string,
  ) => Effect.Effect<EnterpriseSamlRecord | null, OperationalStoreError>;
  readonly getScimConfig: (
    workspaceId: string,
  ) => Effect.Effect<EnterpriseScimRecord | null, OperationalStoreError>;
  readonly listOAuthApps: (
    workspaceId: string,
  ) => Effect.Effect<readonly EnterpriseOAuthAppRecord[], OperationalStoreError>;
  readonly revokeOAuthApp: (
    workspaceId: string,
    appId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly upsertSamlConfig: (
    record: EnterpriseSamlRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly upsertScimConfig: (
    record: EnterpriseScimRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Webhook endpoints & deliveries
  readonly listActiveWebhookEndpoints: (
    workspaceId: string,
    eventType?: string,
  ) => Effect.Effect<readonly WebhookEndpointRecord[], OperationalStoreError>;
  readonly recordWebhookDelivery: (
    record: WebhookDeliveryRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly revokeWebhookEndpoint: (
    workspaceId: string,
    endpointId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly saveWebhookEndpoint: (
    record: WebhookEndpointRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Durable Visitor Tokens (/review/:token, /connect/:token)
  readonly findVisitorTokenByHash: (
    tokenHash: string,
  ) => Effect.Effect<VisitorTokenRecord | null, OperationalStoreError>;
  readonly revokeVisitorTokenByResource: (
    workspaceId: string,
    kind: "review" | "connect",
    resourceId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly saveVisitorToken: (
    record: VisitorTokenRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Stripe Webhook event deduplication & Workspace billing snapshot
  readonly deleteStripeEvent: (eventId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly getWorkspaceBilling: (
    workspaceId: string,
  ) => Effect.Effect<WorkspaceBillingSnapshot | null, OperationalStoreError>;
  readonly recordStripeEventIfNew: (
    eventId: string,
  ) => Effect.Effect<boolean, OperationalStoreError>;
  readonly upsertWorkspaceBilling: (
    snapshot: WorkspaceBillingSnapshot,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Uploaded media asset metadata
  readonly getMediaAsset: (
    workspaceId: string,
    mediaAssetId: string,
  ) => Effect.Effect<MediaAssetRecord | null, OperationalStoreError>;
  readonly saveMediaAsset: (record: MediaAssetRecord) => Effect.Effect<void, OperationalStoreError>;

  // BYO X Developer App credentials & OAuth Connect PKCE states
  readonly consumeOAuthState: (
    state: string,
  ) => Effect.Effect<OAuthConnectStateRecord | null, OperationalStoreError>;
  readonly deleteByoXApp: (workspaceId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly getByoXApp: (
    workspaceId: string,
  ) => Effect.Effect<ByoXAppRecord | null, OperationalStoreError>;
  readonly saveByoXApp: (record: ByoXAppRecord) => Effect.Effect<void, OperationalStoreError>;
  readonly saveOAuthState: (
    record: OAuthConnectStateRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Token health alert deduplication
  readonly recordTokenAlertIfNew: (input: {
    readonly accountRefId: string;
    readonly alertKey: string;
    readonly cooldownMs: number;
    readonly workspaceId: string;
  }) => Effect.Effect<boolean, OperationalStoreError>;
}

export class OperationalStore extends Context.Service<OperationalStore, OperationalStoreShape>()(
  "Peal/OperationalStore",
) {}

const DEFAULT_JOB_LEASE_MS = 5 * 60 * 1000;

interface MemoryJobEntry {
  readonly job: ScheduledJobRecord;
  readonly leaseExpiresAtMs: number | null;
}

interface MemoryStoreState {
  readonly apiKeys: ReadonlyMap<string, PersistedApiKeyRecord>;
  readonly auditEvents: readonly AuditEventRecord[];
  readonly byoXApps: ReadonlyMap<string, ByoXAppRecord>;
  readonly developerLogs: readonly DeveloperLogRecord[];
  readonly fingerprints: ReadonlyMap<
    string,
    { readonly expiresAtMs: number; readonly postId: string; readonly workspaceId: string }
  >;
  readonly jobs: ReadonlyMap<string, MemoryJobEntry>;
  readonly mediaAssets: ReadonlyMap<string, MediaAssetRecord>;
  readonly memberships: ReadonlyMap<string, WorkspaceMembershipRecord>;
  readonly oauthApps: ReadonlyMap<string, EnterpriseOAuthAppRecord>;
  readonly oauthStates: ReadonlyMap<string, OAuthConnectStateRecord>;
  readonly samlConfigs: ReadonlyMap<string, EnterpriseSamlRecord>;
  readonly scimConfigs: ReadonlyMap<string, EnterpriseScimRecord>;
  readonly stripeEvents: ReadonlySet<string>;
  readonly tokenAlerts: ReadonlyMap<
    string,
    { readonly accountRefId: string; readonly alertedAtMs: number; readonly workspaceId: string }
  >;
  readonly tokens: ReadonlyMap<string, EncryptedOAuthTokenRecord>;
  readonly visitorTokens: ReadonlyMap<string, VisitorTokenRecord>;
  readonly webhookDeliveries: readonly WebhookDeliveryRecord[];
  readonly webhookEndpoints: ReadonlyMap<string, WebhookEndpointRecord>;
  readonly workspaceBilling: ReadonlyMap<string, WorkspaceBillingSnapshot>;
}

const emptyMemoryState: MemoryStoreState = {
  apiKeys: new Map(),
  auditEvents: [],
  byoXApps: new Map(),
  developerLogs: [],
  fingerprints: new Map(),
  jobs: new Map(),
  mediaAssets: new Map(),
  memberships: new Map(),
  oauthApps: new Map(),
  oauthStates: new Map(),
  samlConfigs: new Map(),
  scimConfigs: new Map(),
  stripeEvents: new Set(),
  tokenAlerts: new Map(),
  tokens: new Map(),
  visitorTokens: new Map(),
  webhookDeliveries: [],
  webhookEndpoints: new Map(),
  workspaceBilling: new Map(),
};

const membershipKey = (workspaceId: string, userId: string): string => `${workspaceId}:${userId}`;

interface UserDeletionSafety {
  readonly blockedWorkspaceIds: readonly string[];
  readonly survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>>;
}

const evaluateUserDeletionSafety = (
  userId: string,
  workspaceMembers: readonly {
    readonly role: string;
    readonly userId: string;
    readonly workspaceId: string;
  }[],
): UserDeletionSafety => {
  const membersByWorkspace = new Map<
    string,
    Array<{ readonly role: string; readonly userId: string }>
  >();

  for (const member of workspaceMembers) {
    const existing = membersByWorkspace.get(member.workspaceId);
    if (existing !== undefined) {
      existing.push(member);
    } else {
      membersByWorkspace.set(member.workspaceId, [member]);
    }
  }

  const blockedWorkspaceIds: string[] = [];
  const survivingOwnersByWorkspace: Record<string, readonly string[]> = {};
  const sortedWorkspaceIds = Array.from(membersByWorkspace.keys()).toSorted();

  for (const workspaceId of sortedWorkspaceIds) {
    const members = membersByWorkspace.get(workspaceId) ?? [];
    const targetMembership = members.find((member) => member.userId === userId);
    const otherOwners = members
      .filter((member) => member.userId !== userId && member.role === "owner")
      .map((member) => member.userId)
      .toSorted();
    const hasOtherMembers = members.some((member) => member.userId !== userId);

    if (targetMembership?.role === "owner" && hasOtherMembers && otherOwners.length === 0) {
      blockedWorkspaceIds.push(workspaceId);
    } else if (otherOwners.length > 0) {
      survivingOwnersByWorkspace[workspaceId] = otherOwners;
    }
  }

  return { blockedWorkspaceIds, survivingOwnersByWorkspace };
};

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

  return {
    deletedMemberships,
    nextState: {
      ...state,
      apiKeys: nextApiKeys,
      memberships: nextMemberships,
    },
    revokedApiKeys,
  };
};

/**
 * Deterministic in-memory `OperationalStore` backing local dev and fast test suites.
 */
export const OperationalStoreMemory: Layer.Layer<OperationalStore> = Layer.effect(
  OperationalStore,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<MemoryStoreState>(emptyMemoryState);

    return {
      cancelJob: (jobId) =>
        Ref.update(stateRef, (state) => {
          const entry = state.jobs.get(jobId);
          if (entry === undefined || entry.job.status === "completed") {
            return state;
          }

          const next = new Map(state.jobs);
          next.delete(jobId);

          return { ...state, jobs: next };
        }),

      checkAndRecordFingerprint: ({ fingerprint, postId, ttlMs, workspaceId }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify<
            MemoryStoreState,
            { readonly duplicate: boolean; readonly existingPostId: string | null }
          >(stateRef, (state) => {
            const existing = state.fingerprints.get(fingerprint);

            if (existing !== undefined && existing.expiresAtMs > now) {
              return [{ duplicate: true, existingPostId: existing.postId }, state];
            }

            const next = new Map(state.fingerprints);
            next.set(fingerprint, { expiresAtMs: now + ttlMs, postId, workspaceId });

            return [
              { duplicate: false, existingPostId: null },
              { ...state, fingerprints: next },
            ];
          });
        }),

      claimDueJobs: (kind, limit = 20, leaseMs = DEFAULT_JOB_LEASE_MS) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(stateRef, (state) => {
            const claimed: ScheduledJobRecord[] = [];
            const next = new Map(state.jobs);

            for (const [id, entry] of state.jobs) {
              const job = entry.job;
              const isDuePending = job.status === "pending" && job.runAtMs <= now;
              const isStaleRunning =
                job.status === "running" &&
                entry.leaseExpiresAtMs !== null &&
                entry.leaseExpiresAtMs <= now &&
                job.attempts < job.maxAttempts;

              if (claimed.length < limit && job.kind === kind && (isDuePending || isStaleRunning)) {
                const updated: ScheduledJobRecord = {
                  ...job,
                  attempts: job.attempts + 1,
                  status: "running",
                };
                next.set(id, { job: updated, leaseExpiresAtMs: now + leaseMs });
                claimed.push(updated);
              }
            }

            return [claimed, { ...state, jobs: next }] as const;
          });
        }),

      completeJob: (jobId) =>
        Ref.update(stateRef, (state) => {
          const entry = state.jobs.get(jobId);

          if (entry === undefined) {
            return state;
          }

          const next = new Map(state.jobs);
          next.set(jobId, {
            job: { ...entry.job, lastError: null, status: "completed" },
            leaseExpiresAtMs: null,
          });

          return { ...state, jobs: next };
        }),

      consumeOAuthState: (oauthState) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(stateRef, (state) => {
            const found = state.oauthStates.get(oauthState);
            if (found === undefined) {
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
              if (token.workspaceId === workspaceId && token.accountKind === accountKind) {
                count += 1;
              }
            }

            return count;
          }),
        ),

      createOAuthApp: (app) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.oauthApps);
          next.set(app.id, app);

          return { ...state, oauthApps: next };
        }),

      deleteByoXApp: (workspaceId) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.byoXApps);
          next.delete(workspaceId);

          return { ...state, byoXApps: next };
        }),

      deleteEncryptedToken: (accountRefId) =>
        Ref.update(stateRef, (state) => {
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

      deleteStripeEvent: (eventId) =>
        Ref.update(stateRef, (state) => {
          const next = new Set(state.stripeEvents);
          next.delete(eventId);
          return { ...state, stripeEvents: next };
        }),

      deleteUserData: (userId) =>
        Ref.modify(stateRef, (state) => {
          const { deletedMemberships, nextState, revokedApiKeys } = removeUserFromMemoryState(
            state,
            userId,
          );

          return [{ deletedMemberships, revokedApiKeys }, nextState] as const;
        }),

      deleteUserDataIfNotSoleOwner: (userId) =>
        Ref.modify(stateRef, (state): readonly [DeleteUserDataIfSafeResult, MemoryStoreState] => {
          const userWorkspaceIds = new Set<string>();
          for (const rec of state.memberships.values()) {
            if (rec.userId === userId) {
              userWorkspaceIds.add(rec.workspaceId);
            }
          }

          let survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>> = {};

          if (userWorkspaceIds.size > 0) {
            const relevantMembers: WorkspaceMembershipRecord[] = [];
            for (const rec of state.memberships.values()) {
              if (userWorkspaceIds.has(rec.workspaceId)) {
                relevantMembers.push(rec);
              }
            }

            const safety = evaluateUserDeletionSafety(userId, relevantMembers);
            if (safety.blockedWorkspaceIds.length > 0) {
              return [
                {
                  blockedWorkspaceIds: safety.blockedWorkspaceIds,
                  deleted: false as const,
                },
                state,
              ] as const;
            }
            survivingOwnersByWorkspace = safety.survivingOwnersByWorkspace;
          }

          const { deletedMemberships, nextState, revokedApiKeys } = removeUserFromMemoryState(
            state,
            userId,
          );

          return [
            {
              deleted: true as const,
              deletedMemberships,
              revokedApiKeys,
              survivingOwnersByWorkspace,
            },
            nextState,
          ] as const;
        }),

      deleteWorkspaceData: (workspaceId) =>
        Ref.modify(stateRef, (state) => {
          const nextMemberships = new Map(
            Array.from(state.memberships.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextApiKeys = new Map(
            Array.from(state.apiKeys.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextTokens = new Map(
            Array.from(state.tokens.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          );
          const nextJobs = new Map(
            Array.from(state.jobs.entries()).filter(
              ([, rec]) => rec.job.workspaceId !== workspaceId,
            ),
          );
          const nextApps = new Map(
            Array.from(state.oauthApps.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextFingerprints = new Map(
            Array.from(state.fingerprints.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextVisitorTokens = new Map(
            Array.from(state.visitorTokens.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextWebhookEndpoints = new Map(
            Array.from(state.webhookEndpoints.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextOAuthStates = new Map(
            Array.from(state.oauthStates.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextTokenAlerts = new Map(
            Array.from(state.tokenAlerts.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
            ),
          );
          const nextMediaAssets = new Map(
            Array.from(state.mediaAssets.entries()).filter(
              ([, rec]) => rec.workspaceId !== workspaceId,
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

          return [
            { purgedTables: 18 },
            {
              ...state,
              apiKeys: nextApiKeys,
              auditEvents: state.auditEvents.filter((e) => e.workspaceId !== workspaceId),
              byoXApps: nextByoXApps,
              developerLogs: state.developerLogs.filter((l) => l.workspaceId !== workspaceId),
              fingerprints: nextFingerprints,
              jobs: nextJobs,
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
                (d) => d.workspaceId !== workspaceId,
              ),
              webhookEndpoints: nextWebhookEndpoints,
              workspaceBilling: nextBilling,
            },
          ] as const;
        }),

      enqueueJob: (job) =>
        Ref.update(stateRef, (state) => {
          const existing = state.jobs.get(job.id);
          if (
            existing !== undefined &&
            (existing.job.status === "completed" || existing.job.status === "running")
          ) {
            return state;
          }

          const next = new Map(state.jobs);
          next.set(job.id, {
            job: {
              ...job,
              attempts: 0,
              lastError: null,
              status: "pending",
            },
            leaseExpiresAtMs: null,
          });

          return { ...state, jobs: next };
        }),

      failJob: (jobId, reason, retryAtMs) =>
        Ref.update(stateRef, (state) => {
          const entry = state.jobs.get(jobId);

          if (entry === undefined || entry.job.status === "completed") {
            return state;
          }

          const job = entry.job;
          const shouldRetry = retryAtMs !== null && job.attempts < job.maxAttempts;
          const next = new Map(state.jobs);
          next.set(jobId, {
            job: {
              ...job,
              lastError: reason,
              runAtMs: shouldRetry ? retryAtMs : job.runAtMs,
              status: shouldRetry ? "pending" : "failed",
            },
            leaseExpiresAtMs: null,
          });

          return { ...state, jobs: next };
        }),

      findApiKeyByHash: (secretHash) =>
        Ref.get(stateRef).pipe(
          Effect.map(
            (state) =>
              Array.from(state.apiKeys.values()).find((key) => key.secretHash === secretHash) ??
              null,
          ),
        ),

      findOAuthAppByClientId: (clientId) =>
        Ref.get(stateRef).pipe(
          Effect.map(
            (state) =>
              Array.from(state.oauthApps.values()).find((app) => app.clientId === clientId) ?? null,
          ),
        ),

      findScimByTokenHash: (tokenHash) =>
        Ref.get(stateRef).pipe(
          Effect.map(
            (state) =>
              Array.from(state.scimConfigs.values()).find(
                (cfg) => cfg.enabled && cfg.tokenHash === tokenHash,
              ) ?? null,
          ),
        ),

      findVisitorTokenByHash: (tokenHash) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.visitorTokens.get(tokenHash) ?? null)),

      getByoXApp: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.byoXApps.get(workspaceId) ?? null)),

      getMediaAsset: (workspaceId, mediaAssetId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => state.mediaAssets.get(`${workspaceId}:${mediaAssetId}`) ?? null),
        ),

      getEncryptedToken: (accountRefId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.tokens.get(accountRefId) ?? null)),

      getMembership: (workspaceId, userId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => state.memberships.get(membershipKey(workspaceId, userId)) ?? null),
        ),

      getSamlConfig: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.samlConfigs.get(workspaceId) ?? null)),

      getScimConfig: (workspaceId) =>
        Ref.get(stateRef).pipe(Effect.map((state) => state.scimConfigs.get(workspaceId) ?? null)),

      getWorkspaceBilling: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) => state.workspaceBilling.get(workspaceId) ?? null),
        ),

      listActiveWebhookEndpoints: (workspaceId, eventType) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            Array.from(state.webhookEndpoints.values()).filter(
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
            Array.from(state.apiKeys.values()).filter(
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

      listDeveloperLogs: (workspaceId, limit = 100) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            state.developerLogs.filter((log) => log.workspaceId === workspaceId).slice(0, limit),
          ),
        ),

      listDistinctTokenWorkspaces: Ref.get(stateRef).pipe(
        Effect.map((state) =>
          Array.from(new Set(Array.from(state.tokens.values()).map((t) => t.workspaceId))),
        ),
      ),

      listExpiringTokens: (withinMs) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const cutoff = now + withinMs;
          const state = yield* Ref.get(stateRef);

          return Array.from(state.tokens.values()).filter(
            (token) => token.expiresAtMs !== null && token.expiresAtMs <= cutoff,
          );
        }),

      listMembershipsForUser: (userId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            Array.from(state.memberships.values()).filter((member) => member.userId === userId),
          ),
        ),

      listOAuthApps: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            Array.from(state.oauthApps.values()).filter((app) => app.workspaceId === workspaceId),
          ),
        ),

      listOwnerEmails: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            Array.from(state.memberships.values())
              .filter((member) => member.workspaceId === workspaceId && member.role === "owner")
              .map((member) => member.email),
          ),
        ),

      listWorkspaceMembers: (workspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            Array.from(state.memberships.values()).filter(
              (member) => member.workspaceId === workspaceId,
            ),
          ),
        ),

      listWorkspaceTokens: (workspaceId, accountKind) =>
        Ref.get(stateRef).pipe(
          Effect.map((state) =>
            Array.from(state.tokens.values()).filter(
              (token) =>
                token.workspaceId === workspaceId &&
                (accountKind === undefined || token.accountKind === accountKind),
            ),
          ),
        ),

      recordAuditEvent: (event) =>
        Ref.update(stateRef, (state) => ({
          ...state,
          auditEvents: [event, ...state.auditEvents].slice(0, 500),
        })),

      recordDeveloperLog: (log) =>
        Ref.update(stateRef, (state) => ({
          ...state,
          developerLogs: [log, ...state.developerLogs].slice(0, 500),
        })),

      recordStripeEventIfNew: (eventId) =>
        Ref.modify(stateRef, (state) => {
          if (state.stripeEvents.has(eventId)) {
            return [false, state] as const;
          }

          const next = new Set(state.stripeEvents);
          next.add(eventId);

          return [true, { ...state, stripeEvents: next }] as const;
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

      recordWebhookDelivery: (record) =>
        Ref.update(stateRef, (state) => ({
          ...state,
          webhookDeliveries: [record, ...state.webhookDeliveries].slice(0, 500),
        })),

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
              if (token.workspaceId === foundKey.workspaceId && token.accountKind === "social") {
                activeSocialAccountCount += 1;
              }
            }

            return {
              activeSocialAccountCount,
              apiKey: foundKey,
              billing: state.workspaceBilling.get(foundKey.workspaceId) ?? null,
              membershipRole: membership.role,
            };
          }),
        ),

      resolveMemberAuthContext: (userId, requestedWorkspaceId) =>
        Ref.get(stateRef).pipe(
          Effect.map((state): MemberAuthContextRecord | null => {
            let membership: WorkspaceMembershipRecord | undefined;

            if (requestedWorkspaceId !== undefined && requestedWorkspaceId.trim().length > 0) {
              membership = state.memberships.get(
                membershipKey(requestedWorkspaceId.trim(), userId),
              );
            } else {
              for (const candidate of state.memberships.values()) {
                if (candidate.userId === userId) {
                  membership = candidate;
                  break;
                }
              }
            }

            if (membership === undefined) {
              return null;
            }

            let activeSocialAccountCount = 0;

            for (const token of state.tokens.values()) {
              if (token.workspaceId === membership.workspaceId && token.accountKind === "social") {
                activeSocialAccountCount += 1;
              }
            }

            return {
              activeSocialAccountCount,
              billing: state.workspaceBilling.get(membership.workspaceId) ?? null,
              membership,
            };
          }),
        ),

      revokeApiKey: (id) =>
        Ref.update(stateRef, (state) => {
          const existing = state.apiKeys.get(id);

          if (existing === undefined) {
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
          for (const [hash, rec] of state.visitorTokens) {
            if (
              rec.workspaceId === workspaceId &&
              rec.kind === kind &&
              rec.resourceId === resourceId
            ) {
              next.set(hash, { ...rec, revoked: true });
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
        Ref.update(stateRef, (state) => {
          const next = new Map(state.apiKeys);
          next.set(record.id, record);

          return { ...state, apiKeys: next };
        }),

      saveByoXApp: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.byoXApps);
          next.set(record.workspaceId, record);

          return { ...state, byoXApps: next };
        }),

      saveEncryptedToken: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.tokens);
          next.set(record.accountRefId, record);

          return { ...state, tokens: next };
        }),

      saveMediaAsset: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.mediaAssets);
          next.set(`${record.workspaceId}:${record.mediaAssetId}`, record);

          return { ...state, mediaAssets: next };
        }),

      saveOAuthState: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.oauthStates);
          next.set(record.state, record);

          return { ...state, oauthStates: next };
        }),

      saveVisitorToken: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.visitorTokens);
          next.set(record.tokenHash, record);

          return { ...state, visitorTokens: next };
        }),

      saveWebhookEndpoint: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.webhookEndpoints);
          next.set(record.id, record);

          return { ...state, webhookEndpoints: next };
        }),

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

      updateTokenXAnalyticsOptIn: (workspaceId, accountRefId, enabled) =>
        Ref.update(stateRef, (state) => {
          const existing = state.tokens.get(accountRefId);
          if (existing === undefined || existing.workspaceId !== workspaceId) {
            return state;
          }

          const next = new Map(state.tokens);
          next.set(accountRefId, { ...existing, xAnalyticsOptIn: enabled });

          return { ...state, tokens: next };
        }),

      upsertMembership: (record) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.memberships);
          next.set(membershipKey(record.workspaceId, record.userId), record);

          return { ...state, memberships: next };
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

      upsertWorkspaceBilling: (snapshot) =>
        Ref.update(stateRef, (state) => {
          const next = new Map(state.workspaceBilling);
          next.set(snapshot.workspaceId, snapshot);

          return { ...state, workspaceBilling: next };
        }),
    };
  }),
);

/**
 * PostgreSQL operational tables and sentinel indexes required for readiness probes.
 * Kept in lockstep with `ensureOperationalTables` and `packages/server/src/db/schema.ts`.
 */
export const REQUIRED_OPERATIONAL_RELATIONS: readonly string[] = [
  "peal_workspace_memberships",
  "peal_api_keys",
  "peal_oauth_tokens",
  "peal_scheduled_jobs",
  "peal_publish_fingerprints",
  "peal_developer_logs",
  "peal_audit_events",
  "peal_enterprise_saml",
  "peal_enterprise_scim",
  "peal_oauth_apps",
  "peal_webhook_deliveries",
  "peal_webhook_endpoints",
  "peal_visitor_tokens",
  "peal_stripe_events",
  "peal_byo_x_apps",
  "peal_oauth_states",
  "peal_workspace_billing",
  "peal_token_health_alerts",
  "peal_media_assets",
  "idx_peal_enterprise_scim_token",
  "idx_peal_scheduled_jobs_running_lease",
];

/**
 * Idempotently creates all Peal V2 operational tables in PostgreSQL 18 on boot.
 */
export const ensureOperationalTables = (
  sql: SqlClient,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const checkSchemaReady = SqlSchema.findOneOption({
      Request: Schema.Void,
      Result: Schema.Struct({ ready: Schema.Boolean }),
      execute: () => sql`
        SELECT (
          to_regclass('peal_media_assets') IS NOT NULL
          AND to_regclass('idx_peal_scheduled_jobs_running_lease') IS NOT NULL
          AND to_regclass('idx_peal_enterprise_scim_token') IS NOT NULL
        ) AS ready
      `,
    });

    const schemaReady = yield* checkSchemaReady(undefined);

    if (Option.isSome(schemaReady) && schemaReady.value.ready) {
      return;
    }

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_workspace_memberships (
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        mfa_enabled BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, user_id)
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_api_keys (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL,
        secret_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT false,
        last_used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_oauth_tokens (
        account_ref_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        account_kind TEXT NOT NULL,
        platform TEXT NOT NULL,
        external_account_id TEXT NOT NULL,
        handle TEXT NOT NULL,
        access_token_ciphertext TEXT NOT NULL,
        refresh_token_ciphertext TEXT,
        service_url TEXT,
        login_customer_id TEXT,
        scopes TEXT NOT NULL,
        x_analytics_opt_in BOOLEAN NOT NULL DEFAULT false,
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_scheduled_jobs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_ref TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        fingerprint TEXT,
        run_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        last_error TEXT,
        lease_expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_scheduled_jobs
      ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_publish_fingerprints (
        fingerprint TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        post_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_developer_logs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        method TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        request_summary TEXT NOT NULL,
        response_summary TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_audit_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_label TEXT NOT NULL DEFAULT '',
        actor_kind TEXT NOT NULL DEFAULT 'human',
        category TEXT NOT NULL DEFAULT 'workspace',
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        ip_address TEXT NOT NULL DEFAULT 'internal',
        metadata_json TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_enterprise_saml (
        workspace_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        acs_url TEXT NOT NULL,
        entry_point TEXT NOT NULL DEFAULT '',
        issuer TEXT NOT NULL DEFAULT '',
        metadata_url TEXT NOT NULL DEFAULT '',
        certificate TEXT NOT NULL DEFAULT '',
        verification_token TEXT NOT NULL DEFAULT '',
        enabled BOOLEAN NOT NULL DEFAULT false,
        domain_verified BOOLEAN NOT NULL DEFAULT false,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      ALTER TABLE peal_enterprise_saml
      ADD COLUMN IF NOT EXISTS entry_point TEXT NOT NULL DEFAULT ''
    `;

    yield* sql`
      ALTER TABLE peal_enterprise_saml
      ADD COLUMN IF NOT EXISTS verification_token TEXT NOT NULL DEFAULT ''
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_enterprise_scim (
        workspace_id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT false,
        last_synced_at TEXT NOT NULL DEFAULT 'Never',
        synced_members_count INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_oauth_apps (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        client_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        scopes_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_by_user_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_webhook_deliveries (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        endpoint_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 1,
        status_code INTEGER,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        request_summary TEXT NOT NULL DEFAULT '{}',
        response_summary TEXT NOT NULL DEFAULT '{}',
        last_error TEXT,
        delivered_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_webhook_endpoints (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        url TEXT NOT NULL,
        secret_ciphertext TEXT NOT NULL,
        events_json TEXT NOT NULL,
        revoked BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_visitor_tokens (
        token_hash TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        revoked BOOLEAN NOT NULL DEFAULT false,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_stripe_events (
        event_id TEXT PRIMARY KEY,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_byo_x_apps (
        workspace_id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        client_secret_ciphertext TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_oauth_states (
        state TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        code_verifier TEXT NOT NULL,
        redirect_after TEXT NOT NULL,
        connect_token_hash TEXT,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_workspace_billing (
        workspace_id TEXT PRIMARY KEY,
        tier TEXT NOT NULL DEFAULT 'free',
        billing_enabled BOOLEAN NOT NULL DEFAULT false,
        byo_x_app_configured BOOLEAN NOT NULL DEFAULT false,
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_token_health_alerts (
        alert_key TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        account_ref_id TEXT NOT NULL,
        alerted_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;

    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_media_assets (
        workspace_id TEXT NOT NULL,
        media_asset_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        content_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        object_key TEXT NOT NULL,
        public_url TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, media_asset_id)
      )
    `;

    // Secondary indexes for high-frequency worker, auth, and audit queries
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_due ON peal_scheduled_jobs (kind, status, run_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_lease ON peal_scheduled_jobs (kind, status, lease_expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_tokens_ws_kind ON peal_oauth_tokens (workspace_id, account_kind)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_tokens_expires ON peal_oauth_tokens (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_api_keys_ws_revoked ON peal_api_keys (workspace_id, revoked)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_api_keys_user ON peal_api_keys (user_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_audit_events_ws_created ON peal_audit_events (workspace_id, created_at DESC)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_dev_logs_ws_created ON peal_developer_logs (workspace_id, created_at DESC)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_memberships_user ON peal_workspace_memberships (user_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_apps_ws ON peal_oauth_apps (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_endpoints_ws ON peal_webhook_endpoints (workspace_id, revoked)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_visitor_tokens_ws_res ON peal_visitor_tokens (workspace_id, kind, resource_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_media_assets_ws ON peal_media_assets (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_enterprise_scim_token ON peal_enterprise_scim (token_hash) WHERE enabled = true`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_ws ON peal_scheduled_jobs (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_publish_fingerprints_ws ON peal_publish_fingerprints (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_deliveries_ws ON peal_webhook_deliveries (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_oauth_states_ws ON peal_oauth_states (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_token_health_alerts_ws ON peal_token_health_alerts (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_pending ON peal_scheduled_jobs (kind, run_at) WHERE status = 'pending'`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_scheduled_jobs_running_lease ON peal_scheduled_jobs (kind, lease_expires_at) WHERE status = 'running'`;
  }).pipe(Effect.mapError((err) => new OperationalStoreError({ reason: String(err) })));

const PgTimestampSchema = Schema.Union([Schema.Date, Schema.String]);

const isoFromMs = (ms: number): string => DateTime.formatIso(DateTime.makeUnsafe(ms));

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : value;

const toMs = (value: Date | string | null | undefined): number | null => {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  const parsed = DateTime.make(value);

  return Option.isSome(parsed) ? DateTime.toEpochMillis(parsed.value) : null;
};

const mapSqlError = (err: SqlError.SqlError | Schema.SchemaError): OperationalStoreError =>
  new OperationalStoreError({ reason: err.message });

const PostIdRowSchema = Schema.Struct({ post_id: Schema.String });
const FingerprintRowSchema = Schema.Struct({ fingerprint: Schema.String });
const EmailRowSchema = Schema.Struct({ email: Schema.String });

const ScheduledJobRowSchema = Schema.Struct({
  attempts: Schema.Finite,
  fingerprint: Schema.NullOr(Schema.String),
  id: Schema.String,
  kind: Schema.String,
  last_error: Schema.NullOr(Schema.String),
  max_attempts: Schema.Finite,
  payload_json: Schema.String,
  run_at: PgTimestampSchema,
  status: Schema.String,
  target_ref: Schema.String,
  workspace_id: Schema.String,
});

const ApiKeyRowSchema = Schema.Struct({
  created_at: PgTimestampSchema,
  id: Schema.String,
  last_used_at: Schema.NullOr(PgTimestampSchema),
  name: Schema.String,
  prefix: Schema.String,
  revoked: Schema.Boolean,
  role: Schema.String,
  scopes_json: Schema.String,
  secret_hash: Schema.String,
  user_id: Schema.String,
  workspace_id: Schema.String,
});

const ScimRowSchema = Schema.Struct({
  connection_id: Schema.String,
  enabled: Schema.Boolean,
  endpoint_url: Schema.String,
  last_synced_at: Schema.String,
  synced_members_count: Schema.Finite,
  token_hash: Schema.String,
  token_prefix: Schema.String,
  workspace_id: Schema.String,
});

const EncryptedTokenRowSchema = Schema.Struct({
  access_token_ciphertext: Schema.String,
  account_kind: Schema.String,
  account_ref_id: Schema.String,
  expires_at: Schema.NullOr(PgTimestampSchema),
  external_account_id: Schema.String,
  handle: Schema.String,
  login_customer_id: Schema.NullOr(Schema.String),
  platform: Schema.String,
  refresh_token_ciphertext: Schema.NullOr(Schema.String),
  scopes: Schema.String,
  service_url: Schema.NullOr(Schema.String),
  workspace_id: Schema.String,
  x_analytics_opt_in: Schema.Boolean,
});

const MembershipRowSchema = Schema.Struct({
  email: Schema.String,
  mfa_enabled: Schema.Boolean,
  name: Schema.String,
  role: Schema.String,
  user_id: Schema.String,
  workspace_id: Schema.String,
});

const SamlRowSchema = Schema.Struct({
  acs_url: Schema.String,
  certificate: Schema.String,
  domain: Schema.String,
  domain_verified: Schema.Boolean,
  enabled: Schema.Boolean,
  entity_id: Schema.String,
  entry_point: Schema.String,
  issuer: Schema.String,
  metadata_url: Schema.String,
  provider_id: Schema.String,
  verification_token: Schema.String,
  workspace_id: Schema.String,
});

const WebhookEndpointRowSchema = Schema.Struct({
  created_at: PgTimestampSchema,
  events_json: Schema.String,
  id: Schema.String,
  revoked: Schema.Boolean,
  secret_ciphertext: Schema.String,
  url: Schema.String,
  workspace_id: Schema.String,
});

const VisitorTokenRowSchema = Schema.Struct({
  expires_at: PgTimestampSchema,
  kind: Schema.String,
  metadata_json: Schema.String,
  resource_id: Schema.String,
  revoked: Schema.Boolean,
  token_hash: Schema.String,
  workspace_id: Schema.String,
});

const ByoXAppRowSchema = Schema.Struct({
  client_id: Schema.String,
  client_secret_ciphertext: Schema.String,
  updated_at: PgTimestampSchema,
  workspace_id: Schema.String,
});

const OAuthStateRowSchema = Schema.Struct({
  code_verifier: Schema.String,
  connect_token_hash: Schema.NullOr(Schema.String),
  expires_at: PgTimestampSchema,
  kind: Schema.String,
  provider: Schema.String,
  redirect_after: Schema.String,
  state: Schema.String,
  workspace_id: Schema.String,
});

const WorkspaceBillingRowSchema = Schema.Struct({
  billing_enabled: Schema.Boolean,
  byo_x_app_configured: Schema.Boolean,
  stripe_customer_id: Schema.NullOr(Schema.String),
  stripe_subscription_id: Schema.NullOr(Schema.String),
  tier: Schema.String,
  workspace_id: Schema.String,
});

const ApiKeyAuthContextRowSchema = Schema.Struct({
  active_social_count: Schema.Union([Schema.Finite, Schema.String]),
  billing_byo_x_app_configured: Schema.NullOr(Schema.Boolean),
  billing_enabled: Schema.NullOr(Schema.Boolean),
  billing_stripe_customer_id: Schema.NullOr(Schema.String),
  billing_stripe_subscription_id: Schema.NullOr(Schema.String),
  billing_tier: Schema.NullOr(Schema.String),
  created_at: PgTimestampSchema,
  id: Schema.String,
  last_used_at: Schema.NullOr(PgTimestampSchema),
  membership_role: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  revoked: Schema.Boolean,
  role: Schema.String,
  scopes_json: Schema.String,
  secret_hash: Schema.String,
  user_id: Schema.String,
  workspace_id: Schema.String,
});

const MemberAuthContextRowSchema = Schema.Struct({
  active_social_count: Schema.Union([Schema.Finite, Schema.String]),
  billing_byo_x_app_configured: Schema.NullOr(Schema.Boolean),
  billing_enabled: Schema.NullOr(Schema.Boolean),
  billing_stripe_customer_id: Schema.NullOr(Schema.String),
  billing_stripe_subscription_id: Schema.NullOr(Schema.String),
  billing_tier: Schema.NullOr(Schema.String),
  email: Schema.String,
  mfa_enabled: Schema.Boolean,
  name: Schema.String,
  role: Schema.String,
  user_id: Schema.String,
  workspace_id: Schema.String,
});

const CountRowSchema = Schema.Struct({ cnt: Schema.Union([Schema.Finite, Schema.String]) });
const WorkspaceIdRowSchema = Schema.Struct({ workspace_id: Schema.String });
const MembershipRoleRowSchema = Schema.Struct({
  role: Schema.String,
  user_id: Schema.String,
  workspace_id: Schema.String,
});
const EventIdRowSchema = Schema.Struct({ event_id: Schema.String });
const AlertKeyRowSchema = Schema.Struct({ alert_key: Schema.String });

const AuditEventRowSchema = Schema.Struct({
  action: Schema.String,
  actor_id: Schema.String,
  actor_kind: Schema.String,
  actor_label: Schema.String,
  category: Schema.String,
  created_at: PgTimestampSchema,
  id: Schema.String,
  ip_address: Schema.String,
  metadata_json: Schema.String,
  target_id: Schema.String,
  workspace_id: Schema.String,
});

const DeveloperLogRowSchema = Schema.Struct({
  created_at: PgTimestampSchema,
  endpoint: Schema.String,
  id: Schema.String,
  kind: Schema.String,
  latency_ms: Schema.Finite,
  method: Schema.String,
  request_summary: Schema.String,
  response_summary: Schema.String,
  status_code: Schema.Finite,
  workspace_id: Schema.String,
});

const OAuthAppRowSchema = Schema.Struct({
  client_id: Schema.String,
  created_at: PgTimestampSchema,
  created_by_user_id: Schema.String,
  id: Schema.String,
  name: Schema.String,
  redirect_uri: Schema.String,
  scopes_json: Schema.String,
  status: Schema.String,
  workspace_id: Schema.String,
});

const MediaAssetRowSchema = Schema.Struct({
  byte_size: Schema.Finite,
  content_type: Schema.String,
  created_at: PgTimestampSchema,
  file_name: Schema.String,
  media_asset_id: Schema.String,
  object_key: Schema.String,
  public_url: Schema.String,
  workspace_id: Schema.String,
});

const mapApiKeyRow = (row: typeof ApiKeyRowSchema.Type): PersistedApiKeyRecord => ({
  createdAtIso: toIso(row.created_at),
  id: row.id,
  lastUsedAtIso: row.last_used_at === null ? null : toIso(row.last_used_at),
  name: row.name,
  prefix: row.prefix,
  revoked: row.revoked,
  role: isWorkspaceRole(row.role) ? row.role : "editor",
  scopes: decodeApiScopes(row.scopes_json),
  secretHash: row.secret_hash,
  userId: row.user_id,
  workspaceId: row.workspace_id,
});

const mapScimRow = (row: typeof ScimRowSchema.Type): EnterpriseScimRecord => ({
  connectionId: row.connection_id,
  enabled: row.enabled,
  endpointUrl: row.endpoint_url,
  lastSyncedAt: row.last_synced_at,
  syncedMembersCount: row.synced_members_count,
  tokenHash: row.token_hash,
  tokenPrefix: row.token_prefix,
  workspaceId: row.workspace_id,
});

const mapTokenRow = (row: typeof EncryptedTokenRowSchema.Type): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: row.access_token_ciphertext,
  accountKind: row.account_kind === "ad" ? "ad" : "social",
  accountRefId: row.account_ref_id,
  expiresAtMs: toMs(row.expires_at),
  externalAccountId: row.external_account_id,
  handle: row.handle,
  loginCustomerId: row.login_customer_id,
  platform: row.platform,
  refreshTokenCiphertext: row.refresh_token_ciphertext,
  scopes: row.scopes,
  serviceUrl: row.service_url,
  workspaceId: row.workspace_id,
  xAnalyticsOptIn: row.x_analytics_opt_in,
});

const mapMembershipRow = (row: typeof MembershipRowSchema.Type): WorkspaceMembershipRecord => ({
  email: row.email,
  mfaEnabled: row.mfa_enabled,
  name: row.name,
  role: isWorkspaceRole(row.role) ? row.role : "editor",
  userId: row.user_id,
  workspaceId: row.workspace_id,
});

const isPlanTier = (value: string): value is PlanTier =>
  value === "free" ||
  value === "pro" ||
  value === "agency" ||
  value === "scale" ||
  value === "selfHosted";

const mapSamlRow = (row: typeof SamlRowSchema.Type): EnterpriseSamlRecord => ({
  acsUrl: row.acs_url,
  certificate: row.certificate,
  domain: row.domain,
  domainVerified: row.domain_verified,
  enabled: row.enabled,
  entityId: row.entity_id,
  entryPoint: row.entry_point,
  issuer: row.issuer,
  metadataUrl: row.metadata_url,
  providerId: row.provider_id,
  verificationToken: row.verification_token,
  workspaceId: row.workspace_id,
});

const mapOAuthAppRow = (row: typeof OAuthAppRowSchema.Type): EnterpriseOAuthAppRecord => ({
  clientId: row.client_id,
  createdAtIso: toIso(row.created_at),
  createdByUserId: row.created_by_user_id,
  id: row.id,
  name: row.name,
  redirectUri: row.redirect_uri,
  scopes: decodeStringArrayOption(row.scopes_json),
  status: row.status === "revoked" ? "revoked" : "active",
  workspaceId: row.workspace_id,
});

/**
 * Live PostgreSQL 18 `OperationalStore` backed by `@effect/sql-pg/PgClient` (`SqlClient`).
 */
export const OperationalStorePostgres: Layer.Layer<
  OperationalStore,
  OperationalStoreError,
  SqlClient
> = Layer.effect(
  OperationalStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient;

    yield* ensureOperationalTables(sql);

    const findExistingFingerprint = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: PostIdRowSchema,
      execute: (fingerprint) =>
        sql`SELECT post_id FROM peal_publish_fingerprints WHERE fingerprint = ${fingerprint} LIMIT 1`,
    });

    const upsertFingerprintIfAbsentOrExpired = SqlSchema.findAll({
      Request: Schema.Struct({
        fingerprint: Schema.String,
        postId: Schema.String,
        targetId: Schema.String,
        ttlMs: Schema.Finite,
        workspaceId: Schema.String,
      }),
      Result: FingerprintRowSchema,
      execute: (req) =>
        sql`
          INSERT INTO peal_publish_fingerprints (fingerprint, workspace_id, post_id, target_id, expires_at)
          VALUES (${req.fingerprint}, ${req.workspaceId}, ${req.postId}, ${req.targetId}, now() + (${req.ttlMs} * interval '1 millisecond'))
          ON CONFLICT (fingerprint) DO UPDATE SET
            workspace_id = excluded.workspace_id,
            post_id = excluded.post_id,
            target_id = excluded.target_id,
            expires_at = excluded.expires_at
          WHERE peal_publish_fingerprints.expires_at <= now()
          RETURNING fingerprint
        `,
    });

    const countWorkspaceMembersQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: CountRowSchema,
      execute: (workspaceId) =>
        sql`SELECT COUNT(*)::int AS cnt FROM peal_workspace_memberships WHERE workspace_id = ${workspaceId}`,
    });

    const resolveApiKeyAuthContextQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: ApiKeyAuthContextRowSchema,
      execute: (secretHash) =>
        sql`
          SELECT
            k.id,
            k.workspace_id,
            k.user_id,
            k.role,
            k.name,
            k.prefix,
            k.secret_hash,
            k.scopes_json,
            k.revoked,
            k.last_used_at,
            k.created_at,
            m.role AS membership_role,
            b.tier AS billing_tier,
            b.billing_enabled AS billing_enabled,
            b.byo_x_app_configured AS billing_byo_x_app_configured,
            b.stripe_customer_id AS billing_stripe_customer_id,
            b.stripe_subscription_id AS billing_stripe_subscription_id,
            (
              SELECT COUNT(*)::int
              FROM peal_oauth_tokens t
              WHERE t.workspace_id = k.workspace_id AND t.account_kind = 'social'
            ) AS active_social_count
          FROM peal_api_keys k
          INNER JOIN peal_workspace_memberships m
            ON m.workspace_id = k.workspace_id AND m.user_id = k.user_id
          LEFT JOIN peal_workspace_billing b
            ON b.workspace_id = k.workspace_id
          WHERE k.secret_hash = ${secretHash} AND k.revoked = false
          LIMIT 1
        `,
    });

    const resolveMemberAuthContextQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        requestedWorkspaceId: Schema.optional(Schema.String),
        userId: Schema.String,
      }),
      Result: MemberAuthContextRowSchema,
      execute: (req) =>
        sql`
          SELECT
            m.workspace_id,
            m.user_id,
            m.role,
            m.email,
            m.name,
            m.mfa_enabled,
            b.tier AS billing_tier,
            b.billing_enabled AS billing_enabled,
            b.byo_x_app_configured AS billing_byo_x_app_configured,
            b.stripe_customer_id AS billing_stripe_customer_id,
            b.stripe_subscription_id AS billing_stripe_subscription_id,
            (
              SELECT COUNT(*)::int
              FROM peal_oauth_tokens t
              WHERE t.workspace_id = m.workspace_id AND t.account_kind = 'social'
            ) AS active_social_count
          FROM peal_workspace_memberships m
          LEFT JOIN peal_workspace_billing b
            ON b.workspace_id = m.workspace_id
          WHERE m.user_id = ${req.userId}
          ${req.requestedWorkspaceId !== undefined ? sql`AND m.workspace_id = ${req.requestedWorkspaceId}` : sql``}
          LIMIT 1
        `,
    });

    const claimDueJobsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ kind: Schema.String, leaseMs: Schema.Finite, limit: Schema.Finite }),
      Result: ScheduledJobRowSchema,
      execute: (req) =>
        sql`
          UPDATE peal_scheduled_jobs
          SET
            status = 'running',
            attempts = attempts + 1,
            lease_expires_at = now() + (${req.leaseMs} * interval '1 millisecond'),
            updated_at = now()
          WHERE id IN (
            SELECT id FROM peal_scheduled_jobs
            WHERE kind = ${req.kind}
              AND (
                (status = 'pending' AND run_at <= now())
                OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at <= now() AND attempts < max_attempts)
              )
            ORDER BY run_at ASC
            LIMIT ${req.limit}
            FOR UPDATE SKIP LOCKED
          )
          RETURNING *
        `,
    });

    const findOAuthAppByClientIdQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: OAuthAppRowSchema,
      execute: (clientId) =>
        sql`SELECT * FROM peal_oauth_apps WHERE client_id = ${clientId} LIMIT 1`,
    });

    const findVisitorTokenByHashQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: VisitorTokenRowSchema,
      execute: (tokenHash) =>
        sql`SELECT * FROM peal_visitor_tokens WHERE token_hash = ${tokenHash} LIMIT 1`,
    });

    const listActiveWebhookEndpointsQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: WebhookEndpointRowSchema,
      execute: (workspaceId) =>
        sql`
          SELECT * FROM peal_webhook_endpoints
          WHERE workspace_id = ${workspaceId} AND revoked = false
        `,
    });

    const getByoXAppQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: ByoXAppRowSchema,
      execute: (workspaceId) =>
        sql`SELECT * FROM peal_byo_x_apps WHERE workspace_id = ${workspaceId} LIMIT 1`,
    });

    const getMediaAssetQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({ mediaAssetId: Schema.String, workspaceId: Schema.String }),
      Result: MediaAssetRowSchema,
      execute: (req) =>
        sql`
          SELECT * FROM peal_media_assets
          WHERE workspace_id = ${req.workspaceId} AND media_asset_id = ${req.mediaAssetId}
          LIMIT 1
        `,
    });

    const consumeOAuthStateQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: OAuthStateRowSchema,
      execute: (state) =>
        sql`
          DELETE FROM peal_oauth_states
          WHERE state = ${state}
          RETURNING *
        `,
    });

    const getWorkspaceBillingQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: WorkspaceBillingRowSchema,
      execute: (workspaceId) =>
        sql`SELECT * FROM peal_workspace_billing WHERE workspace_id = ${workspaceId} LIMIT 1`,
    });

    const countWorkspaceTokensQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({ accountKind: Schema.String, workspaceId: Schema.String }),
      Result: CountRowSchema,
      execute: (req) =>
        sql`
          SELECT COUNT(*)::int AS cnt FROM peal_oauth_tokens
          WHERE workspace_id = ${req.workspaceId} AND account_kind = ${req.accountKind}
        `,
    });

    const listDistinctTokenWorkspacesQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: WorkspaceIdRowSchema,
      execute: () => sql`SELECT DISTINCT workspace_id FROM peal_oauth_tokens`,
    });

    const insertStripeEventQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: EventIdRowSchema,
      execute: (eventId) =>
        sql`
          INSERT INTO peal_stripe_events (event_id)
          VALUES (${eventId})
          ON CONFLICT (event_id) DO NOTHING
          RETURNING event_id
        `,
    });

    const upsertTokenAlertQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        accountRefId: Schema.String,
        alertKey: Schema.String,
        cooldownMs: Schema.Finite,
        workspaceId: Schema.String,
      }),
      Result: AlertKeyRowSchema,
      execute: (req) =>
        sql`
          INSERT INTO peal_token_health_alerts (alert_key, workspace_id, account_ref_id, alerted_at)
          VALUES (${req.alertKey}, ${req.workspaceId}, ${req.accountRefId}, now())
          ON CONFLICT (alert_key) DO UPDATE SET
            alerted_at = now()
          WHERE peal_token_health_alerts.alerted_at <= now() - (${req.cooldownMs} * interval '1 millisecond')
          RETURNING alert_key
        `,
    });

    const findApiKeyByHashQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: ApiKeyRowSchema,
      execute: (secretHash) =>
        sql`SELECT * FROM peal_api_keys WHERE secret_hash = ${secretHash} LIMIT 1`,
    });

    const findScimByTokenHashQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: ScimRowSchema,
      execute: (tokenHash) =>
        sql`SELECT * FROM peal_enterprise_scim WHERE enabled = true AND token_hash = ${tokenHash} LIMIT 1`,
    });

    const getEncryptedTokenQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: EncryptedTokenRowSchema,
      execute: (accountRefId) =>
        sql`SELECT * FROM peal_oauth_tokens WHERE account_ref_id = ${accountRefId} LIMIT 1`,
    });

    const getMembershipQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }),
      Result: MembershipRowSchema,
      execute: (req) =>
        sql`
          SELECT * FROM peal_workspace_memberships
          WHERE workspace_id = ${req.workspaceId} AND user_id = ${req.userId}
          LIMIT 1
        `,
    });

    const getSamlConfigQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: SamlRowSchema,
      execute: (workspaceId) =>
        sql`SELECT * FROM peal_enterprise_saml WHERE workspace_id = ${workspaceId} LIMIT 1`,
    });

    const getScimConfigQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: ScimRowSchema,
      execute: (workspaceId) =>
        sql`SELECT * FROM peal_enterprise_scim WHERE workspace_id = ${workspaceId} LIMIT 1`,
    });

    const listApiKeysQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: ApiKeyRowSchema,
      execute: (workspaceId) =>
        sql`
          SELECT * FROM peal_api_keys
          WHERE workspace_id = ${workspaceId} AND revoked = false
          ORDER BY created_at DESC
        `,
    });

    const listAuditEventsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ limit: Schema.Finite, workspaceId: Schema.String }),
      Result: AuditEventRowSchema,
      execute: (req) =>
        sql`
          SELECT * FROM peal_audit_events
          WHERE workspace_id = ${req.workspaceId}
          ORDER BY created_at DESC
          LIMIT ${req.limit}
        `,
    });

    const listDeveloperLogsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ limit: Schema.Finite, workspaceId: Schema.String }),
      Result: DeveloperLogRowSchema,
      execute: (req) =>
        sql`
          SELECT * FROM peal_developer_logs
          WHERE workspace_id = ${req.workspaceId}
          ORDER BY created_at DESC
          LIMIT ${req.limit}
        `,
    });

    const listExpiringTokensQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: EncryptedTokenRowSchema,
      execute: (cutoffIso) =>
        sql`
          SELECT * FROM peal_oauth_tokens
          WHERE expires_at IS NOT NULL AND expires_at <= ${cutoffIso}::timestamptz
        `,
    });

    const listMembershipsForUserQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: MembershipRowSchema,
      execute: (userId) => sql`SELECT * FROM peal_workspace_memberships WHERE user_id = ${userId}`,
    });

    const listUserWorkspaceIdsQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: WorkspaceIdRowSchema,
      execute: (userId) =>
        sql`
          SELECT DISTINCT workspace_id
          FROM peal_workspace_memberships
          WHERE user_id = ${userId}
          ORDER BY workspace_id ASC
        `,
    });

    const lockWorkspaceMemberRolesQuery = SqlSchema.findAll({
      Request: Schema.Array(Schema.String),
      Result: MembershipRoleRowSchema,
      execute: (workspaceIds) =>
        sql`
          SELECT workspace_id, user_id, role
          FROM peal_workspace_memberships
          WHERE ${sql.in("workspace_id", workspaceIds)}
          ORDER BY workspace_id ASC, user_id ASC
          FOR UPDATE
        `,
    });

    const listOAuthAppsQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: OAuthAppRowSchema,
      execute: (workspaceId) =>
        sql`SELECT * FROM peal_oauth_apps WHERE workspace_id = ${workspaceId} ORDER BY created_at DESC`,
    });

    const listOwnerEmailsQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: EmailRowSchema,
      execute: (workspaceId) =>
        sql`
          SELECT email FROM peal_workspace_memberships
          WHERE workspace_id = ${workspaceId} AND role = 'owner'
        `,
    });

    const listWorkspaceMembersQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: MembershipRowSchema,
      execute: (workspaceId) =>
        sql`SELECT * FROM peal_workspace_memberships WHERE workspace_id = ${workspaceId}`,
    });

    const listWorkspaceTokensQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        accountKind: Schema.optional(Schema.Literals(["ad", "social"])),
        workspaceId: Schema.String,
      }),
      Result: EncryptedTokenRowSchema,
      execute: (req) =>
        sql`
          SELECT * FROM peal_oauth_tokens
          WHERE workspace_id = ${req.workspaceId}
          ${req.accountKind !== undefined ? sql`AND account_kind = ${req.accountKind}` : sql``}
        `,
    });

    return {
      cancelJob: (jobId) =>
        sql`
          DELETE FROM peal_scheduled_jobs
          WHERE id = ${jobId} AND status <> 'completed'
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      checkAndRecordFingerprint: ({ fingerprint, postId, targetId, ttlMs, workspaceId }) =>
        Effect.gen(function* () {
          const inserted = yield* upsertFingerprintIfAbsentOrExpired({
            fingerprint,
            postId,
            targetId,
            ttlMs,
            workspaceId,
          });

          if (inserted.length > 0) {
            return { duplicate: false, existingPostId: null };
          }

          const existing = yield* findExistingFingerprint(fingerprint);

          return {
            duplicate: true,
            existingPostId: Option.isSome(existing) ? existing.value.post_id : null,
          };
        }).pipe(Effect.mapError(mapSqlError)),

      claimDueJobs: (kind, limit = 20, leaseMs = DEFAULT_JOB_LEASE_MS) =>
        Effect.gen(function* () {
          const fallbackNowMs = yield* Clock.currentTimeMillis;

          return yield* sql.withTransaction(
            Effect.gen(function* () {
              const rows = yield* claimDueJobsQuery({ kind, leaseMs, limit });

              return rows.map((row) => ({
                attempts: row.attempts,
                fingerprint: row.fingerprint,
                id: row.id,
                kind,
                lastError: row.last_error,
                maxAttempts: row.max_attempts,
                payloadJson: row.payload_json,
                runAtMs: toMs(row.run_at) ?? fallbackNowMs,
                status: "running" as const,
                targetRef: row.target_ref,
                workspaceId: row.workspace_id,
              }));
            }),
          );
        }).pipe(Effect.mapError(mapSqlError)),

      completeJob: (jobId) =>
        sql`
          UPDATE peal_scheduled_jobs
          SET status = 'completed', last_error = NULL, lease_expires_at = NULL, updated_at = now()
          WHERE id = ${jobId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      consumeOAuthState: (oauthState) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const maybe = yield* consumeOAuthStateQuery(oauthState);
          if (Option.isNone(maybe)) {
            return null;
          }

          const row = maybe.value;
          const expiresAtMs = toMs(row.expires_at) ?? 0;
          if (expiresAtMs <= nowMs) {
            return null;
          }

          return {
            codeVerifier: row.code_verifier,
            connectTokenHash: row.connect_token_hash,
            expiresAtMs,
            kind: row.kind === "ad" ? ("ad" as const) : ("social" as const),
            provider: row.provider,
            redirectAfter: row.redirect_after,
            state: row.state,
            workspaceId: row.workspace_id,
          } satisfies OAuthConnectStateRecord;
        }).pipe(Effect.mapError(mapSqlError)),

      countWorkspaceMembers: (workspaceId) =>
        countWorkspaceMembersQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => {
              if (Option.isNone(maybe)) {
                return 0;
              }

              const parsed = Number(maybe.value.cnt);

              return Number.isFinite(parsed) ? parsed : 0;
            },
          }),
        ),

      countWorkspaceTokens: (workspaceId, accountKind) =>
        countWorkspaceTokensQuery({ accountKind, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => {
              if (Option.isNone(maybe)) {
                return 0;
              }

              const parsed = Number(maybe.value.cnt);

              return Number.isFinite(parsed) ? parsed : 0;
            },
          }),
        ),

      createOAuthApp: (app) =>
        Effect.gen(function* () {
          const scopesJson = yield* encodeStringArrayEffect(app.scopes);
          yield* sql`
            INSERT INTO peal_oauth_apps (id, workspace_id, client_id, name, redirect_uri, scopes_json, status, created_by_user_id)
            VALUES (${app.id}, ${app.workspaceId}, ${app.clientId}, ${app.name}, ${app.redirectUri}, ${scopesJson}, ${app.status}, ${app.createdByUserId})
            ON CONFLICT (id) DO UPDATE SET name = excluded.name, redirect_uri = excluded.redirect_uri, status = excluded.status
          `;
        }).pipe(Effect.mapError(mapSqlError)),

      deleteByoXApp: (workspaceId) =>
        sql`DELETE FROM peal_byo_x_apps WHERE workspace_id = ${workspaceId}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      deleteEncryptedToken: (accountRefId) =>
        sql`DELETE FROM peal_oauth_tokens WHERE account_ref_id = ${accountRefId}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      deleteMembership: (workspaceId, userId) =>
        sql`
          DELETE FROM peal_workspace_memberships
          WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      deleteOAuthApp: (workspaceId, appId) =>
        sql`DELETE FROM peal_oauth_apps WHERE id = ${appId} AND workspace_id = ${workspaceId}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      deleteStripeEvent: (eventId) =>
        sql`DELETE FROM peal_stripe_events WHERE event_id = ${eventId}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      deleteUserData: (userId) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const deletedMembershipRows = yield* sql`
                DELETE FROM peal_workspace_memberships
                WHERE user_id = ${userId}
                RETURNING workspace_id
              `;
              const revokedKeyRows = yield* sql`
                UPDATE peal_api_keys
                SET revoked = true
                WHERE user_id = ${userId} AND revoked = false
                RETURNING id
              `;

              return {
                deletedMemberships: deletedMembershipRows.length,
                revokedApiKeys: revokedKeyRows.length,
              };
            }),
          )
          .pipe(Effect.mapError(mapSqlError)),

      deleteUserDataIfNotSoleOwner: (userId) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const initialWorkspaceRows = yield* listUserWorkspaceIdsQuery(userId);
              const workspaceIds = initialWorkspaceRows.map((row) => row.workspace_id);
              const lockedWorkspaceIds = new Set(workspaceIds);

              // Acquire per-workspace transaction advisory locks in strictly ascending
              // workspace_id order to serialize concurrent co-owner deletions deadlock-free.
              for (const workspaceId of workspaceIds) {
                yield* sql`
                  SELECT pg_advisory_xact_lock(
                    hashtextextended(${`peal_ws_members:${workspaceId}`}, 0)
                  )
                `;
              }

              // Fail closed if a membership in an unlocked workspace was added concurrently.
              const currentWorkspaceRows = yield* listUserWorkspaceIdsQuery(userId);
              for (const row of currentWorkspaceRows) {
                if (!lockedWorkspaceIds.has(row.workspace_id)) {
                  return yield* new OperationalStoreError({
                    reason:
                      "Workspace memberships changed concurrently during account deletion precheck.",
                  });
                }
              }

              let survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>> = {};

              if (workspaceIds.length > 0) {
                const lockedMembers = yield* lockWorkspaceMemberRolesQuery(workspaceIds);
                const safety = evaluateUserDeletionSafety(
                  userId,
                  lockedMembers.map((row) => ({
                    role: row.role,
                    userId: row.user_id,
                    workspaceId: row.workspace_id,
                  })),
                );

                if (safety.blockedWorkspaceIds.length > 0) {
                  return {
                    blockedWorkspaceIds: safety.blockedWorkspaceIds,
                    deleted: false as const,
                  };
                }

                survivingOwnersByWorkspace = safety.survivingOwnersByWorkspace;
              }

              const deletedMembershipRows = yield* sql`
                DELETE FROM peal_workspace_memberships
                WHERE user_id = ${userId}
                RETURNING workspace_id
              `;
              const revokedKeyRows = yield* sql`
                UPDATE peal_api_keys
                SET revoked = true
                WHERE user_id = ${userId} AND revoked = false
                RETURNING id
              `;

              return {
                deleted: true as const,
                deletedMemberships: deletedMembershipRows.length,
                revokedApiKeys: revokedKeyRows.length,
                survivingOwnersByWorkspace,
              };
            }),
          )
          .pipe(
            Effect.mapError((err) =>
              Schema.is(OperationalStoreError)(err) ? err : mapSqlError(err),
            ),
          ),

      deleteWorkspaceData: (workspaceId) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM peal_oauth_tokens WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_api_keys WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_scheduled_jobs WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_publish_fingerprints WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_webhook_deliveries WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_webhook_endpoints WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_developer_logs WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_audit_events WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_enterprise_saml WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_enterprise_scim WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_oauth_apps WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_visitor_tokens WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_byo_x_apps WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_oauth_states WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_workspace_billing WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_token_health_alerts WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_media_assets WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_workspace_memberships WHERE workspace_id = ${workspaceId}`;

              return { purgedTables: 18 };
            }),
          )
          .pipe(Effect.mapError(mapSqlError)),

      enqueueJob: (job) =>
        sql`
          INSERT INTO peal_scheduled_jobs (id, workspace_id, kind, target_ref, payload_json, fingerprint, run_at, status, attempts, max_attempts, lease_expires_at)
          VALUES (${job.id}, ${job.workspaceId}, ${job.kind}, ${job.targetRef}, ${job.payloadJson}, ${job.fingerprint}, ${isoFromMs(job.runAtMs)}::timestamptz, 'pending', 0, ${job.maxAttempts}, NULL)
          ON CONFLICT (id) DO UPDATE SET
            run_at = excluded.run_at,
            payload_json = excluded.payload_json,
            status = 'pending',
            attempts = 0,
            last_error = NULL,
            lease_expires_at = NULL,
            updated_at = now()
          WHERE peal_scheduled_jobs.status NOT IN ('completed', 'running')
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      failJob: (jobId, reason, retryAtMs) =>
        Effect.gen(function* () {
          const fallbackNow = yield* Clock.currentTimeMillis;
          const retryIso = isoFromMs(retryAtMs ?? fallbackNow);

          yield* sql`
            UPDATE peal_scheduled_jobs
            SET
              last_error = ${reason},
              lease_expires_at = NULL,
              status = CASE WHEN ${retryAtMs !== null} AND attempts < max_attempts THEN 'pending' ELSE 'failed' END,
              run_at = CASE WHEN ${retryAtMs !== null} AND attempts < max_attempts THEN ${retryIso}::timestamptz ELSE run_at END,
              updated_at = now()
            WHERE id = ${jobId} AND status <> 'completed'
          `;
        }).pipe(Effect.mapError(mapSqlError)),

      findApiKeyByHash: (secretHash) =>
        findApiKeyByHashQuery(secretHash).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapApiKeyRow(maybe.value) : null),
          }),
        ),

      findOAuthAppByClientId: (clientId) =>
        findOAuthAppByClientIdQuery(clientId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapOAuthAppRow(maybe.value) : null),
          }),
        ),

      findScimByTokenHash: (tokenHash) =>
        findScimByTokenHashQuery(tokenHash).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapScimRow(maybe.value) : null),
          }),
        ),

      findVisitorTokenByHash: (tokenHash) =>
        findVisitorTokenByHashQuery(tokenHash).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => {
              if (Option.isNone(maybe)) {
                return null;
              }

              const row = maybe.value;

              return {
                expiresAtMs: toMs(row.expires_at) ?? 0,
                kind: row.kind === "connect" ? ("connect" as const) : ("review" as const),
                metadataJson: row.metadata_json,
                resourceId: row.resource_id,
                revoked: row.revoked,
                tokenHash: row.token_hash,
                workspaceId: row.workspace_id,
              } satisfies VisitorTokenRecord;
            },
          }),
        ),

      getByoXApp: (workspaceId) =>
        getByoXAppQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => {
              if (Option.isNone(maybe)) {
                return null;
              }

              const row = maybe.value;

              return {
                clientId: row.client_id,
                clientSecretCiphertext: row.client_secret_ciphertext,
                updatedAtIso: toIso(row.updated_at),
                workspaceId: row.workspace_id,
              } satisfies ByoXAppRecord;
            },
          }),
        ),

      getMediaAsset: (workspaceId, mediaAssetId) =>
        getMediaAssetQuery({ mediaAssetId, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => {
              if (Option.isNone(maybe)) {
                return null;
              }

              const row = maybe.value;

              return {
                byteSize: row.byte_size,
                contentType: row.content_type,
                createdAtIso: toIso(row.created_at),
                fileName: row.file_name,
                mediaAssetId: row.media_asset_id,
                objectKey: row.object_key,
                publicUrl: row.public_url,
                workspaceId: row.workspace_id,
              } satisfies MediaAssetRecord;
            },
          }),
        ),

      getEncryptedToken: (accountRefId) =>
        getEncryptedTokenQuery(accountRefId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapTokenRow(maybe.value) : null),
          }),
        ),

      getMembership: (workspaceId, userId) =>
        getMembershipQuery({ userId, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapMembershipRow(maybe.value) : null),
          }),
        ),

      getSamlConfig: (workspaceId) =>
        getSamlConfigQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapSamlRow(maybe.value) : null),
          }),
        ),

      getScimConfig: (workspaceId) =>
        getScimConfigQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapScimRow(maybe.value) : null),
          }),
        ),

      getWorkspaceBilling: (workspaceId) =>
        getWorkspaceBillingQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => {
              if (Option.isNone(maybe)) {
                return null;
              }

              const row = maybe.value;

              return {
                billingEnabled: row.billing_enabled,
                byoXAppConfigured: row.byo_x_app_configured,
                stripeCustomerId: row.stripe_customer_id,
                stripeSubscriptionId: row.stripe_subscription_id,
                tier: isPlanTier(row.tier) ? row.tier : "free",
                workspaceId: row.workspace_id,
              } satisfies WorkspaceBillingSnapshot;
            },
          }),
        ),

      listActiveWebhookEndpoints: (workspaceId, eventType) =>
        listActiveWebhookEndpointsQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) =>
              rows
                .map((row): WebhookEndpointRecord => ({
                  createdAtIso: toIso(row.created_at),
                  events: decodeStringArrayOption(row.events_json),
                  id: row.id,
                  revoked: row.revoked,
                  secretCiphertext: row.secret_ciphertext,
                  url: row.url,
                  workspaceId: row.workspace_id,
                }))
                .filter((ep) => eventType === undefined || ep.events.includes(eventType)),
          }),
        ),

      listApiKeys: (workspaceId) =>
        listApiKeysQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapApiKeyRow),
          }),
        ),

      listAuditEvents: (workspaceId, limit = 100) =>
        listAuditEventsQuery({ limit, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) =>
              rows.map((row): AuditEventRecord => ({
                action: row.action,
                actorId: row.actor_id,
                actorKind:
                  row.actor_kind === "agent" || row.actor_kind === "system"
                    ? row.actor_kind
                    : "human",
                actorLabel: row.actor_label,
                category:
                  row.category === "ads" ||
                  row.category === "auth" ||
                  row.category === "keys" ||
                  row.category === "connections"
                    ? row.category
                    : "workspace",
                createdAtIso: toIso(row.created_at),
                id: row.id,
                ipAddress: row.ip_address,
                metadataJson: row.metadata_json,
                targetId: row.target_id,
                workspaceId: row.workspace_id,
              })),
          }),
        ),

      listDeveloperLogs: (workspaceId, limit = 100) =>
        listDeveloperLogsQuery({ limit, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) =>
              rows.map((row): DeveloperLogRecord => ({
                createdAtIso: toIso(row.created_at),
                endpoint: row.endpoint,
                id: row.id,
                kind: row.kind === "webhook" ? "webhook" : "api",
                latencyMs: row.latency_ms,
                method: row.method,
                requestSummary: row.request_summary,
                responseSummary: row.response_summary,
                statusCode: row.status_code,
                workspaceId: row.workspace_id,
              })),
          }),
        ),

      listDistinctTokenWorkspaces: listDistinctTokenWorkspacesQuery(undefined).pipe(
        Effect.mapBoth({
          onFailure: mapSqlError,
          onSuccess: (rows) => rows.map((row) => row.workspace_id),
        }),
      ),

      listExpiringTokens: (withinMs) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const rows = yield* listExpiringTokensQuery(isoFromMs(nowMs + withinMs));

          return rows.map(mapTokenRow);
        }).pipe(Effect.mapError(mapSqlError)),

      listMembershipsForUser: (userId) =>
        listMembershipsForUserQuery(userId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapMembershipRow),
          }),
        ),

      listOAuthApps: (workspaceId) =>
        listOAuthAppsQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapOAuthAppRow),
          }),
        ),

      listOwnerEmails: (workspaceId) =>
        listOwnerEmailsQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map((row) => row.email),
          }),
        ),

      listWorkspaceMembers: (workspaceId) =>
        listWorkspaceMembersQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapMembershipRow),
          }),
        ),

      listWorkspaceTokens: (workspaceId, accountKind) =>
        listWorkspaceTokensQuery({
          ...(accountKind !== undefined ? { accountKind } : {}),
          workspaceId,
        }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapTokenRow),
          }),
        ),

      recordAuditEvent: (event) =>
        sql`
          INSERT INTO peal_audit_events (id, workspace_id, actor_id, actor_label, actor_kind, category, action, target_id, ip_address, metadata_json)
          VALUES (${event.id}, ${event.workspaceId}, ${event.actorId}, ${event.actorLabel}, ${event.actorKind}, ${event.category}, ${event.action}, ${event.targetId}, ${event.ipAddress}, ${event.metadataJson})
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      recordDeveloperLog: (log) =>
        sql`
          INSERT INTO peal_developer_logs (id, workspace_id, kind, method, endpoint, status_code, latency_ms, request_summary, response_summary)
          VALUES (${log.id}, ${log.workspaceId}, ${log.kind}, ${log.method}, ${log.endpoint}, ${log.statusCode}, ${log.latencyMs}, ${log.requestSummary}, ${log.responseSummary})
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      recordStripeEventIfNew: (eventId) =>
        insertStripeEventQuery(eventId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.length > 0,
          }),
        ),

      recordTokenAlertIfNew: ({ accountRefId, alertKey, cooldownMs, workspaceId }) =>
        upsertTokenAlertQuery({ accountRefId, alertKey, cooldownMs, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.length > 0,
          }),
        ),

      recordWebhookDelivery: (record) =>
        sql`
          INSERT INTO peal_webhook_deliveries (
            id, workspace_id, endpoint_id, event_id, event_type, attempt,
            status_code, latency_ms, request_summary, response_summary, last_error, delivered_at
          )
          VALUES (
            ${record.id}, ${record.workspaceId}, ${record.endpointId}, ${record.eventId},
            ${record.eventType}, ${record.attempt}, ${record.statusCode}, ${record.latencyMs},
            ${record.requestSummary}, ${record.responseSummary}, ${record.lastError},
            ${record.deliveredAtIso}::timestamptz
          )
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      releaseFingerprint: (fingerprint, postId) =>
        sql`
          DELETE FROM peal_publish_fingerprints
          WHERE fingerprint = ${fingerprint} AND post_id = ${postId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      resolveApiKeyAuthContext: (secretHash) =>
        resolveApiKeyAuthContextQuery(secretHash).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe): ApiKeyAuthContextRecord | null => {
              if (Option.isNone(maybe)) {
                return null;
              }

              const row = maybe.value;
              const parsedCount = Number(row.active_social_count);
              const billing: WorkspaceBillingSnapshot | null =
                row.billing_enabled !== null
                  ? {
                      billingEnabled: row.billing_enabled,
                      byoXAppConfigured: row.billing_byo_x_app_configured === true,
                      stripeCustomerId: row.billing_stripe_customer_id,
                      stripeSubscriptionId: row.billing_stripe_subscription_id,
                      tier:
                        row.billing_tier !== null && isPlanTier(row.billing_tier)
                          ? row.billing_tier
                          : "free",
                      workspaceId: row.workspace_id,
                    }
                  : null;

              return {
                activeSocialAccountCount: Number.isFinite(parsedCount) ? parsedCount : 0,
                apiKey: mapApiKeyRow(row),
                billing,
                membershipRole: isWorkspaceRole(row.membership_role)
                  ? row.membership_role
                  : "editor",
              };
            },
          }),
        ),

      resolveMemberAuthContext: (userId, requestedWorkspaceId) => {
        const trimmedWs = requestedWorkspaceId?.trim();

        return resolveMemberAuthContextQuery({
          ...(trimmedWs !== undefined && trimmedWs.length > 0
            ? { requestedWorkspaceId: trimmedWs }
            : {}),
          userId,
        }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe): MemberAuthContextRecord | null => {
              if (Option.isNone(maybe)) {
                return null;
              }

              const row = maybe.value;
              const parsedCount = Number(row.active_social_count);
              const billing: WorkspaceBillingSnapshot | null =
                row.billing_enabled !== null
                  ? {
                      billingEnabled: row.billing_enabled,
                      byoXAppConfigured: row.billing_byo_x_app_configured === true,
                      stripeCustomerId: row.billing_stripe_customer_id,
                      stripeSubscriptionId: row.billing_stripe_subscription_id,
                      tier:
                        row.billing_tier !== null && isPlanTier(row.billing_tier)
                          ? row.billing_tier
                          : "free",
                      workspaceId: row.workspace_id,
                    }
                  : null;

              return {
                activeSocialAccountCount: Number.isFinite(parsedCount) ? parsedCount : 0,
                billing,
                membership: mapMembershipRow(row),
              };
            },
          }),
        );
      },

      revokeApiKey: (id) =>
        sql`UPDATE peal_api_keys SET revoked = true WHERE id = ${id}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      revokeOAuthApp: (workspaceId, appId) =>
        sql`UPDATE peal_oauth_apps SET status = 'revoked' WHERE id = ${appId} AND workspace_id = ${workspaceId}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      revokeVisitorTokenByResource: (workspaceId, kind, resourceId) =>
        sql`
          UPDATE peal_visitor_tokens
          SET revoked = true
          WHERE workspace_id = ${workspaceId} AND kind = ${kind} AND resource_id = ${resourceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      revokeWebhookEndpoint: (workspaceId, endpointId) =>
        sql`
          UPDATE peal_webhook_endpoints
          SET revoked = true
          WHERE id = ${endpointId} AND workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveApiKey: (record) =>
        Effect.gen(function* () {
          const scopesJson = yield* encodeStringArrayEffect(record.scopes);
          yield* sql`
            INSERT INTO peal_api_keys (id, workspace_id, user_id, role, name, prefix, secret_hash, scopes_json, revoked)
            VALUES (${record.id}, ${record.workspaceId}, ${record.userId}, ${record.role}, ${record.name}, ${record.prefix}, ${record.secretHash}, ${scopesJson}, ${record.revoked})
            ON CONFLICT (id) DO UPDATE SET revoked = excluded.revoked, scopes_json = excluded.scopes_json
          `;
        }).pipe(Effect.mapError(mapSqlError)),

      saveByoXApp: (record) =>
        sql`
          INSERT INTO peal_byo_x_apps (workspace_id, client_id, client_secret_ciphertext, updated_at)
          VALUES (${record.workspaceId}, ${record.clientId}, ${record.clientSecretCiphertext}, now())
          ON CONFLICT (workspace_id) DO UPDATE SET
            client_id = excluded.client_id,
            client_secret_ciphertext = excluded.client_secret_ciphertext,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveEncryptedToken: (record) =>
        sql`
          INSERT INTO peal_oauth_tokens (
            account_ref_id, workspace_id, account_kind, platform, external_account_id, handle,
            access_token_ciphertext, refresh_token_ciphertext, service_url, login_customer_id,
            scopes, x_analytics_opt_in, expires_at, updated_at
          )
          VALUES (
            ${record.accountRefId}, ${record.workspaceId}, ${record.accountKind}, ${record.platform},
            ${record.externalAccountId}, ${record.handle}, ${record.accessTokenCiphertext},
            ${record.refreshTokenCiphertext}, ${record.serviceUrl}, ${record.loginCustomerId},
            ${record.scopes}, ${record.xAnalyticsOptIn},
            ${record.expiresAtMs !== null ? isoFromMs(record.expiresAtMs) : null}::timestamptz, now()
          )
          ON CONFLICT (account_ref_id) DO UPDATE SET
            access_token_ciphertext = excluded.access_token_ciphertext,
            refresh_token_ciphertext = excluded.refresh_token_ciphertext,
            expires_at = excluded.expires_at,
            scopes = excluded.scopes,
            x_analytics_opt_in = excluded.x_analytics_opt_in,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveMediaAsset: (record) =>
        sql`
          INSERT INTO peal_media_assets (
            workspace_id, media_asset_id, file_name, content_type, byte_size, object_key, public_url, created_at
          )
          VALUES (
            ${record.workspaceId}, ${record.mediaAssetId}, ${record.fileName}, ${record.contentType},
            ${record.byteSize}, ${record.objectKey}, ${record.publicUrl}, ${record.createdAtIso}::timestamptz
          )
          ON CONFLICT (workspace_id, media_asset_id) DO UPDATE SET
            file_name = excluded.file_name,
            content_type = excluded.content_type,
            byte_size = excluded.byte_size,
            object_key = excluded.object_key,
            public_url = excluded.public_url
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveOAuthState: (record) =>
        sql`
          INSERT INTO peal_oauth_states (
            state, workspace_id, kind, provider, code_verifier, redirect_after, connect_token_hash, expires_at
          )
          VALUES (
            ${record.state}, ${record.workspaceId}, ${record.kind}, ${record.provider},
            ${record.codeVerifier}, ${record.redirectAfter}, ${record.connectTokenHash},
            ${isoFromMs(record.expiresAtMs)}::timestamptz
          )
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveVisitorToken: (record) =>
        sql`
          INSERT INTO peal_visitor_tokens (
            token_hash, workspace_id, kind, resource_id, metadata_json, revoked, expires_at
          )
          VALUES (
            ${record.tokenHash}, ${record.workspaceId}, ${record.kind}, ${record.resourceId},
            ${record.metadataJson}, ${record.revoked}, ${isoFromMs(record.expiresAtMs)}::timestamptz
          )
          ON CONFLICT (token_hash) DO UPDATE SET
            metadata_json = excluded.metadata_json,
            revoked = excluded.revoked,
            expires_at = excluded.expires_at
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveWebhookEndpoint: (record) =>
        Effect.gen(function* () {
          const eventsJson = yield* encodeStringArrayEffect(record.events);
          yield* sql`
            INSERT INTO peal_webhook_endpoints (id, workspace_id, url, secret_ciphertext, events_json, revoked)
            VALUES (${record.id}, ${record.workspaceId}, ${record.url}, ${record.secretCiphertext}, ${eventsJson}, ${record.revoked})
            ON CONFLICT (id) DO UPDATE SET
              url = excluded.url,
              secret_ciphertext = excluded.secret_ciphertext,
              events_json = excluded.events_json,
              revoked = excluded.revoked
          `;
        }).pipe(Effect.mapError(mapSqlError)),

      touchApiKeyLastUsed: (id) =>
        sql`UPDATE peal_api_keys SET last_used_at = now() WHERE id = ${id}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      updateTokenXAnalyticsOptIn: (workspaceId, accountRefId, enabled) =>
        sql`
          UPDATE peal_oauth_tokens
          SET x_analytics_opt_in = ${enabled}, updated_at = now()
          WHERE account_ref_id = ${accountRefId} AND workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      upsertMembership: (record) =>
        sql`
          INSERT INTO peal_workspace_memberships (workspace_id, user_id, role, email, name, mfa_enabled, updated_at)
          VALUES (${record.workspaceId}, ${record.userId}, ${record.role}, ${record.email}, ${record.name}, ${record.mfaEnabled}, now())
          ON CONFLICT (workspace_id, user_id) DO UPDATE SET
            role = excluded.role,
            email = excluded.email,
            name = excluded.name,
            mfa_enabled = excluded.mfa_enabled,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      upsertSamlConfig: (record) =>
        sql`
          INSERT INTO peal_enterprise_saml (
            workspace_id, provider_id, domain, entity_id, acs_url, entry_point,
            issuer, metadata_url, certificate, verification_token, enabled, domain_verified, updated_at
          )
          VALUES (
            ${record.workspaceId}, ${record.providerId}, ${record.domain}, ${record.entityId},
            ${record.acsUrl}, ${record.entryPoint ?? ""}, ${record.issuer}, ${record.metadataUrl},
            ${record.certificate}, ${record.verificationToken ?? ""}, ${record.enabled},
            ${record.domainVerified}, now()
          )
          ON CONFLICT (workspace_id) DO UPDATE SET
            provider_id = excluded.provider_id,
            domain = excluded.domain,
            entity_id = excluded.entity_id,
            acs_url = excluded.acs_url,
            entry_point = excluded.entry_point,
            issuer = excluded.issuer,
            metadata_url = excluded.metadata_url,
            certificate = excluded.certificate,
            verification_token = excluded.verification_token,
            enabled = excluded.enabled,
            domain_verified = excluded.domain_verified,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      upsertScimConfig: (record) =>
        sql`
          INSERT INTO peal_enterprise_scim (workspace_id, connection_id, endpoint_url, token_prefix, token_hash, enabled, last_synced_at, synced_members_count, updated_at)
          VALUES (${record.workspaceId}, ${record.connectionId}, ${record.endpointUrl}, ${record.tokenPrefix}, ${record.tokenHash}, ${record.enabled}, ${record.lastSyncedAt}, ${record.syncedMembersCount}, now())
          ON CONFLICT (workspace_id) DO UPDATE SET
            token_prefix = excluded.token_prefix,
            token_hash = excluded.token_hash,
            enabled = excluded.enabled,
            last_synced_at = excluded.last_synced_at,
            synced_members_count = excluded.synced_members_count,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      upsertWorkspaceBilling: (snapshot) =>
        sql`
          INSERT INTO peal_workspace_billing (
            workspace_id, tier, billing_enabled, byo_x_app_configured,
            stripe_customer_id, stripe_subscription_id, updated_at
          )
          VALUES (
            ${snapshot.workspaceId}, ${snapshot.tier}, ${snapshot.billingEnabled},
            ${snapshot.byoXAppConfigured}, ${snapshot.stripeCustomerId},
            ${snapshot.stripeSubscriptionId}, now()
          )
          ON CONFLICT (workspace_id) DO UPDATE SET
            tier = excluded.tier,
            billing_enabled = excluded.billing_enabled,
            byo_x_app_configured = excluded.byo_x_app_configured,
            stripe_customer_id = excluded.stripe_customer_id,
            stripe_subscription_id = excluded.stripe_subscription_id,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),
    };
  }),
);
