import type { PlanTier } from "@peal/shared/Pricing";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { isApiScope } from "../shared/ServerHelpers.ts";
import type { JobWake } from "../workers/JobWake.ts";

export type AuditCategory = "ads" | "auth" | "keys" | "connections" | "workspace";
export type AuditActorKind = "human" | "agent" | "system";

export type ScheduledJobKind =
  | "publishPost"
  | "liveVerification"
  | "webhookDelivery"
  | "erasure"
  | "userCleanup"
  | "mediaDeletion"
  | "withdrawalEmailRetry";

export type ScheduledJobStatus = "pending" | "running" | "completed" | "failed";
export type MetaDeletionProvider = "facebook" | "threads";
export type MetaDeletionStatus = "revoking" | "pending_purge" | "completed";

export interface MetaDeletionRequestRecord {
  readonly accountsDisconnected: number;
  readonly completedAtIso: string | null;
  readonly confirmationCode: string;
  readonly createdAtIso: string;
  readonly provider: MetaDeletionProvider;
  readonly status: MetaDeletionStatus;
}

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

export interface AdTokenAccountRef {
  readonly accountRefId: string;
  readonly workspaceId: string;
}

export interface EncryptedOAuthTokenRecord {
  readonly accessTokenCiphertext: string;
  readonly accountKind: "social" | "ad";
  readonly accountRefId: string;
  readonly currency?: string | null;
  readonly expiresAtMs: number | null;
  readonly externalAccountId: string;
  readonly handle: string;
  readonly loginCustomerId: string | null;
  /** Chosen by an owner to stay active when the plan shrinks. Only `setKeptAccounts` changes it. */
  readonly keepOnDowngrade?: boolean;
  readonly oauthClientId?: string | null;
  /**
   * Over the plan limit. Only `setTokenPaused` and `resumeToken` change it, never a reconnect or a
   * token refresh.
   */
  readonly paused?: boolean;
  readonly platform: string;
  readonly providerUserId?: string | null;
  readonly refreshTokenCiphertext: string | null;
  readonly scopes: string;
  readonly serviceUrl: string | null;
  readonly workspaceId: string;
  readonly xAnalyticsOptIn: boolean;
}

export interface ConnectedToken {
  readonly _tag: "Connected";
  /** Row this connection replaced, or `null` when the account is new to the workspace. */
  readonly previous: EncryptedOAuthTokenRecord | null;
  readonly record: EncryptedOAuthTokenRecord;
}

export type ConnectTokenOutcome = ConnectedToken | { readonly _tag: "LimitReached" };

/** Which slice of token-backed workspaces a sweep targets. */
export type TokenWorkspacePart = "ads" | "independentServers" | "platforms";

/** Which Bluesky/platform server slice of a workspace's social tokens to load. */
export type SocialServerScope = "all" | "independent" | "platforms";

