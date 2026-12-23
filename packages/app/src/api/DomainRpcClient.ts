import type * as Api from "@alchemy.run/domain/Api";
import type { WorkspaceReviews } from "@peal/domain";
import {
  AcceptInvitation,
  ApproveAdChange,
  CancelPost,
  CancelSubscription,
  ChangeMemberRole,
  ChangeQueueSlots,
  ConfigureAdAccountWrites,
  ConfigureXGuardrail,
  CreatePost,
  DeleteMediaAsset,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  EraseWorkspace,
  InvitationId,
  InviteMember,
  MarkMediaReady,
  maxPostTitleLength,
  maxRpcCallsPerRequest,
  PealApi,
  ProposeAdChange,
  RegisterWebhookEndpoint,
  RejectAdChange,
  RemoveMember,
  RemovePaymentMethod,
  RenameWorkspace,
  ReserveMediaUpload,
  ReviewPost,
  RevokeConnectLink,
  RevokeInvitation,
  RevokeReviewBatch,
  RevokeWebhookEndpoint,
  RollbackAdChange,
  SchedulePost,
  ResumeSocialAccount,
  SetXAnalyticsOptIn,
  SubmitPostForReview,
  UpdatePost,
} from "@peal/domain";
import type { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  ConnectLinkId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { MediaType } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import type { XBillingMode } from "@peal/shared/Pricing";
import { effectiveMonthlyXUsage } from "@peal/shared/Pricing";
import type { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import type { SubscribableEventType } from "@peal/shared/WebhookEvents";
import { initialsOf } from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { derivePostTitle, mergeEnterpriseStateIntoWorkspace } from "../app/AppHelpers.ts";
import { formatMediaDimensions } from "../app/MediaProbe.ts";
import {
  dayOfWeekInZone,
  formatDateTimeInZone,
  parseClockHourMinute,
  resolveTimeZoneName,
  validateScheduleForPublish,
} from "../app/ScheduleTime.ts";
import type { PreservedPostPart, PreservedPostParts } from "../state/PreservedPostParts.ts";
import {
  collectPreservedPostParts,
  composerXVersion,
  overridePartsForTarget,
  rebuildTail,
} from "../state/PreservedPostParts.ts";
import type { ReviewContent } from "../state/ReviewContent.ts";
import { reviewMediaIds, toReviewPart, toReviewTarget } from "../state/ReviewContent.ts";
import type {
  ComposerTikTokOptions,
  ComposerYouTubeOptions,
  ConnectionHealth,
  PostStatus,
  SampleAdAccount,
  SampleAdCampaign,
  SampleChangeProposal,
  SampleConnection,
  SampleInvitation,
  SampleMediaAsset,
  SampleOrganicMetric,
  SamplePost,
  SampleReviewBatchSummary,
  SampleTeamMember,
  TargetFirstComment,
  SampleWorkspace,
  WorkspaceHydrationSection,
} from "../state/WorkspaceData.ts";
import { postLimitError, webhookUrlLimitError } from "./InputLimits.ts";
import type {
  BrowserSessionState,
  RemoteResult,
  WorkspaceMediaAssetRemote,
} from "./PealBackendClient.ts";
import {
  apiUrl,
  BrowserApiHttpLayer,
  defaultApiHeaders,
  fetchEnterpriseState,
  fetchMediaByIdRemote,
  fetchWorkspaceMediaRemote,
  getByoXAppRemote,
  isLiveBrowserSession,
} from "./PealBackendClient.ts";

let rpcIdCounter = 0;

const nextOpaqueId = (prefix: string): string => {
  rpcIdCounter += 1;
  const nowMs = Effect.runSync(Clock.currentTimeMillis);

  return `${prefix}_${String(nowMs)}_${String(rpcIdCounter)}`;
};

const generateClientWebhookSecret = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `whsec_${hex}`;
};

const makeBatchedRpcClientLayer = (url: string) =>
  PealApi.layerClient.pipe(
    Layer.provide(
      RpcClient.layerProtocolHttp({
        batch: { maxSize: maxRpcCallsPerRequest, window: "2 millis" },
        url,
      }),
    ),
    Layer.provide(RpcSerialization.layerNdjson),
    Layer.provide(BrowserApiHttpLayer),
  );

type PealRpcClientService = Layer.Success<ReturnType<typeof makeBatchedRpcClientLayer>>;

let cachedRpcRuntime: {
  readonly runtime: ManagedRuntime.ManagedRuntime<PealRpcClientService, never>;
  readonly url: string;
} | null = null;

const getSharedRpcRuntime = (): ManagedRuntime.ManagedRuntime<PealRpcClientService, never> => {
  const url = apiUrl("/rpc");
  if (cachedRpcRuntime !== null && cachedRpcRuntime.url === url) {
    return cachedRpcRuntime.runtime;
  }

  if (cachedRpcRuntime !== null) {
    void cachedRpcRuntime.runtime.dispose();
  }

  const runtime = ManagedRuntime.make(makeBatchedRpcClientLayer(url));
  cachedRpcRuntime = { runtime, url };

  return runtime;
};

const RpcRejectionSchema = Schema.Struct({
  _tag: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
});

const PostAlreadyExistsSchema = Schema.TaggedStruct("PostAlreadyExists", {});
const isRpcClientError = Schema.is(RpcClientError.RpcClientError);
const isPostAlreadyExists = Schema.is(PostAlreadyExistsSchema);

const NETWORK_RPC_ERROR =
  "Could not reach the Peal API server. Check your network connection and try again.";

interface ClassifiedRpcFailure {
  readonly error: string;
  readonly status: number;
}

const formatHttpTransportFailure = (
  httpErr: HttpClientError.HttpClientError,
): ClassifiedRpcFailure => {
  const status = httpErr.response?.status;
  if (status !== undefined) {
    if (status === 401) {
      return { error: "Your session has expired. Please sign in again.", status };
    }
    if (status === 403) {
      return { error: "You do not have permission to perform this action.", status };
    }
    if (status >= 500) {
      return {
        error: `Peal API server returned HTTP ${String(status)}. Please try again.`,
        status,
      };
    }

    return { error: `Request failed with HTTP ${String(status)}.`, status };
  }

  return { error: NETWORK_RPC_ERROR, status: 0 };
};

const classifyRpcFailure = <E>(err: E): ClassifiedRpcFailure => {
  if (isRpcClientError(err)) {
    if (HttpClientError.isHttpClientError(err.reason)) {
      return formatHttpTransportFailure(err.reason);
    }

    return { error: NETWORK_RPC_ERROR, status: 0 };
  }

  if (HttpClientError.isHttpClientError(err)) {
    return formatHttpTransportFailure(err);
  }

  const parsed = Schema.decodeUnknownOption(RpcRejectionSchema)(err);
  const tag = Option.isSome(parsed) ? parsed.value._tag?.trim() : undefined;

  return {
    error: formatRpcError(parsed),
    status: statusForRpcTag(tag),
  };
};

const AD_REJECTION_MESSAGES = new Map(
  Object.entries({
    AdAccountCurrencyUnknown: "Reconnect this ad account so Peal can read its currency.",
    AdAccountNotApprovedForWrites: "Approved writes are off for this ad account.",
    AdBudgetChangeLimitExceeded:
      "This moves the daily budget further than the ad account allows in 24 hours.",
    AdBudgetUnverified:
      "Peal hasn't been able to read this campaign's current budget. Try again in a minute, or propose the change again.",
    AdCampaignCreationLimitReached:
      "This ad account already created as many campaigns as it may in 24 hours.",
    AdChangeAmountMismatch:
      "The daily budget you approved isn't the one this change sets. Refresh the page and check it again.",
    AdRunningBudgetsUnread:
      "Peal hasn't read the campaigns that already run in this ad account. Try again after the next sync, within 30 minutes. If it stays, reconnect the account.",
    AdSpendCeilingExceeded: "This goes past the ad account's daily cap or monthly ceiling.",
  }),
);

const formatRpcError = (parsed: Option.Option<typeof RpcRejectionSchema.Type>): string => {
  if (Option.isSome(parsed)) {
    if (parsed.value.reason !== undefined && parsed.value.reason.trim().length > 0) {
      return parsed.value.reason.trim();
    }

    if (parsed.value.message !== undefined && parsed.value.message.trim().length > 0) {
      return parsed.value.message.trim();
    }

    const tag = parsed.value._tag?.trim() ?? "";
    if (tag.length > 0) {
      return AD_REJECTION_MESSAGES.get(tag) ?? tag;
    }
  }

  return "Action was rejected by the server.";
};

const statusForRpcTag = (tag: string | undefined): number => {
  if (tag === undefined) {
    return 400;
  }

  if (tag === "NotSignedIn" || tag === "Unauthorized") {
    return 401;
  }

  if (tag === "Forbidden" || tag === "HumanSessionRequired") {
    return 403;
  }

  if (tag === "NotFound" || tag.endsWith("NotFound")) {
    return 404;
  }

  if (
    tag === "Conflict" ||
    tag === "PostContentChanged" ||
    tag === "WorkspaceNotActive" ||
    tag.endsWith("AlreadyExists")
  ) {
    return 409;
  }

  if (tag.startsWith("RateLimit")) {
    return 429;
  }

  return 400;
};

const rejectedInput = (error: string): RemoteResult<never> => ({ error, ok: false, status: 400 });

const runRpc = <A, E>(
  effect: Effect.Effect<A, E, PealRpcClientService>,
): Promise<RemoteResult<A>> => {
  if (!isLiveBrowserSession()) {
    return Promise.resolve({
      error: "Offline non-browser environment",
      ok: false,
      status: 0,
    });
  }

  const program = effect.pipe(
    Effect.map((data) => ({ data, ok: true as const })),
    Effect.catch((err) => {
      const classified = classifyRpcFailure(err);

      return Effect.succeed({
        error: classified.error,
        ok: false as const,
        status: classified.status,
      });
    }),
    // A command constructor throws on input its schema refuses. A command that dies closes the
    // whole app, so the person gets an error to read instead.
    Effect.catchDefect(() =>
      Effect.succeed(
        rejectedInput("Something went wrong. Check what you entered, then try again."),
      ),
    ),
  );

  return getSharedRpcRuntime().runPromise(program);
};

const runWorkspaceRpc = <A, E>(
  workspaceId: string,
  operation: (
    client: Api.ClientOf<typeof PealApi>,
    wsId: WorkspaceId,
    headers: ReturnType<typeof defaultApiHeaders>,
  ) => Effect.Effect<A, E>,
): Promise<RemoteResult<A>> => {
  const headers = defaultApiHeaders(workspaceId);
  const wsId = WorkspaceId.make(workspaceId);

  return runRpc(
    Effect.gen(function* () {
      const client = yield* PealApi.Client;
      const result = yield* operation(client, wsId, headers);

      return result;
    }),
  );
};

/**
 * Sends a command again when the server could not finish it, for changes to who has access. Such a
 * change can be saved while the old access is still open, and what it closes is then gone from the
 * list a person would close it from. Every attempt carries the same `commandId`, so a repeat
 * finishes the first one and cannot undo what someone else did in between.
 */
const sendUntilFinished = <A, E>(
  send: (commandId: string) => Effect.Effect<A, E>,
  commandId = nextOpaqueId("cmd"),
): Effect.Effect<void, E> =>
  send(commandId).pipe(
    Effect.retry({
      schedule: Schedule.exponential("500 millis"),
      times: 4,
      while: (err) => {
        const { status } = classifyRpcFailure(err);

        return status === 0 || status >= 500;
      },
    }),
    Effect.asVoid,
  );

const normalizePostStatus = (raw: string): PostStatus => {
  if (
    raw === "draft" ||
    raw === "inReview" ||
    raw === "approved" ||
    raw === "scheduled" ||
    raw === "published" ||
    raw === "failed"
  ) {
    return raw;
  }

  if (raw === "publishing") {
    return "scheduled";
  }

  if (raw === "partialFailure" || raw === "unconfirmed") {
    return "failed";
  }

  return "draft";
};

const mapConnectionHealth = (status: string): ConnectionHealth => {
  if (status === "expiringSoon") {
    return "expiringSoon";
  }

  if (status === "needsReconnect" || status === "disconnected") {
    return "reconnectRequired";
  }

  return "connected";
};

type DomainPostSummaryEntry = {
  readonly parts?: ReadonlyArray<{
    readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
    readonly mediaIds: readonly string[];
    readonly text: string;
  }>;
  readonly previewText: string;
  readonly revision?: number;
  readonly scheduledAt: DateTime.Utc | null;
  readonly status: string;
  readonly targets?: ReadonlyArray<{
    readonly firstComment?: string;
    readonly options?: {
      readonly brandContent?: boolean;
      readonly brandOrganic?: boolean;
      readonly commercialContent?: boolean;
      readonly deliveryMode?: string;
      readonly disableComment?: boolean;
      readonly disableDuet?: boolean;
      readonly disableStitch?: boolean;
      readonly format?: string;
      readonly madeForKids?: boolean;
      readonly platform: string;
      readonly privacy?: string;
      readonly privacyLevel?: string;
      readonly title?: string;
    } & object;
    readonly overrideParts?: ReadonlyArray<{
      readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
      readonly mediaIds: readonly string[];
      readonly text: string;
    }>;
    readonly platform: SamplePost["platforms"][number];
    readonly socialAccountId?: string;
    readonly status?: string;
    readonly targetId?: string;
  }>;
  readonly title?: string;
};

type DomainPostsViewRecord = Readonly<Record<string, DomainPostSummaryEntry>>;

const resolveInstagramFormat = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): SamplePost["instagramFormat"] => {
  const igTarget = targets.find((target) => target.platform === "instagram");
  if (igTarget?.options?.platform === "instagram") {
    if (igTarget.options.format === "story") {
      return "story";
    }
    if (existing?.instagramFormat !== "reel") {
      return "feed";
    }
  }
  return existing?.instagramFormat ?? "feed";
};

