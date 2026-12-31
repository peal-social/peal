import {
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  Iso4217Currency,
  MetaBoostSpec,
} from "@peal/shared/Ads";
import {
  AnalyticsDeltaPage,
  AnalyticsScope,
  OrganicAccountMetricSnapshot,
  OrganicPostMetricSnapshot,
  PaidAdDailyMetric,
} from "@peal/shared/Analytics";
import { AnalyticsTimeSeries } from "@peal/shared/AnalyticsTimeSeries";
import { CalendarDay } from "@peal/shared/CalendarDay";
import { ApiErrorBody } from "@peal/shared/Errors";
import {
  CredentialsMode,
  MediaType,
  PlatformCapabilityState,
  SocialPlatform,
} from "@peal/shared/Platforms";
import {
  maxAltTextLength,
  maxMediaPerPost,
  maxPostParts,
  maxPostTargets,
  maxPostTextLength,
} from "@peal/shared/PostText";
import { TargetOptionsSchema } from "@peal/shared/TargetOptions";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import { AdChangeTextInput } from "./ads/AdChangeProposal.aggregate.ts";
import { PostRevision } from "./publishing/Post.command.ts";

// --- Request Limits ---

/** Most OAuth scopes one connect session asks for. */
const maxOAuthScopes = 100;

/** Most accounts chosen at once when a connect session ends. */
const maxSelectedAccounts = 500;

/** Most parts in one multipart upload call. The largest file, 1 GiB, takes 205 parts of 5 MiB. */
const maxMultipartUploadParts = 1000;

// --- Canonical REST Error Responses ---

export { ApiErrorBody };

export class ApiBadRequestError extends Schema.TaggedError<
  ApiBadRequestError,
  { readonly brand: unique symbol }
>()("ApiBadRequestError", { error: ApiErrorBody }, { httpApiStatus: 400 }) {}

export class ApiUnauthorizedError extends Schema.TaggedError<
  ApiUnauthorizedError,
  { readonly brand: unique symbol }
>()("ApiUnauthorizedError", { error: ApiErrorBody }, { httpApiStatus: 401 }) {}

export class ApiForbiddenError extends Schema.TaggedError<
  ApiForbiddenError,
  { readonly brand: unique symbol }
>()("ApiForbiddenError", { error: ApiErrorBody }, { httpApiStatus: 403 }) {}

export class ApiNotFoundError extends Schema.TaggedError<
  ApiNotFoundError,
  { readonly brand: unique symbol }
>()("ApiNotFoundError", { error: ApiErrorBody }, { httpApiStatus: 404 }) {}

export class ApiConflictError extends Schema.TaggedError<
  ApiConflictError,
  { readonly brand: unique symbol }
>()("ApiConflictError", { error: ApiErrorBody }, { httpApiStatus: 409 }) {}

export class ApiInternalServerError extends Schema.TaggedError<
  ApiInternalServerError,
  { readonly brand: unique symbol }
>()("ApiInternalServerError", { error: ApiErrorBody }, { httpApiStatus: 500 }) {}

export class ApiServiceUnavailableError extends Schema.TaggedError<
  ApiServiceUnavailableError,
  { readonly brand: unique symbol }
>()("ApiServiceUnavailableError", { error: ApiErrorBody }, { httpApiStatus: 503 }) {}

const CommonApiErrors = [
  ApiBadRequestError,
  ApiUnauthorizedError,
  ApiForbiddenError,
  ApiNotFoundError,
  ApiConflictError,
  ApiServiceUnavailableError,
] as const;

// --- Capabilities ---

export const SocialPlatformCapability = Schema.Struct({
  analyticsOptInDefault: Schema.optionalKey(Schema.Boolean),
  apiVersion: Schema.NonEmptyString,
  configured: Schema.Boolean,
  credentialsModesSupported: Schema.Array(CredentialsMode),
  draftInboxAllowsApiPublish: Schema.optionalKey(Schema.Boolean),
  flagState: PlatformCapabilityState,
  reason: Schema.optionalKey(Schema.String),
  requiresHumanApprovalOnApiPublish: Schema.optionalKey(Schema.Boolean),
}).annotate({
  description: "Live capability status, API version, and credential modes for a social platform.",
  identifier: "SocialPlatformCapability",
});
export type SocialPlatformCapability = typeof SocialPlatformCapability.Type;

