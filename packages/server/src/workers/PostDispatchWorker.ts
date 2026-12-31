import type { PostSummary } from "@peal/domain";
import {
  MarkNeedsReconnect,
  PealApi,
  PublishDispatcher,
  PublishDispatchFailed,
  RecordTargetOutcome,
  RecordXPostUsage,
  ReleaseXPostUsage,
  SetByoXAppConfigured,
  StartPostPublishing,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import { rulesFor, postFormatOf } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import {
  isXLinkPostBlocked,
  isXPostingUnavailableOnPlan,
  utcYearMonth,
} from "@peal/shared/Pricing";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import { coverMediaIdOf, TargetOptionsSchema } from "@peal/shared/TargetOptions";
import { maxTargetWarningLength, maxTargetWarnings } from "@peal/shared/WebhookEvents";
import { xLinksIn } from "@peal/shared/XLinks";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ReservedMediaBytes } from "../adapters/social/MediaFetch.ts";
import type {
  SocialAdapterErrorKind,
  SocialMediaAttachment,
} from "../adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import type { StoredByoXAppCredentials } from "../auth/TokenVault.ts";
import { TokenVault, isPermanentVaultCredentialError } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { MediaAssetRecord, ScheduledJobRecord } from "../db/OperationalStore.ts";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  OperationalStore,
  sha256Hex,
} from "../db/OperationalStore.ts";
import type { JobShare } from "../db/OperationalStoreTypes.ts";
import { DEFAULT_JOB_LEASE_MS } from "../db/OperationalStoreTypes.ts";
import { canPostFirstComment, isXTokenBilledToServer } from "../http/oauth/descriptors.ts";
import { Mailer } from "../mail/Mailer.ts";
import { takeOwnerMail } from "../mail/UserMail.ts";
import { workspaceDisplayName } from "../mail/WorkspaceDisplayName.ts";
import { MediaStorage, resolveMediaDeliveryUrl } from "../media/MediaStorage.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { isIndependentBlueskyServer } from "../shared/BlueskyServers.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import type { JobId } from "./JobIds.ts";
import {
  enqueueJobOnce,
  findJob,
  liveVerificationJobId,
  publishJobId,
  publishTargetRetryJobId,
  webhookJobId,
} from "./JobIds.ts";
import { runInSlots } from "./JobSlots.ts";
import { reservedMediaBytesOf, startPublishTurn } from "./PublishTurn.ts";
import { markSocialAccountPublished } from "./SocialAccountPollingCadence.ts";
import { renewSocialLogin } from "./TokenHealthWorker.ts";
import { WEBHOOK_MAX_ATTEMPTS, WebhookDeliveryPayloadSchema } from "./WebhookDeliveryWorker.ts";
import { enqueueWorkspaceWebhookEvent } from "./WebhookEmitter.ts";
import {
  catchAndWarnWorkerFailure,
  formatTaggedError,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  redactMemberReason,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

export { WebhookDeliveryPayloadSchema };

/** 23-hour anti-duplicate fingerprint window preventing accidental double-posting across retries. */
export const PUBLISH_DEDUPE_WINDOW_MS = 23 * 60 * 60 * 1000;
/** Shown on a post whose account is over the plan limit. The post is kept, so it can be sent later. */
export const PAUSED_ACCOUNT_REASON =
  "This account is paused because your plan has reached its limit. Resume it in Settings > Connections, then schedule the post again.";
const LIVE_VERIFICATION_DELAY_MS = 5 * 60 * 1000;
const LIVE_VERIFICATION_MAX_ATTEMPTS = 6;
const MAX_WEBHOOK_OCCURRENCE_SCAN = 1000;
const PRIVATE_MEDIA_PRESIGN_TTL_SECONDS = 900;
const MAX_POST_DISPATCH_BACKOFF_MS = 30 * 60 * 1000;
const RECORD_OUTCOME_BACKOFF_MS = [50, 150] as const;

const isSupportedPublishMediaMimeType = (mimeType: string): boolean => {
  const [base = ""] = mimeType.split(";");
  const normalized = base.trim().toLowerCase();
  return (
    normalized.startsWith("image/") ||
    normalized.startsWith("video/") ||
    normalized === "application/pdf"
  );
};

const collectXPublishSegments = (target: {
  readonly firstComment?: string | undefined;
  readonly text: string;
  readonly threadParts?: readonly string[] | undefined;
}): readonly string[] => {
  const segments: string[] = [];
  for (const raw of [
    target.text,
    ...(target.threadParts ?? []),
    ...(target.firstComment !== undefined ? [target.firstComment] : []),
  ]) {
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      segments.push(trimmed);
    }
  }
  return segments;
};

const computePostDispatchBackoffMs = (attempts: number): number =>
  Math.min(30_000 * 2 ** Math.max(0, attempts - 1), MAX_POST_DISPATCH_BACKOFF_MS);

interface PostSummarySnapshot {
  readonly status: string;
  readonly targetCount: number;
  readonly targets?: readonly {
    readonly status?: string;
    readonly targetId: string;
  }[];
}

type MediaLookupOutcome =
  | { readonly kind: "found"; readonly media: ResolvedPublishMedia }
  | { readonly kind: "missing" }
  | { readonly kind: "transient_error"; readonly reason: string }
  | { readonly kind: "validation_error"; readonly reason: string };

const toAttachment = (file: ResolvedPublishMedia): SocialMediaAttachment => ({
  ...(file.altText !== undefined ? { altText: file.altText } : {}),
  byteSize: file.byteSize ?? 1,
  ...(file.durationMs !== undefined ? { durationMs: file.durationMs } : {}),
  mimeType: file.mimeType,
  url: file.url,
});

interface TargetMediaResolution {
  readonly coverMedia?: ResolvedPublishMedia;
  readonly media: readonly ResolvedPublishMedia[];
  readonly mediaLoadError?: string;
  readonly mediaValidationError?: string;
  readonly missingMediaIds?: readonly string[];
}

const resolvePrimaryPartAttachment = (
  mediaId: string,
  outcome: MediaLookupOutcome | undefined,
  altTextByMediaId: Readonly<Record<string, string>> | undefined,
):
  | { readonly kind: "media"; readonly media: ResolvedPublishMedia }
  | { readonly kind: "missing" }
  | { readonly kind: "transient_error"; readonly reason: string }
  | { readonly kind: "validation_error"; readonly reason: string } => {
  if (outcome === undefined || outcome.kind === "missing") {
    return { kind: "missing" };
  }
  if (outcome.kind !== "found") {
    return outcome;
  }
  if (!isSupportedPublishMediaMimeType(outcome.media.mimeType)) {
    return {
      kind: "validation_error",
      reason: `Unsupported media MIME type "${outcome.media.mimeType}" for asset ${mediaId}; expected image/*, video/*, or application/pdf.`,
    };
  }
  const trimmedAlt = altTextByMediaId?.[mediaId]?.trim();
  return {
    kind: "media",
    media:
      trimmedAlt !== undefined && trimmedAlt.length > 0
        ? { ...outcome.media, altText: trimmedAlt }
        : outcome.media,
  };
};

const resolveTargetMediaAttachments = (
  effectiveParts: readonly TargetPartSpec[],
  coverMediaId: string | undefined,
  mediaOutcomesById: ReadonlyMap<string, MediaLookupOutcome>,
  skipMediaCheck: boolean,
): TargetMediaResolution => {
  const primaryPart = skipMediaCheck ? undefined : effectiveParts[0];
  if (primaryPart === undefined) {
    return { media: [] };
  }

  let mediaValidationError = effectiveParts.slice(1).some((part) => part.mediaIds.length > 0)
    ? "Media attachments on follow-up parts are not supported by publishing adapters; attach media to the primary post part instead."
    : undefined;
  const media: ResolvedPublishMedia[] = [];
  const missingMediaIds: string[] = [];
  let coverMedia: ResolvedPublishMedia | undefined;
  let mediaLoadError: string | undefined;

  const files = [
    ...primaryPart.mediaIds.map((mediaId) => ({ isCover: false, mediaId })),
    ...(coverMediaId !== undefined ? [{ isCover: true, mediaId: coverMediaId }] : []),
  ];
  for (const { isCover, mediaId } of files) {
    const item = resolvePrimaryPartAttachment(
      mediaId,
      mediaOutcomesById.get(mediaId),
      primaryPart.altTextByMediaId,
    );
    if (item.kind === "missing") {
      missingMediaIds.push(mediaId);
    } else if (item.kind === "transient_error") {
      mediaLoadError ??= item.reason;
    } else if (item.kind === "validation_error") {
      mediaValidationError ??= item.reason;
    } else if (isCover) {
      coverMedia = item.media;
    } else {
      media.push(item.media);
    }
  }

  return {
    ...(coverMedia !== undefined ? { coverMedia } : {}),
    media,
    ...(mediaLoadError !== undefined ? { mediaLoadError } : {}),
    ...(mediaValidationError !== undefined ? { mediaValidationError } : {}),
    ...(Array.isReadonlyArrayNonEmpty(missingMediaIds) ? { missingMediaIds } : {}),
  };
};

const isSettledSkipStatus = (status: string | undefined): boolean =>
  status === "published" || status === "unconfirmed";

const extractSettledTargetStatuses = (
  postSummary: PostSummarySnapshot | undefined,
): ReadonlyMap<string, string> => {
  const statuses = new Map<string, string>();
  if (postSummary === undefined) {
    return statuses;
  }

  if (
    postSummary.status === "published" ||
    (postSummary.status === "unconfirmed" &&
      (postSummary.targets?.length ?? postSummary.targetCount) <= 1)
  ) {
    for (const target of postSummary.targets ?? []) {
      statuses.set(target.targetId, postSummary.status);
    }
  }

  for (const target of postSummary.targets ?? []) {
    if (target.status !== undefined) {
      statuses.set(target.targetId, target.status);
    }
  }

  return statuses;
};

const PublishMediaPayloadSchema = Schema.Struct({
  altText: Schema.optionalKey(Schema.String),
  byteSize: Schema.optionalKey(Schema.Finite),
  mimeType: Schema.String,
  url: Schema.String,
});

const PublishTargetPayloadSchema = Schema.Struct({
  firstComment: Schema.optionalKey(Schema.String),
  media: Schema.Array(PublishMediaPayloadSchema),
  platform: SocialPlatform,
  socialAccountId: Schema.String,
  targetId: Schema.String,
  targetOptions: Schema.optionalKey(TargetOptionsSchema),
  text: Schema.String,
  threadParts: Schema.optionalKey(Schema.Array(Schema.String)),
  xLinkGuardrailApproved: Schema.optionalKey(Schema.Boolean),
});

interface ResolvedPublishMedia {
  readonly altText?: string;
  readonly byteSize?: number;
  readonly durationMs?: number;
  readonly fingerprintUrl: string;
  readonly mimeType: string;
  readonly url: string;
}

interface ResolvedPublishTarget {
  readonly coverMedia?: ResolvedPublishMedia;
  readonly firstComment?: string;
  readonly media: readonly ResolvedPublishMedia[];
  readonly mediaLoadError?: string;
  readonly mediaValidationError?: string;
  readonly missingMediaIds?: readonly string[];
  readonly platform: SocialPlatform;
  readonly prePublishWarnings?: readonly string[];
  readonly socialAccountId: string;
  readonly targetId: string;
  readonly targetOptions?: TargetOptions;
  readonly text: string;
  readonly threadParts?: readonly string[];
  readonly xLinkGuardrailApproved?: boolean;
}

const resolveAssetMedia = (input: {
  readonly asset: MediaAssetRecord;
  readonly maybeConfig: Option.Option<ServerConfig["Service"]>;
  readonly maybeMediaStorage: Option.Option<MediaStorage["Service"]>;
}): Effect.Effect<MediaLookupOutcome> => {
  const { asset, maybeConfig, maybeMediaStorage } = input;
  if (Option.isNone(maybeConfig)) {
    return Effect.succeed({
      kind: "transient_error",
      reason: `Media storage is not configured while loading ${asset.mediaAssetId}`,
    });
  }

  return resolveMediaDeliveryUrl({
    asset,
    config: maybeConfig.value,
    expiresInSeconds: PRIVATE_MEDIA_PRESIGN_TTL_SECONDS,
    maybeMediaStorage,
  }).pipe(
    Effect.map((url): MediaLookupOutcome => ({
      kind: "found",
      media: {
        byteSize: asset.byteSize,
        fingerprintUrl: asset.publicUrl,
        mimeType: asset.contentType,
        url,
      },
    })),
    Effect.catchTags({
      MediaNotStoredError: (error) =>
        Effect.succeed<MediaLookupOutcome>({ kind: "validation_error", reason: error.reason }),
      MediaStorageError: (error) =>
        warnWorkerFailure({
          entityId: asset.mediaAssetId,
          errorTag: error._tag,
          message: "Failed to presign media download URL",
          operation: "presign_media_download",
          reason: error.reason,
          worker: "post-dispatch",
          workspaceId: asset.workspaceId,
        }).pipe(
          Effect.as<MediaLookupOutcome>({
            kind: "transient_error",
            reason: `Media storage unavailable while loading ${asset.mediaAssetId}`,
          }),
        ),
    }),
  );
};

export const PublishJobPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    postId: Schema.String,
    retryTargetIds: Schema.optionalKey(Schema.Array(Schema.String)),
    targets: Schema.optionalKey(Schema.Array(PublishTargetPayloadSchema)),
    workspaceId: Schema.String,
  }),
);
export type PublishJobPayload = typeof PublishJobPayloadSchema.Type;

export const LiveVerificationPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    externalPostId: Schema.optionalKey(Schema.String),
    platform: Schema.optionalKey(SocialPlatform),
    postId: Schema.String,
    socialAccountId: Schema.optionalKey(Schema.String),
    targetId: Schema.String,
    targetOptions: Schema.optionalKey(TargetOptionsSchema),
    workspaceId: Schema.String,
  }),
);

const resolveNextWebhookOccurrence = (input: {
  readonly endpointId: string;
  readonly eventType: string;
  readonly nowMs: number;
  readonly postId: string;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<
  { readonly eventId: string; readonly jobId: JobId; readonly occurrence: number },
  PublishDispatchFailed
> =>
  Effect.gen(function* () {
    const deliveryOf = (occurrence: number, identity: string | undefined) => ({
      eventId: [
        "evt",
        input.endpointId,
        input.postId,
        input.eventType,
        ...(identity === undefined ? [] : [identity]),
      ].join("_"),
      jobId: webhookJobId({
        endpointId: input.endpointId,
        eventType: input.eventType,
        ...(identity === undefined ? {} : { identity }),
        subjectId: input.postId,
        workspaceId: input.workspaceId,
      }),
      occurrence,
    });

    for (let occurrence = 1; occurrence <= MAX_WEBHOOK_OCCURRENCE_SCAN; occurrence += 1) {
      const delivery = deliveryOf(occurrence, occurrence === 1 ? undefined : String(occurrence));
      const existing = yield* findJob(input.store, input.workspaceId, delivery.jobId).pipe(
        Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })),
      );

      if (existing === null || existing.status === "pending" || existing.status === "running") {
        return delivery;
      }
    }

    return deliveryOf(MAX_WEBHOOK_OCCURRENCE_SCAN + 1, String(input.nowMs));
  });

const WebhookEnvelopePayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      postId: Schema.String,
      workspaceId: Schema.String,
    }),
    event_id: Schema.String,
    timestamp: Schema.Int,
    type: Schema.String,
  }),
);

const isPermanentAdapterError = (kind: SocialAdapterErrorKind): boolean =>
  kind === "auth_expired" || kind === "content_rejected" || kind === "media_rejected";

