import {
  AdChangeSheetDto,
  AdConnectSessionDto,
  ApiBadRequestError,
  ApiConflictError,
  ApiForbiddenError,
  ApiNotFoundError,
  ApiServiceUnavailableError,
  ApiUnauthorizedError,
  ApproveAdChange,
  BlueskyConnectionDto,
  ConfigureAdAccountWrites,
  ConnectSessionDto,
  CurrentActor,
  DisconnectAdAccount,
  InitiateMediaUploadDto,
  PealApi,
  PealPublicHttpApi,
  ProfileDto,
  ProposeAdChange,
  RejectAdChange,
  RetryTarget,
  ReviewPost,
  RollbackAdChange,
  TestWebhookDeliveryDto,
  maxValidationDiagnostics,
  requireWorkspaceAccess,
} from "@peal/domain";
import type {
  AdAccountSafetyDto,
  MemberActor,
  UpdateAdAccountSafetyPayload,
  ValidatePostPayload,
  WorkspaceAds,
} from "@peal/domain";
import type { AdChangeLimits, MetaBoostSpec } from "@peal/shared/Ads";
import {
  DEFAULT_AD_CHANGE_LIMITS,
  describeAdChange,
  evaluateBudgetDeltaPct,
  MetaBoostSpecJson,
  metaBoostTargetRef,
  normalizeGoogleCampaignTargetRef,
} from "@peal/shared/Ads";
import {
  OrganicAccountMetricSnapshot,
  OrganicPostMetricSnapshot,
  PaidAdDailyMetric,
} from "@peal/shared/Analytics";
import { dayRangeProblem, maxTimeSeriesDays } from "@peal/shared/AnalyticsTimeSeries";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ProfileId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { PostShape, PostTargetValidationIssue } from "@peal/shared/PostText";
import {
  hasXLink,
  postFormatOf,
  validatePostFollowUpRules,
  validatePostPart,
  validateTargetOptions,
} from "@peal/shared/PostText";
import { accountLimitReason, isXPostingUnavailableOnPlan } from "@peal/shared/Pricing";
import type { ApiScope } from "@peal/shared/Roles";
import { roleHasCapability } from "@peal/shared/Roles";
import type { TargetOptions, UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentOptionsIn } from "@peal/shared/TargetOptions";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import type {
  ConnectSessionRecord,
  ProfileRecord,
  UploadSessionRecord,
} from "../db/PlatformStore.ts";
import { makeMemoryPlatformStore, PlatformStore } from "../db/PlatformStore.ts";
import { downloadMedia, maxIngestBytes, withIngestSlot } from "../media/MediaIngest.ts";
import type {
  MediaStorageError,
  MediaStorageUnavailableError,
  MultipartPlan,
} from "../media/MediaStorage.ts";
import {
  losesLocalMedia,
  makeStorageHttpClient,
  MEDIA_STORAGE_REQUIRED,
  MediaStorage,
  MediaStorageMemory,
  MULTIPART_THRESHOLD_BYTES,
  sanitizeFilename,
} from "../media/MediaStorage.ts";
import { PublicHttp, validateOutboundUrl } from "../outbound/PublicHttp.ts";
import { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { StoredPosts } from "../runtime/StoredPosts.ts";
import { UnsentOptions } from "../runtime/UnsentOptions.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { buildCapabilitiesFromConfig, PostHogService } from "../telemetry/PostHogService.ts";
import { scheduleMediaDeletion } from "../workers/JobIds.ts";
import { WEBHOOK_MAX_ATTEMPTS } from "../workers/WebhookDeliveryWorker.ts";
import { enqueueWorkspaceWebhookEvent } from "../workers/WebhookEmitter.ts";
import { readOrganicTimeSeries, readPaidTimeSeries } from "./AnalyticsTimeSeriesReads.ts";
import { ConnectVisitorMetadataSchema } from "./DomainSync.ts";
import { INFRASTRUCTURE_FAILURES, randomTokenHex } from "./HttpHelpers.ts";
import { resolveAdAppCredentials } from "./oauth/descriptors.ts";
import type { BlueskyConnectFlowError } from "./OAuthConnectRoutes.ts";
import { connectBlueskyAppPasswordAccount } from "./OAuthConnectRoutes.ts";

const toProfileDto = (record: ProfileRecord): ProfileDto => ({
  createdAt: record.createdAt,
  displayName: record.displayName,
  externalId: record.externalId,
  id: record.id,
  metadata: record.metadata,
  organizationId: record.workspaceId,
  timeZone: record.timeZone,
  updatedAt: record.updatedAt,
});

const toConnectSessionDto = (session: ConnectSessionRecord): typeof ConnectSessionDto.Type => ({
  candidates: [...session.candidates],
  connectUrl: session.connectUrl,
  createdAt: session.createdAt,
  credentialsMode: session.credentialsMode,
  expiresAt: session.expiresAt,
  headless: session.headless,
  id: session.id,
  platform: session.platform,
  profileId: session.profileId,
  redirectUrl: session.redirectUrl,
  scopes: [...session.scopes],
  selectedAccountIds: [...session.selectedAccountIds],
  status: session.status,
  updatedAt: session.updatedAt,
});

const makeXAdsDisabledError = (xAdsEnabled: boolean) =>
  new ApiForbiddenError({
    error: {
      code: "FEATURE_DISABLED",
      hint: xAdsEnabled
        ? "Set X_ADS_CONSUMER_KEY and X_ADS_CONSUMER_SECRET to enable X Ads."
        : "Set X_ADS_ENABLED=true with approved X Ads partner credentials to enable X Ads.",
      message: xAdsEnabled
        ? "X Ads v12 is not configured on this deployment."
        : "X Ads v12 is disabled on this deployment.",
      retryable: false,
    },
  });

const upstreamUnavailable = (message: string) =>
  new ApiServiceUnavailableError({
    error: { code: "UPSTREAM_UNAVAILABLE", message, retryable: true },
  });

/**
 * Answers a store that didn't work with a retryable 503. Nothing is known about what was asked for,
 * so it is neither missing nor wrong. The real reason can hold SQL, so it is only logged.
 */
const orStoreUnavailable = <A, E extends { readonly _tag: string; readonly reason: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, ApiServiceUnavailableError, R> =>
  effect.pipe(
    Effect.tapError(({ _tag, reason }) =>
      Effect.logError("A store failed while answering a REST request").pipe(
        Effect.annotateLogs({ errorTag: _tag, reason }),
      ),
    ),
    Effect.mapError(() =>
      upstreamUnavailable("Peal couldn't complete this request right now. Try again in a moment."),
    ),
  );

/** Tells a file the caller described wrongly from storage that didn't work. */
const mediaApiErrors = {
  MediaStorageError: ({ reason }: MediaStorageError) =>
    Effect.fail(
      new ApiBadRequestError({
        error: { code: "INVALID_REQUEST", message: reason, retryable: false },
      }),
    ),
  MediaStorageUnavailableError: (error: MediaStorageUnavailableError) =>
    Effect.fail(error).pipe(orStoreUnavailable),
};

const mapBlueskyConnectError = (error: BlueskyConnectFlowError) =>
  Match.value(error).pipe(
    Match.when(
      { kind: "invalid_service_url" },
      ({ reason }) =>
        new ApiBadRequestError({
          error: {
            code: "INVALID_REQUEST",
            message: `serviceUrl must be a valid public HTTPS PDS endpoint: ${reason}`,
            retryable: false,
          },
        }),
    ),
    Match.when(
      { kind: "invalid_payload" },
      ({ reason }) =>
        new ApiBadRequestError({
          error: { code: "INVALID_REQUEST", message: reason, retryable: false },
        }),
    ),
    Match.when(
      { kind: "identity_mismatch" },
      ({ reason }) =>
        new ApiBadRequestError({
          error: { code: "INVALID_REQUEST", message: `${reason}.`, retryable: false },
        }),
    ),
    Match.when(
      { kind: "identity_unavailable" },
      () =>
        new ApiServiceUnavailableError({
          error: {
            code: "UPSTREAM_UNAVAILABLE",
            message: "Could not verify this Bluesky account. Try again in a moment.",
            retryable: true,
          },
        }),
    ),
    Match.when(
      { kind: "invalid_credentials" },
      () =>
        new ApiUnauthorizedError({
          error: {
            code: "UNAUTHORIZED",
            message: "Bluesky rejected the identifier or App Password.",
            retryable: false,
          },
        }),
    ),
    Match.when(
      { kind: "plan_limit_reached" },
      ({ maxSocialAccounts }) =>
        new ApiForbiddenError({
          error: {
            code: "FORBIDDEN_SCOPE",
            message: accountLimitReason(maxSocialAccounts),
            retryable: false,
          },
        }),
    ),
    Match.when(
      { kind: "upstream_error" },
      () =>
        new ApiServiceUnavailableError({
          error: {
            code: "UPSTREAM_ERROR",
            message: "Unexpected response from Bluesky PDS.",
            retryable: true,
          },
        }),
    ),
    Match.when({ kind: "plan_unavailable" }, () =>
      upstreamUnavailable("Peal couldn't read this workspace's plan. Try again in a moment."),
    ),
    Match.when({ kind: "vault_error" }, () =>
      upstreamUnavailable("Peal couldn't save this account right now. Try again in a moment."),
    ),
    Match.when(
      { kind: "connect_failed" },
      () =>
        new ApiServiceUnavailableError({
          error: {
            code: "UPSTREAM_UNAVAILABLE",
            message: "Failed to register Bluesky account in workspace.",
            retryable: true,
          },
        }),
    ),
    Match.exhaustive,
  );

const persistConnectVisitorToken = (
  maybeOpStore: Option.Option<OperationalStore["Service"]>,
  input: {
    readonly expiresAtMs: number;
    readonly metadata: typeof ConnectVisitorMetadataSchema.Type;
    readonly resourceId: string;
    readonly workspaceId: string;
  },
): Effect.Effect<void, ApiBadRequestError | ApiServiceUnavailableError> =>
  Option.match(maybeOpStore, {
    onNone: () => Effect.void,
    onSome: (opStore) =>
      Effect.gen(function* () {
        const tokenHash = yield* sha256Hex(input.resourceId);
        const metadataJson = yield* Schema.encodeEffect(ConnectVisitorMetadataSchema)(
          input.metadata,
        ).pipe(
          Effect.mapError(
            (error) =>
              new ApiBadRequestError({
                error: { code: "INVALID_REQUEST", message: String(error), retryable: false },
              }),
          ),
        );
        yield* opStore
          .saveVisitorToken({
            expiresAtMs: input.expiresAtMs,
            kind: "connect",
            metadataJson,
            resourceId: input.resourceId,
            revoked: false,
            tokenHash,
            workspaceId: input.workspaceId,
          })
          .pipe(orStoreUnavailable);
      }),
  });

const addDomainConnectedAccountIds = (
  ids: Set<string>,
  {
    auth,
    peal,
    workspaceId,
    platform,
  }: {
    readonly auth: AuthService["Service"];
    readonly peal: (typeof PealApi.Client)["Service"];
    readonly workspaceId: string;
    readonly platform: string;
  },
): Effect.Effect<void, ApiServiceUnavailableError> =>
  Effect.gen(function* () {
    const sysHeaders = yield* auth.internalSystemHeaders("finalize-connect-session");
    const connectionsView = yield* peal.WorkspaceConnections.get(WorkspaceId.make(workspaceId), {
      headers: sysHeaders,
    }).pipe(
      Effect.mapError(() =>
        upstreamUnavailable("Unable to read the connected accounts right now; please retry."),
      ),
    );
    if (connectionsView === null) {
      return;
    }
    for (const [accountId, summary] of Object.entries(connectionsView.connections)) {
      if (summary.platform === platform && summary.status !== "disconnected") {
        ids.add(accountId);
      }
    }
  });

const addTokenConnectedAccountIds = (
  ids: Set<string>,
  {
    opStore,
    workspaceId,
    platform,
  }: {
    readonly opStore: OperationalStore["Service"];
    readonly workspaceId: string;
    readonly platform: string;
  },
): Effect.Effect<void, ApiServiceUnavailableError> =>
  opStore.listWorkspaceTokens(workspaceId, "social").pipe(
    Effect.tap((tokens) =>
      Effect.sync(() => {
        for (const token of tokens) {
          if (token.platform === platform) {
            ids.add(token.accountRefId);
            ids.add(token.externalAccountId);
          }
        }
      }),
    ),
    Effect.asVoid,
    orStoreUnavailable,
  );

const collectConnectedSocialAccountIds = (input: {
  readonly auth: AuthService["Service"];
  readonly maybeOpStore: Option.Option<OperationalStore["Service"]>;
  readonly maybePealClient: Option.Option<(typeof PealApi.Client)["Service"]>;
  readonly platform: string;
  readonly workspaceId: string;
}): Effect.Effect<ReadonlySet<string>, ApiServiceUnavailableError> =>
  Effect.gen(function* () {
    const ids = new Set<string>();
    if (Option.isSome(input.maybePealClient)) {
      yield* addDomainConnectedAccountIds(ids, {
        auth: input.auth,
        peal: input.maybePealClient.value,
        workspaceId: input.workspaceId,
        platform: input.platform,
      });
    }
    if (Option.isSome(input.maybeOpStore)) {
      yield* addTokenConnectedAccountIds(ids, {
        opStore: input.maybeOpStore.value,
        workspaceId: input.workspaceId,
        platform: input.platform,
      });
    }

    return ids;
  });

const loadConnectSessionOrNotFound = (
  store: PlatformStore["Service"],
  { workspaceId, sessionId }: { readonly workspaceId: string; readonly sessionId: string },
): Effect.Effect<ConnectSessionRecord, ApiNotFoundError | ApiServiceUnavailableError> =>
  store.getConnectSession(workspaceId, sessionId).pipe(
    orStoreUnavailable,
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Connect session "${sessionId}" was not found.`,
                retryable: false,
              },
            }),
          ),
        onSome: Effect.succeed,
      }),
    ),
  );

const mapFinalizeSessionError = (
  sessionId: string,
  outcome:
    | { readonly kind: "not_found" }
    | { readonly kind: "expired" }
    | { readonly kind: "already_finalized"; readonly status: string },
) =>
  Match.value(outcome).pipe(
    Match.when(
      { kind: "not_found" },
      () =>
        new ApiNotFoundError({
          error: {
            code: "NOT_FOUND",
            message: `Connect session "${sessionId}" was not found.`,
            retryable: false,
          },
        }),
    ),
    Match.when(
      { kind: "expired" },
      () =>
        new ApiBadRequestError({
          error: {
            code: "INVALID_REQUEST",
            hint: "Create a new connect session via POST /v1/connect-sessions.",
            message: `Connect session "${sessionId}" has expired and cannot be finalized.`,
            retryable: false,
          },
        }),
    ),
    Match.when(
      { kind: "already_finalized" },
      ({ status }) =>
        new ApiConflictError({
          error: {
            code: "CONFLICT",
            message: `Connect session "${sessionId}" is already in terminal state "${status}".`,
            retryable: false,
          },
        }),
    ),
    Match.exhaustive,
  );

export const validateRedirectUrl = (rawUrl: string, allowInsecureLocalhost: boolean): boolean => {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      parsed.hash.length > 0 ||
      rawUrl.includes("#")
    ) {
      return false;
    }

    return (
      parsed.protocol === "https:" ||
      (allowInsecureLocalhost &&
        parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"))
    );
  } catch {
    return false;
  }
};

const OrganicPostJson = Schema.fromJsonString(OrganicPostMetricSnapshot);
const OrganicAccountJson = Schema.fromJsonString(OrganicAccountMetricSnapshot);
const PaidAdJson = Schema.fromJsonString(PaidAdDailyMetric);

/** A boost's details as the domain keeps them, or nothing for any other change. */
const boostDetailsOf = (
  boostSpec: MetaBoostSpec | undefined,
): Effect.Effect<{ readonly specJson?: string }> =>
  boostSpec === undefined
    ? Effect.succeed({})
    : Schema.encodeEffect(MetaBoostSpecJson)(boostSpec).pipe(
        Effect.orDie,
        Effect.map((specJson) => ({ specJson })),
      );

const JsonStringCodec = Schema.fromJsonString(Schema.Json);

const encodeJson = (value: Schema.Json): Effect.Effect<string> =>
  Schema.encodeEffect(JsonStringCodec)(value).pipe(Effect.orElseSucceed(() => "{}"));

const actorHasAdsRead = (actor: MemberActor): boolean =>
  actor.via._tag === "Session" || actor.via.scopes.includes("ads:read");

const humanSessionRequiredError = (actionLabel: string): ApiForbiddenError =>
  new ApiForbiddenError({
    error: {
      code: "HUMAN_SESSION_REQUIRED",
      hint: `Complete "${actionLabel}" in an interactive human browser session.`,
      message: `${actionLabel} requires an interactive human session; API keys and MCP tokens are forbidden.`,
      retryable: false,
    },
  });

type PealClient = (typeof PealApi.Client)["Service"];

/** Everything these calls fail with: what they reject, and what keeps them from being answered. */
type PostDomainCallError =
  | Effect.Error<ReturnType<PealClient["ReviewPost"] | PealClient["RetryTarget"]>>
  | Effect.Error<ReturnType<typeof requireWorkspaceAccess>>;

type DisconnectAdAccountError = Effect.Error<ReturnType<PealClient["DisconnectAdAccount"]>>;

type AdDomainCallError = Effect.Error<
  ReturnType<
    | PealClient["ApproveAdChange"]
    | PealClient["ConfigureAdAccountWrites"]
    | PealClient["ProposeAdChange"]
    | PealClient["RejectAdChange"]
    | PealClient["RollbackAdChange"]
  >
>;

const callerSignedOutError = () =>
  new ApiUnauthorizedError({
    error: {
      code: "UNAUTHORIZED",
      message: "Valid Bearer API key, OAuth token, or session cookie is required.",
      retryable: false,
    },
  });

const forbiddenError = (reason: string) =>
  new ApiForbiddenError({
    error: { code: "FORBIDDEN_SCOPE", message: reason, retryable: false },
  });

const postStateConflict = (postId: string, actionLabel: string) =>
  new ApiConflictError({
    error: {
      code: "CONFLICT",
      message: `Post "${postId}" is not in a state that allows "${actionLabel}".`,
      retryable: false,
    },
  });

const mapPostDomainError = (postId: string, error: PostDomainCallError, actionLabel: string) =>
  Match.value(error).pipe(
    Match.tag(
      "PostNotFound",
      () =>
        new ApiNotFoundError({
          error: {
            code: "NOT_FOUND",
            message: `Post "${postId}" was not found in this workspace.`,
            retryable: false,
          },
        }),
    ),
    Match.tag(
      "TargetNotFound",
      () =>
        new ApiNotFoundError({
          error: {
            code: "NOT_FOUND",
            message: `Target was not found on post "${postId}".`,
            retryable: false,
          },
        }),
    ),
    Match.tag("PostNotEditable", "TargetNotRetryable", () =>
      postStateConflict(postId, actionLabel),
    ),
    Match.tag(
      "PostContentChanged",
      ({ reason }) =>
        new ApiConflictError({ error: { code: "CONFLICT", message: reason, retryable: false } }),
    ),
    Match.tag("HumanSessionRequired", ({ action }) => humanSessionRequiredError(action)),
    Match.tag("Forbidden", ({ reason }) => forbiddenError(reason)),
    Match.tag("NotSignedIn", callerSignedOutError),
    Match.tag("SignInCheckUnavailable", ({ reason }) => upstreamUnavailable(reason)),
    Match.tag(...INFRASTRUCTURE_FAILURES, () =>
      upstreamUnavailable(`Unable to ${actionLabel} right now; please retry.`),
    ),
    Match.exhaustive,
  );

const mapDisconnectAdAccountError = (connectionId: string, error: DisconnectAdAccountError) =>
  Match.value(error).pipe(
    Match.tag(
      "AdAccountNotFound",
      () =>
        new ApiNotFoundError({
          error: {
            code: "NOT_FOUND",
            message: `Ad connection "${connectionId}" was not found in this workspace.`,
            retryable: false,
          },
        }),
    ),
    Match.tag(
      "HumanSessionRequired",
      () =>
        new ApiForbiddenError({
          error: {
            code: "HUMAN_SESSION_REQUIRED",
            message: "Disconnecting paid ad accounts requires an interactive human session.",
            retryable: false,
          },
        }),
    ),
    Match.tag("Forbidden", ({ reason }) => forbiddenError(reason)),
    Match.tag("NotSignedIn", callerSignedOutError),
    Match.tag("SignInCheckUnavailable", ({ reason }) => upstreamUnavailable(reason)),
    Match.tag(...INFRASTRUCTURE_FAILURES, () =>
      upstreamUnavailable("Unable to disconnect ad account right now; please retry."),
    ),
    Match.exhaustive,
  );

const amountMismatchError = () =>
  new ApiConflictError({
    error: {
      code: "CONFLICT",
      hint: "Read the Change Sheet again and approve its `proposedDailyBudgetMinorUnits`.",
      message:
        "The daily budget you approved is not the one this Change Sheet would set. Nothing was changed.",
      retryable: false,
    },
  });

/** Logs why a Change Sheet couldn't be read, or its stored copy saved, after the domain changed it. */
const logReadBackFailure =
  (changeSheetId: string) =>
  <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((error) =>
        Effect.logWarning("Could not read or save a Change Sheet the domain changed").pipe(
          Effect.annotateLogs({
            changeSheetId,
            errorTag: error._tag,
            ...("reason" in error ? { reason: error.reason } : {}),
          }),
        ),
      ),
    );

/**
 * Answers a rejection or rollback that went through but couldn't be read back. The Change Sheet
 * isn't missing. Sending the request again can't change anything twice: the domain rejects only a
 * pending sheet and rolls back only a verified one, and refuses the rest with a 409.
 */
const changeSheetUnreadError = (changeSheetId: string, change: string) =>
  new ApiServiceUnavailableError({
    error: {
      code: "UPSTREAM_UNAVAILABLE",
      hint: "Read the Change Sheet to see its status. Sending this request again is safe: it answers 409 when there is nothing left to do.",
      message: `Change Sheet "${changeSheetId}" ${change}, but Peal couldn't read it back.`,
      retryable: true,
    },
  });