const resolveTiktokDeliveryMode = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): SamplePost["tiktokMode"] => {
  const tiktokTarget = targets.find((target) => target.platform === "tiktok");
  if (
    tiktokTarget?.options?.platform === "tiktok" &&
    tiktokTarget.options.deliveryMode === "draftInbox"
  ) {
    return "draftInbox";
  }
  return existing?.tiktokMode ?? "directPost";
};

const resolveTiktokOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): ComposerTikTokOptions | undefined => {
  const opts = targets.find((target) => target.platform === "tiktok")?.options;
  if (opts?.platform !== "tiktok") {
    return existing?.tiktokOptions;
  }

  const rawPrivacy = opts.privacyLevel;
  const privacyLevel =
    rawPrivacy === "PUBLIC_TO_EVERYONE" ||
    rawPrivacy === "MUTUAL_FOLLOW_FRIENDS" ||
    rawPrivacy === "FOLLOWER_OF_CREATOR" ||
    rawPrivacy === "SELF_ONLY"
      ? rawPrivacy
      : existing?.tiktokOptions?.privacyLevel;

  const resolved: ComposerTikTokOptions = {
    ...(opts.disableComment !== undefined ? { allowComment: !opts.disableComment } : {}),
    ...(opts.disableDuet !== undefined ? { allowDuet: !opts.disableDuet } : {}),
    ...(opts.disableStitch !== undefined ? { allowStitch: !opts.disableStitch } : {}),
    ...(opts.brandContent !== undefined ? { brandContent: opts.brandContent } : {}),
    ...(opts.brandOrganic !== undefined ? { brandOrganic: opts.brandOrganic } : {}),
    ...(opts.commercialContent !== undefined ? { commercialContent: opts.commercialContent } : {}),
    ...(privacyLevel !== undefined ? { privacyLevel } : {}),
  };

  return Object.keys(resolved).length > 0 ? resolved : existing?.tiktokOptions;
};

const resolveYoutubeOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): ComposerYouTubeOptions | undefined => {
  const opts = targets.find((target) => target.platform === "youtube")?.options;
  if (opts?.platform !== "youtube") {
    return existing?.youtubeOptions;
  }

  const privacy =
    opts.privacy === "public" || opts.privacy === "unlisted" || opts.privacy === "private"
      ? opts.privacy
      : existing?.youtubeOptions?.privacy;

  const resolved: ComposerYouTubeOptions = {
    ...(opts.madeForKids !== undefined ? { madeForKids: opts.madeForKids } : {}),
    ...(privacy !== undefined ? { privacy } : {}),
  };

  return Object.keys(resolved).length > 0 ? resolved : existing?.youtubeOptions;
};

const resolveOptionalPostPlatformOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
) => {
  const tiktokOptions = resolveTiktokOptions(targets, existing);
  const youtubeOptions = resolveYoutubeOptions(targets, existing);

  return {
    ...(tiktokOptions !== undefined ? { tiktokOptions } : {}),
    ...(youtubeOptions !== undefined ? { youtubeOptions } : {}),
  };
};

const resolveXOverrides = (
  parts: NonNullable<DomainPostSummaryEntry["parts"]>,
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
) => {
  const xOverrideParts = composerXVersion({ parts, targets }) ?? [];
  const xOverrideText = xOverrideParts[0]?.text ?? existing?.xOverrideText ?? "";
  // X publishes only its own parts, so a one-part X version of a thread has no self-reply.
  const droppedSelfReply = xOverrideParts.length === 1 && parts.length > 1 ? "" : undefined;
  const xThreadFollowUpOverride =
    xOverrideParts[1]?.text ?? droppedSelfReply ?? existing?.xThreadFollowUpOverride;
  return { xOverrideText, xThreadFollowUpOverride };
};

const resolvePostCopy = (summary: DomainPostSummaryEntry, existing: SamplePost | undefined) => {
  const parts = summary.parts ?? [];
  const firstPart = parts[0];
  const followPart = parts[1];
  const text = firstPart?.text ?? summary.previewText;
  const serverTitle = summary.title?.trim() ?? "";
  const hasServerTitle = serverTitle.length > 0;
  const title = hasServerTitle ? serverTitle : derivePostTitle(text);
  const titleDerived = !hasServerTitle;
  const titleSynced = summary.title !== undefined;
  const mediaIds = firstPart !== undefined ? [...firstPart.mediaIds] : (existing?.mediaIds ?? []);
  const threadFollowUp = followPart?.text ?? existing?.threadFollowUp ?? "";
  return { mediaIds, text, threadFollowUp, title, titleDerived, titleSynced };
};

const resolvePostSchedule = (
  summary: DomainPostSummaryEntry,
  existing: SamplePost | undefined,
  idx: number,
  status: PostStatus,
  timeZone: string,
) => {
  if (summary.scheduledAt !== null) {
    return {
      dayOfWeek: dayOfWeekInZone(summary.scheduledAt, timeZone),
      scheduledAt: DateTime.formatIso(summary.scheduledAt),
      scheduledAtLabel: formatDateTimeInZone(summary.scheduledAt, timeZone),
      sortOrder: DateTime.toEpochMillis(summary.scheduledAt),
    };
  }

  return {
    dayOfWeek: existing?.dayOfWeek ?? "Mon",
    scheduledAt: null,
    scheduledAtLabel: status === "approved" ? "Not scheduled" : "Draft",
    sortOrder: existing?.sortOrder ?? idx + 1,
  };
};

const collectTargetFirstComments = (
  summaryTargets: DomainPostSummaryEntry["targets"],
  existing: SamplePost | undefined,
): SamplePost["targetFirstComments"] => {
  if (summaryTargets === undefined) {
    return existing?.targetFirstComments;
  }

  const collected = summaryTargets.flatMap((target) => {
    const trimmed = target.firstComment?.trim() ?? "";
    return trimmed.length > 0
      ? [
          {
            firstComment: trimmed,
            platform: target.platform,
            socialAccountId: target.socialAccountId?.trim() ?? "",
          },
        ]
      : [];
  });

  return collected.length > 0 ? collected : undefined;
};

const resolveFirstComment = (
  summaryTargets: DomainPostSummaryEntry["targets"],
  targetFirstComments: SamplePost["targetFirstComments"],
  existing: SamplePost | undefined,
): string => {
  if (summaryTargets !== undefined && summaryTargets.length > 0) {
    return targetFirstComments?.[0]?.firstComment ?? "";
  }

  return existing?.firstComment ?? "";
};