/** What a target sends to X, counting every part of a thread and the first comment. */
const planXPosts = (target: Parameters<typeof collectXPublishSegments>[0]) => {
  const segments = collectXPublishSegments(target);

  return {
    hasLink: segments.some((segment) => xLinksIn(segment).length > 0),
    postCount: Math.max(1, segments.length),
  };
};

const normalizeFingerprintThreadParts = (threadParts?: readonly string[]): readonly string[] =>
  (threadParts ?? []).map((part) => part.trim()).filter((part) => part.length > 0);

/**
 * Computes a workspace-scoped X content fingerprint (independent of `socialAccountId`) to block
 * simultaneous or repeated identical cross-account X posts ("copypasta"), which violates X
 * Automation Rules.
 */
export const computeXCrossAccountFingerprint = (input: {
  readonly text: string;
  readonly threadParts?: readonly string[];
  readonly workspaceId: string;
}): Effect.Effect<string> => {
  const normalizedThreadParts = normalizeFingerprintThreadParts(input.threadParts);

  return sha256Hex(
    JSON.stringify({
      kind: "x_cross_account",
      t: input.text.trim(),
      ...(normalizedThreadParts.length > 0 ? { tp: normalizedThreadParts } : {}),
      w: input.workspaceId,
    }),
  );
};

/**
 * Computes a deterministic SHA-256 fingerprint for `(workspace, account, platform, text, firstComment, threadParts, media)`
 * enforced across a 23-hour sliding window to eliminate duplicate posts.
 */
export const computePublishFingerprint = (input: {
  readonly firstComment?: string;
  /** A story or a reel. The same content can also go to the feed. */
  readonly format?: string | undefined;
  readonly mediaUrls: readonly string[];
  readonly platform: string;
  readonly socialAccountId: string;
  readonly text: string;
  readonly threadParts?: readonly string[];
  readonly workspaceId: string;
}): Effect.Effect<string> => {
  const normalizedThreadParts = normalizeFingerprintThreadParts(input.threadParts);
  const normalizedFirstComment = input.firstComment?.trim() ?? "";

  return sha256Hex(
    JSON.stringify({
      ...(normalizedFirstComment.length > 0 ? { fc: normalizedFirstComment } : {}),
      ...(input.format !== undefined ? { fmt: input.format } : {}),
      m: [...input.mediaUrls],
      p: input.platform,
      s: input.socialAccountId,
      t: input.text.trim(),
      ...(normalizedThreadParts.length > 0 ? { tp: normalizedThreadParts } : {}),
      w: input.workspaceId,
    }),
  );
};

const PublishWebhookAuditMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    eventType: Schema.String,
    postId: Schema.String,
  }),
);

const DEFAULT_TARGET_OPTIONS: Readonly<Record<SocialPlatform, TargetOptions>> = {
  bluesky: { platform: "bluesky" },
  facebook: { platform: "facebook" },
  instagram: { platform: "instagram" },
  linkedin: { platform: "linkedin" },
  threads: { platform: "threads" },
  tiktok: { platform: "tiktok" },
  x: { platform: "x" },
  youtube: { platform: "youtube" },
};

const defaultTargetOptions = (platform: SocialPlatform): TargetOptions =>
  DEFAULT_TARGET_OPTIONS[platform];

/** A target that didn't go out, as its owners read about it. */
interface PublishFailure {
  readonly failureReason: string;
  readonly platform: SocialPlatform;
  readonly postPreview: string;
  readonly targetId: string;
  readonly unconfirmed: boolean;
}

/** Sends one throttled publishing alert email to every workspace owner. */
const sendOwnerPostAlertMail = (input: {
  readonly buildEmail: (context: {
    readonly postUrl: string;
    readonly workspaceName: string;
  }) => Parameters<Mailer["Service"]["send"]>[0]["email"];
  readonly idempotencyKeyParts: readonly string[];
  readonly listOwnersFailureMessage: string;
  readonly postId: string;
  readonly sendFailureMessage: string;
  readonly sendOperation: string;
  readonly workspaceId: string;
}): Effect.Effect<void, never, OperationalStore> =>
  Effect.gen(function* () {
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    if (Option.isNone(maybeMailer)) {
      return;
    }

    const store = yield* OperationalStore;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const appBase = Option.isSome(maybeConfig)
      ? maybeConfig.value.appUrl.replace(/\/+$/u, "")
      : "http://127.0.0.1:4173";
    const postUrl = `${appBase}/${encodeURIComponent(input.workspaceId)}/publish/${encodeURIComponent(input.postId)}`;
    const owners = yield* store.listOwnerEmails(input.workspaceId).pipe(
      orElseWarnWorkerFailure({
        entityId: input.postId,
        fallback: () => [] as readonly string[],
        message: input.listOwnersFailureMessage,
        operation: "list_owner_emails",
        worker: "post-dispatch",
        workspaceId: input.workspaceId,
      }),
    );

    const workspaceName = yield* workspaceDisplayName(input.workspaceId);
    const email = input.buildEmail({ postUrl, workspaceName });

    yield* Effect.forEach(
      owners,
      (to) =>
        Effect.gen(function* () {
          const allowed = yield* takeOwnerMail({
            billingEnabled: Option.isSome(maybeConfig) && maybeConfig.value.billingEnabled,
            sort: "post",
            store,
            to,
            workspaceId: input.workspaceId,
          });
          if (!allowed) {
            return;
          }

          yield* maybeMailer.value.send({
            email,
            idempotencyKey: compositeKey(...input.idempotencyKeyParts, to),
            to,
          });
        }).pipe(
          catchAndWarnWorkerFailure({
            entityId: input.postId,
            message: input.sendFailureMessage,
            operation: input.sendOperation,
            worker: "post-dispatch",
            workspaceId: input.workspaceId,
          }),
        ),
      { concurrency: 4, discard: true },
    );
  });

/** Emails the owners once about a post, whatever number of its accounts failed in this round. */
const notifyPublishFailures = (input: {
  readonly failures: readonly PublishFailure[];
  readonly postId: string;
  readonly workspaceId: string;
}): Effect.Effect<void, never, OperationalStore> => {
  // Owners get one email when their accounts are paused, not one for every post that was waiting.
  const failures = input.failures
    .filter((failure) => failure.failureReason !== PAUSED_ACCOUNT_REASON)
    .toSorted((left, right) => left.targetId.localeCompare(right.targetId));
  const [first] = failures;
  if (first === undefined) {
    return Effect.void;
  }

  return sendOwnerPostAlertMail({
    buildEmail: ({ postUrl, workspaceName }) => ({
      failures,
      kind: "postPublishFailed",
      postPreview: first.postPreview.slice(0, 140),
      postUrl,
      workspaceName,
    }),
    // The provider refuses a key it has seen with another text, so the key covers it.
    idempotencyKeyParts: [
      "post-failed",
      input.workspaceId,
      input.postId,
      ...failures.flatMap((failure) => [
        failure.targetId,
        failure.unconfirmed ? "u" : "f",
        failure.failureReason,
        failure.postPreview,
      ]),
    ],
    listOwnersFailureMessage: "Failed to list workspace owner emails for publish failure alert",
    postId: input.postId,
    sendFailureMessage: "Failed to send publish failure alert email",
    sendOperation: "send_publish_failure_email",
    workspaceId: input.workspaceId,
  });
};

/** A target that went out live with non-fatal warnings, as its owners read about it. */
interface PublishWarningAlert {
  readonly platform: SocialPlatform;
  readonly postPreview: string;
  readonly targetId: string;
  readonly warnings: readonly string[];
}

/** Emails the owners once about a post that went out with non-fatal warnings. */
const notifyPublishWarnings = (input: {
  readonly postId: string;
  readonly warnings: readonly PublishWarningAlert[];
  readonly workspaceId: string;
}): Effect.Effect<void, never, OperationalStore> => {
  const warnings = input.warnings
    .filter((entry) => Array.isReadonlyArrayNonEmpty(entry.warnings))
    .toSorted((left, right) => left.targetId.localeCompare(right.targetId));
  const [first] = warnings;
  if (first === undefined) {
    return Effect.void;
  }

  return sendOwnerPostAlertMail({
    buildEmail: ({ postUrl, workspaceName }) => ({
      kind: "postPublishWarnings",
      postPreview: first.postPreview.slice(0, 140),
      postUrl,
      targets: warnings.map(({ platform, warnings: messages }) => ({
        platform,
        warnings: messages,
      })),
      workspaceName,
    }),
    idempotencyKeyParts: [
      "post-warnings",
      input.workspaceId,
      input.postId,
      ...warnings.flatMap((entry) => [entry.targetId, entry.postPreview, ...entry.warnings]),
    ],
    listOwnersFailureMessage: "Failed to list workspace owner emails for publish warning alert",
    postId: input.postId,
    sendFailureMessage: "Failed to send publish warning alert email",
    sendOperation: "send_publish_warning_email",
    workspaceId: input.workspaceId,
  });
};

interface TargetPartSpec {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly mediaIds: readonly string[];
  readonly text: string;
}

interface TargetSpecLike {
  readonly options?: TargetOptions | undefined;
  readonly overrideParts?: readonly TargetPartSpec[] | undefined;
}

const resolveEffectiveParts = (
  spec: TargetSpecLike,
  fallbackParts: readonly TargetPartSpec[] = [],
): readonly TargetPartSpec[] =>
  spec.overrideParts !== undefined && Array.isReadonlyArrayNonEmpty(spec.overrideParts)
    ? spec.overrideParts
    : fallbackParts;

const collectUniqueTargetMediaIds = (
  targetSpecs: readonly TargetSpecLike[],
  fallbackParts: readonly TargetPartSpec[] | undefined,
): readonly string[] => {
  const uniqueMediaIds = new Set<string>();
  for (const spec of targetSpecs) {
    for (const mediaId of resolveEffectiveParts(spec, fallbackParts)[0]?.mediaIds ?? []) {
      uniqueMediaIds.add(mediaId);
    }
    const coverMediaId = coverMediaIdOf(spec.options);
    if (coverMediaId !== undefined) {
      uniqueMediaIds.add(coverMediaId);
    }
  }
  return [...uniqueMediaIds];
};

interface ExpiredJobMediaLookup {
  readonly erroredMediaIds: ReadonlySet<string>;
  readonly mediaUrlById: ReadonlyMap<string, string>;
  readonly missingMediaIds: ReadonlySet<string>;
}

const loadExpiredJobMediaUrls = (
  store: OperationalStore["Service"],
  workspaceId: string,
  mediaIds: readonly string[],
): Effect.Effect<ExpiredJobMediaLookup> => {
  const uniqueMediaIds = [...new Set(mediaIds)];
  if (Array.isReadonlyArrayEmpty(uniqueMediaIds)) {
    return Effect.succeed({
      erroredMediaIds: new Set<string>(),
      mediaUrlById: new Map<string, string>(),
      missingMediaIds: new Set<string>(),
    });
  }

  return store.listMediaAssetsByIds(workspaceId, uniqueMediaIds).pipe(
    Effect.result,
    Effect.tap((result) =>
      Result.isFailure(result)
        ? warnWorkerFailure({
            entityId: uniqueMediaIds.join(","),
            errorTag: result.failure._tag,
            message: "Failed to load media assets while settling expired final-attempt publish",
            operation: "list_media_assets_by_ids",
            reason: result.failure.reason,
            worker: "post-dispatch",
            workspaceId,
          })
        : Effect.void,
    ),
    Effect.map((result) => {
      const erroredMediaIds = new Set<string>();
      const mediaUrlById = new Map<string, string>();
      const missingMediaIds = new Set<string>();

      if (Result.isFailure(result)) {
        for (const mediaId of uniqueMediaIds) {
          erroredMediaIds.add(mediaId);
        }
        return { erroredMediaIds, mediaUrlById, missingMediaIds };
      }

      for (const asset of result.success) {
        mediaUrlById.set(asset.mediaAssetId, asset.publicUrl);
      }
      for (const mediaId of uniqueMediaIds) {
        if (!mediaUrlById.has(mediaId)) {
          missingMediaIds.add(mediaId);
        }
      }
      return { erroredMediaIds, mediaUrlById, missingMediaIds };
    }),
  );
};

interface ExpiredTargetSpec {
  readonly firstComment?: string | undefined;
  readonly options?: TargetOptions | undefined;
  readonly overrideParts?: readonly TargetPartSpec[] | undefined;
  readonly platform: SocialPlatform;
  readonly socialAccountId: string;
  readonly targetId: string;
}

interface TargetFollowUpResolution {
  readonly extraParts: readonly string[] | undefined;
  readonly firstComment: string | undefined;
  readonly prePublishWarnings: readonly string[];
}

const resolveUnsupportedFollowUp = (input: {
  readonly explicitFirstComment: string;
  readonly nonEmptyExtraParts: readonly string[];
  readonly platform: SocialPlatform;
}): TargetFollowUpResolution => ({
  extraParts: undefined,
  firstComment: undefined,
  prePublishWarnings: [
    ...(input.explicitFirstComment.length > 0
      ? [`${input.platform} does not support first comments; firstComment was not posted.`]
      : []),
    ...(Array.isReadonlyArrayNonEmpty(input.nonEmptyExtraParts)
      ? [
          `${input.platform} does not support follow-up parts; ${String(input.nonEmptyExtraParts.length)} extra part(s) were not posted.`,
        ]
      : []),
  ],
});

const resolveCommentFollowUp = (input: {
  readonly explicitFirstComment: string;
  readonly nonEmptyExtraParts: readonly string[];
  readonly platform: SocialPlatform;
  readonly rawExtraParts: readonly string[] | undefined;
}): TargetFollowUpResolution => {
  if (input.explicitFirstComment.length > 0) {
    return {
      extraParts: undefined,
      firstComment: input.explicitFirstComment,
      prePublishWarnings: Array.isReadonlyArrayNonEmpty(input.nonEmptyExtraParts)
        ? [
            `${input.platform} supports only one first comment; ${String(input.nonEmptyExtraParts.length)} extra part(s) were not posted.`,
          ]
        : [],
    };
  }

  if (input.platform === "youtube") {
    return {
      extraParts: undefined,
      firstComment: undefined,
      prePublishWarnings: Array.isReadonlyArrayNonEmpty(input.nonEmptyExtraParts)
        ? [
            "Extra post parts are not posted as a YouTube comment; set firstComment on the YouTube target instead.",
          ]
        : [],
    };
  }

  const secondPartText = input.rawExtraParts?.[0]?.trim() ?? "";
  const droppedParts = (input.rawExtraParts ?? [])
    .slice(1)
    .filter((part) => part.trim().length > 0);

  return {
    extraParts: undefined,
    firstComment: secondPartText.length > 0 ? secondPartText : undefined,
    prePublishWarnings: Array.isReadonlyArrayNonEmpty(droppedParts)
      ? [
          `${input.platform} supports only one first comment; ${String(droppedParts.length)} extra part(s) from part #3 onward were not posted.`,
        ]
      : [],
  };
};

const resolveTargetFollowUp = (
  spec: {
    readonly firstComment?: string | undefined;
    readonly options?: TargetOptions | undefined;
    readonly platform: SocialPlatform;
  },
  rawExtraParts: readonly string[] | undefined,
): TargetFollowUpResolution => {
  const explicitFirstComment = spec.firstComment?.trim() ?? "";
  const followUps = rulesFor(spec.platform, spec.options).followUps;
  const nonEmptyExtraParts = (rawExtraParts ?? []).filter((part) => part.trim().length > 0);

  if (followUps === undefined) {
    return resolveUnsupportedFollowUp({
      explicitFirstComment,
      nonEmptyExtraParts,
      platform: spec.platform,
    });
  }

  if (followUps.kind === "comment") {
    return resolveCommentFollowUp({
      explicitFirstComment,
      nonEmptyExtraParts,
      platform: spec.platform,
      rawExtraParts,
    });
  }

  return {
    extraParts: rawExtraParts,
    firstComment: explicitFirstComment.length > 0 ? explicitFirstComment : undefined,
    prePublishWarnings: [],
  };
};

