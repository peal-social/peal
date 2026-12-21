import type { AdAccountSafetyDto, AdChangeSheetDto } from "@peal/domain";
import type { AdChangeStatus } from "@peal/shared/Ads";
import { exceedsSpendCeiling, remainingDaysInUtcMonth } from "@peal/shared/Ads";
import type { CredentialsMode, SocialPlatform } from "@peal/shared/Platforms";
import type * as Cause from "effect/Cause";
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
import { randomTokenHex } from "../http/HttpHelpers.ts";

export interface ProfileRecord {
  readonly createdAt: string;
  readonly displayName: string;
  readonly externalId: string;
  readonly id: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly timeZone: string;
  readonly updatedAt: string;
  readonly workspaceId: string;
}

export type ConnectSessionStatus =
  | "pending"
  | "awaiting_selection"
  | "completed"
  | "failed"
  | "expired";

export interface ConnectSessionCandidate {
  readonly displayName: string;
  readonly externalAccountId: string;
  readonly handle: string;
}

export interface ConnectSessionRecord {
  readonly candidates: readonly ConnectSessionCandidate[];
  readonly connectUrl: string;
  readonly createdAt: string;
  readonly credentialsMode: CredentialsMode;
  readonly expiresAt: string;
  readonly headless: boolean;
  readonly id: string;
  readonly platform: SocialPlatform;
  readonly profileId: string;
  readonly redirectUrl: string;
  readonly scopes: readonly string[];
  readonly selectedAccountIds: readonly string[];
  readonly status: ConnectSessionStatus;
  readonly updatedAt: string;
  readonly workspaceId: string;
}

export type FinalizeConnectSessionResult =
  | { readonly kind: "completed"; readonly session: ConnectSessionRecord }
  | { readonly kind: "not_found" }
  | { readonly kind: "expired" }
  | { readonly kind: "already_finalized"; readonly status: ConnectSessionStatus };

export type IdempotencyLookupResult =
  | { readonly kind: "fresh" }
  | { readonly kind: "reserved" }
  | { readonly kind: "in_flight" }
  | { readonly kind: "conflict" }
  | { readonly kind: "replay"; readonly responseJson: string; readonly statusCode: number };

export type AnalyticsSnapshotScope = "organic_post" | "organic_account" | "paid_ad";

export interface AnalyticsSnapshotRecord {
  readonly adAccountId: string | null;
  readonly connectionId: string | null;
  readonly deltaSeq: number;
  readonly entityKey: string;
  readonly payloadJson: string;
  readonly platformOrNetwork: string;
  readonly profileId: string | null;
  readonly scope: AnalyticsSnapshotScope;
  readonly syncedAt: string;
  readonly workspaceId: string;
}

export interface BackfillJobRecord {
  readonly accountRefId: string;
  readonly estimatedReadyInSeconds: number;
  readonly id: string;
  readonly scope: AnalyticsSnapshotScope;
  readonly status: "pending" | "running" | "ready" | "failed";
  readonly workspaceId: string;
}

export interface WebhookDlqRecord {
  readonly attempts: number;
  readonly deliveryId: string;
  readonly endpointId: string;
  readonly endpointUrl: string;
  readonly eventId: string;
  readonly eventType: string;
  readonly lastError: string;
  readonly lastStatusCode: number | null;
  readonly payloadJson: string;
  readonly quarantinedAt: string;
  readonly replayedAt: string | null;
  readonly workspaceId: string;
}

export type UploadSessionStatus = "open" | "completing" | "completed" | "aborting" | "aborted";

export interface UploadSessionRecord {
  readonly mediaId: string;
  readonly objectKey: string;
  readonly publicUrl: string;
  readonly status: UploadSessionStatus;
  readonly uploadId: string | undefined;
  readonly workspaceId: string;
}

export type ClaimUploadSessionResult =
  | { readonly kind: "claimed"; readonly session: UploadSessionRecord }
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict"; readonly status: UploadSessionStatus };

export interface StoredAdChangeSheetRecord {
  readonly proposedDailyBudgetMinorUnits: number | null;
  readonly sheet: AdChangeSheetDto;
  readonly workspaceId: string;
}

export type ApproveAdChangeSheetResult =
  | { readonly kind: "approved"; readonly sheet: AdChangeSheetDto }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid_status"; readonly currentStatus: AdChangeStatus }
  | { readonly kind: "read_only" }
  | { readonly kind: "spend_ceiling_exceeded" };

export type TransitionAdChangeSheetResult =
  | { readonly kind: "updated"; readonly sheet: AdChangeSheetDto }
  | { readonly kind: "not_found" }
  | { readonly kind: "invalid_status"; readonly currentStatus: AdChangeStatus };

export class PlatformStoreError extends Schema.TaggedError<
  PlatformStoreError,
  { readonly brand: unique symbol }
>()("PlatformStoreError", {
  reason: Schema.String,
}) {}

export interface PlatformStoreShape {
  readonly approveAdChangeSheet: (input: {
    readonly approvedBy: string;
    readonly changeSheetId: string;
    readonly currentMonthSpendMinorUnits?: number;
    readonly workspaceId: string;
  }) => Effect.Effect<ApproveAdChangeSheetResult, PlatformStoreError>;
  readonly checkIdempotencyKey: (input: {
    readonly key: string;
    readonly method: string;
    readonly path: string;
    readonly requestHash: string;
    readonly workspaceId: string;
  }) => Effect.Effect<IdempotencyLookupResult, PlatformStoreError>;
  readonly claimUploadSessionTransition: (input: {
    readonly mediaId: string;
    readonly targetStatus: "completing" | "aborting";
    readonly workspaceId: string;
  }) => Effect.Effect<ClaimUploadSessionResult, PlatformStoreError>;
  readonly claimWebhookDlqForReplay: (
    workspaceId: string,
    endpointId: string,
    deliveryId: string,
  ) => Effect.Effect<
    | { readonly kind: "claimed"; readonly entry: WebhookDlqRecord; readonly replayedAt: string }
    | { readonly kind: "not_found" }
    | { readonly kind: "already_replayed"; readonly replayedAt: string },
    PlatformStoreError
  >;
  readonly createAdChangeSheet: (input: {
    readonly proposedDailyBudgetMinorUnits: number | null;
    readonly sheet: AdChangeSheetDto;
    readonly workspaceId: string;
  }) => Effect.Effect<AdChangeSheetDto, PlatformStoreError>;
  readonly createConnectSession: (input: {
    readonly connectUrl: string;
    readonly credentialsMode: CredentialsMode;
    readonly headless: boolean;
    readonly id: string;
    readonly platform: SocialPlatform;
    readonly profileId: string;
    readonly redirectUrl: string;
    readonly scopes: readonly string[];
    readonly ttlSeconds: number;
    readonly workspaceId: string;
  }) => Effect.Effect<ConnectSessionRecord, PlatformStoreError>;
  readonly createUploadSession: (
    record: Omit<UploadSessionRecord, "status">,
  ) => Effect.Effect<UploadSessionRecord, PlatformStoreError>;
  readonly finalizeConnectSession: (input: {
    readonly selectedAccountIds: readonly string[];
    readonly sessionId: string;
    readonly workspaceId: string;
  }) => Effect.Effect<FinalizeConnectSessionResult, PlatformStoreError>;
  readonly finalizeUploadSession: (input: {
    readonly mediaId: string;
    readonly nextStatus: "completed" | "aborted" | "open";
    readonly workspaceId: string;
  }) => Effect.Effect<void, PlatformStoreError>;
  readonly getAdAccountSafety: (
    workspaceId: string,
    adAccountId: string,
  ) => Effect.Effect<Option.Option<AdAccountSafetyDto>, PlatformStoreError>;
  readonly getAdChangeSheet: (
    workspaceId: string,
    changeSheetId: string,
  ) => Effect.Effect<Option.Option<AdChangeSheetDto>, PlatformStoreError>;
  readonly getBackfillJob: (input: {
    readonly accountRefId: string;
    readonly scope: AnalyticsSnapshotScope;
    readonly workspaceId: string;
  }) => Effect.Effect<Option.Option<BackfillJobRecord>, PlatformStoreError>;
  readonly getConnectSession: (
    workspaceId: string,
    sessionId: string,
  ) => Effect.Effect<Option.Option<ConnectSessionRecord>, PlatformStoreError>;
  readonly getProfile: (
    workspaceId: string,
    profileId: string,
  ) => Effect.Effect<Option.Option<ProfileRecord>, PlatformStoreError>;
  readonly getProfileByExternalId: (
    workspaceId: string,
    externalId: string,
  ) => Effect.Effect<Option.Option<ProfileRecord>, PlatformStoreError>;
  readonly getUploadSession: (
    workspaceId: string,
    mediaId: string,
  ) => Effect.Effect<Option.Option<UploadSessionRecord>, PlatformStoreError>;
  readonly getWebhookDlqEntry: (
    workspaceId: string,
    endpointId: string,
    deliveryId: string,
  ) => Effect.Effect<Option.Option<WebhookDlqRecord>, PlatformStoreError>;
  readonly listAnalyticsSnapshots: (input: {
    readonly adAccountId?: string;
    readonly connectionId?: string;
    readonly cursor?: number;
    readonly limit: number;
    readonly platformOrNetwork?: string;
    readonly profileId?: string;
    readonly scope: AnalyticsSnapshotScope;
    readonly workspaceId: string;
  }) => Effect.Effect<
    { readonly items: readonly AnalyticsSnapshotRecord[]; readonly nextCursor: string | null },
    PlatformStoreError
  >;
  readonly listProfiles: (input: {
    readonly cursor?: string;
    readonly externalId?: string;
    readonly limit: number;
    readonly workspaceId: string;
  }) => Effect.Effect<
    { readonly items: readonly ProfileRecord[]; readonly nextCursor: string | null },
    PlatformStoreError
  >;
  readonly listWebhookDlq: (
    workspaceId: string,
    endpointId?: string,
  ) => Effect.Effect<readonly WebhookDlqRecord[], PlatformStoreError>;
  readonly markWebhookDlqReplayed: (
    workspaceId: string,
    deliveryId: string,
  ) => Effect.Effect<void, PlatformStoreError>;
  readonly pruneExpiredConnectSessions: (
    nowMs: number,
  ) => Effect.Effect<number, PlatformStoreError>;
  readonly pruneExpiredIdempotencyKeys: (
    nowMs: number,
  ) => Effect.Effect<number, PlatformStoreError>;
  readonly quarantineWebhookDelivery: (input: {
    readonly attempts: number;
    readonly deliveryId: string;
    readonly endpointId: string;
    readonly endpointUrl: string;
    readonly eventId: string;
    readonly eventType: string;
    readonly lastError: string;
    readonly lastStatusCode: number | null;
    readonly payloadJson: string;
    readonly workspaceId: string;
  }) => Effect.Effect<WebhookDlqRecord, PlatformStoreError>;
  readonly readAnalyticsDelta: (input: {
    readonly adAccountId?: string;
    readonly connectionId?: string;
    readonly includePaidAds: boolean;
    readonly limit: number;
    readonly profileId?: string;
    readonly sinceSeq: number;
    readonly workspaceId: string;
  }) => Effect.Effect<
    {
      readonly hasMore: boolean;
      readonly items: readonly AnalyticsSnapshotRecord[];
      readonly nextSeq: number;
    },
    PlatformStoreError
  >;
  readonly recordAnalyticsSnapshot: (input: {
    readonly adAccountId?: string | null;
    readonly connectionId?: string | null;
    readonly entityKey: string;
    readonly payloadJson: string;
    readonly platformOrNetwork: string;
    readonly profileId?: string | null;
    readonly scope: AnalyticsSnapshotScope;
    readonly syncedAt: string;
    readonly workspaceId: string;
  }) => Effect.Effect<AnalyticsSnapshotRecord, PlatformStoreError>;
  readonly rejectAdChangeSheet: (input: {
    readonly changeSheetId: string;
    readonly workspaceId: string;
  }) => Effect.Effect<TransitionAdChangeSheetResult, PlatformStoreError>;
  readonly releaseIdempotencyKey: (input: {
    readonly key: string;
    readonly method: string;
    readonly path: string;
    readonly workspaceId: string;
  }) => Effect.Effect<void, PlatformStoreError>;
  readonly releaseWebhookDlqReplayClaim: (
    workspaceId: string,
    endpointId: string,
    deliveryId: string,
    expectedReplayedAt: string,
  ) => Effect.Effect<void, PlatformStoreError>;
  readonly reserveIdempotencyKey: (input: {
    readonly key: string;
    readonly method: string;
    readonly path: string;
    readonly requestHash: string;
    readonly workspaceId: string;
  }) => Effect.Effect<IdempotencyLookupResult, PlatformStoreError>;
  readonly rollbackAdChangeSheet: (input: {
    readonly changeSheetId: string;
    readonly workspaceId: string;
  }) => Effect.Effect<TransitionAdChangeSheetResult, PlatformStoreError>;
  readonly storeIdempotencyResponse: (input: {
    readonly key: string;
    readonly method: string;
    readonly path: string;
    readonly requestHash: string;
    readonly responseJson: string;
    readonly statusCode: number;
    readonly workspaceId: string;
  }) => Effect.Effect<void, PlatformStoreError>;
  readonly upsertAdAccountSafety: (
    workspaceId: string,
    safety: AdAccountSafetyDto,
  ) => Effect.Effect<AdAccountSafetyDto, PlatformStoreError>;
  readonly upsertBackfillJob: (input: {
    readonly accountRefId: string;
    readonly estimatedReadyInSeconds?: number;
    readonly scope: AnalyticsSnapshotScope;
    readonly status: "pending" | "running" | "ready" | "failed";
    readonly workspaceId: string;
  }) => Effect.Effect<BackfillJobRecord, PlatformStoreError>;
  readonly upsertProfile: (input: {
    readonly displayName: string;
    readonly externalId: string;
    readonly metadata?: Readonly<Record<string, string>>;
    readonly timeZone?: string;
    readonly workspaceId: string;
  }) => Effect.Effect<
    { readonly created: boolean; readonly profile: ProfileRecord },
    PlatformStoreError
  >;
}