const adDomainUnavailable = () =>
  upstreamUnavailable("Unable to complete paid ad domain operation right now; please retry.");

const mapDomainAdError = (
  context: {
    readonly adAccountId?: string;
    readonly changeSheetId?: string;
    readonly humanAction: string;
  },
  error: AdDomainCallError,
) =>
  Match.valueTags(error, {
    AdAccountNotFound: () =>
      new ApiNotFoundError({
        error: {
          code: "NOT_FOUND",
          message: `Ad account "${context.adAccountId ?? "unknown"}" was not found in this workspace.`,
          retryable: false,
        },
      }),
    WorkspaceListFull: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          hint: "Ask an owner to approve or reject some of the pending Change Sheets, then propose this one again.",
          message: "This workspace has as many Change Sheets waiting for an answer as it can.",
          retryable: false,
        },
      }),
    AdAccountDisconnectedError: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          message: `Ad account "${context.adAccountId ?? "unknown"}" is disconnected.`,
          retryable: false,
        },
      }),
    AdAccountCurrencyUnknown: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          hint: "Sync metrics or reconnect this ad account so its native ISO-4217 currency is verified before enabling or approving ad writes.",
          message: `Ad account "${context.adAccountId ?? "unknown"}" currency is unknown; ad writes are blocked until currency is resolved.`,
          retryable: false,
        },
      }),
    AdAccountNotApprovedForWrites: () =>
      new ApiForbiddenError({
        error: {
          code: "FORBIDDEN_SCOPE",
          hint: "Enable writes and configure spend ceilings via PATCH /v1/ads/accounts/{adAccountId} before approving changes.",
          message: "Ad account is read-only; human-approved writes must be enabled first.",
          retryable: false,
        },
      }),
    InvalidSpendCeiling: () =>
      new ApiBadRequestError({
        error: {
          code: "INVALID_REQUEST",
          hint: "Set monthlySpendCeilingMinorUnits >= dailyBudgetCapMinorUnits.",
          message: "dailyBudgetCapMinorUnits cannot exceed monthlySpendCeilingMinorUnits.",
          retryable: false,
        },
      }),
    AdSpendCeilingExceeded: () =>
      new ApiBadRequestError({
        error: {
          code: "SPEND_CEILING_EXCEEDED",
          hint: "Raise the account daily or monthly spend ceiling or lower the proposed budget.",
          message: "Proposed daily budget exceeds the ad account daily or monthly spend ceiling.",
          retryable: false,
        },
      }),
    AdChangeAmountMismatch: amountMismatchError,
    AdBudgetUnverified: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          hint: "Wait a minute and try again. If it keeps failing, reject this Change Sheet and propose the change again.",
          message:
            "Peal could not read this campaign's current daily budget from the ad network, so the change can't be approved.",
          retryable: true,
        },
      }),
    AdRunningBudgetsUnread: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          hint: "Peal reads them each time it syncs ad results, about every 30 minutes. If it keeps failing, reconnect the ad account.",
          message:
            "Peal has not read the daily budgets that already run in this ad account, so a change that adds spend can't go through yet.",
          retryable: true,
        },
      }),
    AdBudgetChangeLimitExceeded: () =>
      new ApiBadRequestError({
        error: {
          code: "SPEND_CEILING_EXCEEDED",
          hint: "Propose a smaller change, or have an owner raise `max24hBudgetDeltaPct` on the ad account.",
          message: "This would move the daily budget further than the account allows in 24 hours.",
          retryable: false,
        },
      }),
    AdCampaignCreationLimitReached: () =>
      new ApiBadRequestError({
        error: {
          code: "SPEND_CEILING_EXCEEDED",
          hint: "Wait until an earlier campaign is more than 24 hours old, or have an owner raise `maxCampaignsCreatedPer24h` on the ad account.",
          message: "This ad account already created as many campaigns as it may in 24 hours.",
          retryable: false,
        },
      }),
    ProposalAlreadyExists: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          message: `Change Sheet "${context.changeSheetId ?? "unknown"}" already exists.`,
          retryable: false,
        },
      }),
    ProposalNotFound: () =>
      new ApiNotFoundError({
        error: {
          code: "NOT_FOUND",
          message: `Change Sheet "${context.changeSheetId ?? "unknown"}" was not found.`,
          retryable: false,
        },
      }),
    ProposalNotPending: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          message: `Change Sheet "${context.changeSheetId ?? "unknown"}" is no longer pending approval.`,
          retryable: false,
        },
      }),
    ProposalNotVerified: () =>
      new ApiConflictError({
        error: {
          code: "CONFLICT",
          message: `Change Sheet "${context.changeSheetId ?? "unknown"}" must be verified on the ad network before it can be rolled back.`,
          retryable: false,
        },
      }),
    HumanSessionRequired: () => humanSessionRequiredError(context.humanAction),
    Forbidden: ({ reason }) => forbiddenError(reason),
    NotSignedIn: callerSignedOutError,
    SignInCheckUnavailable: ({ reason }) => upstreamUnavailable(reason),
    CommandIdReused: adDomainUnavailable,
    ConsistencyTimeout: adDomainUnavailable,
    RpcClientError: adDomainUnavailable,
  });

type SnapshotFilters = Pick<
  Parameters<PlatformStore["Service"]["listAnalyticsSnapshots"]>[0],
  "adAccountId" | "connectionId" | "from" | "platformOrNetwork" | "profileId" | "to"
>;

/** The filters a request has, without those it left out. */
const snapshotFilters = (query: {
  readonly [Filter in keyof SnapshotFilters]?: SnapshotFilters[Filter] | undefined;
}): SnapshotFilters => ({
  ...(query.adAccountId !== undefined ? { adAccountId: query.adAccountId } : {}),
  ...(query.connectionId !== undefined ? { connectionId: query.connectionId } : {}),
  ...(query.from !== undefined ? { from: query.from } : {}),
  ...(query.platformOrNetwork !== undefined ? { platformOrNetwork: query.platformOrNetwork } : {}),
  ...(query.profileId !== undefined ? { profileId: query.profileId } : {}),
  ...(query.to !== undefined ? { to: query.to } : {}),
});

const requireDayRange = (range: Parameters<typeof dayRangeProblem>[0]) =>
  Option.match(dayRangeProblem(range), {
    onNone: () => Effect.void,
    onSome: (message) =>
      Effect.fail(
        new ApiBadRequestError({ error: { code: "INVALID_REQUEST", message, retryable: false } }),
      ),
  });

/** The parts of `scope=organic` and `scope=paid` that would silently do nothing in the other. */
const requireScopeFilters = (query: {
  readonly adAccountId?: string | undefined;
  readonly origin?: string | undefined;
  readonly scope: "organic" | "paid";
}) => {
  const misplaced = query.scope === "organic" ? query.adAccountId : query.origin;
  if (misplaced === undefined) {
    return Effect.void;
  }

  return Effect.fail(
    new ApiBadRequestError({
      error: {
        code: "INVALID_REQUEST",
        message:
          query.scope === "organic"
            ? "`adAccountId` only goes with `scope=paid`."
            : "`origin` only goes with `scope=organic`.",
        retryable: false,
      },
    }),
  );
};

const parseCursorSeq = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim().length === 0) {
    return 0;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
};

interface PostValidationDiagnostic<P extends string = string> {
  readonly code: string;
  readonly message: string;
  readonly partIndex: number;
  readonly platform: P;
  readonly targetId: string;
}

interface ValidatedTargetParts {
  readonly issues: readonly PostTargetValidationIssue[];
  readonly xLinkPartIndices: readonly number[];
}

/**
 * Checks all parts and optional first comment against one platform's rules, yielding between
 * parts so a 25-part, 20k-character post cannot starve other requests.
 */
const validateTargetParts = (input: {
  readonly firstComment?: string | undefined;
  readonly options: TargetOptions | undefined;
  readonly parts: (typeof ValidatePostPayload.Type)["parts"];
  readonly platform: SocialPlatform;
}): Effect.Effect<ValidatedTargetParts> =>
  Effect.gen(function* () {
    const normalizedParts = input.parts.map((part) => ({
      media: part.media ?? [],
      text: part.text,
    }));
    const followUpCheck = validatePostFollowUpRules({
      firstComment: input.firstComment,
      options: input.options,
      parts: normalizedParts,
      platform: input.platform,
    });
    const issues: PostTargetValidationIssue[] = [];
    const xLinkPartIndices: number[] = [];

    yield* Effect.forEach(
      normalizedParts,
      (part, partIndex) =>
        Effect.map(Effect.yieldNow, () => {
          if (input.platform === "x" && hasXLink(part.text)) {
            xLinkPartIndices.push(partIndex);
          }
          if (partIndex < followUpCheck.partsToValidateCount) {
            for (const issue of validatePostPart(
              input.platform,
              part.text,
              part.media,
              input.options,
              partIndex > 0,
            )) {
              issues.push({ ...issue, partIndex });
            }
          }
        }),
      { concurrency: 1, discard: true },
    );

    for (const issue of followUpCheck.issues) {
      issues.push(issue);
    }

    return { issues, xLinkPartIndices };
  });

type ValidatedTarget = (typeof ValidatePostPayload.Type)["targets"][number];

interface Diagnostic {
  readonly code: string;
  readonly message: string;
}

