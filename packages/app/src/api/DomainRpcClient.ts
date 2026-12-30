import type * as Api from "@alchemy.run/domain/Api";
import type { TargetOutcomeStatus, WorkspaceReviews } from "@peal/domain";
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
  invitationExpiry,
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
  ResolveAdChangeOutcome,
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
import { rulesFor } from "@peal/shared/PostText";
import type { XBillingMode } from "@peal/shared/Pricing";
import { effectiveMonthlyXUsage } from "@peal/shared/Pricing";
import type { WorkspaceRole } from "@peal/shared/Roles";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import type { SubscribableEventType } from "@peal/shared/WebhookEvents";
import { initialsOf, socialPlatformMeta } from "@peal/ui/app";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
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
  formatDayInZone,
  parseClockHourMinute,
  resolveTimeZoneName,
  validateScheduleForPublish,
} from "../app/ScheduleTime.ts";
import { publishedMetaTargetsOf } from "../state/BoostTargets.ts";
import type { PreservedPostPart, PreservedPostParts } from "../state/PreservedPostParts.ts";
import {
  collectPreservedPostParts,
  composerXVersion,
  overridePartsForTarget,
  rebuildTail,
} from "../state/PreservedPostParts.ts";
import type { ReviewContent } from "../state/ReviewContent.ts";
import { reviewMediaIds, toReviewPart, toReviewTarget } from "../state/ReviewContent.ts";
import {
  firstCommentForTarget,
  resolveTargetAccountsForPlatform,
  targetIdFor,
} from "../state/TargetAccounts.ts";
import type { LoadedSettings, TargetOptionsByKey } from "../state/TargetSettings.ts";
import { targetOptionsToSave } from "../state/TargetSettings.ts";
import type {
  ComposerThreadsOptions,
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
  SampleReviewBatchDecision,
  SampleReviewBatchSummary,
  SampleTeamMember,
  TargetDeliveryNote,
  TargetFirstComment,
  SampleWorkspace,
  WorkspaceHydrationSection,
} from "../state/WorkspaceData.ts";
import { recordSections } from "../state/WorkspaceSections.ts";
import { postLimitError, webhookUrlLimitError } from "./InputLimits.ts";
import { nextOpaqueId } from "./OpaqueId.ts";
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

const generateClientWebhookSecret = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hex = globalThis.Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `whsec_${hex}`;
};

/** The RPC client reads any answer as a result, so an error page would pass for garbage. */
const RpcHttpLayer = Layer.effect(HttpClient.HttpClient)(
  Effect.map(HttpClient.HttpClient, HttpClient.filterStatusOk),
).pipe(Layer.provide(BrowserApiHttpLayer));