export class PlatformStore extends Context.Service<PlatformStore, PlatformStoreShape>()(
  "Peal/PlatformStore",
) {}

const StringRecordSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const StringArraySchema = Schema.fromJsonString(Schema.Array(Schema.String));
const CandidateArraySchema = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      displayName: Schema.String,
      externalAccountId: Schema.String,
      handle: Schema.String,
    }),
  ),
);

const encodeStringRecord = (value: Readonly<Record<string, string>>): string =>
  Option.getOrElse(Schema.encodeOption(StringRecordSchema)(value), () => "{}");

const encodeStringArray = (value: readonly string[]): string =>
  Option.getOrElse(Schema.encodeOption(StringArraySchema)([...value]), () => "[]");

const decodeMetadata = (raw: string): Readonly<Record<string, string>> => {
  const decoded = Schema.decodeOption(StringRecordSchema)(raw);

  return Option.isSome(decoded) ? decoded.value : {};
};

const decodeStringArray = (raw: string): readonly string[] => {
  const decoded = Schema.decodeOption(StringArraySchema)(raw);

  return Option.isSome(decoded) ? decoded.value : [];
};

const decodeCandidates = (raw: string): readonly ConnectSessionCandidate[] => {
  const decoded = Schema.decodeOption(CandidateArraySchema)(raw);

  return Option.isSome(decoded) ? decoded.value : [];
};

const isoNow = Effect.map(Clock.currentTimeMillis, (ms) =>
  DateTime.formatIso(DateTime.makeUnsafe(ms)),
);

const PgTimestamp = Schema.Union([Schema.Date, Schema.String]);
const toIsoString = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : value;

const ProfileRowSchema = Schema.Struct({
  created_at: PgTimestamp,
  display_name: Schema.String,
  external_id: Schema.String,
  id: Schema.String,
  metadata_json: Schema.String,
  time_zone: Schema.String,
  updated_at: PgTimestamp,
  workspace_id: Schema.String,
});

const UpsertedProfileRowSchema = Schema.Struct({
  created: Schema.Boolean,
  created_at: PgTimestamp,
  display_name: Schema.String,
  external_id: Schema.String,
  id: Schema.String,
  metadata_json: Schema.String,
  time_zone: Schema.String,
  updated_at: PgTimestamp,
  workspace_id: Schema.String,
});

const ConnectSessionRowSchema = Schema.Struct({
  candidates_json: Schema.String,
  connect_url: Schema.String,
  created_at: PgTimestamp,
  credentials_mode: Schema.Literals(["managed_oauth", "byo_credentials", "app_password"]),
  expires_at: PgTimestamp,
  headless: Schema.Boolean,
  id: Schema.String,
  platform: Schema.Literals([
    "linkedin",
    "x",
    "instagram",
    "facebook",
    "tiktok",
    "youtube",
    "threads",
    "bluesky",
  ]),
  profile_id: Schema.String,
  redirect_url: Schema.String,
  scopes_json: Schema.String,
  selected_json: Schema.String,
  status: Schema.Literals(["pending", "awaiting_selection", "completed", "failed", "expired"]),
  updated_at: PgTimestamp,
  workspace_id: Schema.String,
});

const IdempotencyRowSchema = Schema.Struct({
  expires_at: PgTimestamp,
  request_hash: Schema.String,
  response_json: Schema.String,
  state: Schema.Literals(["in_flight", "completed"]),
  status_code: Schema.Int,
});

const AnalyticsSnapshotRowSchema = Schema.Struct({
  ad_account_id: Schema.NullOr(Schema.String),
  connection_id: Schema.NullOr(Schema.String),
  delta_seq: Schema.Int,
  entity_key: Schema.String,
  payload_json: Schema.String,
  platform_or_network: Schema.String,
  profile_id: Schema.NullOr(Schema.String),
  scope: Schema.Literals(["organic_post", "organic_account", "paid_ad"]),
  synced_at: PgTimestamp,
  workspace_id: Schema.String,
});

const BackfillJobRowSchema = Schema.Struct({
  account_ref_id: Schema.String,
  estimated_ready_in_seconds: Schema.Int,
  id: Schema.String,
  scope: Schema.Literals(["organic_post", "organic_account", "paid_ad"]),
  status: Schema.Literals(["pending", "running", "ready", "failed"]),
  workspace_id: Schema.String,
});

const WebhookDlqRowSchema = Schema.Struct({
  attempts: Schema.Int,
  delivery_id: Schema.String,
  endpoint_id: Schema.String,
  endpoint_url: Schema.String,
  event_id: Schema.String,
  event_type: Schema.String,
  last_error: Schema.String,
  last_status_code: Schema.NullOr(Schema.Int),
  payload_json: Schema.String,
  quarantined_at: PgTimestamp,
  replayed_at: Schema.NullOr(PgTimestamp),
  workspace_id: Schema.String,
});

const UploadSessionRowSchema = Schema.Struct({
  media_id: Schema.String,
  object_key: Schema.String,
  public_url: Schema.String,
  status: Schema.Literals(["open", "completing", "completed", "aborting", "aborted"]),
  upload_id: Schema.NullOr(Schema.String),
  workspace_id: Schema.String,
});

const AdAccountSafetyRowSchema = Schema.Struct({
  ad_account_id: Schema.String,
  currency: Schema.String,
  daily_budget_cap_minor_units: Schema.Int,
  enable_writes: Schema.Boolean,
  learning_phase_warn_delta_pct: Schema.Int,
  max_24h_budget_delta_pct: Schema.Int,
  max_campaigns_created_per_24h: Schema.Int,
  monthly_spend_ceiling_minor_units: Schema.Int,
  status: Schema.Literals(["connectedReadOnly", "writesApproved"]),
  workspace_id: Schema.String,
});

const AdChangeSheetRowSchema = Schema.Struct({
  ad_account_id: Schema.String,
  approved_by: Schema.NullOr(Schema.String),
  budget_delta_pct: Schema.NullOr(Schema.Finite),
  created_at: PgTimestamp,
  currency: Schema.String,
  current_value: Schema.String,
  field: Schema.String,
  id: Schema.String,
  kind: Schema.Literals([
    "pauseCampaign",
    "resumeCampaign",
    "updateBudget",
    "createPausedCampaign",
    "boostOrganicPost",
    "addNegativeKeyword",
  ]),
  learning_phase_warning: Schema.Boolean,
  network: Schema.Literals(["meta", "google", "tiktok", "x"]),
  proposed_by: Schema.String,
  proposed_by_kind: Schema.Literals(["member", "agent"]),
  proposed_daily_budget_minor_units: Schema.NullOr(Schema.Int),
  proposed_value: Schema.String,
  rationale: Schema.String,
  status: Schema.Literals(["pendingApproval", "approved", "verified", "rejected", "rolledBack"]),
  target_ref: Schema.String,
  workspace_id: Schema.String,
});

const mapAnalyticsSnapshotRow = (
  row: typeof AnalyticsSnapshotRowSchema.Type,
): AnalyticsSnapshotRecord => ({
  adAccountId: row.ad_account_id,
  connectionId: row.connection_id,
  deltaSeq: row.delta_seq,
  entityKey: row.entity_key,
  payloadJson: row.payload_json,
  platformOrNetwork: row.platform_or_network,
  profileId: row.profile_id,
  scope: row.scope,
  syncedAt: toIsoString(row.synced_at),
  workspaceId: row.workspace_id,
});

const mapBackfillJobRow = (row: typeof BackfillJobRowSchema.Type): BackfillJobRecord => ({
  accountRefId: row.account_ref_id,
  estimatedReadyInSeconds: row.estimated_ready_in_seconds,
  id: row.id,
  scope: row.scope,
  status: row.status,
  workspaceId: row.workspace_id,
});

const mapWebhookDlqRow = (row: typeof WebhookDlqRowSchema.Type): WebhookDlqRecord => ({
  attempts: row.attempts,
  deliveryId: row.delivery_id,
  endpointId: row.endpoint_id,
  endpointUrl: row.endpoint_url,
  eventId: row.event_id,
  eventType: row.event_type,
  lastError: row.last_error,
  lastStatusCode: row.last_status_code,
  payloadJson: row.payload_json,
  quarantinedAt: toIsoString(row.quarantined_at),
  replayedAt: row.replayed_at !== null ? toIsoString(row.replayed_at) : null,
  workspaceId: row.workspace_id,
});

const mapProfileRow = (row: typeof ProfileRowSchema.Type): ProfileRecord => ({
  createdAt: toIsoString(row.created_at),
  displayName: row.display_name,
  externalId: row.external_id,
  id: row.id,
  metadata: decodeMetadata(row.metadata_json),
  timeZone: row.time_zone,
  updatedAt: toIsoString(row.updated_at),
  workspaceId: row.workspace_id,
});

const mapConnectSessionRow = (
  row: typeof ConnectSessionRowSchema.Type,
  nowMs: number,
): ConnectSessionRecord => {
  const expiresAt = toIsoString(row.expires_at);
  const expMs = DateTime.toEpochMillis(DateTime.makeUnsafe(expiresAt));
  const status: ConnectSessionStatus =
    (row.status === "pending" || row.status === "awaiting_selection") && nowMs > expMs
      ? "expired"
      : row.status;

  return {
    candidates: decodeCandidates(row.candidates_json),
    connectUrl: row.connect_url,
    createdAt: toIsoString(row.created_at),
    credentialsMode: row.credentials_mode,
    expiresAt,
    headless: row.headless,
    id: row.id,
    platform: row.platform,
    profileId: row.profile_id,
    redirectUrl: row.redirect_url,
    scopes: decodeStringArray(row.scopes_json),
    selectedAccountIds: decodeStringArray(row.selected_json),
    status,
    updatedAt: toIsoString(row.updated_at),
    workspaceId: row.workspace_id,
  };
};

const mapUploadSessionRow = (row: typeof UploadSessionRowSchema.Type): UploadSessionRecord => ({
  mediaId: row.media_id,
  objectKey: row.object_key,
  publicUrl: row.public_url,
  status: row.status,
  uploadId: row.upload_id ?? undefined,
  workspaceId: row.workspace_id,
});