export const AdNetworkCapability = Schema.Struct({
  apiVersion: Schema.NonEmptyString,
  configured: Schema.Boolean,
  developerTokenRequired: Schema.optionalKey(Schema.Boolean),
  flagState: PlatformCapabilityState,
  nativeDryRun: Schema.Boolean,
  pausedByDefault: Schema.Literal(true),
  reason: Schema.optionalKey(Schema.String),
}).annotate({
  description: "Live capability status, API version, and safety defaults for a paid ad network.",
  identifier: "AdNetworkCapability",
});
export type AdNetworkCapability = typeof AdNetworkCapability.Type;

export const CapabilitiesResponse = Schema.Struct({
  ads: Schema.Struct({
    google: AdNetworkCapability,
    meta: AdNetworkCapability,
    tiktok: AdNetworkCapability,
    x: AdNetworkCapability,
  }),
  mode: Schema.Literals(["cloud", "self_hosted"]),
  posthogConfigured: Schema.Boolean,
  selfHostFailOpenApplied: Schema.Boolean,
  social: Schema.Struct({
    bluesky: SocialPlatformCapability,
    facebook: SocialPlatformCapability,
    instagram: SocialPlatformCapability,
    linkedin: SocialPlatformCapability,
    threads: SocialPlatformCapability,
    tiktok: SocialPlatformCapability,
    x: SocialPlatformCapability,
    youtube: SocialPlatformCapability,
  }),
}).annotate({
  description:
    "Live per-platform capability flags (Cloud PostHog fail-closed; self-host fail-open except gated X Ads).",
  identifier: "CapabilitiesResponse",
});
export type CapabilitiesResponse = typeof CapabilitiesResponse.Type;

export const CapabilitiesEnvelope = Schema.Struct({
  data: CapabilitiesResponse,
}).annotate({
  description: "Envelope wrapping live platform capabilities.",
  identifier: "CapabilitiesEnvelope",
});
export type CapabilitiesEnvelope = typeof CapabilitiesEnvelope.Type;

// --- Profiles & Connect Sessions ---

export const PaginationMeta = Schema.Struct({
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({
  description: "Opaque keyset pagination cursor metadata.",
  identifier: "PaginationMeta",
});
export type PaginationMeta = typeof PaginationMeta.Type;

export const ProfileDto = Schema.Struct({
  createdAt: Schema.NonEmptyString,
  displayName: Schema.NonEmptyString,
  externalId: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  metadata: Schema.Record(Schema.String, Schema.String),
  organizationId: Schema.NonEmptyString,
  timeZone: Schema.NonEmptyString,
  updatedAt: Schema.NonEmptyString,
}).annotate({
  description: "Multi-tenant customer profile grouping connected social & ad accounts.",
  identifier: "Profile",
});
export type ProfileDto = typeof ProfileDto.Type;

/** A list answers up to 100 profiles at once, each with all its metadata. */
export const maxProfileMetadataKeys = 50;
export const maxProfileMetadataKeyLength = 64;
export const maxProfileMetadataValueLength = 512;

const ProfileMetadataInput = Schema.Record(
  Schema.String,
  Schema.String.check(Schema.isMaxLength(maxProfileMetadataValueLength)),
)
  .annotate({
    description: `Your own labels. At most ${String(maxProfileMetadataKeys)} keys of ${String(maxProfileMetadataKeyLength)} characters, with values of ${String(maxProfileMetadataValueLength)} characters.`,
  })
  .check(
    Schema.isMaxProperties(maxProfileMetadataKeys),
    Schema.isPropertyNames(Schema.String.check(Schema.isMaxLength(maxProfileMetadataKeyLength))),
  );

export const CreateProfilePayload = Schema.Struct({
  displayName: Schema.NonEmptyString.check(Schema.isMaxLength(160)),
  externalId: Schema.NonEmptyString.check(Schema.isMaxLength(128)),
  metadata: Schema.optionalKey(ProfileMetadataInput),
  timeZone: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(64))),
}).annotate({
  description: "Payload for creating a multi-tenant customer profile.",
  identifier: "CreateProfileRequest",
});

export const UpsertProfileBody = Schema.Struct({
  displayName: Schema.NonEmptyString.check(Schema.isMaxLength(160)),
  metadata: Schema.optionalKey(ProfileMetadataInput),
  timeZone: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(64))),
}).annotate({
  description: "Payload for idempotent upsert of a customer profile by `externalId`.",
  identifier: "UpsertProfileBody",
});

export const ConnectSessionCandidateDto = Schema.Struct({
  displayName: Schema.String,
  externalAccountId: Schema.String,
  handle: Schema.String,
});

