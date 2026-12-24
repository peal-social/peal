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
import { rulesFor } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import {
  isXLinkPostBlocked,
  isXPostingUnavailableOnPlan,
  utcYearMonth,
} from "@peal/shared/Pricing";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import { TargetOptionsSchema } from "@peal/shared/TargetOptions";
import { xLinksIn } from "@peal/shared/XLinks";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MAX_SOCIAL_MEDIA_BYTES, ReservedMediaBytes } from "../adapters/social/MediaFetch.ts";
import type { SocialAdapterErrorKind } from "../adapters/social/SocialAdapter.ts";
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
import { mediaMemory } from "../media/MediaMemory.ts";
import { MediaStorage, resolveMediaDeliveryUrl } from "../media/MediaStorage.ts";
import type { PublicHttp } from "../outbound/PublicHttp.ts";
import { isIndependentBlueskyServer } from "../shared/BlueskyServers.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { startWithin } from "../shared/FairBudget.ts";
import type { JobId } from "./JobIds.ts";
import {
  enqueueJobOnce,
  findJob,
  liveVerificationJobId,
  publishJobId,
  webhookJobId,
} from "./JobIds.ts";
import { runInSlots } from "./JobSlots.ts";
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

interface TargetMediaResolution {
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
  let mediaLoadError: string | undefined;

  for (const mediaId of primaryPart.mediaIds) {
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
    } else {
      media.push(item.media);
    }
  }

  return {
    media,
    ...(mediaLoadError !== undefined ? { mediaLoadError } : {}),
    ...(mediaValidationError !== undefined ? { mediaValidationError } : {}),
    ...(missingMediaIds.length > 0 ? { missingMediaIds } : {}),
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
  readonly firstComment?: string;
  readonly media: readonly ResolvedPublishMedia[];
  readonly mediaLoadError?: string;
  readonly mediaValidationError?: string;
  readonly missingMediaIds?: readonly string[];
  readonly platform: SocialPlatform;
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
      MediaNotStoredError: (err) =>
        Effect.succeed<MediaLookupOutcome>({ kind: "validation_error", reason: err.reason }),
      MediaStorageError: (err) =>
        warnWorkerFailure({
          entityId: asset.mediaAssetId,
          errorTag: err._tag,
          message: "Failed to presign media download URL",
          operation: "presign_media_download",
          reason: err.reason,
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
        Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })),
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

/** Emails the owners once about a post, whatever number of its accounts failed in this round. */
const notifyPublishFailures = (input: {
  readonly failures: readonly PublishFailure[];
  readonly postId: string;
  readonly workspaceId: string;
}): Effect.Effect<void, never, OperationalStore> =>
  Effect.gen(function* () {
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    // Owners get one email when their accounts are paused, not one for every post that was waiting.
    const failures = input.failures
      .filter((failure) => failure.failureReason !== PAUSED_ACCOUNT_REASON)
      .toSorted((left, right) => left.targetId.localeCompare(right.targetId));
    const [first] = failures;
    if (Option.isNone(maybeMailer) || first === undefined) {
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
        message: "Failed to list workspace owner emails for publish failure alert",
        operation: "list_owner_emails",
        worker: "post-dispatch",
        workspaceId: input.workspaceId,
      }),
    );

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
            email: {
              failures,
              kind: "postPublishFailed",
              postPreview: first.postPreview.slice(0, 140),
              postUrl,
              workspaceName: input.workspaceId,
            },
            // The provider refuses a key it has seen with another text, so the key covers it.
            idempotencyKey: compositeKey(
              "post-failed",
              input.workspaceId,
              input.postId,
              ...failures.flatMap((failure) => [
                failure.targetId,
                failure.unconfirmed ? "u" : "f",
                failure.failureReason,
                failure.postPreview,
              ]),
              to,
            ),
            to,
          });
        }).pipe(
          catchAndWarnWorkerFailure({
            entityId: input.postId,
            message: "Failed to send publish failure alert email",
            operation: "send_publish_failure_email",
            worker: "post-dispatch",
            workspaceId: input.workspaceId,
          }),
        ),
      { concurrency: 4, discard: true },
    );
  });

interface TargetPartSpec {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly mediaIds: readonly string[];
  readonly text: string;
}

interface TargetSpecLike {
  readonly overrideParts?: readonly TargetPartSpec[] | undefined;
}