const mapAdAccountSafetyRow = (row: typeof AdAccountSafetyRowSchema.Type): AdAccountSafetyDto => ({
  adAccountId: row.ad_account_id,
  currency: row.currency,
  dailyBudgetCapMinorUnits: row.daily_budget_cap_minor_units,
  enableWrites: row.enable_writes,
  learningPhaseWarnDeltaPct: row.learning_phase_warn_delta_pct,
  max24hBudgetDeltaPct: row.max_24h_budget_delta_pct,
  maxCampaignsCreatedPer24h: row.max_campaigns_created_per_24h,
  monthlySpendCeilingMinorUnits: row.monthly_spend_ceiling_minor_units,
  status: row.status,
});

const mapAdChangeSheetRow = (
  row: typeof AdChangeSheetRowSchema.Type,
): StoredAdChangeSheetRecord => ({
  proposedDailyBudgetMinorUnits: row.proposed_daily_budget_minor_units,
  sheet: {
    adAccountId: row.ad_account_id,
    approvedBy: row.approved_by,
    budgetDeltaPct: row.budget_delta_pct,
    createdAt: toIsoString(row.created_at),
    currency: row.currency,
    currentValue: row.current_value,
    field: row.field,
    id: row.id,
    kind: row.kind,
    learningPhaseWarning: row.learning_phase_warning,
    network: row.network,
    proposedBy: row.proposed_by,
    proposedByKind: row.proposed_by_kind,
    proposedValue: row.proposed_value,
    rationale: row.rationale,
    status: row.status,
    targetRef: row.target_ref,
  },
  workspaceId: row.workspace_id,
});

const evaluateChangeSheetSpendSafety = (
  safety: AdAccountSafetyDto | undefined,
  proposedDailyBudgetMinorUnits: number | null,
  currentMonthSpendMinorUnits: number,
  nowMs: number,
): "ok" | "read_only" | "spend_ceiling_exceeded" => {
  if (safety === undefined || !safety.enableWrites || safety.status !== "writesApproved") {
    return "read_only";
  }

  if (proposedDailyBudgetMinorUnits !== null) {
    const remainingDays = remainingDaysInUtcMonth(DateTime.makeUnsafe(nowMs));
    const exceeded = exceedsSpendCeiling(
      {
        currency: safety.currency,
        dailyBudgetCapCents: safety.dailyBudgetCapMinorUnits,
        learningPhaseWarnDeltaPct: safety.learningPhaseWarnDeltaPct,
        max24hBudgetDeltaPct: safety.max24hBudgetDeltaPct,
        maxCampaignsCreatedPer24h: safety.maxCampaignsCreatedPer24h,
        monthlySpendCeilingCents: safety.monthlySpendCeilingMinorUnits,
      },
      proposedDailyBudgetMinorUnits,
      currentMonthSpendMinorUnits,
      remainingDays,
    );
    if (exceeded) {
      return "spend_ceiling_exceeded";
    }
  }

  return "ok";
};

const mapError = (
  err: SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError,
): PlatformStoreError => new PlatformStoreError({ reason: String(err) });

