import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Fragment } from "effect/sql/Statement";
import { BLUESKY_ENTRYWAY_ORIGIN, BLUESKY_HOSTED_PDS_SUFFIX } from "../shared/BlueskyServers.ts";
import {
  isPlanTier,
  isWorkspaceRole,
  mapWorkspaceBillingSnapshot,
  toMs,
} from "../shared/ServerHelpers.ts";
import { makeJobWake } from "../workers/JobWake.ts";
import { redactDeveloperLogUrls } from "./DeveloperLogRedaction.ts";
import { ensureOperationalTables } from "./OperationalStoreDdl.ts";
import type {
  ApiKeyAuthContextRecord,
  AuditEventRecord,
  ByoXAppRecord,
  ConnectTokenOutcome,
  DeveloperLogRecord,
  EncryptedOAuthTokenRecord,
  EnterpriseOAuthAppRecord,
  EnterpriseSamlRecord,
  EnterpriseScimRecord,
  MediaAssetRecord,
  MemberAuthContextRecord,
  MetaDeletionRequestRecord,
  MetaDeletionStatus,
  OAuthConnectStateRecord,
  PersistedApiKeyRecord,
  ScheduledJobKind,
  ScheduledJobRecord,
  ScheduledJobStatus,
  UserDeletionSafetyResult,
  VisitorTokenRecord,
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
  decodeApiScopes,
  decodeStringArrayOption,
  encodeStringArrayEffect,
  evaluateUserDeletionSafety,
  utcDayStartMs,
  JOB_ROUND_DELAY_MS,
  LASTING_JOB_KINDS,
} from "./OperationalStoreTypes.ts";
import {
  PLATFORM_STORE_TABLE_COUNT,
  PgSafeInt,
  deletePlatformWorkspaceTables,
  ensurePlatformTables,
} from "./PlatformStoreDdl.ts";
import type { WriterFencedError } from "./WriterFence.ts";
import { WriterFence } from "./WriterFence.ts";

const PgTimestampSchema = Schema.Union([Schema.Date, Schema.String]);
const PgBigIntSchema = PgSafeInt;

const isoFromMs = (ms: number): string => DateTime.formatIso(DateTime.makeUnsafe(ms));

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : value;

const mapSqlError = (error: SqlError.SqlError | Schema.SchemaError): OperationalStoreError =>
  new OperationalStoreError({ reason: error.message });

const mapUnlessFenced = (
  error: Schema.SchemaError | SqlError.SqlError | WriterFencedError,
): OperationalStoreError | WriterFencedError =>
  Predicate.isTagged(error, "WriterFencedError") ? error : mapSqlError(error);

const isScheduledJobKind = (value: string): value is ScheduledJobKind =>
  value === "publishPost" ||
  value === "liveVerification" ||
  value === "webhookDelivery" ||
  value === "erasure" ||
  value === "userCleanup" ||
  value === "mediaDeletion" ||
  value === "withdrawalEmailRetry";

const isScheduledJobStatus = (value: string): value is ScheduledJobStatus =>
  value === "pending" || value === "running" || value === "completed" || value === "failed";

const FingerprintStatusRowSchema = Schema.Struct({
  confirmed: Schema.Boolean,
  post_id: Schema.String,
  target_id: Schema.String,
});

const FingerprintRowSchema = Schema.Struct({ fingerprint: Schema.String });
const EmailRowSchema = Schema.Struct({ email: Schema.String });
const IdRowSchema = Schema.Struct({ id: Schema.String });
const AccountRefIdRowSchema = Schema.Struct({ account_ref_id: Schema.String });

const AdTokenAccountRefRowSchema = Schema.Struct({
  account_ref_id: Schema.String,
  workspace_id: Schema.String,
});

/** Rolls the transaction back when one of the allowances is used up. */
class MailAllowanceSpent extends Schema.TaggedError<
  MailAllowanceSpent,
  { readonly brand: unique symbol }
>()("MailAllowanceSpent", {}) {}

const TokenHashRowSchema = Schema.Struct({ token_hash: Schema.String });

const MetaDeletionRequestRowSchema = Schema.Struct({
  accounts_disconnected: Schema.Finite,
  completed_at: Schema.NullOr(PgTimestampSchema),
  confirmation_code: Schema.String,
  created_at: PgTimestampSchema,
  provider: Schema.String,
  status: Schema.String,
});

const parseMetaDeletionStatus = (status: string): MetaDeletionStatus => {
  if (status === "completed") {
    return "completed";
  }
  if (status === "revoking") {
    return "revoking";
  }

  return "pending_purge";
};

const mapMetaDeletionRequestRow = (
  row: typeof MetaDeletionRequestRowSchema.Type,
): MetaDeletionRequestRecord => ({
  accountsDisconnected: row.accounts_disconnected,
  completedAtIso: row.completed_at !== null ? toIso(row.completed_at) : null,
  confirmationCode: row.confirmation_code,
  createdAtIso: toIso(row.created_at),
  provider: row.provider === "threads" ? "threads" : "facebook",
  status: parseMetaDeletionStatus(row.status),
});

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
  currency: Schema.optionalKey(Schema.NullOr(Schema.String)),
  expires_at: Schema.NullOr(PgTimestampSchema),
  external_account_id: Schema.String,
  handle: Schema.String,
  keep_on_downgrade: Schema.optionalKey(Schema.Boolean),
  login_customer_id: Schema.NullOr(Schema.String),
  oauth_client_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  paused: Schema.optionalKey(Schema.Boolean),
  platform: Schema.String,
  provider_user_id: Schema.NullOr(Schema.String),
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

const SavedMemberProfileRowSchema = Schema.Struct({
  added: Schema.Boolean,
  role: Schema.String,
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
  initiated_by_user_id: Schema.NullOr(Schema.String),
  kind: Schema.String,
  provider: Schema.String,
  redirect_after: Schema.String,
  state: Schema.String,
  workspace_id: Schema.String,
});

const WorkspaceBillingRowSchema = Schema.Struct({
  billing_enabled: Schema.Boolean,
  bought_as_business: Schema.NullOr(Schema.Boolean),
  byo_x_app_configured: Schema.Boolean,
  free_allowance_taken: Schema.Boolean,
  last_stripe_event_created: Schema.NullOr(PgBigIntSchema),
  stripe_customer_id: Schema.NullOr(Schema.String),
  stripe_subscription_id: Schema.NullOr(Schema.String),
  tier: Schema.String,
  workspace_id: Schema.String,
});

const ApiKeyAuthContextRowSchema = Schema.Struct({
  active_social_count: PgBigIntSchema,
  billing_byo_x_app_configured: Schema.NullOr(Schema.Boolean),
  billing_enabled: Schema.NullOr(Schema.Boolean),
  billing_free_allowance_taken: Schema.Boolean,
  billing_last_stripe_event_created: Schema.NullOr(PgBigIntSchema),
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
  active_social_count: PgBigIntSchema,
  billing_byo_x_app_configured: Schema.NullOr(Schema.Boolean),
  billing_enabled: Schema.NullOr(Schema.Boolean),
  billing_free_allowance_taken: Schema.Boolean,
  billing_last_stripe_event_created: Schema.NullOr(PgBigIntSchema),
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

const OverdueJobsRowSchema = Schema.Struct({
  oldest_overdue_ms: Schema.Finite,
  overdue_count: Schema.Int,
});

const CountRowSchema = Schema.Struct({ cnt: PgBigIntSchema });

const AccountAllowanceRowSchema = Schema.Struct({
  active_accounts: PgBigIntSchema,
  free_allowance_taken: Schema.Boolean,
  paused_accounts: PgBigIntSchema,
  tier: Schema.String,
  workspace_id: Schema.String,
});

const ScaleSubscriptionRowSchema = Schema.Struct({
  connected_accounts: PgBigIntSchema,
  stripe_subscription_id: Schema.String,
  workspace_id: Schema.String,
});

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

const mapWorkspaceBillingOption = (
  maybe: Option.Option<typeof WorkspaceBillingRowSchema.Type>,
): WorkspaceBillingSnapshot | null => {
  if (Option.isNone(maybe)) {
    return null;
  }

  const row = maybe.value;

  return mapWorkspaceBillingSnapshot({
    billingEnabled: row.billing_enabled,
    boughtAsBusiness: row.bought_as_business === true,
    byoXAppConfigured: row.byo_x_app_configured,
    freeAllowanceTaken: row.free_allowance_taken,
    lastStripeEventCreated: row.last_stripe_event_created,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    tier: row.tier,
    workspaceId: row.workspace_id,
  });
};

const mapAuditEventRow = (row: typeof AuditEventRowSchema.Type): AuditEventRecord => ({
  action: row.action,
  actorId: row.actor_id,
  actorKind: row.actor_kind === "agent" || row.actor_kind === "system" ? row.actor_kind : "human",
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
});

const mapTokenRow = (row: typeof EncryptedTokenRowSchema.Type): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: row.access_token_ciphertext,
  accountKind: row.account_kind === "ad" ? "ad" : "social",
  accountRefId: row.account_ref_id,
  currency: row.currency ?? null,
  expiresAtMs: toMs(row.expires_at),
  externalAccountId: row.external_account_id,
  handle: row.handle,
  keepOnDowngrade: row.keep_on_downgrade === true,
  loginCustomerId: row.login_customer_id,
  oauthClientId: row.oauth_client_id ?? null,
  paused: row.paused === true,
  platform: row.platform,
  providerUserId: row.provider_user_id,
  refreshTokenCiphertext: row.refresh_token_ciphertext,
  scopes: row.scopes,
  serviceUrl: row.service_url,
  workspaceId: row.workspace_id,
  xAnalyticsOptIn: row.x_analytics_opt_in,
});

const mapOAuthStateRow = (
  row: typeof OAuthStateRowSchema.Type,
  nowMs: number,
): OAuthConnectStateRecord | null => {
  const expiresAtMs = toMs(row.expires_at) ?? 0;
  if (expiresAtMs <= nowMs) {
    return null;
  }

  return {
    codeVerifier: row.code_verifier,
    connectTokenHash: row.connect_token_hash,
    expiresAtMs,
    initiatedByUserId: row.initiated_by_user_id,
    kind: row.kind === "ad" ? "ad" : "social",
    provider: row.provider,
    redirectAfter: row.redirect_after,
    state: row.state,
    workspaceId: row.workspace_id,
  };
};

const mapMediaAssetRow = (row: typeof MediaAssetRowSchema.Type): MediaAssetRecord => ({
  byteSize: row.byte_size,
  contentType: row.content_type,
  createdAtIso: toIso(row.created_at),
  fileName: row.file_name,
  mediaAssetId: row.media_asset_id,
  objectKey: row.object_key,
  publicUrl: row.public_url,
  workspaceId: row.workspace_id,
});

const mapMembershipRow = (row: typeof MembershipRowSchema.Type): WorkspaceMembershipRecord => ({
  email: row.email,
  mfaEnabled: row.mfa_enabled,
  name: row.name,
  role: isWorkspaceRole(row.role) ? row.role : "editor",
  userId: row.user_id,
  workspaceId: row.workspace_id,
});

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

const mapScheduledJobRow = (
  row: typeof ScheduledJobRowSchema.Type,
  fallbackNowMs: number,
  forcedKind?: ScheduledJobKind,
): ScheduledJobRecord => ({
  attempts: row.attempts,
  fingerprint: row.fingerprint,
  id: row.id,
  kind: forcedKind ?? (isScheduledJobKind(row.kind) ? row.kind : "publishPost"),
  lastError: row.last_error,
  maxAttempts: row.max_attempts,
  payloadJson: row.payload_json,
  runAtMs: toMs(row.run_at) ?? fallbackNowMs,
  status: isScheduledJobStatus(row.status) ? row.status : "pending",
  targetRef: row.target_ref,
  workspaceId: row.workspace_id,
});

const mapAndSortScheduledJobRows = (
  rows: readonly (typeof ScheduledJobRowSchema.Type)[],
  fallbackNowMs: number,
  kind: ScheduledJobKind,
): readonly ScheduledJobRecord[] =>
  rows
    .map((row) => mapScheduledJobRow(row, fallbackNowMs, kind))
    .toSorted((left, right) => {
      if (left.runAtMs !== right.runAtMs) {
        return left.runAtMs - right.runAtMs;
      }
      if (left.id < right.id) {
        return -1;
      }
      if (left.id > right.id) {
        return 1;
      }

      return 0;
    });

/**
 * Live PostgreSQL 18 `OperationalStore` backed by `@effect/sql-pg/PgClient` (`SqlClient`).
 */