export const ConnectSessionDto = Schema.Struct({
  candidates: Schema.Array(ConnectSessionCandidateDto),
  connectUrl: Schema.NonEmptyString,
  createdAt: Schema.NonEmptyString,
  credentialsMode: CredentialsMode,
  expiresAt: Schema.NonEmptyString,
  headless: Schema.Boolean,
  id: Schema.NonEmptyString,
  platform: SocialPlatform,
  profileId: Schema.NonEmptyString,
  redirectUrl: Schema.NonEmptyString,
  scopes: Schema.Array(Schema.String),
  selectedAccountIds: Schema.Array(Schema.String),
  status: Schema.Literals(["pending", "awaiting_selection", "completed", "failed", "expired"]),
  updatedAt: Schema.NonEmptyString,
}).annotate({
  description: "Short-lived white-label `/connect/:token` social OAuth session.",
  identifier: "ConnectSession",
});

export const CreateConnectSessionPayload = Schema.Struct({
  credentialsMode: Schema.optionalKey(Schema.Literals(["managed_oauth", "byo_credentials"])),
  headless: Schema.optionalKey(Schema.Boolean),
  platform: SocialPlatform,
  profileId: Schema.NonEmptyString.check(Schema.isMaxLength(128)),
  redirectUrl: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  scopes: Schema.optionalKey(
    Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(256))).check(
      Schema.isMaxLength(maxOAuthScopes),
    ),
  ),
  ttlSeconds: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(60), Schema.isLessThanOrEqualTo(3600)),
  ),
}).annotate({
  description: "Request payload to mint a short-lived social `/connect/:token` OAuth session.",
  identifier: "CreateConnectSessionRequest",
});

export const FinalizeConnectSessionPayload = Schema.Struct({
  selectedAccountIds: Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(256))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxSelectedAccounts),
  ),
}).annotate({
  description: "Request payload to finalize headless page/account selection.",
  identifier: "FinalizeConnectSessionRequest",
});

export const BlueskyAppPasswordConnectPayload = Schema.Struct({
  appPassword: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  identifier: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  profileId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(128))),
  serviceUrl: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(512))),
}).annotate({
  description: "Request payload to connect a Bluesky account via an App Password.",
  identifier: "BlueskyAppPasswordConnectRequest",
});

export const BlueskyConnectionDto = Schema.Struct({
  credentialsMode: Schema.Literal("app_password"),
  externalAccountId: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  platform: Schema.Literal("bluesky"),
  profileId: Schema.NullOr(Schema.String),
  serviceUrl: Schema.NonEmptyString,
  status: Schema.Literal("active"),
}).annotate({
  description: "Connected Bluesky account summary backed by encrypted TokenVault credentials.",
  identifier: "BlueskyConnection",
});

// --- Media Uploads (Single PUT, S3 Multipart, From-URL) ---

export const InitiateMediaUploadPayload = Schema.Struct({
  byteSize: Schema.Int.check(Schema.isGreaterThan(0)),
  fileName: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  mimeType: MediaType,
  multipart: Schema.optionalKey(Schema.Boolean),
  partSizeBytes: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(5 * 1024 * 1024)),
  ),
  profileId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(128))),
}).annotate({
  description: "Request payload to initiate a direct presigned single PUT or S3 multipart upload.",
  identifier: "InitiateMediaUploadRequest",
});

export const MultipartUploadPartDto = Schema.Struct({
  partNumber: Schema.Int,
  uploadUrl: Schema.NonEmptyString,
});

export const InitiateMediaUploadDto = Schema.Struct({
  bucket: Schema.NonEmptyString,
  expiresInSeconds: Schema.Int,
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  mediaId: Schema.NonEmptyString,
  objectKey: Schema.NonEmptyString,
  partSizeBytes: Schema.optionalKey(Schema.Int),
  parts: Schema.optionalKey(Schema.Array(MultipartUploadPartDto)),
  publicUrl: Schema.NonEmptyString,
  uploadId: Schema.optionalKey(Schema.NonEmptyString),
  uploadMode: Schema.Literals(["single_put", "s3_multipart"]),
  uploadUrl: Schema.optionalKey(Schema.NonEmptyString),
  zeroRecompression: Schema.Literal(true),
}).annotate({
  description: "Presigned single PUT or S3 multipart upload instructions (zero API buffering).",
  identifier: "InitiateMediaUploadResponse",
});

export const ResignMediaPartsPayload = Schema.Struct({
  partNumbers: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxMultipartUploadParts),
  ),
}).annotate({
  description: "Part numbers requiring fresh presigned S3 upload URLs.",
  identifier: "ResignMediaPartsRequest",
});

