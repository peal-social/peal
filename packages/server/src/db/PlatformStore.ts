import type { AdAccountSafetyDto, AdChangeSheetDto } from "@peal/domain";
import type { AdChangeStatus } from "@peal/shared/Ads";
import { exceedsSpendCeiling, remainingDaysInUtcMonth } from "@peal/shared/Ads";
import { maxTimeSeriesDays, shiftCalendarDay } from "@peal/shared/AnalyticsTimeSeries";
import { CalendarDay } from "@peal/shared/CalendarDay";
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
import { OperationalStore } from "./OperationalStoreTypes.ts";
import type { EncryptedOAuthTokenRecord } from "./OperationalStoreTypes.ts";
import {
  PLATFORM_STORE_TABLE_COUNT,
  PgSafeInt,
  deletePlatformWorkspaceTables,
  ensurePlatformTables,
} from "./PlatformStoreDdl.ts";

/** More than any metadata within the limits of `ProfileMetadataInput` takes, as JSON. */
const MAX_STORED_PROFILE_METADATA_BYTES = 200_000;
export const ANALYTICS_RETENTION_DAYS = 90; // never above 180: LinkedIn's six-month limit
export const SHORT_ANALYTICS_RETENTION_DAYS = 29; // YouTube and X

const ANALYTICS_DAY_MS = 24 * 60 * 60 * 1000;
const ANALYTICS_PRUNE_BATCH_SIZE = 5000;
const ANALYTICS_PRUNE_MAX_BATCHES = 20;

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
  /** The `YYYY-MM-DD` day the numbers are for. */
  readonly snapshotDate: string;
  readonly syncedAt: string;
  readonly workspaceId: string;
}

/** Where the next page of a time series starts. */
export interface AnalyticsTimeSeriesCursor {
  readonly deltaSeq: number;
  readonly snapshotDate: string;
}

export interface RecordAnalyticsSnapshotInput {
  readonly adAccountId?: string | null;
  readonly connectionId?: string | null;
  readonly entityKey: string;
  readonly payloadJson: string;
  readonly platformOrNetwork: string;
  readonly profileId?: string | null;
  readonly scope: AnalyticsSnapshotScope;
  /** The `YYYY-MM-DD` day the numbers are for. Read from the payload when left out. */
  readonly snapshotDate?: string;
  readonly syncedAt: string;
}

export interface RecordAnalyticsSnapshotsResult {
  readonly latestSeq: number | null;
  readonly written: number;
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
  readonly byteSize?: number | undefined;
  readonly fileName?: string | undefined;
  readonly mediaId: string;
  readonly mimeType?: string | undefined;
  readonly objectKey: string;
  /** Length of every multipart part but the last. Missing on uploads started before it was kept. */
  readonly partSizeBytes?: number | undefined;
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
  | { readonly kind: "amount_mismatch" }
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
    /** The daily budget the owner saw. */
    readonly expectedDailyBudgetMinorUnits?: number;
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
  readonly claimWebhookDlqForReplay: (input: {
    readonly workspaceId: string;
    readonly endpointId: string;
    readonly deliveryId: string;
  }) => Effect.Effect<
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
  /** Adds a profile, or answers `null` and changes nothing when its `externalId` is taken. */
  readonly createProfile: (input: {
    readonly displayName: string;
    readonly externalId: string;
    readonly metadata?: Readonly<Record<string, string>>;
    readonly timeZone?: string;
    readonly workspaceId: string;
  }) => Effect.Effect<ProfileRecord | null, PlatformStoreError>;
  readonly createUploadSession: (
    record: Omit<UploadSessionRecord, "status">,
  ) => Effect.Effect<UploadSessionRecord, PlatformStoreError>;
  readonly deleteAnalyticsSnapshotsNotIn: (input: {
    readonly connectionId: string;
    readonly platformPostIds: readonly string[];
    readonly workspaceId: string;
  }) => Effect.Effect<number, PlatformStoreError>;
  readonly deleteWorkspaceData: (
    workspaceId: string,
  ) => Effect.Effect<{ readonly purgedTables: number }, PlatformStoreError>;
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
  /** The newest stored numbers of each of these posts. A post with none is left out. */
  readonly getLatestOrganicPostSnapshotsByKeys: (input: {
    readonly connectionId: string;
    readonly platformPostIds: readonly string[];
    readonly workspaceId: string;
  }) => Effect.Effect<readonly AnalyticsSnapshotRecord[], PlatformStoreError>;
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
  readonly getWebhookDlqEntry: (input: {
    readonly workspaceId: string;
    readonly endpointId: string;
    readonly deliveryId: string;
  }) => Effect.Effect<Option.Option<WebhookDlqRecord>, PlatformStoreError>;
  readonly listAnalyticsSnapshots: (input: {
    readonly adAccountId?: string;
    readonly connectionId?: string;
    readonly cursor?: number;
    readonly from?: string;
    readonly limit: number;
    readonly platformOrNetwork?: string;
    readonly profileId?: string;
    readonly scope: AnalyticsSnapshotScope;
    readonly to?: string;
    readonly workspaceId: string;
  }) => Effect.Effect<
    { readonly items: readonly AnalyticsSnapshotRecord[]; readonly nextCursor: string | null },
    PlatformStoreError
  >;
  /** Every stored day between `from` and `to`, oldest first. Reads at most the 91 days up to `to`. */
  readonly listAnalyticsTimeSeries: (input: {
    readonly adAccountId?: string;
    readonly cursor?: AnalyticsTimeSeriesCursor;
    readonly from: string;
    readonly limit: number;
    readonly platformOrNetwork?: string;
    readonly scope: AnalyticsSnapshotScope;
    readonly to: string;
    readonly workspaceId: string;
  }) => Effect.Effect<
    {
      readonly items: readonly AnalyticsSnapshotRecord[];
      readonly nextCursor: AnalyticsTimeSeriesCursor | null;
    },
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
  readonly countWebhookDlqAndProfiles: (
    workspaceId: string,
  ) => Effect.Effect<
    { readonly openWebhookDlq: number; readonly profiles: number },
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
  readonly pruneAnalyticsSnapshots: (nowMs: number) => Effect.Effect<number, PlatformStoreError>;
  readonly pruneExpiredConnectSessions: (
    nowMs: number,
  ) => Effect.Effect<number, PlatformStoreError>;
  readonly pruneExpiredIdempotencyKeys: (
    nowMs: number,
  ) => Effect.Effect<number, PlatformStoreError>;
  readonly pruneOldWebhookDlq: (olderThanMs: number) => Effect.Effect<number, PlatformStoreError>;
  readonly pruneTerminalUploadSessions: (
    olderThanMs: number,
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
  readonly recordAnalyticsSnapshots: (
    workspaceId: string,
    rows: readonly RecordAnalyticsSnapshotInput[],
  ) => Effect.Effect<RecordAnalyticsSnapshotsResult, PlatformStoreError>;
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
  readonly releaseWebhookDlqReplayClaim: (input: {
    readonly workspaceId: string;
    readonly endpointId: string;
    readonly deliveryId: string;
    readonly expectedReplayedAt: string;
  }) => Effect.Effect<void, PlatformStoreError>;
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
  readonly syncAdChangeSheetStatus: (input: {
    readonly approvedBy?: string | null;
    readonly changeSheetId: string;
    readonly status: AdChangeStatus;
    readonly workspaceId: string;
  }) => Effect.Effect<Option.Option<AdChangeSheetDto>, PlatformStoreError>;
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
const JsonFromString = Schema.fromJsonString(Schema.Json);

const PlatformPostIdPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    platformPostId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);

const AnalyticsSnapshotBatchRowSchema = Schema.Struct({
  ad_account_id: Schema.NullOr(Schema.String),
  connection_id: Schema.NullOr(Schema.String),
  entity_key: Schema.String,
  payload_json: Schema.String,
  platform_or_network: Schema.String,
  profile_id: Schema.NullOr(Schema.String),
  scope: Schema.Literals(["organic_post", "organic_account", "paid_ad"]),
  snapshot_date: Schema.String,
  synced_at: Schema.String,
});

const AnalyticsSnapshotBatchJson = Schema.fromJsonString(
  Schema.Array(AnalyticsSnapshotBatchRowSchema),
);

const CandidateArraySchema = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      displayName: Schema.String,
      externalAccountId: Schema.String,
      handle: Schema.String,
    }),
  ),
);

const isJsonArray = Schema.is(Schema.Array(Schema.Json));
const isJsonObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

const canonicalizeJson = (value: Schema.Json, stripSyncedAt = false): Schema.Json => {
  if (isJsonArray(value)) {
    return value.map((item) => canonicalizeJson(item));
  }
  if (isJsonObject(value)) {
    const sortedKeys = Object.keys(value).toSorted();
    const normalized: Record<string, Schema.Json> = {};
    for (const key of sortedKeys) {
      if (stripSyncedAt && key === "syncedAt") {
        continue;
      }
      const entry = value[key];
      if (entry !== undefined) {
        normalized[key] = canonicalizeJson(entry);
      }
    }

    return normalized;
  }

  return value;
};