const resolveEffectiveParts = (
  spec: TargetSpecLike,
  fallbackParts: readonly TargetPartSpec[] = [],
): readonly TargetPartSpec[] =>
  spec.overrideParts !== undefined && spec.overrideParts.length > 0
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
): Effect.Effect<ExpiredJobMediaLookup> =>
  Effect.forEach(
    mediaIds,
    (mediaId) =>
      store.getMediaAsset(workspaceId, mediaId).pipe(
        Effect.result,
        Effect.tap((result) =>
          Result.isFailure(result)
            ? warnWorkerFailure({
                entityId: mediaId,
                errorTag: result.failure._tag,
                message: "Failed to load media asset while settling expired final-attempt publish",
                operation: "get_media_asset",
                reason: result.failure.reason,
                worker: "post-dispatch",
                workspaceId,
              })
            : Effect.void,
        ),
        Effect.map((result) => {
          if (Result.isFailure(result)) {
            return { kind: "error" as const, mediaId };
          }
          return result.success !== null
            ? { kind: "found" as const, mediaId, publicUrl: result.success.publicUrl }
            : { kind: "missing" as const, mediaId };
        }),
      ),
    { concurrency: 4 },
  ).pipe(
    Effect.map((entries) => {
      const erroredMediaIds = new Set<string>();
      const mediaUrlById = new Map<string, string>();
      const missingMediaIds = new Set<string>();
      for (const entry of entries) {
        if (entry.kind === "found") {
          mediaUrlById.set(entry.mediaId, entry.publicUrl);
        } else if (entry.kind === "error") {
          erroredMediaIds.add(entry.mediaId);
        } else {
          missingMediaIds.add(entry.mediaId);
        }
      }
      return { erroredMediaIds, mediaUrlById, missingMediaIds };
    }),
  );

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
}