const ensurePlatformTables = (sql: SqlClient): Effect.Effect<void, PlatformStoreError> =>
  Effect.gen(function* () {
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_profiles (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        time_zone TEXT NOT NULL DEFAULT 'UTC',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (workspace_id, external_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_connect_sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        credentials_mode TEXT NOT NULL DEFAULT 'managed_oauth',
        scopes_json TEXT NOT NULL DEFAULT '[]',
        redirect_url TEXT NOT NULL,
        headless BOOLEAN NOT NULL DEFAULT false,
        status TEXT NOT NULL DEFAULT 'pending',
        candidates_json TEXT NOT NULL DEFAULT '[]',
        selected_json TEXT NOT NULL DEFAULT '[]',
        connect_url TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_idempotency_keys (
        workspace_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'completed',
        status_code INTEGER NOT NULL,
        response_json TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, idempotency_key, method, path)
      )
    `;
    yield* sql`
      ALTER TABLE peal_idempotency_keys
      ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'completed'
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_analytics_snapshots (
        delta_seq SERIAL PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        profile_id TEXT,
        connection_id TEXT,
        ad_account_id TEXT,
        platform_or_network TEXT NOT NULL,
        entity_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_backfill_jobs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        account_ref_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        estimated_ready_in_seconds INTEGER NOT NULL DEFAULT 45,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (workspace_id, scope, account_ref_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_webhook_dlq (
        delivery_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        endpoint_id TEXT NOT NULL,
        endpoint_url TEXT NOT NULL,
        event_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        last_status_code INTEGER,
        last_error TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 1,
        quarantined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        replayed_at TIMESTAMPTZ
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_upload_sessions (
        media_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        object_key TEXT NOT NULL,
        public_url TEXT NOT NULL,
        upload_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_ad_account_safety (
        workspace_id TEXT NOT NULL,
        ad_account_id TEXT NOT NULL,
        currency TEXT NOT NULL,
        enable_writes BOOLEAN NOT NULL DEFAULT false,
        status TEXT NOT NULL DEFAULT 'connectedReadOnly',
        daily_budget_cap_minor_units INTEGER NOT NULL,
        monthly_spend_ceiling_minor_units INTEGER NOT NULL,
        learning_phase_warn_delta_pct INTEGER NOT NULL DEFAULT 20,
        max_24h_budget_delta_pct INTEGER NOT NULL DEFAULT 50,
        max_campaigns_created_per_24h INTEGER NOT NULL DEFAULT 10,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (workspace_id, ad_account_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS peal_ad_change_sheets (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        ad_account_id TEXT NOT NULL,
        network TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_ref TEXT NOT NULL,
        field TEXT NOT NULL,
        current_value TEXT NOT NULL,
        proposed_value TEXT NOT NULL,
        currency TEXT NOT NULL,
        proposed_daily_budget_minor_units INTEGER,
        budget_delta_pct DOUBLE PRECISION,
        learning_phase_warning BOOLEAN NOT NULL DEFAULT false,
        rationale TEXT NOT NULL,
        proposed_by TEXT NOT NULL,
        proposed_by_kind TEXT NOT NULL,
        approved_by TEXT,
        status TEXT NOT NULL DEFAULT 'pendingApproval',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_profiles_ws ON peal_profiles (workspace_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_connect_sessions_ws ON peal_connect_sessions (workspace_id, profile_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_connect_sessions_expires ON peal_connect_sessions (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_idempotency_keys_expires ON peal_idempotency_keys (expires_at)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_analytics_delta ON peal_analytics_snapshots (workspace_id, delta_seq)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_webhook_dlq_ws ON peal_webhook_dlq (workspace_id, endpoint_id)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_upload_sessions_ws ON peal_upload_sessions (workspace_id, status)`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_peal_ad_change_sheets_ws ON peal_ad_change_sheets (workspace_id, ad_account_id)`;
  }).pipe(Effect.mapError(mapError));

interface MemoryIdempotencyEntry {
  readonly expiresAtMs: number;
  readonly requestHash: string;
  readonly responseJson: string;
  readonly state: "in_flight" | "completed";
  readonly statusCode: number;
}

/**
 * Creates an in-memory `PlatformStoreShape` with atomic `Ref.modify` transitions.
 */
export const makeMemoryPlatformStore: Effect.Effect<PlatformStoreShape> = Effect.gen(function* () {
  const profilesRef = yield* Ref.make<ReadonlyMap<string, ProfileRecord>>(new Map());
  const sessionsRef = yield* Ref.make<ReadonlyMap<string, ConnectSessionRecord>>(new Map());
  const idempotencyRef = yield* Ref.make<ReadonlyMap<string, MemoryIdempotencyEntry>>(new Map());
  const snapshotsRef = yield* Ref.make<readonly AnalyticsSnapshotRecord[]>([]);
  const seqRef = yield* Ref.make(0);
  const backfillsRef = yield* Ref.make<ReadonlyMap<string, BackfillJobRecord>>(new Map());
  const dlqRef = yield* Ref.make<ReadonlyMap<string, WebhookDlqRecord>>(new Map());
  const uploadSessionsRef = yield* Ref.make<ReadonlyMap<string, UploadSessionRecord>>(new Map());
  const adSafetyRef = yield* Ref.make<ReadonlyMap<string, AdAccountSafetyDto>>(new Map());
  const adChangeSheetsRef = yield* Ref.make<ReadonlyMap<string, StoredAdChangeSheetRecord>>(
    new Map(),
  );

  const upsertProfile: PlatformStoreShape["upsertProfile"] = Effect.fn(function* (input) {
    const now = yield* isoNow;
    const candidateId = `prf_${randomTokenHex(10)}`;

    return yield* Ref.modify<
      ReadonlyMap<string, ProfileRecord>,
      { readonly created: boolean; readonly profile: ProfileRecord }
    >(profilesRef, (current) => {
      let existing: ProfileRecord | undefined;
      for (const candidate of current.values()) {
        if (
          candidate.workspaceId === input.workspaceId &&
          candidate.externalId === input.externalId
        ) {
          existing = candidate;
          break;
        }
      }

      if (existing !== undefined) {
        const updated: ProfileRecord = {
          ...existing,
          displayName: input.displayName,
          metadata: input.metadata ?? existing.metadata,
          timeZone: input.timeZone ?? existing.timeZone,
          updatedAt: now,
        };
        const next = new Map(current);
        next.set(updated.id, updated);

        return [{ created: false, profile: updated }, next] as const;
      }

      const profile: ProfileRecord = {
        createdAt: now,
        displayName: input.displayName,
        externalId: input.externalId,
        id: candidateId,
        metadata: input.metadata ?? {},
        timeZone: input.timeZone ?? "UTC",
        updatedAt: now,
        workspaceId: input.workspaceId,
      };
      const next = new Map(current);
      next.set(profile.id, profile);

      return [{ created: true, profile }, next] as const;
    });
  });

  const getProfile: PlatformStoreShape["getProfile"] = Effect.fn(
    function* (workspaceId, profileId) {
      const profiles = yield* Ref.get(profilesRef);
      const found = profiles.get(profileId);

      return found !== undefined && found.workspaceId === workspaceId
        ? Option.some(found)
        : Option.none();
    },
  );

  const getProfileByExternalId: PlatformStoreShape["getProfileByExternalId"] = Effect.fn(
    function* (workspaceId, externalId) {
      const profiles = yield* Ref.get(profilesRef);
      for (const candidate of profiles.values()) {
        if (candidate.workspaceId === workspaceId && candidate.externalId === externalId) {
          return Option.some(candidate);
        }
      }

      return Option.none();
    },
  );

  const listProfiles: PlatformStoreShape["listProfiles"] = Effect.fn(function* (input) {
    const profiles = yield* Ref.get(profilesRef);
    const matching: ProfileRecord[] = [];

    for (const candidate of profiles.values()) {
      if (candidate.workspaceId !== input.workspaceId) {
        continue;
      }
      if (input.externalId !== undefined && candidate.externalId !== input.externalId) {
        continue;
      }
      matching.push(candidate);
    }

    matching.sort((a, b) => a.id.localeCompare(b.id));
    const cursor = input.cursor;
    const offset = cursor !== undefined ? matching.findIndex((p) => p.id > cursor) : 0;
    const start = offset < 0 ? matching.length : offset;
    const page = matching.slice(start, start + input.limit);
    const hasMore = start + page.length < matching.length;
    const last = page[page.length - 1];

    return {
      items: page,
      nextCursor: hasMore && last !== undefined ? last.id : null,
    };
  });

  const createConnectSession: PlatformStoreShape["createConnectSession"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs + input.ttlSeconds * 1000));
      const record: ConnectSessionRecord = {
        candidates: [],
        connectUrl: input.connectUrl,
        createdAt: now,
        credentialsMode: input.credentialsMode,
        expiresAt,
        headless: input.headless,
        id: input.id,
        platform: input.platform,
        profileId: input.profileId,
        redirectUrl: input.redirectUrl,
        scopes: [...input.scopes],
        selectedAccountIds: [],
        status: "pending",
        updatedAt: now,
        workspaceId: input.workspaceId,
      };

      yield* Ref.update(sessionsRef, (current) => {
        const next = new Map(current);
        next.set(record.id, record);
        return next;
      });

      return record;
    },
  );

  const getConnectSession: PlatformStoreShape["getConnectSession"] = Effect.fn(
    function* (workspaceId, sessionId) {
      const sessions = yield* Ref.get(sessionsRef);
      const found = sessions.get(sessionId);
      if (found === undefined || found.workspaceId !== workspaceId) {
        return Option.none();
      }

      const nowMs = yield* Clock.currentTimeMillis;
      const expMs = DateTime.toEpochMillis(DateTime.makeUnsafe(found.expiresAt));
      if ((found.status === "pending" || found.status === "awaiting_selection") && nowMs > expMs) {
        return Option.some({ ...found, status: "expired" as const });
      }

      return Option.some(found);
    },
  );

  const finalizeConnectSession: PlatformStoreShape["finalizeConnectSession"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

      return yield* Ref.modify<
        ReadonlyMap<string, ConnectSessionRecord>,
        FinalizeConnectSessionResult
      >(sessionsRef, (current) => {
        const found = current.get(input.sessionId);
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return [{ kind: "not_found" }, current];
        }

        if (found.status !== "pending" && found.status !== "awaiting_selection") {
          return [{ kind: "already_finalized", status: found.status }, current];
        }

        const expMs = DateTime.toEpochMillis(DateTime.makeUnsafe(found.expiresAt));
        if (nowMs > expMs) {
          const expired: ConnectSessionRecord = {
            ...found,
            status: "expired",
            updatedAt: now,
          };
          const next = new Map(current);
          next.set(expired.id, expired);

          return [{ kind: "expired" }, next];
        }

        const updated: ConnectSessionRecord = {
          ...found,
          selectedAccountIds: [...input.selectedAccountIds],
          status: "completed",
          updatedAt: now,
        };
        const next = new Map(current);
        next.set(updated.id, updated);

        return [{ kind: "completed", session: updated }, next];
      });
    },
  );

  const checkIdempotencyKey: PlatformStoreShape["checkIdempotencyKey"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const mapKey = `${input.workspaceId}:${input.method}:${input.path}:${input.key}`;
      const cache = yield* Ref.get(idempotencyRef);
      const entry = cache.get(mapKey);

      if (entry === undefined || nowMs > entry.expiresAtMs) {
        return { kind: "fresh" as const };
      }

      if (entry.requestHash !== input.requestHash) {
        return { kind: "conflict" as const };
      }

      if (entry.state === "in_flight") {
        return { kind: "in_flight" as const };
      }

      return {
        kind: "replay" as const,
        responseJson: entry.responseJson,
        statusCode: entry.statusCode,
      };
    },
  );

  const reserveIdempotencyKey: PlatformStoreShape["reserveIdempotencyKey"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const mapKey = `${input.workspaceId}:${input.method}:${input.path}:${input.key}`;

      return yield* Ref.modify<
        ReadonlyMap<string, MemoryIdempotencyEntry>,
        IdempotencyLookupResult
      >(idempotencyRef, (current) => {
        const entry = current.get(mapKey);
        if (entry !== undefined && nowMs <= entry.expiresAtMs) {
          if (entry.requestHash !== input.requestHash) {
            return [{ kind: "conflict" }, current];
          }
          if (entry.state === "in_flight") {
            return [{ kind: "in_flight" }, current];
          }

          return [
            { kind: "replay", responseJson: entry.responseJson, statusCode: entry.statusCode },
            current,
          ];
        }

        const next = new Map(current);
        next.set(mapKey, {
          expiresAtMs: nowMs + 86_400_000,
          requestHash: input.requestHash,
          responseJson: "",
          state: "in_flight",
          statusCode: 0,
        });

        return [{ kind: "reserved" }, next];
      });
    },
  );

  const releaseIdempotencyKey: PlatformStoreShape["releaseIdempotencyKey"] = Effect.fn(
    function* (input) {
      const mapKey = `${input.workspaceId}:${input.method}:${input.path}:${input.key}`;
      yield* Ref.update(idempotencyRef, (current) => {
        const entry = current.get(mapKey);
        if (entry === undefined || entry.state !== "in_flight") {
          return current;
        }
        const next = new Map(current);
        next.delete(mapKey);
        return next;
      });
    },
  );

  const storeIdempotencyResponse: PlatformStoreShape["storeIdempotencyResponse"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const mapKey = `${input.workspaceId}:${input.method}:${input.path}:${input.key}`;
      yield* Ref.update(idempotencyRef, (current) => {
        const next = new Map(current);
        next.set(mapKey, {
          expiresAtMs: nowMs + 86_400_000,
          requestHash: input.requestHash,
          responseJson: input.responseJson,
          state: "completed",
          statusCode: input.statusCode,
        });

        return next;
      });
    },
  );

  const recordAnalyticsSnapshot: PlatformStoreShape["recordAnalyticsSnapshot"] = Effect.fn(
    function* (input) {
      const nextSeq = yield* Ref.updateAndGet(seqRef, (n) => n + 1);
      const record: AnalyticsSnapshotRecord = {
        adAccountId: input.adAccountId ?? null,
        connectionId: input.connectionId ?? null,
        deltaSeq: nextSeq,
        entityKey: input.entityKey,
        payloadJson: input.payloadJson,
        platformOrNetwork: input.platformOrNetwork,
        profileId: input.profileId ?? null,
        scope: input.scope,
        syncedAt: input.syncedAt,
        workspaceId: input.workspaceId,
      };
      yield* Ref.update(snapshotsRef, (rows) => [...rows, record]);

      return record;
    },
  );

  const listAnalyticsSnapshots: PlatformStoreShape["listAnalyticsSnapshots"] = Effect.fn(
    function* (input) {
      const all = yield* Ref.get(snapshotsRef);
      const matching = all.filter((row) => {
        if (row.workspaceId !== input.workspaceId || row.scope !== input.scope) {
          return false;
        }
        if (input.profileId !== undefined && row.profileId !== input.profileId) {
          return false;
        }
        if (input.connectionId !== undefined && row.connectionId !== input.connectionId) {
          return false;
        }
        if (input.adAccountId !== undefined && row.adAccountId !== input.adAccountId) {
          return false;
        }
        if (
          input.platformOrNetwork !== undefined &&
          row.platformOrNetwork !== input.platformOrNetwork
        ) {
          return false;
        }
        if (input.cursor !== undefined && row.deltaSeq <= input.cursor) {
          return false;
        }
        return true;
      });
      const page = matching.slice(0, input.limit);
      const hasMore = matching.length > page.length;
      const last = page[page.length - 1];

      return {
        items: page,
        nextCursor: hasMore && last !== undefined ? String(last.deltaSeq) : null,
      };
    },
  );

  const readAnalyticsDelta: PlatformStoreShape["readAnalyticsDelta"] = Effect.fn(function* (input) {
    const all = yield* Ref.get(snapshotsRef);
    const matching = all.filter((row) => {
      if (row.workspaceId !== input.workspaceId || row.deltaSeq <= input.sinceSeq) {
        return false;
      }
      if (!input.includePaidAds && row.scope === "paid_ad") {
        return false;
      }
      if (input.profileId !== undefined && row.profileId !== input.profileId) {
        return false;
      }
      if (input.connectionId !== undefined && row.connectionId !== input.connectionId) {
        return false;
      }
      if (input.adAccountId !== undefined && row.adAccountId !== input.adAccountId) {
        return false;
      }
      return true;
    });
    const page = matching.slice(0, input.limit);
    const hasMore = matching.length > page.length;
    const last = page[page.length - 1];

    return {
      hasMore,
      items: page,
      nextSeq: last !== undefined ? last.deltaSeq : input.sinceSeq,
    };
  });

  const getBackfillJob: PlatformStoreShape["getBackfillJob"] = Effect.fn(function* (input) {
    const jobs = yield* Ref.get(backfillsRef);
    const found = jobs.get(`${input.workspaceId}:${input.scope}:${input.accountRefId}`);

    return found !== undefined ? Option.some(found) : Option.none();
  });

  const upsertBackfillJob: PlatformStoreShape["upsertBackfillJob"] = Effect.fn(function* (input) {
    const key = `${input.workspaceId}:${input.scope}:${input.accountRefId}`;
    const candidateId = `bf_${randomTokenHex(8)}`;

    return yield* Ref.modify<ReadonlyMap<string, BackfillJobRecord>, BackfillJobRecord>(
      backfillsRef,
      (current) => {
        const existing = current.get(key);
        const record: BackfillJobRecord = {
          accountRefId: input.accountRefId,
          estimatedReadyInSeconds:
            input.estimatedReadyInSeconds ?? existing?.estimatedReadyInSeconds ?? 45,
          id: existing?.id ?? candidateId,
          scope: input.scope,
          status: input.status,
          workspaceId: input.workspaceId,
        };
        const next = new Map(current);
        next.set(key, record);
        return [record, next] as const;
      },
    );
  });

  const quarantineWebhookDelivery: PlatformStoreShape["quarantineWebhookDelivery"] = Effect.fn(
    function* (input) {
      const now = yield* isoNow;
      const record: WebhookDlqRecord = {
        attempts: input.attempts,
        deliveryId: input.deliveryId,
        endpointId: input.endpointId,
        endpointUrl: input.endpointUrl,
        eventId: input.eventId,
        eventType: input.eventType,
        lastError: input.lastError,
        lastStatusCode: input.lastStatusCode,
        payloadJson: input.payloadJson,
        quarantinedAt: now,
        replayedAt: null,
        workspaceId: input.workspaceId,
      };
      yield* Ref.update(dlqRef, (current) => {
        const next = new Map(current);
        next.set(record.deliveryId, record);
        return next;
      });

      return record;
    },
  );

  const getWebhookDlqEntry: PlatformStoreShape["getWebhookDlqEntry"] = Effect.fn(
    function* (workspaceId, endpointId, deliveryId) {
      const dlq = yield* Ref.get(dlqRef);
      const found = dlq.get(deliveryId);

      return found !== undefined &&
        found.workspaceId === workspaceId &&
        found.endpointId === endpointId
        ? Option.some(found)
        : Option.none();
    },
  );

  const listWebhookDlq: PlatformStoreShape["listWebhookDlq"] = Effect.fn(
    function* (workspaceId, endpointId) {
      const dlq = yield* Ref.get(dlqRef);
      const rows: WebhookDlqRecord[] = [];
      for (const entry of dlq.values()) {
        if (entry.workspaceId !== workspaceId) {
          continue;
        }
        if (endpointId !== undefined && entry.endpointId !== endpointId) {
          continue;
        }
        rows.push(entry);
      }

      return rows;
    },
  );

  const markWebhookDlqReplayed: PlatformStoreShape["markWebhookDlqReplayed"] = Effect.fn(
    function* (workspaceId, deliveryId) {
      const now = yield* isoNow;
      yield* Ref.update(dlqRef, (current) => {
        const existing = current.get(deliveryId);
        if (existing === undefined || existing.workspaceId !== workspaceId) {
          return current;
        }
        const next = new Map(current);
        next.set(deliveryId, { ...existing, replayedAt: now });
        return next;
      });
    },
  );

  const claimWebhookDlqForReplay: PlatformStoreShape["claimWebhookDlqForReplay"] = Effect.fn(
    function* (workspaceId, endpointId, deliveryId) {
      const now = yield* isoNow;

      return yield* Ref.modify<
        ReadonlyMap<string, WebhookDlqRecord>,
        | {
            readonly kind: "claimed";
            readonly entry: WebhookDlqRecord;
            readonly replayedAt: string;
          }
        | { readonly kind: "not_found" }
        | { readonly kind: "already_replayed"; readonly replayedAt: string }
      >(dlqRef, (current) => {
        const existing = current.get(deliveryId);
        if (
          existing === undefined ||
          existing.workspaceId !== workspaceId ||
          existing.endpointId !== endpointId
        ) {
          return [{ kind: "not_found" as const }, current] as const;
        }

        if (existing.replayedAt !== null) {
          return [
            { kind: "already_replayed" as const, replayedAt: existing.replayedAt },
            current,
          ] as const;
        }

        const updated: WebhookDlqRecord = { ...existing, replayedAt: now };
        const next = new Map(current);
        next.set(deliveryId, updated);

        return [{ kind: "claimed" as const, entry: updated, replayedAt: now }, next] as const;
      });
    },
  );

  const releaseWebhookDlqReplayClaim: PlatformStoreShape["releaseWebhookDlqReplayClaim"] =
    Effect.fn(function* (workspaceId, endpointId, deliveryId, expectedReplayedAt) {
      yield* Ref.update(dlqRef, (current) => {
        const existing = current.get(deliveryId);
        if (
          existing === undefined ||
          existing.workspaceId !== workspaceId ||
          existing.endpointId !== endpointId ||
          existing.replayedAt !== expectedReplayedAt
        ) {
          return current;
        }

        const next = new Map(current);
        next.set(deliveryId, { ...existing, replayedAt: null });

        return next;
      });
    });

  const createUploadSession: PlatformStoreShape["createUploadSession"] = Effect.fn(
    function* (record) {
      const created: UploadSessionRecord = { ...record, status: "open" };
      yield* Ref.update(uploadSessionsRef, (current) => {
        const next = new Map(current);
        next.set(created.mediaId, created);
        return next;
      });

      return created;
    },
  );

  const getUploadSession: PlatformStoreShape["getUploadSession"] = Effect.fn(
    function* (workspaceId, mediaId) {
      const sessions = yield* Ref.get(uploadSessionsRef);
      const found = sessions.get(mediaId);

      return found !== undefined && found.workspaceId === workspaceId
        ? Option.some(found)
        : Option.none();
    },
  );

  const claimUploadSessionTransition: PlatformStoreShape["claimUploadSessionTransition"] =
    Effect.fn(function* (input) {
      return yield* Ref.modify<ReadonlyMap<string, UploadSessionRecord>, ClaimUploadSessionResult>(
        uploadSessionsRef,
        (current) => {
          const found = current.get(input.mediaId);
          if (found === undefined || found.workspaceId !== input.workspaceId) {
            return [{ kind: "not_found" }, current];
          }
          if (found.status !== "open") {
            return [{ kind: "conflict", status: found.status }, current];
          }
          const updated: UploadSessionRecord = { ...found, status: input.targetStatus };
          const next = new Map(current);
          next.set(input.mediaId, updated);

          return [{ kind: "claimed", session: updated }, next];
        },
      );
    });

  const finalizeUploadSession: PlatformStoreShape["finalizeUploadSession"] = Effect.fn(
    function* (input) {
      yield* Ref.update(uploadSessionsRef, (current) => {
        const found = current.get(input.mediaId);
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return current;
        }
        const next = new Map(current);
        next.set(input.mediaId, { ...found, status: input.nextStatus });
        return next;
      });
    },
  );

  const upsertAdAccountSafety: PlatformStoreShape["upsertAdAccountSafety"] = Effect.fn(
    function* (workspaceId, safety) {
      yield* Ref.update(adSafetyRef, (current) => {
        const next = new Map(current);
        next.set(`${workspaceId}:${safety.adAccountId}`, safety);
        return next;
      });

      return safety;
    },
  );

  const getAdAccountSafety: PlatformStoreShape["getAdAccountSafety"] = Effect.fn(
    function* (workspaceId, adAccountId) {
      const map = yield* Ref.get(adSafetyRef);
      const found = map.get(`${workspaceId}:${adAccountId}`);

      return found !== undefined ? Option.some(found) : Option.none();
    },
  );

  const createAdChangeSheet: PlatformStoreShape["createAdChangeSheet"] = Effect.fn(
    function* (input) {
      yield* Ref.update(adChangeSheetsRef, (current) => {
        const next = new Map(current);
        next.set(input.sheet.id, {
          proposedDailyBudgetMinorUnits: input.proposedDailyBudgetMinorUnits,
          sheet: input.sheet,
          workspaceId: input.workspaceId,
        });
        return next;
      });

      return input.sheet;
    },
  );

  const getAdChangeSheet: PlatformStoreShape["getAdChangeSheet"] = Effect.fn(
    function* (workspaceId, changeSheetId) {
      const map = yield* Ref.get(adChangeSheetsRef);
      const found = map.get(changeSheetId);

      return found !== undefined && found.workspaceId === workspaceId
        ? Option.some(found.sheet)
        : Option.none();
    },
  );

  const approveAdChangeSheet: PlatformStoreShape["approveAdChangeSheet"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      const safetyMap = yield* Ref.get(adSafetyRef);

      return yield* Ref.modify<
        ReadonlyMap<string, StoredAdChangeSheetRecord>,
        ApproveAdChangeSheetResult
      >(adChangeSheetsRef, (current) => {
        const found = current.get(input.changeSheetId);
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return [{ kind: "not_found" }, current];
        }

        if (found.sheet.status !== "pendingApproval") {
          return [{ kind: "invalid_status", currentStatus: found.sheet.status }, current];
        }

        const safety = safetyMap.get(`${input.workspaceId}:${found.sheet.adAccountId}`);
        const safetyCheck = evaluateChangeSheetSpendSafety(
          safety,
          found.proposedDailyBudgetMinorUnits,
          input.currentMonthSpendMinorUnits ?? 0,
          nowMs,
        );
        if (safetyCheck === "read_only") {
          return [{ kind: "read_only" }, current];
        }
        if (safetyCheck === "spend_ceiling_exceeded") {
          return [{ kind: "spend_ceiling_exceeded" }, current];
        }

        const updatedSheet: AdChangeSheetDto = {
          ...found.sheet,
          approvedBy: input.approvedBy,
          status: "approved",
        };
        const next = new Map(current);
        next.set(input.changeSheetId, { ...found, sheet: updatedSheet });

        return [{ kind: "approved", sheet: updatedSheet }, next];
      });
    },
  );

  const rejectAdChangeSheet: PlatformStoreShape["rejectAdChangeSheet"] = Effect.fn(
    function* (input) {
      return yield* Ref.modify<
        ReadonlyMap<string, StoredAdChangeSheetRecord>,
        TransitionAdChangeSheetResult
      >(adChangeSheetsRef, (current) => {
        const found = current.get(input.changeSheetId);
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return [{ kind: "not_found" }, current];
        }

        if (found.sheet.status !== "pendingApproval") {
          return [{ kind: "invalid_status", currentStatus: found.sheet.status }, current];
        }

        const updatedSheet: AdChangeSheetDto = {
          ...found.sheet,
          status: "rejected",
        };
        const next = new Map(current);
        next.set(input.changeSheetId, { ...found, sheet: updatedSheet });

        return [{ kind: "updated", sheet: updatedSheet }, next];
      });
    },
  );

  const rollbackAdChangeSheet: PlatformStoreShape["rollbackAdChangeSheet"] = Effect.fn(
    function* (input) {
      return yield* Ref.modify<
        ReadonlyMap<string, StoredAdChangeSheetRecord>,
        TransitionAdChangeSheetResult
      >(adChangeSheetsRef, (current) => {
        const found = current.get(input.changeSheetId);
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return [{ kind: "not_found" }, current];
        }

        if (found.sheet.status !== "approved" && found.sheet.status !== "verified") {
          return [{ kind: "invalid_status", currentStatus: found.sheet.status }, current];
        }

        const updatedSheet: AdChangeSheetDto = {
          ...found.sheet,
          status: "rolledBack",
        };
        const next = new Map(current);
        next.set(input.changeSheetId, { ...found, sheet: updatedSheet });

        return [{ kind: "updated", sheet: updatedSheet }, next];
      });
    },
  );

  const pruneExpiredConnectSessions: PlatformStoreShape["pruneExpiredConnectSessions"] = Effect.fn(
    function* (nowMs) {
      return yield* Ref.modify<ReadonlyMap<string, ConnectSessionRecord>, number>(
        sessionsRef,
        (current) => {
          let deleted = 0;
          const next = new Map(current);

          for (const [id, session] of current) {
            const expMs = DateTime.toEpochMillis(DateTime.makeUnsafe(session.expiresAt));
            if (expMs <= nowMs) {
              next.delete(id);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? next : current];
        },
      );
    },
  );

  const pruneExpiredIdempotencyKeys: PlatformStoreShape["pruneExpiredIdempotencyKeys"] = Effect.fn(
    function* (nowMs) {
      return yield* Ref.modify<ReadonlyMap<string, MemoryIdempotencyEntry>, number>(
        idempotencyRef,
        (current) => {
          let deleted = 0;
          const next = new Map(current);

          for (const [mapKey, entry] of current) {
            if (entry.expiresAtMs <= nowMs) {
              next.delete(mapKey);
              deleted += 1;
            }
          }

          return [deleted, deleted > 0 ? next : current];
        },
      );
    },
  );

  return {
    approveAdChangeSheet,
    checkIdempotencyKey,
    claimUploadSessionTransition,
    claimWebhookDlqForReplay,
    createAdChangeSheet,
    createConnectSession,
    createUploadSession,
    finalizeConnectSession,
    finalizeUploadSession,
    getAdAccountSafety,
    getAdChangeSheet,
    getBackfillJob,
    getConnectSession,
    getProfile,
    getProfileByExternalId,
    getUploadSession,
    getWebhookDlqEntry,
    listAnalyticsSnapshots,
    listProfiles,
    listWebhookDlq,
    markWebhookDlqReplayed,
    pruneExpiredConnectSessions,
    pruneExpiredIdempotencyKeys,
    quarantineWebhookDelivery,
    readAnalyticsDelta,
    recordAnalyticsSnapshot,
    rejectAdChangeSheet,
    releaseIdempotencyKey,
    releaseWebhookDlqReplayClaim,
    reserveIdempotencyKey,
    rollbackAdChangeSheet,
    storeIdempotencyResponse,
    upsertAdAccountSafety,
    upsertBackfillJob,
    upsertProfile,
  };
});