const canonicalPayloadWithoutSyncedAt = (rawJson: string): string => {
  const maybePayload = Schema.decodeOption(JsonFromString)(rawJson);
  if (Option.isNone(maybePayload)) {
    return rawJson;
  }

  return Option.getOrElse(
    Schema.encodeOption(JsonFromString)(canonicalizeJson(maybePayload.value, true)),
    () => rawJson,
  );
};

const extractPlatformPostId = (rawJson: string): string | null => {
  const maybePayload = Schema.decodeOption(PlatformPostIdPayloadSchema)(rawJson);

  return Option.isSome(maybePayload) ? (maybePayload.value.platformPostId ?? null) : null;
};

const SnapshotDayPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    day: Schema.optionalKey(Schema.String),
    snapshotDate: Schema.optionalKey(Schema.String),
  }),
);

/** The same answer as the backfill of `snapshot_date` in `PlatformStoreDdl.ts`. */
const snapshotDateOf = (input: RecordAnalyticsSnapshotInput): string => {
  if (input.snapshotDate !== undefined) {
    return input.snapshotDate;
  }
  const maybePayload = Schema.decodeOption(SnapshotDayPayloadSchema)(input.payloadJson);
  const payload = Option.getOrUndefined(maybePayload);

  return payload?.snapshotDate ?? payload?.day ?? input.syncedAt.slice(0, 10);
};

const deduplicateSnapshotInputs = (
  rows: readonly RecordAnalyticsSnapshotInput[],
): readonly RecordAnalyticsSnapshotInput[] => {
  const byKey = new Map<string, RecordAnalyticsSnapshotInput>();
  for (const row of rows) {
    byKey.set(`${row.scope}\0${row.entityKey}`, row);
  }

  return Array.from(byKey.values());
};

const buildSnapshotRecordFromInput = (
  workspaceId: string,
  input: RecordAnalyticsSnapshotInput,
  deltaSeq: number,
): AnalyticsSnapshotRecord => ({
  adAccountId: input.adAccountId ?? null,
  connectionId: input.connectionId ?? null,
  deltaSeq,
  entityKey: input.entityKey,
  payloadJson: input.payloadJson,
  platformOrNetwork: input.platformOrNetwork,
  profileId: input.profileId ?? null,
  scope: input.scope,
  snapshotDate: snapshotDateOf(input),
  syncedAt: input.syncedAt,
  workspaceId,
});

/** A query reads a filter that was left out as `null`. */
const toNullableFilters = (input: Parameters<PlatformStoreShape["listAnalyticsSnapshots"]>[0]) => ({
  adAccountId: input.adAccountId ?? null,
  connectionId: input.connectionId ?? null,
  from: input.from ?? null,
  platformOrNetwork: input.platformOrNetwork ?? null,
  profileId: input.profileId ?? null,
  to: input.to ?? null,
});

const isAfterTimeSeriesCursor = (
  row: AnalyticsSnapshotRecord,
  cursor: AnalyticsTimeSeriesCursor | undefined,
): boolean =>
  cursor === undefined ||
  row.snapshotDate > cursor.snapshotDate ||
  (row.snapshotDate === cursor.snapshotDate && row.deltaSeq > cursor.deltaSeq);

/** The longest period, and the day before it that its first day is compared with. */
const maxTimeSeriesStoredDays = maxTimeSeriesDays + 1;

const earliestTimeSeriesDay = ({
  from,
  to,
}: {
  readonly from: string;
  readonly to: string;
}): string => {
  const maybeLastDay = Schema.decodeOption(CalendarDay)(to);
  const earliest = Option.match(maybeLastDay, {
    onNone: () => from,
    onSome: (lastDay) => shiftCalendarDay(lastDay, 1 - maxTimeSeriesStoredDays),
  });

  return from > earliest ? from : earliest;
};

/** `rows` holds one more than `limit` when there is a next page. */
const timeSeriesPage = (rows: readonly AnalyticsSnapshotRecord[], limit: number) => {
  const items = rows.slice(0, limit);
  const last = items.at(-1);

  return {
    items,
    nextCursor:
      rows.length > limit && last !== undefined
        ? { deltaSeq: last.deltaSeq, snapshotDate: last.snapshotDate }
        : null,
  };
};

const isSnapshotExpired = (
  row: AnalyticsSnapshotRecord,
  cutoffs: { readonly defaultCutoffMs: number; readonly shortCutoffMs: number },
): boolean => {
  const syncedMs = DateTime.toEpochMillis(DateTime.makeUnsafe(row.syncedAt));
  const isShortPlatform =
    row.platformOrNetwork === "youtube" ||
    (row.platformOrNetwork === "x" && row.scope !== "paid_ad");
  const cutoffMs = isShortPlatform ? cutoffs.shortCutoffMs : cutoffs.defaultCutoffMs;

  return syncedMs < cutoffMs;
};

const isSnapshotOrphanedOrOptedOut = (
  row: AnalyticsSnapshotRecord,
  tokensByRef: ReadonlyMap<string, EncryptedOAuthTokenRecord | null>,
): boolean => {
  const refId = row.connectionId ?? row.adAccountId;
  if (refId === null) {
    return true;
  }
  if (!tokensByRef.has(refId)) {
    return false;
  }

  const token = tokensByRef.get(refId) ?? null;
  if (token === null || token.workspaceId !== row.workspaceId) {
    return true;
  }

  return row.platformOrNetwork === "x" && row.scope !== "paid_ad" && !token.xAnalyticsOptIn;
};

const shouldPruneMemorySnapshot = (
  row: AnalyticsSnapshotRecord,
  cutoffs: { readonly defaultCutoffMs: number; readonly shortCutoffMs: number },
  tokensByRef: ReadonlyMap<string, EncryptedOAuthTokenRecord | null> | null,
): boolean =>
  isSnapshotExpired(row, cutoffs) ||
  (tokensByRef !== null && isSnapshotOrphanedOrOptedOut(row, tokensByRef));

const isSnapshotPayloadUnchanged = (
  existing: AnalyticsSnapshotRecord | undefined,
  input: RecordAnalyticsSnapshotInput,
): boolean =>
  existing !== undefined &&
  canonicalPayloadWithoutSyncedAt(existing.payloadJson) ===
    canonicalPayloadWithoutSyncedAt(input.payloadJson);

const encodeStringRecord = (value: Readonly<Record<string, string>>): string =>
  Option.getOrElse(Schema.encodeOption(StringRecordSchema)(value), () => "{}");

const encodeStringArray = (value: readonly string[]): string =>
  Option.getOrElse(Schema.encodeOption(StringArraySchema)([...value]), () => "[]");

const decodeMetadata = (raw: string): Readonly<Record<string, string>> => {
  const maybeMetadata = Schema.decodeOption(StringRecordSchema)(raw);

  return Option.isSome(maybeMetadata) ? maybeMetadata.value : {};
};

const decodeStringArray = (raw: string): readonly string[] => {
  const maybeStrings = Schema.decodeOption(StringArraySchema)(raw);

  return Option.isSome(maybeStrings) ? maybeStrings.value : [];
};

const decodeCandidates = (raw: string): readonly ConnectSessionCandidate[] => {
  const maybeCandidates = Schema.decodeOption(CandidateArraySchema)(raw);

  return Option.isSome(maybeCandidates) ? maybeCandidates.value : [];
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
  snapshot_date: Schema.NullOr(Schema.String),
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
  byte_size: Schema.NullOr(PgSafeInt),
  file_name: Schema.NullOr(Schema.String),
  media_id: Schema.String,
  mime_type: Schema.NullOr(Schema.String),
  object_key: Schema.String,
  part_size_bytes: Schema.NullOr(PgSafeInt),
  public_url: Schema.String,
  status: Schema.Literals(["open", "completing", "completed", "aborting", "aborted"]),
  upload_id: Schema.NullOr(Schema.String),
  workspace_id: Schema.String,
});

const AdAccountSafetyRowSchema = Schema.Struct({
  ad_account_id: Schema.String,
  currency: Schema.String,
  daily_budget_cap_minor_units: PgSafeInt,
  enable_writes: Schema.Boolean,
  learning_phase_warn_delta_pct: Schema.Int,
  max_24h_budget_delta_pct: Schema.Int,
  max_campaigns_created_per_24h: Schema.Int,
  monthly_spend_ceiling_minor_units: PgSafeInt,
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
  proposed_daily_budget_minor_units: Schema.NullOr(PgSafeInt),
  proposed_value: Schema.String,
  rationale: Schema.String,
  status: Schema.Literals([
    "pendingApproval",
    "approved",
    "executing",
    "verified",
    "outcomeUnknown",
    "failed",
    "rejected",
    "rolledBack",
  ]),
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
  snapshotDate: row.snapshot_date ?? toIsoString(row.synced_at).slice(0, 10),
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
  ...(row.byte_size !== null ? { byteSize: row.byte_size } : {}),
  ...(row.file_name !== null ? { fileName: row.file_name } : {}),
  mediaId: row.media_id,
  ...(row.mime_type !== null ? { mimeType: row.mime_type } : {}),
  objectKey: row.object_key,
  ...(row.part_size_bytes !== null ? { partSizeBytes: row.part_size_bytes } : {}),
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
    currentDailyBudgetMinorUnits: null,
    currentValue: row.current_value,
    field: row.field,
    id: row.id,
    kind: row.kind,
    learningPhaseWarning: row.learning_phase_warning,
    network: row.network,
    proposedBy: row.proposed_by,
    proposedByCredentialId: null,
    proposedByKind: row.proposed_by_kind,
    proposedDailyBudgetMinorUnits: row.proposed_daily_budget_minor_units,
    proposedValue: row.proposed_value,
    rationale: row.rationale,
    status: row.status,
    targetRef: row.target_ref,
  },
  workspaceId: row.workspace_id,
});

