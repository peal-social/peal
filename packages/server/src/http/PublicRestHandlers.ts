import {
  AdChangeSheetDto,
  ApiBadRequestError,
  ApiConflictError,
  ApiForbiddenError,
  ApiNotFoundError,
  ApiServiceUnavailableError,
  ApiUnauthorizedError,
  ApproveAdChange,
  ConfigureAdAccountWrites,
  ConnectSessionDto,
  DisconnectAdAccount,
  PealApi,
  PealPublicHttpApi,
  ProfileDto,
  ProposeAdChange,
  RejectAdChange,
  RollbackAdChange,
} from "@peal/domain";
import type { AdAccountSafetyDto, MemberActor } from "@peal/domain";
import {
  DEFAULT_LEARNING_PHASE_WARN_DELTA_PCT,
  DEFAULT_MAX_24H_BUDGET_DELTA_PCT,
  DEFAULT_MAX_CAMPAIGNS_CREATED_PER_24H,
  evaluateBudgetDeltaPct,
} from "@peal/shared/Ads";
import {
  OrganicAccountMetricSnapshot,
  OrganicPostMetricSnapshot,
  PaidAdDailyMetric,
} from "@peal/shared/Analytics";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  ProfileId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { hasXLink, validatePostPart, validateTikTokDisclosures } from "@peal/shared/PostText";
import type { ApiScope } from "@peal/shared/Roles";
import { roleHasCapability } from "@peal/shared/Roles";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import type { ConnectSessionRecord, ProfileRecord } from "../db/PlatformStore.ts";
import { makeMemoryPlatformStore, PlatformStore } from "../db/PlatformStore.ts";
import {
  MediaStorage,
  MediaStorageMemory,
  MULTIPART_THRESHOLD_BYTES,
} from "../media/MediaStorage.ts";
import { PublicHttp, validateOutboundUrl } from "../outbound/PublicHttp.ts";
import { buildCapabilitiesFromConfig, PostHogService } from "../telemetry/PostHogService.ts";
import { WEBHOOK_MAX_ATTEMPTS } from "../workers/WebhookDeliveryWorker.ts";
import { ConnectVisitorMetadataSchema } from "./DomainSync.ts";
import { randomTokenHex } from "./HttpHelpers.ts";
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

const mapBlueskyConnectError = (err: BlueskyConnectFlowError) =>
  Match.value(err).pipe(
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
            message: `Plan limit reached (${String(maxSocialAccounts)} connected social accounts). Upgrade plan to connect more accounts.`,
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
    Match.when(
      { kind: "vault_error" },
      ({ reason }) =>
        new ApiServiceUnavailableError({
          error: { code: "UPSTREAM_UNAVAILABLE", message: reason, retryable: true },
        }),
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
            (err) =>
              new ApiBadRequestError({
                error: { code: "INVALID_REQUEST", message: String(err), retryable: false },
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
          .pipe(
            Effect.mapError(
              (err) =>
                new ApiServiceUnavailableError({
                  error: {
                    code: "UPSTREAM_UNAVAILABLE",
                    message: `Could not persist connect session visitor token: ${err.reason}`,
                    retryable: true,
                  },
                }),
            ),
          );
      }),
  });

const addDomainConnectedAccountIds = (
  ids: Set<string>,
  auth: AuthService["Service"],
  peal: (typeof PealApi.Client)["Service"],
  workspaceId: string,
  platform: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const sysHeaders = yield* auth.internalSystemHeaders("finalize-connect-session");
    const connectionsView = yield* peal.WorkspaceConnections.get(WorkspaceId.make(workspaceId), {
      headers: sysHeaders,
    }).pipe(Effect.orElseSucceed(() => null));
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
  opStore: OperationalStore["Service"],
  workspaceId: string,
  platform: string,
): Effect.Effect<void> =>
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
    Effect.orElseSucceed(() => undefined),
  );

const collectConnectedSocialAccountIds = (input: {
  readonly auth: AuthService["Service"];
  readonly maybeOpStore: Option.Option<OperationalStore["Service"]>;
  readonly maybePealClient: Option.Option<(typeof PealApi.Client)["Service"]>;
  readonly platform: string;
  readonly workspaceId: string;
}): Effect.Effect<ReadonlySet<string>> =>
  Effect.gen(function* () {
    const ids = new Set<string>();
    if (Option.isSome(input.maybePealClient)) {
      yield* addDomainConnectedAccountIds(
        ids,
        input.auth,
        input.maybePealClient.value,
        input.workspaceId,
        input.platform,
      );
    }
    if (Option.isSome(input.maybeOpStore)) {
      yield* addTokenConnectedAccountIds(
        ids,
        input.maybeOpStore.value,
        input.workspaceId,
        input.platform,
      );
    }

    return ids;
  });

const loadConnectSessionOrNotFound = (
  store: PlatformStore["Service"],
  workspaceId: string,
  sessionId: string,
): Effect.Effect<ConnectSessionRecord, ApiBadRequestError | ApiNotFoundError> =>
  store.getConnectSession(workspaceId, sessionId).pipe(
    Effect.mapError(
      (err) =>
        new ApiBadRequestError({
          error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
        }),
    ),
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

const validateRedirectUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);

    return (
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"))
    );
  } catch {
    return false;
  }
};