const extractTargetTextParts = (
  spec: {
    readonly firstComment?: string | undefined;
    readonly options?: TargetOptions | undefined;
    readonly overrideParts?: readonly TargetPartSpec[] | undefined;
    readonly platform: SocialPlatform;
  },
  postSummary:
    | {
        readonly parts?: readonly TargetPartSpec[] | undefined;
        readonly previewText?: string | undefined;
      }
    | undefined,
) => {
  const effectiveParts = resolveEffectiveParts(spec, postSummary?.parts);
  const primaryText = effectiveParts[0]?.text ?? postSummary?.previewText ?? "";
  const rawExtraParts =
    effectiveParts.length > 1 ? effectiveParts.slice(1).map((part) => part.text) : undefined;
  const { extraParts, firstComment, prePublishWarnings } = resolveTargetFollowUp(
    spec,
    rawExtraParts,
  );

  return { effectiveParts, extraParts, firstComment, prePublishWarnings, primaryText };
};

const resolveExpiredTargetTextAndMedia = (
  spec: ExpiredTargetSpec,
  postSummary: {
    readonly parts?: readonly TargetPartSpec[] | undefined;
    readonly previewText?: string | undefined;
  },
  mediaLookup: ExpiredJobMediaLookup,
) => {
  const { effectiveParts, extraParts, firstComment, primaryText } = extractTargetTextParts(
    spec,
    postSummary,
  );
  const primaryMediaIds = effectiveParts[0]?.mediaIds ?? [];
  const hasMediaLookupError = primaryMediaIds.some((mediaId) =>
    mediaLookup.erroredMediaIds.has(mediaId),
  );
  const hasMissingMedia = primaryMediaIds.some((mediaId) =>
    mediaLookup.missingMediaIds.has(mediaId),
  );
  const mediaUrls = primaryMediaIds
    .map((mediaId) => mediaLookup.mediaUrlById.get(mediaId))
    .filter((url): url is string => url !== undefined);
  return {
    extraParts,
    firstComment,
    hasMediaLookupError,
    hasMissingMedia,
    mediaUrls,
    primaryText,
  };
};

const SETTLED_TARGET_STATUSES = new Set(["published", "unconfirmed", "failed"]);

interface LoadedWorkspaceEntitlements {
  readonly billingEnabled: boolean;
  readonly hasPaymentMethod: boolean;
  readonly tier: PlanTier;
  readonly usageMonth?: string | undefined;
  readonly xBillingMode: "atCostCapped" | "byoApp" | "includedAllowance";
  readonly xMonthSpendCents: number;
  readonly xMonthlyCapCents: number;
  readonly xStandardPostsUsed: number;
}

type EntitlementsLoadResult =
  | { readonly _tag: "error"; readonly reason: string }
  | { readonly _tag: "ok"; readonly entitlements: LoadedWorkspaceEntitlements | null };

type ByoXLoadResult =
  | { readonly _tag: "error"; readonly permanent: boolean; readonly reason: string }
  | { readonly _tag: "ok"; readonly byoXApp: StoredByoXAppCredentials | null };

type XPublishPrecheckOutcome =
  | { readonly kind: "allow" }
  | { readonly kind: "fail"; readonly reason: string }
  | {
      /** What the post and the mail say once no try is left. `reason` is for the logs. */
      readonly failureReason: string;
      readonly kind: "transient";
      readonly reason: string;
    };

const BYO_X_CLIENT_MISMATCH_PUBLISH_REASON =
  "This X account was connected with a different X app. Reconnect it in Settings → Connections to publish with your own X app.";
const BYO_X_UNREADABLE_PUBLISH_REASON =
  "Peal could not read your saved X app credentials. Enter the Client ID and Client Secret again in Settings → Billing, then retry this post.";

const X_NOT_ON_PLAN_PUBLISH_REASON =
  "The Free plan doesn't include X posts. Upgrade, or add your own X app in Settings → Billing, then retry this post.";
const X_ALLOWANCE_USED_PUBLISH_REASON =
  "This workspace has used its X posts for the month. Choose a bigger plan, or add your own X app in Settings → Billing.";
const X_BILLING_NOT_READY_PUBLISH_REASON =
  "Peal is still setting up billing for this workspace. Retry this post in a few minutes.";

const resolveEffectiveXBillingMode = (
  entitlements: LoadedWorkspaceEntitlements | null,
  byoXResult: ByoXLoadResult,
): "atCostCapped" | "byoApp" | "includedAllowance" => {
  if (entitlements === null) {
    return "includedAllowance";
  }
  if (
    entitlements.xBillingMode === "byoApp" &&
    entitlements.billingEnabled &&
    byoXResult._tag === "ok" &&
    byoXResult.byoXApp === null
  ) {
    return "includedAllowance";
  }

  return entitlements.xBillingMode;
};

const evaluateXPublishPrecheck = (input: {
  readonly byoXResult: ByoXLoadResult;
  readonly cloudBillingFallback: boolean;
  readonly effectiveXBillingMode: "atCostCapped" | "byoApp" | "includedAllowance";
  readonly entitlementsResult: EntitlementsLoadResult;
  readonly platform: SocialPlatform;
  readonly storedOAuthClientId: string | null | undefined;
  /** Whether X bills this server for the stored token, whatever app the workspace saved. */
  readonly tokenBilledToServer: boolean;
}): XPublishPrecheckOutcome => {
  if (input.platform !== "x") {
    return { kind: "allow" };
  }

  if (input.entitlementsResult._tag === "error") {
    return input.cloudBillingFallback
      ? {
          failureReason:
            "This workspace's plan was temporarily unavailable, so the post wasn't sent. Retry it.",
          kind: "transient",
          reason: `Workspace billing entitlements temporarily unavailable: ${input.entitlementsResult.reason}`,
        }
      : { kind: "allow" };
  }

  const entitlements = input.entitlementsResult.entitlements;
  if (entitlements === null) {
    return input.cloudBillingFallback
      ? {
          failureReason: X_BILLING_NOT_READY_PUBLISH_REASON,
          kind: "transient",
          reason: X_BILLING_NOT_READY_PUBLISH_REASON,
        }
      : { kind: "allow" };
  }

  if (
    isXPostingUnavailableOnPlan({
      billingEnabled: entitlements.billingEnabled,
      tier: entitlements.tier,
      xBillingMode: input.effectiveXBillingMode,
    })
  ) {
    return { kind: "fail", reason: X_NOT_ON_PLAN_PUBLISH_REASON };
  }

  if (
    !entitlements.billingEnabled ||
    entitlements.tier === "selfHosted" ||
    input.effectiveXBillingMode !== "byoApp"
  ) {
    return { kind: "allow" };
  }

  if (input.byoXResult._tag === "error") {
    return input.byoXResult.permanent
      ? { kind: "fail", reason: BYO_X_UNREADABLE_PUBLISH_REASON }
      : {
          failureReason:
            "This workspace's X app was temporarily unavailable, so the post wasn't sent. Retry it.",
          kind: "transient",
          reason: `BYO X app credentials temporarily unavailable: ${input.byoXResult.reason}`,
        };
  }

  // Own-app mode is unmetered, so it needs a token that the workspace's own app issued.
  if (
    input.tokenBilledToServer ||
    input.storedOAuthClientId !== input.byoXResult.byoXApp?.clientId
  ) {
    return { kind: "fail", reason: BYO_X_CLIENT_MISMATCH_PUBLISH_REASON };
  }

  return { kind: "allow" };
};

const nonEmptyWarnings = (
  warnings: readonly string[] | undefined,
): readonly string[] | undefined =>
  warnings !== undefined && Array.isReadonlyArrayNonEmpty(warnings) ? warnings : undefined;

const attemptRecordTargetOutcome = (input: {
  readonly command: RecordTargetOutcome;
  readonly headers: Readonly<Record<string, string>>;
  readonly peal: typeof PealApi.Client.Service;
}): Effect.Effect<
  { readonly ok: true } | { readonly errorTag: string; readonly ok: false; readonly reason: string }
> =>
  Effect.gen(function* () {
    const exit = yield* input.peal
      .RecordTargetOutcome(input.command, { headers: input.headers })
      .pipe(Effect.result, Effect.exit);

    if (Exit.isSuccess(exit)) {
      if (Result.isSuccess(exit.value)) {
        return { ok: true } as const;
      }

      return {
        errorTag: exit.value.failure._tag,
        ok: false,
        reason: String(exit.value.failure),
      } as const;
    }

    if (Cause.hasInterruptsOnly(exit.cause)) {
      return yield* Effect.failCause(exit.cause);
    }

    return {
      errorTag: "RecordTargetOutcomeDefect",
      ok: false,
      reason: Cause.pretty(exit.cause),
    } as const;
  });