export const CompleteMediaUploadPayload = Schema.Struct({
  parts: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        etag: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
        partNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      }),
    ).check(Schema.isMaxLength(maxMultipartUploadParts)),
  ),
  sha256: Schema.optionalKey(Schema.NonEmptyString),
}).annotate({
  description: "Payload completing a single PUT or S3 multipart media upload.",
  identifier: "CompleteMediaUploadRequest",
});

export const MediaReadyDto = Schema.Struct({
  mediaId: Schema.NonEmptyString,
  objectKey: Schema.NonEmptyString,
  publicUrl: Schema.NonEmptyString,
  status: Schema.Literals(["ready", "aborted"]),
}).annotate({
  description: "Finalized or aborted media upload state.",
  identifier: "MediaUploadStatus",
});

export const IngestMediaFromUrlPayload = Schema.Struct({
  fileName: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  mimeType: Schema.optionalKey(MediaType),
  profileId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(128))),
  sourceUrl: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
}).annotate({
  description: "Request payload to register/ingest media from an SSRF-checked public HTTPS URL.",
  identifier: "IngestMediaFromUrlRequest",
});

// --- Pre-Flight Post Validation, Single-Target Retry & Human Approval ---

export const ValidatePostMediaMeta = Schema.Struct({
  altText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxAltTextLength))),
  byteSize: Schema.Int.check(Schema.isGreaterThan(0)),
  contentType: MediaType,
  durationMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  height: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  width: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export const ValidatePostPayload = Schema.Struct({
  parts: Schema.Array(
    Schema.Struct({
      media: Schema.optionalKey(
        Schema.Array(ValidatePostMediaMeta).check(Schema.isMaxLength(maxMediaPerPost)),
      ),
      text: Schema.String.check(Schema.isMaxLength(maxPostTextLength)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(maxPostParts)),
  targets: Schema.Array(
    Schema.Struct({
      firstComment: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxPostTextLength))),
      options: Schema.optionalKey(TargetOptionsSchema),
      platform: SocialPlatform,
      targetId: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(maxPostTargets)),
}).annotate({
  description:
    "Pre-flight validation payload checked against platform text, media, disclosure, and billing rules.",
  identifier: "ValidatePostRequest",
});

export const ValidationIssueDto = Schema.Struct({
  code: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
  partIndex: Schema.Int,
  platform: SocialPlatform,
  targetId: Schema.NonEmptyString,
});

/** Most issues, and most warnings, that one validation returns. */
export const maxValidationDiagnostics = 500;

export const ValidatePostResponseDto = Schema.Struct({
  issues: Schema.Array(ValidationIssueDto).annotate({
    description: `What would stop the post, at most the first ${String(maxValidationDiagnostics)}.`,
  }),
  valid: Schema.Boolean,
  warnings: Schema.Array(ValidationIssueDto).annotate({
    description: `What to check before publishing, at most the first ${String(maxValidationDiagnostics)}.`,
  }),
}).annotate({
  description: "Pre-flight validation report without mutating state or dispatching upstream calls.",
  identifier: "ValidatePostResponse",
});

export const RetryPostTargetResponseDto = Schema.Struct({
  postId: Schema.NonEmptyString,
  status: Schema.Literal("queued"),
  targetId: Schema.NonEmptyString,
}).annotate({
  description: "Queued retry confirmation for a single failed delivery target.",
  identifier: "RetryPostTargetResponse",
});

export const ApprovePostPayload = Schema.Struct({
  revision: PostRevision,
}).annotate({
  description: "The revision of the post you reviewed. A post that changed since is refused.",
  identifier: "ApprovePostRequest",
});

export const ApprovePostResponseDto = Schema.Struct({
  approvedBy: Schema.NonEmptyString,
  postId: Schema.NonEmptyString,
  status: Schema.Literal("approved"),
}).annotate({
  description: "Interactive human approval confirmation for a YouTube or review-gated post.",
  identifier: "ApprovePostResponse",
});

// --- Strictly Separated Analytics, Usage & Webhook DLQ ---

export const OrganicPostsAnalyticsReadyResponse = Schema.Struct({
  backfillPending: Schema.Literal(false),
  data: Schema.Array(OrganicPostMetricSnapshot),
  pagination: PaginationMeta,
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
}).annotate({
  description: "Strictly organic post-level analytics snapshots (unavailable metrics are null).",
  identifier: "OrganicPostsAnalyticsReadyResponse",
});

export const AnalyticsBackfillPendingResponse = Schema.Struct({
  backfillJobId: Schema.NonEmptyString,
  backfillPending: Schema.Literal(true),
  estimatedReadyInSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
}).annotate({
  description: "HTTP 202 response indicating initial analytics backfill is in progress.",
  httpApiStatus: 202,
  identifier: "AnalyticsBackfillPendingResponse",
});

export const OrganicAccountsAnalyticsResponse = Schema.Struct({
  data: Schema.Array(OrganicAccountMetricSnapshot),
  pagination: PaginationMeta,
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
}).annotate({
  description: "Strictly organic account-level analytics snapshots.",
  identifier: "OrganicAccountsAnalyticsResponse",
});

export const PaidAdsAnalyticsResponse = Schema.Struct({
  data: Schema.Array(PaidAdDailyMetric),
  pagination: PaginationMeta,
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
}).annotate({
  description: "Strictly paid ad campaign/adset/ad daily metrics (requires `ads:read` scope).",
  identifier: "PaidAdsAnalyticsResponse",
});

export const TimeSeriesOrigin = Schema.Literals(["all", "peal", "native"]).annotate({
  description:
    "Which posts to count: those that went out through Peal, those made elsewhere, or both.",
  identifier: "TimeSeriesOrigin",
});

export const UsageSummaryDto = Schema.Struct({
  accountsConnected: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  dlqCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  planTier: Schema.NonEmptyString,
  postsPublishedThisMonth: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  profilesCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  webhookEndpointsActive: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  workspaceId: Schema.NonEmptyString,
}).annotate({
  description: "Workspace plan tier, connected account volume, and webhook DLQ usage summary.",
  identifier: "UsageSummary",
});

export const SendTestWebhookPayload = Schema.Struct({
  eventType: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(96))),
}).annotate({
  description: "Optional event type override when sending a synthetic test webhook ping.",
  identifier: "SendTestWebhookRequest",
});