const OrganicPostJson = Schema.fromJsonString(OrganicPostMetricSnapshot);
const OrganicAccountJson = Schema.fromJsonString(OrganicAccountMetricSnapshot);
const PaidAdJson = Schema.fromJsonString(PaidAdDailyMetric);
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

const isUtcSameMonth = (
  timestamp: DateTime.Utc,
  nowParts: { readonly month: number; readonly year: number },
): boolean => {
  const parts = DateTime.toPartsUtc(timestamp);
  return parts.year === nowParts.year && parts.month === nowParts.month;
};

const countPostsPublishedInUtcMonth = (
  postsView: {
    readonly posts: Readonly<
      Record<
        string,
        {
          readonly publishedAt?: DateTime.Utc | null;
          readonly scheduledAt: DateTime.Utc | null;
          readonly status: string;
        }
      >
    >;
  } | null,
  nowMs: number,
): number => {
  if (postsView === null) {
    return 0;
  }

  const nowParts = DateTime.toPartsUtc(DateTime.makeUnsafe(nowMs));
  let count = 0;
  for (const post of Object.values(postsView.posts)) {
    if (post.status !== "published" && post.status !== "partialFailure") {
      continue;
    }
    const publishedTs = post.publishedAt ?? post.scheduledAt;
    if (publishedTs !== null && isUtcSameMonth(publishedTs, nowParts)) {
      count += 1;
    }
  }

  return count;
};

const mapDisconnectAdAccountError = (
  connectionId: string,
  tag: string,
  forbiddenReason?: string,
): ApiNotFoundError | ApiForbiddenError | ApiServiceUnavailableError => {
  if (tag === "AdAccountNotFound") {
    return new ApiNotFoundError({
      error: {
        code: "NOT_FOUND",
        message: `Ad connection "${connectionId}" was not found in this workspace.`,
        retryable: false,
      },
    });
  }

  if (tag === "HumanSessionRequired") {
    return new ApiForbiddenError({
      error: {
        code: "HUMAN_SESSION_REQUIRED",
        message: "Disconnecting paid ad accounts requires an interactive human session.",
        retryable: false,
      },
    });
  }

  if (tag === "Forbidden") {
    return new ApiForbiddenError({
      error: {
        code: "FORBIDDEN_SCOPE",
        message: forbiddenReason ?? "Forbidden.",
        retryable: false,
      },
    });
  }

  return new ApiServiceUnavailableError({
    error: {
      code: "UPSTREAM_UNAVAILABLE",
      message: "Unable to disconnect ad account right now; please retry.",
      retryable: true,
    },
  });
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

const collectTargetValidationDiagnostics = <P extends Parameters<typeof validatePostPart>[0]>(
  target: {
    readonly options?: Parameters<typeof validatePostPart>[3];
    readonly platform: P;
    readonly targetId: string;
  },
  parts: readonly {
    readonly media?: Parameters<typeof validatePostPart>[2];
    readonly text: string;
  }[],
) => {
  const issues: PostValidationDiagnostic<P>[] = [];
  const warnings: PostValidationDiagnostic<P>[] = [];

  if (target.platform === "youtube") {
    warnings.push({
      code: "YOUTUBE_HUMAN_APPROVAL_REQUIRED",
      message:
        "API/MCP YouTube posts enter PendingApproval and require interactive HumanSession approval before publish.",
      partIndex: 0,
      platform: target.platform,
      targetId: target.targetId,
    });
  }

  if (target.options?.platform === "tiktok") {
    for (const issue of validateTikTokDisclosures(target.options)) {
      issues.push({
        code: issue.code,
        message: issue.message,
        partIndex: 0,
        platform: target.platform,
        targetId: target.targetId,
      });
    }
  }

  for (const [partIndex, part] of parts.entries()) {
    for (const issue of validatePostPart(
      target.platform,
      part.text,
      part.media ?? [],
      target.options,
      partIndex > 0,
    )) {
      issues.push({
        code: issue.code,
        message: issue.message,
        partIndex,
        platform: target.platform,
        targetId: target.targetId,
      });
    }

    if (target.platform === "x" && hasXLink(part.text)) {
      warnings.push({
        code: "X_LINK_POST_COST_WARNING",
        message:
          "X outbound link posts incur $0.20/post on X API v2 Pay-Per-Use (blocked on Peal Cloud without BYO X App).",
        partIndex,
        platform: target.platform,
        targetId: target.targetId,
      });
    }
  }

  return { issues, warnings };
};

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
      const decoded = Schema.decodeOption(OrganicPostJson)(row.payloadJson);
      if (Option.isSome(decoded)) {
        organicPosts.push({ ...decoded.value, deltaSeq: row.deltaSeq });
      }
    } else if (row.scope === "organic_account") {
      const decoded = Schema.decodeOption(OrganicAccountJson)(row.payloadJson);
      if (Option.isSome(decoded)) {
        organicAccounts.push({ ...decoded.value, deltaSeq: row.deltaSeq });
      }
    } else if (hasAdsRead) {
      const decoded = Schema.decodeOption(PaidAdJson)(row.payloadJson);
      if (Option.isSome(decoded)) {
        paidAds.push({ ...decoded.value, deltaSeq: row.deltaSeq });
      }
    }
  }

  return { organicAccounts, organicPosts, paidAds };
};