const resolveTargetFollowUp = (
  spec: {
    readonly firstComment?: string | undefined;
    readonly options?: TargetOptions | undefined;
    readonly platform: SocialPlatform;
  },
  rawExtraParts: readonly string[] | undefined,
): TargetFollowUpResolution => {
  const explicitFirstComment = spec.firstComment?.trim() ?? "";
  const isCommentFollowUpPlatform =
    rulesFor(spec.platform, spec.options).followUps?.kind === "comment";

  if (explicitFirstComment.length > 0) {
    return {
      extraParts: isCommentFollowUpPlatform ? undefined : rawExtraParts,
      firstComment: explicitFirstComment,
    };
  }

  if (spec.platform === "youtube") {
    return { extraParts: undefined, firstComment: undefined };
  }

  if (isCommentFollowUpPlatform) {
    const secondPartText = rawExtraParts?.[0]?.trim() ?? "";
    return {
      extraParts: undefined,
      firstComment: secondPartText.length > 0 ? secondPartText : undefined,
    };
  }

  return { extraParts: rawExtraParts, firstComment: undefined };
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
  const { extraParts, firstComment } = resolveTargetFollowUp(spec, rawExtraParts);

  return { effectiveParts, extraParts, firstComment, primaryText };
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
  | { readonly kind: "transient"; readonly reason: string };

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
          kind: "transient",
          reason: `Workspace billing entitlements temporarily unavailable: ${input.entitlementsResult.reason}`,
        }
      : { kind: "allow" };
  }

  const entitlements = input.entitlementsResult.entitlements;
  if (entitlements === null) {
    return input.cloudBillingFallback
      ? { kind: "transient", reason: X_BILLING_NOT_READY_PUBLISH_REASON }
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
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<
  { readonly ok: true } | { readonly errorTag: string; readonly ok: false; readonly reason: string }
> =>
  Effect.gen(function* () {
    let lastErrorTag = "RecordTargetOutcomeFailed";
    let lastReason = "Failed to record the target outcome";

    for (let attempt = 0; attempt <= RECORD_OUTCOME_BACKOFF_MS.length; attempt += 1) {
      const exit = yield* input.peal
        .RecordTargetOutcome(
          new RecordTargetOutcome({
            failureReason: input.failureReason,
            liveVerification: input.liveVerification,
            permalink: input.permalink,
            platformPostId: input.platformPostId,
            postId: input.postId,
            status: input.status,
            targetId: input.targetId,
            workspaceId: input.workspaceId,
          }),
          { headers: input.headers },
        )
        .pipe(Effect.result, Effect.exit);

      if (Exit.isSuccess(exit)) {
        if (Result.isSuccess(exit.value)) {
          return { ok: true } as const;
        }
        lastErrorTag = exit.value.failure._tag;
        lastReason = String(exit.value.failure);
      } else {
        if (Cause.hasInterruptsOnly(exit.cause)) {
          return yield* Effect.failCause(exit.cause);
        }
        lastErrorTag = "RecordTargetOutcomeDefect";
        lastReason = Cause.pretty(exit.cause);
      }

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
  readonly expiredJobLastError: string | null;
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
        failureReason:
          "Final publish attempt lease expired and attached media could not be verified; check on platform before republishing",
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
      ? "Final publish attempt lease expired during an ambiguous publish; verify on platform before republishing"
      : (input.expiredJobLastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR);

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
  if (input.expiredJobs.length === 0) {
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
            .failJob(
              expiredJob.workspaceId,
              expiredJob.id,
              "Malformed publishPost payload",
              null,
              expiredJob.attempts,
            )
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
            .failJob(
              expiredJob.workspaceId,
              expiredJob.id,
              expiredJob.lastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
              null,
              expiredJob.attempts,
            )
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
        const targetSpecs = postSummary.targets ?? [];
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
              expiredJobLastError:
                expiredJob.lastError === TURN_OVER_REASON ? null : expiredJob.lastError,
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
            .failJob(
              expiredJob.workspaceId,
              expiredJob.id,
              expiredJob.lastError ?? FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
              null,
              expiredJob.attempts,
            )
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

/** The targets of a post as the workspace holds it, with an address for each media file. */
const resolvePostTargets = (input: {
  readonly isDone: (targetId: string) => boolean;
  readonly maybeConfig: Option.Option<ServerConfig["Service"]>;
  readonly maybeMediaStorage: Option.Option<MediaStorage["Service"]>;
  readonly postSummary: typeof PostSummary.Type | undefined;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: string;
}): Effect.Effect<readonly ResolvedPublishTarget[]> =>
  Effect.gen(function* () {
    const { isDone, maybeConfig, maybeMediaStorage, postSummary, store, workspaceId } = input;
    const targetSpecs = postSummary?.targets ?? [];
    const activeTargetSpecs = targetSpecs.filter((spec) => !isDone(spec.targetId));
    // Deduplicate and pre-resolve all unique media asset IDs once per post in parallel
    // instead of re-fetching and re-presigning the same media asset per target platform.
    const uniqueMediaIds = collectUniqueTargetMediaIds(activeTargetSpecs, postSummary?.parts);

    const mediaOutcomesById = new Map<string, MediaLookupOutcome>();
    if (uniqueMediaIds.length > 0) {
      const resolvedList = yield* Effect.forEach(
        uniqueMediaIds,
        (mediaId) =>
          Effect.gen(function* () {
            const assetResult = yield* store
              .getMediaAsset(workspaceId, mediaId)
              .pipe(Effect.result);

            if (Result.isFailure(assetResult)) {
              yield* warnWorkerFailure({
                entityId: mediaId,
                errorTag: assetResult.failure._tag,
                message: "Failed to load media asset metadata during publish dispatch",
                operation: "get_media_asset",
                reason: assetResult.failure.reason,
                worker: "post-dispatch",
                workspaceId,
              });
              return [
                mediaId,
                {
                  kind: "transient_error",
                  reason: `Media store unavailable while loading ${mediaId}: ${assetResult.failure.reason}`,
                } satisfies MediaLookupOutcome,
              ] as const;
            }

            const asset = assetResult.success;
            if (asset === null) {
              return [mediaId, { kind: "missing" } satisfies MediaLookupOutcome] as const;
            }

            return [
              mediaId,
              yield* resolveAssetMedia({ asset, maybeConfig, maybeMediaStorage }),
            ] as const;
          }),
        { concurrency: 4 },
      );

      for (const [mediaId, outcome] of resolvedList) {
        mediaOutcomesById.set(mediaId, outcome);
      }
    }

    return targetSpecs.map((spec) => {
      const { effectiveParts, extraParts, firstComment, primaryText } = extractTargetTextParts(
        spec,
        postSummary,
      );
      const skipMediaCheck = isDone(spec.targetId);
      const attachmentResolution = resolveTargetMediaAttachments(
        effectiveParts,
        mediaOutcomesById,
        skipMediaCheck,
      );

      return {
        ...attachmentResolution,
        ...(firstComment !== undefined ? { firstComment } : {}),
        platform: spec.platform,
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
          Effect.flatMap((res): Effect.Effect<EntitlementsLoadResult> => {
            if (Result.isSuccess(res)) {
              return Effect.succeed({ _tag: "ok", entitlements: res.success ?? null });
            }
            const formatted = formatTaggedError(res.failure);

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
              Effect.flatMap((res): Effect.Effect<ByoXLoadResult> => {
                if (Result.isSuccess(res)) {
                  return Effect.succeed({ _tag: "ok", byoXApp: res.success });
                }
                const formatted = formatTaggedError(res.failure);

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
                    permanent: isPermanentVaultCredentialError(res.failure),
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
    reason: string,
    warning: string,
  ) => Effect.Effect<void>;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const { headers, job, parsed, peal, postSummary, store } = input;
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
        yield* input.retryOrFailJob(
          job,
          "The post changed while publishing was about to start",
          "Failed to put back the publishPost job of a post that changed",
        );
        return false;
      }
      if (errTag === "HumanSessionRequired") {
        yield* store
          .failJob(
            job.workspaceId,
            job.id,
            "Publish requires explicit human approval",
            null,
            job.attempts,
          )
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
          .failJob(
            job.workspaceId,
            job.id,
            `StartPostPublishing rejected: ${errTag}`,
            null,
            job.attempts,
          )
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
const PUBLISH_SLOTS = 4;

/**
 * No workspace takes every slot, and neither do the accounts on servers that anyone can run, whose
 * answers can be made to take as long as Peal waits for them.
 */
const PUBLISH_JOB_SHARE: JobShare = { independentServers: 2, perWorkspace: 2 };

/**
 * After this long, a post starts on no other account, and its job goes back in line for the rest. So
 * a post that takes hours, such as a large video for many accounts, never keeps a slot from others.
 */
const PUBLISH_TURN = Duration.minutes(2);
const EARLIER_FAILURE_REASON = "The post couldn't be published to some of its accounts";

/** Time spent on servers Bluesky doesn't run, after which a post starts on no other such account. */
const INDEPENDENT_SERVER_POST_BUDGET_MS = 10 * 60 * 1000;
const SLOW_SERVER_REASON =
  "The server that hosts this Bluesky account was too slow, so Peal didn't send the post to it.";

/** A login that ends within this time is renewed before the post goes out. */
const LOGIN_NEEDED_FOR_MS = 5 * 60 * 1000;
const LOGIN_NOT_RENEWED_REASON =
  "Peal couldn't renew this account's access because the network didn't answer. Schedule the post again.";

/** Networks that get the file itself from Peal, and not only its address. */
const FILE_UPLOAD_PLATFORMS: ReadonlySet<SocialPlatform> = new Set([
  "bluesky",
  "linkedin",
  "tiktok",
  "x",
  "youtube",
]);

/** How much memory each file of a target gets while it goes out. One of unknown size gets the most. */
const reservedMediaBytesOf = (target: ResolvedPublishTarget): ReadonlyMap<string, number> =>
  new Map(
    FILE_UPLOAD_PLATFORMS.has(target.platform)
      ? target.media.map(
          ({ byteSize = 0, url }) =>
            [url, byteSize > 0 ? byteSize : MAX_SOCIAL_MEDIA_BYTES] as const,
        )
      : [],
  );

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
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);

    const headers = yield* auth.internalSystemHeaders("post-dispatch-worker");

    let completedJobs = 0;
    let retriedJobs = 0;
    let publishedTargets = 0;
    let failedTargets = 0;
    let deduplicatedTargets = 0;
    /** What this run knows of the earlier turns of each job that was put back. */
    const earlierTurns = new Map<
      string,
      {
        readonly independentServerMs: number;
        readonly outcomes: ReadonlyMap<string, "failed" | "unconfirmed">;
      }
    >();

    const settleExpired = Effect.gen(function* () {
      const expiredJobs = yield* store
        .reapExpiredFinalAttemptJobs("publishPost", expiredLimit)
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
      store.claimDueJobs("publishPost", limit, DEFAULT_JOB_LEASE_MS, PUBLISH_JOB_SHARE).pipe(
        orElseWarnWorkerFailure({
          fallback: () => [],
          message: "Failed to claim due publishPost jobs",
          operation: "claim_due_jobs",
          worker: "post-dispatch",
        }),
      );

    /** Puts a job back for later, or ends it when it has no attempt left. */
    const retryOrFailJob = (job: ScheduledJobRecord, reason: string, warning: string) =>
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const canRetry = job.attempts < job.maxAttempts;
        yield* store
          .failJob(
            job.workspaceId,
            job.id,
            reason,
            canRetry ? nowMs + computePostDispatchBackoffMs(job.attempts) : null,
            job.attempts,
          )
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
          yield* retryOrFailJob(
            job,
            `Transient WorkspacePosts.get error: ${String(postsViewResult.failure)}`,
            "Failed to update failed publishPost job after view read error",
          );

          return Option.none();
        }

        const postsView = postsViewResult.success;
        if (postsView === null && parsed.targets === undefined) {
          yield* retryOrFailJob(
            job,
            "WorkspacePosts view unavailable for scheduled post",
            "Failed to reschedule publishPost job while view is unavailable",
          );

          return Option.none();
        }

        return Option.some(postsView?.posts[parsed.postId]);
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
          yield* store.completeJob(job.workspaceId, job.id, job.attempts).pipe(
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
          .failJob(
            job.workspaceId,
            job.id,
            `Skipped publish: post is ${isMovedLater ? "scheduled for later" : status}`,
            null,
            job.attempts,
          )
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
            .failJob(
              job.workspaceId,
              job.id,
              "Post projection not yet visible in WorkspacePosts",
              nowMs + backoffMs,
              job.attempts,
            )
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
          .failJob(
            job.workspaceId,
            job.id,
            "No publish targets available for post",
            null,
            job.attempts,
          )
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
              .failJob(job.workspaceId, job.id, "Malformed publishPost payload", null, job.attempts)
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
          // The list of posts can be a moment behind the turn that just ended.
          const earlier = earlierTurns.get(job.id);
          earlierTurns.delete(job.id);
          const settledTargetStatuses = new Map([
            ...extractSettledTargetStatuses(postSummary),
            ...(earlier?.outcomes ?? []),
          ]);
          // Starting a post makes its failed targets pending again, so one that failed since then did
          // so in an earlier turn of this job.
          const hasFailedEarlier = (targetId: string) =>
            settledTargetStatuses.get(targetId) === "failed" &&
            (postSummary?.status === "publishing" || earlier?.outcomes.has(targetId) === true);
          const isDone = (targetId: string) =>
            isSettledSkipStatus(settledTargetStatuses.get(targetId)) || hasFailedEarlier(targetId);
          if (yield* endSkippedJob(job, parsed, postSummary)) {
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

          const turnEndsMs = (yield* Clock.currentTimeMillis) + Duration.toMillis(PUBLISH_TURN);
          let isTurnOver = false;
          const endTurn = Effect.sync(() => {
            isTurnOver = true;
          });

          /** Time with at least one target of this post on a server Bluesky doesn't run. */
          const independentServers = {
            sinceMs: 0,
            spentMs: earlier?.independentServerMs ?? 0,
            targets: 0,
          };
          const timeOnIndependentServers = Effect.map(
            Clock.currentTimeMillis,
            (nowMs) =>
              independentServers.spentMs +
              (independentServers.targets > 0 ? nowMs - independentServers.sinceMs : 0),
          );
          const countIndependentTarget = (change: -1 | 1) =>
            Effect.gen(function* () {
              independentServers.spentMs = yield* timeOnIndependentServers;
              independentServers.sinceMs = yield* Clock.currentTimeMillis;
              independentServers.targets += change;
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
              const publishTarget = Effect.gen(function* () {
                const targetId = PostTargetId.make(target.targetId);
                const socialAccountId = SocialAccountId.make(target.socialAccountId);

                // Never silently drop missing, unsupported, or unreadable media and publish text-only.
                if (target.mediaValidationError !== undefined) {
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: target.mediaValidationError,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
                  return;
                }

                if (target.mediaLoadError !== undefined) {
                  if (job.attempts < job.maxAttempts) {
                    hadTransientError = true;
                    lastTransientReason = target.mediaLoadError;
                    return;
                  }

                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: target.mediaLoadError,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
                  return;
                }

                if (target.missingMediaIds !== undefined && target.missingMediaIds.length > 0) {
                  const reason =
                    target.missingMediaIds.length === 1
                      ? `Media asset not found: ${target.missingMediaIds[0]}`
                      : `Media assets not found: ${target.missingMediaIds.join(", ")}`;
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: reason,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
                  return;
                }

                const fingerprint = yield* computePublishFingerprint({
                  ...(target.firstComment !== undefined
                    ? { firstComment: target.firstComment }
                    : {}),
                  mediaUrls: target.media.map((m) => m.fingerprintUrl),
                  platform: target.platform,
                  socialAccountId: target.socialAccountId,
                  text: target.text,
                  ...(target.threadParts !== undefined ? { threadParts: target.threadParts } : {}),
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
                  if (job.attempts < job.maxAttempts) {
                    hadTransientError = true;
                    lastTransientReason = `Fingerprint dedupe check failed: ${dedupeResult.failure.reason}`;
                    return;
                  }

                  const reason = `Publish dedupe store unavailable after retries: ${dedupeResult.failure.reason}`;
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: reason,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });

                  return;
                }

                const dedupe = dedupeResult.success;

                if (dedupe.duplicate) {
                  deduplicatedTargets += 1;
                  if (dedupe.existingPostId !== parsed.postId) {
                    const reason =
                      "Skipped duplicate publish: identical content already published to this connection within the last 23 hours";
                    deferredFailures.push({
                      countInSummary: false,
                      failureReason: reason,
                      platform: target.platform,
                      postPreview: target.text,
                      status: "failed",
                      targetId,
                      targetIdRaw: target.targetId,
                      unconfirmed: false,
                    });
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
                      if (job.attempts < job.maxAttempts) {
                        hadTransientError = true;
                        lastTransientReason = `Confirmed publish recovery failed: ${recoverOutcome.reason}`;
                      } else {
                        leaveJobRunningForLeaseRecovery = true;
                      }
                    }
                  } else {
                    // Retry or reschedule of the same post after an ambiguous network_error where
                    // the fingerprint lock was retained: settle as "unconfirmed" rather than
                    // silently skipping and leaving the post permanently stuck in "publishing".
                    const reason =
                      "Previous publish attempt encountered an ambiguous network error; verify on platform before republishing";
                    deferredFailures.push({
                      countInSummary: true,
                      failureReason: reason,
                      platform: target.platform,
                      postPreview: target.text,
                      status: "unconfirmed",
                      targetId,
                      targetIdRaw: target.targetId,
                      unconfirmed: true,
                    });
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
                    yield* store.releaseFingerprint(fingerprint, parsed.postId).pipe(Effect.ignore);
                    const reason = `X cross-account dedupe check unavailable for ${target.targetId}: ${crossAccountDedupe.failure.reason}`;
                    if (job.attempts < job.maxAttempts) {
                      hadTransientError = true;
                      lastTransientReason = reason;
                    } else {
                      deferredFailures.push({
                        countInSummary: true,
                        failureReason: reason,
                        platform: target.platform,
                        postPreview: target.text,
                        status: "failed",
                        targetId,
                        targetIdRaw: target.targetId,
                        unconfirmed: false,
                      });
                    }
                    return;
                  }

                  if (
                    crossAccountDedupe.success.duplicate &&
                    crossAccountDedupe.success.existingTargetId !== target.socialAccountId
                  ) {
                    yield* store.releaseFingerprint(fingerprint, parsed.postId).pipe(Effect.ignore);
                    const reason =
                      "Blocked duplicate X post across multiple X accounts (X Automation Rules forbid posting identical content across accounts). Edit the copy for each X account.";
                    deferredFailures.push({
                      countInSummary: true,
                      failureReason: reason,
                      platform: target.platform,
                      postPreview: target.text,
                      status: "failed",
                      targetId,
                      targetIdRaw: target.targetId,
                      unconfirmed: false,
                    });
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

                const loadCredential = vault
                  .getSocialCredential(target.socialAccountId, {
                    platform: target.platform,
                    workspaceId: parsed.workspaceId,
                  })
                  .pipe(Effect.result);
                const firstCredResult = yield* loadCredential;
                const neededUntilMs = (yield* Clock.currentTimeMillis) + LOGIN_NEEDED_FOR_MS;
                const hasLapsed =
                  Result.isSuccess(firstCredResult) &&
                  firstCredResult.success.paused !== true &&
                  firstCredResult.success.expiresAtMs !== null &&
                  firstCredResult.success.expiresAtMs <= neededUntilMs;
                const renewal = hasLapsed
                  ? yield* renewSocialLogin({
                      accountRefId: target.socialAccountId,
                      headers,
                      neededForMs: LOGIN_NEEDED_FOR_MS,
                    })
                  : "notNeeded";
                const storedCredResult = hasLapsed ? yield* loadCredential : firstCredResult;

                if (Result.isFailure(storedCredResult)) {
                  const credError = storedCredResult.failure;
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
                    if (job.attempts < job.maxAttempts) {
                      hadTransientError = true;
                      lastTransientReason = `Transient credential store error: ${credError.reason}`;
                      return;
                    }

                    deferredFailures.push({
                      countInSummary: true,
                      failureReason: `Credential store temporarily unavailable: ${credError.reason}`,
                      platform: target.platform,
                      postPreview: target.text,
                      status: "failed",
                      targetId,
                      targetIdRaw: target.targetId,
                      unconfirmed: false,
                    });
                    return;
                  }

                  const reason = "Connection credentials missing — reconnect required";
                  yield* peal
                    .MarkNeedsReconnect(
                      new MarkNeedsReconnect({
                        reason: "OAuth credentials missing from encrypted vault",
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

                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: reason,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });

                  return;
                }

                const storedCred = storedCredResult.success;

                if (storedCred.paused === true) {
                  yield* releasePublishLocks(
                    "Failed to release publish fingerprint for a paused account",
                  );
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: PAUSED_ACCOUNT_REASON,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
                  return;
                }

                // The network couldn't be asked for a new token, which says nothing about the login.
                const credentialNowMs = yield* Clock.currentTimeMillis;
                if (
                  renewal === "unavailable" &&
                  storedCred.expiresAtMs !== null &&
                  storedCred.expiresAtMs <= credentialNowMs
                ) {
                  yield* releasePublishLocks(
                    "Failed to release publish fingerprint after a login couldn't be renewed",
                  );
                  if (job.attempts < job.maxAttempts) {
                    hadTransientError = true;
                    lastTransientReason = LOGIN_NOT_RENEWED_REASON;
                    return;
                  }
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: LOGIN_NOT_RENEWED_REASON,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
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
                  tokenBilledToServer: Option.match(maybeConfig, {
                    onNone: () => false,
                    onSome: (config) => isXTokenBilledToServer(config, storedCred.oauthClientId),
                  }),
                });
                if (xPrecheck.kind !== "allow") {
                  yield* releasePublishLocks(
                    "Failed to release publish fingerprint after X publish precheck block",
                  );
                  if (xPrecheck.kind === "transient" && job.attempts < job.maxAttempts) {
                    hadTransientError = true;
                    lastTransientReason = xPrecheck.reason;
                    return;
                  }
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: xPrecheck.reason,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
                  return;
                }

                const isOnIndependentServer = isIndependentBlueskyServer(
                  storedCred.credentials.serviceUrl,
                );
                if (
                  isOnIndependentServer &&
                  (yield* timeOnIndependentServers) > INDEPENDENT_SERVER_POST_BUDGET_MS
                ) {
                  yield* releasePublishLocks(
                    "Failed to release publish fingerprint after a slow account server",
                  );
                  deferredFailures.push({
                    countInSummary: true,
                    failureReason: SLOW_SERVER_REASON,
                    platform: target.platform,
                    postPreview: target.text,
                    status: "failed",
                    targetId,
                    targetIdRaw: target.targetId,
                    unconfirmed: false,
                  });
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

                if (shouldSkipFirstComment) {
                  yield* warnWorkerFailure({
                    entityId: target.targetId,
                    errorTag: "MissingFirstCommentScope",
                    message:
                      "First comment not posted. Reconnect this account to allow Peal to post comments.",
                    operation: "first_comment_scope_missing",
                    reason:
                      "First comment not posted. Reconnect this account to allow Peal to post comments.",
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
                      if (!isOverAllowance && job.attempts < job.maxAttempts) {
                        hadTransientError = true;
                        lastTransientReason = `X post usage could not be recorded: ${reason}`;
                        return;
                      }
                      deferredFailures.push({
                        countInSummary: true,
                        failureReason: isOverAllowance
                          ? X_ALLOWANCE_USED_PUBLISH_REASON
                          : X_BILLING_NOT_READY_PUBLISH_REASON,
                        platform: target.platform,
                        postPreview: target.text,
                        status: "failed",
                        targetId,
                        targetIdRaw: target.targetId,
                        unconfirmed: false,
                      });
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
                    media: target.media.map((m) => ({
                      ...(m.altText !== undefined ? { altText: m.altText } : {}),
                      byteSize: m.byteSize ?? 1,
                      ...(m.durationMs !== undefined ? { durationMs: m.durationMs } : {}),
                      mimeType: m.mimeType,
                      url: m.url,
                    })),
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
                  ? Effect.acquireUseRelease(
                      countIndependentTarget(1),
                      () => publish,
                      () => countIndependentTarget(-1),
                    )
                  : publish;

                if (Result.isSuccess(publishResult)) {
                  targetPublishPhase = "succeeded";
                  const outcome = publishResult.success;
                  publishedTargets += 1;
                  if (outcome.warnings.length > 0) {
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
                    .confirmPublishFingerprint(
                      parsed.workspaceId,
                      target.socialAccountId,
                      fingerprint,
                    )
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
                    workspaceId,
                  });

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
                    if (job.attempts < job.maxAttempts) {
                      hadTransientError = true;
                      lastTransientReason = `Failed to record published outcome: ${recordOutcome.reason}`;
                    } else {
                      leaveJobRunningForLeaseRecovery = true;
                    }
                  }

                  yield* releaseXPosts(Math.max(1, outcome.threadIds.length));

                  if (needsDelayedVerify) {
                    const nowMs = yield* Clock.currentTimeMillis;
                    const verifyPayload = yield* Schema.encodeEffect(LiveVerificationPayloadSchema)(
                      {
                        externalPostId: outcome.externalPostId,
                        platform: target.platform,
                        postId: parsed.postId,
                        socialAccountId: target.socialAccountId,
                        targetId: target.targetId,
                        targetOptions,
                        workspaceId: parsed.workspaceId,
                      },
                    ).pipe(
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
                const err = publishResult.failure;
                // Recorded on the post and emailed, so it must not carry a presigned address.
                const failureReason = redactMemberReason(err.reason);
                yield* warnWorkerFailure({
                  entityId: target.targetId,
                  errorTag: err.kind,
                  message: `Social adapter publish failed for ${target.platform}`,
                  operation: "adapter_publish",
                  reason: err.reason,
                  worker: "post-dispatch",
                  workspaceId: parsed.workspaceId,
                });

                // Release the 23h dedupe lock whenever the platform definitively rejected or rate-limited
                // the request (nothing was published), so retries succeed and users can fix & re-publish.
                // Keep the lock only on ambiguous `network_error` where the remote platform may have accepted it.
                if (err.kind !== "network_error") {
                  yield* releasePublishLocks(
                    "Failed to release publish fingerprint after adapter rejection",
                  );
                  yield* releaseXPosts(0);
                }

                if (err.kind === "auth_expired") {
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
                        message: "Failed to mark social account needsReconnect after auth_expired",
                        operation: "mark_needs_reconnect",
                        worker: "post-dispatch",
                        workspaceId: parsed.workspaceId,
                      }),
                    );
                }

                if (!isPermanentAdapterError(err.kind) && job.attempts < job.maxAttempts) {
                  hadTransientError = true;
                  lastTransientReason = failureReason;

                  return;
                }

                const unconfirmed = err.kind === "network_error";
                deferredFailures.push({
                  countInSummary: true,
                  failureReason,
                  platform: target.platform,
                  postPreview: target.text,
                  status: unconfirmed ? "unconfirmed" : "failed",
                  targetId,
                  targetIdRaw: target.targetId,
                  unconfirmed,
                });
              }).pipe(
                isolateWorkerItemDefect({
                  entityId: target.targetId,
                  fallback: () => {
                    if (targetPublishPhase === "succeeded") {
                      // Never settle a live published post as `failed`.
                      if (job.attempts < job.maxAttempts) {
                        hadTransientError = true;
                        lastTransientReason = "Unexpected defect after publish succeeded";
                      } else {
                        leaveJobRunningForLeaseRecovery = true;
                      }
                      return;
                    }

                    if (job.attempts < job.maxAttempts) {
                      hadTransientError = true;
                      lastTransientReason =
                        targetPublishPhase === "in_flight"
                          ? "Unexpected defect while publish was in flight"
                          : "Unexpected defect during publish target dispatch";
                      return;
                    }

                    const isAmbiguous = targetPublishPhase === "in_flight";
                    deferredFailures.push({
                      countInSummary: true,
                      failureReason: isAmbiguous
                        ? "Unexpected defect while publish was in flight; verify on platform before republishing"
                        : "Unexpected defect during publish target dispatch",
                      platform: target.platform,
                      postPreview: target.text,
                      status: isAmbiguous ? "unconfirmed" : "failed",
                      targetId: PostTargetId.make(target.targetId),
                      targetIdRaw: target.targetId,
                      unconfirmed: isAmbiguous,
                    });
                  },
                  message: `Unexpected defect while dispatching ${target.platform} publish target`,
                  operation: "dispatch_target",
                  worker: "post-dispatch",
                  workspaceId: parsed.workspaceId,
                }),
              );
              const mediaBytes = target.media.reduce(
                (sum, { url }) => sum + (reservedMediaBytes.get(url) ?? 0),
                0,
              );

              return Effect.flatMap(Clock.currentTimeMillis, (nowMs) => {
                if (nowMs >= turnEndsMs) {
                  return endTurn;
                }

                return mediaBytes === 0
                  ? publishTarget
                  : startWithin({
                      onLate: endTurn,
                      queue: mediaMemory.withShare(`publish:${holder}`, mediaBytes),
                      use: publishTarget,
                      wait: Duration.millis(turnEndsMs - nowMs),
                    });
              });
            },
            { concurrency: 4 },
          );

          const putBack = (failures: readonly DeferredTargetFailure[]) =>
            earlierTurns.set(job.id, {
              independentServerMs: independentServers.spentMs,
              outcomes: new Map([
                ...(earlier?.outcomes ?? []),
                ...failures.map(({ status, targetIdRaw }) => [targetIdRaw, status] as const),
              ]),
            });
          if (hadTransientError) {
            putBack([]);
            // Defer non-published target failure settlement while sibling targets still have
            // retries remaining so a retrying target finishing first cannot prematurely settle the
            // aggregate to `partialFailure` and drop a recovered sibling's `RecordTargetOutcome`.
            const nowMs = yield* Clock.currentTimeMillis;
            const backoffMs = computePostDispatchBackoffMs(job.attempts);
            yield* store
              .failJob(
                job.workspaceId,
                job.id,
                lastTransientReason,
                nowMs + backoffMs,
                job.attempts,
              )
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

            if (isTurnOver) {
              // The other accounts still wait, so nothing is settled yet.
              putBack(recordedFailures);
              const nowMs = yield* Clock.currentTimeMillis;
              yield* store
                .restartJob(job.workspaceId, job.id, TURN_OVER_REASON, nowMs, job.attempts)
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
            } else if (jobFailureReason !== null) {
              // Leave job in terminal `failed` status (not `completed`) so fixing and re-scheduling
              // the post can re-arm `publishJobId(workspaceId, postId)` instead of being silently ignored.
              yield* store
                .failJob(job.workspaceId, job.id, jobFailureReason, null, job.attempts)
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
              yield* store.completeJob(job.workspaceId, job.id, job.attempts).pipe(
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
        }).pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })));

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
          .pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })));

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
                  onFailure: (err) => new PublishDispatchFailed({ reason: err.reason }),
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
          .pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })));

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
              }).pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })));
            }),
          { concurrency: 4, discard: true },
        );

        return { queued: true };
      }),
      emitWorkspaceEvent: Effect.fn(function* (args) {
        return yield* enqueueWorkspaceWebhookEvent(args).pipe(
          Effect.provideService(OperationalStore, store),
          Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })),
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
        }).pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })));

        return { queued: true };
      }),
      enqueueScheduledPublish: Effect.fn(function* (args) {
        const runAtMs = DateTime.toEpochMillis(args.scheduledAt);
        const payloadJson = yield* Schema.encodeEffect(PublishJobPayloadSchema)({
          postId: args.postId,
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

        yield* enqueueJobOnce(store, publishJobId(args.workspaceId, args.postId), {
          fingerprint: args.eventIdentity ?? null,
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson,
          runAtMs,
          targetRef: args.postId,
          workspaceId: args.workspaceId,
        }).pipe(Effect.mapError((err) => new PublishDispatchFailed({ reason: err.reason })));

        return { queued: true };
      }),
    };
  }),
);