export const TestWebhookDeliveryDto = Schema.Struct({
  deliveryId: Schema.NonEmptyString,
  endpointId: Schema.NonEmptyString,
  eventType: Schema.NonEmptyString,
  status: Schema.Literals(["queued", "delivered", "failed"]),
  statusCode: Schema.NullOr(Schema.Int),
}).annotate({
  description: "Result of dispatching a synthetic Standard Webhooks test delivery.",
  identifier: "TestWebhookDeliveryResponse",
});

export const ReplayWebhookDeliveryDto = Schema.Struct({
  deliveryId: Schema.NonEmptyString,
  endpointId: Schema.NonEmptyString,
  replayedAt: Schema.NonEmptyString,
  status: Schema.Literal("queued"),
}).annotate({
  description: "Confirmation that a quarantined DLQ webhook delivery was queued for replay.",
  identifier: "ReplayWebhookDeliveryResponse",
});

// --- Paid Ads Safety, Connections & Change Sheets ---

export const CreateAdConnectSessionPayload = Schema.Struct({
  network: AdNetwork,
  profileId: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(128))),
  redirectUrl: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
}).annotate({
  description: "Human-session request to start an interactive paid ad account OAuth session.",
  identifier: "CreateAdConnectSessionRequest",
});

export const AdConnectSessionDto = Schema.Struct({
  connectUrl: Schema.NonEmptyString,
  expiresAt: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  network: AdNetwork,
  status: Schema.Literal("pending"),
}).annotate({
  description: "Short-lived interactive paid ad account OAuth connect session.",
  identifier: "AdConnectSession",
});

export const UpdateAdAccountSafetyPayload = Schema.Struct({
  currency: Iso4217Currency,
  dailyBudgetCapMinorUnits: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  enableWrites: Schema.Boolean,
  learningPhaseWarnDeltaPct: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  ),
  max24hBudgetDeltaPct: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(500)),
  ),
  maxCampaignsCreatedPer24h: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  monthlySpendCeilingMinorUnits: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  description:
    "Human-owner safety ceiling configuration for a connected ad account in its native ISO-4217 currency.",
  identifier: "UpdateAdAccountSafetyRequest",
});

export const AdAccountSafetyDto = Schema.Struct({
  adAccountId: Schema.NonEmptyString,
  currency: Iso4217Currency,
  dailyBudgetCapMinorUnits: Schema.Int,
  enableWrites: Schema.Boolean,
  learningPhaseWarnDeltaPct: Schema.Int,
  max24hBudgetDeltaPct: Schema.Int,
  maxCampaignsCreatedPer24h: Schema.Int,
  monthlySpendCeilingMinorUnits: Schema.Int,
  status: Schema.Literals(["connectedReadOnly", "writesApproved"]),
}).annotate({
  description: "Active spend ceilings and write-approval status for a connected ad account.",
  identifier: "AdAccountSafety",
});
export type AdAccountSafetyDto = typeof AdAccountSafetyDto.Type;