const collectTargetIdByKey = (
  summaryTargets: DomainPostSummaryEntry["targets"],
  existing: SamplePost | undefined,
): Readonly<Record<string, string>> | undefined => {
  if (summaryTargets === undefined) {
    return existing?.targetIdByKey;
  }

  const mapped: Record<string, string> = {};
  for (const target of summaryTargets) {
    const targetId = target.targetId?.trim();
    if (targetId === undefined || targetId.length === 0) {
      continue;
    }

    const socialAccountId = target.socialAccountId?.trim();
    if (socialAccountId !== undefined && socialAccountId.length > 0) {
      mapped[`${target.platform}:${socialAccountId}`] = targetId;
    } else {
      mapped[target.platform] = targetId;
    }
  }

  return Object.keys(mapped).length > 0 ? mapped : undefined;
};

const collectAltTextMapFromParts = (
  parts:
    | ReadonlyArray<{ readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined }>
    | undefined,
  into: Record<string, string>,
): void => {
  if (parts === undefined) {
    return;
  }

  for (const part of parts) {
    if (part.altTextByMediaId === undefined) {
      continue;
    }

    for (const [mediaId, altText] of Object.entries(part.altTextByMediaId)) {
      const trimmed = altText.trim();
      if (trimmed.length > 0 && into[mediaId] === undefined) {
        into[mediaId] = trimmed;
      }
    }
  }
};