const makeBatchedRpcClientLayer = (url: string) =>
  PealApi.layerClient.pipe(
    Layer.provide(
      RpcClient.layerProtocolHttp({
        batch: { maxSize: maxRpcCallsPerRequest, window: "2 millis" },
        url,
      }),
    ),
    Layer.provide(RpcSerialization.layerNdjson),
    Layer.provide(RpcHttpLayer),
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

const NETWORK_RPC_ERROR = "Peal can't be reached. Check your connection and try again.";

interface ClassifiedRpcFailure {
  readonly error: string;
  readonly status: number;
}

const failureOfStatus = (status: number): ClassifiedRpcFailure => {
  if (status === 401) {
    return { error: "You've been signed out. Sign in again.", status };
  }
  if (status === 403) {
    return { error: "Your role doesn't allow this.", status };
  }
  if (status === 429) {
    return { error: "Too many requests at once. Wait a few seconds, then try again.", status };
  }
  if (status >= 500) {
    return {
      error: `Something went wrong on our side (HTTP ${String(status)}). Try again.`,
      status,
    };
  }

  return { error: `Peal refused this request (HTTP ${String(status)}).`, status };
};

const formatHttpTransportFailure = (
  httpErr: HttpClientError.HttpClientError,
): ClassifiedRpcFailure =>
  httpErr.response === undefined
    ? { error: NETWORK_RPC_ERROR, status: 0 }
    : failureOfStatus(httpErr.response.status);

/** The RPC client wraps the HTTP error, and keeps the answer in its cause. */
const WithResponseStatusSchema = Schema.Struct({
  response: Schema.Struct({ status: Schema.Finite }),
});

const classifyRpcFailure = <E>(error: E): ClassifiedRpcFailure => {
  if (isRpcClientError(error)) {
    const { reason } = error;
    if (reason._tag === "RpcClientDefect") {
      return { error: "Something went wrong on our side. Try again.", status: 500 };
    }

    const maybeAnswer = Schema.decodeUnknownOption(WithResponseStatusSchema)(reason.cause);

    return Option.isSome(maybeAnswer)
      ? failureOfStatus(maybeAnswer.value.response.status)
      : { error: NETWORK_RPC_ERROR, status: 0 };
  }

  if (HttpClientError.isHttpClientError(error)) {
    return formatHttpTransportFailure(error);
  }

  const maybeRejection = Schema.decodeUnknownOption(RpcRejectionSchema)(error);
  const tag = Option.isSome(maybeRejection) ? maybeRejection.value._tag?.trim() : undefined;

  return {
    error: formatRpcError(maybeRejection),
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
    AdChangeOutcomeKnown: "Someone already said what happened to this change. Refresh the page.",
    AdRunningBudgetsUnread:
      "Peal hasn't read the campaigns that already run in this ad account. Try again after the next sync, within 30 minutes. If it stays, reconnect the account.",
    AdSpendCeilingExceeded:
      "This goes past the ad account's max daily budget per target or its monthly ceiling.",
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

  return "That didn't work. Try again.";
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
    tag === "WorkspaceListFull" ||
    tag === "WorkspacePostsFull" ||
    tag.endsWith("AlreadyExists")
  ) {
    return 409;
  }

  if (tag.startsWith("RateLimit")) {
    return 429;
  }

  if (tag === "SignInCheckUnavailable") {
    return 503;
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
    Effect.catch((error) => {
      const classified = classifyRpcFailure(error);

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
      while: (error) => {
        const { status } = classifyRpcFailure(error);

        return status === 0 || status === 429 || status >= 500;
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
    readonly options?: TargetOptions;
    readonly overrideParts?: ReadonlyArray<{
      readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
      readonly mediaIds: readonly string[];
      readonly text: string;
    }>;
    readonly failureReason?: string | null;
    readonly permalink?: string;
    readonly platform: SamplePost["platforms"][number];
    readonly platformPostId?: string | null;
    readonly socialAccountId?: string;
    readonly status?: string;
    readonly targetId?: string;
    readonly warnings?: readonly string[];
  }>;
  readonly title?: string;
};

type DomainPostsViewRecord = Readonly<Record<string, DomainPostSummaryEntry>>;

/**
 * What the composer shows of a network's settings comes from the first account there. The copy held
 * by this browser is used only when the server sent no account, never to fill in for a setting the
 * account doesn't have: it would show a private video that goes out public.
 */
const resolveInstagramFormat = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): SamplePost["instagramFormat"] => {
  const igTarget = targets.find((target) => target.platform === "instagram");
  if (igTarget === undefined) {
    return existing?.instagramFormat ?? "feed";
  }
  if (igTarget.options?.platform === "instagram" && igTarget.options.format === "story") {
    return "story";
  }

  // Instagram has no `reel` format: a reel is a feed video, and only this browser knows the choice.
  return existing?.instagramFormat === "reel" ? "reel" : "feed";
};

const resolveTiktokDeliveryMode = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): SamplePost["tiktokMode"] => {
  const tiktokTarget = targets.find((target) => target.platform === "tiktok");
  if (tiktokTarget === undefined) {
    return existing?.tiktokMode ?? "directPost";
  }

  return tiktokTarget.options?.platform === "tiktok" &&
    tiktokTarget.options.deliveryMode === "draftInbox"
    ? "draftInbox"
    : "directPost";
};

const resolveTiktokOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): ComposerTikTokOptions | undefined => {
  const tiktokTarget = targets.find((target) => target.platform === "tiktok");
  if (tiktokTarget === undefined) {
    return existing?.tiktokOptions;
  }
  const options = tiktokTarget.options;
  if (options?.platform !== "tiktok") {
    return undefined;
  }

  const resolved: ComposerTikTokOptions = {
    ...(options.disableComment !== undefined ? { allowComment: !options.disableComment } : {}),
    ...(options.disableDuet !== undefined ? { allowDuet: !options.disableDuet } : {}),
    ...(options.disableStitch !== undefined ? { allowStitch: !options.disableStitch } : {}),
    ...(options.brandContent !== undefined ? { brandContent: options.brandContent } : {}),
    ...(options.brandOrganic !== undefined ? { brandOrganic: options.brandOrganic } : {}),
    ...(options.commercialContent !== undefined
      ? { commercialContent: options.commercialContent }
      : {}),
    ...(options.photoTitle !== undefined ? { photoTitle: options.photoTitle } : {}),
    ...(options.privacyLevel !== undefined ? { privacyLevel: options.privacyLevel } : {}),
  };

  return Object.keys(resolved).length > 0 ? resolved : undefined;
};

const resolveYoutubeOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): ComposerYouTubeOptions | undefined => {
  const youtubeTarget = targets.find((target) => target.platform === "youtube");
  if (youtubeTarget === undefined) {
    return existing?.youtubeOptions;
  }
  const options = youtubeTarget.options;
  if (options?.platform !== "youtube") {
    return undefined;
  }

  const resolved: ComposerYouTubeOptions = {
    ...(options.madeForKids !== undefined ? { madeForKids: options.madeForKids } : {}),
    ...(options.privacy !== undefined ? { privacy: options.privacy } : {}),
  };

  return Object.keys(resolved).length > 0 ? resolved : undefined;
};

const resolveThreadsOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): ComposerThreadsOptions | undefined => {
  const threadsTarget = targets.find((target) => target.platform === "threads");
  if (threadsTarget === undefined) {
    return existing?.threadsOptions;
  }
  const options = threadsTarget.options;
  if (options?.platform !== "threads" || options.locationId === undefined) {
    return undefined;
  }

  return existing?.threadsOptions?.locationId === options.locationId
    ? existing.threadsOptions
    : { locationId: options.locationId };
};

const resolveOptionalPostPlatformOptions = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
) => {
  const threadsOptions = resolveThreadsOptions(targets, existing);
  const tiktokOptions = resolveTiktokOptions(targets, existing);
  const youtubeOptions = resolveYoutubeOptions(targets, existing);

  return {
    ...(threadsOptions !== undefined ? { threadsOptions } : {}),
    ...(tiktokOptions !== undefined ? { tiktokOptions } : {}),
    ...(youtubeOptions !== undefined ? { youtubeOptions } : {}),
  };
};

const resolveXOverrides = (
  parts: NonNullable<DomainPostSummaryEntry["parts"]>,
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  held: SamplePost | undefined,
) => {
  const existing = targets.some((target) => target.platform === "x") ? undefined : held;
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
  index: number,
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
    sortOrder: existing?.sortOrder ?? index + 1,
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

  return Array.match(collected, { onEmpty: () => undefined, onNonEmpty: () => collected });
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

const collectTargetOptionsByKey = (
  summaryTargets: DomainPostSummaryEntry["targets"],
  existing: SamplePost | undefined,
): TargetOptionsByKey | undefined => {
  if (summaryTargets === undefined) {
    return existing?.targetOptionsByKey;
  }

  return summaryTargets.some((target) => target.options !== undefined)
    ? Object.fromEntries(
        summaryTargets.map((target) => [
          `${target.platform}:${target.socialAccountId?.trim() ?? ""}`,
          target.options ?? { platform: target.platform },
        ]),
      )
    : undefined;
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

const networkNamesWithStatus = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  status: TargetOutcomeStatus,
): string | null => {
  const names = [
    ...new Set(
      targets
        .filter((target) => target.status === status)
        .map((target) => socialPlatformMeta[target.platform].label),
    ),
  ];
  const last = names.pop();
  if (last === undefined) {
    return null;
  }

  return Array.match(names, {
    onEmpty: () => last,
    onNonEmpty: () => `${names.join(", ")} and ${last}`,
  });
};

const failureReasonForSummary = (summary: DomainPostSummaryEntry): string | null => {
  const targets = summary.targets ?? [];
  if (summary.status === "partialFailure") {
    return `${networkNamesWithStatus(targets, "failed") ?? "Some networks"} didn't take this post.`;
  }

  if (summary.status === "unconfirmed") {
    return `${networkNamesWithStatus(targets, "unconfirmed") ?? "The network"} didn't confirm this post. Check there before you post it again, or it may go out twice.`;
  }

  return null;
};

type DomainPostTarget = NonNullable<DomainPostSummaryEntry["targets"]>[number];

/** Only web addresses: the page turns them into links. */
const isPublishedWithWebAddress = (
  target: DomainPostTarget,
): target is DomainPostTarget & { readonly permalink: string } =>
  target.status === "published" && target.permalink?.startsWith("https://") === true;

const collectLiveLinks = (
  targets: readonly DomainPostTarget[],
): NonNullable<SamplePost["liveLinks"]> =>
  pipe(
    targets,
    Array.filter(isPublishedWithWebAddress),
    Array.map(({ permalink, platform }) => ({ platform, url: permalink })),
  );

/** Why the network refused this account's copy. An older try's reason doesn't count any more. */
const refusalReasonOf = ({ failureReason, status }: DomainPostTarget): string | null => {
  const reason = failureReason?.trim() ?? "";

  return (status === "failed" || status === "unconfirmed") && reason.length > 0 ? reason : null;
};

/** What the network said about each account it refused, or took with something missing. */
const collectDeliveryNotes = (
  targets: readonly DomainPostTarget[],
): readonly TargetDeliveryNote[] =>
  pipe(
    targets,
    Array.map((target) => ({
      accountId: target.socialAccountId ?? "",
      failureReason: refusalReasonOf(target),
      platform: target.platform,
      warnings: target.warnings ?? [],
    })),
    Array.filter(
      ({ failureReason, warnings }) =>
        failureReason !== null || Array.isReadonlyArrayNonEmpty(warnings),
    ),
  );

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

/** What the server holds of a post and the composer does not show. */
const savedPostContent = (
  summary: DomainPostSummaryEntry,
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): Pick<SamplePost, "preservedParts" | "reviewContent" | "targetOptionsByKey"> => {
  const reviewContent = reviewContentOf(summary);
  const preservedParts =
    summary.parts !== undefined
      ? collectPreservedPostParts({ parts: summary.parts, targets })
      : existing?.preservedParts;
  const targetOptionsByKey = collectTargetOptionsByKey(summary.targets, existing);

  return {
    ...(reviewContent !== undefined ? { reviewContent } : {}),
    ...(preservedParts !== undefined ? { preservedParts } : {}),
    ...(targetOptionsByKey !== undefined ? { targetOptionsByKey } : {}),
  };
};

const mapDomainPostEntry = (
  id: string,
  summary: DomainPostSummaryEntry,
  index: number,
  existing: SamplePost | undefined,
  timeZone: string,
): SamplePost => {
  const targets = summary.targets ?? [];
  const platforms = globalThis.Array.from(new Set(targets.map((target) => target.platform)));
  const status = normalizePostStatus(summary.status);
  const copy = resolvePostCopy(summary, existing);
  const schedule = resolvePostSchedule(summary, existing, index, status, timeZone);
  const xOverrides = resolveXOverrides(summary.parts ?? [], targets, existing);
  const altTextByMediaId = resolvePostAltTextByMediaId(summary, existing);
  const targetFirstComments = collectTargetFirstComments(summary.targets, existing);
  const targetIdByKey = collectTargetIdByKey(summary.targets, existing);

  return {
    ...savedPostContent(summary, targets, existing),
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
    deliveryNotes: collectDeliveryNotes(targets),
    draftPreservedOnFailure: existing?.draftPreservedOnFailure ?? true,
    failureReason: failureReasonForSummary(summary) ?? existing?.failureReason ?? null,
    firstComment: resolveFirstComment(summary.targets, targetFirstComments, existing),
    id,
    instagramFormat: resolveInstagramFormat(targets, existing),
    linkedAdCampaignId: existing?.linkedAdCampaignId ?? null,
    liveLinks: collectLiveLinks(targets),
    liveVerified: summary.status === "published" || existing?.liveVerified === true,
    liveVerifiedNote: existing?.liveVerifiedNote ?? null,
    mediaIds: copy.mediaIds,
    platforms: Array.match(platforms, {
      onEmpty: () => existing?.platforms ?? [],
      onNonEmpty: () => platforms,
    }),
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
    .map(([id, summary], index) =>
      mapDomainPostEntry(id, summary, index, existingPostsById.get(id), timeZone),
    );
};

/** Adds where each post is live on Meta, which takes the accounts as well as the posts. */
export const withPublishedMetaTargets = (
  posts: readonly SamplePost[],
  {
    connections,
    postsById,
  }: {
    readonly connections: readonly SampleConnection[];
    readonly postsById: DomainPostsViewRecord;
  },
): readonly SamplePost[] =>
  posts.map((post) => ({
    ...post,
    publishedMetaTargets: publishedMetaTargetsOf(postsById[post.id]?.targets ?? [], connections),
  }));

interface LiveWorkspaceHydrationResult {
  readonly error: string | null;
  readonly failedSections: readonly WorkspaceHydrationSection[];
  readonly loadedSections: readonly WorkspaceHydrationSection[];
  readonly workspace: SampleWorkspace;
}

type CapturedViewRead<A> =
  | { readonly data: A; readonly ok: true }
  | { readonly error: string; readonly ok: false };

/** Past this, a read counts as failed, so a page offers to try again instead of loading forever. */
const HYDRATION_READ_TIMEOUT = "30 seconds";

const captureViewRead = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<CapturedViewRead<A>, never, R> =>
  effect.pipe(
    Effect.timeout(HYDRATION_READ_TIMEOUT),
    Effect.map((data): CapturedViewRead<A> => ({ data, ok: true })),
    Effect.catch((error) =>
      Effect.succeed<CapturedViewRead<A>>({
        error: classifyRpcFailure(error).error,
        ok: false,
      }),
    ),
  );

const nullWhenTooSlow = <A>(read: Promise<A | null>): Promise<A | null> =>
  Effect.runPromise(
    Effect.promise(() => read).pipe(
      Effect.timeoutOption(HYDRATION_READ_TIMEOUT),
      Effect.map(Option.getOrNull),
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
  sessionUser: BrowserSessionState["user"],
): SampleTeamMember => {
  if (sessionUser !== null && sessionUser.id === userId) {
    return {
      email: sessionUser.email,
      id: userId,
      name: sessionUser.name,
      role,
    };
  }

  return {
    email: known?.email ?? "",
    id: userId,
    name: known?.name ?? userId,
    role,
  };
};

const invitationValidity = (
  expiresAt: DateTime.Utc | null,
  nowMs: number,
  timeZone: string,
): string =>
  expiresAt === null || DateTime.toEpochMillis(expiresAt) <= nowMs
    ? "Expired. Send a new invitation."
    : `Expires ${formatDateTimeInZone(expiresAt, timeZone)}`;

const applyMembersViewData = (
  workspace: SampleWorkspace,
  baseWorkspace: SampleWorkspace,
  sessionUser: BrowserSessionState["user"],
  membersData: MembersViewData,
  profiles: EnterpriseStateValue["members"],
  nowMs: number,
): SampleWorkspace => {
  const existingById = new Map(baseWorkspace.members.map((item) => [item.id, item]));
  const profileById = new Map(profiles?.map((item) => [item.id, item]));
  const members: SampleTeamMember[] = Object.entries(membersData.members).map(([userId, role]) =>
    mapDomainMemberEntry(
      userId,
      role,
      profileById.get(userId) ?? existingById.get(userId),
      sessionUser,
    ),
  );
  const invitations: SampleInvitation[] = Object.entries(membersData.invitations).map(
    ([inviteId, inv]) => ({
      email: inv.email,
      id: inviteId,
      role: inv.role,
      validity: invitationValidity(
        invitationExpiry(inv),
        nowMs,
        membersData.timeZone ?? workspace.timezone,
      ),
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
    ([id, connection]) => {
      const expiresInDays =
        connection.tokenExpiresAt !== null
          ? Math.max(
              0,
              Math.round((DateTime.toEpochMillis(connection.tokenExpiresAt) - nowMs) / 86_400_000),
            )
          : null;

      return {
        expiresInDays,
        ...(connection.externalAccountId !== undefined
          ? { externalAccountId: connection.externalAccountId }
          : {}),
        handle: connection.handle,
        health: mapConnectionHealth(connection.status),
        id,
        ...(connection.loginKind !== undefined ? { loginKind: connection.loginKind } : {}),
        name: connection.displayName,
        paused: connection.paused === true,
        platform: connection.platform,
        xAnalyticsOptIn: connection.xAnalyticsOptIn,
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
    ...(prop.estimatedDailySpendDeltaCents !== undefined
      ? { estimatedDailySpendDeltaCents: prop.estimatedDailySpendDeltaCents }
      : {}),
    failureReason: prop.failureReason ?? null,
    lastRollbackError: prop.lastRollbackError ?? null,
    linkedPostId: links.linkedPostId,
    proposedDailyBudgetCents: prop.proposedDailyBudgetCents ?? 0,
    ...(prop.targetName !== undefined ? { targetName: prop.targetName } : {}),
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
      ...(account.externalAccountId !== undefined
        ? { externalAccountId: account.externalAccountId }
        : {}),
      id,
      ...(account.loginCustomerId !== undefined
        ? { loginCustomerId: account.loginCustomerId }
        : {}),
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

type OrganicPostRow = AnalyticsViewData["organicPosts"][string];

/** The last characters of a network's post id: enough to tell two posts without words apart. */
const shortPostId = (postId: string): string => postId.slice(-6);

/** What a person recognizes the post by. Its raw id says nothing, so only the end of it shows. */
const organicPostTitleOf = (
  key: string,
  row: OrganicPostRow,
  titleInPeal: string | undefined,
): string => {
  const caption = row.caption?.replaceAll(/\s+/gu, " ").trim() ?? "";

  return (
    [titleInPeal?.trim() ?? "", caption].find((title) => title.length > 0) ??
    `${socialPlatformMeta[row.platform].label} post ${shortPostId(row.externalPostId ?? key)}`
  );
};

export const toOrganicMetrics = (
  organicPosts: AnalyticsViewData["organicPosts"],
  { posts, timezone }: Pick<SampleWorkspace, "posts" | "timezone">,
): readonly SampleOrganicMetric[] => {
  const postTitleById = new Map(posts.map((post) => [post.id, post.title]));

  return Object.entries(organicPosts).map(([id, row]) => ({
    clicks: row.clicks ?? null,
    comments: row.comments,
    impressions: row.impressions,
    likes: row.likes,
    metricKey: id,
    origin: row.source,
    // The page turns it into a link, so nothing but a web address gets through.
    ...(row.permalink?.startsWith("https://") === true ? { permalink: row.permalink } : {}),
    platform: row.platform,
    postId: row.postId ?? id,
    postTitle: organicPostTitleOf(
      id,
      row,
      row.postId === null ? undefined : postTitleById.get(row.postId),
    ),
    publishedDate: formatDayInZone(row.publishedAt, timezone),
    quotes: row.quotes ?? null,
    reach: row.reach ?? null,
    saves: row.saves,
    shares: row.shares,
    views: row.views,
  }));
};

const applyAnalyticsViewData = (
  workspace: SampleWorkspace,
  analyticsData: AnalyticsViewData,
): SampleWorkspace => {
  const organicMetrics = toOrganicMetrics(analyticsData.organicPosts, workspace);
  const adCampaigns: SampleAdCampaign[] = Object.values(analyticsData.paidCampaigns).map((row) => ({
    adAccountId: row.adAccountId,
    attributionWindow: row.attributionWindow,
    ...(row.attributionWindowSource !== undefined
      ? { attributionWindowSource: row.attributionWindowSource }
      : {}),
    clicks: row.clicks,
    conversionAction: row.conversionAction,
    conversions: row.conversions,
    currency: row.currency,
    dailyBudgetCents: row.dailyBudgetCents ?? null,
    id: row.campaignId,
    impressions: row.impressions,
    linkedPostId: row.linkedPostId,
    name: row.campaignName ?? row.campaignId,
    network: row.network,
    spendCents: row.spendCents,
    status: row.campaignStatus ?? null,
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
    | "paymentOverdue"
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
    billingOverdue: data.paymentOverdue === true,
    byoXAppConfigured: data.byoXAppConfigured ?? workspace.byoXAppConfigured,
    cardOnFile: data.hasPaymentMethod ? (workspace.cardOnFile ?? "Card saved") : null,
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
      ([, left], [, right]) =>
        DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt),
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
    const maybeContentType = Schema.decodeUnknownOption(MediaType)(item.contentType);
    const contentType: MediaType = Option.isSome(maybeContentType)
      ? maybeContentType.value
      : "image/jpeg";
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
  const found = Array.isReadonlyArrayEmpty(missingIds)
    ? []
    : await fetchMediaByIdRemote(workspaceId, missingIds);

  return found === null
    ? workspace
    : { ...workspace, reviewMedia: toMediaAssets(workspace.posts, found) };
};

type ReviewBatchViews = (typeof WorkspaceReviews)["~state"]["batches"];

/**
 * How many answers of each kind still count. The list can leave out answers, and then says nothing
 * about them, so neither does this.
 */
const currentDecisionCounts = (
  batch: ReviewBatchViews[string],
  {
    decisions,
    outdatedCount,
  }: {
    readonly decisions: readonly SampleReviewBatchDecision[];
    readonly outdatedCount: number;
  },
): Pick<SampleReviewBatchSummary, "approvedCount" | "changesRequestedCount"> => {
  const { approvedCount, changesRequestedCount } = batch;
  if (approvedCount === undefined || changesRequestedCount === undefined) {
    return {};
  }

  if (batch.decisions === undefined) {
    return outdatedCount === 0 ? { approvedCount, changesRequestedCount } : {};
  }

  const current = decisions.filter(({ outdated }) => !outdated);
  const approved = current.filter(({ decision }) => decision === "approved").length;

  return { approvedCount: approved, changesRequestedCount: current.length - approved };
};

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
    const isOutdated = (postId: string, revision: number | undefined): boolean =>
      revision !== undefined && (posts[postId]?.revision ?? 0) > revision;
    const outdatedCount = Object.entries(batch.answeredRevisions ?? {}).filter(
      ([postId, revision]) => isOutdated(postId, revision),
    ).length;
    const decisions = Object.entries(batch.decisions ?? {}).map(
      ([postId, entry]): SampleReviewBatchDecision => ({
        comment: entry.commentPreview,
        ...(entry.commentTruncated === true ? { commentTruncated: true } : {}),
        decidedAt: DateTime.formatIso(entry.decidedAt),
        decision: entry.decision,
        outdated: isOutdated(postId, entry.revision),
        postId,
        reviewerName: entry.reviewerName,
        ...(entry.revision !== undefined ? { revision: entry.revision } : {}),
      }),
    );

    return {
      ...currentDecisionCounts(batch, { decisions, outdatedCount }),
      decidedCount: Math.max(0, batch.decidedCount - outdatedCount),
      ...(batch.decisions !== undefined ? { decisions } : {}),
      expiresAtLabel: formatDateTimeInZone(batch.expiresAt, timezone),
      id,
      postCount: batch.postCount,
      ...(batch.postIds !== undefined ? { postIds: [...batch.postIds] } : {}),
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
  apply: (workspace: SampleWorkspace, data: T) => SampleWorkspace,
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
  apply: (workspace: SampleWorkspace, data: T | null) => SampleWorkspace,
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
  apply: (workspace: SampleWorkspace, value: T) => SampleWorkspace,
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
    nullWhenTooSlow(fetchEnterpriseState(workspaceId)),
    nullWhenTooSlow(getByoXAppRemote(workspaceId)),
    nullWhenTooSlow(fetchWorkspaceMediaRemote(workspaceId)),
  ]);

  let acc: SectionAccum = {
    error: null,
    failedSections: [],
    loadedSections: [],
    workspace: { ...baseWorkspace },
  };

  acc = applyCoreRead(acc, "members", views.membersView, (workspace, data) =>
    applyMembersViewData(
      workspace,
      baseWorkspace,
      sessionUser,
      data,
      enterpriseState?.members,
      nowMs,
    ),
  );
  acc = applyCoreRead(acc, "connections", views.connectionsView, (workspace, data) =>
    applyConnectionsViewData(workspace, nowMs, data),
  );
  acc = applyCoreRead(acc, "reviews", views.reviewsView, (workspace, data) => ({
    ...workspace,
    reviewBatches: toReviewBatchSummaries(
      data.batches,
      views.postsView.ok ? (views.postsView.data?.posts ?? {}) : {},
      workspace.timezone,
    ),
  }));
  acc = applyCoreRead(acc, "keys", views.keysView, (workspace, data) => {
    if (workspace.apiKeys.length > 0) {
      return workspace;
    }
    const domainKeys = Object.entries(data.apiKeys).map(([id, key]) => ({
      createdAt: "Synced",
      id,
      lastUsedAt: "Active",
      name: key.label,
      prefix: key.prefix,
      scopes: [...key.scopes],
    }));

    return Array.match(domainKeys, {
      onEmpty: () => workspace,
      onNonEmpty: () => ({ ...workspace, apiKeys: domainKeys }),
    });
  });
  acc = applyCoreRead(acc, "posts", views.postsView, (workspace, data) => ({
    ...workspace,
    posts: withPublishedMetaTargets(
      mapDomainPostsViewToSamplePosts(data.posts, baseWorkspace.posts, workspace.timezone),
      { connections: workspace.connections, postsById: data.posts },
    ),
    postsSynced: true,
  }));
  acc = applyCoreRead(acc, "ads", views.adsView, (workspace, data) =>
    applyAdsViewData(workspace, baseWorkspace, data),
  );
  acc = applyCoreRead(acc, "analytics", views.analyticsView, (workspace, data) =>
    applyAnalyticsViewData(workspace, data),
  );
  acc = applyCoreRead(acc, "entitlements", views.entitlementsView, (workspace, data) =>
    applyEntitlementsViewData(workspace, data),
  );
  acc = applyQuietRead(acc, "queueSlots", views.queueSlotsView, applyQueueSlotsViewData);
  acc = applyQuietRead(acc, "webhooks", views.webhooksView, applyWebhooksViewData);
  acc = applyOptionalRead(acc, "byoXApp", byoXApp, (workspace, data) => ({
    ...workspace,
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
    workspace: {
      ...acc.workspace,
      ...recordSections(acc.workspace, acc.loadedSections, acc.failedSections),
      ...(hasCoreData ? { summaryOnly: false } : {}),
    },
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
          Effect.timeout(HYDRATION_READ_TIMEOUT),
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
  {
    options,
    socialAccountId,
    targetFirstComments,
    trimmedFirstComment,
    usedFallbackConnection,
  }: {
    readonly options?: TargetOptions | undefined;
    readonly socialAccountId: string;
    readonly targetFirstComments: readonly TargetFirstComment[] | undefined;
    readonly trimmedFirstComment: string;
    readonly usedFallbackConnection: boolean;
  },
): string | undefined => {
  const followUps = rulesFor(platform, options).followUps;
  if (followUps === undefined) {
    return undefined;
  }

  if (targetFirstComments !== undefined && Array.isReadonlyArrayNonEmpty(targetFirstComments)) {
    return firstCommentForTarget(
      platform,
      socialAccountId,
      targetFirstComments,
      usedFallbackConnection,
    );
  }

  return trimmedFirstComment.length > 0 && followUps.kind === "comment"
    ? trimmedFirstComment
    : undefined;
};

const resolveTargetOverrideParts = (input: {
  readonly accountId: string;
  readonly altTextField: { readonly altTextByMediaId?: Readonly<Record<string, string>> };
  readonly hasSelfReply: boolean;
  readonly options?: TargetOptions | undefined;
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

  if (input.hasSelfReply && rulesFor(input.platform, input.options).followUps?.kind !== "thread") {
    return [input.primaryPart];
  }

  return undefined;
};

export const buildPostPartsAndTargets = (input: {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly connections: readonly SampleConnection[];
  readonly existingTargetIdByKey?: Readonly<Record<string, string>> | undefined;
  readonly firstComment?: string | undefined;
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly loadedSettings?: LoadedSettings | undefined;
  readonly mediaIds: readonly string[];
  readonly platforms: readonly SocialPlatform[];
  readonly preservedParts?: PreservedPostParts | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly text: string;
  readonly threadFollowUp: string;
  readonly threadsOptions?: ComposerThreadsOptions | undefined;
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
    const { accountIds, targetedIds, usedFallbackConnection } = resolveTargetAccountsForPlatform(
      platform,
      input.connections,
      input.existingTargetIdByKey,
      input.targetFirstComments,
    );

    return accountIds.map((accountId) => {
      const options = targetOptionsToSave({
        accountId,
        loaded: input.loadedSettings,
        platform,
        settings: input,
        targetedIds,
        usedFallbackConnection,
      });
      const targetFirstComment = resolveTargetFirstComment(platform, {
        options,
        socialAccountId: accountId,
        targetFirstComments: input.targetFirstComments,
        trimmedFirstComment,
        usedFallbackConnection,
      });
      const overrideParts = resolveTargetOverrideParts({
        ...input,
        accountId,
        altTextField,
        hasSelfReply: parts.length > 1,
        options,
        platform,
        primaryPart,
        safeMediaIds,
        targetFirstComment,
        usedFallbackConnection,
      });

      return {
        ...(targetFirstComment !== undefined ? { firstComment: targetFirstComment } : {}),
        ...(options !== undefined ? { options } : {}),
        ...(overrideParts !== undefined ? { overrideParts } : {}),
        platform,
        socialAccountId: SocialAccountId.make(accountId),
        targetId: PostTargetId.make(
          targetIdFor(platform, { accountId, existing: input.existingTargetIdByKey }),
        ),
      };
    });
  });

  return { parts, targets };
};

export const savePostRpc = (input: {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  /** The approved revision to schedule as it is, without saving the composer's copy over it. */
  readonly approvedRevision?: number | undefined;
  readonly connections: readonly SampleConnection[];
  readonly editingPostId: string | null;
  readonly existingTargetIdByKey?: Readonly<Record<string, string>> | undefined;
  readonly firstComment?: string | undefined;
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly loadedSettings?: LoadedSettings | undefined;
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
  readonly threadsOptions?: ComposerThreadsOptions | undefined;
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
      error: "Connect one of these networks first.",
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
        revision =
          input.mode === "schedule" && input.approvedRevision !== undefined
            ? input.approvedRevision
            : yield* updatePost;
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
  { enabled, socialAccountId }: { readonly enabled: boolean; readonly socialAccountId: string },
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
  readonly specJson?: string | undefined;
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
          ...(input.specJson !== undefined ? { specJson: input.specJson } : {}),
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

export const resolveAdChangeOutcomeRpc = (input: {
  readonly outcome: "applied" | "notApplied";
  readonly proposalId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ResolveAdChangeOutcome(
        new ResolveAdChangeOutcome({
          outcome: input.outcome,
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
  { name, timeZone }: { readonly name: string; readonly timeZone: string },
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
  { role, userId }: { readonly role: WorkspaceRole; readonly userId: string },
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
}): Promise<
  RemoteResult<{
    readonly endpointId: string;
    /** `false` when the old endpoint still gets events, signed with the old secret. */
    readonly oldEndpointRevoked: boolean;
    readonly secret: string;
  }>
> => {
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
      // Peal shows the new secret once, so a failure here is reported next to it, not instead of it.
      const oldEndpointRevoked = yield* sendUntilFinished((commandId) =>
        client.RevokeWebhookEndpoint(
          new RevokeWebhookEndpoint({
            endpointId: WebhookEndpointId.make(input.oldEndpointId),
            workspaceId: wsId,
          }),
          { commandId, consistency: "strong", headers },
        ),
      ).pipe(
        Effect.as(true),
        Effect.catch((error) => Effect.succeed(classifyRpcFailure(error).status === 404)),
        Effect.catchDefect(() => Effect.succeed(false)),
      );

      return { endpointId: nextEndpointId, oldEndpointRevoked, secret: nextSecret };
    }),
  );
};

const normalizeMediaType = (mimeType: string): MediaType => {
  const maybeMediaType = Schema.decodeUnknownOption(MediaType)(mimeType);

  return Option.isSome(maybeMediaType) ? maybeMediaType.value : "image/png";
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