export const ProposeChangeSheetPayload = Schema.Struct({
  adAccountId: Schema.NonEmptyString,
  boostSpec: Schema.optionalKey(MetaBoostSpec),
  currency: Iso4217Currency,
  currentDailyBudgetMinorUnits: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  currentValue: AdChangeTextInput,
  field: AdChangeTextInput.check(Schema.isMinLength(1)),
  kind: AdChangeKind,
  network: AdNetwork,
  proposedDailyBudgetMinorUnits: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  proposedValue: AdChangeTextInput,
  rationale: Schema.NonEmptyString.check(Schema.isMaxLength(2000)),
  targetRef: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
}).annotate({
  description:
    "Agent or team member Change Sheet proposal (always created in `pendingApproval`, never self-approved).",
  identifier: "ProposeChangeSheetRequest",
});

export const AdChangeSheetDto = Schema.Struct({
  adAccountId: Schema.NonEmptyString,
  approvedBy: Schema.NullOr(Schema.String),
  budgetDeltaPct: Schema.NullOr(Schema.Finite),
  createdAt: Schema.NonEmptyString,
  currency: Iso4217Currency,
  /** Read from the ad network. `null` until Peal has read it or when there is no daily budget. */
  currentDailyBudgetMinorUnits: Schema.NullOr(Schema.Int),
  currentValue: Schema.String,
  failureReason: Schema.optionalKey(
    Schema.NullOr(Schema.String).annotate({
      description: "Why the change failed, or why its outcome is unknown.",
    }),
  ),
  field: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  kind: AdChangeKind,
  lastRollbackError: Schema.optionalKey(
    Schema.NullOr(Schema.String).annotate({ description: "Why the last rollback failed." }),
  ),
  learningPhaseWarning: Schema.Boolean,
  network: AdNetwork,
  proposedBy: Schema.NonEmptyString,
  /** The API key or MCP client that sent the proposal. `null` for a signed-in person. */
  proposedByCredentialId: Schema.NullOr(Schema.String),
  proposedByKind: Schema.Literals(["member", "agent"]),
  /** The daily budget that runs once approved. */
  proposedDailyBudgetMinorUnits: Schema.NullOr(Schema.Int),
  proposedValue: Schema.String,
  rationale: Schema.NonEmptyString,
  status: AdChangeStatus,
  targetRef: Schema.NonEmptyString,
}).annotate({
  description: "Paid ads Change Sheet with structured diff, learning-phase flag, and audit trail.",
  identifier: "AdChangeSheet",
});
export type AdChangeSheetDto = typeof AdChangeSheetDto.Type;

export const ApproveChangeSheetPayload = Schema.Struct({
  expectedDailyBudgetMinorUnits: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
    description:
      "The Change Sheet's `proposedDailyBudgetMinorUnits` as you saw it. The approval is refused if it differs.",
  }),
}).annotate({
  description: "The daily budget the owner is approving.",
  identifier: "ApproveChangeSheetRequest",
});

export const RejectChangeSheetPayload = Schema.Struct({
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
}).annotate({
  description: "Optional reason when rejecting a proposed Change Sheet.",
  identifier: "RejectChangeSheetRequest",
});

/**
 * RESTful `/v1/*` resource group mounted alongside domain command routes inside `PealPublicHttpApi`
 * so `OpenApi.fromApi` and `bun run openapi:export` emit a single unified OpenAPI 3.1.0 contract.
 */