const evaluateProposedBudgetDelta = (
  payload: {
    readonly currentDailyBudgetMinorUnits?: number | undefined;
    readonly kind: string;
    readonly proposedDailyBudgetMinorUnits?: number | undefined;
  },
  safety:
    | {
        readonly learningPhaseWarnDeltaPct: number;
        readonly max24hBudgetDeltaPct: number;
      }
    | undefined,
): Effect.Effect<
  { readonly budgetDeltaPct: number | null; readonly learningPhaseWarning: boolean },
  ApiBadRequestError
> => {
  if (
    payload.kind !== "updateBudget" ||
    payload.currentDailyBudgetMinorUnits === undefined ||
    payload.proposedDailyBudgetMinorUnits === undefined
  ) {
    return Effect.succeed({ budgetDeltaPct: null, learningPhaseWarning: false });
  }

  const max24hBudgetDeltaPct = safety?.max24hBudgetDeltaPct ?? DEFAULT_MAX_24H_BUDGET_DELTA_PCT;
  const evalResult = evaluateBudgetDeltaPct(
    payload.currentDailyBudgetMinorUnits,
    payload.proposedDailyBudgetMinorUnits,
    {
      learningPhaseWarnDeltaPct:
        safety?.learningPhaseWarnDeltaPct ?? DEFAULT_LEARNING_PHASE_WARN_DELTA_PCT,
      max24hBudgetDeltaPct,
    },
  );

  if (evalResult.exceedsHardCap) {
    return Effect.fail(
      new ApiBadRequestError({
        error: {
          code: "SPEND_CEILING_EXCEEDED",
          hint: `Keep 24h budget changes within ${String(max24hBudgetDeltaPct)}% or update the account safety ceiling.`,
          message: `Proposed budget delta (${String(evalResult.deltaPct)}%) exceeds configured max24hBudgetDeltaPct.`,
          retryable: false,
        },
      }),
    );
  }

  return Effect.succeed({
    budgetDeltaPct: evalResult.deltaPct,
    learningPhaseWarning: evalResult.triggersLearningPhaseWarning,
  });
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
    ): Effect.Effect<A, E | ApiBadRequestError | ApiConflictError> =>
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
          .pipe(
            Effect.mapError(
              (err) =>
                new ApiBadRequestError({
                  error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                }),
            ),
          );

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
          const decoded = Schema.decodeOption(Schema.fromJsonString(input.responseCodec))(
            reservation.responseJson,
          );
          if (Option.isSome(decoded)) {
            return decoded.value;
          }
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
      });

    const requireWorkspace = (
      headers: Headers.Headers,
      options: {
        readonly humanSessionAction?: string;
        readonly requiredApiScope?: ApiScope;
        readonly requiredCapability: string;
      },
    ) =>
      auth.resolveHeaders(headers).pipe(
        Effect.mapError(
          () =>
            new ApiUnauthorizedError({
              error: {
                code: "UNAUTHORIZED",
                message: "Valid Bearer API key, OAuth token, or session cookie is required.",
                retryable: false,
              },
            }),
        ),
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

    const loadApprovalSpendContext = (
      workspaceId: string,
      changeSheetId: string,
      headers: Headers.Headers,
    ) =>
      Effect.gen(function* () {
        const existingSheetOpt = yield* store.getAdChangeSheet(workspaceId, changeSheetId).pipe(
          Effect.mapError(
            () =>
              new ApiServiceUnavailableError({
                error: {
                  code: "UPSTREAM_UNAVAILABLE",
                  message: "Unable to read ad Change Sheet to verify spend ceiling; please retry.",
                  retryable: true,
                },
              }),
          ),
        );

        if (Option.isNone(existingSheetOpt)) {
          return yield* new ApiNotFoundError({
            error: {
              code: "NOT_FOUND",
              message: `Change Sheet "${changeSheetId}" was not found.`,
              retryable: false,
            },
          });
        }

        const adsView = Option.isSome(maybePealClient)
          ? yield* maybePealClient.value.WorkspaceAds.get(WorkspaceId.make(workspaceId), {
              headers,
            }).pipe(
              Effect.mapError(
                () =>
                  new ApiServiceUnavailableError({
                    error: {
                      code: "UPSTREAM_UNAVAILABLE",
                      message:
                        "Unable to read live ad account month-to-date spend; refusing approval against spend ceiling.",
                      retryable: true,
                    },
                  }),
              ),
            )
          : null;

        const domainAccount = adsView?.accounts[existingSheetOpt.value.adAccountId];

        return {
          adsView,
          currentMonthSpendMinorUnits: domainAccount?.currentMonthSpendCents ?? 0,
        };
      });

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
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: {
                      code: "INVALID_REQUEST",
                      message: err.reason,
                      retryable: false,
                    },
                  }),
              ),
            );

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
              const existing = yield* store
                .getProfileByExternalId(workspaceId, payload.externalId)
                .pipe(
                  Effect.mapError(
                    (err) =>
                      new ApiBadRequestError({
                        error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                      }),
                  ),
                );

              if (Option.isSome(existing)) {
                return yield* new ApiConflictError({
                  error: {
                    code: "CONFLICT",
                    hint: "Use PUT /v1/profiles/by-external/{externalId} for idempotent upserts.",
                    message: `Profile with externalId "${payload.externalId}" already exists.`,
                    retryable: false,
                  },
                });
              }

              const { profile } = yield* store
                .upsertProfile({
                  displayName: payload.displayName,
                  externalId: payload.externalId,
                  ...(payload.metadata !== undefined ? { metadata: payload.metadata } : {}),
                  ...(payload.timeZone !== undefined ? { timeZone: payload.timeZone } : {}),
                  workspaceId,
                })
                .pipe(
                  Effect.mapError(
                    (err) =>
                      new ApiBadRequestError({
                        error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                      }),
                  ),
                );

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
          const found = yield* store.getProfile(workspaceId, params.profileId).pipe(
            Effect.mapError(
              (err) =>
                new ApiBadRequestError({
                  error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                }),
            ),
          );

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
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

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
              if (!validateRedirectUrl(payload.redirectUrl)) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    message:
                      "redirectUrl must use HTTPS (or http://localhost / 127.0.0.1 for local dev).",
                    retryable: false,
                  },
                });
              }

              const profile = yield* store.getProfile(workspaceId, payload.profileId).pipe(
                Effect.mapError(
                  (err) =>
                    new ApiBadRequestError({
                      error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                    }),
                ),
              );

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
                .pipe(
                  Effect.mapError(
                    (err) =>
                      new ApiBadRequestError({
                        error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                      }),
                  ),
                );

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
          const found = yield* loadConnectSessionOrNotFound(store, workspaceId, params.sessionId);

          return { data: toConnectSessionDto(found) };
        }),
      )
      .handle("finalizeConnectSession", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "connections:manage",
          });

          const existing = yield* loadConnectSessionOrNotFound(
            store,
            workspaceId,
            params.sessionId,
          );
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
          if (missingAccountIds.length > 0) {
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
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );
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
          const serviceUrl = payload.serviceUrl ?? "https://bsky.social";
          const safeUrl = yield* validateOutboundUrl(serviceUrl).pipe(Effect.option);
          if (Option.isNone(safeUrl)) {
            return yield* new ApiBadRequestError({
              error: {
                code: "INVALID_REQUEST",
                message: "serviceUrl must be a valid public HTTPS PDS endpoint.",
                retryable: false,
              },
            });
          }

          if (payload.profileId !== undefined) {
            const profile = yield* store.getProfile(workspaceId, payload.profileId).pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );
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
      )
      .handle("initiateMediaUpload", ({ payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          const mediaId = MediaAssetId.make(`med_${randomTokenHex(10)}`);
          const useMultipart =
            payload.multipart === true || payload.byteSize > MULTIPART_THRESHOLD_BYTES;

          if (useMultipart) {
            const signed = yield* mediaStorage
              .initiateMultipartUpload({
                byteSize: payload.byteSize,
                filename: payload.fileName,
                ...(Option.isSome(maybeHttpClient) ? { httpClient: maybeHttpClient.value } : {}),
                mediaAssetId: mediaId,
                mimeType: payload.mimeType,
                ...(payload.partSizeBytes !== undefined
                  ? { partSizeBytes: payload.partSizeBytes }
                  : {}),
                workspaceId: WorkspaceId.make(workspaceId),
              })
              .pipe(
                Effect.mapError(
                  (err) =>
                    new ApiBadRequestError({
                      error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                    }),
                ),
              );

            yield* store
              .createUploadSession({
                mediaId,
                objectKey: signed.objectKey,
                publicUrl: signed.publicUrl,
                uploadId: signed.uploadId,
                workspaceId,
              })
              .pipe(
                Effect.mapError(
                  (err) =>
                    new ApiBadRequestError({
                      error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                    }),
                ),
              );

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
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          yield* store
            .createUploadSession({
              mediaId,
              objectKey: signed.objectKey,
              publicUrl: signed.publicUrl,
              uploadId: undefined,
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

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
      )
      .handle("resignMediaUploadParts", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          const pendingOpt = yield* store.getUploadSession(workspaceId, params.mediaId).pipe(
            Effect.mapError(
              (err) =>
                new ApiBadRequestError({
                  error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                }),
            ),
          );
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

          const parts = yield* mediaStorage
            .presignUploadParts({
              objectKey: pending.objectKey,
              partNumbers: payload.partNumbers,
              uploadId: pending.uploadId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          return { data: { parts: [...parts] } };
        }),
      )
      .handle("completeMediaUpload", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "media:write",
          });
          const claimed = yield* store
            .claimUploadSessionTransition({
              mediaId: params.mediaId,
              targetStatus: "completing",
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          if (claimed.kind === "not_found") {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Pending media upload "${params.mediaId}" was not found.`,
                retryable: false,
              },
            });
          }

          if (claimed.kind === "conflict") {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Media upload "${params.mediaId}" cannot be completed from status "${claimed.status}".`,
                retryable: false,
              },
            });
          }

          const pending = claimed.session;
          if (pending.uploadId !== undefined) {
            yield* mediaStorage
              .completeMultipartUpload({
                ...(Option.isSome(maybeHttpClient) ? { httpClient: maybeHttpClient.value } : {}),
                objectKey: pending.objectKey,
                parts: payload.parts ?? [],
                uploadId: pending.uploadId,
              })
              .pipe(
                Effect.tapError(() =>
                  store
                    .finalizeUploadSession({
                      mediaId: params.mediaId,
                      nextStatus: "open",
                      workspaceId,
                    })
                    .pipe(Effect.ignore),
                ),
                Effect.mapError(
                  (err) =>
                    new ApiBadRequestError({
                      error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                    }),
                ),
              );
          }

          yield* store
            .finalizeUploadSession({
              mediaId: params.mediaId,
              nextStatus: "completed",
              workspaceId,
            })
            .pipe(Effect.ignore);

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
          const claimed = yield* store
            .claimUploadSessionTransition({
              mediaId: params.mediaId,
              targetStatus: "aborting",
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          if (claimed.kind === "not_found") {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Pending media upload "${params.mediaId}" was not found.`,
                retryable: false,
              },
            });
          }

          if (claimed.kind === "conflict") {
            return yield* new ApiConflictError({
              error: {
                code: "CONFLICT",
                message: `Media upload "${params.mediaId}" cannot be aborted from status "${claimed.status}".`,
                retryable: false,
              },
            });
          }

          const pending = claimed.session;
          if (pending.uploadId !== undefined) {
            yield* mediaStorage
              .abortMultipartUpload({
                ...(Option.isSome(maybeHttpClient) ? { httpClient: maybeHttpClient.value } : {}),
                objectKey: pending.objectKey,
                uploadId: pending.uploadId,
              })
              .pipe(
                Effect.tapError(() =>
                  store
                    .finalizeUploadSession({
                      mediaId: params.mediaId,
                      nextStatus: "open",
                      workspaceId,
                    })
                    .pipe(Effect.ignore),
                ),
                Effect.mapError(
                  (err) =>
                    new ApiBadRequestError({
                      error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                    }),
                ),
              );
          }

          yield* store
            .finalizeUploadSession({
              mediaId: params.mediaId,
              nextStatus: "aborted",
              workspaceId,
            })
            .pipe(Effect.ignore);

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
              const safeUrl = yield* validateOutboundUrl(payload.sourceUrl).pipe(Effect.option);
              if (Option.isNone(safeUrl)) {
                return yield* new ApiBadRequestError({
                  error: {
                    code: "INVALID_REQUEST",
                    message: "sourceUrl must be a valid public HTTPS URL (SSRF blocked).",
                    retryable: false,
                  },
                });
              }

              const mediaId = `med_${randomTokenHex(10)}`;
              const safeName = payload.fileName.replaceAll(/[^a-zA-Z0-9._-]/g, "-").slice(0, 120);
              const objectKey = `workspaces/${workspaceId}/media/${mediaId}/${safeName || "asset.bin"}`;
              const publicUrl = safeUrl.value.toString();

              if (Option.isSome(maybeOpStore)) {
                const nowMs = yield* Clock.currentTimeMillis;
                const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
                yield* maybeOpStore.value
                  .saveMediaAsset({
                    byteSize: 0,
                    contentType: payload.mimeType ?? "application/octet-stream",
                    createdAtIso: nowIso,
                    fileName: safeName || "asset.bin",
                    mediaAssetId: mediaId,
                    objectKey,
                    publicUrl,
                    workspaceId,
                  })
                  .pipe(Effect.ignore);
              }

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
          yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });

          const issues: PostValidationDiagnostic<(typeof payload.targets)[number]["platform"]>[] =
            [];
          const warnings: PostValidationDiagnostic<(typeof payload.targets)[number]["platform"]>[] =
            [];

          for (const target of payload.targets) {
            const diag = collectTargetValidationDiagnostics(target, payload.parts);
            issues.push(...diag.issues);
            warnings.push(...diag.warnings);
          }

          return {
            data: {
              issues,
              valid: issues.length === 0,
              warnings,
            },
          };
        }),
      )
      .handle("retryPostTarget", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:publish",
            requiredCapability: "workspace:publish",
          });
          if (Option.isSome(maybePealClient)) {
            const postsView = yield* maybePealClient.value.WorkspacePosts.get(
              WorkspaceId.make(workspaceId),
              { headers: request.headers },
            ).pipe(Effect.option);
            if (Option.isSome(postsView) && postsView.value !== null) {
              const post = postsView.value.posts[params.postId];
              if (post === undefined) {
                return yield* new ApiNotFoundError({
                  error: {
                    code: "NOT_FOUND",
                    message: `Post "${params.postId}" was not found in this workspace.`,
                    retryable: false,
                  },
                });
              }

              const target = (post.targets ?? []).find((t) => t.targetId === params.targetId);
              if (target === undefined) {
                return yield* new ApiNotFoundError({
                  error: {
                    code: "NOT_FOUND",
                    message: `Target "${params.targetId}" was not found on post "${params.postId}".`,
                    retryable: false,
                  },
                });
              }

              if (post.status === "published") {
                return yield* new ApiConflictError({
                  error: {
                    code: "TARGET_ALREADY_PUBLISHED",
                    message: `Post "${params.postId}" target "${params.targetId}" is already published and cannot be retried.`,
                    retryable: false,
                  },
                });
              }
            }
          }

          return {
            data: {
              postId: params.postId,
              status: "queued" as const,
              targetId: params.targetId,
            },
          };
        }),
      )
      .handle("approvePost", ({ params, request }) =>
        Effect.gen(function* () {
          const { actor } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Approving posts",
            requiredCapability: "posts:review",
          });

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
          if (query.connectionId !== undefined && query.connectionId.length > 0) {
            const job = yield* store
              .getBackfillJob({
                accountRefId: query.connectionId,
                scope: "organic_post",
                workspaceId,
              })
              .pipe(Effect.orElseSucceed(() => Option.none()));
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
              ...(query.connectionId !== undefined ? { connectionId: query.connectionId } : {}),
              cursor: parseCursorSeq(query.cursor),
              limit,
              ...(query.platform !== undefined ? { platformOrNetwork: query.platform } : {}),
              ...(query.profileId !== undefined ? { profileId: query.profileId } : {}),
              scope: "organic_post",
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          const items: OrganicPostMetricSnapshot[] = [];
          for (const row of page.items) {
            const decoded = Schema.decodeOption(OrganicPostJson)(row.payloadJson);
            if (Option.isSome(decoded)) {
              items.push({ ...decoded.value, deltaSeq: row.deltaSeq });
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
          const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)));
          const page = yield* store
            .listAnalyticsSnapshots({
              ...(query.connectionId !== undefined ? { connectionId: query.connectionId } : {}),
              cursor: parseCursorSeq(query.cursor),
              limit,
              ...(query.platform !== undefined ? { platformOrNetwork: query.platform } : {}),
              ...(query.profileId !== undefined ? { profileId: query.profileId } : {}),
              scope: "organic_account",
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          const items: OrganicAccountMetricSnapshot[] = [];
          for (const row of page.items) {
            const decoded = Schema.decodeOption(OrganicAccountJson)(row.payloadJson);
            if (Option.isSome(decoded)) {
              items.push({ ...decoded.value, deltaSeq: row.deltaSeq });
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

          const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 50)));
          const page = yield* store
            .listAnalyticsSnapshots({
              ...(query.adAccountId !== undefined ? { adAccountId: query.adAccountId } : {}),
              cursor: parseCursorSeq(query.cursor),
              limit,
              ...(query.network !== undefined ? { platformOrNetwork: query.network } : {}),
              ...(query.profileId !== undefined ? { profileId: query.profileId } : {}),
              scope: "paid_ad",
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

          const items: PaidAdDailyMetric[] = [];
          for (const row of page.items) {
            const decoded = Schema.decodeOption(PaidAdJson)(row.payloadJson);
            if (Option.isSome(decoded)) {
              items.push({ ...decoded.value, deltaSeq: row.deltaSeq });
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
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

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
          const [profilesPage, dlqEntries, socialCreds, endpoints, billing, postsView] =
            yield* Effect.all(
              [
                store
                  .listProfiles({ limit: 1000, workspaceId })
                  .pipe(Effect.orElseSucceed(() => ({ items: [], nextCursor: null }))),
                store.listWebhookDlq(workspaceId).pipe(Effect.orElseSucceed(() => [])),
                Option.isSome(maybeVault)
                  ? maybeVault.value
                      .listWorkspaceSocialCredentials(workspaceId)
                      .pipe(Effect.orElseSucceed(() => []))
                  : Effect.succeed([]),
                Option.isSome(maybeOpStore)
                  ? maybeOpStore.value
                      .listActiveWebhookEndpoints(workspaceId)
                      .pipe(Effect.orElseSucceed(() => []))
                  : Effect.succeed([]),
                Option.isSome(maybeOpStore)
                  ? maybeOpStore.value
                      .getWorkspaceBilling(workspaceId)
                      .pipe(Effect.orElseSucceed(() => null))
                  : Effect.succeed(null),
                Option.isSome(maybePealClient)
                  ? maybePealClient.value.WorkspacePosts.get(WorkspaceId.make(workspaceId), {
                      headers: request.headers,
                    }).pipe(Effect.orElseSucceed(() => null))
                  : Effect.succeed(null),
              ],
              { concurrency: 6 },
            );

          const nowMs = yield* Clock.currentTimeMillis;
          const postsPublishedThisMonth = countPostsPublishedInUtcMonth(postsView, nowMs);

          return {
            data: {
              accountsConnected: socialCreds.length,
              dlqCount: dlqEntries.filter((entry) => entry.replayedAt === null).length,
              planTier: billing?.tier ?? "free",
              postsPublishedThisMonth,
              profilesCount: profilesPage.items.length,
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
          const eventType = payload.eventType ?? "post.published";
          const deliveryId = `whd_test_${randomTokenHex(8)}`;
          const nowMs = yield* Clock.currentTimeMillis;
          const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

          if (Option.isSome(maybeOpStore)) {
            const endpoints = yield* maybeOpStore.value
              .listActiveWebhookEndpoints(workspaceId)
              .pipe(Effect.orElseSucceed(() => []));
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

            const syntheticBody = yield* encodeJson({
              data: { endpointId: target.id, synthetic: true, workspaceId },
              eventId: deliveryId,
              occurredAt: nowIso,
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
              .pipe(Effect.ignore);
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
      )
      .handle("replayWebhookDelivery", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "workspace:write",
            requiredCapability: "workspace:write",
          });
          const claim = yield* store
            .claimWebhookDlqForReplay(workspaceId, params.endpointId, params.deliveryId)
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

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
                    .releaseWebhookDlqReplayClaim(
                      workspaceId,
                      params.endpointId,
                      params.deliveryId,
                      claim.replayedAt,
                    )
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

          if (payload.network === "x" && !config.xAdsEnabled) {
            return yield* new ApiForbiddenError({
              error: {
                code: "FEATURE_DISABLED",
                hint: "Set X_ADS_ENABLED=true with approved X Ads partner credentials to enable X Ads.",
                message: "X Ads v12 is disabled on this deployment.",
                retryable: false,
              },
            });
          }

          if (!validateRedirectUrl(payload.redirectUrl)) {
            return yield* new ApiBadRequestError({
              error: {
                code: "INVALID_REQUEST",
                message: "redirectUrl must be an https:// URL (or http://localhost in dev).",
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
                Effect.mapError((err) =>
                  mapDisconnectAdAccountError(
                    params.connectionId,
                    err._tag,
                    err._tag === "Forbidden" ? err.reason : undefined,
                  ),
                ),
              );
          }

          if (Option.isSome(maybeOpStore)) {
            yield* maybeOpStore.value
              .deleteEncryptedToken(workspaceId, params.connectionId)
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
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Configuring paid ad spend ceilings",
            requiredCapability: "ads:configureCaps",
          });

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

          const safety: AdAccountSafetyDto = {
            adAccountId: params.adAccountId,
            currency: payload.currency,
            dailyBudgetCapMinorUnits: payload.dailyBudgetCapMinorUnits,
            enableWrites: payload.enableWrites,
            learningPhaseWarnDeltaPct:
              payload.learningPhaseWarnDeltaPct ?? DEFAULT_LEARNING_PHASE_WARN_DELTA_PCT,
            max24hBudgetDeltaPct: payload.max24hBudgetDeltaPct ?? DEFAULT_MAX_24H_BUDGET_DELTA_PCT,
            maxCampaignsCreatedPer24h:
              payload.maxCampaignsCreatedPer24h ?? DEFAULT_MAX_CAMPAIGNS_CREATED_PER_24H,
            monthlySpendCeilingMinorUnits: payload.monthlySpendCeilingMinorUnits,
            status: payload.enableWrites ? "writesApproved" : "connectedReadOnly",
          };

          const saved = yield* store.upsertAdAccountSafety(workspaceId, safety).pipe(
            Effect.mapError(
              (err) =>
                new ApiBadRequestError({
                  error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                }),
            ),
          );

          // Mirror safety ceiling into the domain AdAccount aggregate if connected there.
          if (Option.isSome(maybePealClient)) {
            yield* maybePealClient.value
              .ConfigureAdAccountWrites(
                new ConfigureAdAccountWrites({
                  adAccountId: AdAccountId.make(params.adAccountId),
                  dailyBudgetCapCents: payload.dailyBudgetCapMinorUnits,
                  enableWrites: payload.enableWrites,
                  monthlySpendCeilingCents: payload.monthlySpendCeilingMinorUnits,
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: request.headers },
              )
              .pipe(Effect.ignore);
          }

          return { data: saved };
        }),
      )
      .handle("proposeAdChangeSheet", ({ payload, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            requiredApiScope: "ads:propose",
            requiredCapability: "ads:propose",
          });

          if (payload.network === "x" && !config.xAdsEnabled) {
            return yield* new ApiForbiddenError({
              error: {
                code: "FEATURE_DISABLED",
                message: "X Ads v12 is disabled on this deployment.",
                retryable: false,
              },
            });
          }

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: "/v1/ads/change-sheets",
              payload: {
                adAccountId: payload.adAccountId,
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
                .pipe(
                  Effect.mapError(
                    (err) =>
                      new ApiBadRequestError({
                        error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                      }),
                  ),
                );
              const { budgetDeltaPct, learningPhaseWarning } = yield* evaluateProposedBudgetDelta(
                payload,
                Option.getOrUndefined(safetyOpt),
              );

              const nowMs = yield* Clock.currentTimeMillis;
              const id = `acs_prop_${randomTokenHex(8)}`;
              const sheet: AdChangeSheetDto = {
                adAccountId: payload.adAccountId,
                approvedBy: null,
                budgetDeltaPct,
                createdAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                currency: payload.currency,
                currentValue: payload.currentValue,
                field: payload.field,
                id,
                kind: payload.kind,
                learningPhaseWarning,
                network: payload.network,
                proposedBy: actor.userId,
                proposedByKind: actor.via._tag === "Session" ? "member" : "agent",
                proposedValue: payload.proposedValue,
                rationale: payload.rationale,
                status: "pendingApproval",
                targetRef: payload.targetRef,
              };

              const created = yield* store
                .createAdChangeSheet({
                  proposedDailyBudgetMinorUnits: payload.proposedDailyBudgetMinorUnits ?? null,
                  sheet,
                  workspaceId,
                })
                .pipe(
                  Effect.mapError(
                    (err) =>
                      new ApiBadRequestError({
                        error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                      }),
                  ),
                );

              // Mirror Change Sheet into domain AdChangeProposal aggregate when connected.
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
                      proposalId: AdChangeProposalId.make(created.id),
                      proposedDailyBudgetCents: payload.proposedDailyBudgetMinorUnits ?? 0,
                      proposedValue: payload.proposedValue,
                      rationale: payload.rationale,
                      targetRef: payload.targetRef,
                      workspaceId: WorkspaceId.make(workspaceId),
                    }),
                    { headers: request.headers },
                  )
                  .pipe(Effect.ignore);
              }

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

          const found = yield* store.getAdChangeSheet(workspaceId, params.changeSheetId).pipe(
            Effect.mapError(
              (err) =>
                new ApiBadRequestError({
                  error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                }),
            ),
          );
          if (Option.isNone(found)) {
            return yield* new ApiNotFoundError({
              error: {
                code: "NOT_FOUND",
                message: `Change Sheet "${params.changeSheetId}" was not found.`,
                retryable: false,
              },
            });
          }

          return { data: found.value };
        }),
      )
      .handle("approveAdChangeSheet", ({ params, request }) =>
        Effect.gen(function* () {
          const { actor, workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Approving paid ad Change Sheets",
            requiredCapability: "ads:approve",
          });

          return yield* withIdempotency(
            {
              headers: request.headers,
              method: "POST",
              path: `/v1/ads/change-sheets/${params.changeSheetId}/approve`,
              payload: { changeSheetId: params.changeSheetId },
              responseCodec: Schema.Struct({ data: AdChangeSheetDto }),
              workspaceId,
            },
            Effect.gen(function* () {
              // Fetch live month-to-date spend from domain WorkspaceAds if this account is connected.
              const { adsView, currentMonthSpendMinorUnits } = yield* loadApprovalSpendContext(
                workspaceId,
                params.changeSheetId,
                request.headers,
              );

              const result = yield* store
                .approveAdChangeSheet({
                  approvedBy: actor.userId,
                  changeSheetId: params.changeSheetId,
                  currentMonthSpendMinorUnits,
                  workspaceId,
                })
                .pipe(
                  Effect.mapError(
                    (err) =>
                      new ApiBadRequestError({
                        error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                      }),
                  ),
                );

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

              // Execute live upstream ad mutation via domain ApproveAdChange when connected.
              if (
                Option.isSome(maybePealClient) &&
                adsView !== null &&
                adsView.accounts[result.sheet.adAccountId] !== undefined
              ) {
                yield* maybePealClient.value
                  .ApproveAdChange(
                    new ApproveAdChange({
                      adAccountId: AdAccountId.make(result.sheet.adAccountId),
                      proposalId: AdChangeProposalId.make(result.sheet.id),
                      workspaceId: WorkspaceId.make(workspaceId),
                    }),
                    { headers: request.headers },
                  )
                  .pipe(Effect.ignore);
              }

              return { data: result.sheet };
            }),
          );
        }),
      )
      .handle("rejectAdChangeSheet", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Rejecting paid ad Change Sheets",
            requiredCapability: "ads:approve",
          });

          const result = yield* store
            .rejectAdChangeSheet({
              changeSheetId: params.changeSheetId,
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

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

          if (Option.isSome(maybePealClient)) {
            yield* maybePealClient.value
              .RejectAdChange(
                new RejectAdChange({
                  proposalId: AdChangeProposalId.make(params.changeSheetId),
                  reason: payload.reason ?? "Rejected via Change Sheet API",
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: request.headers },
              )
              .pipe(Effect.ignore);
          }

          return { data: result.sheet };
        }),
      )
      .handle("rollbackAdChangeSheet", ({ params, request }) =>
        Effect.gen(function* () {
          const { workspaceId } = yield* requireWorkspace(request.headers, {
            humanSessionAction: "Rolling back paid ad Change Sheets",
            requiredCapability: "ads:approve",
          });

          const result = yield* store
            .rollbackAdChangeSheet({
              changeSheetId: params.changeSheetId,
              workspaceId,
            })
            .pipe(
              Effect.mapError(
                (err) =>
                  new ApiBadRequestError({
                    error: { code: "INVALID_REQUEST", message: err.reason, retryable: false },
                  }),
              ),
            );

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

          if (Option.isSome(maybePealClient)) {
            yield* maybePealClient.value
              .RollbackAdChange(
                new RollbackAdChange({
                  proposalId: AdChangeProposalId.make(params.changeSheetId),
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: request.headers },
              )
              .pipe(Effect.ignore);
          }

          return { data: result.sheet };
        }),
      );
  }),
);