const evaluateChangeSheetSpendSafety = (
  safety: AdAccountSafetyDto | undefined,
  {
    proposedDailyBudgetMinorUnits,
    currentMonthSpendMinorUnits,
    nowMs,
  }: {
    readonly proposedDailyBudgetMinorUnits: number | null;
    readonly currentMonthSpendMinorUnits: number;
    readonly nowMs: number;
  },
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
        monthlySpendCeilingCents: safety.monthlySpendCeilingMinorUnits,
      },
      {
        currentMonthSpendCents: currentMonthSpendMinorUnits,
        proposedDailyBudgetCents: proposedDailyBudgetMinorUnits,
        remainingDaysInMonth: remainingDays,
      },
    );
    if (exceeded) {
      return "spend_ceiling_exceeded";
    }
  }

  return "ok";
};

const mapError = (
  error: SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError,
): PlatformStoreError => new PlatformStoreError({ reason: String(error) });

interface MemoryIdempotencyEntry {
  readonly expiresAtMs: number;
  readonly requestHash: string;
  readonly responseJson: string;
  readonly state: "in_flight" | "completed";
  readonly statusCode: number;
  readonly workspaceId: string;
}

interface StoredAdAccountSafetyRecord {
  readonly safety: AdAccountSafetyDto;
  readonly workspaceId: string;
}

/**
 * Creates an in-memory `PlatformStoreShape` with atomic `Ref.modify` transitions.
 */