export const PublicRestGroup = /*#__PURE__*/ HttpApiGroup.make("rest")
  .add(
    HttpApiEndpoint.get("getCapabilities", "/capabilities", {
      success: CapabilitiesEnvelope,
    }),
  )
  .add(
    HttpApiEndpoint.get("listProfiles", "/profiles", {
      error: CommonApiErrors,
      query: {
        cursor: Schema.optional(Schema.String),
        externalId: Schema.optional(Schema.String),
        limit: Schema.optional(Schema.FiniteFromString),
      },
      success: Schema.Struct({
        data: Schema.Array(ProfileDto),
        pagination: PaginationMeta,
      }),
    }),
  )
  .add(
    HttpApiEndpoint.post("createProfile", "/profiles", {
      error: CommonApiErrors,
      payload: CreateProfilePayload,
      success: Schema.Struct({ data: ProfileDto }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getProfile", "/profiles/:profileId", {
      error: CommonApiErrors,
      params: { profileId: Schema.NonEmptyString },
      success: Schema.Struct({ data: ProfileDto }),
    }),
  )
  .add(
    HttpApiEndpoint.put("upsertProfileByExternalId", "/profiles/by-external/:externalId", {
      error: CommonApiErrors,
      params: { externalId: Schema.NonEmptyString },
      payload: UpsertProfileBody,
      success: Schema.Struct({ created: Schema.Boolean, data: ProfileDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("createConnectSession", "/connect-sessions", {
      error: CommonApiErrors,
      payload: CreateConnectSessionPayload,
      success: Schema.Struct({ data: ConnectSessionDto }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getConnectSession", "/connect-sessions/:sessionId", {
      error: CommonApiErrors,
      params: { sessionId: Schema.NonEmptyString },
      success: Schema.Struct({ data: ConnectSessionDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("finalizeConnectSession", "/connect-sessions/:sessionId/finalize", {
      error: CommonApiErrors,
      params: { sessionId: Schema.NonEmptyString },
      payload: FinalizeConnectSessionPayload,
      success: Schema.Struct({ data: ConnectSessionDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("connectBlueskyAppPassword", "/connections/bluesky/app-password", {
      error: CommonApiErrors,
      payload: BlueskyAppPasswordConnectPayload,
      success: Schema.Struct({ data: BlueskyConnectionDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("initiateMediaUpload", "/media/uploads", {
      error: CommonApiErrors,
      payload: InitiateMediaUploadPayload,
      success: Schema.Struct({ data: InitiateMediaUploadDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("resignMediaUploadParts", "/media/uploads/:mediaId/parts/resign", {
      error: CommonApiErrors,
      params: { mediaId: Schema.NonEmptyString },
      payload: ResignMediaPartsPayload,
      success: Schema.Struct({
        data: Schema.Struct({ parts: Schema.Array(MultipartUploadPartDto) }),
      }),
    }),
  )
  .add(
    HttpApiEndpoint.post("completeMediaUpload", "/media/uploads/:mediaId/complete", {
      error: CommonApiErrors,
      params: { mediaId: Schema.NonEmptyString },
      payload: CompleteMediaUploadPayload,
      success: Schema.Struct({ data: MediaReadyDto }),
    }),
  )
  .add(
    HttpApiEndpoint.delete("abortMediaUpload", "/media/uploads/:mediaId", {
      error: CommonApiErrors,
      params: { mediaId: Schema.NonEmptyString },
      success: Schema.Struct({ data: MediaReadyDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("ingestMediaFromUrl", "/media/from-url", {
      error: CommonApiErrors,
      payload: IngestMediaFromUrlPayload,
      success: Schema.Struct({ data: MediaReadyDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("validatePost", "/posts/validate", {
      error: CommonApiErrors,
      payload: ValidatePostPayload,
      success: Schema.Struct({ data: ValidatePostResponseDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("retryPostTarget", "/posts/:postId/targets/:targetId/retry", {
      error: CommonApiErrors,
      params: {
        postId: Schema.NonEmptyString,
        targetId: Schema.NonEmptyString,
      },
      success: Schema.Struct({ data: RetryPostTargetResponseDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("approvePost", "/posts/:postId/approve", {
      error: CommonApiErrors,
      params: { postId: Schema.NonEmptyString },
      payload: ApprovePostPayload,
      success: Schema.Struct({ data: ApprovePostResponseDto }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getOrganicPostAnalytics", "/analytics/posts", {
      error: CommonApiErrors,
      query: {
        connectionId: Schema.optional(Schema.String),
        cursor: Schema.optional(Schema.String),
        from: Schema.optional(CalendarDay),
        limit: Schema.optional(Schema.FiniteFromString),
        platform: Schema.optional(Schema.String),
        profileId: Schema.optional(Schema.String),
        to: Schema.optional(CalendarDay),
      },
      success: [OrganicPostsAnalyticsReadyResponse, AnalyticsBackfillPendingResponse],
    }),
  )
  .add(
    HttpApiEndpoint.get("getOrganicAccountAnalytics", "/analytics/accounts", {
      error: CommonApiErrors,
      query: {
        connectionId: Schema.optional(Schema.String),
        cursor: Schema.optional(Schema.String),
        from: Schema.optional(CalendarDay),
        limit: Schema.optional(Schema.FiniteFromString),
        platform: Schema.optional(Schema.String),
        profileId: Schema.optional(Schema.String),
        to: Schema.optional(CalendarDay),
      },
      success: OrganicAccountsAnalyticsResponse,
    }),
  )
  .add(
    HttpApiEndpoint.get("getPaidAdAnalytics", "/analytics/ads", {
      error: CommonApiErrors,
      query: {
        adAccountId: Schema.optional(Schema.String),
        cursor: Schema.optional(Schema.String),
        from: Schema.optional(CalendarDay),
        limit: Schema.optional(Schema.FiniteFromString),
        network: Schema.optional(Schema.String),
        profileId: Schema.optional(Schema.String),
        to: Schema.optional(CalendarDay),
      },
      success: PaidAdsAnalyticsResponse,
    }),
  )
  .add(
    HttpApiEndpoint.get("getAnalyticsTimeSeries", "/analytics/timeseries", {
      error: CommonApiErrors,
      query: {
        adAccountId: Schema.optional(Schema.String),
        from: CalendarDay,
        origin: Schema.optional(TimeSeriesOrigin),
        platform: Schema.optional(Schema.String),
        scope: AnalyticsScope,
        to: CalendarDay,
      },
      success: Schema.Struct({ data: AnalyticsTimeSeries }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getAnalyticsDelta", "/analytics/delta", {
      error: CommonApiErrors,
      query: {
        adAccountId: Schema.optional(Schema.String),
        connectionId: Schema.optional(Schema.String),
        limit: Schema.optional(Schema.FiniteFromString),
        profileId: Schema.optional(Schema.String),
        since: Schema.optional(Schema.String),
      },
      success: Schema.Struct({ data: AnalyticsDeltaPage }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getUsage", "/usage", {
      error: CommonApiErrors,
      success: Schema.Struct({ data: UsageSummaryDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("sendTestWebhook", "/webhooks/endpoints/:endpointId/test", {
      error: CommonApiErrors,
      params: { endpointId: Schema.NonEmptyString },
      payload: SendTestWebhookPayload,
      success: Schema.Struct({ data: TestWebhookDeliveryDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post(
      "replayWebhookDelivery",
      "/webhooks/endpoints/:endpointId/deliveries/:deliveryId/replay",
      {
        error: CommonApiErrors,
        params: {
          deliveryId: Schema.NonEmptyString,
          endpointId: Schema.NonEmptyString,
        },
        success: Schema.Struct({ data: ReplayWebhookDeliveryDto }),
      },
    ),
  )
  .add(
    HttpApiEndpoint.post("createAdConnectSession", "/ads/connections/sessions", {
      error: CommonApiErrors,
      payload: CreateAdConnectSessionPayload,
      success: Schema.Struct({ data: AdConnectSessionDto }),
    }),
  )
  .add(
    HttpApiEndpoint.delete("disconnectAdConnection", "/ads/connections/:connectionId", {
      error: CommonApiErrors,
      params: { connectionId: Schema.NonEmptyString },
      success: Schema.Struct({
        data: Schema.Struct({
          connectionId: Schema.NonEmptyString,
          status: Schema.Literal("disconnected"),
        }),
      }),
    }),
  )
  .add(
    HttpApiEndpoint.patch("updateAdAccountSafety", "/ads/accounts/:adAccountId", {
      error: CommonApiErrors,
      params: { adAccountId: Schema.NonEmptyString },
      payload: UpdateAdAccountSafetyPayload,
      success: Schema.Struct({ data: AdAccountSafetyDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("proposeAdChangeSheet", "/ads/change-sheets", {
      error: CommonApiErrors,
      payload: ProposeChangeSheetPayload,
      success: Schema.Struct({ data: AdChangeSheetDto }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getAdChangeSheet", "/ads/change-sheets/:changeSheetId", {
      error: CommonApiErrors,
      params: { changeSheetId: Schema.NonEmptyString },
      success: Schema.Struct({ data: AdChangeSheetDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("approveAdChangeSheet", "/ads/change-sheets/:changeSheetId/approve", {
      error: CommonApiErrors,
      params: { changeSheetId: Schema.NonEmptyString },
      payload: ApproveChangeSheetPayload,
      success: Schema.Struct({ data: AdChangeSheetDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("rejectAdChangeSheet", "/ads/change-sheets/:changeSheetId/reject", {
      error: CommonApiErrors,
      params: { changeSheetId: Schema.NonEmptyString },
      payload: RejectChangeSheetPayload,
      success: Schema.Struct({ data: AdChangeSheetDto }),
    }),
  )
  .add(
    HttpApiEndpoint.post("rollbackAdChangeSheet", "/ads/change-sheets/:changeSheetId/rollback", {
      error: CommonApiErrors,
      params: { changeSheetId: Schema.NonEmptyString },
      success: Schema.Struct({ data: AdChangeSheetDto }),
    }),
  )
  .prefix("/v1");