const resolvePostAltTextByMediaId = (
  summary: DomainPostSummaryEntry,
  existing: SamplePost | undefined,
): Readonly<Record<string, string>> | undefined => {
  const merged: Record<string, string> = {};
  collectAltTextMapFromParts(summary.parts, merged);
  for (const target of summary.targets ?? []) {
    collectAltTextMapFromParts(target.overrideParts, merged);
  }

  if (summary.parts !== undefined || summary.targets !== undefined) {
    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  return Object.keys(merged).length > 0 ? merged : existing?.altTextByMediaId;
};

const fallbackFailureReasonForStatus = (status: string): string | null => {
  if (status === "partialFailure") {
    return "Publishing failed on one or more target platforms.";
  }

  if (status === "unconfirmed") {
    return "Delivery could not be confirmed by the target platform. Check the platform before reposting to avoid duplicates.";
  }

  return null;
};

const optionalPostSyncFlags = (
  summary: DomainPostSummaryEntry,
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  altTextByMediaId: Readonly<Record<string, string>> | undefined,
  targetFirstComments: SamplePost["targetFirstComments"],
  targetIdByKey: Readonly<Record<string, string>> | undefined,
  xThreadFollowUpOverride: string | undefined,
) => ({
  ...(altTextByMediaId !== undefined ? { altTextByMediaId } : {}),
  ...(summary.targets !== undefined && targets.length > 0 ? { firstCommentSynced: true } : {}),
  ...(summary.parts !== undefined ? { partsSynced: true } : {}),
  ...(targetFirstComments !== undefined ? { targetFirstComments } : {}),
  ...(targetIdByKey !== undefined ? { targetIdByKey } : {}),
  ...(xThreadFollowUpOverride !== undefined ? { xThreadFollowUpOverride } : {}),
});

/** The server's copy of a post, when the view holds all of it (posts saved by old versions don't). */
const reviewContentOf = (summary: DomainPostSummaryEntry): ReviewContent | undefined =>
  summary.parts !== undefined && summary.targets !== undefined
    ? {
        parts: summary.parts.map(toReviewPart),
        revision: summary.revision ?? 0,
        targets: summary.targets.map(toReviewTarget),
      }
    : undefined;

const mapDomainPostEntry = (
  id: string,
  summary: DomainPostSummaryEntry,
  idx: number,
  existing: SamplePost | undefined,
  timeZone: string,
): SamplePost => {
  const targets = summary.targets ?? [];
  const platforms = Array.from(new Set(targets.map((target) => target.platform)));
  const status = normalizePostStatus(summary.status);
  const copy = resolvePostCopy(summary, existing);
  const schedule = resolvePostSchedule(summary, existing, idx, status, timeZone);
  const xOverrides = resolveXOverrides(summary.parts ?? [], targets, existing);
  const altTextByMediaId = resolvePostAltTextByMediaId(summary, existing);
  const targetFirstComments = collectTargetFirstComments(summary.targets, existing);
  const targetIdByKey = collectTargetIdByKey(summary.targets, existing);
  const preservedParts =
    summary.parts !== undefined
      ? collectPreservedPostParts({ parts: summary.parts, targets })
      : existing?.preservedParts;
  const reviewContent = reviewContentOf(summary);

  return {
    ...(reviewContent !== undefined ? { reviewContent } : {}),
    ...(preservedParts !== undefined ? { preservedParts } : {}),
    ...optionalPostSyncFlags(
      summary,
      targets,
      altTextByMediaId,
      targetFirstComments,
      targetIdByKey,
      xOverrides.xThreadFollowUpOverride,
    ),
    ...resolveOptionalPostPlatformOptions(targets, existing),
    canRetry: summary.status !== "unconfirmed",
    dayOfWeek: schedule.dayOfWeek,
    draftPreservedOnFailure: existing?.draftPreservedOnFailure ?? true,
    failureReason: existing?.failureReason ?? fallbackFailureReasonForStatus(summary.status),
    firstComment: resolveFirstComment(summary.targets, targetFirstComments, existing),
    id,
    instagramFormat: resolveInstagramFormat(targets, existing),
    linkedAdCampaignId: existing?.linkedAdCampaignId ?? null,
    liveVerified: summary.status === "published" || existing?.liveVerified === true,
    liveVerifiedNote: existing?.liveVerifiedNote ?? null,
    mediaIds: copy.mediaIds,
    platforms: platforms.length > 0 ? platforms : (existing?.platforms ?? []),
    scheduledAt: schedule.scheduledAt,
    scheduledAtLabel: schedule.scheduledAtLabel,
    sortOrder: schedule.sortOrder,
    status,
    text: copy.text,
    threadFollowUp: copy.threadFollowUp,
    tiktokMode: resolveTiktokDeliveryMode(targets, existing),
    title: copy.title,
    titleDerived: copy.titleDerived,
    titleSynced: copy.titleSynced,
    xOverrideText: xOverrides.xOverrideText,
  };
};

export const mapDomainPostsViewToSamplePosts = (
  postsById: DomainPostsViewRecord,
  existingPosts: readonly SamplePost[] = [],
  timeZone = "UTC",
): SamplePost[] => {
  const existingPostsById = new Map(existingPosts.map((post) => [post.id, post]));

  return Object.entries(postsById)
    .filter(([, summary]) => summary.status !== "cancelled")
    .map(([id, summary], idx) =>
      mapDomainPostEntry(id, summary, idx, existingPostsById.get(id), timeZone),
    );
};

interface LiveWorkspaceHydrationResult {
  readonly error: string | null;
  readonly failedSections: readonly WorkspaceHydrationSection[];
  readonly loadedSections: readonly WorkspaceHydrationSection[];
  readonly workspace: SampleWorkspace;
}

type CapturedViewRead<A> =
  | { readonly data: A; readonly ok: true }
  | { readonly error: string; readonly ok: false };

const captureViewRead = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<CapturedViewRead<A>, never, R> =>
  effect.pipe(
    Effect.map((data): CapturedViewRead<A> => ({ data, ok: true })),
    Effect.catch((err) =>
      Effect.succeed<CapturedViewRead<A>>({
        error: classifyRpcFailure(err).error,
        ok: false,
      }),
    ),
  );

type ViewSuccessOf<E> =
  E extends Effect.Effect<infer A, infer _Err, infer _Env> ? NonNullable<A> : never;

type MembersViewData = ViewSuccessOf<
  ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceMembers"]["get"]>
>;
type ConnectionsViewData = ViewSuccessOf<
  ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceConnections"]["get"]>
>;
type AdsViewData = ViewSuccessOf<ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceAds"]["get"]>>;
type AnalyticsViewData = ViewSuccessOf<
  ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceAnalytics"]["get"]>
>;
type EntitlementsViewData = ViewSuccessOf<
  ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceEntitlements"]["get"]>
>;
type QueueSlotsViewData = ViewSuccessOf<
  ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceQueueSlots"]["get"]>
>;
type WebhooksViewData = ViewSuccessOf<
  ReturnType<Api.ClientOf<typeof PealApi>["WorkspaceWebhooks"]["get"]>
>;

const mapDomainMemberEntry = (
  userId: string,
  role: SampleTeamMember["role"],
  known: { readonly email: string; readonly name: string } | undefined,
  mfaEnabled: boolean,
  sessionUser: BrowserSessionState["user"],
): SampleTeamMember => {
  if (sessionUser !== null && sessionUser.id === userId) {
    return {
      email: sessionUser.email,
      id: userId,
      mfaEnabled: sessionUser.twoFactorEnabled,
      name: sessionUser.name,
      role,
    };
  }

  return {
    email: known?.email ?? "",
    id: userId,
    mfaEnabled,
    name: known?.name ?? userId,
    role,
  };
};

const applyMembersViewData = (
  workspace: SampleWorkspace,
  baseWorkspace: SampleWorkspace,
  sessionUser: BrowserSessionState["user"],
  membersData: MembersViewData,
  profiles: EnterpriseStateValue["members"],
): SampleWorkspace => {
  const existingById = new Map(baseWorkspace.members.map((item) => [item.id, item]));
  const profileById = new Map(profiles?.map((item) => [item.id, item]));
  const members: SampleTeamMember[] = Object.entries(membersData.members).map(([userId, role]) =>
    mapDomainMemberEntry(
      userId,
      role,
      profileById.get(userId) ?? existingById.get(userId),
      existingById.get(userId)?.mfaEnabled ?? false,
      sessionUser,
    ),
  );
  const invitations: SampleInvitation[] = Object.entries(membersData.invitations).map(
    ([inviteId, inv]) => ({
      email: inv.email,
      id: inviteId,
      role: inv.role,
      sentAt: "Pending",
    }),
  );
  const hydratedName = membersData.name ?? workspace.name;

  return {
    ...workspace,
    invitations,
    logoInitials: initialsOf(hydratedName) || workspace.logoInitials,
    members,
    name: hydratedName,
    slug: membersData.slug ?? workspace.slug,
    timezone: membersData.timeZone ?? workspace.timezone,
  };
};

const applyConnectionsViewData = (
  workspace: SampleWorkspace,
  nowMs: number,
  connectionsData: ConnectionsViewData,
): SampleWorkspace => {
  const connections: SampleConnection[] = Object.entries(connectionsData.connections).map(
    ([id, conn]) => {
      const expiresInDays =
        conn.tokenExpiresAt !== null
          ? Math.max(
              0,
              Math.round((DateTime.toEpochMillis(conn.tokenExpiresAt) - nowMs) / 86_400_000),
            )
          : null;

      return {
        expiresInDays,
        handle: conn.handle,
        health: mapConnectionHealth(conn.status),
        id,
        ...(conn.loginKind !== undefined ? { loginKind: conn.loginKind } : {}),
        name: conn.displayName,
        paused: conn.paused === true,
        platform: conn.platform,
        xAnalyticsOptIn: conn.xAnalyticsOptIn,
      };
    },
  );
  const connectLinks = Object.entries(connectionsData.connectLinks).map(([id, link]) => ({
    expiresAtLabel: formatDateTimeInZone(link.expiresAt, workspace.timezone),
    id,
    label: link.label,
    maxUses: link.maxUses,
    uses: link.uses,
  }));

  return { ...workspace, connectLinks, connections };
};

type DomainProposalEntry = AdsViewData["proposals"][string];

/** Names the proposer the server recorded. Never falls back to the person looking at the page. */
const resolveProposalActor = (
  prop: DomainProposalEntry,
  workspace: SampleWorkspace,
): Pick<SampleChangeProposal, "proposedByKind" | "proposedByLabel"> => {
  if (prop.proposedByKind === undefined) {
    return { proposedByKind: null, proposedByLabel: "an unknown proposer" };
  }

  if (prop.proposedByKind === "agent") {
    const credentialId = prop.proposedByCredentialId;
    const apiKey = workspace.apiKeys.find((key) => key.id === credentialId);
    const credential =
      apiKey !== undefined ? `API key "${apiKey.name}"` : (credentialId ?? "unknown credential");

    return { proposedByKind: "agent", proposedByLabel: `an agent (${credential})` };
  }

  const member = workspace.members.find((item) => item.id === prop.proposedByUserId);

  return {
    proposedByKind: "member",
    proposedByLabel: member?.name ?? prop.proposedByUserId ?? "an unknown team member",
  };
};

const resolveExistingProposalLinks = (existing: SampleChangeProposal | undefined) =>
  existing === undefined
    ? { campaignId: null, linkedPostId: null, verificationNote: null }
    : {
        campaignId: existing.campaignId,
        linkedPostId: existing.linkedPostId,
        verificationNote: existing.verificationNote,
      };

const resolveProposalOptionalFields = (
  id: string,
  prop: DomainProposalEntry,
  existing: SampleChangeProposal | undefined,
) => {
  const links = resolveExistingProposalLinks(existing);
  return {
    campaignId: links.campaignId,
    ...(prop.currentDailyBudgetCents !== undefined
      ? { currentDailyBudgetCents: prop.currentDailyBudgetCents }
      : {}),
    estimatedDailySpendDeltaCents: prop.estimatedDailySpendDeltaCents ?? 0,
    linkedPostId: links.linkedPostId,
    proposedDailyBudgetCents: prop.proposedDailyBudgetCents ?? 0,
    targetRef: prop.targetRef ?? id,
    verificationNote: prop.liveVerifiedValue ?? links.verificationNote,
  };
};

const mapDomainProposalEntry = (
  id: string,
  prop: DomainProposalEntry,
  existing: SampleChangeProposal | undefined,
  workspace: SampleWorkspace,
): SampleChangeProposal => ({
  ...resolveProposalActor(prop, workspace),
  ...resolveProposalOptionalFields(id, prop, existing),
  adAccountId: prop.adAccountId,
  currentValue: prop.currentValue,
  field: prop.field,
  id,
  kind: prop.kind,
  network: prop.network,
  proposedValue: prop.proposedValue,
  rationale: prop.rationale,
  status: prop.status,
});

export const applyAdsViewData = (
  workspace: SampleWorkspace,
  baseWorkspace: SampleWorkspace,
  adsData: AdsViewData,
): SampleWorkspace => {
  const adAccounts: SampleAdAccount[] = Object.entries(adsData.accounts)
    .filter(([, account]) => account.status !== "disconnected")
    .map(([id, account]) => ({
      currency: account.currency ?? null,
      currentMonthSpendCents: account.currentMonthSpendCents,
      dailyBudgetCapCents: account.ceiling.dailyBudgetCapCents,
      id,
      ...(account.changeLimits !== undefined
        ? { max24hBudgetDeltaPct: account.changeLimits.max24hBudgetDeltaPct }
        : {}),
      monthlySpendCeilingCents: account.ceiling.monthlySpendCeilingCents,
      name: account.displayName,
      network: account.network,
      status: account.status,
    }));
  const existingPropsById = new Map(baseWorkspace.changeProposals.map((prop) => [prop.id, prop]));
  const changeProposals: SampleChangeProposal[] = Object.entries(adsData.proposals).map(
    ([id, prop]) => mapDomainProposalEntry(id, prop, existingPropsById.get(id), workspace),
  );

  return { ...workspace, adAccounts, changeProposals };
};

const applyAnalyticsViewData = (
  workspace: SampleWorkspace,
  analyticsData: AnalyticsViewData,
): SampleWorkspace => {
  const postTitleById = new Map(workspace.posts.map((post) => [post.id, post.title]));
  const organicMetrics: SampleOrganicMetric[] = Object.entries(analyticsData.organicPosts).map(
    ([id, row]) => {
      const lookupId = row.postId ?? id;

      return {
        comments: row.comments,
        impressions: row.impressions,
        likes: row.likes,
        origin: row.source,
        platform: row.platform,
        postId: lookupId,
        postTitle: postTitleById.get(lookupId) ?? lookupId,
        publishedDate: "Synced",
        shares: row.shares,
        views: row.views,
      };
    },
  );
  const adCampaigns: SampleAdCampaign[] = Object.values(analyticsData.paidCampaigns).map((row) => ({
    adAccountId: row.adAccountId,
    attributionWindow: row.attributionWindow,
    clicks: row.clicks,
    conversionAction: row.conversionAction,
    conversions: row.conversions,
    currency: row.currency,
    dailyBudgetCents: null,
    id: row.campaignId,
    impressions: row.impressions,
    linkedPostId: row.linkedPostId,
    name: row.campaignId,
    network: row.network,
    spendCents: row.spendCents,
    status: null,
  }));

  return {
    ...workspace,
    adCampaigns,
    organicMetrics,
  };
};

export const applyEntitlementsViewData = (
  workspace: SampleWorkspace,
  data: Pick<
    EntitlementsViewData,
    | "billingEnabled"
    | "byoXAppConfigured"
    | "cancelAtPeriodEnd"
    | "hasPaymentMethod"
    | "tier"
    | "usageMonth"
    | "xBillingMode"
    | "xMonthSpendCents"
    | "xMonthlyCapCents"
    | "xStandardPostsUsed"
  >,
  nowMs: number = Effect.runSync(Clock.currentTimeMillis),
): SampleWorkspace => {
  const effectiveUsage = effectiveMonthlyXUsage(data, nowMs);

  return {
    ...workspace,
    billingCancelled: data.cancelAtPeriodEnd,
    byoXAppConfigured: data.byoXAppConfigured ?? workspace.byoXAppConfigured,
    cardOnFile: data.hasPaymentMethod ? (workspace.cardOnFile ?? "Card on file") : null,
    planTier: data.billingEnabled ? data.tier : "selfHosted",
    xBillingMode: data.xBillingMode,
    xMonthlyCapCents: data.xMonthlyCapCents,
    xPostsUsedThisMonth: effectiveUsage.xStandardPostsUsed,
  };
};

const pad2 = (value: number): string => String(value).padStart(2, "0");

const applyQueueSlotsViewData = (
  workspace: SampleWorkspace,
  data: QueueSlotsViewData | null,
): SampleWorkspace => ({
  ...workspace,
  queueSlots: (data?.slots ?? []).map((slot) => ({
    dayOfWeek: slot.dayOfWeek,
    time: `${pad2(slot.time.hour)}:${pad2(slot.time.minute)}`,
  })),
  queueSlotsSynced: true,
});

const applyWebhooksViewData = (
  workspace: SampleWorkspace,
  data: WebhooksViewData | null,
): SampleWorkspace => ({
  ...workspace,
  webhooks: Object.entries(data?.endpoints ?? {})
    .toSorted(
      ([, a], [, b]) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
    )
    .map(([id, endpoint]) => ({
      active: true,
      events: [...endpoint.events],
      id,
      lastDeliveryStatus: "",
      signingSecret: "",
      url: endpoint.url,
    })),
  webhooksSynced: true,
});

type EnterpriseStateValue = NonNullable<Awaited<ReturnType<typeof fetchEnterpriseState>>>;

const applyEnterpriseData = (
  workspace: SampleWorkspace,
  enterpriseState: EnterpriseStateValue,
): SampleWorkspace =>
  mergeEnterpriseStateIntoWorkspace(workspace, enterpriseState, { authoritative: true });

const collectHydratedAltTextByMediaId = (
  posts: readonly SamplePost[],
): ReadonlyMap<string, string> => {
  const altTextById = new Map<string, string>();
  for (const post of posts) {
    if (post.altTextByMediaId === undefined) {
      continue;
    }

    for (const [mediaId, altText] of Object.entries(post.altTextByMediaId)) {
      const trimmed = altText.trim();
      if (trimmed.length > 0 && !altTextById.has(mediaId)) {
        altTextById.set(mediaId, trimmed);
      }
    }
  }

  return altTextById;
};

const toMediaAssets = (
  posts: readonly SamplePost[],
  remoteMedia: readonly WorkspaceMediaAssetRemote[],
): readonly SampleMediaAsset[] => {
  const altTextByMediaId = collectHydratedAltTextByMediaId(posts);

  return remoteMedia.map((item) => {
    const parsedType = Schema.decodeUnknownOption(MediaType)(item.contentType);
    const contentType: MediaType = Option.isSome(parsedType) ? parsedType.value : "image/jpeg";
    const resolvedUrl = item.publicUrl.startsWith("/") ? apiUrl(item.publicUrl) : item.publicUrl;

    return {
      altText: altTextByMediaId.get(item.id) ?? item.fileName,
      byteSize: item.byteSize,
      contentType,
      dimensions: formatMediaDimensions(null, null),
      durationLabel: null,
      filename: item.fileName,
      id: item.id,
      publicUrl: resolvedUrl,
      zeroRecompression: true,
    };
  });
};

const applyRemoteMediaData = (
  workspace: SampleWorkspace,
  remoteMedia: readonly WorkspaceMediaAssetRemote[],
): SampleWorkspace => ({
  ...workspace,
  mediaAssets: toMediaAssets(workspace.posts, remoteMedia),
  mediaSynced: true,
});

/**
 * Loads the files that posts in review use and the media list left out: it holds only the newest
 * ones, and it can fail to load. Without them a reviewer couldn't approve those posts.
 */
const loadReviewMedia = async (
  workspaceId: string,
  workspace: SampleWorkspace,
  listed: readonly WorkspaceMediaAssetRemote[] | null,
): Promise<SampleWorkspace> => {
  const listedIds = new Set((listed ?? []).map((item) => item.id));
  const missingIds = [
    ...new Set(
      workspace.posts.flatMap((post) =>
        post.status === "inReview" && post.reviewContent !== undefined
          ? reviewMediaIds(post.reviewContent)
          : [],
      ),
    ),
  ].filter((mediaId) => !listedIds.has(mediaId));
  const found = missingIds.length === 0 ? [] : await fetchMediaByIdRemote(workspaceId, missingIds);

  return found === null
    ? workspace
    : { ...workspace, reviewMedia: toMediaAssets(workspace.posts, found) };
};

type ReviewBatchViews = (typeof WorkspaceReviews)["~state"]["batches"];

/**
 * Review batches as the workspace shows them. An answer to an older revision of a post no longer
 * counts, so a completed batch is open again until the reviewer has answered for the new version.
 */
export const toReviewBatchSummaries = (
  batches: ReviewBatchViews,
  posts: Readonly<Record<string, { readonly revision?: number }>>,
  timezone: string,
): readonly SampleReviewBatchSummary[] =>
  Object.entries(batches).map(([id, batch]) => {
    const outdatedCount = Object.entries(batch.answeredRevisions ?? {}).filter(
      ([postId, revision]) => (posts[postId]?.revision ?? 0) > revision,
    ).length;

    return {
      decidedCount: Math.max(0, batch.decidedCount - outdatedCount),
      expiresAtLabel: formatDateTimeInZone(batch.expiresAt, timezone),
      id,
      postCount: batch.postCount,
      status: batch.status === "completed" && outdatedCount > 0 ? "open" : batch.status,
      title: batch.title,
    };
  });

interface SectionAccum {
  readonly error: string | null;
  readonly failedSections: readonly WorkspaceHydrationSection[];
  readonly loadedSections: readonly WorkspaceHydrationSection[];
  readonly workspace: SampleWorkspace;
}

const applyCoreRead = <T>(
  acc: SectionAccum,
  section: WorkspaceHydrationSection,
  read: CapturedViewRead<T | null>,
  apply: (ws: SampleWorkspace, data: T) => SampleWorkspace,
): SectionAccum => {
  if (!read.ok) {
    return {
      ...acc,
      error: acc.error ?? read.error,
      failedSections: [...acc.failedSections, section],
    };
  }

  return {
    ...acc,
    loadedSections: [...acc.loadedSections, section],
    workspace: read.data !== null ? apply(acc.workspace, read.data) : acc.workspace,
  };
};

const applyQuietRead = <T>(
  acc: SectionAccum,
  section: WorkspaceHydrationSection,
  read: CapturedViewRead<T | null>,
  apply: (ws: SampleWorkspace, data: T | null) => SampleWorkspace,
): SectionAccum =>
  read.ok
    ? {
        ...acc,
        loadedSections: [...acc.loadedSections, section],
        workspace: apply(acc.workspace, read.data),
      }
    : { ...acc, failedSections: [...acc.failedSections, section] };

const applyOptionalRead = <T>(
  acc: SectionAccum,
  section: WorkspaceHydrationSection,
  data: T | null,
  apply: (ws: SampleWorkspace, value: T) => SampleWorkspace,
): SectionAccum => {
  if (data === null) {
    return { ...acc, failedSections: [...acc.failedSections, section] };
  }

  return {
    ...acc,
    loadedSections: [...acc.loadedSections, section],
    workspace: apply(acc.workspace, data),
  };
};

export const hydrateLiveWorkspaceDetailed = async (
  workspaceId: string,
  baseWorkspace: SampleWorkspace,
  sessionUser: BrowserSessionState["user"],
): Promise<LiveWorkspaceHydrationResult> => {
  if (!isLiveBrowserSession() || workspaceId.length === 0) {
    return { error: null, failedSections: [], loadedSections: [], workspace: baseWorkspace };
  }

  const headers = defaultApiHeaders(workspaceId);
  const wsId = WorkspaceId.make(workspaceId);
  const nowMs = Effect.runSync(Clock.currentTimeMillis);

  const viewsProgram = Effect.gen(function* () {
    const client = yield* PealApi.Client;
    const [
      membersView,
      keysView,
      connectionsView,
      postsView,
      reviewsView,
      adsView,
      analyticsView,
      entitlementsView,
      queueSlotsView,
      webhooksView,
    ] = yield* Effect.all(
      [
        captureViewRead(client.WorkspaceMembers.get(wsId, { headers })),
        captureViewRead(client.WorkspaceKeys.get(wsId, { headers })),
        captureViewRead(client.WorkspaceConnections.get(wsId, { headers })),
        captureViewRead(client.WorkspacePosts.get(wsId, { headers })),
        captureViewRead(client.WorkspaceReviews.get(wsId, { headers })),
        captureViewRead(client.WorkspaceAds.get(wsId, { headers })),
        captureViewRead(client.WorkspaceAnalytics.get(wsId, { headers })),
        captureViewRead(client.WorkspaceEntitlements.get(wsId, { headers })),
        captureViewRead(client.WorkspaceQueueSlots.get(wsId, { headers })),
        captureViewRead(client.WorkspaceWebhooks.get(wsId, { headers })),
      ],
      { concurrency: 10 },
    );

    return {
      adsView,
      analyticsView,
      connectionsView,
      entitlementsView,
      keysView,
      membersView,
      postsView,
      queueSlotsView,
      reviewsView,
      webhooksView,
    };
  });

  const failedRead = (error: string): CapturedViewRead<never> => ({ error, ok: false });
  const [views, enterpriseState, byoXApp, remoteMedia] = await Promise.all([
    getSharedRpcRuntime().runPromise(
      viewsProgram.pipe(
        Effect.catchDefect((defect) => {
          const message = classifyRpcFailure(defect).error;

          return Effect.succeed({
            adsView: failedRead(message),
            analyticsView: failedRead(message),
            connectionsView: failedRead(message),
            entitlementsView: failedRead(message),
            keysView: failedRead(message),
            membersView: failedRead(message),
            postsView: failedRead(message),
            queueSlotsView: failedRead(message),
            reviewsView: failedRead(message),
            webhooksView: failedRead(message),
          });
        }),
      ),
    ),
    fetchEnterpriseState(workspaceId),
    getByoXAppRemote(workspaceId),
    fetchWorkspaceMediaRemote(workspaceId),
  ]);

  let acc: SectionAccum = {
    error: null,
    failedSections: [],
    loadedSections: [],
    workspace: { ...baseWorkspace },
  };

  acc = applyCoreRead(acc, "members", views.membersView, (ws, data) =>
    applyMembersViewData(ws, baseWorkspace, sessionUser, data, enterpriseState?.members),
  );
  acc = applyCoreRead(acc, "connections", views.connectionsView, (ws, data) =>
    applyConnectionsViewData(ws, nowMs, data),
  );
  acc = applyCoreRead(acc, "reviews", views.reviewsView, (ws, data) => ({
    ...ws,
    reviewBatches: toReviewBatchSummaries(
      data.batches,
      views.postsView.ok ? (views.postsView.data?.posts ?? {}) : {},
      ws.timezone,
    ),
  }));
  acc = applyCoreRead(acc, "keys", views.keysView, (ws, data) => {
    if (ws.apiKeys.length > 0) {
      return ws;
    }
    const domainKeys = Object.entries(data.apiKeys).map(([id, key]) => ({
      createdAt: "Synced",
      id,
      lastUsedAt: "Active",
      name: key.label,
      prefix: key.prefix,
      scopes: [...key.scopes],
    }));

    return domainKeys.length > 0 ? { ...ws, apiKeys: domainKeys } : ws;
  });
  acc = applyCoreRead(acc, "posts", views.postsView, (ws, data) => ({
    ...ws,
    posts: mapDomainPostsViewToSamplePosts(data.posts, baseWorkspace.posts, ws.timezone),
    postsSynced: true,
  }));
  acc = applyCoreRead(acc, "ads", views.adsView, (ws, data) =>
    applyAdsViewData(ws, baseWorkspace, data),
  );
  acc = applyCoreRead(acc, "analytics", views.analyticsView, (ws, data) =>
    applyAnalyticsViewData(ws, data),
  );
  acc = applyCoreRead(acc, "entitlements", views.entitlementsView, (ws, data) =>
    applyEntitlementsViewData(ws, data),
  );
  acc = applyQuietRead(acc, "queueSlots", views.queueSlotsView, applyQueueSlotsViewData);
  acc = applyQuietRead(acc, "webhooks", views.webhooksView, applyWebhooksViewData);
  acc = applyOptionalRead(acc, "byoXApp", byoXApp, (ws, data) => ({
    ...ws,
    byoXAppClientId: data.clientId ?? null,
    byoXAppConfigured: data.configured,
    ...(data.connectionsOnOtherClient !== undefined
      ? { byoXConnectionsOnOtherClient: data.connectionsOnOtherClient }
      : {}),
  }));
  acc = applyOptionalRead(acc, "enterprise", enterpriseState, applyEnterpriseData);
  acc = applyOptionalRead(acc, "media", remoteMedia, applyRemoteMediaData);

  if (acc.loadedSections.includes("posts")) {
    acc = { ...acc, workspace: await loadReviewMedia(workspaceId, acc.workspace, remoteMedia) };
  }

  const hasCoreData =
    acc.loadedSections.includes("members") ||
    acc.loadedSections.includes("posts") ||
    acc.loadedSections.includes("connections");

  return {
    error: acc.error,
    failedSections: acc.failedSections,
    loadedSections: acc.loadedSections,
    workspace: hasCoreData ? { ...acc.workspace, summaryOnly: false } : acc.workspace,
  };
};

export const hydrateLiveWorkspace = async (
  workspaceId: string,
  baseWorkspace: SampleWorkspace,
  sessionUser: BrowserSessionState["user"],
): Promise<SampleWorkspace> => {
  const result = await hydrateLiveWorkspaceDetailed(workspaceId, baseWorkspace, sessionUser);

  return result.workspace;
};

/**
 * Lightweight secondary-workspace hydration for workspace switcher display (name/slug/timezone)
 * without fetching full posts, analytics, ads, and enterprise logs until the user switches into it.
 */
export const hydrateLiveWorkspaceSummary = async (
  workspaceId: string,
  baseWorkspace: SampleWorkspace,
): Promise<SampleWorkspace> => {
  if (!isLiveBrowserSession() || workspaceId.length === 0) {
    return { ...baseWorkspace, summaryOnly: true };
  }

  const headers = defaultApiHeaders(workspaceId);
  const wsId = WorkspaceId.make(workspaceId);
  const membersView = await getSharedRpcRuntime()
    .runPromise(
      Effect.gen(function* () {
        const client = yield* PealApi.Client;

        return yield* client.WorkspaceMembers.get(wsId, { headers }).pipe(
          Effect.orElseSucceed(() => null),
        );
      }),
    )
    .catch(() => null);

  if (membersView === null) {
    return { ...baseWorkspace, summaryOnly: true };
  }

  const hydratedName = membersView.name ?? baseWorkspace.name;
  const hydratedInitials = initialsOf(hydratedName) || baseWorkspace.logoInitials;

  return {
    ...baseWorkspace,
    logoInitials: hydratedInitials,
    name: hydratedName,
    slug: membersView.slug ?? baseWorkspace.slug,
    summaryOnly: true,
    timezone: membersView.timeZone ?? baseWorkspace.timezone,
  };
};

const buildAttachedAltTextField = (
  mediaIds: readonly MediaAssetId[],
  altTextByMediaId: Readonly<Record<string, string>> | undefined,
) => {
  if (altTextByMediaId === undefined) {
    return {};
  }

  const normalized: Record<string, string> = {};
  for (const mediaId of mediaIds) {
    const trimmedAlt = altTextByMediaId[mediaId]?.trim() ?? "";
    if (trimmedAlt.length > 0) {
      normalized[mediaId] = trimmedAlt;
    }
  }

  return Object.keys(normalized).length > 0 ? { altTextByMediaId: normalized } : {};
};

const buildTikTokTargetOptions = (
  tiktokMode: "directPost" | "draftInbox",
  tiktokOptions?: ComposerTikTokOptions,
) => {
  if (tiktokMode === "draftInbox") {
    return {
      deliveryMode: "draftInbox" as const,
      platform: "tiktok" as const,
    };
  }

  const privacyLevel =
    tiktokOptions?.privacyLevel !== undefined && tiktokOptions.privacyLevel !== ""
      ? tiktokOptions.privacyLevel
      : undefined;

  return {
    ...(tiktokOptions?.brandContent !== undefined
      ? { brandContent: tiktokOptions.brandContent }
      : {}),
    ...(tiktokOptions?.brandOrganic !== undefined
      ? { brandOrganic: tiktokOptions.brandOrganic }
      : {}),
    ...(tiktokOptions?.commercialContent !== undefined
      ? { commercialContent: tiktokOptions.commercialContent }
      : {}),
    deliveryMode: "directPost" as const,
    disableComment: tiktokOptions?.allowComment !== true,
    disableDuet: tiktokOptions?.allowDuet !== true,
    disableStitch: tiktokOptions?.allowStitch !== true,
    platform: "tiktok" as const,
    ...(privacyLevel !== undefined ? { privacyLevel } : {}),
  };
};

const buildYouTubeTargetOptions = (youtubeOptions?: ComposerYouTubeOptions, title?: string) => {
  const trimmedTitle = title?.trim() ?? "";

  return {
    ...(youtubeOptions?.madeForKids !== undefined
      ? { madeForKids: youtubeOptions.madeForKids }
      : {}),
    platform: "youtube" as const,
    ...(youtubeOptions?.privacy !== undefined ? { privacy: youtubeOptions.privacy } : {}),
    ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
  };
};

const buildTargetPlatformOptions = (
  platform: SocialPlatform,
  instagramFormat: "feed" | "reel" | "story",
  tiktokMode: "directPost" | "draftInbox",
  tiktokOptions?: ComposerTikTokOptions,
  youtubeOptions?: ComposerYouTubeOptions,
  title?: string,
) => {
  if (platform === "instagram") {
    return {
      format: instagramFormat === "story" ? ("story" as const) : ("feed" as const),
      platform: "instagram" as const,
    };
  }

  if (platform === "tiktok") {
    return buildTikTokTargetOptions(tiktokMode, tiktokOptions);
  }

  if (platform === "youtube") {
    return buildYouTubeTargetOptions(youtubeOptions, title);
  }

  return undefined;
};

const toWirePart = (part: PreservedPostPart) => ({
  ...(part.altTextByMediaId !== undefined ? { altTextByMediaId: part.altTextByMediaId } : {}),
  mediaIds: part.mediaIds.map((id) => MediaAssetId.make(id)),
  text: part.text,
});

const buildXOverrideParts = (input: {
  readonly altTextField: { readonly altTextByMediaId?: Readonly<Record<string, string>> };
  readonly preservedParts?: PreservedPostParts | undefined;
  readonly safeMediaIds: readonly MediaAssetId[];
  readonly text: string;
  readonly threadFollowUp: string;
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
}) => {
  const xTail = input.preservedParts?.xTail;
  const hasXOverride =
    input.xOverrideText.trim().length > 0 ||
    input.xThreadFollowUpOverride !== null ||
    (xTail !== undefined && xTail.length > 1);
  if (!hasXOverride) {
    return undefined;
  }

  const xMainText = input.xOverrideText.trim().length > 0 ? input.xOverrideText : input.text;
  const xFollowUp = input.xThreadFollowUpOverride ?? input.threadFollowUp;

  return [
    {
      ...input.altTextField,
      mediaIds: [...input.safeMediaIds],
      text: xMainText,
    },
    ...rebuildTail(xTail ?? input.preservedParts?.tail, xFollowUp).map(toWirePart),
  ];
};

const resolveTargetFirstComment = (
  platform: SocialPlatform,
  socialAccountId: string,
  trimmedFirstComment: string,
  targetFirstComments: readonly TargetFirstComment[] | undefined,
  usedFallbackConnection: boolean,
): string | undefined => {
  if (targetFirstComments !== undefined && targetFirstComments.length > 0) {
    const matched =
      targetFirstComments.find(
        (entry) => entry.platform === platform && entry.socialAccountId === socialAccountId,
      ) ??
      targetFirstComments.find(
        (entry) => entry.platform === platform && entry.socialAccountId.trim().length === 0,
      );
    if (matched !== undefined) {
      const trimmed = matched.firstComment.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }

    if (usedFallbackConnection) {
      const platformEntries = targetFirstComments.filter(
        (entry) => entry.platform === platform && entry.firstComment.trim().length > 0,
      );
      const distinctPlatformComments = new Set(
        platformEntries.map((entry) => entry.firstComment.trim()),
      );
      if (distinctPlatformComments.size === 1) {
        return platformEntries[0]?.firstComment.trim();
      }
    }

    return undefined;
  }

  return trimmedFirstComment.length > 0 && platformRules[platform].followUps?.kind === "comment"
    ? trimmedFirstComment
    : undefined;
};

export const resolveTargetAccountsForPlatform = (
  platform: SocialPlatform,
  connections: readonly SampleConnection[],
  existingTargetIdByKey: Readonly<Record<string, string>> | undefined,
  targetFirstComments: readonly TargetFirstComment[] | undefined,
) => {
  const liveAccountIds = new Set(
    connections.flatMap((item) => (item.platform === platform ? [item.id] : [])),
  );
  const preservedIds: string[] = [];
  const addIfLive = (id: string) => {
    const trimmed = id.trim();
    if (trimmed.length > 0 && liveAccountIds.has(trimmed) && !preservedIds.includes(trimmed)) {
      preservedIds.push(trimmed);
    }
  };

  if (existingTargetIdByKey !== undefined) {
    const prefix = `${platform}:`;
    for (const key of Object.keys(existingTargetIdByKey)) {
      if (key.startsWith(prefix)) {
        addIfLive(key.slice(prefix.length));
      }
    }
  }

  for (const entry of targetFirstComments ?? []) {
    if (entry.platform === platform) {
      addIfLive(entry.socialAccountId);
    }
  }

  if (preservedIds.length > 0) {
    return { accountIds: preservedIds, usedFallbackConnection: false };
  }

  const fallbackConnection = connections.find((item) => item.platform === platform);
  return {
    accountIds: fallbackConnection !== undefined ? [fallbackConnection.id] : [],
    usedFallbackConnection: fallbackConnection !== undefined,
  };
};

const resolveStablePostTargetId = (
  platform: SocialPlatform,
  connectionId: string,
  existingTargetIdByKey: Readonly<Record<string, string>> | undefined,
): PostTargetId => {
  const existingTargetId =
    existingTargetIdByKey?.[`${platform}:${connectionId}`] ?? existingTargetIdByKey?.[platform];
  if (existingTargetId !== undefined && existingTargetId.trim().length > 0) {
    return PostTargetId.make(existingTargetId.trim());
  }

  const safeConnectionId = connectionId.replaceAll(/[^A-Za-z0-9_-]/gu, "_");

  return PostTargetId.make(`tgt_${platform}_${safeConnectionId}`.slice(0, 128));
};

const resolveTargetOverrideParts = (input: {
  readonly accountId: string;
  readonly altTextField: { readonly altTextByMediaId?: Readonly<Record<string, string>> };
  readonly hasSelfReply: boolean;
  readonly platform: SocialPlatform;
  readonly preservedParts?: PreservedPostParts | undefined;
  readonly primaryPart: {
    readonly altTextByMediaId?: Readonly<Record<string, string>>;
    readonly mediaIds: readonly MediaAssetId[];
    readonly text: string;
  };
  readonly safeMediaIds: readonly MediaAssetId[];
  readonly targetFirstComment: string | undefined;
  readonly text: string;
  readonly threadFollowUp: string;
  readonly usedFallbackConnection: boolean;
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
}) => {
  const ownParts = overridePartsForTarget(
    input.preservedParts,
    input.platform,
    input.accountId,
    input.usedFallbackConnection,
  );
  if (ownParts !== undefined) {
    return ownParts.map(toWirePart);
  }

  if (input.platform === "x") {
    return buildXOverrideParts(input);
  }

  if (
    platformRules[input.platform].followUps?.kind === "comment" &&
    input.hasSelfReply &&
    input.targetFirstComment === undefined
  ) {
    return [input.primaryPart];
  }

  return undefined;
};

const buildPostPartsAndTargets = (input: {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly connections: readonly SampleConnection[];
  readonly existingTargetIdByKey?: Readonly<Record<string, string>> | undefined;
  readonly firstComment?: string | undefined;
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly mediaIds: readonly string[];
  readonly platforms: readonly SocialPlatform[];
  readonly preservedParts?: PreservedPostParts | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly text: string;
  readonly threadFollowUp: string;
  readonly tiktokMode: "directPost" | "draftInbox";
  readonly tiktokOptions?: ComposerTikTokOptions | undefined;
  readonly title?: string | undefined;
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
  readonly youtubeOptions?: ComposerYouTubeOptions | undefined;
}) => {
  const safeMediaIds = input.mediaIds.map((id) => MediaAssetId.make(id));
  const altTextField = buildAttachedAltTextField(safeMediaIds, input.altTextByMediaId);
  const trimmedFirstComment = input.firstComment?.trim() ?? "";

  const primaryPart = {
    ...altTextField,
    mediaIds: safeMediaIds,
    text: input.text,
  };
  const parts = [
    primaryPart,
    ...rebuildTail(input.preservedParts?.tail, input.threadFollowUp).map(toWirePart),
  ];

  const targets = input.platforms.flatMap((platform) => {
    const { accountIds, usedFallbackConnection } = resolveTargetAccountsForPlatform(
      platform,
      input.connections,
      input.existingTargetIdByKey,
      input.targetFirstComments,
    );

    return accountIds.map((accountId) => {
      const options = buildTargetPlatformOptions(
        platform,
        input.instagramFormat,
        input.tiktokMode,
        input.tiktokOptions,
        input.youtubeOptions,
        input.title,
      );
      const targetFirstComment = resolveTargetFirstComment(
        platform,
        accountId,
        trimmedFirstComment,
        input.targetFirstComments,
        usedFallbackConnection,
      );
      const overrideParts = resolveTargetOverrideParts({
        ...input,
        accountId,
        altTextField,
        hasSelfReply: parts.length > 1,
        platform,
        primaryPart,
        safeMediaIds,
        targetFirstComment,
        usedFallbackConnection,
      });
      const targetId = resolveStablePostTargetId(platform, accountId, input.existingTargetIdByKey);

      return {
        ...(targetFirstComment !== undefined ? { firstComment: targetFirstComment } : {}),
        ...(options !== undefined ? { options } : {}),
        ...(overrideParts !== undefined ? { overrideParts } : {}),
        platform,
        socialAccountId: SocialAccountId.make(accountId),
        targetId,
      };
    });
  });

  return { parts, targets };
};

export const savePostRpc = (input: {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly connections: readonly SampleConnection[];
  readonly editingPostId: string | null;
  readonly existingTargetIdByKey?: Readonly<Record<string, string>> | undefined;
  readonly firstComment?: string | undefined;
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly mediaIds: readonly string[];
  readonly mode: "draft" | "review" | "schedule";
  readonly nowMs?: number;
  readonly pendingPostId?: string | null | undefined;
  readonly platforms: readonly SocialPlatform[];
  readonly preservedParts?: PreservedPostParts | undefined;
  readonly scheduledAt: string | null;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly text: string;
  readonly threadFollowUp: string;
  readonly tiktokMode: "directPost" | "draftInbox";
  readonly tiktokOptions?: ComposerTikTokOptions | undefined;
  readonly timeZone: string;
  readonly title?: string | undefined;
  readonly workspaceId: string;
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
  readonly youtubeOptions?: ComposerYouTubeOptions | undefined;
}): Promise<RemoteResult<{ readonly postId: string }>> => {
  const { parts, targets } = buildPostPartsAndTargets(input);
  if (targets.length === 0) {
    return Promise.resolve({
      error: "Connect at least one selected platform before saving or scheduling a post.",
      ok: false,
      status: 400,
    });
  }

  const limitError = postLimitError({ parts, targets });
  if (limitError !== undefined) {
    return Promise.resolve(rejectedInput(limitError));
  }

  const resolvedTzName = resolveTimeZoneName(input.timeZone);
  let validatedScheduleUtc: DateTime.Utc | null = null;
  if (input.mode === "schedule") {
    const validation = validateScheduleForPublish({
      ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
      scheduledAt: input.scheduledAt,
      timeZone: resolvedTzName,
    });
    if (!validation.ok) {
      return Promise.resolve({
        error: validation.message,
        ok: false,
        status: 400,
      });
    }
    validatedScheduleUtc = validation.utc;
  }

  const existingOrPendingId =
    input.editingPostId ??
    (input.pendingPostId !== undefined &&
    input.pendingPostId !== null &&
    input.pendingPostId.trim().length > 0
      ? input.pendingPostId.trim()
      : null);
  const postId = PostId.make(existingOrPendingId ?? nextOpaqueId("post"));
  const resolvedTz = TimeZone.make(resolvedTzName);
  const titleField =
    input.title !== undefined ? { title: input.title.trim().slice(0, maxPostTitleLength) } : {};

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.gen(function* () {
      const updatePost = Effect.map(
        client.UpdatePost(
          new UpdatePost({
            parts,
            postId,
            targets,
            ...titleField,
            workspaceId: wsId,
          }),
          { headers },
        ),
        (receipt) => receipt.reply.revision,
      );
      let revision = 0;
      if (input.editingPostId === null) {
        revision = yield* client
          .CreatePost(
            new CreatePost({
              idempotencyKey: `idem_${postId}`,
              parts,
              postId,
              targets,
              ...titleField,
              workspaceId: wsId,
            }),
            { headers },
          )
          .pipe(
            Effect.as(0),
            Effect.catchIf(isPostAlreadyExists, () => updatePost),
          );
      } else {
        revision = yield* updatePost;
      }

      if (input.mode === "review") {
        yield* client.SubmitPostForReview(
          new SubmitPostForReview({
            postId,
            workspaceId: wsId,
          }),
          { headers },
        );
      } else if (input.mode === "schedule" && validatedScheduleUtc !== null) {
        yield* client.SchedulePost(
          new SchedulePost({
            postId,
            revision,
            scheduledAt: validatedScheduleUtc,
            timeZone: resolvedTz,
            workspaceId: wsId,
          }),
          { headers },
        );
      }

      return { postId: String(postId) };
    }),
  );
};