export const makeMemoryPlatformStore: Effect.Effect<PlatformStoreShape> = Effect.gen(function* () {
  const profilesRef = yield* Ref.make<ReadonlyMap<string, ProfileRecord>>(new Map());
  const sessionsRef = yield* Ref.make<ReadonlyMap<string, ConnectSessionRecord>>(new Map());
  const idempotencyRef = yield* Ref.make<ReadonlyMap<string, MemoryIdempotencyEntry>>(new Map());
  const analyticsRef = yield* Ref.make<{
    readonly rows: readonly AnalyticsSnapshotRecord[];
    readonly seq: number;
  }>({ rows: [], seq: 0 });
  const backfillsRef = yield* Ref.make<ReadonlyMap<string, BackfillJobRecord>>(new Map());
  const dlqRef = yield* Ref.make<ReadonlyMap<string, WebhookDlqRecord>>(new Map());
  const uploadSessionsRef = yield* Ref.make<
    ReadonlyMap<string, { readonly session: UploadSessionRecord; readonly updatedAtMs: number }>
  >(new Map());
  const adSafetyRef = yield* Ref.make<ReadonlyMap<string, StoredAdAccountSafetyRecord>>(new Map());
  const adChangeSheetsRef = yield* Ref.make<ReadonlyMap<string, StoredAdChangeSheetRecord>>(
    new Map(),
  );

  const createProfile: PlatformStoreShape["createProfile"] = Effect.fn(function* (input) {
    const now = yield* isoNow;
    const profile: ProfileRecord = {
      createdAt: now,
      displayName: input.displayName,
      externalId: input.externalId,
      id: `prf_${randomTokenHex(10)}`,
      metadata: input.metadata ?? {},
      timeZone: input.timeZone ?? "UTC",
      updatedAt: now,
      workspaceId: input.workspaceId,
    };

    return yield* Ref.modify<ReadonlyMap<string, ProfileRecord>, ProfileRecord | null>(
      profilesRef,
      (current) =>
        [...current.values()].some(
          (candidate) =>
            candidate.workspaceId === input.workspaceId &&
            candidate.externalId === input.externalId,
        )
          ? [null, current]
          : [profile, new Map(current).set(profile.id, profile)],
    );
  });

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

    matching.sort((left, right) => left.id.localeCompare(right.id));
    const cursor = input.cursor;
    const offset = cursor !== undefined ? matching.findIndex((profile) => profile.id > cursor) : 0;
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
          workspaceId: input.workspaceId,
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
          workspaceId: input.workspaceId,
        });

        return next;
      });
    },
  );

  const recordAnalyticsSnapshots: PlatformStoreShape["recordAnalyticsSnapshots"] = Effect.fn(
    function* (workspaceId, rows) {
      const deduped = deduplicateSnapshotInputs(rows);
      if (deduped.length === 0) {
        return { latestSeq: null, written: 0 };
      }

      return yield* Ref.modify(analyticsRef, (state) => {
        const byKey = new Map<string, AnalyticsSnapshotRecord>();
        for (const existing of state.rows) {
          byKey.set(`${existing.workspaceId}\0${existing.scope}\0${existing.entityKey}`, existing);
        }

        let seq = state.seq;
        let written = 0;
        let latestSeq: number | null = null;

        for (const input of deduped) {
          const key = `${workspaceId}\0${input.scope}\0${input.entityKey}`;
          const existing = byKey.get(key);
          if (isSnapshotPayloadUnchanged(existing, input)) {
            continue;
          }

          seq += 1;
          written += 1;
          latestSeq = seq;
          byKey.set(
            key,
            buildSnapshotRecordFromInput(
              workspaceId,
              {
                ...input,
                adAccountId: input.adAccountId ?? existing?.adAccountId ?? null,
                connectionId: input.connectionId ?? existing?.connectionId ?? null,
              },
              seq,
            ),
          );
        }

        if (written === 0) {
          return [{ latestSeq: null, written: 0 }, state] as const;
        }

        const nextRows = Array.from(byKey.values()).toSorted(
          (left, right) => left.deltaSeq - right.deltaSeq,
        );

        return [
          { latestSeq, written },
          { rows: nextRows, seq },
        ] as const;
      });
    },
  );

  const recordAnalyticsSnapshot: PlatformStoreShape["recordAnalyticsSnapshot"] = Effect.fn(
    function* (input) {
      const result = yield* recordAnalyticsSnapshots(input.workspaceId, [input]);
      if (result.latestSeq !== null) {
        return buildSnapshotRecordFromInput(input.workspaceId, input, result.latestSeq);
      }

      const state = yield* Ref.get(analyticsRef);
      const existing = state.rows.find(
        (row) =>
          row.workspaceId === input.workspaceId &&
          row.scope === input.scope &&
          row.entityKey === input.entityKey,
      );
      if (existing !== undefined) {
        return existing;
      }

      return yield* new PlatformStoreError({
        reason: `Analytics snapshot ${input.scope}:${input.entityKey} missing after unchanged upsert`,
      });
    },
  );

  const deleteAnalyticsSnapshotsNotIn: PlatformStoreShape["deleteAnalyticsSnapshotsNotIn"] =
    Effect.fn(function* (input) {
      const keepSet = new Set(input.platformPostIds);

      return yield* Ref.modify(analyticsRef, (state) => {
        const kept: AnalyticsSnapshotRecord[] = [];
        let deleted = 0;

        for (const row of state.rows) {
          if (
            row.workspaceId === input.workspaceId &&
            row.scope === "organic_post" &&
            row.connectionId === input.connectionId
          ) {
            const platformPostId = extractPlatformPostId(row.payloadJson);
            if (keepSet.size === 0 || platformPostId === null || !keepSet.has(platformPostId)) {
              deleted += 1;
              continue;
            }
          }
          kept.push(row);
        }

        return [deleted, deleted > 0 ? { ...state, rows: kept } : state] as const;
      });
    });

  const getLatestOrganicPostSnapshotsByKeys: PlatformStoreShape["getLatestOrganicPostSnapshotsByKeys"] =
    Effect.fn(function* (input) {
      const wanted = new Set(input.platformPostIds);
      const { rows } = yield* Ref.get(analyticsRef);
      const latestByPostId = new Map<string, AnalyticsSnapshotRecord>();
      for (const row of rows) {
        const platformPostId =
          row.workspaceId === input.workspaceId &&
          row.scope === "organic_post" &&
          row.connectionId === input.connectionId
            ? extractPlatformPostId(row.payloadJson)
            : null;
        if (platformPostId === null || !wanted.has(platformPostId)) {
          continue;
        }

        const latest = latestByPostId.get(platformPostId);
        if (latest === undefined || row.syncedAt >= latest.syncedAt) {
          latestByPostId.set(platformPostId, row);
        }
      }

      return Array.from(latestByPostId.values());
    });

  const pruneAnalyticsSnapshots: PlatformStoreShape["pruneAnalyticsSnapshots"] = Effect.fn(
    function* (nowMs) {
      const cutoffs = {
        defaultCutoffMs: nowMs - ANALYTICS_RETENTION_DAYS * ANALYTICS_DAY_MS,
        shortCutoffMs: nowMs - SHORT_ANALYTICS_RETENTION_DAYS * ANALYTICS_DAY_MS,
      };
      const maybeOpStore = yield* Effect.serviceOption(OperationalStore);

      let tokensByRef: Map<string, EncryptedOAuthTokenRecord | null> | null = null;
      if (Option.isSome(maybeOpStore)) {
        tokensByRef = new Map();
        const current = yield* Ref.get(analyticsRef);
        const accountRefs = new Set<string>();
        for (const row of current.rows) {
          const refId = row.connectionId ?? row.adAccountId;
          if (refId !== null) {
            accountRefs.add(refId);
          }
        }
        for (const refId of accountRefs) {
          const token = yield* maybeOpStore.value
            .getEncryptedToken(refId)
            .pipe(Effect.mapError((error) => new PlatformStoreError({ reason: String(error) })));
          tokensByRef.set(refId, token);
        }
      }

      return yield* Ref.modify(analyticsRef, (state) => {
        const kept = state.rows.filter(
          (row) => !shouldPruneMemorySnapshot(row, cutoffs, tokensByRef),
        );
        const deleted = state.rows.length - kept.length;

        return [deleted, deleted > 0 ? { ...state, rows: kept } : state] as const;
      });
    },
  );

  const listAnalyticsSnapshots: PlatformStoreShape["listAnalyticsSnapshots"] = Effect.fn(
    function* (input) {
      const { rows: all } = yield* Ref.get(analyticsRef);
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

        return (
          (input.from === undefined || row.snapshotDate >= input.from) &&
          (input.to === undefined || row.snapshotDate <= input.to)
        );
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

  const listAnalyticsTimeSeries: PlatformStoreShape["listAnalyticsTimeSeries"] = Effect.fn(
    function* (input) {
      const { rows } = yield* Ref.get(analyticsRef);
      const from = earliestTimeSeriesDay(input);
      const matching = rows
        .filter(
          (row) =>
            row.workspaceId === input.workspaceId &&
            row.scope === input.scope &&
            row.snapshotDate >= from &&
            row.snapshotDate <= input.to &&
            (input.adAccountId === undefined || row.adAccountId === input.adAccountId) &&
            (input.platformOrNetwork === undefined ||
              row.platformOrNetwork === input.platformOrNetwork) &&
            isAfterTimeSeriesCursor(row, input.cursor),
        )
        .toSorted(
          (left, right) =>
            left.snapshotDate.localeCompare(right.snapshotDate) || left.deltaSeq - right.deltaSeq,
        );

      return timeSeriesPage(matching, input.limit);
    },
  );

  const readAnalyticsDelta: PlatformStoreShape["readAnalyticsDelta"] = Effect.fn(function* (input) {
    const { rows: all } = yield* Ref.get(analyticsRef);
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

  const getWebhookDlqEntry: PlatformStoreShape["getWebhookDlqEntry"] = Effect.fn(function* ({
    workspaceId,
    endpointId,
    deliveryId,
  }) {
    const dlq = yield* Ref.get(dlqRef);
    const found = dlq.get(deliveryId);

    return found !== undefined &&
      found.workspaceId === workspaceId &&
      found.endpointId === endpointId
      ? Option.some(found)
      : Option.none();
  });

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

  const countWebhookDlqAndProfiles: PlatformStoreShape["countWebhookDlqAndProfiles"] = Effect.fn(
    function* (workspaceId) {
      const dlq = yield* listWebhookDlq(workspaceId);
      const profiles = yield* Ref.get(profilesRef);

      return {
        openWebhookDlq: dlq.filter((entry) => entry.replayedAt === null).length,
        profiles: [...profiles.values()].filter((profile) => profile.workspaceId === workspaceId)
          .length,
      };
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
    function* ({ workspaceId, endpointId, deliveryId }) {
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
    Effect.fn(function* ({ workspaceId, endpointId, deliveryId, expectedReplayedAt }) {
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
      const nowMs = yield* Clock.currentTimeMillis;
      const created: UploadSessionRecord = { ...record, status: "open" };
      yield* Ref.update(uploadSessionsRef, (current) => {
        const next = new Map(current);
        next.set(created.mediaId, { session: created, updatedAtMs: nowMs });
        return next;
      });

      return created;
    },
  );

  const getUploadSession: PlatformStoreShape["getUploadSession"] = Effect.fn(
    function* (workspaceId, mediaId) {
      const sessions = yield* Ref.get(uploadSessionsRef);
      const found = sessions.get(mediaId)?.session;

      return found !== undefined && found.workspaceId === workspaceId
        ? Option.some(found)
        : Option.none();
    },
  );

  const claimUploadSessionTransition: PlatformStoreShape["claimUploadSessionTransition"] =
    Effect.fn(function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;

      return yield* Ref.modify<
        ReadonlyMap<
          string,
          { readonly session: UploadSessionRecord; readonly updatedAtMs: number }
        >,
        ClaimUploadSessionResult
      >(uploadSessionsRef, (current) => {
        const found = current.get(input.mediaId)?.session;
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return [{ kind: "not_found" }, current];
        }
        if (found.status !== "open") {
          return [{ kind: "conflict", status: found.status }, current];
        }
        const updated: UploadSessionRecord = { ...found, status: input.targetStatus };
        const next = new Map(current);
        next.set(input.mediaId, { session: updated, updatedAtMs: nowMs });

        return [{ kind: "claimed", session: updated }, next];
      });
    });

  const finalizeUploadSession: PlatformStoreShape["finalizeUploadSession"] = Effect.fn(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      yield* Ref.update(uploadSessionsRef, (current) => {
        const found = current.get(input.mediaId)?.session;
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return current;
        }
        const next = new Map(current);
        next.set(input.mediaId, {
          session: { ...found, status: input.nextStatus },
          updatedAtMs: nowMs,
        });
        return next;
      });
    },
  );

  const upsertAdAccountSafety: PlatformStoreShape["upsertAdAccountSafety"] = Effect.fn(
    function* (workspaceId, safety) {
      yield* Ref.update(adSafetyRef, (current) => {
        const next = new Map(current);
        next.set(`${workspaceId}:${safety.adAccountId}`, { safety, workspaceId });
        return next;
      });

      return safety;
    },
  );

  const getAdAccountSafety: PlatformStoreShape["getAdAccountSafety"] = Effect.fn(
    function* (workspaceId, adAccountId) {
      const map = yield* Ref.get(adSafetyRef);
      const found = map.get(`${workspaceId}:${adAccountId}`);

      return found !== undefined ? Option.some(found.safety) : Option.none();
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

        if (
          input.expectedDailyBudgetMinorUnits !== undefined &&
          input.expectedDailyBudgetMinorUnits !== (found.proposedDailyBudgetMinorUnits ?? 0)
        ) {
          return [{ kind: "amount_mismatch" }, current];
        }

        const safety = safetyMap.get(`${input.workspaceId}:${found.sheet.adAccountId}`)?.safety;
        const safetyCheck = evaluateChangeSheetSpendSafety(safety, {
          proposedDailyBudgetMinorUnits: found.proposedDailyBudgetMinorUnits,
          currentMonthSpendMinorUnits: input.currentMonthSpendMinorUnits ?? 0,
          nowMs,
        });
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

  const syncAdChangeSheetStatus: PlatformStoreShape["syncAdChangeSheetStatus"] = Effect.fn(
    function* (input) {
      return yield* Ref.modify<
        ReadonlyMap<string, StoredAdChangeSheetRecord>,
        Option.Option<AdChangeSheetDto>
      >(adChangeSheetsRef, (current) => {
        const found = current.get(input.changeSheetId);
        if (found === undefined || found.workspaceId !== input.workspaceId) {
          return [Option.none(), current];
        }

        const updatedSheet: AdChangeSheetDto = {
          ...found.sheet,
          ...(input.approvedBy !== undefined ? { approvedBy: input.approvedBy } : {}),
          status: input.status,
        };
        const next = new Map(current);
        next.set(input.changeSheetId, { ...found, sheet: updatedSheet });

        return [Option.some(updatedSheet), next];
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

  const pruneOldWebhookDlq: PlatformStoreShape["pruneOldWebhookDlq"] = Effect.fn(
    function* (olderThanMs) {
      return yield* Ref.modify<ReadonlyMap<string, WebhookDlqRecord>, number>(dlqRef, (current) => {
        let deleted = 0;
        const next = new Map(current);

        for (const [deliveryId, entry] of current) {
          const quarantinedAtMs = DateTime.toEpochMillis(DateTime.makeUnsafe(entry.quarantinedAt));
          if (quarantinedAtMs < olderThanMs) {
            next.delete(deliveryId);
            deleted += 1;
          }
        }

        return [deleted, deleted > 0 ? next : current];
      });
    },
  );

  const pruneTerminalUploadSessions: PlatformStoreShape["pruneTerminalUploadSessions"] = Effect.fn(
    function* (olderThanMs) {
      return yield* Ref.modify<
        ReadonlyMap<
          string,
          { readonly session: UploadSessionRecord; readonly updatedAtMs: number }
        >,
        number
      >(uploadSessionsRef, (current) => {
        let deleted = 0;
        const next = new Map(current);

        for (const [mediaId, entry] of current) {
          if (
            (entry.session.status === "completed" || entry.session.status === "aborted") &&
            entry.updatedAtMs < olderThanMs
          ) {
            next.delete(mediaId);
            deleted += 1;
          }
        }

        return [deleted, deleted > 0 ? next : current];
      });
    },
  );

  const deleteWorkspaceData: PlatformStoreShape["deleteWorkspaceData"] = Effect.fn(
    function* (workspaceId) {
      yield* Ref.update(
        profilesRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );
      yield* Ref.update(
        sessionsRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );
      yield* Ref.update(
        idempotencyRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );
      yield* Ref.update(analyticsRef, (state) => ({
        ...state,
        rows: state.rows.filter((row) => row.workspaceId !== workspaceId),
      }));
      yield* Ref.update(
        backfillsRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );
      yield* Ref.update(
        dlqRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );
      yield* Ref.update(
        uploadSessionsRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(
              ([, entry]) => entry.session.workspaceId !== workspaceId,
            ),
          ),
      );
      yield* Ref.update(
        adSafetyRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );
      yield* Ref.update(
        adChangeSheetsRef,
        (current) =>
          new Map(
            Array.from(current.entries()).filter(([, rec]) => rec.workspaceId !== workspaceId),
          ),
      );

      return { purgedTables: PLATFORM_STORE_TABLE_COUNT };
    },
  );

  return {
    approveAdChangeSheet,
    checkIdempotencyKey,
    claimUploadSessionTransition,
    claimWebhookDlqForReplay,
    createAdChangeSheet,
    createConnectSession,
    createProfile,
    createUploadSession,
    deleteAnalyticsSnapshotsNotIn,
    deleteWorkspaceData,
    finalizeConnectSession,
    finalizeUploadSession,
    getAdAccountSafety,
    getAdChangeSheet,
    getBackfillJob,
    getConnectSession,
    getLatestOrganicPostSnapshotsByKeys,
    getProfile,
    getProfileByExternalId,
    getUploadSession,
    getWebhookDlqEntry,
    listAnalyticsSnapshots,
    listAnalyticsTimeSeries,
    listProfiles,
    countWebhookDlqAndProfiles,
    listWebhookDlq,
    markWebhookDlqReplayed,
    pruneAnalyticsSnapshots,
    pruneExpiredConnectSessions,
    pruneExpiredIdempotencyKeys,
    pruneOldWebhookDlq,
    pruneTerminalUploadSessions,
    quarantineWebhookDelivery,
    readAnalyticsDelta,
    recordAnalyticsSnapshot,
    recordAnalyticsSnapshots,
    rejectAdChangeSheet,
    releaseIdempotencyKey,
    releaseWebhookDlqReplayClaim,
    reserveIdempotencyKey,
    rollbackAdChangeSheet,
    storeIdempotencyResponse,
    syncAdChangeSheetStatus,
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
    yield* ensurePlatformTables(sql).pipe(Effect.mapError(mapError));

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

    const pruneOldWebhookDlqQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) => sql`
        WITH deleted AS (
          DELETE FROM peal_webhook_dlq
          WHERE delivery_id IN (
            SELECT delivery_id
            FROM peal_webhook_dlq
            WHERE quarantined_at < ${cutoffIso}::timestamptz
            LIMIT 5000
          )
          RETURNING delivery_id
        )
        SELECT count(*)::int AS deleted_count FROM deleted
      `,
    });

    const pruneTerminalUploadSessionsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) => sql`
        WITH deleted AS (
          DELETE FROM peal_upload_sessions
          WHERE media_id IN (
            SELECT media_id
            FROM peal_upload_sessions
            WHERE status IN ('completed', 'aborted')
              AND updated_at < ${cutoffIso}::timestamptz
            LIMIT 5000
          )
          RETURNING media_id
        )
        SELECT count(*)::int AS deleted_count FROM deleted
      `,
    });

    // Metadata had no limit before `ProfileMetadataInput`. A page of profiles must not read it back.
    const profileMetadata = sql`
      CASE WHEN octet_length(metadata_json) <= ${MAX_STORED_PROFILE_METADATA_BYTES}
        THEN metadata_json ELSE '{}' END AS metadata_json
    `;

    const findProfileById = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }),
      Result: ProfileRowSchema,
      execute: (request) => sql`
        SELECT id, workspace_id, external_id, display_name, time_zone, ${profileMetadata}, created_at, updated_at
        FROM peal_profiles
        WHERE workspace_id = ${request.workspaceId} AND id = ${request.id}
      `,
    });

    const findProfileByExt = SqlSchema.findOneOption({
      Request: Schema.Struct({ externalId: Schema.String, workspaceId: Schema.String }),
      Result: ProfileRowSchema,
      execute: (request) => sql`
        SELECT id, workspace_id, external_id, display_name, time_zone, ${profileMetadata}, created_at, updated_at
        FROM peal_profiles
        WHERE workspace_id = ${request.workspaceId} AND external_id = ${request.externalId}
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
      execute: (request) => sql`
        INSERT INTO peal_profiles (
          id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
        ) VALUES (
          ${request.id}, ${request.workspaceId}, ${request.externalId}, ${request.displayName},
          ${request.timeZone}, ${request.metadataJson}, ${request.now}::timestamptz, ${request.now}::timestamptz
        )
        ON CONFLICT (workspace_id, external_id) DO UPDATE
        SET display_name = EXCLUDED.display_name,
            time_zone = CASE WHEN ${request.hasTimeZone} THEN EXCLUDED.time_zone ELSE peal_profiles.time_zone END,
            metadata_json = CASE WHEN ${request.hasMetadata} THEN EXCLUDED.metadata_json ELSE peal_profiles.metadata_json END,
            updated_at = EXCLUDED.updated_at
        RETURNING id, workspace_id, external_id, display_name, time_zone, ${profileMetadata}, created_at, updated_at,
                  (xmax = 0) AS created
      `,
    });

    const insertProfileRow = SqlSchema.findOneOption({
      Request: Schema.Struct({
        displayName: Schema.String,
        externalId: Schema.String,
        id: Schema.String,
        metadataJson: Schema.String,
        now: Schema.String,
        timeZone: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: ProfileRowSchema,
      execute: (request) => sql`
        INSERT INTO peal_profiles (
          id, workspace_id, external_id, display_name, time_zone, metadata_json, created_at, updated_at
        ) VALUES (
          ${request.id}, ${request.workspaceId}, ${request.externalId}, ${request.displayName},
          ${request.timeZone}, ${request.metadataJson}, ${request.now}::timestamptz, ${request.now}::timestamptz
        )
        ON CONFLICT (workspace_id, external_id) DO NOTHING
        RETURNING id, workspace_id, external_id, display_name, time_zone, ${profileMetadata}, created_at, updated_at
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
      execute: (request) =>
        request.externalId !== null
          ? sql`
              SELECT id, workspace_id, external_id, display_name, time_zone, ${profileMetadata}, created_at, updated_at
              FROM peal_profiles
              WHERE workspace_id = ${request.workspaceId} AND external_id = ${request.externalId} AND id > ${request.cursor}
              ORDER BY id ASC
              LIMIT ${request.limitPlusOne}
            `
          : sql`
              SELECT id, workspace_id, external_id, display_name, time_zone, ${profileMetadata}, created_at, updated_at
              FROM peal_profiles
              WHERE workspace_id = ${request.workspaceId} AND id > ${request.cursor}
              ORDER BY id ASC
              LIMIT ${request.limitPlusOne}
            `,
    });

    const findSessionById = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }),
      Result: ConnectSessionRowSchema,
      execute: (request) => sql`
        SELECT id, workspace_id, profile_id, platform, credentials_mode, scopes_json, redirect_url,
               headless, status, candidates_json, selected_json, connect_url, expires_at, created_at, updated_at
        FROM peal_connect_sessions
        WHERE workspace_id = ${request.workspaceId} AND id = ${request.id}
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
      execute: (request) => sql`
        UPDATE peal_connect_sessions
        SET status = 'completed',
            selected_json = ${request.selectedJson},
            updated_at = ${request.now}::timestamptz
        WHERE workspace_id = ${request.workspaceId}
          AND id = ${request.id}
          AND status IN ('pending', 'awaiting_selection')
          AND expires_at > ${request.now}::timestamptz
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
      execute: (request) => sql`
        SELECT request_hash, state, status_code, response_json, expires_at
        FROM peal_idempotency_keys
        WHERE workspace_id = ${request.workspaceId}
          AND idempotency_key = ${request.key}
          AND method = ${request.method}
          AND path = ${request.path}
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
      execute: (request) => sql`
        INSERT INTO peal_idempotency_keys (
          workspace_id, idempotency_key, method, path, request_hash, state, status_code, response_json, expires_at
        ) VALUES (
          ${request.workspaceId}, ${request.key}, ${request.method}, ${request.path},
          ${request.requestHash}, 'in_flight', 0, '', ${request.expiresAt}::timestamptz
        )
        ON CONFLICT (workspace_id, idempotency_key, method, path) DO UPDATE
        SET request_hash = EXCLUDED.request_hash,
            state = 'in_flight',
            status_code = 0,
            response_json = '',
            expires_at = EXCLUDED.expires_at
        WHERE peal_idempotency_keys.expires_at <= ${request.now}::timestamptz
        RETURNING state
      `,
    });

    const findSnapshotRows = SqlSchema.findAll({
      Request: Schema.Struct({
        adAccountId: Schema.NullOr(Schema.String),
        connectionId: Schema.NullOr(Schema.String),
        cursor: Schema.Int,
        from: Schema.NullOr(Schema.String),
        limitPlusOne: Schema.Int,
        platformOrNetwork: Schema.NullOr(Schema.String),
        profileId: Schema.NullOr(Schema.String),
        scope: Schema.String,
        to: Schema.NullOr(Schema.String),
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (request) => sql`
        SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
               platform_or_network, entity_key, payload_json, snapshot_date, synced_at
        FROM peal_analytics_snapshots
        WHERE workspace_id = ${request.workspaceId}
          AND scope = ${request.scope}
          AND delta_seq > ${request.cursor}
          ${request.profileId !== null ? sql`AND profile_id = ${request.profileId}` : sql``}
          ${request.connectionId !== null ? sql`AND connection_id = ${request.connectionId}` : sql``}
          ${request.adAccountId !== null ? sql`AND ad_account_id = ${request.adAccountId}` : sql``}
          ${request.platformOrNetwork !== null ? sql`AND platform_or_network = ${request.platformOrNetwork}` : sql``}
          ${request.from !== null ? sql`AND snapshot_date >= ${request.from}` : sql``}
          ${request.to !== null ? sql`AND snapshot_date <= ${request.to}` : sql``}
        ORDER BY delta_seq ASC
        LIMIT ${request.limitPlusOne}
      `,
    });

    const findTimeSeriesRows = SqlSchema.findAll({
      Request: Schema.Struct({
        adAccountId: Schema.NullOr(Schema.String),
        afterDate: Schema.String,
        afterSeq: Schema.Int,
        from: Schema.String,
        limitPlusOne: Schema.Int,
        platformOrNetwork: Schema.NullOr(Schema.String),
        scope: Schema.String,
        to: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (request) => sql`
        SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
               platform_or_network, entity_key, payload_json, snapshot_date, synced_at
        FROM peal_analytics_snapshots
        WHERE workspace_id = ${request.workspaceId}
          AND scope = ${request.scope}
          AND snapshot_date >= ${request.from}
          AND snapshot_date <= ${request.to}
          AND (snapshot_date, delta_seq) > (${request.afterDate}, ${request.afterSeq})
          ${request.adAccountId !== null ? sql`AND ad_account_id = ${request.adAccountId}` : sql``}
          ${request.platformOrNetwork !== null ? sql`AND platform_or_network = ${request.platformOrNetwork}` : sql``}
        ORDER BY snapshot_date ASC, delta_seq ASC
        LIMIT ${request.limitPlusOne}
      `,
    });

    const findDeltaRows = SqlSchema.findAll({
      Request: Schema.Struct({
        adAccountId: Schema.NullOr(Schema.String),
        connectionId: Schema.NullOr(Schema.String),
        includePaidAds: Schema.Boolean,
        limitPlusOne: Schema.Int,
        profileId: Schema.NullOr(Schema.String),
        sinceSeq: Schema.Int,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (request) => sql`
        SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
               platform_or_network, entity_key, payload_json, snapshot_date, synced_at
        FROM peal_analytics_snapshots
        WHERE workspace_id = ${request.workspaceId}
          AND delta_seq > ${request.sinceSeq}
          ${request.includePaidAds ? sql`` : sql`AND scope <> 'paid_ad'`}
          ${request.profileId !== null ? sql`AND profile_id = ${request.profileId}` : sql``}
          ${request.connectionId !== null ? sql`AND connection_id = ${request.connectionId}` : sql``}
          ${request.adAccountId !== null ? sql`AND ad_account_id = ${request.adAccountId}` : sql``}
        ORDER BY delta_seq ASC
        LIMIT ${request.limitPlusOne}
      `,
    });

    const findSnapshotByEntityKey = SqlSchema.findOneOption({
      Request: Schema.Struct({
        entityKey: Schema.String,
        scope: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (request) => sql`
        SELECT delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
               platform_or_network, entity_key, payload_json, snapshot_date, synced_at
        FROM peal_analytics_snapshots
        WHERE workspace_id = ${request.workspaceId}
          AND scope = ${request.scope}
          AND entity_key = ${request.entityKey}
      `,
    });

    const upsertSnapshotBatch = SqlSchema.findAll({
      Request: Schema.Struct({
        rowsJson: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: Schema.Struct({ delta_seq: PgSafeInt }),
      execute: (request) => sql`
        INSERT INTO peal_analytics_snapshots AS t (
          workspace_id, scope, profile_id, connection_id, ad_account_id,
          platform_or_network, entity_key, payload_json, snapshot_date, synced_at
        )
        SELECT
          ${request.workspaceId}, r.scope, r.profile_id, r.connection_id, r.ad_account_id,
          r.platform_or_network, r.entity_key, r.payload_json, r.snapshot_date,
          r.synced_at::timestamptz
        FROM jsonb_to_recordset(${request.rowsJson}::jsonb) AS r(
          scope TEXT,
          profile_id TEXT,
          connection_id TEXT,
          ad_account_id TEXT,
          platform_or_network TEXT,
          entity_key TEXT,
          payload_json TEXT,
          snapshot_date TEXT,
          synced_at TEXT
        )
        WHERE NOT EXISTS (
          SELECT 1 FROM peal_analytics_snapshots s
          WHERE s.workspace_id = ${request.workspaceId}
            AND s.scope = r.scope
            AND s.entity_key = r.entity_key
            AND s.snapshot_date IS NOT NULL
            AND (s.payload_json::jsonb - 'syncedAt') = (r.payload_json::jsonb - 'syncedAt')
        )
        ON CONFLICT (workspace_id, scope, entity_key) DO UPDATE SET
          delta_seq = nextval(pg_get_serial_sequence('peal_analytics_snapshots', 'delta_seq')),
          payload_json = excluded.payload_json,
          profile_id = excluded.profile_id,
          snapshot_date = excluded.snapshot_date,
          synced_at = excluded.synced_at
        RETURNING delta_seq
      `,
    });

    const deleteAnalyticsSnapshotsNotInQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        connectionId: Schema.String,
        keepIdsJson: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (request) => sql`
        WITH deleted AS (
          DELETE FROM peal_analytics_snapshots
          WHERE workspace_id = ${request.workspaceId}
            AND scope = 'organic_post'
            AND connection_id = ${request.connectionId}
            AND NOT EXISTS (
              SELECT 1
              FROM jsonb_array_elements_text(${request.keepIdsJson}::jsonb) AS keep(id)
              WHERE keep.id = (peal_analytics_snapshots.payload_json::jsonb ->> 'platformPostId')
            )
          RETURNING delta_seq
        )
        SELECT count(*)::int AS deleted_count FROM deleted
      `,
    });

    const findLatestOrganicPostSnapshots = SqlSchema.findAll({
      Request: Schema.Struct({
        connectionId: Schema.String,
        platformPostIdsJson: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: AnalyticsSnapshotRowSchema,
      execute: (request) => sql`
        SELECT DISTINCT ON (payload_json::jsonb ->> 'platformPostId')
               delta_seq, workspace_id, scope, profile_id, connection_id, ad_account_id,
               platform_or_network, entity_key, payload_json, snapshot_date, synced_at
        FROM peal_analytics_snapshots
        WHERE workspace_id = ${request.workspaceId}
          AND scope = 'organic_post'
          AND connection_id = ${request.connectionId}
          AND payload_json::jsonb ->> 'platformPostId' IN (
            SELECT jsonb_array_elements_text(${request.platformPostIdsJson}::jsonb)
          )
        ORDER BY payload_json::jsonb ->> 'platformPostId', synced_at DESC, delta_seq DESC
      `,
    });

    const pruneAnalyticsSnapshotsBatchQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        batchSize: Schema.Int,
        defaultCutoffIso: Schema.String,
        shortCutoffIso: Schema.String,
      }),
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (request) => sql`
        WITH deleted AS (
          DELETE FROM peal_analytics_snapshots
          WHERE delta_seq IN (
            SELECT s.delta_seq
            FROM peal_analytics_snapshots s
            LEFT JOIN peal_oauth_tokens t
              ON t.workspace_id = s.workspace_id
              AND t.account_ref_id = COALESCE(s.connection_id, s.ad_account_id)
            WHERE (
              (
                s.platform_or_network = 'youtube'
                OR (s.platform_or_network = 'x' AND s.scope <> 'paid_ad')
              )
              AND s.synced_at < ${request.shortCutoffIso}::timestamptz
            )
            OR (
              NOT (
                s.platform_or_network = 'youtube'
                OR (s.platform_or_network = 'x' AND s.scope <> 'paid_ad')
              )
              AND s.synced_at < ${request.defaultCutoffIso}::timestamptz
            )
            OR t.account_ref_id IS NULL
            OR (
              s.platform_or_network = 'x'
              AND s.scope <> 'paid_ad'
              AND t.x_analytics_opt_in = false
            )
            LIMIT ${request.batchSize}
          )
          RETURNING delta_seq
        )
        SELECT count(*)::int AS deleted_count FROM deleted
      `,
    });

    const recordAnalyticsSnapshotsPg: PlatformStoreShape["recordAnalyticsSnapshots"] = Effect.fn(
      function* (workspaceId, rows) {
        const deduped = deduplicateSnapshotInputs(rows);
        if (deduped.length === 0) {
          return { latestSeq: null, written: 0 };
        }

        const rowsJson = yield* Schema.encodeEffect(AnalyticsSnapshotBatchJson)(
          deduped.map((row) => ({
            ad_account_id: row.adAccountId ?? null,
            connection_id: row.connectionId ?? null,
            entity_key: row.entityKey,
            payload_json: row.payloadJson,
            platform_or_network: row.platformOrNetwork,
            profile_id: row.profileId ?? null,
            scope: row.scope,
            snapshot_date: snapshotDateOf(row),
            synced_at: row.syncedAt,
          })),
        );

        const lockKey = `peal_analytics_delta:${workspaceId}`;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              SELECT pg_advisory_xact_lock(
                hashtextextended(${lockKey}, 0)
              )
            `;
            const inserted = yield* upsertSnapshotBatch({
              rowsJson,
              workspaceId,
            });
            let latestSeq: number | null = null;
            for (const row of inserted) {
              if (latestSeq === null || row.delta_seq > latestSeq) {
                latestSeq = row.delta_seq;
              }
            }

            return {
              latestSeq,
              written: inserted.length,
            };
          }),
        );
      },
      Effect.mapError(mapError),
    );

    const findBackfill = SqlSchema.findOneOption({
      Request: Schema.Struct({
        accountRefId: Schema.String,
        scope: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: BackfillJobRowSchema,
      execute: (request) => sql`
        SELECT id, workspace_id, scope, account_ref_id, status, estimated_ready_in_seconds
        FROM peal_backfill_jobs
        WHERE workspace_id = ${request.workspaceId} AND scope = ${request.scope} AND account_ref_id = ${request.accountRefId}
      `,
    });

    const findDlqOne = SqlSchema.findOneOption({
      Request: Schema.Struct({
        deliveryId: Schema.String,
        endpointId: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: WebhookDlqRowSchema,
      execute: (request) => sql`
        SELECT delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
               payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
        FROM peal_webhook_dlq
        WHERE workspace_id = ${request.workspaceId} AND endpoint_id = ${request.endpointId} AND delivery_id = ${request.deliveryId}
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
      execute: (request) => sql`
        UPDATE peal_webhook_dlq
        SET replayed_at = ${request.now}::timestamptz
        WHERE workspace_id = ${request.workspaceId}
          AND endpoint_id = ${request.endpointId}
          AND delivery_id = ${request.deliveryId}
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
      execute: (request) =>
        request.endpointId !== null
          ? sql`
              SELECT delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
                     payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
              FROM peal_webhook_dlq
              WHERE workspace_id = ${request.workspaceId} AND endpoint_id = ${request.endpointId}
              ORDER BY quarantined_at DESC
            `
          : sql`
              SELECT delivery_id, workspace_id, endpoint_id, endpoint_url, event_id, event_type,
                     payload_json, last_status_code, last_error, attempts, quarantined_at, replayed_at
              FROM peal_webhook_dlq
              WHERE workspace_id = ${request.workspaceId}
              ORDER BY quarantined_at DESC
            `,
    });

    const countDlqAndProfiles = SqlSchema.findOne({
      Request: Schema.String,
      Result: Schema.Struct({ open_webhook_dlq: Schema.Int, profiles: Schema.Int }),
      execute: (workspaceId) => sql`
        SELECT
          (
            SELECT count(*)::int FROM peal_webhook_dlq
            WHERE workspace_id = ${workspaceId} AND replayed_at IS NULL
          ) AS open_webhook_dlq,
          (SELECT count(*)::int FROM peal_profiles WHERE workspace_id = ${workspaceId}) AS profiles
      `,
    });

    const findUploadSession = SqlSchema.findOneOption({
      Request: Schema.Struct({ mediaId: Schema.String, workspaceId: Schema.String }),
      Result: UploadSessionRowSchema,
      execute: (request) => sql`
        SELECT media_id, workspace_id, object_key, public_url, upload_id, file_name, mime_type, byte_size,
               part_size_bytes, status
        FROM peal_upload_sessions
        WHERE workspace_id = ${request.workspaceId} AND media_id = ${request.mediaId}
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
      execute: (request) => sql`
        UPDATE peal_upload_sessions
        SET status = ${request.targetStatus}, updated_at = ${request.now}::timestamptz
        WHERE workspace_id = ${request.workspaceId} AND media_id = ${request.mediaId} AND status = 'open'
        RETURNING media_id, workspace_id, object_key, public_url, upload_id, file_name, mime_type, byte_size,
                  part_size_bytes, status
      `,
    });

    const findAdSafetyRow = SqlSchema.findOneOption({
      Request: Schema.Struct({ adAccountId: Schema.String, workspaceId: Schema.String }),
      Result: AdAccountSafetyRowSchema,
      execute: (request) => sql`
        SELECT workspace_id, ad_account_id, currency, enable_writes, status,
               daily_budget_cap_minor_units, monthly_spend_ceiling_minor_units,
               learning_phase_warn_delta_pct, max_24h_budget_delta_pct, max_campaigns_created_per_24h
        FROM peal_ad_account_safety
        WHERE workspace_id = ${request.workspaceId} AND ad_account_id = ${request.adAccountId}
      `,
    });

    const findAdChangeSheetRow = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }),
      Result: AdChangeSheetRowSchema,
      execute: (request) => sql`
        SELECT id, workspace_id, ad_account_id, network, kind, target_ref, field,
               current_value, proposed_value, currency, proposed_daily_budget_minor_units,
               budget_delta_pct, learning_phase_warning, rationale, proposed_by,
               proposed_by_kind, approved_by, status, created_at
        FROM peal_ad_change_sheets
        WHERE workspace_id = ${request.workspaceId} AND id = ${request.id}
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
      execute: (request) => sql`
        UPDATE peal_ad_change_sheets
        SET status = 'approved', approved_by = ${request.approvedBy}, updated_at = ${request.now}::timestamptz
        WHERE workspace_id = ${request.workspaceId} AND id = ${request.id} AND status = 'pendingApproval'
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
      execute: (request) => sql`
        UPDATE peal_ad_change_sheets
        SET status = 'rejected', updated_at = ${request.now}::timestamptz
        WHERE workspace_id = ${request.workspaceId} AND id = ${request.id} AND status = 'pendingApproval'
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
      execute: (request) => sql`
        UPDATE peal_ad_change_sheets
        SET status = 'rolledBack', updated_at = ${request.now}::timestamptz
        WHERE workspace_id = ${request.workspaceId}
          AND id = ${request.id}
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

              if (
                input.expectedDailyBudgetMinorUnits !== undefined &&
                input.expectedDailyBudgetMinorUnits !== (stored.proposedDailyBudgetMinorUnits ?? 0)
              ) {
                return { kind: "amount_mismatch" as const };
              }

              const safetyRow = yield* findAdSafetyRow({
                adAccountId: stored.sheet.adAccountId,
                workspaceId: input.workspaceId,
              });
              const safety = Option.isSome(safetyRow)
                ? mapAdAccountSafetyRow(safetyRow.value)
                : undefined;
              const safetyCheck = evaluateChangeSheetSpendSafety(safety, {
                proposedDailyBudgetMinorUnits: stored.proposedDailyBudgetMinorUnits,
                currentMonthSpendMinorUnits: input.currentMonthSpendMinorUnits ?? 0,
                nowMs,
              });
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
      claimWebhookDlqForReplay: Effect.fn(function* ({ workspaceId, endpointId, deliveryId }) {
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
        const sheet = input.sheet;
        yield* sql`
          INSERT INTO peal_ad_change_sheets (
            id, workspace_id, ad_account_id, network, kind, target_ref, field,
            current_value, proposed_value, currency, proposed_daily_budget_minor_units,
            budget_delta_pct, learning_phase_warning, rationale, proposed_by,
            proposed_by_kind, approved_by, status, created_at, updated_at
          ) VALUES (
            ${sheet.id}, ${input.workspaceId}, ${sheet.adAccountId}, ${sheet.network}, ${sheet.kind},
            ${sheet.targetRef}, ${sheet.field}, ${sheet.currentValue}, ${sheet.proposedValue}, ${sheet.currency},
            ${input.proposedDailyBudgetMinorUnits}, ${sheet.budgetDeltaPct}, ${sheet.learningPhaseWarning},
            ${sheet.rationale}, ${sheet.proposedBy}, ${sheet.proposedByKind}, ${sheet.approvedBy}, ${sheet.status},
            ${sheet.createdAt}::timestamptz, ${now}::timestamptz
          )
        `.pipe(Effect.mapError(mapError));

        return sheet;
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
      createProfile: Effect.fn(function* (input) {
        const inserted = yield* insertProfileRow({
          displayName: input.displayName,
          externalId: input.externalId,
          id: `prf_${randomTokenHex(10)}`,
          metadataJson: encodeStringRecord(input.metadata ?? {}),
          now: yield* isoNow,
          timeZone: input.timeZone ?? "UTC",
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.isSome(inserted) ? mapProfileRow(inserted.value) : null;
      }),
      createUploadSession: Effect.fn(function* (record) {
        const now = yield* isoNow;
        yield* sql`
          INSERT INTO peal_upload_sessions (
            media_id, workspace_id, object_key, public_url, upload_id, file_name, mime_type, byte_size,
            part_size_bytes, status, created_at, updated_at
          ) VALUES (
            ${record.mediaId}, ${record.workspaceId}, ${record.objectKey}, ${record.publicUrl},
            ${record.uploadId ?? null}, ${record.fileName ?? null}, ${record.mimeType ?? null},
            ${record.byteSize ?? null}, ${record.partSizeBytes ?? null}, 'open', ${now}::timestamptz, ${now}::timestamptz
          )
        `.pipe(Effect.mapError(mapError));

        return { ...record, status: "open" as const };
      }),
      deleteAnalyticsSnapshotsNotIn: Effect.fn(function* (input) {
        const keepIdsJson = encodeStringArray(input.platformPostIds);
        const row = yield* deleteAnalyticsSnapshotsNotInQuery({
          connectionId: input.connectionId,
          keepIdsJson,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.isSome(row) ? row.value.deleted_count : 0;
      }),
      deleteWorkspaceData: Effect.fn(function* (workspaceId) {
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* deletePlatformWorkspaceTables(sql, workspaceId);

              return { purgedTables: PLATFORM_STORE_TABLE_COUNT };
            }),
          )
          .pipe(Effect.mapError(mapError));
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
      getLatestOrganicPostSnapshotsByKeys: Effect.fn(function* (input) {
        const rows = yield* findLatestOrganicPostSnapshots({
          connectionId: input.connectionId,
          platformPostIdsJson: encodeStringArray(input.platformPostIds),
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return rows.map(mapAnalyticsSnapshotRow);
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
      getWebhookDlqEntry: Effect.fn(function* ({ workspaceId, endpointId, deliveryId }) {
        const found = yield* findDlqOne({ deliveryId, endpointId, workspaceId }).pipe(
          Effect.mapError(mapError),
        );

        return Option.map(found, mapWebhookDlqRow);
      }),
      listAnalyticsSnapshots: Effect.fn(function* (input) {
        const safeLimit = Math.max(0, input.limit);
        const rows = yield* findSnapshotRows({
          ...toNullableFilters(input),
          cursor: input.cursor ?? 0,
          limitPlusOne: safeLimit + 1,
          scope: input.scope,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));
        const hasMore = rows.length > safeLimit;
        const page = (hasMore ? rows.slice(0, safeLimit) : rows).map(mapAnalyticsSnapshotRow);
        const last = page[page.length - 1];

        return {
          items: page,
          nextCursor: hasMore && last !== undefined ? String(last.deltaSeq) : null,
        };
      }),
      listAnalyticsTimeSeries: Effect.fn(function* (input) {
        const rows = yield* findTimeSeriesRows({
          adAccountId: input.adAccountId ?? null,
          afterDate: input.cursor?.snapshotDate ?? "",
          afterSeq: input.cursor?.deltaSeq ?? 0,
          from: earliestTimeSeriesDay(input),
          limitPlusOne: input.limit + 1,
          platformOrNetwork: input.platformOrNetwork ?? null,
          scope: input.scope,
          to: input.to,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return timeSeriesPage(rows.map(mapAnalyticsSnapshotRow), input.limit);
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
      countWebhookDlqAndProfiles: Effect.fn(function* (workspaceId) {
        const row = yield* countDlqAndProfiles(workspaceId).pipe(Effect.mapError(mapError));

        return { openWebhookDlq: row.open_webhook_dlq, profiles: row.profiles };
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
      pruneAnalyticsSnapshots: Effect.fn(function* (nowMs) {
        const shortCutoffIso = DateTime.formatIso(
          DateTime.makeUnsafe(nowMs - SHORT_ANALYTICS_RETENTION_DAYS * ANALYTICS_DAY_MS),
        );
        const defaultCutoffIso = DateTime.formatIso(
          DateTime.makeUnsafe(nowMs - ANALYTICS_RETENTION_DAYS * ANALYTICS_DAY_MS),
        );
        let totalDeleted = 0;

        for (let batch = 0; batch < ANALYTICS_PRUNE_MAX_BATCHES; batch += 1) {
          const row = yield* pruneAnalyticsSnapshotsBatchQuery({
            batchSize: ANALYTICS_PRUNE_BATCH_SIZE,
            defaultCutoffIso,
            shortCutoffIso,
          }).pipe(Effect.mapError(mapError));
          const deleted = Option.isSome(row) ? row.value.deleted_count : 0;
          totalDeleted += deleted;
          if (deleted < ANALYTICS_PRUNE_BATCH_SIZE) {
            break;
          }
        }

        return totalDeleted;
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
      pruneOldWebhookDlq: Effect.fn(function* (olderThanMs) {
        const cutoffIso = DateTime.formatIso(DateTime.makeUnsafe(olderThanMs));
        const row = yield* pruneOldWebhookDlqQuery(cutoffIso).pipe(Effect.mapError(mapError));

        return Option.isSome(row) ? row.value.deleted_count : 0;
      }),
      pruneTerminalUploadSessions: Effect.fn(function* (olderThanMs) {
        const cutoffIso = DateTime.formatIso(DateTime.makeUnsafe(olderThanMs));
        const row = yield* pruneTerminalUploadSessionsQuery(cutoffIso).pipe(
          Effect.mapError(mapError),
        );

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
        const safeLimit = Math.max(0, input.limit);
        const rows = yield* findDeltaRows({
          adAccountId: input.adAccountId ?? null,
          connectionId: input.connectionId ?? null,
          includePaidAds: input.includePaidAds,
          limitPlusOne: safeLimit + 1,
          profileId: input.profileId ?? null,
          sinceSeq: input.sinceSeq,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));
        const hasMore = rows.length > safeLimit;
        const page = (hasMore ? rows.slice(0, safeLimit) : rows).map(mapAnalyticsSnapshotRow);
        const last = page[page.length - 1];

        return {
          hasMore,
          items: page,
          nextSeq: last !== undefined ? last.deltaSeq : input.sinceSeq,
        };
      }),
      recordAnalyticsSnapshot: Effect.fn(function* (input) {
        const result = yield* recordAnalyticsSnapshotsPg(input.workspaceId, [input]);
        if (result.latestSeq !== null) {
          return buildSnapshotRecordFromInput(input.workspaceId, input, result.latestSeq);
        }

        const existing = yield* findSnapshotByEntityKey({
          entityKey: input.entityKey,
          scope: input.scope,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));
        if (Option.isSome(existing)) {
          return mapAnalyticsSnapshotRow(existing.value);
        }

        return yield* new PlatformStoreError({
          reason: `Analytics snapshot ${input.scope}:${input.entityKey} missing after unchanged upsert`,
        });
      }),
      recordAnalyticsSnapshots: recordAnalyticsSnapshotsPg,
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
      releaseWebhookDlqReplayClaim: Effect.fn(function* ({
        workspaceId,
        endpointId,
        deliveryId,
        expectedReplayedAt,
      }) {
        yield* sql`
            UPDATE peal_webhook_dlq
            SET replayed_at = NULL
            WHERE workspace_id = ${workspaceId}
              AND endpoint_id = ${endpointId}
              AND delivery_id = ${deliveryId}
              AND replayed_at = ${expectedReplayedAt}::timestamptz
          `.pipe(Effect.asVoid, Effect.mapError(mapError));
      }),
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
      syncAdChangeSheetStatus: Effect.fn(function* (input) {
        const now = yield* isoNow;
        if (input.approvedBy !== undefined) {
          yield* sql`
            UPDATE peal_ad_change_sheets
            SET status = ${input.status},
                approved_by = ${input.approvedBy},
                updated_at = ${now}::timestamptz
            WHERE workspace_id = ${input.workspaceId} AND id = ${input.changeSheetId}
          `.pipe(Effect.mapError(mapError));
        } else {
          yield* sql`
            UPDATE peal_ad_change_sheets
            SET status = ${input.status},
                updated_at = ${now}::timestamptz
            WHERE workspace_id = ${input.workspaceId} AND id = ${input.changeSheetId}
          `.pipe(Effect.mapError(mapError));
        }

        const fetched = yield* findAdChangeSheetRow({
          id: input.changeSheetId,
          workspaceId: input.workspaceId,
        }).pipe(Effect.mapError(mapError));

        return Option.map(fetched, (row) => mapAdChangeSheetRow(row).sheet);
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