/** What is wrong with the choice of an account, whatever the parts say. */
const targetIssues = (
  { options, platform, targetId }: ValidatedTarget,
  context: {
    readonly duplicateXTargetIds: ReadonlySet<string>;
    readonly post: PostShape;
    readonly unsentByPlatform: UnsentTargetOptions;
    readonly xTargetsUnavailable: boolean;
  },
): readonly Diagnostic[] => [
  ...(platform === "x" && context.xTargetsUnavailable
    ? [
        {
          code: "X_POSTS_NOT_INCLUDED",
          message:
            "The Free plan doesn't include X posts. Upgrade, or add your own X app in Settings → Billing.",
        },
      ]
    : []),
  ...(context.duplicateXTargetIds.has(targetId)
    ? [
        {
          code: "X_CROSS_ACCOUNT_DUPLICATE",
          message:
            "Multiple X targets share identical copy. X Automation Rules prohibit posting identical content across multiple X accounts; tailor each X target's copy.",
        },
      ]
    : []),
  ...validateTargetOptions(options, context.post),
  ...unsentOptionsIn(options, context.unsentByPlatform).map(({ message }) => ({
    code: "OPTION_NOT_SENT",
    message,
  })),
];

const YOUTUBE_NEEDS_A_PERSON: Diagnostic = {
  code: "YOUTUBE_HUMAN_APPROVAL_REQUIRED",
  message:
    "API/MCP YouTube posts enter PendingApproval and require interactive HumanSession approval before publish.",
};

const X_LINK_COST: Diagnostic = {
  code: "X_LINK_POST_COST_WARNING",
  message:
    "X outbound link posts incur $0.20/post on X API v2 Pay-Per-Use (blocked on Peal Cloud without BYO X App).",
};

/**
 * Checks every part against every target. A platform and post format always give the same
 * answer, so the parts are read once for each, however many accounts the post goes to.
 */
const collectPostValidation = Effect.fn(function* (
  payload: typeof ValidatePostPayload.Type,
  xTargetsUnavailable: boolean,
) {
  const unsentByPlatform = yield* UnsentOptions;
  const issues: PostValidationDiagnostic<SocialPlatform>[] = [];
  const warnings: PostValidationDiagnostic<SocialPlatform>[] = [];
  const validatedParts = new Map<string, ValidatedTargetParts>();
  const post: PostShape = {
    mediaTypes: payload.parts[0]?.media?.map(({ contentType }) => contentType),
    partCount: payload.parts.length,
    text: payload.parts[0]?.text,
  };

  const xTextKey = payload.parts.map((part) => part.text.trim()).join("\n");
  const xTargetIds = payload.targets
    .filter((target) => target.platform === "x")
    .map((target) => target.targetId);
  const duplicateXTargetIds = new Set(xTextKey.length > 0 ? xTargetIds.slice(1) : []);

  for (const target of payload.targets) {
    const { firstComment, options, platform, targetId } = target;
    const report = (
      list: PostValidationDiagnostic<SocialPlatform>[],
      partIndex: number,
      found: readonly Diagnostic[],
    ): void => {
      const room = Math.max(0, maxValidationDiagnostics - list.length);
      for (const { code, message } of found.slice(0, room)) {
        list.push({ code, message, partIndex, platform, targetId });
      }
    };

    report(
      issues,
      0,
      targetIssues(target, {
        duplicateXTargetIds,
        post,
        unsentByPlatform,
        xTargetsUnavailable,
      }),
    );
    report(warnings, 0, platform === "youtube" ? [YOUTUBE_NEEDS_A_PERSON] : []);

    const rulesKey = `${platform}:${postFormatOf(platform, options) ?? ""}:${firstComment?.trim() ?? ""}`;
    const targetValidation =
      validatedParts.get(rulesKey) ??
      (yield* validateTargetParts({ firstComment, options, parts: payload.parts, platform }));
    validatedParts.set(rulesKey, targetValidation);

    for (const issue of targetValidation.issues) {
      report(issues, issue.partIndex, [issue]);
    }
    for (const partIndex of targetValidation.xLinkPartIndices) {
      report(warnings, partIndex, [X_LINK_COST]);
    }
  }

  return { issues, valid: Array.isReadonlyArrayEmpty(issues), warnings };
});

const partitionAnalyticsDeltaItems = (
  items: readonly {
    readonly deltaSeq: number;
    readonly payloadJson: string;
    readonly scope: "organic_account" | "organic_post" | "paid_ad";
  }[],
  hasAdsRead: boolean,
) => {
  const organicPosts: OrganicPostMetricSnapshot[] = [];
  const organicAccounts: OrganicAccountMetricSnapshot[] = [];
  const paidAds: PaidAdDailyMetric[] = [];

  for (const row of items) {
    if (row.scope === "organic_post") {
      const maybeOrganicPost = Schema.decodeOption(OrganicPostJson)(row.payloadJson);
      if (Option.isSome(maybeOrganicPost)) {
        organicPosts.push({ ...maybeOrganicPost.value, deltaSeq: row.deltaSeq });
      }
    } else if (row.scope === "organic_account") {
      const maybeOrganicAccount = Schema.decodeOption(OrganicAccountJson)(row.payloadJson);
      if (Option.isSome(maybeOrganicAccount)) {
        organicAccounts.push({ ...maybeOrganicAccount.value, deltaSeq: row.deltaSeq });
      }
    } else if (hasAdsRead) {
      const maybePaidAd = Schema.decodeOption(PaidAdJson)(row.payloadJson);
      if (Option.isSome(maybePaidAd)) {
        paidAds.push({ ...maybePaidAd.value, deltaSeq: row.deltaSeq });
      }
    }
  }

  return { organicAccounts, organicPosts, paidAds };
};

/** The API key or MCP client behind a request, or `null` for a signed-in person. */
const credentialIdOf = (actor: MemberActor): string | null => {
  if (actor.via._tag === "Session") {
    return null;
  }

  return actor.via._tag === "ApiKey" ? actor.via.apiKeyId : actor.via.clientId;
};

type WorkspaceAdsState = (typeof WorkspaceAds)["~state"];
type AdProposalView = WorkspaceAdsState["proposals"][string];

/** The budgets on a Change Sheet, and how far apart they are, from what the server read. */
const changeSheetBudget = (proposal: AdProposalView, limits: AdChangeLimits) => {
  const currentDailyBudget = proposal.currentDailyBudgetCents ?? 0;
  const delta =
    proposal.kind === "updateBudget" &&
    currentDailyBudget > 0 &&
    proposal.proposedDailyBudgetCents !== undefined
      ? evaluateBudgetDeltaPct(
          {
            currentBudgetMinorUnits: currentDailyBudget,
            proposedBudgetMinorUnits: proposal.proposedDailyBudgetCents,
          },
          {
            learningPhaseWarnDeltaPct: limits.learningPhaseWarnDeltaPct,
          },
        )
      : null;

  return {
    budgetDeltaPct: delta?.deltaPct ?? null,
    currentDailyBudgetMinorUnits: currentDailyBudget > 0 ? currentDailyBudget : null,
    learningPhaseWarning: delta?.triggersLearningPhaseWarning ?? false,
    proposedDailyBudgetMinorUnits: proposal.proposedDailyBudgetCents ?? null,
  };
};

/** Why the change or its last rollback failed. */
const changeSheetFailures = ({
  failureReason = null,
  lastRollbackError = null,
}: AdProposalView) => ({ failureReason, lastRollbackError });

/** Who proposed a Change Sheet. Only older ones fall back to what the store kept. */
const changeSheetProposer = (proposal: AdProposalView, stored: AdChangeSheetDto | undefined) => ({
  proposedBy: proposal.proposedByUserId ?? stored?.proposedBy ?? "unknown",
  proposedByCredentialId: proposal.proposedByCredentialId ?? null,
  proposedByKind: proposal.proposedByKind ?? stored?.proposedByKind ?? "agent",
});

type ChosenAdChangeLimits = {
  readonly [Limit in keyof AdChangeLimits]?: AdChangeLimits[Limit] | undefined;
};

/** Every limit, with the earlier one for each that a request leaves out. */
const limitsAfter = (chosen: ChosenAdChangeLimits, earlier: AdChangeLimits): AdChangeLimits => ({
  learningPhaseWarnDeltaPct: chosen.learningPhaseWarnDeltaPct ?? earlier.learningPhaseWarnDeltaPct,
  max24hBudgetDeltaPct: chosen.max24hBudgetDeltaPct ?? earlier.max24hBudgetDeltaPct,
  maxCampaignsCreatedPer24h: chosen.maxCampaignsCreatedPer24h ?? earlier.maxCampaignsCreatedPer24h,
});

/** Only the limits a request names, so the account keeps the others. */
const namedLimits = ({
  learningPhaseWarnDeltaPct,
  max24hBudgetDeltaPct,
  maxCampaignsCreatedPer24h,
}: ChosenAdChangeLimits): Partial<AdChangeLimits> => ({
  ...(learningPhaseWarnDeltaPct !== undefined ? { learningPhaseWarnDeltaPct } : {}),
  ...(max24hBudgetDeltaPct !== undefined ? { max24hBudgetDeltaPct } : {}),
  ...(maxCampaignsCreatedPer24h !== undefined ? { maxCampaignsCreatedPer24h } : {}),
});

/** Normalizes Google campaign targetRefs on REST ingress while blocking cross-account IDs. */
const resolveGoogleProposedTargetRef = ({
  domainExternalAccountId,
  kind,
  network,
  targetRef,
}: {
  readonly domainExternalAccountId: string | undefined;
  readonly kind: string;
  readonly network: string;
  readonly targetRef: string;
}): Effect.Effect<string, ApiBadRequestError> => {
  if (
    network !== "google" ||
    domainExternalAccountId === undefined ||
    kind === "boostOrganicPost" ||
    kind === "createPausedCampaign"
  ) {
    return Effect.succeed(targetRef);
  }

  const normalized = normalizeGoogleCampaignTargetRef(targetRef, domainExternalAccountId);

  return normalized.ok
    ? Effect.succeed(normalized.canonical)
    : Effect.fail(
        new ApiBadRequestError({
          error: {
            code: "INVALID_REQUEST",
            hint: "Use a numeric Google Ads campaign ID or customers/<customerId>/campaigns/<campaignId> belonging to this account.",
            message: normalized.reason,
            retryable: false,
          },
        }),
      );
};

/**
 * How far a proposal moves the budget its caller says runs now, and whether that restarts the ad
 * network's learning phase. It refuses nothing: the 24-hour limit counts from the budget of 24 hours
 * ago, which the caller doesn't send, so the domain checks it when an owner approves.
 */
const evaluateProposedBudgetDelta = (
  payload: {
    readonly currentDailyBudgetMinorUnits?: number | undefined;
    readonly kind: string;
    readonly proposedDailyBudgetMinorUnits?: number | undefined;
  },
  { learningPhaseWarnDeltaPct }: AdChangeLimits,
) => {
  if (
    payload.kind !== "updateBudget" ||
    payload.currentDailyBudgetMinorUnits === undefined ||
    payload.proposedDailyBudgetMinorUnits === undefined
  ) {
    return { budgetDeltaPct: null, learningPhaseWarning: false };
  }

  const { deltaPct, triggersLearningPhaseWarning } = evaluateBudgetDeltaPct(
    {
      currentBudgetMinorUnits: payload.currentDailyBudgetMinorUnits,
      proposedBudgetMinorUnits: payload.proposedDailyBudgetMinorUnits,
    },
    { learningPhaseWarnDeltaPct },
  );

  return { budgetDeltaPct: deltaPct, learningPhaseWarning: triggersLearningPhaseWarning };
};

/**
 * Thin REST handlers for `PublicRestGroup` endpoints mounted inside `PealPublicHttpApi`.
 * Dependencies are resolved once at Layer construction so per-request `ReqR` stays `never`.
 */