const recordOutcomeWithRetry = (input: {
  readonly failureReason: string | null;
  readonly headers: Readonly<Record<string, string>>;
  readonly liveVerification: "pending" | "unknown" | "verifiedPublic";
  readonly peal: typeof PealApi.Client.Service;
  readonly permalink: string | null;
  readonly platformPostId: string | null;
  readonly postId: PostId;
  readonly status: "failed" | "published" | "unconfirmed";
  readonly targetId: PostTargetId;
  readonly warnings?: readonly string[] | undefined;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<
  { readonly ok: true } | { readonly errorTag: string; readonly ok: false; readonly reason: string }
> =>
  Effect.gen(function* () {
    let lastErrorTag = "RecordTargetOutcomeFailed";
    let lastReason = "Failed to record the target outcome";
    const warnings = nonEmptyWarnings(input.warnings);
    const command = new RecordTargetOutcome({
      failureReason: input.failureReason,
      liveVerification: input.liveVerification,
      permalink: input.permalink,
      platformPostId: input.platformPostId,
      postId: input.postId,
      status: input.status,
      targetId: input.targetId,
      ...(warnings !== undefined ? { warnings } : {}),
      workspaceId: input.workspaceId,
    });

    for (let attempt = 0; attempt <= RECORD_OUTCOME_BACKOFF_MS.length; attempt += 1) {
      const outcome = yield* attemptRecordTargetOutcome({
        command,
        headers: input.headers,
        peal: input.peal,
      });
      if (outcome.ok) {
        return outcome;
      }

      lastErrorTag = outcome.errorTag;
      lastReason = outcome.reason;

      const delayMs = RECORD_OUTCOME_BACKOFF_MS[attempt];
      if (delayMs !== undefined) {
        yield* Effect.sleep(Duration.millis(delayMs));
      }
    }

    return { errorTag: lastErrorTag, ok: false, reason: lastReason } as const;
  });

interface ExpiredTargetOutcome {
  readonly failure: PublishFailure | null;
  readonly settled: boolean;
}

const recordExpiredTargetFailure = (input: {
  readonly failureReason: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly isAmbiguous: boolean;
  readonly peal: typeof PealApi.Client.Service;
  readonly platform: SocialPlatform;
  readonly postId: PostId;
  readonly postIdRaw: string;
  readonly primaryText: string;
  readonly targetId: PostTargetId;
  readonly targetIdRaw: string;
  readonly workspaceId: WorkspaceId;
  readonly workspaceIdRaw: string;
}): Effect.Effect<ExpiredTargetOutcome> =>
  Effect.gen(function* () {
    const exit = yield* input.peal
      .RecordTargetOutcome(
        new RecordTargetOutcome({
          failureReason: input.failureReason,
          liveVerification: "unknown",
          permalink: null,
          platformPostId: null,
          postId: input.postId,
          status: input.isAmbiguous ? "unconfirmed" : "failed",
          targetId: input.targetId,
          workspaceId: input.workspaceId,
        }),
        { headers: input.headers },
      )
      .pipe(Effect.result, Effect.exit);

    if (Exit.isFailure(exit)) {
      if (Cause.hasInterruptsOnly(exit.cause)) {
        return yield* Effect.failCause(exit.cause);
      }
      yield* warnWorkerFailure({
        entityId: input.targetIdRaw,
        errorTag: "RecordTargetOutcomeDefect",
        message: "Unexpected defect while settling expired final-attempt publish target outcome",
        operation: "record_target_outcome",
        reason: Cause.pretty(exit.cause),
        worker: "post-dispatch",
        workspaceId: input.workspaceIdRaw,
      });
      return { failure: null, settled: false };
    }

    if (Result.isFailure(exit.value)) {
      yield* warnWorkerFailure({
        entityId: input.targetIdRaw,
        errorTag: exit.value.failure._tag,
        message: "Failed to settle expired final-attempt publish target outcome",
        operation: "record_target_outcome",
        reason: String(exit.value.failure),
        worker: "post-dispatch",
        workspaceId: input.workspaceIdRaw,
      });
      return { failure: null, settled: false };
    }

    return {
      failure: {
        failureReason: input.failureReason,
        platform: input.platform,
        postPreview: input.primaryText,
        targetId: input.targetIdRaw,
        unconfirmed: input.isAmbiguous,
      },
      settled: true,
    };
  });

const settleConfirmedExpiredTarget = (input: {
  readonly headers: Readonly<Record<string, string>>;
  readonly peal: typeof PealApi.Client.Service;
  readonly platform: SocialPlatform;
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly targetIdRaw: string;
  readonly workspaceId: WorkspaceId;
  readonly workspaceIdRaw: string;
}): Effect.Effect<ExpiredTargetOutcome> =>
  Effect.gen(function* () {
    const liveVerification =
      input.platform === "tiktok" || input.platform === "youtube" ? "pending" : "verifiedPublic";
    const recorded = yield* recordOutcomeWithRetry({
      failureReason: null,
      headers: input.headers,
      liveVerification,
      peal: input.peal,
      permalink: null,
      platformPostId: null,
      postId: input.postId,
      status: "published",
      targetId: input.targetId,
      workspaceId: input.workspaceId,
    });
    if (!recorded.ok) {
      yield* warnWorkerFailure({
        entityId: input.targetIdRaw,
        errorTag: recorded.errorTag,
        message: "Failed to record confirmed published outcome for expired final attempt",
        operation: "record_target_outcome",
        reason: recorded.reason,
        worker: "post-dispatch",
        workspaceId: input.workspaceIdRaw,
      });
      return { failure: null, settled: false };
    }

    return { failure: null, settled: true };
  });

const settleExpiredFinalAttemptTarget = (input: {
  readonly headers: Readonly<Record<string, string>>;
  readonly mediaLookup: ExpiredJobMediaLookup;
  readonly peal: typeof PealApi.Client.Service;
  readonly postId: PostId;
  readonly postIdRaw: string;
  readonly postSummary: {
    readonly parts?: readonly TargetPartSpec[] | undefined;
    readonly previewText?: string | undefined;
  };
  readonly settledStatuses: ReadonlyMap<string, string>;
  readonly spec: ExpiredTargetSpec;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
  readonly workspaceIdRaw: string;
}): Effect.Effect<ExpiredTargetOutcome> =>
  Effect.gen(function* () {
    const existingStatus = input.settledStatuses.get(input.spec.targetId);
    if (existingStatus !== undefined && SETTLED_TARGET_STATUSES.has(existingStatus)) {
      return { failure: null, settled: true };
    }

    const {
      extraParts,
      firstComment,
      hasMediaLookupError,
      hasMissingMedia,
      mediaUrls,
      primaryText,
    } = resolveExpiredTargetTextAndMedia(input.spec, input.postSummary, input.mediaLookup);

    if (hasMediaLookupError) {
      return { failure: null, settled: false };
    }

    const targetId = PostTargetId.make(input.spec.targetId);
    if (hasMissingMedia) {
      return yield* recordExpiredTargetFailure({
        failureReason: "Peal stopped while the post was going out, so it may already be live.",
        headers: input.headers,
        isAmbiguous: true,
        peal: input.peal,
        platform: input.spec.platform,
        postId: input.postId,
        postIdRaw: input.postIdRaw,
        primaryText,
        targetId,
        targetIdRaw: input.spec.targetId,
        workspaceId: input.workspaceId,
        workspaceIdRaw: input.workspaceIdRaw,
      });
    }

    const fingerprint = yield* computePublishFingerprint({
      ...(firstComment !== undefined ? { firstComment } : {}),
      format: postFormatOf(input.spec.platform, input.spec.options),
      mediaUrls,
      platform: input.spec.platform,
      socialAccountId: input.spec.socialAccountId,
      text: primaryText,
      ...(extraParts !== undefined ? { threadParts: extraParts } : {}),
      workspaceId: input.workspaceIdRaw,
    });
    const fpResult = yield* input.store.getPublishFingerprint(fingerprint).pipe(Effect.result);
    if (Result.isFailure(fpResult)) {
      yield* warnWorkerFailure({
        entityId: input.spec.targetId,
        errorTag: fpResult.failure._tag,
        message: "Failed to inspect publish fingerprint while settling expired final attempt",
        operation: "get_publish_fingerprint",
        reason: fpResult.failure.reason,
        worker: "post-dispatch",
        workspaceId: input.workspaceIdRaw,
      });
      return { failure: null, settled: false };
    }

    const fp = fpResult.success;
    const matchesPost = fp !== null && fp.postId === input.postIdRaw;

    if (matchesPost && fp.confirmed) {
      return yield* settleConfirmedExpiredTarget({
        headers: input.headers,
        peal: input.peal,
        platform: input.spec.platform,
        postId: input.postId,
        targetId,
        targetIdRaw: input.spec.targetId,
        workspaceId: input.workspaceId,
        workspaceIdRaw: input.workspaceIdRaw,
      });
    }

    const isAmbiguous = matchesPost && !fp.confirmed;
    const failureReason = isAmbiguous
      ? "Peal stopped while the post was going out, so it may already be live."
      : "Peal stopped before the post went out. Retry it.";

    return yield* recordExpiredTargetFailure({
      failureReason,
      headers: input.headers,
      isAmbiguous,
      peal: input.peal,
      platform: input.spec.platform,
      postId: input.postId,
      postIdRaw: input.postIdRaw,
      primaryText,
      targetId,
      targetIdRaw: input.spec.targetId,
      workspaceId: input.workspaceId,
      workspaceIdRaw: input.workspaceIdRaw,
    });
  });

/** Kept as the last error of a job that was put back only because its turn was over. */
const TURN_OVER_REASON = "The rest of the post's accounts are next";

const settleExpiredFinalAttemptJobs = (input: {
  readonly expiredJobs: readonly {
    readonly attempts: number;
    readonly id: string;
    readonly lastError: string | null;
    readonly payloadJson: string;
    readonly workspaceId: string;
  }[];
  readonly headers: Readonly<Record<string, string>>;
  readonly peal: typeof PealApi.Client.Service;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<number, never, OperationalStore> => {
  if (Array.isReadonlyArrayEmpty(input.expiredJobs)) {
    return Effect.succeed(0);
  }

  return Effect.forEach(
    input.expiredJobs,
    (expiredJob) =>
      Effect.gen(function* () {
        const parsed = yield* Schema.decodeEffect(PublishJobPayloadSchema)(
          expiredJob.payloadJson,
        ).pipe(
          orElseWarnWorkerFailure({
            entityId: expiredJob.id,
            fallback: () => null,
            message: "Failed to decode expired final-attempt publishPost payload",
            operation: "decode_expired_job_payload",
            worker: "post-dispatch",
            workspaceId: expiredJob.workspaceId,
          }),
        );
        if (parsed === null) {
          yield* input.store
            .failJob({
              workspaceId: expiredJob.workspaceId,
              jobId: expiredJob.id,
              reason: "Malformed publishPost payload",
              retryAtMs: null,
              expectedAttempts: expiredJob.attempts,
            })
            .pipe(
              catchAndWarnWorkerFailure({
                entityId: expiredJob.id,
                message: "Failed to mark malformed expired publishPost job as failed",
                operation: "fail_job",
                worker: "post-dispatch",
                workspaceId: expiredJob.workspaceId,
              }),
            );
          return 0;
        }

        const workspaceId = WorkspaceId.make(parsed.workspaceId);
        const postId = PostId.make(parsed.postId);
        const postsViewResult = yield* input.peal.WorkspacePosts.get(workspaceId, {
          headers: input.headers,
        }).pipe(Effect.result);

        if (Result.isFailure(postsViewResult)) {
          yield* warnWorkerFailure({
            entityId: parsed.postId,
            errorTag: postsViewResult.failure._tag,
            message: "Failed to load WorkspacePosts view for expired final-attempt publishPost",
            operation: "get_workspace_posts",
            reason: String(postsViewResult.failure),
            worker: "post-dispatch",
            workspaceId: parsed.workspaceId,
          });
          // Keep the re-leased row `running` so a future reap tick settles it once the view recovers.
          return 0;
        }

        const postsView = postsViewResult.success;
        const postSummary = postsView?.posts[parsed.postId];
        if (postSummary === undefined || postSummary.status !== "publishing") {
          yield* input.store
            .failJob({
              workspaceId: expiredJob.workspaceId,
              jobId: expiredJob.id,
              reason: expiredJob.lastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
              retryAtMs: null,
              expectedAttempts: expiredJob.attempts,
            })
            .pipe(
              catchAndWarnWorkerFailure({
                entityId: expiredJob.id,
                message: "Failed to finalize already-settled expired publishPost job",
                operation: "fail_job",
                worker: "post-dispatch",
                workspaceId: parsed.workspaceId,
              }),
            );
          return 0;
        }

        const settledStatuses = extractSettledTargetStatuses(postSummary);
        const allTargetSpecs = postSummary.targets ?? [];
        const retryTargetIdSet =
          parsed.retryTargetIds !== undefined ? new Set(parsed.retryTargetIds) : undefined;
        const targetSpecs =
          retryTargetIdSet !== undefined
            ? allTargetSpecs.filter((spec) => retryTargetIdSet.has(spec.targetId))
            : allTargetSpecs;
        const uniqueMediaIds = collectUniqueTargetMediaIds(targetSpecs, postSummary.parts);
        const mediaLookup = yield* loadExpiredJobMediaUrls(
          input.store,
          parsed.workspaceId,
          uniqueMediaIds,
        );

        const outcomes = yield* Effect.forEach(
          targetSpecs,
          (spec) =>
            settleExpiredFinalAttemptTarget({
              headers: input.headers,
              mediaLookup,
              peal: input.peal,
              postId,
              postIdRaw: parsed.postId,
              postSummary,
              settledStatuses,
              spec,
              store: input.store,
              workspaceId,
              workspaceIdRaw: parsed.workspaceId,
            }),
          { concurrency: 4 },
        );

        const failures = outcomes.flatMap(({ failure }) => failure ?? []);
        if (outcomes.every((item) => item.settled)) {
          yield* input.store
            .failJob({
              workspaceId: expiredJob.workspaceId,
              jobId: expiredJob.id,
              reason: expiredJob.lastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
              retryAtMs: null,
              expectedAttempts: expiredJob.attempts,
            })
            .pipe(
              catchAndWarnWorkerFailure({
                entityId: expiredJob.id,
                message: "Failed to finalize settled expired publishPost job",
                operation: "fail_job",
                worker: "post-dispatch",
                workspaceId: parsed.workspaceId,
              }),
            );
        }
        // The mail can take long, and the post can be scheduled again from now on.
        yield* notifyPublishFailures({
          failures,
          postId: parsed.postId,
          workspaceId: parsed.workspaceId,
        });

        return failures.length;
      }).pipe(
        isolateWorkerItemDefect({
          entityId: expiredJob.id,
          fallback: () => 0,
          message: "Unexpected defect while settling expired final-attempt publishPost job",
          operation: "settle_expired_final_attempt",
          worker: "post-dispatch",
          workspaceId: expiredJob.workspaceId,
        }),
      ),
    { concurrency: 4 },
  ).pipe(Effect.map((counts) => counts.reduce((sum, count) => sum + count, 0)));
};

export interface PostDispatchRunSummary {
  readonly completedJobs: number;
  readonly deduplicatedTargets: number;
  readonly failedTargets: number;
  readonly publishedTargets: number;
  readonly retriedJobs: number;
}

const resolvePayloadTarget = (
  target: typeof PublishTargetPayloadSchema.Type,
): ResolvedPublishTarget => {
  const unsupported = target.media.find((item) => !isSupportedPublishMediaMimeType(item.mimeType));
  return {
    ...target,
    media: target.media.map((item) => ({
      ...item,
      fingerprintUrl: item.url,
    })),
    ...(unsupported !== undefined
      ? {
          mediaValidationError: `Unsupported media MIME type "${unsupported.mimeType}"; expected image/*, video/*, or application/pdf.`,
        }
      : {}),
  };
};

const loadTargetMediaOutcomes = (input: {
  readonly maybeConfig: Option.Option<ServerConfig["Service"]>;
  readonly maybeMediaStorage: Option.Option<MediaStorage["Service"]>;
  readonly store: OperationalStore["Service"];
  readonly uniqueMediaIds: readonly string[];
  readonly workspaceId: string;
}): Effect.Effect<ReadonlyMap<string, MediaLookupOutcome>> =>
  Effect.gen(function* () {
    const mediaOutcomesById = new Map<string, MediaLookupOutcome>();
    if (Array.isReadonlyArrayEmpty(input.uniqueMediaIds)) {
      return mediaOutcomesById;
    }

    const assetsResult = yield* input.store
      .listMediaAssetsByIds(input.workspaceId, input.uniqueMediaIds)
      .pipe(Effect.result);

    if (Result.isFailure(assetsResult)) {
      yield* warnWorkerFailure({
        entityId: input.uniqueMediaIds.join(","),
        errorTag: assetsResult.failure._tag,
        message: "Failed to load media asset metadata during publish dispatch",
        operation: "list_media_assets_by_ids",
        reason: assetsResult.failure.reason,
        worker: "post-dispatch",
        workspaceId: input.workspaceId,
      });
      for (const mediaId of input.uniqueMediaIds) {
        mediaOutcomesById.set(mediaId, {
          kind: "transient_error",
          reason: `Media store unavailable while loading ${mediaId}: ${assetsResult.failure.reason}`,
        });
      }

      return mediaOutcomesById;
    }

    const assetsById = new Map<string, MediaAssetRecord>(
      assetsResult.success.map((asset) => [asset.mediaAssetId, asset]),
    );

    const resolvedList = yield* Effect.forEach(
      input.uniqueMediaIds,
      (mediaId) =>
        Effect.gen(function* () {
          const asset = assetsById.get(mediaId);
          if (asset === undefined) {
            return [mediaId, { kind: "missing" } satisfies MediaLookupOutcome] as const;
          }

          return [
            mediaId,
            yield* resolveAssetMedia({
              asset,
              maybeConfig: input.maybeConfig,
              maybeMediaStorage: input.maybeMediaStorage,
            }),
          ] as const;
        }),
      { concurrency: 4 },
    );

    for (const [mediaId, outcome] of resolvedList) {
      mediaOutcomesById.set(mediaId, outcome);
    }

    return mediaOutcomesById;
  });

/** The targets of a post as the workspace holds it, with an address for each media file. */
const resolvePostTargets = (input: {
  readonly isDone: (targetId: string) => boolean;
  readonly maybeConfig: Option.Option<ServerConfig["Service"]>;
  readonly maybeMediaStorage: Option.Option<MediaStorage["Service"]>;
  readonly postSummary: typeof PostSummary.Type | undefined;
  readonly retryTargetIds?: readonly string[] | undefined;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<readonly ResolvedPublishTarget[]> =>
  Effect.gen(function* () {
    const {
      isDone,
      maybeConfig,
      maybeMediaStorage,
      postSummary,
      retryTargetIds,
      store,
      workspaceId,
    } = input;
    const allTargetSpecs = postSummary?.targets ?? [];
    const retryTargetIdSet = retryTargetIds !== undefined ? new Set(retryTargetIds) : undefined;
    const targetSpecs =
      retryTargetIdSet !== undefined
        ? allTargetSpecs.filter((spec) => retryTargetIdSet.has(spec.targetId))
        : allTargetSpecs;
    const activeTargetSpecs = targetSpecs.filter((spec) => !isDone(spec.targetId));
    // Deduplicate and pre-resolve all unique media asset IDs once per post in parallel
    // instead of re-fetching and re-presigning the same media asset per target platform.
    const uniqueMediaIds = collectUniqueTargetMediaIds(activeTargetSpecs, postSummary?.parts);
    const mediaOutcomesById = yield* loadTargetMediaOutcomes({
      maybeConfig,
      maybeMediaStorage,
      store,
      uniqueMediaIds,
      workspaceId,
    });

    return targetSpecs.map((spec) => {
      const { effectiveParts, extraParts, firstComment, prePublishWarnings, primaryText } =
        extractTargetTextParts(spec, postSummary);
      const skipMediaCheck = isDone(spec.targetId);
      const attachmentResolution = resolveTargetMediaAttachments(
        effectiveParts,
        coverMediaIdOf(spec.options),
        mediaOutcomesById,
        skipMediaCheck,
      );

      return {
        ...attachmentResolution,
        ...(firstComment !== undefined ? { firstComment } : {}),
        platform: spec.platform,
        ...(Array.isReadonlyArrayNonEmpty(prePublishWarnings) ? { prePublishWarnings } : {}),
        socialAccountId: spec.socialAccountId,
        targetId: spec.targetId,
        ...(spec.options !== undefined ? { targetOptions: spec.options } : {}),
        text: primaryText,
        ...(extraParts !== undefined ? { threadParts: extraParts } : {}),
      };
    });
  });

/** What the workspace's plan and its own X app say about posting to X. */
const loadXBilling = (input: {
  readonly hasXTarget: boolean;
  readonly headers: Readonly<Record<string, string>>;
  readonly maybeConfig: Option.Option<ServerConfig["Service"]>;
  readonly peal: typeof PealApi.Client.Service;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const { hasXTarget, headers, maybeConfig, peal, vault, workspaceId } = input;
    const [entitlementsResult, byoXResult] = yield* Effect.all(
      [
        peal.WorkspaceEntitlements.get(workspaceId, { headers }).pipe(
          Effect.result,
          Effect.flatMap((result): Effect.Effect<EntitlementsLoadResult> => {
            if (Result.isSuccess(result)) {
              return Effect.succeed({ _tag: "ok", entitlements: result.success ?? null });
            }
            const formatted = formatTaggedError(result.failure);

            return warnWorkerFailure({
              errorTag: formatted.errorTag,
              message: "Failed to load workspace entitlements during publish dispatch",
              operation: "get_workspace_entitlements",
              reason: formatted.reason,
              worker: "post-dispatch",
              workspaceId,
            }).pipe(Effect.as({ _tag: "error", reason: formatted.reason }));
          }),
        ),
        hasXTarget
          ? vault.getByoXAppCredentials(workspaceId).pipe(
              Effect.result,
              Effect.flatMap((result): Effect.Effect<ByoXLoadResult> => {
                if (Result.isSuccess(result)) {
                  return Effect.succeed({ _tag: "ok", byoXApp: result.success });
                }
                const formatted = formatTaggedError(result.failure);

                return warnWorkerFailure({
                  errorTag: formatted.errorTag,
                  message: "Failed to load BYO X app credentials during publish dispatch",
                  operation: "get_byo_x_credentials",
                  reason: formatted.reason,
                  worker: "post-dispatch",
                  workspaceId,
                }).pipe(
                  Effect.as({
                    _tag: "error",
                    permanent: isPermanentVaultCredentialError(result.failure),
                    reason: formatted.reason,
                  }),
                );
              }),
            )
          : Effect.succeed<ByoXLoadResult>({ _tag: "ok", byoXApp: null }),
      ],
      { concurrency: 2 },
    );
    const entitlements = entitlementsResult._tag === "ok" ? entitlementsResult.entitlements : null;
    const cloudBillingFallback = Option.isSome(maybeConfig) && maybeConfig.value.billingEnabled;
    const effectiveXBillingMode = resolveEffectiveXBillingMode(entitlements, byoXResult);
    const blockXLinkPosts =
      entitlements !== null
        ? isXLinkPostBlocked({
            billingEnabled: entitlements.billingEnabled,
            tier: entitlements.tier,
            xBillingMode: effectiveXBillingMode,
          })
        : cloudBillingFallback;

    const isXMetered =
      entitlements !== null &&
      entitlements.billingEnabled &&
      entitlements.tier !== "selfHosted" &&
      effectiveXBillingMode !== "byoApp";

    return {
      blockXLinkPosts,
      byoXResult,
      cloudBillingFallback,
      effectiveXBillingMode,
      entitlementsResult,
      // The plan still says the workspace uses its own app, which would leave its posts uncounted,
      // but that app is gone.
      isOwnAppGone: isXMetered && entitlements.xBillingMode === "byoApp",
      isXMetered,
    };
  });

/**
 * Asks the domain to start publishing the post, and ends the job when the domain refuses. False when
 * the job ended.
 */
const startPublishing = (input: {
  readonly headers: Readonly<Record<string, string>>;
  readonly job: ScheduledJobRecord;
  readonly parsed: PublishJobPayload;
  readonly peal: typeof PealApi.Client.Service;
  readonly postSummary: typeof PostSummary.Type | undefined;
  readonly retryOrFailJob: (
    job: ScheduledJobRecord,
    options: { readonly reason: string; readonly warning: string },
  ) => Effect.Effect<void>;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const { headers, job, parsed, peal, postSummary, store } = input;
    // A single-target retry job was already moved to "publishing" by `TargetRetried` without
    // resetting sibling failed targets; calling `StartPostPublishing` would reset those siblings.
    if (parsed.retryTargetIds !== undefined) {
      return true;
    }
    // An earlier turn of this job started the post, even when the list of posts doesn't say so yet.
    if (job.lastError === TURN_OVER_REASON) {
      return true;
    }
    const startResult = yield* peal
      .StartPostPublishing(
        new StartPostPublishing({
          postId: PostId.make(parsed.postId),
          ...(postSummary !== undefined && parsed.targets === undefined
            ? { read: { revision: postSummary.revision, scheduledAt: postSummary.scheduledAt } }
            : {}),
          workspaceId: WorkspaceId.make(parsed.workspaceId),
        }),
        { headers },
      )
      .pipe(Effect.result);

    if (Result.isFailure(startResult)) {
      // Respect domain rejections such as YouTube human-approval requirement, edit-to-draft, or cancellation.
      const errTag = startResult.failure._tag;
      if (errTag === "PostContentChanged") {
        yield* input.retryOrFailJob(job, {
          reason: "The post changed while publishing was about to start",
          warning: "Failed to put back the publishPost job of a post that changed",
        });
        return false;
      }
      if (errTag === "HumanSessionRequired") {
        yield* store
          .failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason: "Publish requires explicit human approval",
            retryAtMs: null,
            expectedAttempts: job.attempts,
          })
          .pipe(
            catchAndWarnWorkerFailure({
              entityId: job.id,
              message: "Failed to mark publishPost job requiring human approval as failed",
              operation: "fail_job",
              worker: "post-dispatch",
              workspaceId: parsed.workspaceId,
            }),
          );
        return false;
      }
      if (
        postSummary !== undefined &&
        postSummary.status !== "published" &&
        postSummary.status !== "publishing"
      ) {
        yield* store
          .failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason: `StartPostPublishing rejected: ${errTag}`,
            retryAtMs: null,
            expectedAttempts: job.attempts,
          })
          .pipe(
            catchAndWarnWorkerFailure({
              entityId: job.id,
              message: "Failed to mark rejected publishPost job as failed",
              operation: "fail_job",
              worker: "post-dispatch",
              workspaceId: parsed.workspaceId,
            }),
          );
        return false;
      }
      yield* warnWorkerFailure({
        entityId: parsed.postId,
        errorTag: errTag,
        message: "StartPostPublishing failed unexpectedly; continuing dispatch",
        operation: "start_post_publishing",
        reason: String(startResult.failure),
        worker: "post-dispatch",
        workspaceId: parsed.workspaceId,
      });
    }

    return true;
  });

/** How many scheduled posts go out at the same time. */
const PUBLISH_SLOTS = 32;

/**
 * No workspace takes every slot, and neither do the accounts on servers that anyone can run, whose
 * answers can be made to take as long as Peal waits for them.
 */
const PUBLISH_JOB_SHARE: JobShare = { independentServers: 2, perWorkspace: 8 };

const EARLIER_FAILURE_REASON = "The post couldn't be published to some of its accounts";

/** Time spent on servers Bluesky doesn't run, after which a post starts on no other such account. */
const INDEPENDENT_SERVER_POST_BUDGET_MS = 10 * 60 * 1000;
const SLOW_SERVER_REASON =
  "The server that hosts this Bluesky account was too slow, so Peal didn't send the post to it.";

/** A login that ends within this time is renewed before the post goes out. */
const LOGIN_NEEDED_FOR_MS = 5 * 60 * 1000;
const LOGIN_NOT_RENEWED_REASON =
  "Peal couldn't renew this account's access because the network didn't answer. Schedule the post again.";

/** What a job that was put back knows of its earlier turns. */
interface EarlierTurns {
  readonly independentServerMs: number;
  readonly outcomes: ReadonlyMap<string, "failed" | "unconfirmed">;
}

/** Which targets of a post earlier attempts and turns are done with. */
const readDoneTargets = (
  postSummary: PostSummarySnapshot | undefined,
  earlier: EarlierTurns | undefined,
  authoritativeTargetStatuses?: ReadonlyMap<string, string>,
) => {
  if (authoritativeTargetStatuses !== undefined) {
    const hasFailedEarlier = (targetId: string) =>
      authoritativeTargetStatuses.get(targetId) === "failed" ||
      earlier?.outcomes.has(targetId) === true;

    return {
      hasFailedEarlier,
      isDone: (targetId: string) => authoritativeTargetStatuses.get(targetId) !== "pending",
    };
  }

  // The list of posts can be a moment behind the turn that just ended.
  const statuses = new Map([
    ...extractSettledTargetStatuses(postSummary),
    ...(earlier?.outcomes ?? []),
  ]);
  // Starting a post makes its failed targets pending again, so one that failed since then did so in
  // an earlier turn of this job.
  const hasFailedEarlier = (targetId: string) =>
    statuses.get(targetId) === "failed" &&
    (postSummary?.status === "publishing" || earlier?.outcomes.has(targetId) === true);

  return {
    hasFailedEarlier,
    isDone: (targetId: string) =>
      isSettledSkipStatus(statuses.get(targetId)) || hasFailedEarlier(targetId),
  };
};

/** Loads the login a target goes out with, and renews it first when it has lapsed or is about to. */
const loadPublishLogin = (input: {
  readonly headers: Readonly<Record<string, string>>;
  readonly target: ResolvedPublishTarget;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const { platform, socialAccountId } = input.target;
    const load = input.vault
      .getSocialCredential(socialAccountId, { platform, workspaceId: input.workspaceId })
      .pipe(Effect.result);
    const endsBy = (login: Effect.Success<typeof load>, timeMs: number) =>
      Result.isSuccess(login) &&
      login.success.expiresAtMs !== null &&
      login.success.expiresAtMs <= timeMs;

    const stored = yield* load;
    const nowMs = yield* Clock.currentTimeMillis;
    const isPaused = Result.isSuccess(stored) && stored.success.paused === true;
    if (isPaused || !endsBy(stored, nowMs + LOGIN_NEEDED_FOR_MS)) {
      return { isRenewalPending: false, login: stored };
    }

    const serviceUrl =
      Result.isSuccess(stored) && "serviceUrl" in stored.success.credentials
        ? stored.success.credentials.serviceUrl
        : undefined;
    const renewal = yield* renewSocialLogin({
      accountRefId: socialAccountId,
      headers: input.headers,
      neededForMs: LOGIN_NEEDED_FOR_MS,
      ...(serviceUrl === undefined ? {} : { serviceUrl }),
    });
    const login = yield* load;
    const renewedMs = yield* Clock.currentTimeMillis;

    return {
      /** The network couldn't be asked for a new token, which says nothing about the login. */
      isRenewalPending: renewal === "unavailable" && endsBy(login, renewedMs),
      login,
    };
  });

/**
 * Claims due `publishPost` jobs from `OperationalStore`, verifies authoritative post status,
 * enforces 23-hour duplicate fingerprinting, dispatches targets concurrently via `@distilled.cloud/*`
 * adapters with preserved per-target options, records X post usage, and alerts owners on failures.
 *
 * Ends when nothing is due and nothing is running. Until then, a free slot takes the next due job,
 * so one slow post doesn't hold back the others.
 */
export const runPostDispatchOnce = (
  expiredLimit = 10,
): Effect.Effect<
  PostDispatchRunSummary,
  never,
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AuthService
  | PublicHttp
  | ServerConfig
  | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const registry = yield* SocialAdapterRegistry;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const maybeCommitted = yield* Effect.serviceOption(CommittedDomain);
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);

    const headers = yield* auth.internalSystemHeaders("post-dispatch-worker");

    let completedJobs = 0;
    let retriedJobs = 0;
    let publishedTargets = 0;
    let failedTargets = 0;
    let deduplicatedTargets = 0;
    /** What this run knows of the earlier turns of each job that was put back. */
    const earlierTurns = new Map<string, EarlierTurns>();

    const settleExpired = Effect.gen(function* () {
      const expiredJobs = yield* store
        .reapExpiredFinalAttemptJobs("publishPost", { limit: expiredLimit })
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => [],
            message: "Failed to reap expired final-attempt publishPost jobs",
            operation: "reap_expired_final_attempt_jobs",
            worker: "post-dispatch",
          }),
        );
      const settled = yield* settleExpiredFinalAttemptJobs({ expiredJobs, headers, peal, store });
      failedTargets += settled;
    });

    const claimJobs = (limit: number) =>
      store
        .claimDueJobs("publishPost", {
          limit,
          leaseMs: DEFAULT_JOB_LEASE_MS,
          share: PUBLISH_JOB_SHARE,
        })
        .pipe(
          orElseWarnWorkerFailure({
            fallback: () => [],
            message: "Failed to claim due publishPost jobs",
            operation: "claim_due_jobs",
            worker: "post-dispatch",
          }),
        );

    /** Puts a job back for later, or ends it when it has no attempt left. */
    const retryOrFailJob = (
      job: ScheduledJobRecord,
      { reason, warning }: { readonly reason: string; readonly warning: string },
    ) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const canRetry = job.attempts < job.maxAttempts;
        yield* store
          .failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason,
            retryAtMs: canRetry ? nowMs + computePostDispatchBackoffMs(job.attempts) : null,
            expectedAttempts: job.attempts,
          })
          .pipe(
            catchAndWarnWorkerFailure({
              entityId: job.id,
              message: warning,
              operation: "fail_job",
              worker: "post-dispatch",
              workspaceId: job.workspaceId,
            }),
          );
        if (canRetry) {
          retriedJobs += 1;
        }
      });

    /** The post as the workspace holds it. None once the job is put back because it can't be read. */
    const loadPostSummary = (job: ScheduledJobRecord, parsed: PublishJobPayload) =>
      Effect.gen(function* () {
        const postsViewResult = yield* peal.WorkspacePosts.get(
          WorkspaceId.make(parsed.workspaceId),
          { headers },
        ).pipe(Effect.result);

        if (Result.isFailure(postsViewResult)) {
          yield* warnWorkerFailure({
            entityId: job.id,
            errorTag: postsViewResult.failure._tag,
            message: "Failed to load WorkspacePosts view during publish dispatch",
            operation: "get_workspace_posts",
            reason: String(postsViewResult.failure),
            worker: "post-dispatch",
            workspaceId: parsed.workspaceId,
          });
          yield* retryOrFailJob(job, {
            reason: `Transient WorkspacePosts.get error: ${String(postsViewResult.failure)}`,
            warning: "Failed to update failed publishPost job after view read error",
          });

          return Option.none();
        }

        const postsView = postsViewResult.success;
        if (postsView === null && parsed.targets === undefined) {
          yield* retryOrFailJob(job, {
            reason: "WorkspacePosts view unavailable for scheduled post",
            warning: "Failed to reschedule publishPost job while view is unavailable",
          });

          return Option.none();
        }

        return Option.some(postsView?.posts[parsed.postId]);
      });

    const loadRetryAuthoritativeState = (input: {
      readonly job: ScheduledJobRecord;
      readonly parsed: PublishJobPayload;
      readonly postId: PostId;
      readonly postSummary: typeof PostSummary.Type | undefined;
    }) =>
      Effect.gen(function* () {
        if (input.parsed.retryTargetIds === undefined || Option.isNone(maybeCommitted)) {
          return {
            authoritativeTargetStatuses: undefined,
            deferred: false as const,
            effectiveSummary: input.postSummary,
          };
        }

        const committedRead = yield* maybeCommitted.value.post(input.postId).pipe(
          Effect.map((state) => ({ ok: true as const, state })),
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            () => Effect.succeed({ ok: false as const }),
          ),
        );
        if (!committedRead.ok) {
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store
            .failJob({
              expectedAttempts: input.job.attempts,
              jobId: input.job.id,
              reason: "Authoritative post state unavailable for retry job",
              retryAtMs: nowMs + 1_000,
              workspaceId: input.job.workspaceId,
            })
            .pipe(
              catchAndWarnWorkerFailure({
                entityId: input.job.id,
                message: "Failed to defer retry publishPost job after committed post read error",
                operation: "fail_job",
                worker: "post-dispatch",
                workspaceId: input.parsed.workspaceId,
              }),
            );
          retriedJobs += 1;

          return {
            authoritativeTargetStatuses: undefined,
            deferred: true as const,
            effectiveSummary: input.postSummary,
          };
        }

        if (committedRead.state._tag !== "Existing") {
          return {
            authoritativeTargetStatuses: undefined,
            deferred: false as const,
            effectiveSummary: input.postSummary,
          };
        }

        return {
          authoritativeTargetStatuses: new Map(
            Object.entries(committedRead.state.targets).map(([targetId, delivery]) => [
              targetId,
              delivery.status,
            ]),
          ),
          deferred: false as const,
          effectiveSummary:
            input.postSummary !== undefined
              ? { ...input.postSummary, status: committedRead.state.status }
              : undefined,
        };
      });

    /** Ends the job of a post that must not go out, such as one cancelled after it was scheduled. */
    const endSkippedJob = (
      job: ScheduledJobRecord,
      parsed: PublishJobPayload,
      postSummary: typeof PostSummary.Type | undefined,
    ) =>
      Effect.gen(function* () {
        const status = postSummary?.status;
        // A job that carries its own targets can still have some left on a published post.
        const isDone =
          status === "cancelled" || (status === "published" && parsed.targets === undefined);
        if (isDone) {
          yield* store
            .completeJob({
              workspaceId: job.workspaceId,
              jobId: job.id,
              expectedAttempts: job.attempts,
            })
            .pipe(
              catchAndWarnWorkerFailure({
                entityId: job.id,
                message: `Failed to complete the publishPost job of a ${status} post`,
                operation: "complete_job",
                worker: "post-dispatch",
                workspaceId: parsed.workspaceId,
              }),
            );
          completedJobs += 1;

          return true;
        }

        // The post was scheduled for later while this job was running or waited for its lease to end.
        const nowMs = yield* Clock.currentTimeMillis;
        const scheduledAt = postSummary?.scheduledAt ?? null;
        const isMovedLater =
          status === "scheduled" &&
          parsed.targets === undefined &&
          scheduledAt !== null &&
          DateTime.toEpochMillis(scheduledAt) > Math.max(job.runAtMs, nowMs);
        if (status !== "draft" && status !== "inReview" && !isMovedLater) {
          return false;
        }

        // Mark failed (not completed) so another SchedulePost can re-arm the deterministic job ID,
        // even one that arrived while this job was running.
        yield* store
          .failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason: `Skipped publish: post is ${isMovedLater ? "scheduled for later" : status}`,
            retryAtMs: null,
            expectedAttempts: job.attempts,
          })
          .pipe(
            catchAndWarnWorkerFailure({
              entityId: job.id,
              message: "Failed to mark skipped non-scheduled publishPost job as failed",
              operation: "fail_job",
              worker: "post-dispatch",
              workspaceId: parsed.workspaceId,
            }),
          );

        return true;
      });

    const endTargetlessJob = (
      job: ScheduledJobRecord,
      parsed: PublishJobPayload,
      postSummary: typeof PostSummary.Type | undefined,
    ) =>
      Effect.gen(function* () {
        if (
          parsed.targets === undefined &&
          postSummary === undefined &&
          job.attempts < job.maxAttempts
        ) {
          const nowMs = yield* Clock.currentTimeMillis;
          const backoffMs = computePostDispatchBackoffMs(job.attempts);
          yield* store
            .failJob({
              workspaceId: job.workspaceId,
              jobId: job.id,
              reason: "Post projection not yet visible in WorkspacePosts",
              retryAtMs: nowMs + backoffMs,
              expectedAttempts: job.attempts,
            })
            .pipe(
              catchAndWarnWorkerFailure({
                entityId: job.id,
                message: "Failed to reschedule publishPost job awaiting projection",
                operation: "fail_job",
                worker: "post-dispatch",
                workspaceId: parsed.workspaceId,
              }),
            );
          retriedJobs += 1;

          return;
        }

        yield* store
          .failJob({
            workspaceId: job.workspaceId,
            jobId: job.id,
            reason: "No publish targets available for post",
            retryAtMs: null,
            expectedAttempts: job.attempts,
          })
          .pipe(
            catchAndWarnWorkerFailure({
              entityId: job.id,
              message: "Failed to mark targetless publishPost job as failed",
              operation: "fail_job",
              worker: "post-dispatch",
              workspaceId: parsed.workspaceId,
            }),
          );
      });

    yield* runInSlots({
      claim: (limit) => Effect.andThen(settleExpired, claimJobs(limit)),
      run: (job) =>
        Effect.gen(function* () {
          const parsed = yield* Schema.decodeEffect(PublishJobPayloadSchema)(job.payloadJson).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => null,
              message: "Failed to decode publishPost job payload",
              operation: "decode_job_payload",
              worker: "post-dispatch",
              workspaceId: job.workspaceId,
            }),
          );

          if (parsed === null) {
            yield* store
              .failJob({
                workspaceId: job.workspaceId,
                jobId: job.id,
                reason: "Malformed publishPost payload",
                retryAtMs: null,
                expectedAttempts: job.attempts,
              })
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: job.id,
                  message: "Failed to mark malformed publishPost job as failed",
                  operation: "fail_job",
                  worker: "post-dispatch",
                  workspaceId: job.workspaceId,
                }),
              );

            return;
          }

          const workspaceId = WorkspaceId.make(parsed.workspaceId);
          const postId = PostId.make(parsed.postId);

          const loaded = yield* loadPostSummary(job, parsed);
          if (Option.isNone(loaded)) {
            return;
          }
          const postSummary = loaded.value;
          const earlier = earlierTurns.get(job.id);
          earlierTurns.delete(job.id);

          const retryAuthority = yield* loadRetryAuthoritativeState({
            job,
            parsed,
            postId,
            postSummary,
          });
          if (retryAuthority.deferred) {
            return;
          }

          const { authoritativeTargetStatuses, effectiveSummary } = retryAuthority;
          const { hasFailedEarlier, isDone } = readDoneTargets(
            effectiveSummary,
            earlier,
            authoritativeTargetStatuses,
          );
          if (yield* endSkippedJob(job, parsed, effectiveSummary)) {
            return;
          }

          const resolvedTargets =
            parsed.targets !== undefined
              ? parsed.targets.map(resolvePayloadTarget)
              : yield* resolvePostTargets({
                  isDone,
                  maybeConfig,
                  maybeMediaStorage,
                  postSummary,
                  ...(parsed.retryTargetIds !== undefined
                    ? { retryTargetIds: parsed.retryTargetIds }
                    : {}),
                  store,
                  workspaceId: parsed.workspaceId,
                });

          if (resolvedTargets.length === 0) {
            yield* endTargetlessJob(job, parsed, postSummary);

            return;
          }

          const {
            blockXLinkPosts,
            byoXResult,
            cloudBillingFallback,
            effectiveXBillingMode,
            entitlementsResult,
            isOwnAppGone,
            isXMetered,
          } = yield* loadXBilling({
            hasXTarget: resolvedTargets.some((target) => target.platform === "x"),
            headers,
            maybeConfig,
            peal,
            vault,
            workspaceId,
          });

          const hasStarted = yield* startPublishing({
            headers,
            job,
            parsed,
            peal,
            postSummary,
            retryOrFailJob,
            store,
          });
          if (!hasStarted) {
            return;
          }
          const holder = yield* store.getShareHolder(job.workspaceId).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => job.workspaceId,
              message: "Failed to load who shares the media memory of a publishPost job",
              operation: "get_share_holder",
              worker: "post-dispatch",
              workspaceId: job.workspaceId,
            }),
          );

          interface DeferredTargetFailure {
            readonly countInSummary: boolean;
            readonly failureReason: string;
            readonly platform: SocialPlatform;
            readonly postPreview: string;
            readonly status: "failed" | "unconfirmed";
            readonly targetId: PostTargetId;
            readonly targetIdRaw: string;
            readonly unconfirmed: boolean;
          }

          let hadTransientError = false;
          let lastTransientReason = "";
          let leaveJobRunningForLeaseRecovery = false;
          const deferredFailures: DeferredTargetFailure[] = [];
          const publishedWarnings: PublishWarningAlert[] = [];

          const turn = yield* startPublishTurn({
            holder,
            independentServerMs: earlier?.independentServerMs ?? 0,
          });

          yield* Effect.forEach(
            resolvedTargets,
            (target) => {
              // Skip targets that settled on an earlier attempt or turn before waiting for memory,
              // touching fingerprint dedupe or calling the platform adapter.
              if (isDone(target.targetId)) {
                deduplicatedTargets += hasFailedEarlier(target.targetId) ? 0 : 1;

                return Effect.void;
              }

              let targetPublishPhase:
                | "before_publish"
                | "in_flight"
                | "succeeded"
                | "failed_known" = "before_publish";

              const reservedMediaBytes = reservedMediaBytesOf(target);
              const targetId = PostTargetId.make(target.targetId);

              /** Ends this target. The post hears about it once its other targets are done. */
              const endTarget = (
                failureReason: string,
                options: {
                  readonly countInSummary?: boolean;
                  readonly status?: "failed" | "unconfirmed";
                } = {},
              ) => {
                const { countInSummary = true, status = "failed" } = options;
                deferredFailures.push({
                  countInSummary,
                  failureReason,
                  platform: target.platform,
                  postPreview: target.text,
                  status,
                  targetId,
                  targetIdRaw: target.targetId,
                  unconfirmed: status === "unconfirmed",
                });
              };
              /** Leaves this target to the job's next attempt, or ends it after the last one. */
              const retryOrEnd = (
                reason: string,
                options: {
                  readonly failureReason?: string;
                  readonly status?: "failed" | "unconfirmed";
                } = {},
              ) => {
                const { failureReason = reason, status = "failed" } = options;
                if (job.attempts < job.maxAttempts) {
                  hadTransientError = true;
                  lastTransientReason = reason;
                } else {
                  endTarget(failureReason, { status });
                }
              };
              /** The target is live, so it never ends as failed: only its record is missing. */
              const retryOrLeaveRunning = (reason: string) => {
                if (job.attempts < job.maxAttempts) {
                  hadTransientError = true;
                  lastTransientReason = reason;
                } else {
                  leaveJobRunningForLeaseRecovery = true;
                }
              };

              return turn.publish(
                target,
                reservedMediaBytes,
                Effect.gen(function* () {
                  const socialAccountId = SocialAccountId.make(target.socialAccountId);

                  // Never silently drop missing, unsupported, or unreadable media and publish text-only.
                  if (target.mediaValidationError !== undefined) {
                    endTarget(target.mediaValidationError);
                    return;
                  }

                  if (target.mediaLoadError !== undefined) {
                    retryOrEnd(target.mediaLoadError, {
                      failureReason:
                        "Peal couldn't load this post's media, so it wasn't sent. Retry it.",
                    });
                    return;
                  }

                  if (target.missingMediaIds !== undefined && target.missingMediaIds.length > 0) {
                    const reason =
                      target.missingMediaIds.length === 1
                        ? `Media asset not found: ${target.missingMediaIds[0]}`
                        : `Media assets not found: ${target.missingMediaIds.join(", ")}`;
                    endTarget(reason);
                    return;
                  }

                  const fingerprint = yield* computePublishFingerprint({
                    ...(target.firstComment !== undefined
                      ? { firstComment: target.firstComment }
                      : {}),
                    format: postFormatOf(target.platform, target.targetOptions),
                    mediaUrls: target.media.map((asset) => asset.fingerprintUrl),
                    platform: target.platform,
                    socialAccountId: target.socialAccountId,
                    text: target.text,
                    ...(target.threadParts !== undefined
                      ? { threadParts: target.threadParts }
                      : {}),
                    workspaceId: parsed.workspaceId,
                  });

                  const dedupeResult = yield* store
                    .checkAndRecordFingerprint({
                      fingerprint,
                      postId: parsed.postId,
                      targetId: target.targetId,
                      ttlMs: PUBLISH_DEDUPE_WINDOW_MS,
                      workspaceId: parsed.workspaceId,
                    })
                    .pipe(Effect.result);

                  if (Result.isFailure(dedupeResult)) {
                    const { reason } = dedupeResult.failure;
                    yield* warnWorkerFailure({
                      entityId: target.targetId,
                      errorTag: dedupeResult.failure._tag,
                      message: "Failed to check whether a post had already gone out",
                      operation: "check_publish_fingerprint",
                      reason,
                      worker: "post-dispatch",
                      workspaceId: parsed.workspaceId,
                    });
                    retryOrEnd(`Fingerprint dedupe check failed: ${reason}`, {
                      failureReason:
                        "Peal couldn't check whether this post had already gone out, so it wasn't sent. Retry it.",
                    });

                    return;
                  }

                  const dedupe = dedupeResult.success;

                  if (dedupe.duplicate) {
                    deduplicatedTargets += 1;
                    if (dedupe.existingPostId !== parsed.postId) {
                      const reason =
                        "Skipped duplicate publish: identical content already published to this connection within the last 23 hours";
                      endTarget(reason, { countInSummary: false });
                    } else if (dedupe.confirmed) {
                      // Target already published on an earlier attempt (or prior schedule round) and
                      // confirmed atomically on peal_publish_fingerprints; ensure the domain aggregate
                      // records `published` (idempotent no-op if already recorded) so a crash,
                      // transient domain write failure, or rescheduled post never strands the post in
                      // `"publishing"`.
                      targetPublishPhase = "succeeded";
                      const needsDelayedVerify =
                        target.platform === "tiktok" || target.platform === "youtube";
                      const recoverOutcome = yield* recordOutcomeWithRetry({
                        failureReason: null,
                        headers,
                        liveVerification: needsDelayedVerify ? "pending" : "verifiedPublic",
                        peal,
                        permalink: null,
                        platformPostId: null,
                        postId,
                        status: "published",
                        targetId,
                        workspaceId,
                      });

                      if (!recoverOutcome.ok) {
                        yield* warnWorkerFailure({
                          entityId: target.targetId,
                          errorTag: recoverOutcome.errorTag,
                          message:
                            "Failed to record confirmed published target outcome during retry recovery",
                          operation: "record_target_outcome",
                          reason: recoverOutcome.reason,
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        });
                        retryOrLeaveRunning(
                          `Confirmed publish recovery failed: ${recoverOutcome.reason}`,
                        );
                      }
                    } else {
                      // Retry or reschedule of the same post after an ambiguous network_error where
                      // the fingerprint lock was retained: settle as "unconfirmed" rather than
                      // silently skipping and leaving the post permanently stuck in "publishing".
                      const reason = "The network didn't answer, so the post may already be live";
                      endTarget(reason, { status: "unconfirmed" });
                    }

                    return;
                  }

                  let crossAccountFingerprint: string | null = null;
                  if (target.platform === "x" && target.text.trim().length > 0) {
                    const xFp = yield* computeXCrossAccountFingerprint({
                      text: target.text,
                      ...(target.threadParts !== undefined
                        ? { threadParts: target.threadParts }
                        : {}),
                      workspaceId: parsed.workspaceId,
                    });
                    const crossAccountDedupe = yield* store
                      .checkAndRecordFingerprint({
                        fingerprint: xFp,
                        postId: parsed.postId,
                        targetId: target.socialAccountId,
                        ttlMs: PUBLISH_DEDUPE_WINDOW_MS,
                        workspaceId: parsed.workspaceId,
                      })
                      .pipe(Effect.result);

                    if (Result.isFailure(crossAccountDedupe)) {
                      yield* store
                        .releaseFingerprint(fingerprint, parsed.postId)
                        .pipe(Effect.ignore);
                      const reason = `X cross-account dedupe check unavailable for ${target.targetId}: ${crossAccountDedupe.failure.reason}`;
                      retryOrEnd(reason, {
                        failureReason:
                          "Peal couldn't check whether this post had already gone out on another X account, so it wasn't sent. Retry it.",
                      });
                      return;
                    }

                    if (
                      crossAccountDedupe.success.duplicate &&
                      crossAccountDedupe.success.existingTargetId !== target.socialAccountId
                    ) {
                      yield* store
                        .releaseFingerprint(fingerprint, parsed.postId)
                        .pipe(Effect.ignore);
                      const reason =
                        "Blocked duplicate X post across multiple X accounts (X Automation Rules forbid posting identical content across accounts). Edit the copy for each X account.";
                      endTarget(reason);
                      return;
                    }

                    if (!crossAccountDedupe.success.duplicate) {
                      crossAccountFingerprint = xFp;
                    }
                  }

                  const releasePublishLocks = (message: string) =>
                    Effect.all(
                      [
                        store.releaseFingerprint(fingerprint, parsed.postId),
                        ...(crossAccountFingerprint !== null
                          ? [store.releaseFingerprint(crossAccountFingerprint, parsed.postId)]
                          : []),
                      ],
                      { concurrency: 2 },
                    ).pipe(
                      catchAndWarnWorkerFailure({
                        entityId: parsed.postId,
                        message,
                        operation: "release_fingerprint",
                        worker: "post-dispatch",
                        workspaceId: parsed.workspaceId,
                      }),
                    );

                  const { isRenewalPending, login } = yield* loadPublishLogin({
                    headers,
                    target,
                    vault,
                    workspaceId: parsed.workspaceId,
                  });

                  if (Result.isFailure(login)) {
                    const credError = login.failure;
                    yield* warnWorkerFailure({
                      entityId: target.socialAccountId,
                      errorTag: credError._tag,
                      message: `Failed to load ${target.platform} credential during publish dispatch`,
                      operation: "get_social_credential",
                      reason: credError.reason,
                      worker: "post-dispatch",
                      workspaceId: parsed.workspaceId,
                    });

                    yield* releasePublishLocks(
                      "Failed to release publish fingerprint after credential load failure",
                    );

                    if (!isPermanentVaultCredentialError(credError)) {
                      // Transient backing-store error: never disconnect the social account!
                      retryOrEnd(`Transient credential store error: ${credError.reason}`, {
                        failureReason:
                          "Peal couldn't read this account's login, so the post wasn't sent. Retry it.",
                      });
                      return;
                    }

                    const reason =
                      "Peal no longer has a login for this account. Reconnect it, then retry this post.";
                    yield* peal
                      .MarkNeedsReconnect(
                        new MarkNeedsReconnect({
                          reason: "Peal no longer has a login for this account.",
                          socialAccountId,
                          workspaceId,
                        }),
                        { headers },
                      )
                      .pipe(
                        catchAndWarnWorkerFailure({
                          entityId: target.socialAccountId,
                          message:
                            "Failed to mark connection needsReconnect after missing credential",
                          operation: "mark_needs_reconnect",
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        }),
                      );

                    endTarget(reason);

                    return;
                  }

                  const storedCred = login.success;

                  if (storedCred.paused === true) {
                    yield* releasePublishLocks(
                      "Failed to release publish fingerprint for a paused account",
                    );
                    endTarget(PAUSED_ACCOUNT_REASON);
                    return;
                  }

                  if (isRenewalPending) {
                    yield* releasePublishLocks(
                      "Failed to release publish fingerprint after a login couldn't be renewed",
                    );
                    retryOrEnd(LOGIN_NOT_RENEWED_REASON);
                    return;
                  }

                  // Close BYO X cost leak and fail closed on Cloud billing/BYO lookup failures:
                  // never publish an X target with an unverified or mismatched client on Cloud.
                  const xPrecheck = evaluateXPublishPrecheck({
                    byoXResult,
                    cloudBillingFallback,
                    effectiveXBillingMode,
                    entitlementsResult,
                    platform: target.platform,
                    storedOAuthClientId: storedCred.oauthClientId,
                    tokenBilledToServer: Option.exists(maybeConfig, (config) =>
                      isXTokenBilledToServer(config, storedCred.oauthClientId),
                    ),
                  });
                  if (xPrecheck.kind !== "allow") {
                    yield* releasePublishLocks(
                      "Failed to release publish fingerprint after X publish precheck block",
                    );
                    if (xPrecheck.kind === "transient") {
                      retryOrEnd(xPrecheck.reason, { failureReason: xPrecheck.failureReason });
                    } else {
                      endTarget(xPrecheck.reason);
                    }
                    return;
                  }

                  const isOnIndependentServer = isIndependentBlueskyServer(
                    storedCred.credentials.serviceUrl,
                  );
                  if (
                    isOnIndependentServer &&
                    (yield* turn.timeOnIndependentServers) > INDEPENDENT_SERVER_POST_BUDGET_MS
                  ) {
                    yield* releasePublishLocks(
                      "Failed to release publish fingerprint after a slow account server",
                    );
                    endTarget(SLOW_SERVER_REASON);
                    return;
                  }

                  const adapter = registry.get(target.platform);
                  const targetOptions =
                    target.targetOptions !== undefined &&
                    target.targetOptions.platform === target.platform
                      ? target.targetOptions
                      : defaultTargetOptions(target.platform);
                  const hasExplicitFirstComment =
                    target.firstComment !== undefined && target.firstComment.trim().length > 0;
                  const shouldSkipFirstComment =
                    hasExplicitFirstComment &&
                    !canPostFirstComment(target.platform, storedCred.scopes);
                  const effectiveFirstComment = shouldSkipFirstComment
                    ? undefined
                    : target.firstComment;

                  const prePublishWarnings: string[] = [...(target.prePublishWarnings ?? [])];
                  if (shouldSkipFirstComment) {
                    const missingScopeWarning =
                      "First comment not posted. Reconnect this account to allow Peal to post comments.";
                    prePublishWarnings.push(missingScopeWarning);
                    yield* warnWorkerFailure({
                      entityId: target.targetId,
                      errorTag: "MissingFirstCommentScope",
                      message: missingScopeWarning,
                      operation: "first_comment_scope_missing",
                      reason: missingScopeWarning,
                      worker: "post-dispatch",
                      workspaceId: parsed.workspaceId,
                    });
                  }

                  // Count the posts before X gets them, so targets and posts that go out at the same time
                  // never share what is left of the allowance.
                  const xPosts =
                    target.platform === "x"
                      ? planXPosts({ ...target, firstComment: effectiveFirstComment })
                      : null;
                  const usageMonth = yield* Effect.map(Clock.currentTimeMillis, utcYearMonth);
                  // The adapter refuses a blocked link post before it calls X.
                  if (xPosts !== null && !(xPosts.hasLink && blockXLinkPosts)) {
                    const counted = yield* (
                      isOwnAppGone
                        ? peal.SetByoXAppConfigured(
                            new SetByoXAppConfigured({ configured: false, workspaceId }),
                            { headers },
                          )
                        : Effect.void
                    ).pipe(
                      Effect.andThen(
                        peal.RecordXPostUsage(new RecordXPostUsage({ ...xPosts, workspaceId }), {
                          headers,
                        }),
                      ),
                      Effect.result,
                    );
                    if (Result.isFailure(counted)) {
                      const isOverAllowance = counted.failure._tag === "XMonthlyCapExceeded";
                      const { errorTag, reason } = formatTaggedError(counted.failure);
                      if (!isOverAllowance) {
                        yield* warnWorkerFailure({
                          entityId: target.targetId,
                          errorTag,
                          message: "Failed to record X post usage",
                          operation: "record_x_post_usage",
                          reason,
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        });
                      }
                      if (isOverAllowance || isXMetered) {
                        yield* releasePublishLocks(
                          "Failed to release publish fingerprint after X allowance block",
                        );
                        if (isOverAllowance) {
                          endTarget(X_ALLOWANCE_USED_PUBLISH_REASON);
                        } else {
                          retryOrEnd(`X post usage could not be recorded: ${reason}`, {
                            failureReason: X_BILLING_NOT_READY_PUBLISH_REASON,
                          });
                        }
                        return;
                      }
                    }
                  }

                  /** Gives back the counted posts that never went out. */
                  const releaseXPosts = (publishedCount: number) => {
                    const unsent =
                      xPosts === null || xPosts.hasLink ? 0 : xPosts.postCount - publishedCount;

                    return unsent <= 0
                      ? Effect.void
                      : peal
                          .ReleaseXPostUsage(
                            new ReleaseXPostUsage({ postCount: unsent, usageMonth, workspaceId }),
                            { headers },
                          )
                          .pipe(
                            catchAndWarnWorkerFailure({
                              entityId: target.targetId,
                              message: "Failed to release X post usage",
                              operation: "release_x_post_usage",
                              worker: "post-dispatch",
                              workspaceId: parsed.workspaceId,
                            }),
                          );
                  };

                  targetPublishPhase = "in_flight";
                  const publish = adapter
                    .publish({
                      ...(target.platform === "x" ? { blockXLinkPosts } : {}),
                      credentials: storedCred.credentials,
                      ...(effectiveFirstComment !== undefined
                        ? { firstComment: effectiveFirstComment }
                        : {}),
                      ...(target.coverMedia !== undefined
                        ? { coverMedia: toAttachment(target.coverMedia) }
                        : {}),
                      media: target.media.map(toAttachment),
                      targetOptions,
                      text: target.text,
                      ...(target.threadParts !== undefined
                        ? { threadParts: target.threadParts }
                        : {}),
                      workspaceId: parsed.workspaceId,
                      ...(target.xLinkGuardrailApproved !== undefined
                        ? { xLinkGuardrailApproved: target.xLinkGuardrailApproved }
                        : {}),
                    })
                    .pipe(
                      Effect.provideService(ReservedMediaBytes, reservedMediaBytes),
                      Effect.result,
                    );
                  const publishResult = yield* isOnIndependentServer
                    ? turn.onIndependentServer(publish)
                    : publish;

                  if (Result.isSuccess(publishResult)) {
                    targetPublishPhase = "succeeded";
                    const publishedAtMs = yield* Clock.currentTimeMillis;
                    markSocialAccountPublished(vault, {
                      workspaceId: parsed.workspaceId,
                      accountRefId: target.socialAccountId,
                      publishedAtMs,
                    });
                    const outcome = publishResult.success;
                    publishedTargets += 1;
                    const allWarnings = [...prePublishWarnings, ...outcome.warnings]
                      .flatMap((warning) => {
                        const trimmed = redactMemberReason(warning).trim();

                        return trimmed.length > 0 ? [trimmed.slice(0, maxTargetWarningLength)] : [];
                      })
                      .slice(0, maxTargetWarnings);
                    if (Array.isReadonlyArrayNonEmpty(outcome.warnings)) {
                      yield* warnWorkerFailure({
                        entityId: target.targetId,
                        errorTag: "AdapterPublishWarning",
                        message: `Social adapter published ${target.platform} target with warning(s)`,
                        operation: "adapter_publish_warning",
                        reason: outcome.warnings.join("; "),
                        worker: "post-dispatch",
                        workspaceId: parsed.workspaceId,
                      });
                    }
                    yield* store
                      .confirmPublishFingerprint({
                        workspaceId: parsed.workspaceId,
                        accountRefId: target.socialAccountId,
                        fingerprint,
                      })
                      .pipe(
                        catchAndWarnWorkerFailure({
                          entityId: parsed.postId,
                          message: "Failed to confirm publish fingerprint",
                          operation: "confirm_publish_fingerprint",
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        }),
                      );
                    const needsDelayedVerify =
                      target.platform === "tiktok" || target.platform === "youtube";

                    const recordOutcome = yield* recordOutcomeWithRetry({
                      failureReason: null,
                      headers,
                      liveVerification: needsDelayedVerify ? "pending" : "verifiedPublic",
                      peal,
                      permalink: outcome.permalink,
                      platformPostId: outcome.externalPostId,
                      postId,
                      status: "published",
                      targetId,
                      ...(Array.isReadonlyArrayNonEmpty(allWarnings)
                        ? { warnings: allWarnings }
                        : {}),
                      workspaceId,
                    });

                    if (recordOutcome.ok && Array.isReadonlyArrayNonEmpty(allWarnings)) {
                      publishedWarnings.push({
                        platform: target.platform,
                        postPreview: target.text,
                        targetId: target.targetId,
                        warnings: allWarnings,
                      });
                    }

                    if (!recordOutcome.ok) {
                      yield* warnWorkerFailure({
                        entityId: target.targetId,
                        errorTag: recordOutcome.errorTag,
                        message: "Failed to record published target outcome",
                        operation: "record_target_outcome",
                        reason: recordOutcome.reason,
                        worker: "post-dispatch",
                        workspaceId: parsed.workspaceId,
                      });
                      retryOrLeaveRunning(
                        `Failed to record published outcome: ${recordOutcome.reason}`,
                      );
                    }

                    yield* releaseXPosts(Math.max(1, outcome.threadIds.length));

                    if (needsDelayedVerify) {
                      const nowMs = yield* Clock.currentTimeMillis;
                      const verifyPayload = yield* Schema.encodeEffect(
                        LiveVerificationPayloadSchema,
                      )({
                        externalPostId: outcome.externalPostId,
                        platform: target.platform,
                        postId: parsed.postId,
                        socialAccountId: target.socialAccountId,
                        targetId: target.targetId,
                        targetOptions,
                        workspaceId: parsed.workspaceId,
                      }).pipe(
                        orElseWarnWorkerFailure({
                          entityId: target.targetId,
                          fallback: () => "{}",
                          message: "Failed to encode liveVerification job payload",
                          operation: "encode_job_payload",
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        }),
                      );
                      yield* enqueueJobOnce(
                        store,
                        liveVerificationJobId({
                          postId: parsed.postId,
                          targetId: target.targetId,
                          workspaceId: parsed.workspaceId,
                        }),
                        {
                          fingerprint: null,
                          kind: "liveVerification",
                          maxAttempts: LIVE_VERIFICATION_MAX_ATTEMPTS,
                          payloadJson: verifyPayload,
                          runAtMs: nowMs + LIVE_VERIFICATION_DELAY_MS,
                          targetRef: target.targetId,
                          workspaceId: parsed.workspaceId,
                        },
                      ).pipe(
                        catchAndWarnWorkerFailure({
                          entityId: target.targetId,
                          message: "Failed to enqueue delayed liveVerification job",
                          operation: "enqueue_live_verification",
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        }),
                      );
                    }

                    return;
                  }

                  targetPublishPhase = "failed_known";
                  const error = publishResult.failure;
                  // Recorded on the post and emailed, so it must not carry a presigned address.
                  const failureReason = redactMemberReason(error.reason);
                  yield* warnWorkerFailure({
                    entityId: target.targetId,
                    errorTag: error.kind,
                    message: `Social adapter publish failed for ${target.platform}`,
                    operation: "adapter_publish",
                    reason: error.reason,
                    worker: "post-dispatch",
                    workspaceId: parsed.workspaceId,
                  });

                  // Release the 23h dedupe lock whenever the platform definitively rejected or rate-limited
                  // the request (nothing was published), so retries succeed and users can fix & re-publish.
                  // Keep the lock only on ambiguous `network_error` where the remote platform may have accepted it.
                  if (error.kind !== "network_error") {
                    yield* releasePublishLocks(
                      "Failed to release publish fingerprint after adapter rejection",
                    );
                    yield* releaseXPosts(0);
                  }

                  if (error.kind === "auth_expired") {
                    yield* peal
                      .MarkNeedsReconnect(
                        new MarkNeedsReconnect({
                          reason: failureReason,
                          socialAccountId,
                          workspaceId,
                        }),
                        { headers },
                      )
                      .pipe(
                        catchAndWarnWorkerFailure({
                          entityId: target.socialAccountId,
                          message:
                            "Failed to mark social account needsReconnect after auth_expired",
                          operation: "mark_needs_reconnect",
                          worker: "post-dispatch",
                          workspaceId: parsed.workspaceId,
                        }),
                      );
                  }

                  const status = error.kind === "network_error" ? "unconfirmed" : "failed";
                  (isPermanentAdapterError(error.kind) ? endTarget : retryOrEnd)(failureReason, {
                    status,
                  });
                }).pipe(
                  isolateWorkerItemDefect({
                    entityId: target.targetId,
                    fallback: () => {
                      if (targetPublishPhase === "succeeded") {
                        // Never settle a live published post as `failed`.
                        retryOrLeaveRunning("Unexpected defect after publish succeeded");
                        return;
                      }

                      if (targetPublishPhase === "in_flight") {
                        retryOrEnd("Unexpected defect while publish was in flight", {
                          failureReason:
                            "Something went wrong in Peal while the post was going out, so it may already be live.",
                          status: "unconfirmed",
                        });
                        return;
                      }

                      retryOrEnd("Unexpected defect during publish target dispatch", {
                        failureReason:
                          "Something went wrong in Peal before the post went out. Retry it.",
                      });
                    },
                    message: `Unexpected defect while dispatching ${target.platform} publish target`,
                    operation: "dispatch_target",
                    worker: "post-dispatch",
                    workspaceId: parsed.workspaceId,
                  }),
                ),
              );
            },
            { concurrency: 4 },
          );

          const putBack = (failures: readonly DeferredTargetFailure[]) =>
            earlierTurns.set(job.id, {
              independentServerMs: turn.independentServerMs(),
              outcomes: new Map([
                ...(earlier?.outcomes ?? []),
                ...failures.map(({ status, targetIdRaw }) => [targetIdRaw, status] as const),
              ]),
            });
          /** Ends the job, unless some of its targets wait for another turn or for their record. */
          const settleJob = (
            failureReason: string | null,
            recordedFailures: readonly DeferredTargetFailure[],
          ) =>
            Effect.gen(function* () {
              if (turn.isOver()) {
                // The other accounts still wait, so nothing is settled yet.
                putBack(recordedFailures);
                const nowMs = yield* Clock.currentTimeMillis;
                yield* store
                  .restartJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    reason: TURN_OVER_REASON,
                    runAtMs: nowMs,
                    expectedAttempts: job.attempts,
                  })
                  .pipe(
                    catchAndWarnWorkerFailure({
                      entityId: job.id,
                      message: "Failed to put back a publishPost job whose turn was over",
                      operation: "restart_job",
                      worker: "post-dispatch",
                      workspaceId: parsed.workspaceId,
                    }),
                  );
              } else if (leaveJobRunningForLeaseRecovery) {
                // Do NOT complete or fail the job: the post doesn't know the outcome of a target yet, so
                // leave the row `running` for expired-lease recovery, from the confirmed publish
                // fingerprint when that target was published.
                yield* warnWorkerFailure({
                  entityId: job.id,
                  errorTag: "SettlementDeferred",
                  message:
                    "Leaving publishPost job running for expired-lease recovery after an outcome write failure",
                  operation: "record_target_outcome",
                  reason: "The outcome of a target could not be recorded in the domain",
                  worker: "post-dispatch",
                  workspaceId: parsed.workspaceId,
                });
              } else if (failureReason !== null) {
                // Leave job in terminal `failed` status (not `completed`) so fixing and re-scheduling
                // the post can re-arm `publishJobId(workspaceId, postId)` instead of being silently ignored.
                yield* store
                  .failJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    reason: failureReason,
                    retryAtMs: null,
                    expectedAttempts: job.attempts,
                  })
                  .pipe(
                    catchAndWarnWorkerFailure({
                      entityId: job.id,
                      message: "Failed to mark publishPost job with target failure as failed",
                      operation: "fail_job",
                      worker: "post-dispatch",
                      workspaceId: parsed.workspaceId,
                    }),
                  );
              } else {
                yield* store
                  .completeJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    expectedAttempts: job.attempts,
                  })
                  .pipe(
                    catchAndWarnWorkerFailure({
                      entityId: job.id,
                      message: "Failed to complete publishPost job",
                      operation: "complete_job",
                      worker: "post-dispatch",
                      workspaceId: parsed.workspaceId,
                    }),
                  );
                completedJobs += 1;
              }
            });
          if (hadTransientError) {
            putBack([]);
            // Defer non-published target failure settlement while sibling targets still have
            // retries remaining so a retrying target finishing first cannot prematurely settle the
            // aggregate to `partialFailure` and drop a recovered sibling's `RecordTargetOutcome`.
            const nowMs = yield* Clock.currentTimeMillis;
            const backoffMs = computePostDispatchBackoffMs(job.attempts);
            yield* store
              .failJob({
                workspaceId: job.workspaceId,
                jobId: job.id,
                reason: lastTransientReason,
                retryAtMs: nowMs + backoffMs,
                expectedAttempts: job.attempts,
              })
              .pipe(
                catchAndWarnWorkerFailure({
                  entityId: job.id,
                  message: "Failed to reschedule publishPost job after transient failure",
                  operation: "fail_job",
                  worker: "post-dispatch",
                  workspaceId: parsed.workspaceId,
                }),
              );
            retriedJobs += 1;
          } else {
            let jobFailureReason = resolvedTargets.some(({ targetId }) =>
              hasFailedEarlier(targetId),
            )
              ? EARLIER_FAILURE_REASON
              : null;
            const recordedFailures: DeferredTargetFailure[] = [];
            yield* Effect.forEach(
              deferredFailures,
              (failure) =>
                Effect.gen(function* () {
                  if (failure.countInSummary) {
                    failedTargets += 1;
                  }
                  if (failure.status === "failed") {
                    jobFailureReason = failure.failureReason;
                  }
                  const recorded = yield* recordOutcomeWithRetry({
                    failureReason: failure.failureReason,
                    headers,
                    liveVerification: "unknown",
                    peal,
                    permalink: null,
                    platformPostId: null,
                    postId,
                    status: failure.status,
                    targetId: failure.targetId,
                    workspaceId,
                  });
                  if (recorded.ok) {
                    recordedFailures.push(failure);
                    return;
                  }
                  yield* warnWorkerFailure({
                    entityId: failure.targetIdRaw,
                    errorTag: recorded.errorTag,
                    message: "Failed to record deferred target failure outcome",
                    operation: "record_target_outcome",
                    reason: recorded.reason,
                    worker: "post-dispatch",
                    workspaceId: parsed.workspaceId,
                  });
                  // Without its job, a post with an outcome still to come would stay in progress.
                  if (
                    recorded.errorTag !== "PostNotFound" &&
                    recorded.errorTag !== "TargetNotFound"
                  ) {
                    leaveJobRunningForLeaseRecovery = true;
                  }
                }),
              { concurrency: 4, discard: true },
            );

            yield* settleJob(jobFailureReason, recordedFailures);

            // The mail can take long, and the post can be scheduled again from now on.
            yield* notifyPublishFailures({
              failures: recordedFailures.map((failure) => ({
                failureReason: failure.failureReason,
                platform: failure.platform,
                postPreview: failure.postPreview,
                targetId: failure.targetIdRaw,
                unconfirmed: failure.unconfirmed,
              })),
              postId: parsed.postId,
              workspaceId: parsed.workspaceId,
            });
          }

          // Alert owners for targets that already published live with warnings on this attempt,
          // even when a sibling target hit a transient error and rescheduled the job.
          yield* notifyPublishWarnings({
            postId: parsed.postId,
            warnings: publishedWarnings,
            workspaceId: parsed.workspaceId,
          });
        }).pipe(
          isolateWorkerItemDefect({
            entityId: job.id,
            fallback: () => undefined,
            message: "Unexpected defect while processing publishPost job",
            operation: "process_publish_job",
            worker: "post-dispatch",
            workspaceId: job.workspaceId,
          }),
        ),
      kind: "publishPost",
      slots: PUBLISH_SLOTS,
      worker: "post-dispatch",
    });

    return {
      completedJobs,
      deduplicatedTargets,
      failedTargets,
      publishedTargets,
      retriedJobs,
    };
  });