export const PlatformStoreMemory: Layer.Layer<PlatformStore> = Layer.effect(
  PlatformStore,
  makeMemoryPlatformStore,
);

export const makePostgresPlatformStore = (
  sql: SqlClient,
): Effect.Effect<PlatformStoreShape, PlatformStoreError> =>
  Effect.gen(function* () {
    yield* ensurePlatformTables(sql);

    const pruneExpiredConnectSessionsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (nowIso) => sql`
        WITH deleted AS (
          DELETE FROM peal_connect_sessions
          WHERE id IN (
            SELECT id FROM peal_connect_sessions
            WHERE expires_at <= ${nowIso}::timestamptz
            LIMIT 5000
          )
          RETURNING id
        )
        SELECT count(*)::int AS deleted_count FROM deleted
      `,
    });

    const pruneExpiredIdempotencyKeysQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (nowIso) => sql`
        WITH deleted AS (
          DELETE FROM peal_idempotency_keys
          WHERE (workspace_id, idempotency_key, method, path) IN (
            SELECT workspace_id, idempotency_key, method, path
            FROM peal_idempotency_keys
            WHERE expires_at <= ${nowIso}::timestamptz
            LIMIT 5000
          )
          RETURNING idempotency_key
        )
        SELECT count(*)::int AS deleted_count FROM deleted
      `,
    });

    const findProfileById = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }),
      Result: ProfileRowSchema,
      execute: (req) => sql`
        SELECT id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
        FROM peal_profiles
        WHERE workspace_id = ${req.workspaceId} AND id = ${req.id}
      `,
    });

    const findProfileByExt = SqlSchema.findOneOption({
      Request: Schema.Struct({ externalId: Schema.String, workspaceId: Schema.String }),
      Result: ProfileRowSchema,
      execute: (req) => sql`
        SELECT id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
        FROM peal_profiles
        WHERE workspace_id = ${req.workspaceId} AND external_id = ${req.externalId}
      `,
    });

    const upsertProfileRow = SqlSchema.findOne({
      Request: Schema.Struct({
        displayName: Schema.String,
        externalId: Schema.String,
        hasMetadata: Schema.Boolean,
        hasTimeZone: Schema.Boolean,
        id: Schema.String,
        metadataJson: Schema.String,
        now: Schema.String,
        timeZone: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: UpsertedProfileRowSchema,
      execute: (req) => sql`
        INSERT INTO peal_profiles (
          id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
        ) VALUES (
          ${req.id}, ${req.workspaceId}, ${req.externalId}, ${req.displayName},
          ${req.timeZone}, ${req.metadataJson}, ${req.now}::timestamptz, ${req.now}::timestamptz
        )
        ON CONFLICT (workspace_id, external_id) DO UPDATE
        SET display_name = EXCLUDED.display_name,
            time_zone = CASE WHEN ${req.hasTimeZone} THEN EXCLUDED.time_zone ELSE peal_profiles.time_zone END,
            metadata_json = CASE WHEN ${req.hasMetadata} THEN EXCLUDED.metadata_json ELSE peal_profiles.metadata_json END,
            updated_at = EXCLUDED.updated_at
        RETURNING id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at,
                  (xmax = 0) AS created
      `,
    });

    const listProfileRows = SqlSchema.findAll({
      Request: Schema.Struct({
        cursor: Schema.String,
        externalId: Schema.NullOr(Schema.String),
        limitPlusOne: Schema.Int,
        workspaceId: Schema.String,
      }),
      Result: ProfileRowSchema,
      execute: (req) =>
        req.externalId !== null
          ? sql`
              SELECT id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
              FROM peal_profiles
              WHERE workspace_id = ${req.workspaceId} AND external_id = ${req.externalId} AND id > ${req.cursor}
              ORDER BY id ASC
              LIMIT ${req.limitPlusOne}
            `
          : sql`
              SELECT id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
              FROM peal_profiles
              WHERE workspace_id = ${req.workspaceId} AND id > ${req.cursor}
              ORDER BY id ASC
              LIMIT ${req.limitPlusOne}
            `,
    });

    const findSessionById = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }),
      Result: ConnectSessionRowSchema,
      execute: (req) => sql`
        SELECT id, workspace_id, profile_id, platform, credentials_mode, scopes_json, redirect_url,
               headless, status, candidates_json, selected_json, connect_url, expires_at, created_at, updated_at
        FROM peal_connect_sessions
        WHERE workspace_id = ${req.workspaceId} AND id = ${req.id}
      `,
    });

    const finalizeSessionRow = SqlSchema.findOneOption({
      Request: Schema.Struct({
        id: Schema.String,
        now: Schema.String,
        selectedJson: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: ConnectSessionRowSchema,
      execute: (req) => sql`
        UPDATE peal_connect_sessions
        SET status = 'completed',
            selected_json = ${req.selectedJson},
            updated_at = ${req.now}::timestamptz
        WHERE workspace_id = ${req.workspaceId}
          AND id = ${req.id}
          AND status IN ('pending', 'awaiting_selection')
          AND expires_at > ${req.now}::timestamptz
        RETURNING id, workspace_id, profile_id, platform, credentials_mode, scopes_json, redirect_url,
                  headless, status, candidates_json, selected_json, connect_url, expires_at, created_at, updated_at
      `,
    });

    const findIdempotency = SqlSchema.findOneOption({
      Request: Schema.Struct({
        key: Schema.String,
        method: Schema.String,
        path: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: IdempotencyRowSchema,
      execute: (req) => sql`
        SELECT request_hash, state, status_code, response_json, expires_at
        FROM peal_idempotency_keys
        WHERE workspace_id = ${req.workspaceId}
          AND idempotency_key = ${req.key}
          AND method = ${req.method}
          AND path = ${req.path}
      `,
    });

    const reserveIdempotencyRow = SqlSchema.findOneOption({
      Request: Schema.Struct({
        expiresAt: Schema.String,
        key: Schema.String,
        method: Schema.String,
        now: Schema.String,
        path: Schema.String,
        requestHash: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: Schema.Struct({ state: Schema.String }),
      execute: (req) => sql`
        INSERT INTO peal_idempotency_keys (
          workspace_id, idempotency_key, method, path, request_hash, state, status_code, response_json, expires_at
        ) VALUES (
          ${req.workspaceId}, ${req.key}, ${req.method}, ${req.path},
          ${req.requestHash}, 'in_flight', 0, '', ${req.expiresAt}::timestamptz
        )
        ON CONFLICT (workspace_id, idempotency_key, method, path) DO UPDATE
        SET request_hash = EXCLUDED.request_hash,
            state = 'in_flight',
            status_code = 0,
            response_json = '',
            expires_at = EXCLUDED.expires_at
        WHERE peal_idempotency_keys.expires_at <= ${req.now}::timestamptz
        RETURNING state
      `,
    });

    const findSnapshotRows = SqlSchema.findAll({
      Request: Schema.Struct({
        cursor: Schema.Int,
        limitPlusOne: Schema.Int,
        scope: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (req) => sql`
        SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
               platform_or_network, entity_key, payload_json, synced_at
        FROM peal_analytics_snapshots
        WHERE workspace_id = ${req.workspaceId} AND scope = ${req.scope} AND delta_seq > ${req.cursor}
        ORDER BY delta_seq ASC
        LIMIT ${req.limitPlusOne}
      `,
    });

    const findDeltaRows = SqlSchema.findAll({
      Request: Schema.Struct({
        includePaidAds: Schema.Boolean,
        limitPlusOne: Schema.Int,
        sinceSeq: Schema.Int,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (req) =>
        req.includePaidAds
          ? sql`
              SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
                     platform_or_network, entity_key, payload_json, synced_at
              FROM peal_analytics_snapshots
              WHERE workspace_id = ${req.workspaceId} AND delta_seq > ${req.sinceSeq}
              ORDER BY delta_seq ASC
              LIMIT ${req.limitPlusOne}
            `
          : sql`
              SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
                     platform_or_network, entity_key, payload_json, synced_at
              FROM peal_analytics_snapshots
              WHERE workspace_id = ${req.workspaceId} AND delta_seq > ${req.sinceSeq} AND scope <> 'paid_ad'
              ORDER BY delta_seq ASC
              LIMIT ${req.limitPlusOne}
            `,
    });

    const insertSnapshotRow = SqlSchema.findOne({
      Request: Schema.Struct({
        adAccountId: Schema.NullOr(Schema.String),
        connectionId: Schema.NullOr(Schema.String),
        entityKey: Schema.String,
        payloadJson: Schema.String,
        platformOrNetwork: Schema.String,
        profileId: Schema.NullOr(Schema.String),
        scope: Schema.String,
        syncedAt: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (req) => sql`
        INSERT INTO peal_analytics_snapshots (
          workspace_id, scope, profile_id, connection_id, ad_account_id,
          platform_or_network, entity_key, payload_json, synced_at
        ) VALUES (
          ${req.workspaceId}, ${req.scope}, ${req.profileId}, ${req.connectionId},
          ${req.adAccountId}, ${req.platformOrNetwork}, ${req.entityKey},
          ${req.payloadJson}, ${req.syncedAt}::timestamptz
        )
        RETURNING delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
                  platform_or_network, entity_key, payload_json, synced_at
      `,
    });

    const findBackfill = SqlSchema.findOneOption({
      Request: Schema.Struct({
        accountRefId: Schema.String,
        scope: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: BackfillJobRowSchema,
      execute: (req) => sql`
        SELECT id, workspace_id, scope, account_ref_id, status, estimated_ready_in_seconds
        FROM peal_backfill_jobs
        WHERE workspace_id = ${req.workspaceId} AND scope = ${req.scope} AND account_ref_id = ${req.accountRefId}
      `,
    });

    const findDlqOne = SqlSchema.findOneOption({
      Request: Schema.Struct({
        deliveryId: Schema.String,
        endpointId: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: WebhookDlqRowSchema,
      execute: (req) => sql`
        SELECT delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
               payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
        FROM peal_webhook_dlq
        WHERE workspace_id = ${req.workspaceId} AND endpoint_id = ${req.endpointId} AND delivery_id = ${req.deliveryId}
      `,
    });

    const claimDlqRow = SqlSchema.findOneOption({
      Request: Schema.Struct({
        deliveryId: Schema.String,
        endpointId: Schema.String,
        now: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: WebhookDlqRowSchema,
      execute: (req) => sql`
        UPDATE peal_webhook_dlq
        SET replayed_at = ${req.now}::timestamptz
        WHERE workspace_id = ${req.workspaceId}
          AND endpoint_id = ${req.endpointId}
          AND delivery_id = ${req.deliveryId}
          AND replayed_at IS NULL
        RETURNING delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
                  payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
      `,
    });

    const findDlqList = SqlSchema.findAll({
      Request: Schema.Struct({
        endpointId: Schema.NullOr(Schema.String),
        workspaceId: Schema.String,
      }),
      Result: WebhookDlqRowSchema,
      execute: (req) =>
        req.endpointId !== null
          ? sql`
              SELECT delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
                     payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
              FROM peal_webhook_dlq
              WHERE workspace_id = ${req.workspaceId} AND endpoint_id = ${req.endpointId}
              ORDER BY quarantined_at DESC
            `
          : sql`
              SELECT delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
                     payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
              FROM peal_webhook_dlq
              WHERE workspace_id = ${req.workspaceId}
              ORDER BY quarantined_at DESC
            `,
    });

    const findUploadSession = SqlSchema.findOneOption({
      Request: Schema.Struct({ mediaId: Schema.String, workspaceId: Schema.String }),
      Result: UploadSessionRowSchema,
      execute: (req) => sql`
        SELECT media_id, workspace_id, object_key, public_url, upload_id, status
        FROM peal_upload_sessions
        WHERE workspace_id = ${req.workspaceId} AND media_id = ${req.mediaId}
      `,
    });

    const claimUploadSessionRow = SqlSchema.findOneOption({
      Request: Schema.Struct({
        mediaId: Schema.String,
        now: Schema.String,
        targetStatus: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: UploadSessionRowSchema,
      execute: (req) => sql`
        UPDATE peal_upload_sessions
        SET status = ${req.targetStatus}, updated_at = ${req.now}::timestamptz
        WHERE workspace_id = ${req.workspaceId} AND media_id = ${req.mediaId} AND status = 'open'
        RETURNING media_id, workspace_id, object_key, public_url, upload_id, status
      `,
    });

    const findAdSafetyRow = SqlSchema.findOneOption({
      Request: Schema.Struct({ adAccountId: Schema.String, workspaceId: Schema.String }),
      Result: AdAccountSafetyRowSchema,
      execute: (req) => sql`
        SELECT workspace_id, ad_account_id, currency, enable_writes, status,
               daily_budget_cap_minor_units, monthly_spend_ceiling_minor_units,
               learning_phase_warn_delta_pct, max_24h_budget_delta_pct, max_campaigns_created_per_24h
        FROM peal_ad_account_safety
        WHERE workspace_id = ${req.workspaceId} AND ad_account_id = ${req.adAccountId}
      `,
    });

    const findAdChangeSheetRow = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }),
      Result: AdChangeSheetRowSchema,
      execute: (req) => sql`
        SELECT id, workspace_id, ad_account_id, network, kind, target_ref, field,
               current_value, proposed_value, currency, proposed_daily_budget_minor_units,
               budget_delta_pct, learning_phase_warning, rationale, proposed_by,
               proposed_by_kind, approved_by, status, created_at
        FROM peal_ad_change_sheets
        WHERE workspace_id = ${req.workspaceId} AND id = ${req.id}
      `,
    });

    const updateAdChangeSheetApproved = SqlSchema.findOneOption({
      Request: Schema.Struct({
        approvedBy: Schema.String,
        id: Schema.String,
        now: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AdChangeSheetRowSchema,
      execute: (req) => sql`
        UPDATE peal_ad_change_sheets
        SET status = 'approved', approved_by = ${req.approvedBy}, updated_at = ${req.now}::timestamptz
        WHERE workspace_id = ${req.workspaceId} AND id = ${req.id} AND status = 'pendingApproval'
        RETURNING id, workspace_id, ad_account_id, network, kind, target_ref, field,
                  current_value, proposed_value, currency, proposed_daily_budget_minor_units,
                  budget_delta_pct, learning_phase_warning, rationale, proposed_by,
                  proposed_by_kind, approved_by, status, created_at
      `,
    });

    const updateAdChangeSheetRejected = SqlSchema.findOneOption({
      Request: Schema.Struct({
        id: Schema.String,
        now: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AdChangeSheetRowSchema,
      execute: (req) => sql`
        UPDATE peal_ad_change_sheets
        SET status = 'rejected', updated_at = ${req.now}::timestamptz
        WHERE workspace_id = ${req.workspaceId} AND id = ${req.id} AND status = 'pendingApproval'
        RETURNING id, workspace_id, ad_account_id, network, kind, target_ref, field,
                  current_value, proposed_value, currency, proposed_daily_budget_minor_units,
                  budget_delta_pct, learning_phase_warning, rationale, proposed_by,
                  proposed_by_kind, approved_by, status, created_at
      `,
    });

    const updateAdChangeSheetRolledBack = SqlSchema.findOneOption({
      Request: Schema.Struct({
        id: Schema.String,
        now: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AdChangeSheetRowSchema,
      execute: (req) => sql`
        UPDATE peal_ad_change_sheets
        SET status = 'rolledBack', updated_at = ${req.now}::timestamptz
        WHERE workspace_id = ${req.workspaceId}
          AND id = ${req.id}
          AND status IN ('approved', 'verified')
        RETURNING id, workspace_id, ad_account_id, network, kind, target_ref, field,
                  current_value, proposed_value, currency, proposed_daily_budget_minor_units,
                  budget_delta_pct, learning_phase_warning, rationale, proposed_by,
                  proposed_by_kind, approved_by, status, created_at
      `,
    });

    return {
      approveAdChangeSheet: Effect.fn(function* (input) {
        const nowMs = yield* Clock.currentTimeMillis;
        const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const found = yield* findAdChangeSheetRow({
                id: input.changeSheetId,
                workspaceId: input.workspaceId,
              });
              if (Option.isNone(found)) {
                return { kind: "not_found" as const };
              }

              const stored = mapAdChangeSheetRow(found.value);
              if (stored.sheet.status !== "pendingApproval") {
                return {
                  currentStatus: stored.sheet.status,
                  kind: "invalid_status" as const,
                };
              }

              const safetyRow = yield* findAdSafetyRow({
                adAccountId: stored.sheet.adAccountId,
                workspaceId: input.workspaceId,
              });
              const safety = Option.isSome(safetyRow)
                ? mapAdAccountSafetyRow(safetyRow.value)
                : undefined;
              const safetyCheck = evaluateChangeSheetSpendSafety(
                safety,
                stored.proposedDailyBudgetMinorUnits,
                input.currentMonthSpendMinorUnits ?? 0,
                nowMs,
              );
              if (safetyCheck === "read_only") {
                return { kind: "read_only" as const };
              }
              if (safetyCheck === "spend_ceiling_exceeded") {
                return { kind: "spend_ceiling_exceeded" as const };
              }

              const updated = yield* updateAdChangeSheetApproved({
                approvedBy: input.approvedBy,
                id: input.changeSheetId,
                now,
                workspaceId: input.workspaceId,
              });
              if (Option.isNone(updated)) {
                const latest = yield* findAdChangeSheetRow({
                  id: input.changeSheetId,
                  workspaceId: input.workspaceId,
                });

                return Option.isSome(latest)
                  ? {
                      currentStatus: mapAdChangeSheetRow(latest.value).sheet.status,
                      kind: "invalid_status" as const,
                    }
                  : { kind: "not_found" as const };
              }

              return {
                kind: "approved" as const,
                sheet: mapAdChangeSheetRow(updated.value).sheet,
              };
            }),
          )
          .pipe(Effect.mapError(mapError));
      }),
      checkIdempotencyKey: Effect.fn(function* (input) {
        const nowMs = yield* Clock.currentTimeMillis;
        const found = yield* findIdempotency(input).pipe(Effect.mapError(mapError));
        if (Option.isNone(found)) {
          return { kind: "fresh" as const };
        }

        const expMs = DateTime.toEpochMillis(
          DateTime.makeUnsafe(toIsoString(found.value.expires_at)),
        );
        if (nowMs > expMs) {
          return { kind: "fresh" as const };
        }

        if (found.value.request_hash !== input.requestHash) {
          return { kind: "conflict" as const };
        }

        if (found.value.state === "in_flight") {
          return { kind: "in_flight" as const };
        }

        return {
          kind: "replay" as const,
          responseJson: found.value.response_json,
          statusCode: found.value.status_code,
        };
      }),
      claimUploadSessionTransition: Effect.fn(function* (input) {
        const now = yield* isoNow;
        const claimed = yield* claimUploadSessionRow({
          mediaId: input.mediaId,
          now,
          targetStatus: input.targetStatus,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isSome(claimed)) {
          return { kind: "claimed" as const, session: mapUploadSessionRow(claimed.value) };
        }

        const existing = yield* findUploadSession({
          mediaId: input.mediaId,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.isNone(existing)
          ? { kind: "not_found" as const }
          : { kind: "conflict" as const, status: existing.value.status };
      }),
      claimWebhookDlqForReplay: Effect.fn(function* (workspaceId, endpointId, deliveryId) {
        const now = yield* isoNow;
        const claimed = yield* claimDlqRow({
          deliveryId,
          endpointId,
          now,
          workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isSome(claimed)) {
          const entry = mapWebhookDlqRow(claimed.value);

          return {
            entry,
            kind: "claimed" as const,
            replayedAt: entry.replayedAt ?? now,
          };
        }

        const existing = yield* findDlqOne({ deliveryId, endpointId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );
        if (Option.isNone(existing)) {
          return { kind: "not_found" as const };
        }

        return {
          kind: "already_replayed" as const,
          replayedAt:
            existing.value.replayed_at !== null ? toIsoString(existing.value.replayed_at) : now,
        };
      }),
      createAdChangeSheet: Effect.fn(function* (input) {
        const now = yield* isoNow;
        const s = input.sheet;
        yield* sql`
          INSERT INTO peal_ad_change_sheets (
            id, workspace_id, ad_account_id, network, kind, target_ref, field,
            current_value, proposed_value, currency, proposed_daily_budget_minor_units,
            budget_delta_pct, learning_phase_warning, rationale, proposed_by,
            proposed_by_kind, approved_by, status, created_at, updated_at
          ) VALUES (
            ${s.id}, ${input.workspaceId}, ${s.adAccountId}, ${s.network}, ${s.kind},
            ${s.targetRef}, ${s.field}, ${s.currentValue}, ${s.proposedValue}, ${s.currency},
            ${input.proposedDailyBudgetMinorUnits}, ${s.budgetDeltaPct}, ${s.learningPhaseWarning},
            ${s.rationale}, ${s.proposedBy}, ${s.proposedByKind}, ${s.approvedBy}, ${s.status},
            ${s.createdAt}::timestamptz, ${now}::timestamptz
          )
        `.pipe(Effect.mapError(mapError));

        return s;
      }),
      createConnectSession: Effect.fn(function* (input) {
        const nowMs = yield* Clock.currentTimeMillis;
        const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs + input.ttlSeconds * 1000));
        yield* sql`
          INSERT INTO peal_connect_sessions (
            id, workspace_id, profile_id, platform, credentials_mode, scopes_json,
            redirect_url, headless, status, candidates_json, selected_json, connect_url,
            expires_at, created_at, updated_at
          ) VALUES (
            ${input.id}, ${input.workspaceId}, ${input.profileId}, ${input.platform},
            ${input.credentialsMode}, ${encodeStringArray(input.scopes)}, ${input.redirectUrl},
            ${input.headless}, 'pending', '[]', '[]', ${input.connectUrl},
            ${expiresAt}::timestamptz, ${now}::timestamptz, ${now}::timestamptz
          )
        `.pipe(Effect.mapError(mapError));

        return {
          candidates: [],
          connectUrl: input.connectUrl,
          createdAt: now,
          credentialsMode: input.credentialsMode,
          expiresAt,
          headless: input.headless,
          id: input.id,
          platform: input.platform,
          profileId: input.profileId,
          redirectUrl: input.redirectUrl,
          scopes: [...input.scopes],
          selectedAccountIds: [],
          status: "pending" as const,
          updatedAt: now,
          workspaceId: input.workspaceId,
        };
      }),
      createUploadSession: Effect.fn(function* (record) {
        const now = yield* isoNow;
        yield* sql`
          INSERT INTO peal_upload_sessions (
            media_id, workspace_id, object_key, public_url, upload_id, status, created_at, updated_at
          ) VALUES (
            ${record.mediaId}, ${record.workspaceId}, ${record.objectKey}, ${record.publicUrl},
            ${record.uploadId ?? null}, 'open', ${now}::timestamptz, ${now}::timestamptz
          )
        `.pipe(Effect.mapError(mapError));

        return { ...record, status: "open" as const };
      }),
      finalizeConnectSession: Effect.fn(function* (input) {
        const nowMs = yield* Clock.currentTimeMillis;
        const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const updated = yield* finalizeSessionRow({
          id: input.sessionId,
          now,
          selectedJson: encodeStringArray(input.selectedAccountIds),
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isSome(updated)) {
          return {
            kind: "completed" as const,
            session: mapConnectSessionRow(updated.value, nowMs),
          };
        }

        const existing = yield* findSessionById({
          id: input.sessionId,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isNone(existing)) {
          return { kind: "not_found" as const };
        }

        const mapped = mapConnectSessionRow(existing.value, nowMs);
        if (mapped.status === "expired") {
          return { kind: "expired" as const };
        }

        return { kind: "already_finalized" as const, status: mapped.status };
      }),
      finalizeUploadSession: Effect.fn(function* (input) {
        const now = yield* isoNow;
        yield* sql`
          UPDATE peal_upload_sessions
          SET status = ${input.nextStatus}, updated_at = ${now}::timestamptz
          WHERE workspace_id = ${input.workspaceId} AND media_id = ${input.mediaId}
        `.pipe(Effect.mapError(mapError));
      }),
      getAdAccountSafety: Effect.fn(function* (workspaceId, adAccountId) {
        const found = yield* findAdSafetyRow({ adAccountId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, mapAdAccountSafetyRow);
      }),
      getAdChangeSheet: Effect.fn(function* (workspaceId, changeSheetId) {
        const found = yield* findAdChangeSheetRow({ id: changeSheetId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, (row) => mapAdChangeSheetRow(row).sheet);
      }),
      getBackfillJob: Effect.fn(function* (input) {
        const found = yield* findBackfill(input).pipe(Effect.mapError(mapError));

        return Option.map(found, mapBackfillJobRow);
      }),
      getConnectSession: Effect.fn(function* (workspaceId, sessionId) {
        const nowMs = yield* Clock.currentTimeMillis;
        const found = yield* findSessionById({ id: sessionId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, (row) => mapConnectSessionRow(row, nowMs));
      }),
      getProfile: Effect.fn(function* (workspaceId, profileId) {
        const found = yield* findProfileById({ id: profileId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, mapProfileRow);
      }),
      getProfileByExternalId: Effect.fn(function* (workspaceId, externalId) {
        const found = yield* findProfileByExt({ externalId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, mapProfileRow);
      }),
      getUploadSession: Effect.fn(function* (workspaceId, mediaId) {
        const found = yield* findUploadSession({ mediaId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, mapUploadSessionRow);
      }),
      getWebhookDlqEntry: Effect.fn(function* (workspaceId, endpointId, deliveryId) {
        const found = yield* findDlqOne({ deliveryId, endpointId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, mapWebhookDlqRow);
      }),
      listAnalyticsSnapshots: Effect.fn(function* (input) {
        const rows = yield* findSnapshotRows({
          cursor: input.cursor ?? 0,
          limitPlusOne: Math.max(input.limit * 3, input.limit + 1),
          scope: input.scope,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));
        const filtered: AnalyticsSnapshotRecord[] = [];
        for (const rawRow of rows) {
          const row = mapAnalyticsSnapshotRow(rawRow);
          if (
            (input.profileId === undefined || row.profileId === input.profileId) &&
            (input.connectionId === undefined || row.connectionId === input.connectionId) &&
            (input.adAccountId === undefined || row.adAccountId === input.adAccountId) &&
            (input.platformOrNetwork === undefined ||
              row.platformOrNetwork === input.platformOrNetwork)
          ) {
            filtered.push(row);
          }
        }
        const page = filtered.slice(0, input.limit);
        const hasMore = filtered.length > page.length;
        const last = page[page.length - 1];

        return {
          items: page,
          nextCursor: hasMore && last !== undefined ? String(last.deltaSeq) : null,
        };
      }),
      listProfiles: Effect.fn(function* (input) {
        const rows = yield* listProfileRows({
          cursor: input.cursor ?? "",
          externalId: input.externalId ?? null,
          limitPlusOne: input.limit + 1,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        const hasMore = rows.length > input.limit;
        const page = hasMore ? rows.slice(0, input.limit) : rows;
        const mapped = page.map(mapProfileRow);
        const last = mapped[mapped.length - 1];

        return {
          items: mapped,
          nextCursor: hasMore && last !== undefined ? last.id : null,
        };
      }),
      listWebhookDlq: Effect.fn(function* (workspaceId, endpointId) {
        const rows = yield* findDlqList({
          endpointId: endpointId ?? null,
          workspaceId,
        }).pipe(Effect.mapError(mapError));

        return rows.map(mapWebhookDlqRow);
      }),
      markWebhookDlqReplayed: Effect.fn(function* (workspaceId, deliveryId) {
        const now = yield* isoNow;
        yield* sql`
          UPDATE peal_webhook_dlq
          SET replayed_at = ${now}::timestamptz
          WHERE workspace_id = ${workspaceId} AND delivery_id = ${deliveryId}
        `.pipe(Effect.mapError(mapError));
      }),
      pruneExpiredConnectSessions: Effect.fn(function* (nowMs) {
        const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const row = yield* pruneExpiredConnectSessionsQuery(nowIso).pipe(Effect.mapError(mapError));

        return Option.isSome(row) ? row.value.deleted_count : 0;
      }),
      pruneExpiredIdempotencyKeys: Effect.fn(function* (nowMs) {
        const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const row = yield* pruneExpiredIdempotencyKeysQuery(nowIso).pipe(Effect.mapError(mapError));

        return Option.isSome(row) ? row.value.deleted_count : 0;
      }),
      quarantineWebhookDelivery: Effect.fn(function* (input) {
        const now = yield* isoNow;
        yield* sql`
          INSERT INTO peal_webhook_dlq (
            delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
            payload_json, last_status_code, last_error, attempts, quarantined_at
          ) VALUES (
            ${input.deliveryId}, ${input.workspaceId}, ${input.endpointId}, ${input.endpointUrl},
            ${input.eventId}, ${input.eventType}, ${input.payloadJson}, ${input.lastStatusCode},
            ${input.lastError}, ${input.attempts}, ${now}::timestamptz
          )
          ON CONFLICT (delivery_id) DO UPDATE
          SET last_status_code = EXCLUDED.last_status_code,
              last_error = EXCLUDED.last_error,
              attempts = EXCLUDED.attempts,
              quarantined_at = EXCLUDED.quarantined_at,
              replayed_at = NULL
        `.pipe(Effect.mapError(mapError));

        return {
          attempts: input.attempts,
          deliveryId: input.deliveryId,
          endpointId: input.endpointId,
          endpointUrl: input.endpointUrl,
          eventId: input.eventId,
          eventType: input.eventType,
          lastError: input.lastError,
          lastStatusCode: input.lastStatusCode,
          payloadJson: input.payloadJson,
          quarantinedAt: now,
          replayedAt: null,
          workspaceId: input.workspaceId,
        };
      }),
      readAnalyticsDelta: Effect.fn(function* (input) {
        const rows = yield* findDeltaRows({
          includePaidAds: input.includePaidAds,
          limitPlusOne: Math.max(input.limit * 3, input.limit + 1),
          sinceSeq: input.sinceSeq,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));
        const filtered: AnalyticsSnapshotRecord[] = [];
        for (const rawRow of rows) {
          const row = mapAnalyticsSnapshotRow(rawRow);
          if (
            (input.profileId === undefined || row.profileId === input.profileId) &&
            (input.connectionId === undefined || row.connectionId === input.connectionId) &&
            (input.adAccountId === undefined || row.adAccountId === input.adAccountId)
          ) {
            filtered.push(row);
          }
        }
        const page = filtered.slice(0, input.limit);
        const hasMore = filtered.length > page.length;
        const last = page[page.length - 1];

        return {
          hasMore,
          items: page,
          nextSeq: last !== undefined ? last.deltaSeq : input.sinceSeq,
        };
      }),
      recordAnalyticsSnapshot: Effect.fn(function* (input) {
        const inserted = yield* insertSnapshotRow({
          adAccountId: input.adAccountId ?? null,
          connectionId: input.connectionId ?? null,
          entityKey: input.entityKey,
          payloadJson: input.payloadJson,
          platformOrNetwork: input.platformOrNetwork,
          profileId: input.profileId ?? null,
          scope: input.scope,
          syncedAt: input.syncedAt,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError((err) => new PlatformStoreError({ reason: String(err) })));

        return mapAnalyticsSnapshotRow(inserted);
      }),
      rejectAdChangeSheet: Effect.fn(function* (input) {
        const now = yield* isoNow;
        const updated = yield* updateAdChangeSheetRejected({
          id: input.changeSheetId,
          now,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isSome(updated)) {
          return { kind: "updated" as const, sheet: mapAdChangeSheetRow(updated.value).sheet };
        }

        const existing = yield* findAdChangeSheetRow({
          id: input.changeSheetId,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.isNone(existing)
          ? { kind: "not_found" as const }
          : {
              currentStatus: mapAdChangeSheetRow(existing.value).sheet.status,
              kind: "invalid_status" as const,
            };
      }),
      releaseIdempotencyKey: Effect.fn(function* (input) {
        yield* sql`
          DELETE FROM peal_idempotency_keys
          WHERE workspace_id = ${input.workspaceId}
            AND idempotency_key = ${input.key}
            AND method = ${input.method}
            AND path = ${input.path}
            AND state = 'in_flight'
        `.pipe(Effect.mapError(mapError));
      }),
      releaseWebhookDlqReplayClaim: Effect.fn(
        function* (workspaceId, endpointId, deliveryId, expectedReplayedAt) {
          yield* sql`
            UPDATE peal_webhook_dlq
            SET replayed_at = NULL
            WHERE workspace_id = ${workspaceId}
              AND endpoint_id = ${endpointId}
              AND delivery_id = ${deliveryId}
              AND replayed_at = ${expectedReplayedAt}::timestamptz
          `.pipe(Effect.asVoid, Effect.mapError(mapError));
        },
      ),
      reserveIdempotencyKey: Effect.fn(function* (input) {
        const nowMs = yield* Clock.currentTimeMillis;
        const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs + 86_400_000));
        const reserved = yield* reserveIdempotencyRow({
          expiresAt,
          key: input.key,
          method: input.method,
          now,
          path: input.path,
          requestHash: input.requestHash,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isSome(reserved)) {
          return { kind: "reserved" as const };
        }

        const existing = yield* findIdempotency(input).pipe(Effect.mapError(mapError));
        if (Option.isNone(existing)) {
          return { kind: "in_flight" as const };
        }

        if (existing.value.request_hash !== input.requestHash) {
          return { kind: "conflict" as const };
        }

        if (existing.value.state === "in_flight") {
          return { kind: "in_flight" as const };
        }

        return {
          kind: "replay" as const,
          responseJson: existing.value.response_json,
          statusCode: existing.value.status_code,
        };
      }),
      rollbackAdChangeSheet: Effect.fn(function* (input) {
        const now = yield* isoNow;
        const updated = yield* updateAdChangeSheetRolledBack({
          id: input.changeSheetId,
          now,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        if (Option.isSome(updated)) {
          return { kind: "updated" as const, sheet: mapAdChangeSheetRow(updated.value).sheet };
        }

        const existing = yield* findAdChangeSheetRow({
          id: input.changeSheetId,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.isNone(existing)
          ? { kind: "not_found" as const }
          : {
              currentStatus: mapAdChangeSheetRow(existing.value).sheet.status,
              kind: "invalid_status" as const,
            };
      }),
      storeIdempotencyResponse: Effect.fn(function* (input) {
        const nowMs = yield* Clock.currentTimeMillis;
        const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs + 86_400_000));
        yield* sql`
          INSERT INTO peal_idempotency_keys (
            workspace_id, idempotency_key, method, path, request_hash, state, status_code, response_json, expires_at
          ) VALUES (
            ${input.workspaceId}, ${input.key}, ${input.method}, ${input.path},
            ${input.requestHash}, 'completed', ${input.statusCode}, ${input.responseJson}, ${expiresAt}::timestamptz
          )
          ON CONFLICT (workspace_id, idempotency_key, method, path) DO UPDATE
          SET request_hash = EXCLUDED.request_hash,
              state = 'completed',
              status_code = EXCLUDED.status_code,
              response_json = EXCLUDED.response_json,
              expires_at = EXCLUDED.expires_at
        `.pipe(Effect.mapError(mapError));
      }),
      upsertAdAccountSafety: Effect.fn(function* (workspaceId, safety) {
        const now = yield* isoNow;
        yield* sql`
          INSERT INTO peal_ad_account_safety (
            workspace_id, ad_account_id, currency, enable_writes, status,
            daily_budget_cap_minor_units, monthly_spend_ceiling_minor_units,
            learning_phase_warn_delta_pct, max_24h_budget_delta_pct, max_campaigns_created_per_24h,
            updated_at
          ) VALUES (
            ${workspaceId}, ${safety.adAccountId}, ${safety.currency}, ${safety.enableWrites},
            ${safety.status}, ${safety.dailyBudgetCapMinorUnits}, ${safety.monthlySpendCeilingMinorUnits},
            ${safety.learningPhaseWarnDeltaPct}, ${safety.max24hBudgetDeltaPct},
            ${safety.maxCampaignsCreatedPer24h}, ${now}::timestamptz
          )
          ON CONFLICT (workspace_id, ad_account_id) DO UPDATE
          SET currency = EXCLUDED.currency,
              enable_writes = EXCLUDED.enable_writes,
              status = EXCLUDED.status,
              daily_budget_cap_minor_units = EXCLUDED.daily_budget_cap_minor_units,
              monthly_spend_ceiling_minor_units = EXCLUDED.monthly_spend_ceiling_minor_units,
              learning_phase_warn_delta_pct = EXCLUDED.learning_phase_warn_delta_pct,
              max_24h_budget_delta_pct = EXCLUDED.max_24h_budget_delta_pct,
              max_campaigns_created_per_24h = EXCLUDED.max_campaigns_created_per_24h,
              updated_at = EXCLUDED.updated_at
        `.pipe(Effect.mapError(mapError));

        return safety;
      }),
      upsertBackfillJob: Effect.fn(function* (input) {
        const now = yield* isoNow;
        const id = `bf_${randomTokenHex(8)}`;
        const est = input.estimatedReadyInSeconds ?? 45;
        yield* sql`
          INSERT INTO peal_backfill_jobs (
            id, workspace_id, scope, account_ref_id, status, estimated_ready_in_seconds, created_at, updated_at
          ) VALUES (
            ${id}, ${input.workspaceId}, ${input.scope}, ${input.accountRefId},
            ${input.status}, ${est}, ${now}::timestamptz, ${now}::timestamptz
          )
          ON CONFLICT (workspace_id, scope, account_ref_id) DO UPDATE
          SET status = EXCLUDED.status,
              estimated_ready_in_seconds = EXCLUDED.estimated_ready_in_seconds,
              updated_at = EXCLUDED.updated_at
        `.pipe(Effect.mapError(mapError));
        const fetched = yield* findBackfill({
          accountRefId: input.accountRefId,
          scope: input.scope,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.isSome(fetched)
          ? mapBackfillJobRow(fetched.value)
          : {
              accountRefId: input.accountRefId,
              estimatedReadyInSeconds: est,
              id,
              scope: input.scope,
              status: input.status,
              workspaceId: input.workspaceId,
            };
      }),
      upsertProfile: Effect.fn(function* (input) {
        const now = yield* isoNow;
        const id = `prf_${randomTokenHex(10)}`;
        const row = yield* upsertProfileRow({
          displayName: input.displayName,
          externalId: input.externalId,
          hasMetadata: input.metadata !== undefined,
          hasTimeZone: input.timeZone !== undefined,
          id,
          metadataJson: encodeStringRecord(input.metadata ?? {}),
          now,
          timeZone: input.timeZone ?? "UTC",
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return {
          created: row.created,
          profile: mapProfileRow(row),
        };
      }),
    };
  });

export const PlatformStoreLive: Layer.Layer<PlatformStore, PlatformStoreError> = Layer.effect(
  PlatformStore,
  Effect.gen(function* () {
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    return Option.isSome(maybeSql)
      ? yield* makePostgresPlatformStore(maybeSql.value)
      : yield* makeMemoryPlatformStore;
  }),
);