export const PublicRestHandlersLive = HttpApiBuilder.group(
  PealPublicHttpApi,
  "rest",
  Effect.fn(function* (handlers) {
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const maybePealClient = yield* Effect.serviceOption(PealApi.Client);
    const maybeCommitted = yield* Effect.serviceOption(CommittedDomain);
    const maybeStoredPosts = yield* Effect.serviceOption(StoredPosts);
    const maybePosthog = yield* Effect.serviceOption(PostHogService);
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);
    const maybeOpStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const maybeHttpClient = yield* Effect.serviceOption(HttpClient.HttpClient);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const fallbackStore = yield* makeMemoryPlatformStore;
    const fallbackMedia = yield* Effect.provide(MediaStorage, MediaStorageMemory);
    const store = Option.isSome(maybePlatformStore) ? maybePlatformStore.value : fallbackStore;
    const mediaStorage = Option.isSome(maybeMediaStorage) ? maybeMediaStorage.value : fallbackMedia;
    const storageHttpClient = Option.match(maybePublicHttp, {
      onNone: () => maybeHttpClient,
      onSome: (publicHttp) => Option.some(makeStorageHttpClient(publicHttp)),
    });
    const storageClientInput = Option.isSome(storageHttpClient)
      ? { httpClient: storageHttpClient.value }
      : {};

    const requireMediaStorage = losesLocalMedia(config)
      ? Effect.fail(
          new ApiServiceUnavailableError({
            error: {
              code: "UPSTREAM_UNAVAILABLE",
              message: MEDIA_STORAGE_REQUIRED,
              retryable: false,
            },
          }),
        )
      : Effect.void;

    /**
     * Runs a request once for its `Idempotency-Key`. It finishes when the sender hangs up too: that is
     * when they send it again, and a change left halfway would be made a second time.
     */
    const withIdempotency = <A, E>(
      input: {
        readonly headers: Headers.Headers;
        readonly method: string;
        readonly path: string;
        readonly payload: Schema.Json;
        readonly responseCodec: Schema.Codec<A, unknown>;
        readonly workspaceId: string;
      },
      execute: Effect.Effect<A, E>,
    ): Effect.Effect<A, E | ApiConflictError | ApiServiceUnavailableError> =>
      Effect.gen(function* () {
        const rawKey = input.headers["idempotency-key"];
        const key = rawKey !== undefined ? rawKey.trim() : "";
        if (key.length === 0) {
          return yield* execute;
        }

        const encodedPayload = yield* encodeJson(input.payload);
        const requestHash = yield* sha256Hex(encodedPayload);
        const reservation = yield* store
          .reserveIdempotencyKey({
            key,
            method: input.method,
            path: input.path,
            requestHash,
            workspaceId: input.workspaceId,
          })
          .pipe(orStoreUnavailable);

        if (reservation.kind === "conflict") {
          return yield* new ApiConflictError({
            error: {
              code: "IDEMPOTENCY_KEY_CONFLICT",
              message: `Idempotency-Key "${key}" was already used with a different request payload.`,
              retryable: false,
            },
          });
        }

        if (reservation.kind === "in_flight") {
          return yield* new ApiConflictError({
            error: {
              code: "IDEMPOTENCY_KEY_CONFLICT",
              hint: "Wait for the in-flight request with this Idempotency-Key to complete, then retry.",
              message: `A request with Idempotency-Key "${key}" is currently in progress.`,
              retryable: true,
            },
          });
        }

        if (reservation.kind === "replay") {
          const maybeResponse = Schema.decodeOption(Schema.fromJsonString(input.responseCodec))(
            reservation.responseJson,
          );
          // It went through, so running it again would do it twice.
          return yield* Effect.fromOption(maybeResponse).pipe(
            Effect.mapError(
              () =>
                new ApiConflictError({
                  error: {
                    code: "IDEMPOTENCY_KEY_CONFLICT",
                    message: `The request with Idempotency-Key "${key}" went through, but Peal can't show its response again.`,
                    retryable: false,
                  },
                }),
            ),
          );
        }

        const result = yield* execute.pipe(
          Effect.onError(() =>
            store
              .releaseIdempotencyKey({
                key,
                method: input.method,
                path: input.path,
                workspaceId: input.workspaceId,
              })
              .pipe(Effect.ignore),
          ),
        );

        const encodedResponse = yield* Schema.encodeEffect(
          Schema.fromJsonString(input.responseCodec),
        )(result).pipe(Effect.orElseSucceed(() => "{}"));

        yield* store
          .storeIdempotencyResponse({
            key,
            method: input.method,
            path: input.path,
            requestHash,
            responseJson: encodedResponse,
            statusCode: 200,
            workspaceId: input.workspaceId,
          })
          .pipe(Effect.ignore);

        return result;
      }).pipe(Effect.uninterruptible);

    const requireWorkspace = (
      headers: Headers.Headers,
      options: {
        readonly humanSessionAction?: string;
        readonly requiredApiScope?: ApiScope;
        readonly requiredCapability: string;
      },
    ) =>
      auth.resolveHeaders(headers).pipe(
        Effect.catchTags({
          NotSignedIn: () => Effect.fail(callerSignedOutError()),
          SignInCheckUnavailable: ({ reason }) => Effect.fail(upstreamUnavailable(reason)),
        }),
        Effect.flatMap((actor) => {
          if (actor._tag !== "Member") {
            return Effect.fail(
              new ApiForbiddenError({
                error: {
                  code: "FORBIDDEN_SCOPE",
                  message: "Workspace-scoped credentials are required for this endpoint.",
                  retryable: false,
                },
              }),
            );
          }

          if (options.humanSessionAction !== undefined && actor.via._tag !== "Session") {
            return Effect.fail(humanSessionRequiredError(options.humanSessionAction));
          }

          if (
            options.requiredApiScope !== undefined &&
            actor.via._tag !== "Session" &&
            !actor.via.scopes.includes(options.requiredApiScope)
          ) {
            return Effect.fail(
              new ApiForbiddenError({
                error: {
                  code: "FORBIDDEN_SCOPE",
                  hint: `Grant the \`${options.requiredApiScope}\` scope on your API key or OAuth MCP token.`,
                  message: `This endpoint requires the \`${options.requiredApiScope}\` scope.`,
                  retryable: false,
                },
              }),
            );
          }

          if (!roleHasCapability(actor.role, options.requiredCapability)) {
            return Effect.fail(
              new ApiForbiddenError({
                error: {
                  code: "FORBIDDEN_SCOPE",
                  message: `Missing required workspace capability "${options.requiredCapability}".`,
                  retryable: false,
                },
              }),
            );
          }

          return Effect.succeed({ actor, workspaceId: actor.workspaceId });
        }),
      );

    // Validation still answers when billing can't be read; the publish worker makes the final check.
    const isXUnavailableForWorkspace = (
      workspaceId: string,
      headers: Headers.Headers,
    ): Effect.Effect<boolean> =>
      Option.isSome(maybePealClient)
        ? maybePealClient.value.WorkspaceEntitlements.get(WorkspaceId.make(workspaceId), {
            headers,
          }).pipe(
            Effect.map((view) => view !== null && isXPostingUnavailableOnPlan(view)),
            Effect.orElseSucceed(() => false),
          )
        : Effect.succeed(false);

    const MEDIA_MIME_BY_EXTENSION = new Map<string, string>([
      [".gif", "image/gif"],
      [".jpeg", "image/jpeg"],
      [".jpg", "image/jpeg"],
      [".mov", "video/quicktime"],
      [".mp4", "video/mp4"],
      [".pdf", "application/pdf"],
      [".png", "image/png"],
      [".webp", "image/webp"],
    ]);

    const isSupportedMediaMimeType = (mimeType: string): boolean => {
      const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
      return (
        normalized.startsWith("image/") ||
        normalized.startsWith("video/") ||
        normalized === "application/pdf"
      );
    };

    const inferMediaMimeTypeFromName = (name: string): string | undefined => {
      const lastDot = name.lastIndexOf(".");
      if (lastDot < 0) {
        return undefined;
      }

      return MEDIA_MIME_BY_EXTENSION.get(name.slice(lastDot).toLowerCase());
    };

    const emitMediaReadyWebhookBestEffort = (input: {
      readonly contentType: string;
      readonly mediaId: string;
      readonly occurredAt: DateTime.Utc;
      readonly opStore: OperationalStore["Service"];
      readonly workspaceId: string;
    }): Effect.Effect<void> => {
      const maybeWorkspaceId = Schema.decodeOption(WorkspaceId)(input.workspaceId);
      const maybeMediaId = Schema.decodeOption(MediaAssetId)(input.mediaId);
      if (Option.isNone(maybeWorkspaceId) || Option.isNone(maybeMediaId)) {
        return Effect.logWarning(
          "Skipped media.ready webhook: invalid workspaceId or mediaId",
        ).pipe(
          Effect.annotateLogs({
            mediaId: input.mediaId,
            workspaceId: input.workspaceId,
          }),
        );
      }

      return enqueueWorkspaceWebhookEvent({
        event: {
          data: {
            contentType: input.contentType,
            mediaId: maybeMediaId.value,
          },
          type: "media.ready",
        },
        eventIdentity: "ready",
        occurredAt: input.occurredAt,
        subjectId: maybeMediaId.value,
        workspaceId: maybeWorkspaceId.value,
      }).pipe(
        Effect.provideService(OperationalStore, input.opStore),
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.logWarning("Failed to enqueue media.ready webhook").pipe(
            Effect.annotateLogs({
              errorTag: error._tag,
              mediaId: input.mediaId,
              reason: error.reason,
              workspaceId: input.workspaceId,
            }),
          ),
        ),
      );
    };

    /** The sizes a multipart upload was started with; they bound every part and the whole file. */
    const multipartPlanOf = (
      pending: UploadSessionRecord,
    ): Effect.Effect<MultipartPlan, ApiConflictError> =>
      pending.byteSize !== undefined && pending.partSizeBytes !== undefined
        ? Effect.succeed({ byteSize: pending.byteSize, partSizeBytes: pending.partSizeBytes })
        : Effect.fail(
            new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Media upload "${pending.mediaId}" was started before part sizes were recorded. Start a new upload.`,
                retryable: false,
              },
            }),
          );

    const claimUpload = Effect.fnUntraced(function* (input: {
      readonly mediaId: string;
      readonly targetStatus: "aborting" | "completing";
      readonly workspaceId: string;
    }) {
      const claimed = yield* store.claimUploadSessionTransition(input).pipe(orStoreUnavailable);

      if (claimed.kind === "not_found") {
        return yield* new ApiNotFoundError({
          error: {
            code: "NOT_FOUND",
            message: `Pending media upload "${input.mediaId}" was not found.`,
            retryable: false,
          },
        });
      }

      if (claimed.kind === "conflict") {
        const action = input.targetStatus === "completing" ? "completed" : "aborted";

        return yield* new ApiConflictError({
          error: {
            code: "CONFLICT",
            message: `Media upload "${input.mediaId}" cannot be ${action} from status "${claimed.status}".`,
            retryable: false,
          },
        });
      }

      return claimed.session;
    });

    /**
     * Holds an open upload while `work` ends it, and records the status `work` answers. The upload
     * reopens when `work` fails or its request is cut off, so sending the request again can finish it.
     */
    const endUpload = <E>(
      input: {
        readonly mediaId: string;
        readonly targetStatus: "aborting" | "completing";
        readonly workspaceId: string;
      },
      work: (pending: UploadSessionRecord) => Effect.Effect<"aborted" | "completed", E>,
    ) =>
      Effect.acquireUseRelease(
        claimUpload(input),
        (pending) => work(pending).pipe(Effect.map((status) => ({ pending, status }))),
        (_pending, exit) =>
          store
            .finalizeUploadSession({
              mediaId: input.mediaId,
              nextStatus: Exit.isSuccess(exit) ? exit.value.status : "open",
              workspaceId: input.workspaceId,
            })
            .pipe(Effect.ignore),
      );

    const persistCompletedUploadAsset = (
      pending: UploadSessionRecord,
      workspaceId: string,
    ): Effect.Effect<void, ApiConflictError | ApiServiceUnavailableError> =>
      Option.match(maybeOpStore, {
        onNone: () => Effect.void,
        onSome: (opStore) =>
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const now = DateTime.makeUnsafe(nowMs);
            const byteSize = pending.byteSize ?? 0;
            const fallbackFileName = pending.objectKey.split("/").pop() ?? "asset.bin";
            const fileName = pending.fileName ?? fallbackFileName;
            const contentType =
              pending.mimeType ??
              inferMediaMimeTypeFromName(fileName) ??
              "application/octet-stream";
            const registered = yield* opStore
              .saveMediaAsset({
                byteSize,
                contentType,
                createdAtIso: DateTime.formatIso(now),
                fileName,
                mediaAssetId: pending.mediaId,
                objectKey: pending.objectKey,
                publicUrl: pending.publicUrl,
                workspaceId,
              })
              .pipe(
                Effect.flatMap((outcome) =>
                  outcome === "saved"
                    ? Effect.succeed(true)
                    : opStore
                        .getMediaAsset(workspaceId, pending.mediaId)
                        .pipe(Effect.map((saved) => saved?.objectKey === pending.objectKey)),
                ),
                orStoreUnavailable,
              );

            // The id may already be registered for this same upload, never for another or deleted file.
            if (!registered) {
              return yield* new ApiConflictError({
                error: {
                  code: "CONFLICT",
                  message: `Media "${pending.mediaId}" was deleted or names another file. Start a new upload.`,
                  retryable: false,
                },
              });
            }

            yield* emitMediaReadyWebhookBestEffort({
              contentType,
              mediaId: pending.mediaId,
              occurredAt: now,
              opStore,
              workspaceId,
            });
          }),
      });

    const loadWorkspacePostOrNotFound = (
      actor: MemberActor,
      { workspaceId, postIdRaw }: { readonly workspaceId: string; readonly postIdRaw: string },
    ) =>
      Effect.gen(function* () {
        if (Option.isNone(maybePealClient) || Option.isNone(maybeCommitted)) {
          return yield* new ApiServiceUnavailableError({
            error: {
              code: "UPSTREAM_UNAVAILABLE",
              message: "Domain runtime is not configured on this server.",
              retryable: true,
            },
          });
        }

        const peal = maybePealClient.value;
        const wsId = WorkspaceId.make(workspaceId);
        const postId = PostId.make(postIdRaw);

        yield* requireWorkspaceAccess(wsId, "workspace:read", "workspace:read").pipe(
          Effect.provideService(CurrentActor, actor),
          Effect.mapError((error) => mapPostDomainError(postIdRaw, error, "load post")),
        );

        // A post of another workspace is answered like one that never existed.
        const post = yield* maybeCommitted.value.post(postId);
        if (post._tag === "Absent" || post.workspaceId !== wsId) {
          return yield* new ApiNotFoundError({
            error: {
              code: "NOT_FOUND",
              message: `Post "${postIdRaw}" was not found in this workspace.`,
              retryable: false,
            },
          });
        }

        return { peal, post, postId, wsId };
      });

    const readWorkspaceAdsOr503 = (
      workspaceId: string,
      headers: Headers.Headers,
      message: string,
    ) =>
      Option.isSome(maybePealClient)
        ? maybePealClient.value.WorkspaceAds.get(WorkspaceId.make(workspaceId), { headers }).pipe(
            Effect.mapError(
              () =>
                new ApiServiceUnavailableError({
                  error: {
                    code: "UPSTREAM_UNAVAILABLE",
                    message,
                    retryable: true,
                  },
                }),
            ),
          )
        : Effect.succeed(null);

    /**
     * The ads of the workspace with this Change Sheet among them. `WorkspaceAds` only lists the last
     * ones, so one that left the list is read by itself: the stored sheet doesn't know how a change
     * that was answered in the app ended.
     */
    const withChangeSheet = Effect.fnUntraced(function* (
      view: WorkspaceAdsState | null,
      {
        workspaceId,
        changeSheetId,
      }: { readonly workspaceId: string; readonly changeSheetId: string },
    ) {
      const maybeProposalId = Schema.decodeOption(AdChangeProposalId)(changeSheetId);
      if (
        view === null ||
        view.proposals[changeSheetId] !== undefined ||
        Option.isNone(maybeCommitted) ||
        Option.isNone(maybeProposalId)
      ) {
        return view;
      }
      const proposal = yield* maybeCommitted.value.adChangeProposal(maybeProposalId.value);
      if (proposal._tag === "Absent" || proposal.workspaceId !== workspaceId) {
        return view;
      }
      // What the proposer claimed is only kept with the proposal.
      const { estimatedDailySpendDeltaCents: _, ...recorded } = proposal;
      const { budgetRef, dailyBudgetCents } = proposal.liveBudget;
      const currency = view.accounts[proposal.adAccountId]?.currency;

      return {
        ...view,
        proposals: {
          ...view.proposals,
          [changeSheetId]: {
            ...recorded,
            ...describeAdChange({ ...proposal, currency }),
            // Until the ad network's budget was read, there is none to show.
            ...(budgetRef === "" ? {} : { currentDailyBudgetCents: dailyBudgetCents }),
          },
        },
      } satisfies WorkspaceAdsState;
    });

    /** The ad account a Change Sheet is about, from the domain or from the stored sheet. */
    const findChangeSheetAccountId = ({
      workspaceId,
      changeSheetId,
      headers,
    }: {
      readonly workspaceId: string;
      readonly changeSheetId: string;
      readonly headers: Headers.Headers;
    }) =>
      Effect.gen(function* () {
        const adsView = yield* readWorkspaceAdsOr503(
          workspaceId,
          headers,
          "Unable to read the ad account of this Change Sheet; please retry.",
        ).pipe(Effect.flatMap((view) => withChangeSheet(view, { workspaceId, changeSheetId })));
        const fromDomain = adsView?.proposals[changeSheetId]?.adAccountId;
        if (fromDomain !== undefined) {
          return fromDomain;
        }

        const stored = yield* store
          .getAdChangeSheet(workspaceId, changeSheetId)
          .pipe(orStoreUnavailable);

        return Option.getOrUndefined(stored)?.adAccountId;
      });

    /**
     * Saves the caps in the domain, when it runs here. Answers the account's native currency and
     * the limits it had before.
     */
    const configureDomainAdAccount = Effect.fnUntraced(function* (input: {
      readonly adAccountId: string;
      readonly headers: Headers.Headers;
      readonly payload: typeof UpdateAdAccountSafetyPayload.Type;
      readonly savedSafety: Option.Option<AdAccountSafetyDto>;
      readonly workspaceId: string;
    }) {
      const { adAccountId, headers, payload, savedSafety, workspaceId } = input;
      const savedLimits: AdChangeLimits = Option.getOrElse(
        savedSafety,
        () => DEFAULT_AD_CHANGE_LIMITS,
      );
      if (Option.isNone(maybePealClient)) {
        return { currency: payload.currency, earlierLimits: savedLimits };
      }

      const adsView = yield* readWorkspaceAdsOr503(
        workspaceId,
        headers,
        "Unable to verify ad account currency and state; please retry.",
      );
      const domainAccount = adsView?.accounts[adAccountId];
      const nativeCurrency = domainAccount?.currency;
      if (nativeCurrency !== undefined && nativeCurrency !== payload.currency) {
        return yield* new ApiBadRequestError({
          error: {
            code: "INVALID_REQUEST",
            hint: `Use the ad account's native ISO-4217 currency (${nativeCurrency}).`,
            message: `Currency "${payload.currency}" does not match ad account "${adAccountId}" native currency "${nativeCurrency}".`,
            retryable: false,
          },
        });
      }

      const enforcedLimits = domainAccount?.changeLimits;
      const handsOverSavedLimits = enforcedLimits === undefined && Option.isSome(savedSafety);
      yield* maybePealClient.value
        .ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId: AdAccountId.make(adAccountId),
            currency: payload.currency,
            dailyBudgetCapCents: payload.dailyBudgetCapMinorUnits,
            enableWrites: payload.enableWrites,
            ...(handsOverSavedLimits ? limitsAfter(payload, savedLimits) : namedLimits(payload)),
            monthlySpendCeilingCents: payload.monthlySpendCeilingMinorUnits,
            workspaceId: WorkspaceId.make(workspaceId),
          }),
          { headers },
        )
        .pipe(
          Effect.mapError((error) =>
            mapDomainAdError(
              { adAccountId, humanAction: "Configuring paid ad spend ceilings" },
              error,
            ),
          ),
        );

      return { currency: payload.currency, earlierLimits: enforcedLimits ?? savedLimits };
    });

    const describedChangeSheetValues = (
      proposal: WorkspaceAdsState["proposals"][string],
      currency: string,
    ) =>
      proposal.kind === "boostOrganicPost"
        ? { currentValue: proposal.currentValue, proposedValue: proposal.proposedValue }
        : describeAdChange({
            currency,
            currentDailyBudgetCents: proposal.currentDailyBudgetCents,
            kind: proposal.kind,
            proposedDailyBudgetCents: proposal.proposedDailyBudgetCents ?? 0,
            proposedValue: proposal.proposedValue,
          });

    /**
     * The Change Sheet as the domain knows it. What it changes, from what, and who proposed it all
     * come from the domain, so a reader sees the values that run and not the proposer's text.
     */
    const mergeDomainChangeSheet = (input: {
      readonly fallbackCreatedAt: string;
      readonly id: string;
      readonly storedSheet: Option.Option<AdChangeSheetDto>;
      readonly view: WorkspaceAdsState | null;
    }): AdChangeSheetDto | null => {
      const stored = Option.getOrUndefined(input.storedSheet);
      const proposal = input.view?.proposals[input.id];
      if (proposal === undefined) {
        return stored ?? null;
      }

      const account = input.view?.accounts[proposal.adAccountId];
      const currency = account?.currency ?? stored?.currency ?? account?.ceiling.currency ?? "USD";

      return {
        adAccountId: proposal.adAccountId,
        approvedBy: proposal.approvedBy ?? stored?.approvedBy ?? null,
        createdAt: stored?.createdAt ?? input.fallbackCreatedAt,
        currency,
        ...describedChangeSheetValues(proposal, currency),
        ...changeSheetBudget(proposal, account?.changeLimits ?? DEFAULT_AD_CHANGE_LIMITS),
        ...changeSheetFailures(proposal),
        ...changeSheetProposer(proposal, stored),
        field: proposal.field,
        id: input.id,
        kind: proposal.kind,
        network: proposal.network,
        rationale: proposal.rationale,
        status: proposal.status,
        targetRef: proposal.targetRef ?? proposal.adAccountId,
      };
    };

    return handlers
      .handle("getCapabilities", () =>
        Effect.gen(function* () {
          const data = Option.isSome(maybePosthog)
            ? yield* maybePosthog.value.getCapabilities()
            : buildCapabilitiesFromConfig(config);

          return { data };
        }),
      )
      .handle("listProfiles", ({ query, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });
          const rawLimit = query.limit ?? 50;
          const limit = Math.min(100, Math.max(1, Math.trunc(rawLimit)));
          const page = yield* store
            .listProfiles({
              ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
              ...(query.externalId !== undefined ? { externalId: query.externalId } : {}),
              limit,
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          return {
            data: page.items.map(toProfileDto),
            pagination: {
              hasMore: page.nextCursor !== null,
              nextCursor: page.nextCursor,
            },
          };
        }),
      )
      .handle("createProfile", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "workspace:write",
          });

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/profiles",
              payload: {
                displayName: payload.displayName,
                externalId: payload.externalId,
                metadata: payload.metadata ?? {},
                timeZone: payload.timeZone ?? "UTC",
              },
              responseCodec: Schema.Struct({ data: ProfileDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              const profile = yield* store
                .createProfile({
                  displayName: payload.displayName,
                  externalId: payload.externalId,
                  ...(payload.metadata !== undefined ? { metadata: payload.metadata } : {}),
                  ...(payload.timeZone !== undefined ? { timeZone: payload.timeZone } : {}),
                  workspaceId,
                })
                .pipe(orStoreUnavailable);

              if (profile === null) {
                return yield* new ApiConflictError({
                  error: {
                    code: "CONFLICT",
                    hint: "Use PUT /v1/profiles/by-external/{externalId} for idempotent upserts.",
                    message: `Profile with externalId "${payload.externalId}" already exists.`,
                    retryable: false,
                  },
                });
              }

              return { data: toProfileDto(profile) };
            }),
          );
        }),
      )
      .handle("getProfile", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });
          const found = yield* store
            .getProfile(workspaceId, params.profileId)
            .pipe(orStoreUnavailable);

          if (Option.isNone(found)) {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Profile "${params.profileId}" was not found.`,
                retryable: false,
              },
            });
          }

          return { data: toProfileDto(found.value) };
        }),
      )
      .handle("upsertProfileByExternalId", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "workspace:write",
          });
          const { created, profile } = yield* store
            .upsertProfile({
              displayName: payload.displayName,
              externalId: params.externalId,
              ...(payload.metadata !== undefined ? { metadata: payload.metadata } : {}),
              ...(payload.timeZone !== undefined ? { timeZone: payload.timeZone } : {}),
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          return { created, data: toProfileDto(profile) };
        }),
      )
      .handle("createConnectSession", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "connections:manage",
          });

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/connect-sessions",
              payload: {
                credentialsMode: payload.credentialsMode ?? "managed_oauth",
                headless: payload.headless ?? false,
                platform: payload.platform,
                profileId: payload.profileId,
                redirectUrl: payload.redirectUrl,
                scopes: payload.scopes ? [...payload.scopes] : [],
                ttlSeconds: payload.ttlSeconds ?? 900,
              },
              responseCodec: Schema.Struct({ data: ConnectSessionDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              if (
                !validateRedirectUrl(
                  payload.redirectUrl,
                  config.nodeEnv.trim().toLowerCase() !== "production",
                )
              ) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    message:
                      "redirectUrl must use HTTPS without embedded credentials or fragments (http://localhost / 127.0.0.1 allowed only outside production).",
                    retryable: false,
                  },
                });
              }

              const profile = yield* store
                .getProfile(workspaceId, payload.profileId)
                .pipe(orStoreUnavailable);

              if (Option.isNone(profile)) {
                return yield* new ApiNotFoundError({
                  error: {
                    code: "NOT_FOUND",
                    message: `Profile "${payload.profileId}" was not found in this workspace.`,
                    retryable: false,
                  },
                });
              }

              const sessionId = `cs_${randomTokenHex(12)}`;
              const appBase = config.appUrl.replace(/\/+$/u, "");
              const connectUrl = `${appBase}/connect/${sessionId}`;
              const session = yield* store
                .createConnectSession({
                  connectUrl,
                  credentialsMode: payload.credentialsMode ?? "managed_oauth",
                  headless: payload.headless ?? false,
                  id: sessionId,
                  platform: payload.platform,
                  profileId: payload.profileId,
                  redirectUrl: payload.redirectUrl,
                  scopes: payload.scopes ?? [],
                  ttlSeconds: payload.ttlSeconds ?? 900,
                  workspaceId,
                })
                .pipe(orStoreUnavailable);

              yield* persistConnectVisitorToken(maybeOpStore, {
                expiresAtMs: DateTime.toEpochMillis(DateTime.makeUnsafe(session.expiresAt)),
                metadata: {
                  allowedAdNetworks: [],
                  allowedPlatforms: [payload.platform],
                  label: profile.value.displayName,
                  maxUses: 1,
                  profileId: payload.profileId,
                  redirectUrl: payload.redirectUrl,
                  sessionKind: "social_connect_session",
                },
                resourceId: sessionId,
                workspaceId,
              });

              return { data: toConnectSessionDto(session) };
            }),
          );
        }),
      )
      .handle("getConnectSession", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });
          const found = yield* loadConnectSessionOrNotFound(store, {
            workspaceId,
            sessionId: params.sessionId,
          });

          return { data: toConnectSessionDto(found) };
        }),
      )
      .handle("finalizeConnectSession", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "connections:manage",
          });

          const existing = yield* loadConnectSessionOrNotFound(store, {
            workspaceId,
            sessionId: params.sessionId,
          });
          if (existing.status === "expired") {
            return yield* mapFinalizeSessionError(params.sessionId, { kind: "expired" });
          }
          if (existing.status !== "pending" && existing.status !== "awaiting_selection") {
            return yield* mapFinalizeSessionError(params.sessionId, {
              kind: "already_finalized",
              status: existing.status,
            });
          }

          const connectedAccountIds = yield* collectConnectedSocialAccountIds({
            auth,
            maybeOpStore,
            maybePealClient,
            platform: existing.platform,
            workspaceId,
          });
          const missingAccountIds = payload.selectedAccountIds.filter(
            (accountId) => !connectedAccountIds.has(accountId),
          );
          if (Array.isReadonlyArrayNonEmpty(missingAccountIds)) {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                hint: `Complete OAuth via "${existing.connectUrl}" before finalizing this connect session.`,
                message: `Cannot finalize connect session "${params.sessionId}": selected account(s) [${missingAccountIds.join(", ")}] are not connected for platform "${existing.platform}" in this workspace.`,
                retryable: false,
              },
            });
          }

          const result = yield* store
            .finalizeConnectSession({
              selectedAccountIds: payload.selectedAccountIds,
              sessionId: params.sessionId,
              workspaceId,
            })
            .pipe(orStoreUnavailable);
          if (result.kind !== "completed") {
            return yield* mapFinalizeSessionError(params.sessionId, result);
          }

          if (Option.isSome(maybeOpStore)) {
            yield* maybeOpStore.value
              .revokeVisitorTokenByResource(workspaceId, "connect", params.sessionId)
              .pipe(Effect.ignore);
          }

          return { data: toConnectSessionDto(result.session) };
        }),
      )
      .handle("connectBlueskyAppPassword", ({ payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "connections:manage",
          });

          // Keyed, so the stored digest of the request says nothing about the password.
          const passwordDigest = yield* sha256Hex(
            compositeKey(Redacted.value(config.encryptionKey), payload.appPassword),
          );

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/connections/bluesky/app-password",
              payload: { ...payload, appPassword: passwordDigest },
              responseCodec: Schema.Struct({ data: BlueskyConnectionDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              const serviceUrl = payload.serviceUrl ?? "https://bsky.social";
              const maybeSafeUrl = yield* validateOutboundUrl(serviceUrl).pipe(Effect.option);
              if (Option.isNone(maybeSafeUrl)) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    message: "serviceUrl must be a valid public HTTPS PDS endpoint.",
                    retryable: false,
                  },
                });
              }

              if (payload.profileId !== undefined) {
                const profile = yield* store
                  .getProfile(workspaceId, payload.profileId)
                  .pipe(orStoreUnavailable);
                if (Option.isNone(profile)) {
                  return yield* new ApiNotFoundError({
                    error: {
                      code: "NOT_FOUND",
                      message: `Profile "${payload.profileId}" was not found in this workspace.`,
                      retryable: false,
                    },
                  });
                }
              }

              if (
                Option.isNone(maybePublicHttp) ||
                Option.isNone(maybeOpStore) ||
                Option.isNone(maybeVault) ||
                Option.isNone(maybePealClient)
              ) {
                return yield* new ApiServiceUnavailableError({
                  error: {
                    code: "UPSTREAM_UNAVAILABLE",
                    message:
                      "Bluesky verification and connection services are not configured on this server.",
                    retryable: true,
                  },
                });
              }

              const connected = yield* connectBlueskyAppPasswordAccount({
                appPassword: payload.appPassword,
                identifier: payload.identifier,
                ...(payload.profileId !== undefined
                  ? { profileId: ProfileId.make(payload.profileId) }
                  : {}),
                serviceUrl,
                userId: actor.userId,
                workspaceId,
              }).pipe(
                Effect.provideService(ServerConfig, config),
                Effect.provideService(OperationalStore, maybeOpStore.value),
                Effect.provideService(TokenVault, maybeVault.value),
                Effect.provideService(AuthService, auth),
                Effect.provideService(PealApi.Client, maybePealClient.value),
                Effect.provideService(PublicHttp, maybePublicHttp.value),
                Option.isSome(maybePosthog)
                  ? Effect.provideService(PostHogService, maybePosthog.value)
                  : (eff) => eff,
                Effect.mapError(mapBlueskyConnectError),
              );

              return {
                data: {
                  credentialsMode: "app_password" as const,
                  externalAccountId: connected.did,
                  handle: connected.displayName,
                  id: connected.socialAccountId,
                  platform: "bluesky" as const,
                  profileId: connected.profileId,
                  serviceUrl: connected.serviceUrl,
                  status: "active" as const,
                },
              };
            }),
          );
        }),
      )
      .handle("initiateMediaUpload", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          yield* requireMediaStorage;

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/media/uploads",
              payload: { ...payload },
              responseCodec: Schema.Struct({ data: InitiateMediaUploadDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              const mediaId = MediaAssetId.make(`med_${randomTokenHex(10)}`);
              const useMultipart =
                payload.multipart === true || payload.byteSize > MULTIPART_THRESHOLD_BYTES;

              if (useMultipart) {
                const signed = yield* mediaStorage
                  .initiateMultipartUpload({
                    byteSize: payload.byteSize,
                    filename: payload.fileName,
                    ...storageClientInput,
                    mediaAssetId: mediaId,
                    mimeType: payload.mimeType,
                    ...(payload.partSizeBytes !== undefined
                      ? { partSizeBytes: payload.partSizeBytes }
                      : {}),
                    workspaceId: WorkspaceId.make(workspaceId),
                  })
                  .pipe(Effect.catchTags(mediaApiErrors));

                yield* store
                  .createUploadSession({
                    byteSize: payload.byteSize,
                    fileName: payload.fileName,
                    mediaId,
                    mimeType: payload.mimeType,
                    objectKey: signed.objectKey,
                    partSizeBytes: signed.partSizeBytes,
                    publicUrl: signed.publicUrl,
                    uploadId: signed.uploadId,
                    workspaceId,
                  })
                  .pipe(orStoreUnavailable);

                return {
                  data: {
                    bucket: signed.bucket,
                    expiresInSeconds: signed.expiresInSeconds,
                    mediaId,
                    objectKey: signed.objectKey,
                    partSizeBytes: signed.partSizeBytes,
                    parts: [...signed.parts],
                    publicUrl: signed.publicUrl,
                    uploadId: signed.uploadId,
                    uploadMode: "s3_multipart" as const,
                    zeroRecompression: true as const,
                  },
                };
              }

              const signed = yield* mediaStorage
                .presignUpload({
                  byteSize: payload.byteSize,
                  filename: payload.fileName,
                  mediaAssetId: mediaId,
                  mimeType: payload.mimeType,
                  workspaceId: WorkspaceId.make(workspaceId),
                })
                .pipe(Effect.catchTags(mediaApiErrors));

              yield* store
                .createUploadSession({
                  byteSize: payload.byteSize,
                  fileName: payload.fileName,
                  mediaId,
                  mimeType: payload.mimeType,
                  objectKey: signed.objectKey,
                  publicUrl: signed.publicUrl,
                  uploadId: undefined,
                  workspaceId,
                })
                .pipe(orStoreUnavailable);

              return {
                data: {
                  bucket: signed.bucket,
                  expiresInSeconds: signed.expiresInSeconds,
                  headers: signed.headers,
                  mediaId,
                  objectKey: signed.objectKey,
                  publicUrl: signed.publicUrl,
                  uploadMode: "single_put" as const,
                  uploadUrl: signed.uploadUrl,
                  zeroRecompression: true as const,
                },
              };
            }),
          );
        }),
      )
      .handle("resignMediaUploadParts", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          const pendingOpt = yield* store
            .getUploadSession(workspaceId, params.mediaId)
            .pipe(orStoreUnavailable);
          if (Option.isNone(pendingOpt)) {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Pending media upload "${params.mediaId}" was not found.`,
                retryable: false,
              },
            });
          }

          const pending = pendingOpt.value;
          if (pending.status !== "open") {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Media upload "${params.mediaId}" is in status "${pending.status}" and cannot be re-signed.`,
                retryable: false,
              },
            });
          }

          if (pending.uploadId === undefined) {
            return yield* new ApiBadRequestError({
              error: {
                code: "INVALID_REQUEST",
                message: `Media upload "${params.mediaId}" is a single PUT upload, not multipart.`,
                retryable: false,
              },
            });
          }

          const plan = yield* multipartPlanOf(pending);
          const parts = yield* mediaStorage
            .presignUploadParts({
              ...plan,
              objectKey: pending.objectKey,
              partNumbers: payload.partNumbers,
              uploadId: pending.uploadId,
            })
            .pipe(Effect.catchTags(mediaApiErrors));

          return { data: { parts: [...parts] } };
        }),
      )
      .handle("completeMediaUpload", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          const { pending, status } = yield* endUpload(
            { mediaId: params.mediaId, targetStatus: "completing", workspaceId },
            Effect.fnUntraced(function* (upload) {
              if (upload.uploadId !== undefined) {
                const { objectKey, uploadId } = upload;
                const plan = yield* multipartPlanOf(upload);
                const outcome = yield* mediaStorage
                  .completeMultipartUpload({
                    ...plan,
                    ...storageClientInput,
                    objectKey,
                    parts: payload.parts ?? [],
                    uploadId,
                  })
                  .pipe(
                    Effect.tapErrorTag("MediaStorageUnavailableError", (error) =>
                      Effect.logWarning("Storage didn't confirm a multipart upload").pipe(
                        Effect.annotateLogs({ objectKey, reason: error.reason, workspaceId }),
                      ),
                    ),
                    Effect.catchTags({
                      MediaStorageError: (error) =>
                        Effect.fail(
                          new ApiBadRequestError({
                            error: {
                              code: "INVALID_REQUEST",
                              message: error.reason,
                              retryable: false,
                            },
                          }),
                        ),
                      MediaStorageUnavailableError: () =>
                        Effect.fail(
                          upstreamUnavailable(
                            "Storage didn't confirm the file yet. Send this request again; the uploaded parts are kept.",
                          ),
                        ),
                    }),
                  );
                if (outcome === "rejected") {
                  return "aborted" as const;
                }
              }

              yield* persistCompletedUploadAsset(upload, workspaceId);

              return "completed" as const;
            }),
          );
          if (status === "aborted") {
            return yield* new ApiBadRequestError({
              error: {
                code: "INVALID_REQUEST",
                message: `The uploaded file isn't ${String(pending.byteSize ?? 0)} bytes, so it was deleted. Start a new upload with the file's exact byteSize.`,
                retryable: false,
              },
            });
          }

          return {
            data: {
              mediaId: pending.mediaId,
              objectKey: pending.objectKey,
              publicUrl: pending.publicUrl,
              status: "ready" as const,
            },
          };
        }),
      )
      .handle("abortMediaUpload", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          const { pending } = yield* endUpload(
            { mediaId: params.mediaId, targetStatus: "aborting", workspaceId },
            ({ mediaId, objectKey, uploadId }) =>
              Effect.gen(function* () {
                if (uploadId !== undefined) {
                  yield* mediaStorage.abortMultipartUpload({
                    ...storageClientInput,
                    objectKey,
                    uploadId,
                  });
                }
                // The file may have been sent already, and its address works for a while longer.
                if (Option.isSome(maybeOpStore)) {
                  yield* scheduleMediaDeletion(maybeOpStore.value, { mediaId, workspaceId });
                }

                return "aborted" as const;
              }).pipe(
                Effect.catchTag("OperationalStoreError", (error) =>
                  Effect.fail(error).pipe(orStoreUnavailable),
                ),
                Effect.catchTags(mediaApiErrors),
              ),
          );

          return {
            data: {
              mediaId: pending.mediaId,
              objectKey: pending.objectKey,
              publicUrl: pending.publicUrl,
              status: "aborted" as const,
            },
          };
        }),
      )
      .handle("ingestMediaFromUrl", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          yield* requireMediaStorage;

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/media/from-url",
              payload: {
                fileName: payload.fileName,
                mimeType: payload.mimeType ?? null,
                sourceUrl: payload.sourceUrl,
              },
              responseCodec: Schema.Struct({
                data: Schema.Struct({
                  mediaId: Schema.String,
                  objectKey: Schema.String,
                  publicUrl: Schema.String,
                  status: Schema.Literal("ready"),
                }),
              }),
              workspaceId,
            },
            Effect.gen(function* () {
              const maybeSafeUrl = yield* validateOutboundUrl(payload.sourceUrl).pipe(
                Effect.option,
              );
              if (Option.isNone(maybeSafeUrl)) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    message: "sourceUrl must be a valid public HTTPS URL (SSRF blocked).",
                    retryable: false,
                  },
                });
              }

              const providedMimeType = payload.mimeType?.trim();
              let resolvedMimeType: string;
              if (providedMimeType !== undefined && providedMimeType.length > 0) {
                if (!isSupportedMediaMimeType(providedMimeType)) {
                  return yield* new ApiBadRequestError({
                    error: {
                      code: "INVALID_REQUEST",
                      message: `Unsupported media mimeType "${providedMimeType}"; expected image/*, video/*, or application/pdf.`,
                      retryable: false,
                    },
                  });
                }
                resolvedMimeType = providedMimeType;
              } else {
                const inferred =
                  inferMediaMimeTypeFromName(payload.fileName) ??
                  inferMediaMimeTypeFromName(maybeSafeUrl.value.pathname);
                if (inferred === undefined) {
                  return yield* new ApiBadRequestError({
                    error: {
                      code: "INVALID_REQUEST",
                      message:
                        "mimeType is required when fileName does not identify a supported image, video, or PDF asset.",
                      retryable: false,
                    },
                  });
                }
                resolvedMimeType = inferred;
              }

              if (Option.isNone(maybePublicHttp) || Option.isNone(maybeOpStore)) {
                return yield* upstreamUnavailable("Adding media by URL is not configured here.");
              }
              const opStore = maybeOpStore.value;
              const mediaId = MediaAssetId.make(`med_${randomTokenHex(10)}`);
              const holder = yield* opStore
                .getShareHolder(workspaceId)
                .pipe(Effect.mapError(() => upstreamUnavailable("Peal couldn't add the file.")));
              const { byteSize, mimeType, objectKey, publicUrl } = yield* withIngestSlot(
                holder,
                Effect.gen(function* () {
                  const file = yield* downloadMedia({
                    expectedMimeType: resolvedMimeType,
                    publicHttp: maybePublicHttp.value,
                    sourceUrl: maybeSafeUrl.value.toString(),
                  }).pipe(
                    Effect.mapError(
                      (error) =>
                        new ApiBadRequestError({
                          error: {
                            code: "INVALID_REQUEST",
                            message: error.reason,
                            retryable: false,
                          },
                        }),
                    ),
                  );
                  const stored = yield* mediaStorage
                    .storeObject({
                      ...file,
                      ...storageClientInput,
                      filename: payload.fileName,
                      mediaAssetId: mediaId,
                      workspaceId: WorkspaceId.make(workspaceId),
                    })
                    .pipe(
                      Effect.tapError((error) =>
                        Effect.logWarning("Failed to store media added by URL").pipe(
                          Effect.annotateLogs({ reason: error.reason, workspaceId }),
                        ),
                      ),
                      Effect.mapError(() => upstreamUnavailable("Peal couldn't store the file.")),
                    );

                  return {
                    ...stored,
                    byteSize: file.bytes.byteLength,
                    mimeType: file.mimeType,
                  };
                }),
                maxIngestBytes(resolvedMimeType),
              ).pipe(
                Effect.catchTag("MediaIngestBusyError", () =>
                  Effect.fail(
                    upstreamUnavailable(
                      "Peal is still downloading other files. Send this request again in a moment.",
                    ),
                  ),
                ),
              );
              const nowMs = yield* Clock.currentTimeMillis;
              const now = DateTime.makeUnsafe(nowMs);
              yield* opStore
                .saveMediaAsset({
                  byteSize,
                  contentType: mimeType,
                  createdAtIso: DateTime.formatIso(now),
                  fileName: sanitizeFilename(payload.fileName),
                  mediaAssetId: mediaId,
                  objectKey,
                  publicUrl,
                  workspaceId,
                })
                .pipe(
                  Effect.mapError(() => upstreamUnavailable("Peal couldn't register the file.")),
                );
              yield* emitMediaReadyWebhookBestEffort({
                contentType: mimeType,
                mediaId,
                occurredAt: now,
                opStore,
                workspaceId,
              });

              return {
                data: {
                  mediaId,
                  objectKey,
                  publicUrl,
                  status: "ready" as const,
                },
              };
            }),
          );
        }),
      )
      .handle("validatePost", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });

          const xTargetsUnavailable =
            payload.targets.some((target) => target.platform === "x") &&
            (yield* isXUnavailableForWorkspace(workspaceId, request.headers));

          return { data: yield* collectPostValidation(payload, xTargetsUnavailable) };
        }),
      )
      .handle("retryPostTarget", ({ params, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:publish",
            requiredCapability: "workspace:publish",
          });

          const { peal, post, postId, wsId } = yield* loadWorkspacePostOrNotFound(actor, {
            workspaceId,
            postIdRaw: params.postId,
          });

          const target = Object.values(post.targets).find(
            ({ spec }) => spec.targetId === params.targetId,
          );
          if (target === undefined) {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Target "${params.targetId}" was not found on post "${params.postId}".`,
                retryable: false,
              },
            });
          }

          if (post.status === "published" || target.status === "published") {
            return yield* new ApiConflictError({
              error: {
                code: "TARGET_ALREADY_PUBLISHED",
                message: `Post "${params.postId}" target "${params.targetId}" is already published and cannot be retried.`,
                retryable: false,
              },
            });
          }

          const isRetryable =
            (post.status === "failed" ||
              post.status === "partialFailure" ||
              post.status === "unconfirmed" ||
              post.status === "publishing") &&
            target.status === "failed";
          if (!isRetryable) {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Post "${params.postId}" target "${params.targetId}" is in status "${target.status}" and cannot be retried.`,
                retryable: false,
              },
            });
          }

          yield* peal
            .RetryTarget(
              new RetryTarget({
                postId,
                targetId: PostTargetId.make(params.targetId),
                workspaceId: wsId,
              }),
              { headers: request.headers },
            )
            .pipe(
              Effect.mapError((error) =>
                mapPostDomainError(params.postId, error, "retry post target"),
              ),
            );

          return {
            data: {
              postId: params.postId,
              status: "queued" as const,
              targetId: params.targetId,
            },
          };
        }),
      )
      .handle("approvePost", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Approving posts",
            requiredCapability: "posts:review",
          });

          const { peal, postId, wsId } = yield* loadWorkspacePostOrNotFound(actor, {
            workspaceId,
            postIdRaw: params.postId,
          });

          const reviewerName =
            actor.email !== undefined && actor.email.trim().length > 0 ? actor.email : actor.userId;

          yield* peal
            .ReviewPost(
              new ReviewPost({
                comment: null,
                decision: "approved",
                postId,
                reviewerName,
                revision: payload.revision,
                workspaceId: wsId,
              }),
              { headers: request.headers },
            )
            .pipe(
              Effect.mapError((error) => mapPostDomainError(params.postId, error, "approve post")),
            );

          return {
            data: {
              approvedBy: actor.userId,
              postId: params.postId,
              status: "approved" as const,
            },
          };
        }),
      )
      .handle("getOrganicPostAnalytics", ({ query, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "analytics:read",
          });
          yield* requireDayRange(query);
          if (query.connectionId !== undefined && query.connectionId.length > 0) {
            const job = yield* store
              .getBackfillJob({
                accountRefId: query.connectionId,
                scope: "organic_post",
                workspaceId,
              })
              .pipe(orStoreUnavailable);
            if (
              Option.isSome(job) &&
              (job.value.status === "pending" || job.value.status === "running")
            ) {
              return {
                backfillJobId: job.value.id,
                backfillPending: true as const,
                estimatedReadyInSeconds: job.value.estimatedReadyInSeconds,
                strictSeparationInvariant: "organic_and_paid_never_blended" as const,
              };
            }
          }

          const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)));
          const page = yield* store
            .listAnalyticsSnapshots({
              ...snapshotFilters({ ...query, platformOrNetwork: query.platform }),
              cursor: parseCursorSeq(query.cursor),
              limit,
              scope: "organic_post",
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          const items: OrganicPostMetricSnapshot[] = [];
          for (const row of page.items) {
            const maybeOrganicPost = Schema.decodeOption(OrganicPostJson)(row.payloadJson);
            if (Option.isSome(maybeOrganicPost)) {
              items.push({ ...maybeOrganicPost.value, deltaSeq: row.deltaSeq });
            }
          }

          return {
            backfillPending: false as const,
            data: items,
            pagination: {
              hasMore: page.nextCursor !== null,
              nextCursor: page.nextCursor,
            },
            strictSeparationInvariant: "organic_and_paid_never_blended" as const,
          };
        }),
      )
      .handle("getOrganicAccountAnalytics", ({ query, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "analytics:read",
          });
          yield* requireDayRange(query);
          const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)));
          const page = yield* store
            .listAnalyticsSnapshots({
              ...snapshotFilters({ ...query, platformOrNetwork: query.platform }),
              cursor: parseCursorSeq(query.cursor),
              limit,
              scope: "organic_account",
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          const items: OrganicAccountMetricSnapshot[] = [];
          for (const row of page.items) {
            const maybeOrganicAccount = Schema.decodeOption(OrganicAccountJson)(row.payloadJson);
            if (Option.isSome(maybeOrganicAccount)) {
              items.push({ ...maybeOrganicAccount.value, deltaSeq: row.deltaSeq });
            }
          }

          return {
            data: items,
            pagination: {
              hasMore: page.nextCursor !== null,
              nextCursor: page.nextCursor,
            },
            strictSeparationInvariant: "organic_and_paid_never_blended" as const,
          };
        }),
      )
      .handle("getPaidAdAnalytics", ({ query, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "ads:read",
            requiredCapability: "ads:read",
          });
          yield* requireDayRange(query);

          const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)));
          const page = yield* store
            .listAnalyticsSnapshots({
              ...snapshotFilters({ ...query, platformOrNetwork: query.network }),
              cursor: parseCursorSeq(query.cursor),
              limit,
              scope: "paid_ad",
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          const items: PaidAdDailyMetric[] = [];
          for (const row of page.items) {
            const maybePaidAd = Schema.decodeOption(PaidAdJson)(row.payloadJson);
            if (Option.isSome(maybePaidAd)) {
              items.push({ ...maybePaidAd.value, deltaSeq: row.deltaSeq });
            }
          }

          return {
            data: items,
            pagination: {
              hasMore: page.nextCursor !== null,
              nextCursor: page.nextCursor,
            },
            strictSeparationInvariant: "organic_and_paid_never_blended" as const,
          };
        }),
      )
      .handle("getAnalyticsTimeSeries", ({ query, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "analytics:read",
          });
          if (query.scope === "paid") {
            yield* requireWorkspace(request.headers, {
              requiredApiScope: "ads:read",
              requiredCapability: "ads:read",
            });
          }
          yield* requireScopeFilters(query);
          yield* requireDayRange({ from: query.from, maxDays: maxTimeSeriesDays, to: query.to });

          const { from, scope, to } = query;
          const organic =
            scope === "organic"
              ? yield* readOrganicTimeSeries(store, {
                  from,
                  origin: query.origin ?? "all",
                  platform: query.platform,
                  to,
                  workspaceId,
                }).pipe(orStoreUnavailable)
              : null;
          const paid =
            scope === "paid"
              ? yield* readPaidTimeSeries(store, {
                  adAccountId: query.adAccountId,
                  from,
                  network: query.platform,
                  to,
                  workspaceId,
                }).pipe(orStoreUnavailable)
              : null;

          return {
            data: {
              from,
              organic,
              paid,
              scope,
              strictSeparationInvariant: "organic_and_paid_never_blended" as const,
              to,
            },
          };
        }),
      )
      .handle("getAnalyticsDelta", ({ query, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "analytics:read",
          });
          const hasAdsRead = actorHasAdsRead(actor);

          if (query.adAccountId !== undefined && query.adAccountId.length > 0 && !hasAdsRead) {
            return yield* new ApiForbiddenError({
              error: {
                code: "FORBIDDEN_SCOPE",
                hint: "Remove `adAccountId` or grant the `ads:read` scope to query paid ad deltas.",
                message:
                  "Filtering `/v1/analytics/delta` by `adAccountId` requires the `ads:read` scope.",
                retryable: false,
              },
            });
          }

          const sinceSeq = parseCursorSeq(query.since);
          const limit = Math.min(200, Math.max(1, Math.trunc(query.limit ?? 100)));
          const delta = yield* store
            .readAnalyticsDelta({
              ...(query.adAccountId !== undefined ? { adAccountId: query.adAccountId } : {}),
              ...(query.connectionId !== undefined ? { connectionId: query.connectionId } : {}),
              includePaidAds: hasAdsRead,
              limit,
              ...(query.profileId !== undefined ? { profileId: query.profileId } : {}),
              sinceSeq,
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          const { organicAccounts, organicPosts, paidAds } = partitionAnalyticsDeltaItems(
            delta.items,
            hasAdsRead,
          );

          return {
            data: {
              cursor: String(sinceSeq),
              hasMore: delta.hasMore,
              nextCursor: String(delta.nextSeq),
              organicAccounts,
              organicPosts,
              paidAds,
              paidAdsIncluded: hasAdsRead,
              strictSeparationInvariant: "organic_and_paid_never_blended" as const,
            },
          };
        }),
      )
      .handle("getUsage", ({ request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });
          const now = yield* DateTime.now;
          const [counts, socialCreds, endpoints, billing, postsPublishedThisMonth] =
            yield* Effect.all(
              [
                store.countWebhookDlqAndProfiles(workspaceId),
                Option.isSome(maybeVault)
                  ? maybeVault.value.listWorkspaceSocialCredentials(workspaceId)
                  : Effect.succeed([]),
                Option.isSome(maybeOpStore)
                  ? maybeOpStore.value.listActiveWebhookEndpoints(workspaceId)
                  : Effect.succeed([]),
                Option.isSome(maybeOpStore)
                  ? maybeOpStore.value.getWorkspaceBilling(workspaceId)
                  : Effect.succeed(null),
                Option.isSome(maybeStoredPosts)
                  ? maybeStoredPosts.value.countPublishedInUtcMonth(
                      WorkspaceId.make(workspaceId),
                      now,
                    )
                  : Effect.succeed(0),
              ],
              { concurrency: 5 },
            ).pipe(orStoreUnavailable);

          return {
            data: {
              accountsConnected: socialCreds.length,
              dlqCount: counts.openWebhookDlq,
              planTier: billing?.tier ?? "free",
              postsPublishedThisMonth,
              profilesCount: counts.profiles,
              webhookEndpointsActive: endpoints.length,
              workspaceId,
            },
          };
        }),
      )
      .handle("sendTestWebhook", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "workspace:write",
          });

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: `/v1/webhooks/endpoints/${params.endpointId}/test`,
              payload: { ...payload },
              responseCodec: Schema.Struct({ data: TestWebhookDeliveryDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              const eventType = payload.eventType ?? "post.published";
              const deliveryId = `whd_test_${randomTokenHex(8)}`;
              const nowMs = yield* Clock.currentTimeMillis;
              const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

              if (Option.isSome(maybeOpStore)) {
                const endpoints = yield* maybeOpStore.value
                  .listActiveWebhookEndpoints(workspaceId)
                  .pipe(orStoreUnavailable);
                const target = endpoints.find((ep) => ep.id === params.endpointId);
                if (target === undefined) {
                  return yield* new ApiNotFoundError({
                    error: {
                      code: "NOT_FOUND",
                      message: `Active webhook endpoint "${params.endpointId}" was not found in this workspace.`,
                      retryable: false,
                    },
                  });
                }

                const timestampSeconds = Math.floor(nowMs / 1000);
                const syntheticBody = yield* encodeJson({
                  data: { endpointId: target.id, synthetic: true, workspaceId },
                  event_id: deliveryId,
                  eventId: deliveryId,
                  occurredAt: nowIso,
                  timestamp: timestampSeconds,
                  type: eventType,
                });
                const jobPayload = yield* encodeJson({
                  endpointId: target.id,
                  endpointUrl: target.url,
                  eventType,
                  payloadJson: syntheticBody,
                  secret: "",
                  workspaceId,
                });
                yield* maybeOpStore.value
                  .enqueueJob({
                    fingerprint: null,
                    id: deliveryId,
                    kind: "webhookDelivery",
                    maxAttempts: 1,
                    payloadJson: jobPayload,
                    runAtMs: nowMs,
                    targetRef: target.id,
                    workspaceId,
                  })
                  .pipe(orStoreUnavailable);
              }

              return {
                data: {
                  deliveryId,
                  endpointId: params.endpointId,
                  eventType,
                  status: "queued" as const,
                  statusCode: null,
                },
              };
            }),
          );
        }),
      )
      .handle("replayWebhookDelivery", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "workspace:write",
          });
          const claim = yield* store
            .claimWebhookDlqForReplay({
              workspaceId,
              endpointId: params.endpointId,
              deliveryId: params.deliveryId,
            })
            .pipe(orStoreUnavailable);

          if (claim.kind === "not_found") {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Quarantined webhook delivery "${params.deliveryId}" for endpoint "${params.endpointId}" was not found.`,
                retryable: false,
              },
            });
          }

          if (claim.kind === "already_replayed") {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Quarantined webhook delivery "${params.deliveryId}" was already replayed at ${claim.replayedAt}.`,
                retryable: false,
              },
            });
          }

          const nowMs = yield* Clock.currentTimeMillis;

          if (Option.isSome(maybeOpStore)) {
            const replayPayload = yield* encodeJson({
              endpointId: claim.entry.endpointId,
              endpointUrl: claim.entry.endpointUrl,
              eventType: claim.entry.eventType,
              payloadJson: claim.entry.payloadJson,
              secret: "",
              workspaceId,
            });
            yield* maybeOpStore.value
              .enqueueJob({
                fingerprint: null,
                id: `replay_${params.deliveryId}_${randomTokenHex(4)}`,
                kind: "webhookDelivery",
                maxAttempts: WEBHOOK_MAX_ATTEMPTS,
                payloadJson: replayPayload,
                runAtMs: nowMs,
                targetRef: claim.entry.endpointId,
                workspaceId,
              })
              .pipe(
                Effect.tapError(() =>
                  store
                    .releaseWebhookDlqReplayClaim({
                      workspaceId,
                      endpointId: params.endpointId,
                      deliveryId: params.deliveryId,
                      expectedReplayedAt: claim.replayedAt,
                    })
                    .pipe(Effect.ignore),
                ),
                Effect.mapError(
                  () =>
                    new ApiServiceUnavailableError({
                      error: {
                        code: "UPSTREAM_UNAVAILABLE",
                        message: "Failed to enqueue webhook replay job; please retry.",
                        retryable: true,
                      },
                    }),
                ),
              );
          }

          return {
            data: {
              deliveryId: params.deliveryId,
              endpointId: params.endpointId,
              replayedAt: claim.replayedAt,
              status: "queued" as const,
            },
          };
        }),
      )
      .handle("createAdConnectSession", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Connecting paid ad accounts",
            requiredCapability: "connections:manage",
          });

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/ads/connections/sessions",
              payload: { ...payload },
              responseCodec: Schema.Struct({ data: AdConnectSessionDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              if (payload.network === "x" && resolveAdAppCredentials(config, "x") === null) {
                return yield* makeXAdsDisabledError(config.xAdsEnabled);
              }

              if (
                payload.network === "tiktok" &&
                resolveAdAppCredentials(config, "tiktok") === null
              ) {
                return yield* new ApiForbiddenError({
                  error: {
                    code: "FEATURE_DISABLED",
                    hint: "Set TIKTOK_ADS_APP_ID and TIKTOK_ADS_APP_SECRET to enable TikTok Ads.",
                    message: "TikTok Ads is not configured on this deployment.",
                    retryable: false,
                  },
                });
              }

              if (
                !validateRedirectUrl(
                  payload.redirectUrl,
                  config.nodeEnv.trim().toLowerCase() !== "production",
                )
              ) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    message:
                      "redirectUrl must be an https:// URL without embedded credentials or fragments (http://localhost / 127.0.0.1 allowed only outside production).",
                    retryable: false,
                  },
                });
              }

              const nowMs = yield* Clock.currentTimeMillis;
              const expiresAtMs = nowMs + 900_000;
              const id = `acs_${randomTokenHex(10)}`;
              const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs));

              yield* persistConnectVisitorToken(maybeOpStore, {
                expiresAtMs,
                metadata: {
                  allowedAdNetworks: [payload.network],
                  allowedPlatforms: [],
                  label: `${payload.network.toUpperCase()} Ads Connect Session`,
                  maxUses: 1,
                  ...(payload.profileId !== undefined ? { profileId: payload.profileId } : {}),
                  redirectUrl: payload.redirectUrl,
                  sessionKind: "ad_connect_session",
                },
                resourceId: id,
                workspaceId,
              });

              return {
                data: {
                  connectUrl: `${config.appUrl.replace(/\/$/u, "")}/connect/${id}?network=${payload.network}`,
                  expiresAt,
                  id,
                  network: payload.network,
                  status: "pending" as const,
                },
              };
            }),
          );
        }),
      )
      .handle("disconnectAdConnection", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Disconnecting paid ad accounts",
            requiredCapability: "connections:manage",
          });

          if (Option.isSome(maybePealClient)) {
            yield* maybePealClient.value
              .DisconnectAdAccount(
                new DisconnectAdAccount({
                  adAccountId: AdAccountId.make(params.connectionId),
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: request.headers },
              )
              .pipe(
                Effect.mapError((error) => mapDisconnectAdAccountError(params.connectionId, error)),
              );
          }

          if (Option.isSome(maybeOpStore)) {
            yield* maybeOpStore.value
              .deleteEncryptedToken({ workspaceId, accountRefId: params.connectionId })
              .pipe(Effect.ignore);
          }

          return {
            data: {
              connectionId: params.connectionId,
              status: "disconnected" as const,
            },
          };
        }),
      )
      .handle("updateAdAccountSafety", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Configuring paid ad spend ceilings",
            requiredCapability: "ads:configureCaps",
          });

          if (actor.role !== "owner") {
            return yield* new ApiForbiddenError({
              error: {
                code: "FORBIDDEN_SCOPE",
                message: "Only a workspace owner may configure ad write approvals and spend caps.",
                retryable: false,
              },
            });
          }

          if (payload.dailyBudgetCapMinorUnits > payload.monthlySpendCeilingMinorUnits) {
            return yield* new ApiBadRequestError({
              error: {
                code: "INVALID_REQUEST",
                hint: "Set monthlySpendCeilingMinorUnits >= dailyBudgetCapMinorUnits.",
                message: `dailyBudgetCapMinorUnits (${String(payload.dailyBudgetCapMinorUnits)}) cannot exceed monthlySpendCeilingMinorUnits (${String(payload.monthlySpendCeilingMinorUnits)}).`,
                retryable: false,
              },
            });
          }

          // Limits saved before the ad account enforced them only exist in the store until the next
          // metrics sync, so read them there and hand them over with this change.
          const savedSafety = yield* store
            .getAdAccountSafety(workspaceId, params.adAccountId)
            .pipe(orStoreUnavailable);
          // Execute domain ConfigureAdAccountWrites FIRST so domain is the single authority
          // for account existence, native currency, ownership, and write ceilings.
          const { currency, earlierLimits } = yield* configureDomainAdAccount({
            adAccountId: params.adAccountId,
            headers: request.headers,
            payload,
            savedSafety,
            workspaceId,
          });

          const safety: AdAccountSafetyDto = {
            adAccountId: params.adAccountId,
            currency,
            dailyBudgetCapMinorUnits: payload.dailyBudgetCapMinorUnits,
            enableWrites: payload.enableWrites,
            ...limitsAfter(payload, earlierLimits),
            monthlySpendCeilingMinorUnits: payload.monthlySpendCeilingMinorUnits,
            status: payload.enableWrites ? "writesApproved" : "connectedReadOnly",
          };

          const saved = yield* store
            .upsertAdAccountSafety(workspaceId, safety)
            .pipe(orStoreUnavailable);

          return { data: saved };
        }),
      )
      .handle("proposeAdChangeSheet", ({ payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "ads:propose",
            requiredCapability: "ads:propose",
          });

          if (payload.network === "x" && resolveAdAppCredentials(config, "x") === null) {
            return yield* makeXAdsDisabledError(config.xAdsEnabled);
          }

          if (
            payload.boostSpec !== undefined &&
            metaBoostTargetRef(payload.boostSpec) !== payload.targetRef
          ) {
            return yield* new ApiBadRequestError({
              error: {
                code: "INVALID_REQUEST",
                hint: "Set targetRef to the exact Meta post reference derived from boostSpec.",
                message: `boostSpec post reference (${metaBoostTargetRef(payload.boostSpec)}) does not match targetRef (${payload.targetRef}).`,
                retryable: false,
              },
            });
          }

          const boostDetails = yield* boostDetailsOf(payload.boostSpec);

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/ads/change-sheets",
              payload: {
                adAccountId: payload.adAccountId,
                ...boostDetails,
                currency: payload.currency,
                currentDailyBudgetMinorUnits: payload.currentDailyBudgetMinorUnits ?? null,
                currentValue: payload.currentValue,
                field: payload.field,
                kind: payload.kind,
                network: payload.network,
                proposedDailyBudgetMinorUnits: payload.proposedDailyBudgetMinorUnits ?? null,
                proposedValue: payload.proposedValue,
                rationale: payload.rationale,
                targetRef: payload.targetRef,
              },
              responseCodec: Schema.Struct({ data: AdChangeSheetDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              const safetyOpt = yield* store
                .getAdAccountSafety(workspaceId, payload.adAccountId)
                .pipe(orStoreUnavailable);
              // Read as the server: `ads:propose` alone doesn't let the caller read ad accounts.
              const systemHeaders = yield* auth.internalSystemHeaders("rest-ads-propose");
              const adsView = yield* readWorkspaceAdsOr503(
                workspaceId,
                systemHeaders,
                "Unable to verify ad account currency and limits; please retry.",
              );
              const domainAccount = adsView?.accounts[payload.adAccountId];
              if (
                domainAccount?.currency !== undefined &&
                domainAccount.currency !== payload.currency
              ) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    hint: `Use the ad account's native ISO-4217 currency (${domainAccount.currency}).`,
                    message: `Currency "${payload.currency}" does not match ad account "${payload.adAccountId}" native currency "${domainAccount.currency}".`,
                    retryable: false,
                  },
                });
              }

              const canonicalTargetRef = yield* resolveGoogleProposedTargetRef({
                domainExternalAccountId: domainAccount?.externalAccountId,
                kind: payload.kind,
                network: payload.network,
                targetRef: payload.targetRef,
              });
              const { budgetDeltaPct, learningPhaseWarning } = evaluateProposedBudgetDelta(
                payload,
                domainAccount?.changeLimits ??
                  Option.getOrElse(safetyOpt, () => DEFAULT_AD_CHANGE_LIMITS),
              );
              const described = describeAdChange({
                currency: domainAccount?.currency ?? payload.currency,
                kind: payload.kind,
                proposedDailyBudgetCents: payload.proposedDailyBudgetMinorUnits ?? 0,
                proposedValue: payload.proposedValue,
                ...boostDetails,
              });

              const nowMs = yield* Clock.currentTimeMillis;
              const id = `acs_prop_${randomTokenHex(8)}`;

              // Execute domain ProposeAdChange FIRST so REST and web app share a single proposal state.
              if (Option.isSome(maybePealClient)) {
                const deltaCents =
                  payload.proposedDailyBudgetMinorUnits !== undefined &&
                  payload.currentDailyBudgetMinorUnits !== undefined
                    ? payload.proposedDailyBudgetMinorUnits - payload.currentDailyBudgetMinorUnits
                    : (payload.proposedDailyBudgetMinorUnits ?? 0);
                yield* maybePealClient.value
                  .ProposeAdChange(
                    new ProposeAdChange({
                      adAccountId: AdAccountId.make(payload.adAccountId),
                      campaignId: null,
                      currentValue: payload.currentValue,
                      estimatedDailySpendDeltaCents: deltaCents,
                      field: payload.field,
                      kind: payload.kind,
                      linkedPostId: null,
                      network: payload.network,
                      proposalId: AdChangeProposalId.make(id),
                      proposedDailyBudgetCents: payload.proposedDailyBudgetMinorUnits ?? 0,
                      proposedValue: payload.proposedValue,
                      rationale: payload.rationale,
                      ...boostDetails,
                      targetRef: canonicalTargetRef,
                      workspaceId: WorkspaceId.make(workspaceId),
                    }),
                    { headers: request.headers },
                  )
                  .pipe(
                    Effect.mapError((error) =>
                      mapDomainAdError(
                        {
                          adAccountId: payload.adAccountId,
                          changeSheetId: id,
                          humanAction: "Proposing paid ad Change Sheets",
                        },
                        error,
                      ),
                    ),
                  );
              }

              const sheet: AdChangeSheetDto = {
                adAccountId: payload.adAccountId,
                approvedBy: null,
                budgetDeltaPct,
                createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                currency: payload.currency,
                currentDailyBudgetMinorUnits: null,
                currentValue: described.currentValue,
                field: payload.field,
                id,
                kind: payload.kind,
                learningPhaseWarning,
                network: payload.network,
                proposedBy: actor.userId,
                proposedByCredentialId: credentialIdOf(actor),
                proposedByKind: actor.via._tag === "Session" ? "member" : "agent",
                proposedDailyBudgetMinorUnits: payload.proposedDailyBudgetMinorUnits ?? 0,
                proposedValue: described.proposedValue,
                rationale: payload.rationale,
                status: "pendingApproval",
                targetRef: canonicalTargetRef,
              };

              const save = store.createAdChangeSheet({
                proposedDailyBudgetMinorUnits: payload.proposedDailyBudgetMinorUnits ?? null,
                sheet,
                workspaceId,
              });
              // The domain has the proposal by now, and everything after this reads it there. A failure
              // here would have the caller propose it again, and an owner could approve both.
              const created = yield* Option.isSome(maybePealClient)
                ? save.pipe(
                    logReadBackFailure(id),
                    Effect.orElseSucceed(() => sheet),
                  )
                : save.pipe(orStoreUnavailable);

              return { data: created };
            }),
          );
        }),
      )
      .handle("getAdChangeSheet", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "ads:read",
            requiredCapability: "ads:read",
          });

          const [found, adsView] = yield* Effect.all(
            [
              store.getAdChangeSheet(workspaceId, params.changeSheetId).pipe(orStoreUnavailable),
              readWorkspaceAdsOr503(
                workspaceId,
                request.headers,
                "Unable to read authoritative ad Change Sheet status; please retry.",
              ).pipe(
                Effect.flatMap((view) =>
                  withChangeSheet(view, { workspaceId, changeSheetId: params.changeSheetId }),
                ),
              ),
            ],
            { concurrency: 2 },
          );

          const nowMs = yield* Clock.currentTimeMillis;
          const merged = mergeDomainChangeSheet({
            fallbackCreatedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
            id: params.changeSheetId,
            storedSheet: found,
            view: adsView,
          });
          if (merged === null) {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Change Sheet "${params.changeSheetId}" was not found.`,
                retryable: false,
              },
            });
          }

          return { data: merged };
        }),
      )
      .handle("approveAdChangeSheet", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Approving paid ad Change Sheets",
            requiredCapability: "ads:approve",
          });

          if (actor.role !== "owner") {
            return yield* new ApiForbiddenError({
              error: {
                code: "FORBIDDEN_SCOPE",
                message: "Only a workspace owner may approve an ad change proposal.",
                retryable: false,
              },
            });
          }

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: `/v1/ads/change-sheets/${params.changeSheetId}/approve`,
              payload: { changeSheetId: params.changeSheetId, ...payload },
              responseCodec: Schema.Struct({ data: AdChangeSheetDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              if (Option.isSome(maybePealClient)) {
                const [existingSheetOpt, adsView] = yield* Effect.all(
                  [
                    store.getAdChangeSheet(workspaceId, params.changeSheetId).pipe(
                      Effect.mapError(
                        () =>
                          new ApiServiceUnavailableError({
                            error: {
                              code: "UPSTREAM_UNAVAILABLE",
                              message:
                                "Unable to read ad Change Sheet to verify spend ceiling; please retry.",
                              retryable: true,
                            },
                          }),
                      ),
                    ),
                    readWorkspaceAdsOr503(
                      workspaceId,
                      request.headers,
                      "Unable to read live ad account month-to-date spend; refusing approval against spend ceiling.",
                    ).pipe(
                      Effect.flatMap((view) =>
                        withChangeSheet(view, { workspaceId, changeSheetId: params.changeSheetId }),
                      ),
                    ),
                  ],
                  { concurrency: 2 },
                );

                const domainProposal = adsView?.proposals[params.changeSheetId];
                const adAccountId = Option.isSome(existingSheetOpt)
                  ? existingSheetOpt.value.adAccountId
                  : domainProposal?.adAccountId;

                if (adAccountId === undefined) {
                  return yield* new ApiNotFoundError({
                    error: {
                      code: "NOT_FOUND",
                      message: `Change Sheet "${params.changeSheetId}" was not found.`,
                      retryable: false,
                    },
                  });
                }

                // Execute domain ApproveAdChange FIRST; propagate every rejection to HTTP!
                const approvedCommit = yield* maybePealClient.value
                  .ApproveAdChange(
                    new ApproveAdChange({
                      adAccountId: AdAccountId.make(adAccountId),
                      expectedDailyBudgetCents: payload.expectedDailyBudgetMinorUnits,
                      proposalId: AdChangeProposalId.make(params.changeSheetId),
                      workspaceId: WorkspaceId.make(workspaceId),
                    }),
                    { headers: request.headers },
                  )
                  .pipe(
                    Effect.mapError((error) =>
                      mapDomainAdError(
                        {
                          adAccountId,
                          changeSheetId: params.changeSheetId,
                          humanAction: "Approving paid ad Change Sheets",
                        },
                        error,
                      ),
                    ),
                  );

                const updatedView = yield* maybePealClient.value.WorkspaceAds.get(
                  WorkspaceId.make(workspaceId),
                  {
                    atLeast: {
                      stream: approvedCommit.stream,
                      version: approvedCommit.version,
                    },
                    headers: request.headers,
                  },
                ).pipe(
                  Effect.orElseSucceed(() => null),
                  Effect.flatMap((view) =>
                    withChangeSheet(view, { workspaceId, changeSheetId: params.changeSheetId }),
                  ),
                );
                const nextStatus =
                  updatedView?.proposals[params.changeSheetId]?.status ?? ("approved" as const);
                const syncedOpt = yield* store
                  .syncAdChangeSheetStatus({
                    approvedBy: actor.userId,
                    changeSheetId: params.changeSheetId,
                    status: nextStatus,
                    workspaceId,
                  })
                  .pipe(Effect.orElseSucceed(() => existingSheetOpt));

                const nowMs = yield* Clock.currentTimeMillis;
                const merged = mergeDomainChangeSheet({
                  fallbackCreatedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                  id: params.changeSheetId,
                  storedSheet: syncedOpt,
                  view: updatedView ?? adsView,
                });

                if (merged === null) {
                  return yield* new ApiNotFoundError({
                    error: {
                      code: "NOT_FOUND",
                      message: `Change Sheet "${params.changeSheetId}" was not found.`,
                      retryable: false,
                    },
                  });
                }

                return {
                  data: {
                    ...merged,
                    approvedBy: merged.approvedBy ?? actor.userId,
                    status: nextStatus,
                  },
                };
              }

              const result = yield* store
                .approveAdChangeSheet({
                  approvedBy: actor.userId,
                  changeSheetId: params.changeSheetId,
                  currentMonthSpendMinorUnits: 0,
                  expectedDailyBudgetMinorUnits: payload.expectedDailyBudgetMinorUnits,
                  workspaceId,
                })
                .pipe(orStoreUnavailable);

              if (result.kind === "not_found") {
                return yield* new ApiNotFoundError({
                  error: {
                    code: "NOT_FOUND",
                    message: `Change Sheet "${params.changeSheetId}" was not found.`,
                    retryable: false,
                  },
                });
              }

              if (result.kind === "invalid_status") {
                return yield* new ApiConflictError({
                  error: {
                    code: "CONFLICT",
                    message: `Change Sheet "${params.changeSheetId}" cannot be approved from status "${result.currentStatus}".`,
                    retryable: false,
                  },
                });
              }

              if (result.kind === "amount_mismatch") {
                return yield* amountMismatchError();
              }

              if (result.kind === "read_only") {
                return yield* new ApiForbiddenError({
                  error: {
                    code: "FORBIDDEN_SCOPE",
                    hint: "Enable writes and configure spend ceilings via PATCH /v1/ads/accounts/{adAccountId} before approving changes.",
                    message:
                      "Ad account is read-only; human-approved writes must be enabled first.",
                    retryable: false,
                  },
                });
              }

              if (result.kind === "spend_ceiling_exceeded") {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "SPEND_CEILING_EXCEEDED",
                    hint: "Raise the account daily or monthly spend ceiling or lower the proposed budget.",
                    message:
                      "Proposed daily budget exceeds the ad account daily or monthly spend ceiling.",
                    retryable: false,
                  },
                });
              }

              return { data: result.sheet };
            }),
          );
        }),
      )
      .handle("rejectAdChangeSheet", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Rejecting paid ad Change Sheets",
            requiredCapability: "ads:approve",
          });

          if (actor.role !== "owner") {
            return yield* new ApiForbiddenError({
              error: {
                code: "FORBIDDEN_SCOPE",
                message: "Only a workspace owner may reject an ad change proposal.",
                retryable: false,
              },
            });
          }

          if (Option.isSome(maybePealClient)) {
            const rejectedCommit = yield* maybePealClient.value
              .RejectAdChange(
                new RejectAdChange({
                  proposalId: AdChangeProposalId.make(params.changeSheetId),
                  reason: payload.reason ?? "Rejected via Change Sheet API",
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: request.headers },
              )
              .pipe(
                Effect.mapError((error) =>
                  mapDomainAdError(
                    {
                      changeSheetId: params.changeSheetId,
                      humanAction: "Rejecting paid ad Change Sheets",
                    },
                    error,
                  ),
                ),
              );

            const [syncedOpt, updatedView] = yield* Effect.all(
              [
                store
                  .syncAdChangeSheetStatus({
                    changeSheetId: params.changeSheetId,
                    status: "rejected",
                    workspaceId,
                  })
                  .pipe(
                    logReadBackFailure(params.changeSheetId),
                    Effect.orElseSucceed(() => Option.none<AdChangeSheetDto>()),
                  ),
                maybePealClient.value.WorkspaceAds.get(WorkspaceId.make(workspaceId), {
                  atLeast: {
                    stream: rejectedCommit.stream,
                    version: rejectedCommit.version,
                  },
                  headers: request.headers,
                }).pipe(
                  logReadBackFailure(params.changeSheetId),
                  Effect.orElseSucceed(() => null),
                  Effect.flatMap((view) =>
                    withChangeSheet(view, { workspaceId, changeSheetId: params.changeSheetId }),
                  ),
                ),
              ],
              { concurrency: 2 },
            );

            const nowMs = yield* Clock.currentTimeMillis;
            const merged = mergeDomainChangeSheet({
              fallbackCreatedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              id: params.changeSheetId,
              storedSheet: syncedOpt,
              view: updatedView,
            });
            if (merged === null) {
              return yield* changeSheetUnreadError(params.changeSheetId, "was rejected");
            }

            return { data: { ...merged, status: "rejected" as const } };
          }

          const result = yield* store
            .rejectAdChangeSheet({
              changeSheetId: params.changeSheetId,
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          if (result.kind === "not_found") {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Change Sheet "${params.changeSheetId}" was not found.`,
                retryable: false,
              },
            });
          }

          if (result.kind === "invalid_status") {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Change Sheet "${params.changeSheetId}" cannot be rejected from status "${result.currentStatus}".`,
                retryable: false,
              },
            });
          }

          return { data: result.sheet };
        }),
      )
      .handle("rollbackAdChangeSheet", ({ params, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Rolling back paid ad Change Sheets",
            requiredCapability: "ads:approve",
          });

          if (actor.role !== "owner") {
            return yield* new ApiForbiddenError({
              error: {
                code: "FORBIDDEN_SCOPE",
                message: "Only a workspace owner may roll back an ad change.",
                retryable: false,
              },
            });
          }

          if (Option.isSome(maybePealClient)) {
            const adAccountId = yield* findChangeSheetAccountId({
              workspaceId,
              changeSheetId: params.changeSheetId,
              headers: request.headers,
            });
            if (adAccountId === undefined) {
              return yield* new ApiNotFoundError({
                error: {
                  code: "NOT_FOUND",
                  message: `Change Sheet "${params.changeSheetId}" was not found.`,
                  retryable: false,
                },
              });
            }

            const rollbackCommit = yield* maybePealClient.value
              .RollbackAdChange(
                new RollbackAdChange({
                  adAccountId: AdAccountId.make(adAccountId),
                  proposalId: AdChangeProposalId.make(params.changeSheetId),
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: request.headers },
              )
              .pipe(
                Effect.mapError((error) =>
                  mapDomainAdError(
                    {
                      adAccountId,
                      changeSheetId: params.changeSheetId,
                      humanAction: "Rolling back paid ad Change Sheets",
                    },
                    error,
                  ),
                ),
              );

            const updatedView = yield* maybePealClient.value.WorkspaceAds.get(
              WorkspaceId.make(workspaceId),
              {
                atLeast: {
                  stream: rollbackCommit.stream,
                  version: rollbackCommit.version,
                },
                headers: request.headers,
              },
            ).pipe(
              logReadBackFailure(params.changeSheetId),
              Effect.orElseSucceed(() => null),
              Effect.flatMap((view) =>
                withChangeSheet(view, { workspaceId, changeSheetId: params.changeSheetId }),
              ),
            );
            const nextStatus =
              updatedView?.proposals[params.changeSheetId]?.status ?? ("executing" as const);
            const syncedOpt = yield* store
              .syncAdChangeSheetStatus({
                changeSheetId: params.changeSheetId,
                status: nextStatus,
                workspaceId,
              })
              .pipe(
                logReadBackFailure(params.changeSheetId),
                Effect.orElseSucceed(() => Option.none<AdChangeSheetDto>()),
              );

            const nowMs = yield* Clock.currentTimeMillis;
            const merged = mergeDomainChangeSheet({
              fallbackCreatedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              id: params.changeSheetId,
              storedSheet: syncedOpt,
              view: updatedView,
            });
            if (merged === null) {
              return yield* changeSheetUnreadError(params.changeSheetId, "is being rolled back");
            }

            return { data: { ...merged, status: nextStatus } };
          }

          const result = yield* store
            .rollbackAdChangeSheet({
              changeSheetId: params.changeSheetId,
              workspaceId,
            })
            .pipe(orStoreUnavailable);

          if (result.kind === "not_found") {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Change Sheet "${params.changeSheetId}" was not found.`,
                retryable: false,
              },
            });
          }

          if (result.kind === "invalid_status") {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Change Sheet "${params.changeSheetId}" cannot be rolled back from status "${result.currentStatus}".`,
                retryable: false,
              },
            });
          }

          return { data: result.sheet };
        }),
      );
  }),
);