/**
 * Live `PublishDispatcher` ExternalSystem layer persisting scheduled publish jobs,
 * live-verification checks, and outbound webhook delivery jobs in `OperationalStore`.
 */
export const PublishDispatcherLive = PublishDispatcher.toLayer(
  Effect.gen(function* () {
    const store = yield* OperationalStore;

    return {
      cancelScheduledPublish: Effect.fn(function* (args) {
        const { id, legacyId } = publishJobId(args.workspaceId, args.postId);
        yield* Effect.forEach([id, legacyId], (jobId) => store.cancelJob(args.workspaceId, jobId), {
          concurrency: 1,
          discard: true,
        }).pipe(Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })));

        return { cancelled: true };
      }),
      emitWebhook: Effect.fn(function* (args) {
        const nowMs = yield* Clock.currentTimeMillis;
        const timestampSeconds = Math.floor(nowMs / 1000);
        const metadataJson = yield* Schema.encodeEffect(PublishWebhookAuditMetadataSchema)({
          eventType: args.eventType,
          postId: args.postId,
        }).pipe(
          orElseWarnWorkerFailure({
            entityId: args.postId,
            fallback: () => "{}",
            message: "Failed to encode publish webhook audit metadata",
            operation: "encode_audit_metadata",
            worker: "post-dispatch",
            workspaceId: args.workspaceId,
          }),
        );

        const endpoints = yield* store
          .listActiveWebhookEndpoints(args.workspaceId, args.eventType)
          .pipe(Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })));

        const eventIdentity = args.eventIdentity;
        const endpointDeliveries = yield* Effect.forEach(
          endpoints,
          (endpoint) => {
            if (eventIdentity !== undefined) {
              const jobId = webhookJobId({
                endpointId: endpoint.id,
                eventType: args.eventType,
                identity: eventIdentity,
                subjectId: args.postId,
                workspaceId: args.workspaceId,
              });
              const eventId = `evt_${endpoint.id}_${args.postId}_${args.eventType}_${eventIdentity}`;
              return findJob(store, args.workspaceId, jobId).pipe(
                Effect.mapBoth({
                  onFailure: (error) => new PublishDispatchFailed({ reason: error.reason }),
                  onSuccess: (existing) => ({
                    endpoint,
                    eventId,
                    jobId,
                    occurrence: 1,
                    skip: existing !== null,
                  }),
                }),
              );
            }

            return resolveNextWebhookOccurrence({
              endpointId: endpoint.id,
              eventType: args.eventType,
              nowMs,
              postId: args.postId,
              store,
              workspaceId: args.workspaceId,
            }).pipe(Effect.map((resolved) => ({ endpoint, ...resolved, skip: false })));
          },
          { concurrency: 4 },
        );

        const maxOccurrence = endpointDeliveries.reduce(
          (highest, item) => Math.max(highest, item.occurrence),
          1,
        );
        const auditIdentity =
          eventIdentity ?? (maxOccurrence === 1 ? undefined : String(maxOccurrence));
        const auditId = compositeKey(
          "aud_wh",
          args.workspaceId,
          args.postId,
          args.eventType,
          ...(auditIdentity === undefined ? [] : [auditIdentity]),
        );

        yield* store
          .recordAuditEvent({
            action: `webhook.queued.${args.eventType}`,
            actorId: "system:publisher",
            actorKind: "system",
            actorLabel: "Publish Dispatcher",
            category: "workspace",
            createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
            id: auditId,
            ipAddress: "internal-worker",
            metadataJson,
            targetId: args.postId,
            workspaceId: args.workspaceId,
          })
          .pipe(Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })));

        yield* Effect.forEach(
          endpointDeliveries,
          ({ endpoint, eventId, jobId, skip }) =>
            Effect.gen(function* () {
              if (skip) {
                return;
              }
              const envelopeJson = yield* Schema.encodeEffect(WebhookEnvelopePayloadSchema)({
                data: {
                  postId: args.postId,
                  workspaceId: args.workspaceId,
                },
                event_id: eventId,
                timestamp: timestampSeconds,
                type: args.eventType,
              }).pipe(
                orElseWarnWorkerFailure({
                  entityId: args.postId,
                  fallback: () => "{}",
                  message: "Failed to encode webhook envelope payload",
                  operation: "encode_webhook_envelope",
                  worker: "post-dispatch",
                  workspaceId: args.workspaceId,
                }),
              );

              const deliveryPayloadJson = yield* Schema.encodeEffect(WebhookDeliveryPayloadSchema)({
                endpointId: endpoint.id,
                endpointUrl: endpoint.url,
                eventType: args.eventType,
                payloadJson: envelopeJson,
                secret: "",
                workspaceId: args.workspaceId,
              }).pipe(
                orElseWarnWorkerFailure({
                  entityId: args.postId,
                  fallback: () => "{}",
                  message: "Failed to encode webhookDelivery job payload",
                  operation: "encode_job_payload",
                  worker: "post-dispatch",
                  workspaceId: args.workspaceId,
                }),
              );

              yield* enqueueJobOnce(store, jobId, {
                fingerprint: null,
                kind: "webhookDelivery",
                maxAttempts: WEBHOOK_MAX_ATTEMPTS,
                payloadJson: deliveryPayloadJson,
                runAtMs: nowMs,
                targetRef: endpoint.id,
                workspaceId: args.workspaceId,
              }).pipe(
                Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })),
              );
            }),
          { concurrency: 4, discard: true },
        );

        return { queued: true };
      }),
      emitWorkspaceEvent: Effect.fn(function* (args) {
        return yield* enqueueWorkspaceWebhookEvent(args).pipe(
          Effect.provideService(OperationalStore, store),
          Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })),
        );
      }),
      enqueueLiveVerification: Effect.fn(function* (args) {
        const nowMs = yield* Clock.currentTimeMillis;
        const payloadJson = yield* Schema.encodeEffect(LiveVerificationPayloadSchema)({
          ...(args.externalPostId !== undefined && args.externalPostId !== null
            ? { externalPostId: args.externalPostId }
            : {}),
          ...(args.platform !== undefined ? { platform: args.platform } : {}),
          postId: args.postId,
          ...(args.socialAccountId !== undefined ? { socialAccountId: args.socialAccountId } : {}),
          targetId: args.targetId,
          workspaceId: args.workspaceId,
        }).pipe(
          orElseWarnWorkerFailure({
            entityId: args.targetId,
            fallback: () => "{}",
            message: "Failed to encode liveVerification job payload",
            operation: "encode_job_payload",
            worker: "post-dispatch",
            workspaceId: args.workspaceId,
          }),
        );
        yield* enqueueJobOnce(store, liveVerificationJobId(args), {
          fingerprint: null,
          kind: "liveVerification",
          maxAttempts: LIVE_VERIFICATION_MAX_ATTEMPTS,
          payloadJson,
          runAtMs: nowMs + LIVE_VERIFICATION_DELAY_MS,
          targetRef: args.targetId,
          workspaceId: args.workspaceId,
        }).pipe(Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })));

        return { queued: true };
      }),
      enqueueScheduledPublish: Effect.fn(function* (args) {
        const runAtMs = DateTime.toEpochMillis(args.scheduledAt);
        const retryTargetIds =
          args.retryTargetIds !== undefined && Array.isReadonlyArrayNonEmpty(args.retryTargetIds)
            ? args.retryTargetIds
            : undefined;
        const payloadJson = yield* Schema.encodeEffect(PublishJobPayloadSchema)({
          postId: args.postId,
          ...(retryTargetIds !== undefined ? { retryTargetIds } : {}),
          workspaceId: args.workspaceId,
        }).pipe(
          orElseWarnWorkerFailure({
            entityId: args.postId,
            fallback: () => "{}",
            message: "Failed to encode publishPost job payload",
            operation: "encode_job_payload",
            worker: "post-dispatch",
            workspaceId: args.workspaceId,
          }),
        );

        const jobId =
          retryTargetIds !== undefined
            ? publishTargetRetryJobId({
                postId: args.postId,
                round: args.round ?? 1,
                targetId: retryTargetIds[0],
                workspaceId: args.workspaceId,
              })
            : publishJobId(args.workspaceId, args.postId);

        yield* enqueueJobOnce(store, jobId, {
          fingerprint: args.eventIdentity ?? null,
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson,
          runAtMs,
          targetRef: retryTargetIds !== undefined ? retryTargetIds[0] : args.postId,
          workspaceId: args.workspaceId,
        }).pipe(Effect.mapError((error) => new PublishDispatchFailed({ reason: error.reason })));

        return { queued: true };
      }),
    };
  }),
);