export const OperationalStorePostgres: Layer.Layer<
  OperationalStore,
  OperationalStoreError,
  SqlClient | WriterFence
> = Layer.effect(
  OperationalStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const fence = yield* WriterFence;
    const jobWake = makeJobWake<ScheduledJobKind>();

    yield* ensureOperationalTables(sql);
    yield* ensurePlatformTables(sql).pipe(Effect.mapError(mapSqlError));

    const findExistingFingerprint = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: FingerprintStatusRowSchema,
      execute: (fingerprint) =>
        sql`SELECT post_id, confirmed, target_id FROM peal_publish_fingerprints WHERE fingerprint = ${fingerprint} LIMIT 1`,
    });

    const findActiveFingerprint = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: FingerprintStatusRowSchema,
      execute: (fingerprint) =>
        sql`SELECT post_id, confirmed, target_id FROM peal_publish_fingerprints WHERE fingerprint = ${fingerprint} AND expires_at > now() LIMIT 1`,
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
      execute: (request) =>
        sql`
          INSERT INTO peal_publish_fingerprints (fingerprint, workspace_id, post_id, target_id, confirmed, expires_at)
          VALUES (${request.fingerprint}, ${request.workspaceId}, ${request.postId}, ${request.targetId}, false, now() + (${request.ttlMs} * interval '1 millisecond'))
          ON CONFLICT (fingerprint) DO UPDATE SET
            workspace_id = excluded.workspace_id,
            post_id = excluded.post_id,
            target_id = excluded.target_id,
            confirmed = false,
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

    /**
     * Whether the workspace's founding owner also founded an older Free workspace. The founder is the
     * earliest owner, so inviting a co-owner who has a Free workspace changes nothing.
     */
    const freeAllowanceTaken = (workspaceId: Fragment) => {
      const founderOf = (id: Fragment) => sql`(
        SELECT f.user_id FROM peal_workspace_memberships f
        WHERE f.workspace_id = ${id} AND f.role = 'owner'
        ORDER BY f.created_at ASC, f.user_id ASC
        LIMIT 1
      )`;

      return sql`EXISTS (
        SELECT 1
        FROM peal_workspace_memberships mine
        INNER JOIN peal_workspace_memberships older
          ON older.user_id = mine.user_id
          AND older.role = 'owner'
          AND (older.created_at, older.workspace_id) < (mine.created_at, mine.workspace_id)
        INNER JOIN peal_workspace_billing older_billing
          ON older_billing.workspace_id = older.workspace_id
          AND older_billing.billing_enabled
          AND older_billing.tier = 'free'
        WHERE mine.workspace_id = ${workspaceId}
          AND mine.user_id = ${founderOf(workspaceId)}
          AND older.user_id = ${founderOf(sql`older.workspace_id`)}
      )`;
    };

    /** Who a workspace shares its part of the job slots with, as `getShareHolder` describes. */
    const shareHolderOf = (workspaceId: Fragment) => sql`COALESCE(
      (
        SELECT 'user:' || f.user_id
        FROM peal_workspace_billing b
        INNER JOIN peal_workspace_memberships f
          ON f.workspace_id = b.workspace_id AND f.role = 'owner'
        WHERE b.workspace_id = ${workspaceId} AND b.billing_enabled AND b.tier = 'free'
        ORDER BY f.created_at ASC, f.user_id ASC
        LIMIT 1
      ),
      ${workspaceId}
    )`;

    const getShareHolderQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ holder: Schema.String }),
      execute: (workspaceId) => sql`SELECT ${shareHolderOf(sql`${workspaceId}::text`)} AS holder`,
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
            b.last_stripe_event_created AS billing_last_stripe_event_created,
            (
              SELECT COUNT(*)::int
              FROM peal_oauth_tokens t
              WHERE t.workspace_id = k.workspace_id AND t.account_kind = 'social' AND NOT t.paused
            ) AS active_social_count,
            ${freeAllowanceTaken(sql`k.workspace_id`)} AS billing_free_allowance_taken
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
      execute: (request) =>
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
            b.last_stripe_event_created AS billing_last_stripe_event_created,
            (
              SELECT COUNT(*)::int
              FROM peal_oauth_tokens t
              WHERE t.workspace_id = m.workspace_id AND t.account_kind = 'social' AND NOT t.paused
            ) AS active_social_count,
            ${freeAllowanceTaken(sql`m.workspace_id`)} AS billing_free_allowance_taken
          FROM peal_workspace_memberships m
          LEFT JOIN peal_workspace_billing b
            ON b.workspace_id = m.workspace_id
          WHERE m.user_id = ${request.userId}
          ${request.requestedWorkspaceId !== undefined ? sql`AND m.workspace_id = ${request.requestedWorkspaceId}` : sql``}
          ORDER BY m.workspace_id ASC
          LIMIT 1
        `,
    });

    const isDueJob = sql`
      (
        (job.status = 'pending' AND job.run_at <= now())
        OR (
          job.status = 'running'
          AND job.lease_expires_at IS NOT NULL
          AND job.lease_expires_at <= now()
          AND job.attempts < job.max_attempts
        )
      )
    `;

    const claimDueJobsQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        independentServers: Schema.Int,
        kind: Schema.String,
        leaseMs: Schema.Finite,
        limit: Schema.Finite,
        perWorkspace: Schema.Int,
      }),
      Result: ScheduledJobRowSchema,
      execute: (request) =>
        sql`
          WITH running AS (
            SELECT workspace_id, COUNT(*)::int AS jobs
            FROM peal_scheduled_jobs
            WHERE kind = ${request.kind} AND status = 'running' AND lease_expires_at > now()
            GROUP BY workspace_id
          ),
          recent AS (
            SELECT workspace_id, served_at
            FROM peal_job_turns
            WHERE kind = ${request.kind} AND served_at > now() - interval '1 hour'
          ),
          holders AS MATERIALIZED (
            SELECT active.workspace_id, ${shareHolderOf(sql`active.workspace_id`)} AS holder
            FROM (
              SELECT job.workspace_id
              FROM peal_scheduled_jobs job
              WHERE job.kind = ${request.kind} AND ${isDueJob}
              UNION SELECT workspace_id FROM running
              UNION SELECT workspace_id FROM recent
            ) active
          ),
          holder_turns AS (
            SELECT
              holders.holder,
              COALESCE(SUM(running.jobs), 0) AS running_jobs,
              MAX(recent.served_at) AS served_at
            FROM holders
            LEFT JOIN running ON running.workspace_id = holders.workspace_id
            LEFT JOIN recent ON recent.workspace_id = holders.workspace_id
            GROUP BY holders.holder
          ),
          independent AS (
            SELECT DISTINCT workspace_id
            FROM peal_oauth_tokens
            WHERE service_url <> ${BLUESKY_ENTRYWAY_ORIGIN}
              AND service_url NOT LIKE ${`https://%${BLUESKY_HOSTED_PDS_SUFFIX}`}
          ),
          turns AS (
            SELECT
              job.id,
              GREATEST(job.run_at, job.created_at) AS due_since,
              holder_turns.served_at,
              independent.workspace_id IS NOT NULL AS is_independent,
              holder_turns.running_jobs
                + ROW_NUMBER() OVER (PARTITION BY holders.holder ORDER BY job.run_at, job.id) AS turn
            FROM peal_scheduled_jobs job
            JOIN holders ON holders.workspace_id = job.workspace_id
            JOIN holder_turns ON holder_turns.holder = holders.holder
            LEFT JOIN independent ON independent.workspace_id = job.workspace_id
            WHERE job.kind = ${request.kind} AND ${isDueJob}
          ),
          shared AS (
            SELECT
              id,
              turn,
              served_at,
              due_since,
              is_independent,
              ROW_NUMBER() OVER (
                PARTITION BY is_independent
                ORDER BY turn, served_at NULLS FIRST, due_since, id
              ) AS place
            FROM turns
            WHERE turn <= ${request.perWorkspace}
          ),
          picked AS (
            SELECT job.id, job.workspace_id
            FROM peal_scheduled_jobs job
            JOIN shared ON shared.id = job.id
            WHERE ${isDueJob}
              AND (
                NOT shared.is_independent
                OR shared.place + (
                  SELECT COALESCE(SUM(running.jobs), 0)
                  FROM running
                  JOIN independent ON independent.workspace_id = running.workspace_id
                ) <= ${request.independentServers}
              )
            ORDER BY shared.turn, shared.served_at NULLS FIRST, shared.due_since, job.id
            LIMIT ${request.limit}
            FOR UPDATE OF job SKIP LOCKED
          ),
          served AS (
            INSERT INTO peal_job_turns (kind, workspace_id, served_at)
            SELECT DISTINCT ${request.kind}, workspace_id, now() FROM picked ORDER BY workspace_id
            ON CONFLICT (kind, workspace_id) DO UPDATE SET served_at = excluded.served_at
          )
          UPDATE peal_scheduled_jobs job
          SET
            status = 'running',
            attempts = attempts + 1,
            lease_expires_at = now() + (${request.leaseMs} * interval '1 millisecond'),
            updated_at = now()
          FROM picked
          WHERE job.id = picked.id
          RETURNING job.*
        `,
    });

    const countOverdueJobsQuery = SqlSchema.findOne({
      Request: Schema.Struct({ kind: Schema.String, overdueForMs: Schema.Finite }),
      Result: OverdueJobsRowSchema,
      execute: (request) => {
        const isOverdue = sql`
          kind = ${request.kind}
          AND run_at < now() - (${request.overdueForMs} * interval '1 millisecond')
          AND created_at < now() - (${request.overdueForMs} * interval '1 millisecond')
        `;

        // Two selects, because one with OR scans the whole table instead of the two partial indexes.
        return sql`
          SELECT
            COUNT(*)::int AS overdue_count,
            COALESCE(EXTRACT(EPOCH FROM now() - MIN(due_since)) * 1000, 0)::float8
              AS oldest_overdue_ms
          FROM (
            SELECT GREATEST(run_at, created_at) AS due_since
            FROM peal_scheduled_jobs
            WHERE status = 'pending' AND ${isOverdue}
            UNION ALL
            SELECT GREATEST(run_at, created_at) AS due_since
            FROM peal_scheduled_jobs
            WHERE status = 'running' AND ${isOverdue}
          ) overdue
        `;
      },
    });

    const reapPublishPostExpiredFinalAttemptJobsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ leaseMs: Schema.Finite, limit: Schema.Finite }),
      Result: ScheduledJobRowSchema,
      execute: (request) =>
        sql`
          UPDATE peal_scheduled_jobs
          SET
            lease_expires_at = now() + (${request.leaseMs} * interval '1 millisecond'),
            last_error = COALESCE(last_error, ${FINAL_ATTEMPT_LEASE_EXPIRED_ERROR}),
            updated_at = now()
          WHERE id IN (
            SELECT id FROM peal_scheduled_jobs
            WHERE kind = 'publishPost'
              AND status = 'running'
              AND lease_expires_at IS NOT NULL
              AND lease_expires_at <= now()
              AND attempts >= max_attempts
            ORDER BY run_at ASC
            LIMIT ${request.limit}
            FOR UPDATE SKIP LOCKED
          )
          RETURNING *
        `,
    });

    const isLastingJob = sql.in("kind", LASTING_JOB_KINDS);
    const settleExpiredFinalAttempt = sql`
      status = CASE WHEN ${isLastingJob} THEN 'pending' ELSE 'failed' END,
      attempts = CASE WHEN ${isLastingJob} THEN 0 ELSE attempts END,
      run_at = CASE
        WHEN ${isLastingJob} THEN now() + (${JOB_ROUND_DELAY_MS} * interval '1 millisecond')
        ELSE run_at
      END,
      lease_expires_at = NULL,
      last_error = COALESCE(last_error, ${FINAL_ATTEMPT_LEASE_EXPIRED_ERROR})
    `;

    const reapExpiredFinalAttemptJobsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ kind: Schema.String, limit: Schema.Finite }),
      Result: ScheduledJobRowSchema,
      execute: (request) =>
        sql`
          UPDATE peal_scheduled_jobs
          SET
            ${settleExpiredFinalAttempt},
            updated_at = now()
          WHERE id IN (
            SELECT id FROM peal_scheduled_jobs
            WHERE kind = ${request.kind}
              AND status = 'running'
              AND lease_expires_at IS NOT NULL
              AND lease_expires_at <= now()
              AND attempts >= max_attempts
            ORDER BY run_at ASC
            LIMIT ${request.limit}
            FOR UPDATE SKIP LOCKED
          )
          RETURNING *
        `,
    });

    const getJobQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: ScheduledJobRowSchema,
      execute: (jobId) => sql`SELECT * FROM peal_scheduled_jobs WHERE id = ${jobId} LIMIT 1`,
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
      execute: (request) =>
        sql`
          SELECT * FROM peal_media_assets
          WHERE workspace_id = ${request.workspaceId}
            AND media_asset_id = ${request.mediaAssetId}
            AND deleted_at IS NULL
          LIMIT 1
        `,
    });

    const listMediaAssetsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ limit: Schema.Finite, workspaceId: Schema.String }),
      Result: MediaAssetRowSchema,
      execute: (request) =>
        sql`
          SELECT * FROM peal_media_assets
          WHERE workspace_id = ${request.workspaceId} AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT ${request.limit}
        `,
    });

    const listMediaAssetsByIdsQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        mediaAssetIds: Schema.Array(Schema.String),
        workspaceId: Schema.String,
      }),
      Result: MediaAssetRowSchema,
      execute: (request) =>
        sql`
          SELECT * FROM peal_media_assets
          WHERE workspace_id = ${request.workspaceId}
            AND ${sql.in("media_asset_id", request.mediaAssetIds)}
            AND deleted_at IS NULL
        `,
    });

    const peekOAuthStateQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: OAuthStateRowSchema,
      execute: (state) =>
        sql`
          SELECT * FROM peal_oauth_states
          WHERE state = ${state}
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

    const consumeOAuthStateExpectedQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        kind: Schema.String,
        provider: Schema.String,
        state: Schema.String,
      }),
      Result: OAuthStateRowSchema,
      execute: (request) =>
        sql`
          DELETE FROM peal_oauth_states
          WHERE state = ${request.state}
            AND kind = ${request.kind}
            AND provider = ${request.provider}
          RETURNING *
        `,
    });

    const findWorkspaceBillingByCustomerIdQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: WorkspaceBillingRowSchema,
      execute: (stripeCustomerId) =>
        sql`
          SELECT b.*, ${freeAllowanceTaken(sql`b.workspace_id`)} AS free_allowance_taken
          FROM peal_workspace_billing b
          WHERE b.stripe_customer_id = ${stripeCustomerId}
          LIMIT 1
        `,
    });

    const getWorkspaceBillingQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: WorkspaceBillingRowSchema,
      execute: (workspaceId) =>
        sql`
          SELECT b.*, ${freeAllowanceTaken(sql`b.workspace_id`)} AS free_allowance_taken
          FROM peal_workspace_billing b
          WHERE b.workspace_id = ${workspaceId}
          LIMIT 1
        `,
    });

    const countWorkspaceTokensQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({ accountKind: Schema.String, workspaceId: Schema.String }),
      Result: CountRowSchema,
      execute: (request) =>
        sql`
          SELECT COUNT(*)::int AS cnt FROM peal_oauth_tokens
          WHERE workspace_id = ${request.workspaceId} AND account_kind = ${request.accountKind}
            AND NOT paused
        `,
    });

    const blueskyHostedPdsLike = `https://%${BLUESKY_HOSTED_PDS_SUFFIX}`;

    const listAllAdTokenAccountRefsQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: AdTokenAccountRefRowSchema,
      execute: () => sql`
        SELECT workspace_id, account_ref_id
        FROM peal_oauth_tokens
        WHERE account_kind = 'ad'
      `,
    });

    const listDistinctTokenWorkspacesQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: WorkspaceIdRowSchema,
      execute: () => sql`SELECT DISTINCT workspace_id FROM peal_oauth_tokens`,
    });

    const isIndependentServiceUrlSql = sql`(service_url IS NOT NULL AND service_url <> ${BLUESKY_ENTRYWAY_ORIGIN} AND service_url NOT LIKE ${blueskyHostedPdsLike})`;
    const isPlatformServiceUrlSql = sql`(service_url IS NULL OR service_url = ${BLUESKY_ENTRYWAY_ORIGIN} OR service_url LIKE ${blueskyHostedPdsLike})`;

    const listDistinctTokenWorkspacesForPartsQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        ads: Schema.Boolean,
        independentServers: Schema.Boolean,
        platforms: Schema.Boolean,
      }),
      Result: WorkspaceIdRowSchema,
      execute: (request) => {
        const clauses: Fragment[] = [];
        if (request.ads) {
          clauses.push(sql`account_kind = 'ad'`);
        }
        if (request.independentServers && request.platforms) {
          clauses.push(sql`account_kind = 'social'`);
        } else if (request.independentServers) {
          clauses.push(sql`(account_kind = 'social' AND ${isIndependentServiceUrlSql})`);
        } else if (request.platforms) {
          clauses.push(sql`(account_kind = 'social' AND ${isPlatformServiceUrlSql})`);
        }

        return sql`SELECT DISTINCT workspace_id FROM peal_oauth_tokens WHERE ${sql.or(clauses)}`;
      },
    });

    const listAccountAllowancesQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: AccountAllowanceRowSchema,
      execute: () => sql`
        SELECT b.workspace_id, b.tier,
          COUNT(*) FILTER (WHERE NOT t.paused)::int AS active_accounts,
          COUNT(*) FILTER (WHERE t.paused)::int AS paused_accounts,
          ${freeAllowanceTaken(sql`b.workspace_id`)} AS free_allowance_taken
        FROM peal_workspace_billing b
        INNER JOIN peal_oauth_tokens t
          ON t.workspace_id = b.workspace_id AND t.account_kind = 'social'
        WHERE b.billing_enabled
        GROUP BY b.workspace_id, b.tier
      `,
    });

    const listScaleSubscriptionsQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: ScaleSubscriptionRowSchema,
      execute: () => sql`
        SELECT b.workspace_id, b.stripe_subscription_id,
          COUNT(t.account_ref_id)::int AS connected_accounts
        FROM peal_workspace_billing b
        LEFT JOIN peal_oauth_tokens t
          ON t.workspace_id = b.workspace_id AND t.account_kind = 'social' AND NOT t.paused
        WHERE b.tier = 'scale' AND b.billing_enabled AND b.stripe_subscription_id IS NOT NULL
        GROUP BY b.workspace_id, b.stripe_subscription_id
      `,
    });

    const listDistinctWorkspacesQuery = SqlSchema.findAll({
      Request: Schema.Void,
      Result: WorkspaceIdRowSchema,
      execute: () => sql`
        SELECT workspace_id FROM peal_workspace_memberships
        UNION
        SELECT workspace_id FROM peal_oauth_tokens
        UNION
        SELECT workspace_id FROM peal_workspace_billing
      `,
    });

    const findStripeEventQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: EventIdRowSchema,
      execute: (eventId) =>
        sql`SELECT event_id FROM peal_stripe_events WHERE event_id = ${eventId}`,
    });

    const upsertTokenAlertQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        accountRefId: Schema.String,
        alertKey: Schema.String,
        cooldownMs: Schema.Finite,
        workspaceId: Schema.String,
      }),
      Result: AlertKeyRowSchema,
      execute: (request) =>
        sql`
          INSERT INTO peal_token_health_alerts (alert_key, workspace_id, account_ref_id, alerted_at)
          VALUES (${request.alertKey}, ${request.workspaceId}, ${request.accountRefId}, now())
          ON CONFLICT (alert_key) DO UPDATE SET
            alerted_at = now()
          WHERE peal_token_health_alerts.alerted_at <= now() - (${request.cooldownMs} * interval '1 millisecond')
          RETURNING alert_key
        `,
    });

    const findRecentTokenAlertQuery = SqlSchema.findAll({
      Request: Schema.Struct({ alertKey: Schema.String, withinMs: Schema.Finite }),
      Result: AlertKeyRowSchema,
      execute: (request) =>
        sql`
          SELECT alert_key FROM peal_token_health_alerts
          WHERE alert_key = ${request.alertKey}
            AND alerted_at > now() - (${request.withinMs} * interval '1 millisecond')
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
      execute: (request) =>
        sql`
          SELECT * FROM peal_workspace_memberships
          WHERE workspace_id = ${request.workspaceId} AND user_id = ${request.userId}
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
      execute: (request) =>
        sql`
          SELECT * FROM peal_audit_events
          WHERE workspace_id = ${request.workspaceId}
          ORDER BY created_at DESC
          LIMIT ${request.limit}
        `,
    });

    // Repeats the terms of idx_peal_audit_events_deauthorized, or PostgreSQL can't use it.
    const listDeauthorizationsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ action: Schema.String, asidHash: Schema.String }),
      Result: AuditEventRowSchema,
      execute: (request) =>
        sql`
          SELECT * FROM peal_audit_events
          WHERE action IN ('compliance.meta.deauthorized', 'compliance.threads.deauthorized')
            AND substring(metadata_json FROM '"asidHash":"([^"]+)"') = ${request.asidHash}
            AND action = ${request.action}
        `,
    });

    const scrubDeauthorizationAsidHashQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({ action: Schema.String, asidHash: Schema.String }),
      Result: Schema.Struct({ scrubbed_count: Schema.Finite }),
      execute: (request) =>
        sql`
          WITH scrubbed AS (
            UPDATE peal_audit_events
            SET metadata_json = (metadata_json::jsonb - 'asidHash')::text
            WHERE action IN ('compliance.meta.deauthorized', 'compliance.threads.deauthorized')
              AND substring(metadata_json FROM '"asidHash":"([^"]+)"') = ${request.asidHash}
              AND action = ${request.action}
            RETURNING id
          )
          SELECT count(*)::int AS scrubbed_count FROM scrubbed
        `,
    });

    const listDeveloperLogsQuery = SqlSchema.findAll({
      Request: Schema.Struct({ limit: Schema.Finite, workspaceId: Schema.String }),
      Result: DeveloperLogRowSchema,
      execute: (request) =>
        sql`
          SELECT * FROM peal_developer_logs
          WHERE workspace_id = ${request.workspaceId}
          ORDER BY created_at DESC
          LIMIT ${request.limit}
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
      execute: (userId) =>
        sql`
          SELECT * FROM peal_workspace_memberships
          WHERE user_id = ${userId}
          ORDER BY created_at ASC, workspace_id ASC
        `,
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

    const listErasingWorkspaceIdsQuery = SqlSchema.findAll({
      Request: Schema.Array(Schema.String),
      Result: WorkspaceIdRowSchema,
      execute: (workspaceIds) =>
        sql`
          SELECT DISTINCT workspace_id
          FROM peal_scheduled_jobs
          WHERE kind = 'erasure' AND ${sql.in("workspace_id", workspaceIds)}
        `,
    });

    const listWorkspaceMemberRolesQuery = SqlSchema.findAll({
      Request: Schema.Array(Schema.String),
      Result: MembershipRoleRowSchema,
      execute: (workspaceIds) =>
        sql`
          SELECT workspace_id, user_id, role
          FROM peal_workspace_memberships
          WHERE ${sql.in("workspace_id", workspaceIds)}
          ORDER BY workspace_id ASC, user_id ASC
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

    const saveMemberProfileQuery = SqlSchema.findOne({
      Request: Schema.Struct({
        email: Schema.String,
        mfaEnabled: Schema.Boolean,
        name: Schema.String,
        role: Schema.String,
        userId: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: SavedMemberProfileRowSchema,
      // A row written by this statement has no `xmax`; one it updated carries its own lock.
      execute: (record) =>
        sql`
          INSERT INTO peal_workspace_memberships (workspace_id, user_id, role, email, name, mfa_enabled, updated_at)
          VALUES (${record.workspaceId}, ${record.userId}, ${record.role}, ${record.email}, ${record.name}, ${record.mfaEnabled}, now())
          ON CONFLICT (workspace_id, user_id) DO UPDATE SET
            email = excluded.email,
            name = excluded.name,
            updated_at = now()
          RETURNING role, (xmax = 0) AS added
        `,
    });

    const listWorkspaceTokensQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        accountKind: Schema.optional(Schema.Literals(["ad", "social"])),
        serverScope: Schema.optional(Schema.Literals(["all", "independent", "platforms"])),
        workspaceId: Schema.String,
      }),
      Result: EncryptedTokenRowSchema,
      execute: (request) => {
        let scopeClause = sql``;
        if (request.serverScope === "independent") {
          scopeClause = sql`AND ${isIndependentServiceUrlSql}`;
        } else if (request.serverScope === "platforms") {
          scopeClause = sql`AND ${isPlatformServiceUrlSql}`;
        }

        return sql`
          SELECT * FROM peal_oauth_tokens
          WHERE workspace_id = ${request.workspaceId}
          ${request.accountKind !== undefined ? sql`AND account_kind = ${request.accountKind}` : sql``}
          ${scopeClause}
        `;
      },
    });

    const takeMailAllowanceQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        dayStartIso: Schema.String,
        key: Schema.String,
        limit: Schema.Finite,
      }),
      Result: Schema.Struct({ sent: Schema.Finite }),
      execute: (request) =>
        sql`
          INSERT INTO peal_mail_allowances (allowance_key, day_start, sent)
          SELECT ${request.key}, ${request.dayStartIso}::timestamptz, 1
          WHERE ${request.limit}::int >= 1
          ON CONFLICT (allowance_key, day_start) DO UPDATE SET
            sent = peal_mail_allowances.sent + 1
          WHERE peal_mail_allowances.sent < ${request.limit}::int
          RETURNING sent
        `,
    });

    const pruneMailAllowancesQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (beforeIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_mail_allowances
            WHERE day_start < ${beforeIso}::timestamptz
            RETURNING allowance_key
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneExpiredOAuthStatesQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (nowIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_oauth_states
            WHERE state IN (
              SELECT state FROM peal_oauth_states
              WHERE expires_at <= ${nowIso}::timestamptz
              LIMIT 5000
            )
            RETURNING state
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneExpiredPublishFingerprintsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (nowIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_publish_fingerprints
            WHERE fingerprint IN (
              SELECT fingerprint FROM peal_publish_fingerprints
              WHERE expires_at <= ${nowIso}::timestamptz
              LIMIT 5000
            )
            RETURNING fingerprint
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneOldDeveloperLogsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_developer_logs
            WHERE id IN (
              SELECT id FROM peal_developer_logs
              WHERE created_at < ${cutoffIso}::timestamptz
              LIMIT 5000
            )
            RETURNING id
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneOldScheduledJobsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_scheduled_jobs
            WHERE id IN (
              SELECT id FROM peal_scheduled_jobs
              WHERE status IN ('completed', 'failed', 'cancelled')
                AND updated_at < ${cutoffIso}::timestamptz
              LIMIT 5000
            )
            RETURNING id
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneOldWebhookDeliveriesQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_webhook_deliveries
            WHERE id IN (
              SELECT id FROM peal_webhook_deliveries
              WHERE created_at < ${cutoffIso}::timestamptz
              LIMIT 5000
            )
            RETURNING id
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneExpiredVisitorTokensQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_visitor_tokens
            WHERE token_hash IN (
              SELECT token_hash FROM peal_visitor_tokens
              WHERE expires_at < ${cutoffIso}::timestamptz
                 OR (revoked = true AND created_at < ${cutoffIso}::timestamptz)
              LIMIT 5000
            )
            RETURNING token_hash
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneSoftDeletedMediaAssetsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_media_assets
            WHERE (workspace_id, media_asset_id) IN (
              SELECT workspace_id, media_asset_id FROM peal_media_assets
              WHERE deleted_at IS NOT NULL
                AND deleted_at < ${cutoffIso}::timestamptz
              LIMIT 5000
            )
            RETURNING media_asset_id
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const pruneOldStripeEventsQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ deleted_count: Schema.Finite }),
      execute: (cutoffIso) =>
        sql`
          WITH deleted AS (
            DELETE FROM peal_stripe_events
            WHERE event_id IN (
              SELECT event_id FROM peal_stripe_events
              WHERE processed_at < ${cutoffIso}::timestamptz
              LIMIT 5000
            )
            RETURNING event_id
          )
          SELECT count(*)::int AS deleted_count FROM deleted
        `,
    });

    const upsertOAuthAppQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        clientId: Schema.String,
        createdAtIso: Schema.String,
        createdByUserId: Schema.String,
        id: Schema.String,
        name: Schema.String,
        redirectUri: Schema.String,
        scopesJson: Schema.String,
        status: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: IdRowSchema,
      execute: (app) =>
        sql`
          INSERT INTO peal_oauth_apps (id, workspace_id, client_id, name, redirect_uri, scopes_json, status, created_by_user_id, created_at)
          VALUES (${app.id}, ${app.workspaceId}, ${app.clientId}, ${app.name}, ${app.redirectUri}, ${app.scopesJson}, ${app.status}, ${app.createdByUserId}, COALESCE(NULLIF(${app.createdAtIso}, '')::timestamptz, now()))
          ON CONFLICT (id) DO UPDATE SET
            name = excluded.name,
            redirect_uri = excluded.redirect_uri,
            scopes_json = excluded.scopes_json,
            status = excluded.status
          WHERE peal_oauth_apps.workspace_id = excluded.workspace_id
          RETURNING id
        `,
    });

    const upsertApiKeyQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        createdAtIso: Schema.String,
        id: Schema.String,
        lastUsedAtIso: Schema.NullOr(Schema.String),
        name: Schema.String,
        prefix: Schema.String,
        revoked: Schema.Boolean,
        role: Schema.String,
        scopesJson: Schema.String,
        secretHash: Schema.String,
        userId: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: IdRowSchema,
      execute: (record) =>
        sql`
          INSERT INTO peal_api_keys (id, workspace_id, user_id, role, name, prefix, secret_hash, scopes_json, revoked, last_used_at, created_at)
          VALUES (
            ${record.id}, ${record.workspaceId}, ${record.userId}, ${record.role}, ${record.name},
            ${record.prefix}, ${record.secretHash}, ${record.scopesJson}, ${record.revoked},
            ${record.lastUsedAtIso}::timestamptz,
            COALESCE(NULLIF(${record.createdAtIso}, '')::timestamptz, now())
          )
          ON CONFLICT (id) DO UPDATE SET
            role = excluded.role,
            name = excluded.name,
            prefix = excluded.prefix,
            secret_hash = excluded.secret_hash,
            scopes_json = excluded.scopes_json,
            revoked = peal_api_keys.revoked OR excluded.revoked,
            last_used_at = COALESCE(excluded.last_used_at, peal_api_keys.last_used_at)
          WHERE peal_api_keys.workspace_id = excluded.workspace_id
          RETURNING id
        `,
    });

    const findConnectedTokenQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        accountKind: Schema.String,
        externalAccountId: Schema.String,
        platform: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: EncryptedTokenRowSchema,
      execute: (request) =>
        sql`
          SELECT * FROM peal_oauth_tokens
          WHERE workspace_id = ${request.workspaceId}
            AND account_kind = ${request.accountKind}
            AND platform = ${request.platform}
            AND external_account_id = ${request.externalAccountId}
          ORDER BY created_at
          LIMIT 1
        `,
    });

    const upsertEncryptedTokenQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        accessTokenCiphertext: Schema.String,
        accountKind: Schema.String,
        accountRefId: Schema.String,
        currency: Schema.NullOr(Schema.String),
        expiresAtIso: Schema.NullOr(Schema.String),
        externalAccountId: Schema.String,
        handle: Schema.String,
        loginCustomerId: Schema.NullOr(Schema.String),
        oauthClientId: Schema.NullOr(Schema.String),
        platform: Schema.String,
        providerUserId: Schema.NullOr(Schema.String),
        refreshTokenCiphertext: Schema.NullOr(Schema.String),
        scopes: Schema.String,
        serviceUrl: Schema.NullOr(Schema.String),
        workspaceId: Schema.String,
        xAnalyticsOptIn: Schema.Boolean,
      }),
      Result: AccountRefIdRowSchema,
      execute: (record) =>
        sql`
          INSERT INTO peal_oauth_tokens (
            account_ref_id, workspace_id, account_kind, platform, external_account_id,
            provider_user_id, handle, access_token_ciphertext, refresh_token_ciphertext,
            service_url, login_customer_id, currency, oauth_client_id, scopes, x_analytics_opt_in, expires_at, updated_at
          )
          VALUES (
            ${record.accountRefId}, ${record.workspaceId}, ${record.accountKind}, ${record.platform},
            ${record.externalAccountId}, ${record.providerUserId}, ${record.handle},
            ${record.accessTokenCiphertext}, ${record.refreshTokenCiphertext}, ${record.serviceUrl},
            ${record.loginCustomerId}, ${record.currency}, ${record.oauthClientId}, ${record.scopes}, ${record.xAnalyticsOptIn},
            ${record.expiresAtIso}::timestamptz, now()
          )
          ON CONFLICT (account_ref_id) DO UPDATE SET
            account_kind = excluded.account_kind,
            platform = excluded.platform,
            external_account_id = excluded.external_account_id,
            provider_user_id = COALESCE(excluded.provider_user_id, peal_oauth_tokens.provider_user_id),
            handle = excluded.handle,
            access_token_ciphertext = excluded.access_token_ciphertext,
            refresh_token_ciphertext = excluded.refresh_token_ciphertext,
            service_url = excluded.service_url,
            login_customer_id = excluded.login_customer_id,
            currency = COALESCE(excluded.currency, peal_oauth_tokens.currency),
            oauth_client_id = COALESCE(excluded.oauth_client_id, peal_oauth_tokens.oauth_client_id),
            scopes = excluded.scopes,
            x_analytics_opt_in = excluded.x_analytics_opt_in,
            expires_at = excluded.expires_at,
            updated_at = now()
          WHERE peal_oauth_tokens.workspace_id = excluded.workspace_id
          RETURNING account_ref_id
        `,
    });

    const replaceEncryptedTokenQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        accessTokenCiphertext: Schema.String,
        accountRefId: Schema.String,
        currency: Schema.NullOr(Schema.String),
        expectedAccessTokenCiphertext: Schema.NullOr(Schema.String),
        expiresAtIso: Schema.NullOr(Schema.String),
        externalAccountId: Schema.String,
        handle: Schema.String,
        loginCustomerId: Schema.NullOr(Schema.String),
        oauthClientId: Schema.NullOr(Schema.String),
        providerUserId: Schema.NullOr(Schema.String),
        refreshTokenCiphertext: Schema.NullOr(Schema.String),
        scopes: Schema.String,
        serviceUrl: Schema.NullOr(Schema.String),
        workspaceId: Schema.String,
      }),
      Result: AccountRefIdRowSchema,
      execute: (record) =>
        sql`
          UPDATE peal_oauth_tokens
          SET external_account_id = ${record.externalAccountId},
              provider_user_id = COALESCE(${record.providerUserId}, provider_user_id),
              handle = ${record.handle},
              access_token_ciphertext = ${record.accessTokenCiphertext},
              refresh_token_ciphertext = ${record.refreshTokenCiphertext},
              service_url = ${record.serviceUrl},
              login_customer_id = ${record.loginCustomerId},
              currency = COALESCE(${record.currency}, currency),
              oauth_client_id = COALESCE(${record.oauthClientId}, oauth_client_id),
              scopes = ${record.scopes},
              expires_at = ${record.expiresAtIso}::timestamptz,
              updated_at = now()
          WHERE account_ref_id = ${record.accountRefId}
            AND workspace_id = ${record.workspaceId}
            AND (
              ${record.expectedAccessTokenCiphertext}::text IS NULL
              OR access_token_ciphertext = ${record.expectedAccessTokenCiphertext}
            )
          RETURNING account_ref_id
        `,
    });

    /** Held until the transaction ends, so accounts are counted and added one at a time. */
    const lockWorkspaceAccounts = (workspaceId: string, accountKind: "ad" | "social") => sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`peal_connect_account:${workspaceId}:${accountKind}`}, 0)
      )
    `;

    const isAccountLimitReached = (
      workspaceId: string,
      accountKind: "ad" | "social",
      maxAccounts: number | null,
    ) =>
      maxAccounts === null
        ? Effect.succeed(false)
        : countWorkspaceTokensQuery({ accountKind, workspaceId }).pipe(
            Effect.map(
              (counted) => (Option.isSome(counted) ? Number(counted.value.cnt) : 0) >= maxAccounts,
            ),
          );

    const claimConnectSessionQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        lapsedIso: Schema.String,
        nowIso: Schema.String,
        tokenHash: Schema.String,
      }),
      Result: TokenHashRowSchema,
      execute: (request) =>
        sql`
          UPDATE peal_visitor_tokens
          SET claimed_at = ${request.nowIso}::timestamptz
          WHERE token_hash = ${request.tokenHash}
            AND kind = 'connect'
            AND revoked = false
            AND (claimed_at IS NULL OR claimed_at <= ${request.lapsedIso}::timestamptz)
            AND expires_at > ${request.nowIso}::timestamptz
          RETURNING token_hash
        `,
    });

    const upsertEncryptedToken = Effect.fn(function* (record: EncryptedOAuthTokenRecord) {
      const rows = yield* upsertEncryptedTokenQuery({
        accessTokenCiphertext: record.accessTokenCiphertext,
        accountKind: record.accountKind,
        accountRefId: record.accountRefId,
        currency: record.currency ?? null,
        expiresAtIso: record.expiresAtMs !== null ? isoFromMs(record.expiresAtMs) : null,
        externalAccountId: record.externalAccountId,
        handle: record.handle,
        loginCustomerId: record.loginCustomerId,
        oauthClientId: record.oauthClientId ?? null,
        platform: record.platform,
        providerUserId: record.providerUserId ?? null,
        refreshTokenCiphertext: record.refreshTokenCiphertext,
        scopes: record.scopes,
        serviceUrl: record.serviceUrl,
        workspaceId: record.workspaceId,
        xAnalyticsOptIn: record.xAnalyticsOptIn,
      });
      if (rows.length === 0) {
        return yield* new OperationalStoreError({
          reason: `OAuth token "${record.accountRefId}" belongs to another workspace`,
        });
      }
    });

    const upsertVisitorTokenQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        expiresAtIso: Schema.String,
        kind: Schema.String,
        metadataJson: Schema.String,
        resourceId: Schema.String,
        revoked: Schema.Boolean,
        tokenHash: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: TokenHashRowSchema,
      execute: (record) =>
        sql`
          INSERT INTO peal_visitor_tokens (
            token_hash, workspace_id, kind, resource_id, metadata_json, revoked, expires_at
          )
          VALUES (
            ${record.tokenHash}, ${record.workspaceId}, ${record.kind}, ${record.resourceId},
            ${record.metadataJson}, ${record.revoked}, ${record.expiresAtIso}::timestamptz
          )
          ON CONFLICT (token_hash) DO UPDATE SET
            metadata_json = excluded.metadata_json,
            revoked = peal_visitor_tokens.revoked OR excluded.revoked,
            expires_at = excluded.expires_at
          WHERE peal_visitor_tokens.workspace_id = excluded.workspace_id
          RETURNING token_hash
        `,
    });

    const upsertWebhookEndpointQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        eventsJson: Schema.String,
        id: Schema.String,
        revoked: Schema.Boolean,
        secretCiphertext: Schema.String,
        url: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: IdRowSchema,
      execute: (record) =>
        sql`
          INSERT INTO peal_webhook_endpoints (id, workspace_id, url, secret_ciphertext, events_json, revoked)
          VALUES (${record.id}, ${record.workspaceId}, ${record.url}, ${record.secretCiphertext}, ${record.eventsJson}, ${record.revoked})
          ON CONFLICT (id) DO UPDATE SET
            url = excluded.url,
            secret_ciphertext = excluded.secret_ciphertext,
            events_json = excluded.events_json,
            revoked = peal_webhook_endpoints.revoked OR excluded.revoked
          WHERE peal_webhook_endpoints.workspace_id = excluded.workspace_id
          RETURNING id
        `,
    });

    const advanceSyncMarkQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        allowSameVersion: Schema.Boolean,
        key: Schema.String,
        version: Schema.Finite,
        workspaceId: Schema.String,
      }),
      Result: Schema.Struct({ mark_key: Schema.String }),
      execute: (mark) => sql`
        INSERT INTO peal_domain_sync_marks (mark_key, workspace_id, version)
        VALUES (${mark.key}, ${mark.workspaceId}, ${mark.version})
        ON CONFLICT (mark_key) DO UPDATE SET
          version = excluded.version,
          workspace_id = excluded.workspace_id,
          updated_at = now()
        WHERE peal_domain_sync_marks.version < excluded.version
          OR (${mark.allowSameVersion}::boolean AND peal_domain_sync_marks.version = excluded.version)
        RETURNING mark_key
      `,
    });

    const syncMarkAheadQuery = SqlSchema.findOneOption({
      Request: Schema.Struct({
        allowSameVersion: Schema.Boolean,
        key: Schema.String,
        version: Schema.Finite,
      }),
      Result: Schema.Struct({ mark_key: Schema.String }),
      execute: (mark) => sql`
        SELECT mark_key FROM peal_domain_sync_marks
        WHERE mark_key = ${mark.key}
          AND (version > ${mark.version}
            OR (NOT ${mark.allowSameVersion}::boolean AND version = ${mark.version}))
      `,
    });

    const listSyncMarksByPrefixQuery = SqlSchema.findAll({
      Request: Schema.String,
      Result: Schema.Struct({ mark_key: Schema.String, workspace_id: Schema.String }),
      execute: (prefix) => sql`
        SELECT mark_key, workspace_id
        FROM peal_domain_sync_marks
        WHERE starts_with(mark_key, ${prefix})
      `,
    });

    const insertMediaAssetQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        byteSize: Schema.Finite,
        contentType: Schema.String,
        createdAtIso: Schema.String,
        fileName: Schema.String,
        mediaAssetId: Schema.String,
        objectKey: Schema.String,
        publicUrl: Schema.String,
        workspaceId: Schema.String,
      }),
      Result: Schema.Struct({ media_asset_id: Schema.String }),
      execute: (record) =>
        sql`
          INSERT INTO peal_media_assets (
            workspace_id, media_asset_id, file_name, content_type, byte_size, object_key, public_url, created_at
          )
          VALUES (
            ${record.workspaceId}, ${record.mediaAssetId}, ${record.fileName}, ${record.contentType},
            ${record.byteSize}, ${record.objectKey}, ${record.publicUrl}, ${record.createdAtIso}::timestamptz
          )
          ON CONFLICT (workspace_id, media_asset_id) DO NOTHING
          RETURNING media_asset_id
        `,
    });

    const getMetaDeletionRequestQuery = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: MetaDeletionRequestRowSchema,
      execute: (confirmationCode) =>
        sql`
          SELECT confirmation_code, provider, status, accounts_disconnected, created_at, completed_at
          FROM peal_meta_deletion_requests
          WHERE confirmation_code = ${confirmationCode}
        `,
    });

    return {
      jobWake,
      // The mark's row lock orders concurrent syncs of one record; the transaction keeps the
      // mark and the writes together, so a failed write leaves nothing behind and can be retried.
      applyAtVersion: (mark, apply) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const advanced = yield* advanceSyncMarkQuery({
                allowSameVersion: mark.allowSameVersion ?? false,
                key: mark.key,
                version: mark.version,
                workspaceId: mark.workspaceId,
              }).pipe(Effect.mapError(mapSqlError));
              if (Option.isNone(advanced)) {
                return false;
              }

              yield* apply;

              return true;
            }),
          )
          .pipe(
            Effect.mapError((error) => (SqlError.isSqlError(error) ? mapSqlError(error) : error)),
          ),

      cancelJob: (workspaceId, jobId) =>
        sql`
          DELETE FROM peal_scheduled_jobs
          WHERE id = ${jobId} AND workspace_id = ${workspaceId} AND status <> 'completed'
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      deleteCompletedJob: (workspaceId, jobId) =>
        sql`
          DELETE FROM peal_scheduled_jobs
          WHERE id = ${jobId} AND workspace_id = ${workspaceId} AND status = 'completed'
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
            return {
              confirmed: false,
              duplicate: false,
              existingPostId: null,
              existingTargetId: null,
            };
          }

          const existing = yield* findExistingFingerprint(fingerprint);

          return {
            confirmed: Option.isSome(existing) ? existing.value.confirmed : false,
            duplicate: true,
            existingPostId: Option.isSome(existing) ? existing.value.post_id : null,
            existingTargetId: Option.isSome(existing) ? existing.value.target_id : null,
          };
        }).pipe(Effect.mapError(mapSqlError)),

      confirmPublishFingerprint: ({ workspaceId, fingerprint }) =>
        sql`
          UPDATE peal_publish_fingerprints
          SET confirmed = true
          WHERE fingerprint = ${fingerprint}
            AND workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      checkUserDeletionSafety: (userId) =>
        Effect.gen(function* (): Effect.fn.Return<
          UserDeletionSafetyResult,
          SqlError.SqlError | Schema.SchemaError
        > {
          const workspaceRows = yield* listUserWorkspaceIdsQuery(userId);
          const workspaceIds = workspaceRows.map((row) => row.workspace_id);
          if (Array.isReadonlyArrayEmpty(workspaceIds)) {
            return { allowed: true, survivingOwnersByWorkspace: {}, workspaceIds };
          }

          const [memberRows, erasingRows] = yield* Effect.all(
            [
              listWorkspaceMemberRolesQuery(workspaceIds),
              listErasingWorkspaceIdsQuery(workspaceIds),
            ],
            { concurrency: 2 },
          );
          const safety = evaluateUserDeletionSafety(
            userId,
            memberRows.map((row) => ({
              role: row.role,
              userId: row.user_id,
              workspaceId: row.workspace_id,
            })),
            new Set(erasingRows.map((row) => row.workspace_id)),
          );

          if (safety.blockedWorkspaceIds.length > 0) {
            return { allowed: false, blockedWorkspaceIds: safety.blockedWorkspaceIds };
          }

          return {
            allowed: true,
            survivingOwnersByWorkspace: safety.survivingOwnersByWorkspace,
            workspaceIds,
          };
        }).pipe(Effect.mapError(mapSqlError)),

      getPublishFingerprint: (fingerprint) =>
        findActiveFingerprint(fingerprint).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (opt) =>
              Option.isSome(opt)
                ? { confirmed: opt.value.confirmed, postId: opt.value.post_id }
                : null,
          }),
        ),

      reapExpiredFinalAttemptJobs: (kind, { limit = 20, leaseMs = DEFAULT_JOB_LEASE_MS } = {}) =>
        Effect.gen(function* () {
          // Omit attempts >= max_attempts so the idle pre-check stays an Index Only Scan on
          // idx_peal_scheduled_jobs_running_lease (kind, lease_expires_at) WHERE status = 'running'.
          const expired = yield* sql`
            SELECT 1 FROM peal_scheduled_jobs
            WHERE kind = ${kind} AND status = 'running' AND lease_expires_at <= now()
            ORDER BY lease_expires_at
            LIMIT 1
          `;
          if (expired.length === 0) {
            return [];
          }

          const fallbackNowMs = yield* Clock.currentTimeMillis;
          const rows = yield* fence.write(
            kind === "publishPost"
              ? reapPublishPostExpiredFinalAttemptJobsQuery({ leaseMs, limit })
              : reapExpiredFinalAttemptJobsQuery({ kind, limit }),
          );

          return mapAndSortScheduledJobRows(rows, fallbackNowMs, kind);
        }).pipe(Effect.mapError(mapUnlessFenced)),

      claimDueJobs: (
        kind,
        {
          limit = 20,
          leaseMs = DEFAULT_JOB_LEASE_MS,
          share: { independentServers, perWorkspace } = UNLIMITED_JOB_SHARE,
        } = {},
      ) =>
        Effect.gen(function* () {
          // Workers ask several times a minute and the queue is mostly empty. Two selects, because
          // one with OR scans the whole table instead of the two partial indexes. Expired final
          // attempts count too: the transaction below settles them.
          const due = yield* sql`
            SELECT 1 FROM (
              (
                SELECT 1 FROM peal_scheduled_jobs
                WHERE kind = ${kind} AND status = 'pending' AND run_at <= now()
                ORDER BY run_at
                LIMIT 1
              )
              UNION ALL
              (
                SELECT 1 FROM peal_scheduled_jobs
                WHERE kind = ${kind} AND status = 'running' AND lease_expires_at <= now()
                ORDER BY lease_expires_at
                LIMIT 1
              )
            ) due
            LIMIT 1
          `;
          if (due.length === 0) {
            return [];
          }

          const fallbackNowMs = yield* Clock.currentTimeMillis;

          return yield* fence.write(
            Effect.gen(function* () {
              // Settle expired final-attempt running rows so they cannot linger forever.
              // `publishPost` is excluded so `reapExpiredFinalAttemptJobs` always settles domain
              // outcomes before transitioning rows to `failed`.
              if (kind !== "publishPost") {
                yield* sql`
                  UPDATE peal_scheduled_jobs
                  SET
                    ${settleExpiredFinalAttempt},
                    updated_at = now()
                  WHERE kind = ${kind}
                    AND status = 'running'
                    AND lease_expires_at IS NOT NULL
                    AND lease_expires_at <= now()
                    AND attempts >= max_attempts
                `;
              }

              // Compiling this query takes far longer than running it, even with a long queue.
              yield* sql`SET LOCAL jit = off`;
              const rows = yield* claimDueJobsQuery({
                independentServers,
                kind,
                leaseMs,
                limit,
                perWorkspace,
              });

              return mapAndSortScheduledJobRows(rows, fallbackNowMs, kind);
            }),
          );
        }).pipe(Effect.mapError(mapUnlessFenced)),

      countOverdueJobs: (kind, overdueForMs) =>
        countOverdueJobsQuery({ kind, overdueForMs }).pipe(
          Effect.mapBoth({
            onFailure: (error) => new OperationalStoreError({ reason: error.message }),
            onSuccess: (row) => ({
              count: row.overdue_count,
              oldestOverdueMs: Math.round(row.oldest_overdue_ms),
            }),
          }),
        ),

      getShareHolder: (workspaceId) =>
        getShareHolderQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: Option.match({ onNone: () => workspaceId, onSome: ({ holder }) => holder }),
          }),
        ),

      renewJobLease: ({ workspaceId, jobId, expectedAttempts, leaseMs = DEFAULT_JOB_LEASE_MS }) =>
        sql`
          UPDATE peal_scheduled_jobs
          SET
            lease_expires_at = now() + (${leaseMs} * interval '1 millisecond'),
            updated_at = now()
          WHERE id = ${jobId}
            AND workspace_id = ${workspaceId}
            AND status = 'running'
            AND attempts = ${expectedAttempts}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      completeJob: ({ workspaceId, jobId, expectedAttempts }) =>
        (expectedAttempts !== undefined
          ? sql`
              UPDATE peal_scheduled_jobs
              SET status = 'completed', last_error = NULL, lease_expires_at = NULL, updated_at = now()
              WHERE id = ${jobId}
                AND workspace_id = ${workspaceId}
                AND status = 'running'
                AND attempts = ${expectedAttempts}
            `
          : sql`
              UPDATE peal_scheduled_jobs
              SET status = 'completed', last_error = NULL, lease_expires_at = NULL, updated_at = now()
              WHERE id = ${jobId} AND workspace_id = ${workspaceId}
            `
        ).pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      consumeOAuthState: (oauthState, expected) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const maybe =
            expected === undefined
              ? yield* consumeOAuthStateQuery(oauthState)
              : yield* consumeOAuthStateExpectedQuery({
                  kind: expected.kind,
                  provider: expected.provider,
                  state: oauthState,
                });
          if (Option.isNone(maybe)) {
            return null;
          }

          return mapOAuthStateRow(maybe.value, nowMs);
        }).pipe(Effect.mapError(mapSqlError)),

      peekOAuthState: (oauthState) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const maybe = yield* peekOAuthStateQuery(oauthState);
          if (Option.isNone(maybe)) {
            return null;
          }

          return mapOAuthStateRow(maybe.value, nowMs);
        }).pipe(Effect.mapError(mapSqlError)),

      claimConnectSession: (tokenHash) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const rows = yield* claimConnectSessionQuery({
            lapsedIso: isoFromMs(nowMs - CONNECT_SESSION_CLAIM_MS),
            nowIso: isoFromMs(nowMs),
            tokenHash,
          });

          return rows.length > 0 ? nowMs : null;
        }).pipe(Effect.mapError(mapSqlError)),

      connectEncryptedToken: (record, maxAccounts) =>
        sql
          .withTransaction(
            Effect.gen(function* (): Effect.fn.Return<
              ConnectTokenOutcome,
              OperationalStoreError | SqlError.SqlError | Schema.SchemaError
            > {
              const { accountKind, externalAccountId, platform, workspaceId } = record;
              yield* lockWorkspaceAccounts(workspaceId, accountKind);
              const existing = yield* findConnectedTokenQuery({
                accountKind,
                externalAccountId,
                platform,
                workspaceId,
              });
              if (Option.isSome(existing)) {
                const previous = mapTokenRow(existing.value);
                const reconnected: EncryptedOAuthTokenRecord = {
                  ...record,
                  accountRefId: previous.accountRefId,
                  xAnalyticsOptIn: previous.xAnalyticsOptIn,
                };
                yield* upsertEncryptedToken(reconnected);

                return { _tag: "Connected", previous, record: reconnected };
              }

              if (yield* isAccountLimitReached(workspaceId, accountKind, maxAccounts)) {
                return { _tag: "LimitReached" };
              }
              yield* upsertEncryptedToken(record);

              return { _tag: "Connected", previous: null, record };
            }),
          )
          .pipe(
            Effect.mapError((error) =>
              Schema.is(OperationalStoreError)(error) ? error : mapSqlError(error),
            ),
          ),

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
          const rows = yield* upsertOAuthAppQuery({
            clientId: app.clientId,
            createdAtIso: app.createdAtIso,
            createdByUserId: app.createdByUserId,
            id: app.id,
            name: app.name,
            redirectUri: app.redirectUri,
            scopesJson,
            status: app.status,
            workspaceId: app.workspaceId,
          });
          if (rows.length === 0) {
            return yield* new OperationalStoreError({
              reason: `OAuth app "${app.id}" belongs to another workspace`,
            });
          }
        }).pipe(
          Effect.mapError((error) =>
            Schema.is(OperationalStoreError)(error) ? error : mapSqlError(error),
          ),
        ),

      deleteByoXApp: (workspaceId) =>
        sql`DELETE FROM peal_byo_x_apps WHERE workspace_id = ${workspaceId}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      deleteEncryptedToken: ({ workspaceId, accountRefId, expectedAccessTokenCiphertext }) =>
        sql`
          DELETE FROM peal_oauth_tokens
          WHERE workspace_id = ${workspaceId}
            AND account_ref_id = ${accountRefId}
            AND (
              ${expectedAccessTokenCiphertext ?? null}::text IS NULL
              OR access_token_ciphertext = ${expectedAccessTokenCiphertext ?? null}
            )
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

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
              yield* sql`DELETE FROM peal_analytics_opt_outs WHERE subject_id = ${userId}`;
              yield* sql`
                DELETE FROM peal_audit_events
                WHERE workspace_id = '_account' AND actor_id = ${userId}
              `;

              return {
                deletedMemberships: deletedMembershipRows.length,
                revokedApiKeys: revokedKeyRows.length,
              };
            }),
          )
          .pipe(Effect.mapError(mapSqlError)),

      deleteWorkspaceData: (workspaceId, keptJobId) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM peal_oauth_tokens WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_api_keys WHERE workspace_id = ${workspaceId}`;
              yield* sql`
                DELETE FROM peal_scheduled_jobs
                WHERE workspace_id = ${workspaceId} AND id <> ${keptJobId ?? ""}
              `;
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
              yield* sql`DELETE FROM peal_domain_sync_marks WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_job_turns WHERE workspace_id = ${workspaceId}`;
              yield* sql`DELETE FROM peal_analytics_opt_outs WHERE subject_id = ${workspaceId}`;
              yield* deletePlatformWorkspaceTables(sql, workspaceId);

              return { purgedTables: 18 + PLATFORM_STORE_TABLE_COUNT };
            }),
          )
          .pipe(Effect.mapError(mapSqlError)),

      enqueueJob: (job) =>
        Effect.gen(function* () {
          const isRunning = sql`(peal_scheduled_jobs.status = 'running')`;
          const written = yield* sql`
          INSERT INTO peal_scheduled_jobs (id, workspace_id, kind, target_ref, payload_json, fingerprint, run_at, status, attempts, max_attempts, lease_expires_at)
          VALUES (${job.id}, ${job.workspaceId}, ${job.kind}, ${job.targetRef}, ${job.payloadJson}, ${job.fingerprint}, ${isoFromMs(job.runAtMs)}::timestamptz, 'pending', 0, ${job.maxAttempts}, NULL)
          ON CONFLICT (id) DO UPDATE SET
            kind = excluded.kind,
            target_ref = excluded.target_ref,
            payload_json = excluded.payload_json,
            fingerprint = excluded.fingerprint,
            max_attempts = excluded.max_attempts,
            next_run_at = CASE WHEN ${isRunning} THEN excluded.run_at END,
            run_at = CASE WHEN ${isRunning} THEN peal_scheduled_jobs.run_at ELSE excluded.run_at END,
            status = CASE WHEN ${isRunning} THEN 'running' ELSE 'pending' END,
            attempts = CASE WHEN ${isRunning} THEN peal_scheduled_jobs.attempts ELSE 0 END,
            last_error = CASE WHEN ${isRunning} THEN peal_scheduled_jobs.last_error END,
            lease_expires_at = CASE WHEN ${isRunning} THEN peal_scheduled_jobs.lease_expires_at END,
            updated_at = now()
          WHERE peal_scheduled_jobs.workspace_id = excluded.workspace_id
            AND peal_scheduled_jobs.status <> 'completed'
            AND CASE
              WHEN excluded.fingerprint IS NULL THEN NOT ${isRunning}
              ELSE peal_scheduled_jobs.fingerprint IS DISTINCT FROM excluded.fingerprint
            END
          RETURNING status
        `.pipe(Effect.mapError(mapSqlError));
          if (written.length > 0) {
            if (written.some((row) => row["status"] === "pending")) {
              yield* jobWake.notify(job.kind, job.runAtMs);
            }

            return;
          }
          // Nothing was written: the row stands as this workspace's job, or it isn't its own.
          const stored = yield* getJobQuery(job.id).pipe(Effect.mapError(mapSqlError));
          if (Option.isNone(stored) || stored.value.workspace_id !== job.workspaceId) {
            return yield* foreignJobIdError(job.id);
          }
        }),

      failJob: ({ workspaceId, jobId, reason, retryAtMs, expectedAttempts }) =>
        Effect.gen(function* () {
          const isRetried = sql`(${retryAtMs !== null} AND attempts < max_attempts)`;
          const retryAt = sql`${retryAtMs === null ? null : isoFromMs(retryAtMs)}::timestamptz`;
          const isCurrentAttempt =
            expectedAttempts === undefined
              ? sql`status <> 'completed'`
              : sql`(status = 'running' AND attempts = ${expectedAttempts})`;

          yield* sql`
            UPDATE peal_scheduled_jobs
            SET
              last_error = CASE WHEN ${isRetried} OR next_run_at IS NULL THEN ${reason} END,
              lease_expires_at = NULL,
              status = CASE WHEN ${isRetried} OR next_run_at IS NOT NULL THEN 'pending' ELSE 'failed' END,
              attempts = CASE WHEN ${isRetried} OR next_run_at IS NULL THEN attempts ELSE 0 END,
              run_at = CASE WHEN ${isRetried} THEN ${retryAt} ELSE COALESCE(next_run_at, run_at) END,
              next_run_at = CASE WHEN ${isRetried} THEN next_run_at END,
              updated_at = now()
            WHERE id = ${jobId} AND workspace_id = ${workspaceId} AND ${isCurrentAttempt}
          `;
        }).pipe(Effect.mapError(mapSqlError)),

      restartJob: ({ workspaceId, jobId, reason, runAtMs, expectedAttempts }) =>
        sql`
          UPDATE peal_scheduled_jobs
          SET
            status = 'pending',
            attempts = 0,
            run_at = ${isoFromMs(runAtMs)}::timestamptz,
            last_error = ${reason},
            lease_expires_at = NULL,
            updated_at = now()
          WHERE id = ${jobId}
            AND workspace_id = ${workspaceId}
            AND status = 'running'
            AND attempts = ${expectedAttempts}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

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

      getEncryptedToken: (accountRefId) =>
        getEncryptedTokenQuery(accountRefId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapTokenRow(maybe.value) : null),
          }),
        ),

      getJob: (jobId) =>
        Effect.gen(function* () {
          const fallbackNowMs = yield* Clock.currentTimeMillis;
          const maybe = yield* getJobQuery(jobId);

          return Option.isSome(maybe) ? mapScheduledJobRow(maybe.value, fallbackNowMs) : null;
        }).pipe(Effect.mapError(mapSqlError)),

      deleteMediaAsset: (workspaceId, mediaAssetId) =>
        sql`
          UPDATE peal_media_assets
          SET deleted_at = now()
          WHERE workspace_id = ${workspaceId}
            AND media_asset_id = ${mediaAssetId}
            AND deleted_at IS NULL
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      getMediaAsset: (workspaceId, mediaAssetId) =>
        getMediaAssetQuery({ mediaAssetId, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) => (Option.isSome(maybe) ? mapMediaAssetRow(maybe.value) : null),
          }),
        ),

      listMediaAssets: (workspaceId, limit = 200) =>
        listMediaAssetsQuery({
          limit: Math.max(1, Math.min(500, Math.trunc(limit))),
          workspaceId,
        }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapMediaAssetRow),
          }),
        ),

      listMediaAssetsByIds: (workspaceId, mediaAssetIds) => {
        const uniqueIds = [...new Set(mediaAssetIds)];
        if (Array.isReadonlyArrayEmpty(uniqueIds)) {
          return Effect.succeed([]);
        }

        return listMediaAssetsByIdsQuery({
          mediaAssetIds: uniqueIds,
          workspaceId,
        }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => {
              const byId = new Map<string, MediaAssetRecord>();
              for (const row of rows) {
                byId.set(row.media_asset_id, mapMediaAssetRow(row));
              }

              // Re-order to match requested ID order rather than PostgreSQL index scan order.
              const ordered: MediaAssetRecord[] = [];
              for (const mediaAssetId of uniqueIds) {
                const record = byId.get(mediaAssetId);
                if (record !== undefined) {
                  ordered.push(record);
                }
              }

              return ordered;
            },
          }),
        );
      },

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

      findWorkspaceBillingByCustomerId: (stripeCustomerId) =>
        findWorkspaceBillingByCustomerIdQuery(stripeCustomerId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: mapWorkspaceBillingOption,
          }),
        ),

      getWorkspaceBilling: (workspaceId) =>
        getWorkspaceBillingQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: mapWorkspaceBillingOption,
          }),
        ),

      hasStripeEvent: (eventId) =>
        findStripeEventQuery(eventId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.length > 0,
          }),
        ),

      isBehindVersion: (mark) =>
        syncMarkAheadQuery({
          allowSameVersion: mark.allowSameVersion ?? false,
          key: mark.key,
          version: mark.version,
        }).pipe(Effect.mapBoth({ onFailure: mapSqlError, onSuccess: Option.isNone })),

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
            onSuccess: (rows) => rows.map(mapAuditEventRow),
          }),
        ),

      listDeauthorizations: (action, asidHash) =>
        listDeauthorizationsQuery({ action, asidHash }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapAuditEventRow),
          }),
        ),

      scrubDeauthorizationAsidHash: (action, asidHash) =>
        scrubDeauthorizationAsidHashQuery({ action, asidHash }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.scrubbed_count : 0),
          }),
        ),

      listDeveloperLogs: (workspaceId, limit = 100) =>
        listDeveloperLogsQuery({ limit, workspaceId }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) =>
              rows.map((row): DeveloperLogRecord =>
                redactDeveloperLogUrls({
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
                }),
              ),
          }),
        ),

      listAllAdTokenAccountRefs: listAllAdTokenAccountRefsQuery(undefined).pipe(
        Effect.mapBoth({
          onFailure: mapSqlError,
          onSuccess: (rows) =>
            rows.map((row) => ({
              accountRefId: row.account_ref_id,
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

      listDistinctTokenWorkspacesForParts: (parts) => {
        const partSet = new Set(parts);
        if (partSet.size === 0) {
          return Effect.succeed([]);
        }
        const ads = partSet.has("ads");
        const independentServers = partSet.has("independentServers");
        const platforms = partSet.has("platforms");
        if (ads && independentServers && platforms) {
          return listDistinctTokenWorkspacesQuery(undefined).pipe(
            Effect.mapBoth({
              onFailure: mapSqlError,
              onSuccess: (rows) => rows.map((row) => row.workspace_id),
            }),
          );
        }

        return listDistinctTokenWorkspacesForPartsQuery({
          ads,
          independentServers,
          platforms,
        }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map((row) => row.workspace_id),
          }),
        );
      },

      listDistinctWorkspaces: listDistinctWorkspacesQuery(undefined).pipe(
        Effect.mapBoth({
          onFailure: mapSqlError,
          onSuccess: (rows) => rows.map((row) => row.workspace_id),
        }),
      ),

      listAccountAllowances: listAccountAllowancesQuery(undefined).pipe(
        Effect.mapBoth({
          onFailure: mapSqlError,
          onSuccess: (rows) =>
            rows.map((row) => ({
              activeAccounts: Number(row.active_accounts),
              freeAllowanceTaken: row.free_allowance_taken,
              pausedAccounts: Number(row.paused_accounts),
              tier: isPlanTier(row.tier) ? row.tier : ("free" as const),
              workspaceId: row.workspace_id,
            })),
        }),
      ),

      listScaleSubscriptions: listScaleSubscriptionsQuery(undefined).pipe(
        Effect.mapBoth({
          onFailure: mapSqlError,
          onSuccess: (rows) =>
            rows.map((row) => ({
              connectedAccounts: Number(row.connected_accounts),
              stripeSubscriptionId: row.stripe_subscription_id,
              workspaceId: row.workspace_id,
            })),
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

      listSyncMarksByPrefix: (prefix) =>
        listSyncMarksByPrefixQuery(prefix).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) =>
              rows.map((row) => ({ key: row.mark_key, workspaceId: row.workspace_id })),
          }),
        ),

      listWorkspaceMembers: (workspaceId) =>
        listWorkspaceMembersQuery(workspaceId).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapMembershipRow),
          }),
        ),

      listWorkspaceTokens: (workspaceId, accountKind, serverScope) =>
        listWorkspaceTokensQuery({
          ...(accountKind !== undefined ? { accountKind } : {}),
          ...(serverScope !== undefined && serverScope !== "all" ? { serverScope } : {}),
          workspaceId,
        }).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.map(mapTokenRow),
          }),
        ),

      pruneMailAllowances: (beforeMs) =>
        pruneMailAllowancesQuery(isoFromMs(beforeMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      resetMailAllowance: (key, nowMs) =>
        sql`
          DELETE FROM peal_mail_allowances
          WHERE allowance_key = ${key}
            AND day_start = ${isoFromMs(utcDayStartMs(nowMs))}::timestamptz
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      takeMailAllowance: (allowances, nowMs) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const dayStartIso = isoFromMs(utcDayStartMs(nowMs));
              // Same order in every transaction, so two of them can't wait for each other.
              const ordered = allowances.toSorted((left, right) => (left.key < right.key ? -1 : 1));

              for (const { key, limit } of ordered) {
                const taken = yield* takeMailAllowanceQuery({ dayStartIso, key, limit });
                if (Option.isNone(taken)) {
                  return yield* new MailAllowanceSpent();
                }
              }

              return true;
            }),
          )
          .pipe(
            Effect.catchTag("MailAllowanceSpent", () => Effect.succeed(false)),
            Effect.mapError(mapSqlError),
          ),

      pruneExpiredOAuthStates: (nowMs) =>
        pruneExpiredOAuthStatesQuery(isoFromMs(nowMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneExpiredPublishFingerprints: (nowMs) =>
        pruneExpiredPublishFingerprintsQuery(isoFromMs(nowMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneExpiredVisitorTokens: (olderThanMs) =>
        pruneExpiredVisitorTokensQuery(isoFromMs(olderThanMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneOldDeveloperLogs: (olderThanMs) =>
        pruneOldDeveloperLogsQuery(isoFromMs(olderThanMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneOldScheduledJobs: (olderThanMs) =>
        sql`DELETE FROM peal_job_turns WHERE served_at <= now() - interval '1 hour'`.pipe(
          Effect.andThen(pruneOldScheduledJobsQuery(isoFromMs(olderThanMs))),
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneOldStripeEvents: (olderThanMs) =>
        pruneOldStripeEventsQuery(isoFromMs(olderThanMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneOldWebhookDeliveries: (olderThanMs) =>
        pruneOldWebhookDeliveriesQuery(isoFromMs(olderThanMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      pruneSoftDeletedMediaAssets: (olderThanMs) =>
        pruneSoftDeletedMediaAssetsQuery(isoFromMs(olderThanMs)).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (row) => (Option.isSome(row) ? row.value.deleted_count : 0),
          }),
        ),

      recordAuditEvent: (event) =>
        sql`
          INSERT INTO peal_audit_events (
            id, workspace_id, actor_id, actor_label, actor_kind, category,
            action, target_id, ip_address, metadata_json, created_at
          )
          VALUES (
            ${event.id}, ${event.workspaceId}, ${event.actorId}, ${event.actorLabel},
            ${event.actorKind}, ${event.category}, ${event.action}, ${event.targetId},
            ${event.ipAddress}, ${event.metadataJson},
            COALESCE(NULLIF(${event.createdAtIso}, '')::timestamptz, now())
          )
          ON CONFLICT (id) DO NOTHING
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      recordDeveloperLog: (record) => {
        const log = redactDeveloperLogUrls(record);

        return sql`
          INSERT INTO peal_developer_logs (
            id, workspace_id, kind, method, endpoint, status_code,
            latency_ms, request_summary, response_summary, created_at
          )
          VALUES (
            ${log.id}, ${log.workspaceId}, ${log.kind}, ${log.method}, ${log.endpoint},
            ${log.statusCode}, ${log.latencyMs}, ${log.requestSummary}, ${log.responseSummary},
            COALESCE(NULLIF(${log.createdAtIso}, '')::timestamptz, now())
          )
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError));
      },

      recordStripeEvent: (eventId) =>
        sql`
          INSERT INTO peal_stripe_events (event_id)
          VALUES (${eventId})
          ON CONFLICT (event_id) DO NOTHING
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      hasRecentTokenAlert: (request) =>
        findRecentTokenAlertQuery(request).pipe(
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
                  ? mapWorkspaceBillingSnapshot({
                      billingEnabled: row.billing_enabled,
                      byoXAppConfigured: row.billing_byo_x_app_configured === true,
                      freeAllowanceTaken: row.billing_free_allowance_taken,
                      lastStripeEventCreated: row.billing_last_stripe_event_created,
                      stripeCustomerId: row.billing_stripe_customer_id,
                      stripeSubscriptionId: row.billing_stripe_subscription_id,
                      tier: row.billing_tier,
                      workspaceId: row.workspace_id,
                    })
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
                  ? mapWorkspaceBillingSnapshot({
                      billingEnabled: row.billing_enabled,
                      byoXAppConfigured: row.billing_byo_x_app_configured === true,
                      freeAllowanceTaken: row.billing_free_allowance_taken,
                      lastStripeEventCreated: row.billing_last_stripe_event_created,
                      stripeCustomerId: row.billing_stripe_customer_id,
                      stripeSubscriptionId: row.billing_stripe_subscription_id,
                      tier: row.billing_tier,
                      workspaceId: row.workspace_id,
                    })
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

      revokeApiKey: (workspaceId, id) =>
        sql`UPDATE peal_api_keys SET revoked = true WHERE id = ${id} AND workspace_id = ${workspaceId}`.pipe(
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
          const rows = yield* upsertApiKeyQuery({
            createdAtIso: record.createdAtIso,
            id: record.id,
            lastUsedAtIso: record.lastUsedAtIso,
            name: record.name,
            prefix: record.prefix,
            revoked: record.revoked,
            role: record.role,
            scopesJson,
            secretHash: record.secretHash,
            userId: record.userId,
            workspaceId: record.workspaceId,
          });
          if (rows.length === 0) {
            return yield* new OperationalStoreError({
              reason: `API key "${record.id}" belongs to another workspace`,
            });
          }
        }).pipe(
          Effect.mapError((error) =>
            Schema.is(OperationalStoreError)(error) ? error : mapSqlError(error),
          ),
        ),

      saveByoXApp: (record) =>
        sql`
          INSERT INTO peal_byo_x_apps (workspace_id, client_id, client_secret_ciphertext, updated_at)
          VALUES (${record.workspaceId}, ${record.clientId}, ${record.clientSecretCiphertext}, now())
          ON CONFLICT (workspace_id) DO UPDATE SET
            client_id = excluded.client_id,
            client_secret_ciphertext = excluded.client_secret_ciphertext,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      releaseConnectSession: (tokenHash, claimedAtMs) =>
        sql`
          UPDATE peal_visitor_tokens
          SET claimed_at = NULL
          WHERE token_hash = ${tokenHash}
            AND claimed_at = ${isoFromMs(claimedAtMs)}::timestamptz
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      replaceEncryptedToken: (record, expectedAccessTokenCiphertext) =>
        replaceEncryptedTokenQuery({
          accessTokenCiphertext: record.accessTokenCiphertext,
          accountRefId: record.accountRefId,
          currency: record.currency ?? null,
          expectedAccessTokenCiphertext: expectedAccessTokenCiphertext ?? null,
          expiresAtIso: record.expiresAtMs !== null ? isoFromMs(record.expiresAtMs) : null,
          externalAccountId: record.externalAccountId,
          handle: record.handle,
          loginCustomerId: record.loginCustomerId,
          oauthClientId: record.oauthClientId ?? null,
          providerUserId: record.providerUserId ?? null,
          refreshTokenCiphertext: record.refreshTokenCiphertext,
          scopes: record.scopes,
          serviceUrl: record.serviceUrl,
          workspaceId: record.workspaceId,
        }).pipe(Effect.mapBoth({ onFailure: mapSqlError, onSuccess: (rows) => rows.length > 0 })),

      saveEncryptedToken: (record) =>
        upsertEncryptedToken(record).pipe(
          Effect.mapError((error) =>
            Schema.is(OperationalStoreError)(error) ? error : mapSqlError(error),
          ),
        ),

      saveMediaAsset: (record) =>
        insertMediaAssetQuery(record).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => (rows.length > 0 ? ("saved" as const) : ("exists" as const)),
          }),
        ),

      saveOAuthState: (record) =>
        sql`
          INSERT INTO peal_oauth_states (
            state, workspace_id, kind, provider, code_verifier, redirect_after, connect_token_hash,
            initiated_by_user_id, expires_at
          )
          VALUES (
            ${record.state}, ${record.workspaceId}, ${record.kind}, ${record.provider},
            ${record.codeVerifier}, ${record.redirectAfter}, ${record.connectTokenHash},
            ${record.initiatedByUserId ?? null},
            ${isoFromMs(record.expiresAtMs)}::timestamptz
          )
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveVisitorToken: (record) =>
        Effect.gen(function* () {
          const rows = yield* upsertVisitorTokenQuery({
            expiresAtIso: isoFromMs(record.expiresAtMs),
            kind: record.kind,
            metadataJson: record.metadataJson,
            resourceId: record.resourceId,
            revoked: record.revoked,
            tokenHash: record.tokenHash,
            workspaceId: record.workspaceId,
          });
          if (rows.length === 0) {
            return yield* new OperationalStoreError({
              reason: "Visitor token belongs to another workspace",
            });
          }
        }).pipe(
          Effect.mapError((error) =>
            Schema.is(OperationalStoreError)(error) ? error : mapSqlError(error),
          ),
        ),

      saveWebhookEndpoint: (record) =>
        Effect.gen(function* () {
          const eventsJson = yield* encodeStringArrayEffect(record.events);
          const rows = yield* upsertWebhookEndpointQuery({
            eventsJson,
            id: record.id,
            revoked: record.revoked,
            secretCiphertext: record.secretCiphertext,
            url: record.url,
            workspaceId: record.workspaceId,
          });
          if (rows.length === 0) {
            return yield* new OperationalStoreError({
              reason: `Webhook endpoint "${record.id}" belongs to another workspace`,
            });
          }
        }).pipe(
          Effect.mapError((error) =>
            Schema.is(OperationalStoreError)(error) ? error : mapSqlError(error),
          ),
        ),

      touchApiKeyLastUsed: (id) =>
        sql`UPDATE peal_api_keys SET last_used_at = now() WHERE id = ${id}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),

      updateScimSyncStatus: (workspaceId, lastSyncedAt) =>
        sql`
          UPDATE peal_enterprise_scim
          SET
            last_synced_at = ${lastSyncedAt},
            synced_members_count = (
              SELECT COUNT(*)::int
              FROM peal_workspace_memberships
              WHERE workspace_id = ${workspaceId}
            ),
            updated_at = now()
          WHERE workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      stampMissingXClientId: (workspaceId, clientId) =>
        sql`
          UPDATE peal_oauth_tokens
          SET oauth_client_id = ${clientId}, updated_at = now()
          WHERE workspace_id = ${workspaceId}
            AND account_kind = 'social'
            AND platform = 'x'
            AND oauth_client_id IS NULL
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      updateTokenCurrency: ({ workspaceId, accountRefId, currency }) =>
        sql`
          UPDATE peal_oauth_tokens
          SET currency = ${currency}, updated_at = now()
          WHERE account_ref_id = ${accountRefId} AND workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      updateTokenHandle: ({ workspaceId, accountRefId, handle }) =>
        sql`
          UPDATE peal_oauth_tokens
          SET handle = ${handle}, updated_at = now()
          WHERE account_ref_id = ${accountRefId} AND workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      setKeptAccounts: (workspaceId, accountRefIds) =>
        sql`
          UPDATE peal_oauth_tokens
          SET keep_on_downgrade = ${accountRefIds.length === 0 ? sql`false` : sql`${sql.in("account_ref_id", accountRefIds)}`}
          WHERE workspace_id = ${workspaceId} AND account_kind = 'social'
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      resumeToken: ({ workspaceId, accountRefId, maxAccounts }) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              yield* lockWorkspaceAccounts(workspaceId, "social");
              const found = yield* getEncryptedTokenQuery(accountRefId);
              const existing = Option.getOrUndefined(found);
              if (
                existing === undefined ||
                existing.workspace_id !== workspaceId ||
                existing.account_kind !== "social" ||
                existing.paused !== true
              ) {
                return true;
              }
              if (yield* isAccountLimitReached(workspaceId, "social", maxAccounts)) {
                return false;
              }

              yield* sql`
                UPDATE peal_oauth_tokens
                SET paused = false
                WHERE account_ref_id = ${accountRefId} AND workspace_id = ${workspaceId}
              `;

              return true;
            }),
          )
          .pipe(Effect.mapError(mapSqlError)),

      setTokenPaused: ({ workspaceId, accountRefId, paused }) =>
        sql`
          UPDATE peal_oauth_tokens
          SET paused = ${paused}
          WHERE account_ref_id = ${accountRefId} AND workspace_id = ${workspaceId}
            AND account_kind = 'social'
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      updateTokenXAnalyticsOptIn: ({ workspaceId, accountRefId, enabled }) =>
        sql`
          UPDATE peal_oauth_tokens
          SET x_analytics_opt_in = ${enabled}, updated_at = now()
          WHERE account_ref_id = ${accountRefId} AND workspace_id = ${workspaceId}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      saveMemberProfile: (record) =>
        saveMemberProfileQuery(record).pipe(
          Effect.mapBoth({
            onFailure: (error) => new OperationalStoreError({ reason: error.message }),
            onSuccess: (row) => ({
              added: row.added,
              role: isWorkspaceRole(row.role) ? row.role : ("editor" as const),
            }),
          }),
        ),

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
            connection_id = excluded.connection_id,
            endpoint_url = excluded.endpoint_url,
            token_prefix = excluded.token_prefix,
            token_hash = excluded.token_hash,
            enabled = excluded.enabled,
            last_synced_at = excluded.last_synced_at,
            synced_members_count = excluded.synced_members_count,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      setByoXAppConfigured: (workspaceId, configured) =>
        sql`
          INSERT INTO peal_workspace_billing (
            workspace_id, byo_x_app_configured, updated_at
          )
          VALUES (${workspaceId}, ${configured}, now())
          ON CONFLICT (workspace_id) DO UPDATE SET
            byo_x_app_configured = excluded.byo_x_app_configured,
            updated_at = now()
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      updateWorkspaceBilling: (snapshot) =>
        sql`
          UPDATE peal_workspace_billing
          SET
            tier = ${snapshot.tier},
            billing_enabled = ${snapshot.billingEnabled},
            byo_x_app_configured = ${snapshot.byoXAppConfigured},
            stripe_customer_id = ${snapshot.stripeCustomerId},
            stripe_subscription_id = ${snapshot.stripeSubscriptionId},
            bought_as_business = COALESCE(
              ${snapshot.boughtAsBusiness ?? null}::boolean,
              bought_as_business
            ),
            last_stripe_event_created = GREATEST(
              last_stripe_event_created,
              ${snapshot.lastStripeEventCreated ?? null}::bigint
            ),
            updated_at = now()
          WHERE workspace_id = ${snapshot.workspaceId}
            AND COALESCE(${snapshot.lastStripeEventCreated ?? null}::bigint >= last_stripe_event_created, TRUE)
          RETURNING workspace_id
        `.pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.length > 0,
          }),
        ),

      isAnalyticsOptedOut: (subjectIds) => {
        const normalized = globalThis.Array.from(
          new Set(subjectIds.map((id) => id.trim()).filter((id) => id.length > 0)),
        );
        if (Array.isReadonlyArrayEmpty(normalized)) {
          return Effect.succeed(false);
        }

        return sql`
          SELECT subject_id
          FROM peal_analytics_opt_outs
          WHERE ${sql.in("subject_id", normalized)}
          LIMIT 1
        `.pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.length > 0,
          }),
        );
      },

      recordAnalyticsOptOut: (subjectId) => {
        const trimmed = subjectId.trim();
        if (trimmed.length === 0) {
          return Effect.void;
        }

        return sql`
          INSERT INTO peal_analytics_opt_outs (subject_id)
          VALUES (${trimmed})
          ON CONFLICT (subject_id) DO NOTHING
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError));
      },

      removeAnalyticsOptOut: (subjectId) => {
        const trimmed = subjectId.trim();
        if (trimmed.length === 0) {
          return Effect.void;
        }

        return sql`
          DELETE FROM peal_analytics_opt_outs
          WHERE subject_id = ${trimmed}
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError));
      },

      upsertWorkspaceBilling: (snapshot) =>
        sql`
          INSERT INTO peal_workspace_billing (
            workspace_id, tier, billing_enabled, byo_x_app_configured,
            stripe_customer_id, stripe_subscription_id, last_stripe_event_created,
            bought_as_business, updated_at
          )
          VALUES (
            ${snapshot.workspaceId}, ${snapshot.tier}, ${snapshot.billingEnabled},
            ${snapshot.byoXAppConfigured}, ${snapshot.stripeCustomerId},
            ${snapshot.stripeSubscriptionId}, ${snapshot.lastStripeEventCreated ?? null},
            ${snapshot.boughtAsBusiness ?? null}, now()
          )
          ON CONFLICT (workspace_id) DO UPDATE SET
            tier = excluded.tier,
            billing_enabled = excluded.billing_enabled,
            byo_x_app_configured = excluded.byo_x_app_configured,
            stripe_customer_id = excluded.stripe_customer_id,
            stripe_subscription_id = excluded.stripe_subscription_id,
            bought_as_business = COALESCE(
              excluded.bought_as_business,
              peal_workspace_billing.bought_as_business
            ),
            last_stripe_event_created = GREATEST(
              peal_workspace_billing.last_stripe_event_created,
              excluded.last_stripe_event_created
            ),
            updated_at = now()
          WHERE peal_workspace_billing.last_stripe_event_created IS NULL
             OR excluded.last_stripe_event_created IS NULL
             OR excluded.last_stripe_event_created >= peal_workspace_billing.last_stripe_event_created
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      activateMetaDeletionRequest: (confirmationCode, readyAtIso) =>
        sql`
          UPDATE peal_meta_deletion_requests
          SET
            status = 'pending_purge',
            created_at = ${readyAtIso}::timestamptz
          WHERE confirmation_code = ${confirmationCode}
            AND status = 'revoking'
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      completePendingMetaDeletionRequests: (createdBeforeMs, completedAtMs) =>
        sql`
          UPDATE peal_meta_deletion_requests
          SET
            status = 'completed',
            completed_at = ${isoFromMs(completedAtMs)}::timestamptz
          WHERE status = 'pending_purge'
            AND created_at <= ${isoFromMs(createdBeforeMs)}::timestamptz
          RETURNING confirmation_code
        `.pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (rows) => rows.length,
          }),
        ),

      deleteMetaDeletionRequest: (confirmationCode) =>
        sql`
          DELETE FROM peal_meta_deletion_requests
          WHERE confirmation_code = ${confirmationCode}
            AND status = 'revoking'
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),

      getMetaDeletionRequest: (confirmationCode) =>
        getMetaDeletionRequestQuery(confirmationCode).pipe(
          Effect.mapBoth({
            onFailure: mapSqlError,
            onSuccess: (maybe) =>
              Option.isSome(maybe) ? mapMetaDeletionRequestRow(maybe.value) : null,
          }),
        ),

      recordMetaDeletionRequest: (record) =>
        sql`
          INSERT INTO peal_meta_deletion_requests (
            confirmation_code, provider, status, accounts_disconnected, created_at, completed_at
          )
          VALUES (
            ${record.confirmationCode}, ${record.provider}, ${record.status},
            ${record.accountsDisconnected}, ${record.createdAtIso}::timestamptz,
            ${record.completedAtIso}::timestamptz
          )
          ON CONFLICT (confirmation_code) DO NOTHING
        `.pipe(Effect.asVoid, Effect.mapError(mapSqlError)),
    };
  }),
);