export interface ScheduledJobRecord {
  readonly attempts: number;
  /** Tells apart the requests for one job, such as two schedules of a post. Null when it has none. */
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

/** What is recorded when a person removes Peal at Meta: the only link left to their accounts. */
export type DeauthorizationAuditAction =
  | "compliance.meta.deauthorized"
  | "compliance.threads.deauthorized";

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

/** One daily counter of outgoing mail and the most it may reach. */
export interface MailAllowance {
  readonly key: string;
  readonly limit: number;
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
  /** Owner who started the flow, or `null` when a connect link or session started it. */
  readonly initiatedByUserId?: string | null;
  readonly kind: "social" | "ad";
  readonly provider: string;
  readonly redirectAfter: string;
  readonly state: string;
  readonly workspaceId: string;
}

export interface OAuthStateExpectation {
  readonly kind: "social" | "ad";
  readonly provider: string;
}

export interface AccountAllowanceRecord {
  readonly activeAccounts: number;
  readonly freeAllowanceTaken: boolean;
  readonly pausedAccounts: number;
  readonly tier: PlanTier;
  readonly workspaceId: string;
}

export interface ScaleSubscriptionRecord {
  readonly connectedAccounts: number;
  readonly stripeSubscriptionId: string;
  readonly workspaceId: string;
}

export interface WorkspaceBillingSnapshot {
  readonly billingEnabled: boolean;
  /**
   * The buyer gave a tax ID at checkout, so the consumer right of withdrawal doesn't apply. Leave it
   * out when saving to keep the stored value.
   */
  readonly boughtAsBusiness?: boolean;
  readonly byoXAppConfigured: boolean;
  /** An older Free workspace of the same owner uses the Free allowance. Computed, never stored. */
  readonly freeAllowanceTaken?: boolean;
  readonly lastStripeEventCreated?: number | null;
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

/** Limits on how many jobs of one kind run at the same time. */
export interface JobShare {
  /** For all workspaces with a Bluesky account on a server Bluesky does not run, together. */
  readonly independentServers: number;
  /** For one workspace, or for all the Free workspaces of one person together. */
  readonly perWorkspace: number;
}

export const UNLIMITED_JOB_SHARE: JobShare = {
  independentServers: 2 ** 31 - 1,
  perWorkspace: 2 ** 31 - 1,
};

export const DEFAULT_JOB_LEASE_MS = 5 * 60 * 1000;

export const foreignJobIdError = (jobId: string): OperationalStoreError =>
  new OperationalStoreError({ reason: `Job "${jobId}" belongs to another workspace` });

export const FINAL_ATTEMPT_LEASE_EXPIRED_ERROR = "Job lease expired on final attempt";

/**
 * Jobs that delete someone's data. The request never expires, so a job that used up its attempts
 * starts a new round of them instead of failing.
 */
export const LASTING_JOB_KINDS: readonly ScheduledJobKind[] = [
  "erasure",
  "mediaDeletion",
  "userCleanup",
];

/** How long such a job waits before a new round of attempts. */
export const JOB_ROUND_DELAY_MS = 60 * 60 * 1000;

export interface OverdueJobs {
  readonly count: number;
  /** How long ago the oldest of them was due, or 0 when there is none. */
  readonly oldestOverdueMs: number;
}

const StringArrayJson = Schema.fromJsonString(Schema.Array(Schema.String));

export const encodeStringArrayEffect = (items: readonly string[]): Effect.Effect<string> =>
  Schema.encodeEffect(StringArrayJson)([...items]).pipe(Effect.orElseSucceed(() => "[]"));

export const decodeStringArrayOption = (raw: string): readonly string[] =>
  Option.getOrElse(Schema.decodeOption(StringArrayJson)(raw), () => []);

export const decodeApiScopes = (raw: string): readonly ApiScope[] =>
  decodeStringArrayOption(raw).filter(isApiScope);

const utf8Encoder = new TextEncoder();

/** Start of the UTC day that holds `nowMs`. */
export const utcDayStartMs = (nowMs: number): number => nowMs - (nowMs % 86_400_000);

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

export type UserDeletionSafetyResult =
  | {
      readonly allowed: false;
      readonly blockedWorkspaceIds: readonly string[];
    }
  | {
      readonly allowed: true;
      readonly survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>>;
      readonly workspaceIds: readonly string[];
    };

export interface UserDeletionSafety {
  readonly blockedWorkspaceIds: readonly string[];
  readonly survivingOwnersByWorkspace: Readonly<Record<string, readonly string[]>>;
}

export const evaluateUserDeletionSafety = (
  userId: string,
  workspaceMembers: readonly {
    readonly role: string;
    readonly userId: string;
    readonly workspaceId: string;
  }[],
  erasingWorkspaceIds: ReadonlySet<string> = new Set(),
): UserDeletionSafety => {
  const membersByWorkspace = new Map<
    string,
    globalThis.Array<{ readonly role: string; readonly userId: string }>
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
  const sortedWorkspaceIds = globalThis.Array.from(membersByWorkspace.keys()).toSorted();

  for (const workspaceId of sortedWorkspaceIds) {
    const members = membersByWorkspace.get(workspaceId) ?? [];
    const targetMembership = members.find((member) => member.userId === userId);
    const otherOwners = members
      .filter((member) => member.userId !== userId && member.role === "owner")
      .map((member) => member.userId)
      .toSorted();

    if (
      targetMembership?.role === "owner" &&
      Array.isReadonlyArrayEmpty(otherOwners) &&
      !erasingWorkspaceIds.has(workspaceId)
    ) {
      blockedWorkspaceIds.push(workspaceId);
    } else if (Array.isReadonlyArrayNonEmpty(otherOwners)) {
      survivingOwnersByWorkspace[workspaceId] = otherOwners;
    }
  }

  return { blockedWorkspaceIds, survivingOwnersByWorkspace };
};

/** How long a claim on a connect session lasts if the server stops before settling it. */
export const CONNECT_SESSION_CLAIM_MS = 5 * 60_000;

export interface OperationalStoreShape {
  // Memberships & RBAC
  readonly checkUserDeletionSafety: (
    userId: string,
  ) => Effect.Effect<UserDeletionSafetyResult, OperationalStoreError>;
  readonly countWorkspaceMembers: (
    workspaceId: string,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly deleteMembership: (
    workspaceId: string,
    userId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  /**
   * Also resets the mail counters of the person's addresses: the ones their memberships name, and
   * `email`, for when those are already gone.
   */
  readonly deleteUserData: (
    userId: string,
    email?: string,
  ) => Effect.Effect<
    { readonly deletedMemberships: number; readonly revokedApiKeys: number },
    OperationalStoreError
  >;
  /** `keptJobId` names a job to keep: the one that finishes an erasure if the server stops. */
  readonly deleteWorkspaceData: (
    workspaceId: string,
    keptJobId?: string,
  ) => Effect.Effect<{ readonly purgedTables: number }, OperationalStoreError>;
  readonly getMembership: (
    workspaceId: string,
    userId: string,
  ) => Effect.Effect<WorkspaceMembershipRecord | null, OperationalStoreError>;
  /** In the order the person joined them. The app keeps a shared slug with the first of them. */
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
  /**
   * Adds the membership, or updates only the name and address of an existing one. Returns the
   * role on record: whoever changed it last keeps their change.
   */
  readonly saveMemberProfile: (
    record: WorkspaceMembershipRecord,
  ) => Effect.Effect<
    { readonly added: boolean; readonly role: WorkspaceRole },
    OperationalStoreError
  >;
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
  readonly revokeApiKey: (
    workspaceId: string,
    id: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly saveApiKey: (
    record: PersistedApiKeyRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly touchApiKeyLastUsed: (id: string) => Effect.Effect<void, OperationalStoreError>;

  // Encrypted OAuth credential vault
  /**
   * Stores a newly authorized account, one connection per workspace and kind at a time. An account
   * the workspace already has keeps its `accountRefId`. A new one is refused at `maxAccounts`.
   */
  readonly connectEncryptedToken: (
    record: EncryptedOAuthTokenRecord,
    maxAccounts: number | null,
  ) => Effect.Effect<ConnectTokenOutcome, OperationalStoreError>;
  readonly countWorkspaceTokens: (
    workspaceId: string,
    accountKind: "social" | "ad",
  ) => Effect.Effect<number, OperationalStoreError>;
  /** With `expectedAccessTokenCiphertext`, only deletes a row that still holds that token. */
  readonly deleteEncryptedToken: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly expectedAccessTokenCiphertext?: string;
  }) => Effect.Effect<void, OperationalStoreError>;
  readonly getEncryptedToken: (
    accountRefId: string,
  ) => Effect.Effect<EncryptedOAuthTokenRecord | null, OperationalStoreError>;
  /** Every connected ad account ref across workspaces, read in one query for hourly retention. */
  readonly listAllAdTokenAccountRefs: Effect.Effect<
    readonly AdTokenAccountRef[],
    OperationalStoreError
  >;
  readonly listDistinctTokenWorkspaces: Effect.Effect<readonly string[], OperationalStoreError>;
  readonly listDistinctTokenWorkspacesForParts: (
    parts: readonly TokenWorkspacePart[],
  ) => Effect.Effect<readonly string[], OperationalStoreError>;
  readonly listDistinctWorkspaces: Effect.Effect<readonly string[], OperationalStoreError>;
  /** Workspaces on a billed plan that have social accounts, with their active and paused counts. */
  readonly listAccountAllowances: Effect.Effect<
    readonly AccountAllowanceRecord[],
    OperationalStoreError
  >;
  /** Live Scale subscriptions with their connected social account count, read in one query. */
  readonly listScaleSubscriptions: Effect.Effect<
    readonly ScaleSubscriptionRecord[],
    OperationalStoreError
  >;
  readonly listExpiringTokens: (
    withinMs: number,
  ) => Effect.Effect<readonly EncryptedOAuthTokenRecord[], OperationalStoreError>;
  readonly listWorkspaceTokens: (
    workspaceId: string,
    accountKind?: "social" | "ad",
    serverScope?: SocialServerScope,
  ) => Effect.Effect<readonly EncryptedOAuthTokenRecord[], OperationalStoreError>;
  /**
   * Replaces the tokens of an account that is still connected, never recreating a deleted row.
   * With `expectedAccessTokenCiphertext`, the row must also still hold that token. Returns whether
   * the row was replaced. The X analytics choice is left as it is.
   */
  readonly replaceEncryptedToken: (
    record: EncryptedOAuthTokenRecord,
    expectedAccessTokenCiphertext?: string,
  ) => Effect.Effect<boolean, OperationalStoreError>;
  readonly saveEncryptedToken: (
    record: EncryptedOAuthTokenRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
  /** Records which accounts an owner wants to keep if the plan shrinks. Replaces the last choice. */
  readonly setKeptAccounts: (
    workspaceId: string,
    accountRefIds: readonly string[],
  ) => Effect.Effect<void, OperationalStoreError>;
  /**
   * Ends the pause of a social account, unless the workspace already has `maxAccounts` active ones:
   * then it stays paused and the answer is `false`. Counted under the lock connecting takes, so
   * accounts resumed or connected at the same time can't pass the limit together.
   */
  readonly resumeToken: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly maxAccounts: number | null;
  }) => Effect.Effect<boolean, OperationalStoreError>;
  readonly setTokenPaused: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly paused: boolean;
  }) => Effect.Effect<void, OperationalStoreError>;
  readonly stampMissingXClientId: (
    workspaceId: string,
    clientId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly updateTokenCurrency: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly currency: string;
  }) => Effect.Effect<void, OperationalStoreError>;
  readonly updateTokenHandle: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly handle: string;
  }) => Effect.Effect<void, OperationalStoreError>;
  readonly updateTokenXAnalyticsOptIn: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly enabled: boolean;
  }) => Effect.Effect<void, OperationalStoreError>;

  // Scheduled jobs + 23h publish dedupe fingerprint
  readonly cancelJob: (
    workspaceId: string,
    jobId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly checkAndRecordFingerprint: (input: {
    readonly fingerprint: string;
    readonly postId: string;
    readonly targetId: string;
    readonly ttlMs: number;
    readonly workspaceId: string;
  }) => Effect.Effect<
    {
      readonly confirmed: boolean;
      readonly duplicate: boolean;
      readonly existingPostId: string | null;
      readonly existingTargetId: string | null;
    },
    OperationalStoreError
  >;
  readonly confirmPublishFingerprint: (input: {
    readonly workspaceId: string;
    readonly accountRefId: string;
    readonly fingerprint: string;
  }) => Effect.Effect<void, OperationalStoreError>;
  /**
   * Leases due jobs to the caller. Holders (see `getShareHolder`) take turns: each one's oldest job
   * comes before anyone's second, jobs that are already running count as turns taken, and between
   * equals the one served least recently is next.
   */
  readonly claimDueJobs: (
    kind: ScheduledJobKind,
    options?: {
      readonly limit?: number | undefined;
      readonly leaseMs?: number | undefined;
      readonly share?: JobShare | undefined;
    },
  ) => Effect.Effect<readonly ScheduledJobRecord[], OperationalStoreError>;
  /**
   * Who a workspace shares its part of the server with. A paid workspace has a part of its own. All
   * the Free workspaces one person founded have one together, because nothing limits how many of
   * them there are.
   */
  readonly getShareHolder: (workspaceId: string) => Effect.Effect<string, OperationalStoreError>;
  /**
   * Jobs still waiting or running more than `overdueForMs` after they were due. A retry moves the
   * time a job is due, so one that waits for its next attempt isn't among them.
   */
  readonly countOverdueJobs: (
    kind: ScheduledJobKind,
    overdueForMs: number,
  ) => Effect.Effect<OverdueJobs, OperationalStoreError>;
  /** Keeps a job that is still running with the worker that claimed it. */
  readonly renewJobLease: (input: {
    readonly workspaceId: string;
    readonly jobId: string;
    readonly expectedAttempts: number;
    readonly leaseMs?: number;
  }) => Effect.Effect<void, OperationalStoreError>;
  readonly completeJob: (input: {
    readonly workspaceId: string;
    readonly jobId: string;
    readonly expectedAttempts?: number | undefined;
  }) => Effect.Effect<void, OperationalStoreError>;
  /** Deletes a job row that is already in `completed` state (e.g., `userCleanup` containing a userId). */
  readonly deleteCompletedJob: (
    workspaceId: string,
    jobId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  /**
   * Stores a job, or sets the one with this id to run again unless it is completed. A request with
   * a fingerprint counts once: delivered again, it changes nothing, and one that arrives while the
   * job runs is kept until the job fails for good. Without a fingerprint, a running job stands.
   *
   * Fails when another workspace already has a job with this id.
   */
  readonly enqueueJob: (
    job: Omit<ScheduledJobRecord, "attempts" | "lastError" | "status">,
  ) => Effect.Effect<void, OperationalStoreError>;
  /** In-process wake coordinator notified when a job is stored. */
  readonly jobWake?: JobWake<ScheduledJobKind>;
  /**
   * Has the job tried again at `retryAtMs`. With `null` or no attempt left, it has failed, or it
   * starts over for the request that arrived while it ran.
   */
  readonly failJob: (input: {
    readonly workspaceId: string;
    readonly jobId: string;
    readonly reason: string;
    readonly retryAtMs: number | null;
    readonly expectedAttempts?: number | undefined;
  }) => Effect.Effect<void, OperationalStoreError>;
  /** Gives a running job a full set of attempts again, starting at `runAtMs`. */
  readonly restartJob: (input: {
    readonly workspaceId: string;
    readonly jobId: string;
    readonly reason: string;
    readonly runAtMs: number;
    readonly expectedAttempts: number;
  }) => Effect.Effect<void, OperationalStoreError>;
  readonly getJob: (
    jobId: string,
  ) => Effect.Effect<ScheduledJobRecord | null, OperationalStoreError>;
  readonly getPublishFingerprint: (
    fingerprint: string,
  ) => Effect.Effect<
    { readonly confirmed: boolean; readonly postId: string } | null,
    OperationalStoreError
  >;
  readonly pruneExpiredOAuthStates: (nowMs: number) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneExpiredPublishFingerprints: (
    nowMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneExpiredVisitorTokens: (
    olderThanMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneOldDeveloperLogs: (
    olderThanMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneOldScheduledJobs: (
    olderThanMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneOldStripeEvents: (
    olderThanMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneOldWebhookDeliveries: (
    olderThanMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly pruneSoftDeletedMediaAssets: (
    olderThanMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly reapExpiredFinalAttemptJobs: (
    kind: ScheduledJobKind,
    options?: { readonly limit?: number; readonly leaseMs?: number },
  ) => Effect.Effect<readonly ScheduledJobRecord[], OperationalStoreError>;
  readonly releaseFingerprint: (
    fingerprint: string,
    postId: string,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Audit & Developer logs
  readonly listAuditEvents: (
    workspaceId: string,
    limit?: number,
  ) => Effect.Effect<readonly AuditEventRecord[], OperationalStoreError>;
  /** Every audit event of these actions in a workspace, newest first, however many came after it. */
  readonly listAuditEventsByAction: (
    workspaceId: string,
    actions: readonly string[],
  ) => Effect.Effect<readonly AuditEventRecord[], OperationalStoreError>;
  /** Every audit event of `action`, in any workspace, about the person behind `asidHash`. */
  readonly listDeauthorizations: (
    action: DeauthorizationAuditAction,
    asidHash: string,
  ) => Effect.Effect<readonly AuditEventRecord[], OperationalStoreError>;
  /** Strips the keyed HMAC `asidHash` from prior deauthorization audit events once data deletion completes. */
  readonly scrubDeauthorizationAsidHash: (
    action: DeauthorizationAuditAction,
    asidHash: string,
  ) => Effect.Effect<number, OperationalStoreError>;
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
  readonly updateScimSyncStatus: (
    workspaceId: string,
    lastSyncedAt: string,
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

  // Domain sync
  /**
   * Runs `apply` and records `mark` together, or does neither. Skips `apply` and answers
   * `false` when the record already followed the domain to `mark.version` (unless the mark allows
   * that) or past it, so an older state can never replace a newer one.
   */
  readonly applyAtVersion: <E>(
    mark: DomainSyncMark,
    apply: Effect.Effect<void, E>,
  ) => Effect.Effect<boolean, E | OperationalStoreError>;
  /** Whether `applyAtVersion` would run `apply` for this mark now. */
  readonly isBehindVersion: (mark: DomainSyncMark) => Effect.Effect<boolean, OperationalStoreError>;
  /** Lists recorded sync marks whose `mark_key` starts with `prefix`. */
  readonly listSyncMarksByPrefix: (
    prefix: string,
  ) => Effect.Effect<
    readonly { readonly key: string; readonly workspaceId: string }[],
    OperationalStoreError
  >;

  // Daily allowances for mail a user can trigger
  readonly pruneMailAllowances: (beforeMs: number) => Effect.Effect<number, OperationalStoreError>;
  /** Gives back every place taken today in one allowance, for a mail that wasn't sent after all. */
  readonly resetMailAllowance: (
    key: string,
    nowMs: number,
  ) => Effect.Effect<void, OperationalStoreError>;
  /** Takes one place in every listed allowance of the current UTC day, or in none of them. */
  readonly takeMailAllowance: (
    allowances: readonly MailAllowance[],
    nowMs: number,
  ) => Effect.Effect<boolean, OperationalStoreError>;

  // Durable Visitor Tokens (/review/:token, /connect/:token)
  /**
   * Takes a live single-use connect session and returns when it was taken, or `null` while another
   * caller holds it. A claim lapses after {@link CONNECT_SESSION_CLAIM_MS}.
   */
  readonly claimConnectSession: (
    tokenHash: string,
  ) => Effect.Effect<number | null, OperationalStoreError>;
  readonly findVisitorTokenByHash: (
    tokenHash: string,
  ) => Effect.Effect<VisitorTokenRecord | null, OperationalStoreError>;
  /** Gives a session back, unless its claim lapsed and another caller holds it now. */
  readonly releaseConnectSession: (
    tokenHash: string,
    claimedAtMs: number,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly revokeVisitorTokenByResource: (
    workspaceId: string,
    kind: "review" | "connect",
    resourceId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly saveVisitorToken: (
    record: VisitorTokenRecord,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Processed Stripe webhook events & Workspace billing snapshot
  readonly findWorkspaceBillingByCustomerId: (
    stripeCustomerId: string,
  ) => Effect.Effect<WorkspaceBillingSnapshot | null, OperationalStoreError>;
  readonly getWorkspaceBilling: (
    workspaceId: string,
  ) => Effect.Effect<WorkspaceBillingSnapshot | null, OperationalStoreError>;
  /** Whether the event was processed to its end. */
  readonly hasStripeEvent: (eventId: string) => Effect.Effect<boolean, OperationalStoreError>;
  /** Marks an event as processed. Recording it before that would lose it when the work is cut off. */
  readonly recordStripeEvent: (eventId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly setByoXAppConfigured: (
    workspaceId: string,
    configured: boolean,
  ) => Effect.Effect<void, OperationalStoreError>;
  /** Like `upsertWorkspaceBilling`, but never inserts. Returns whether the row was updated. */
  readonly updateWorkspaceBilling: (
    snapshot: WorkspaceBillingSnapshot,
  ) => Effect.Effect<boolean, OperationalStoreError>;
  readonly upsertWorkspaceBilling: (
    snapshot: WorkspaceBillingSnapshot,
  ) => Effect.Effect<void, OperationalStoreError>;

  // Uploaded media asset metadata
  /** Hides the file for good. Its row stays, so its id can never name another file. */
  readonly deleteMediaAsset: (
    workspaceId: string,
    mediaAssetId: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly getMediaAsset: (
    workspaceId: string,
    mediaAssetId: string,
  ) => Effect.Effect<MediaAssetRecord | null, OperationalStoreError>;
  readonly listMediaAssets: (
    workspaceId: string,
    limit?: number,
  ) => Effect.Effect<readonly MediaAssetRecord[], OperationalStoreError>;
  readonly listMediaAssetsByIds: (
    workspaceId: string,
    mediaAssetIds: readonly string[],
  ) => Effect.Effect<readonly MediaAssetRecord[], OperationalStoreError>;
  /**
   * Creates the row. Answers `exists` when the id was ever used, also by a file deleted since, and
   * changes nothing: an id always names the same file.
   */
  readonly saveMediaAsset: (
    record: MediaAssetRecord,
  ) => Effect.Effect<"exists" | "saved", OperationalStoreError>;

  // BYO X Developer App credentials & OAuth Connect PKCE states
  readonly consumeOAuthState: (
    state: string,
    expected?: OAuthStateExpectation,
  ) => Effect.Effect<OAuthConnectStateRecord | null, OperationalStoreError>;
  readonly deleteByoXApp: (workspaceId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly getByoXApp: (
    workspaceId: string,
  ) => Effect.Effect<ByoXAppRecord | null, OperationalStoreError>;
  readonly peekOAuthState: (
    state: string,
  ) => Effect.Effect<OAuthConnectStateRecord | null, OperationalStoreError>;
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

  /** Whether `recordTokenAlertIfNew` recorded this key within the last `withinMs`. */
  readonly hasRecentTokenAlert: (input: {
    readonly alertKey: string;
    readonly withinMs: number;
  }) => Effect.Effect<boolean, OperationalStoreError>;

  // GDPR Art. 21 server-side analytics opt-out suppression
  readonly isAnalyticsOptedOut: (
    subjectIds: readonly string[],
  ) => Effect.Effect<boolean, OperationalStoreError>;
  readonly recordAnalyticsOptOut: (subjectId: string) => Effect.Effect<void, OperationalStoreError>;
  readonly removeAnalyticsOptOut: (subjectId: string) => Effect.Effect<void, OperationalStoreError>;

  // Meta & Threads data deletion confirmation status tracking (non-PII)
  readonly activateMetaDeletionRequest: (
    confirmationCode: string,
    readyAtIso: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly completePendingMetaDeletionRequests: (
    createdBeforeMs: number,
    completedAtMs: number,
  ) => Effect.Effect<number, OperationalStoreError>;
  readonly deleteMetaDeletionRequest: (
    confirmationCode: string,
  ) => Effect.Effect<void, OperationalStoreError>;
  readonly getMetaDeletionRequest: (
    confirmationCode: string,
  ) => Effect.Effect<MetaDeletionRequestRecord | null, OperationalStoreError>;
  readonly recordMetaDeletionRequest: (
    record: MetaDeletionRequestRecord,
  ) => Effect.Effect<void, OperationalStoreError>;
}

/**
 * How far one operational record has followed the domain: the version of the latest commit its
 * content includes. Kept per record, because one stream (a workspace) feeds several (each member).
 */
export interface DomainSyncMark {
  /**
   * For writes that take the record away: they may run again at the version they were recorded
   * at, because the record can have been put back since without the domain.
   */
  readonly allowSameVersion?: boolean;
  readonly key: string;
  readonly version: number;
  readonly workspaceId: string;
}

export class OperationalStore extends Context.Service<OperationalStore, OperationalStoreShape>()(
  "Peal/OperationalStore",
) {}