export const retryPostRpc = (input: {
  readonly nowMs?: number;
  readonly postId: string;
  readonly timeZone: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly scheduledAt: string }>> => {
  const resolvedTz = TimeZone.make(resolveTimeZoneName(input.timeZone));
  const nowUtc = DateTime.makeUnsafe(input.nowMs ?? Effect.runSync(Clock.currentTimeMillis));
  const scheduledAt = DateTime.formatIso(nowUtc);

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.SchedulePost(
        new SchedulePost({
          postId: PostId.make(input.postId),
          scheduledAt: nowUtc,
          timeZone: resolvedTz,
          workspaceId: wsId,
        }),
        { headers },
      ),
      { scheduledAt },
    ),
  );
};

export const cancelPostRpc = (workspaceId: string, postId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.CancelPost(
        new CancelPost({
          postId: PostId.make(postId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const disconnectSocialAccountRpc = (
  workspaceId: string,
  socialAccountId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.DisconnectSocialAccount(
        new DisconnectSocialAccount({
          socialAccountId: SocialAccountId.make(socialAccountId),
          workspaceId: wsId,
        }),
        { commandId, headers },
      ),
    ),
  );

/** Resumes accounts one at a time, so the plan limit is checked against an up-to-date count. */
export const resumeSocialAccountsRpc = (
  workspaceId: string,
  socialAccountIds: readonly string[],
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.forEach(
      socialAccountIds,
      (socialAccountId) =>
        client.ResumeSocialAccount(
          new ResumeSocialAccount({
            socialAccountId: SocialAccountId.make(socialAccountId),
            workspaceId: wsId,
          }),
          { headers },
        ),
      { concurrency: 1, discard: true },
    ),
  );

export const setXAnalyticsOptInRpc = (
  workspaceId: string,
  socialAccountId: string,
  enabled: boolean,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.SetXAnalyticsOptIn(
        new SetXAnalyticsOptIn({
          enabled,
          socialAccountId: SocialAccountId.make(socialAccountId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const proposeAdChangeRpc = (input: {
  readonly adAccountId: string;
  readonly campaignId: string | null;
  readonly currentValue: string;
  readonly estimatedDailySpendDeltaCents: number;
  readonly field: string;
  readonly kind: AdChangeKind;
  readonly linkedPostId: string | null;
  readonly network: AdNetwork;
  readonly proposedDailyBudgetCents: number;
  readonly proposedValue: string;
  readonly rationale: string;
  readonly targetRef: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly proposalId: string }>> => {
  const proposalId = AdChangeProposalId.make(nextOpaqueId("prop"));

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.ProposeAdChange(
        new ProposeAdChange({
          adAccountId: AdAccountId.make(input.adAccountId),
          campaignId: input.campaignId !== null ? AdCampaignId.make(input.campaignId) : null,
          currentValue: input.currentValue,
          estimatedDailySpendDeltaCents: Math.trunc(input.estimatedDailySpendDeltaCents),
          field: input.field,
          kind: input.kind,
          linkedPostId: input.linkedPostId !== null ? PostId.make(input.linkedPostId) : null,
          network: input.network,
          proposalId,
          proposedDailyBudgetCents: Math.max(0, Math.trunc(input.proposedDailyBudgetCents)),
          proposedValue: input.proposedValue,
          rationale: input.rationale,
          targetRef: input.targetRef,
          workspaceId: wsId,
        }),
        { headers },
      ),
      { proposalId: String(proposalId) },
    ),
  );
};

export const approveAdChangeRpc = (input: {
  readonly adAccountId: string;
  /** The daily budget on the card the owner approved. */
  readonly expectedDailyBudgetCents: number;
  readonly proposalId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ApproveAdChange(
        new ApproveAdChange({
          adAccountId: AdAccountId.make(input.adAccountId),
          expectedDailyBudgetCents: Math.max(0, Math.trunc(input.expectedDailyBudgetCents)),
          proposalId: AdChangeProposalId.make(input.proposalId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const rejectAdChangeRpc = (input: {
  readonly proposalId: string;
  readonly reason: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RejectAdChange(
        new RejectAdChange({
          proposalId: AdChangeProposalId.make(input.proposalId),
          reason: input.reason,
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const rollbackAdChangeRpc = (input: {
  readonly adAccountId: string;
  readonly proposalId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RollbackAdChange(
        new RollbackAdChange({
          adAccountId: AdAccountId.make(input.adAccountId),
          proposalId: AdChangeProposalId.make(input.proposalId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const configureAdAccountWritesRpc = (input: {
  readonly adAccountId: string;
  readonly dailyBudgetCapCents: number;
  readonly enableWrites: boolean;
  readonly monthlySpendCeilingCents: number;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ConfigureAdAccountWrites(
        new ConfigureAdAccountWrites({
          adAccountId: AdAccountId.make(input.adAccountId),
          dailyBudgetCapCents: Math.max(0, Math.trunc(input.dailyBudgetCapCents)),
          enableWrites: input.enableWrites,
          monthlySpendCeilingCents: Math.max(0, Math.trunc(input.monthlySpendCeilingCents)),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const disconnectAdAccountRpc = (
  workspaceId: string,
  adAccountId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.DisconnectAdAccount(
        new DisconnectAdAccount({
          adAccountId: AdAccountId.make(adAccountId),
          workspaceId: wsId,
        }),
        { commandId, headers },
      ),
    ),
  );

export const cancelSubscriptionRpc = (
  workspaceId: string,
  cancelImmediately: boolean,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.CancelSubscription(
        new CancelSubscription({
          cancelImmediately,
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const removePaymentMethodRpc = (workspaceId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RemovePaymentMethod(
        new RemovePaymentMethod({
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const configureXGuardrailRpc = (
  workspaceId: string,
  mode: XBillingMode,
  monthlyCapCents: number,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ConfigureXGuardrail(
        new ConfigureXGuardrail({
          mode,
          monthlyCapCents: Math.max(0, Math.trunc(monthlyCapCents)),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const renameWorkspaceRpc = (
  workspaceId: string,
  name: string,
  timeZone: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RenameWorkspace(
        new RenameWorkspace({
          name: name.trim(),
          timeZone: TimeZone.make(timeZone || "UTC"),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const inviteMemberRpc = (input: {
  readonly email: string;
  readonly role: WorkspaceRole;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly invitationId: string }>> => {
  const invitationId = InvitationId.make(nextOpaqueId("inv"));

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.InviteMember(
        new InviteMember({
          email: input.email.trim(),
          invitationId,
          role: input.role,
          workspaceId: wsId,
        }),
        { headers },
      ),
      { invitationId: String(invitationId) },
    ),
  );
};

/** The id is the invitation's own, so accepting again, even after a reload, finishes the first try. */
export const acceptInvitationRpc = (input: {
  readonly email: string;
  readonly invitationId: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    sendUntilFinished(
      (commandId) =>
        client.AcceptInvitation(
          new AcceptInvitation({
            email: input.email.trim(),
            invitationId: InvitationId.make(input.invitationId),
            userId: UserId.make(input.userId),
            workspaceId: wsId,
          }),
          { commandId, headers },
        ),
      `accept_${input.invitationId}`,
    ),
  );

export const revokeInvitationRpc = (
  workspaceId: string,
  invitationId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RevokeInvitation(
        new RevokeInvitation({
          invitationId: InvitationId.make(invitationId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const changeMemberRoleRpc = (
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.ChangeMemberRole(
        new ChangeMemberRole({
          role,
          userId: UserId.make(userId),
          workspaceId: wsId,
        }),
        { commandId, headers },
      ),
    ),
  );

export const removeMemberRpc = (workspaceId: string, userId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.RemoveMember(
        new RemoveMember({
          userId: UserId.make(userId),
          workspaceId: wsId,
        }),
        { commandId, headers },
      ),
    ),
  );

export const eraseWorkspaceRpc = (workspaceId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.EraseWorkspace(
        new EraseWorkspace({
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const registerWebhookEndpointRpc = (input: {
  readonly events: readonly SubscribableEventType[];
  readonly url: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly endpointId: string; readonly secret: string }>> => {
  const url = input.url.trim();
  const limitError = webhookUrlLimitError(url);
  if (limitError !== undefined) {
    return Promise.resolve(rejectedInput(limitError));
  }

  const endpointId = WebhookEndpointId.make(nextOpaqueId("wh"));
  const secret = generateClientWebhookSecret();

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.RegisterWebhookEndpoint(
        new RegisterWebhookEndpoint({
          endpointId,
          events: [...input.events],
          secret: Redacted.make(secret),
          url,
          workspaceId: wsId,
        }),
        { consistency: "strong", headers },
      ),
      { endpointId: String(endpointId), secret },
    ),
  );
};

export const revokeWebhookEndpointRpc = (
  workspaceId: string,
  endpointId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.RevokeWebhookEndpoint(
        new RevokeWebhookEndpoint({
          endpointId: WebhookEndpointId.make(endpointId),
          workspaceId: wsId,
        }),
        { commandId, consistency: "strong", headers },
      ),
    ),
  );

export const rotateWebhookEndpointRpc = (input: {
  readonly events: readonly SubscribableEventType[];
  readonly oldEndpointId: string;
  readonly url: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly endpointId: string; readonly secret: string }>> => {
  const limitError = webhookUrlLimitError(input.url);
  if (limitError !== undefined) {
    return Promise.resolve(rejectedInput(limitError));
  }

  const nextEndpointId = WebhookEndpointId.make(nextOpaqueId("wh"));
  const nextSecret = generateClientWebhookSecret();

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.gen(function* () {
      yield* client.RegisterWebhookEndpoint(
        new RegisterWebhookEndpoint({
          endpointId: nextEndpointId,
          events: [...input.events],
          secret: Redacted.make(nextSecret),
          url: input.url,
          workspaceId: wsId,
        }),
        { consistency: "strong", headers },
      );
      yield* sendUntilFinished((commandId) =>
        client.RevokeWebhookEndpoint(
          new RevokeWebhookEndpoint({
            endpointId: WebhookEndpointId.make(input.oldEndpointId),
            workspaceId: wsId,
          }),
          { commandId, consistency: "strong", headers },
        ),
      ).pipe(Effect.ignore);

      return { endpointId: nextEndpointId, secret: nextSecret };
    }),
  );
};

const normalizeMediaType = (mimeType: string): MediaType => {
  const decoded = Schema.decodeUnknownOption(MediaType)(mimeType);

  return Option.isSome(decoded) ? decoded.value : "image/png";
};

export const recordUploadedMediaRpc = (input: {
  readonly byteSize: number;
  readonly contentType: string;
  readonly durationMs: number | null;
  readonly fileName: string;
  readonly height: number | null;
  readonly mediaId: string;
  readonly storageKey: string;
  readonly width: number | null;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> => {
  const mediaId = MediaAssetId.make(input.mediaId);
  const safeBytes = Math.max(0, Math.trunc(input.byteSize));

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.gen(function* () {
      yield* client.ReserveMediaUpload(
        new ReserveMediaUpload({
          byteSize: safeBytes,
          contentType: normalizeMediaType(input.contentType),
          fileName: input.fileName,
          mediaId,
          storageKey: input.storageKey,
          workspaceId: wsId,
        }),
        { headers },
      );
      yield* client.MarkMediaReady(
        new MarkMediaReady({
          byteSize: safeBytes,
          durationMs: input.durationMs !== null ? Math.max(0, Math.trunc(input.durationMs)) : null,
          height: input.height !== null ? Math.max(0, Math.trunc(input.height)) : null,
          mediaId,
          sha256: `upload_${input.mediaId}_${String(safeBytes)}`,
          width: input.width !== null ? Math.max(0, Math.trunc(input.width)) : null,
          workspaceId: wsId,
        }),
        { headers },
      );

      return undefined;
    }),
  );
};

export const deleteMediaAssetRpc = (
  workspaceId: string,
  mediaId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.DeleteMediaAsset(
        new DeleteMediaAsset({
          mediaId: MediaAssetId.make(mediaId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const reviewPostRpc = (input: {
  readonly comment: string | null;
  readonly decision: "approved" | "changesRequested";
  readonly postId: string;
  readonly reviewerName: string;
  readonly revision: number;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ReviewPost(
        new ReviewPost({
          comment: input.comment,
          decision: input.decision,
          postId: PostId.make(input.postId),
          reviewerName: input.reviewerName.trim() || "Workspace Reviewer",
          revision: input.revision,
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

interface QueueSlotInput {
  readonly dayOfWeek: number;
  readonly time: string;
}

const toDomainQueueSlot = (slot: QueueSlotInput) => ({
  dayOfWeek: Math.min(6, Math.max(0, Math.trunc(slot.dayOfWeek))),
  time: LocalTime.make(parseClockHourMinute(slot.time)),
});

export const changeQueueSlotsRpc = (input: {
  readonly add: readonly QueueSlotInput[];
  readonly remove: readonly QueueSlotInput[];
  readonly timeZone: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ChangeQueueSlots(
        new ChangeQueueSlots({
          add: input.add.map(toDomainQueueSlot),
          remove: input.remove.map(toDomainQueueSlot),
          timeZone: TimeZone.make(input.timeZone || "UTC"),
          workspaceId: wsId,
        }),
        { consistency: "strong", headers },
      ),
    ),
  );

export const revokeConnectLinkRpc = (
  workspaceId: string,
  connectLinkId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.RevokeConnectLink(
        new RevokeConnectLink({
          connectLinkId: ConnectLinkId.make(connectLinkId),
          workspaceId: wsId,
        }),
        { commandId, headers },
      ),
    ),
  );

export const revokeReviewBatchRpc = (
  workspaceId: string,
  reviewBatchId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    sendUntilFinished((commandId) =>
      client.RevokeReviewBatch(
        new RevokeReviewBatch({
          reviewBatchId: ReviewBatchId.make(reviewBatchId),
          workspaceId: wsId,
        }),
        { commandId, headers },
      ),
    ),
  );
