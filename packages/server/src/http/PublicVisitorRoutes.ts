import type { Actor, ReviewBatchState, WorkspaceConnections, WorkspacePosts } from "@peal/domain";
import {
  CreateConnectLink,
  CreateReviewBatch,
  CreateWorkspace,
  InitializeBilling,
  maxShareLinkDays,
  PealApi,
  RecordReviewDecision,
  generateWorkspaceId,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { SingleEmailAddress } from "@peal/shared/EmailAddress";
import { ConnectLinkId, PostId, ReviewBatchId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { roleHasCapability } from "@peal/shared/Roles";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import { coverMediaIdOf } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { workspaceAccountLimit } from "../billing/AccountLimit.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { OperationalStoreShape } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { takeUserMail } from "../mail/UserMail.ts";
import { workspaceDisplayName } from "../mail/WorkspaceDisplayName.ts";
import { MediaStorage, resolveMediaDeliveryUrl } from "../media/MediaStorage.ts";
import { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { StoredPosts } from "../runtime/StoredPosts.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import { makeAnswerOnce } from "./AnswerOnce.ts";
import {
  ConnectVisitorMetadataSchema,
  ReviewVisitorMetadataSchema,
  workspaceMemberMarkKey,
} from "./DomainSync.ts";
import {
  isSafeIdentifier,
  orUnavailableResponse,
  randomTokenHex,
  readBoundedJsonBody,
  readBoundedRequestText,
  recordOwnerAudit,
  requireHumanOwnerActor,
  requireSignedInHumanActor,
  requireWorkspaceMemberActor,
  unavailableResponse,
} from "./HttpHelpers.ts";
import {
  enforceSocialStartPlanLimit,
  oauthStartedResponse,
  startAdOAuthFlow,
  startSocialOAuthFlow,
} from "./OAuthConnectRoutes.ts";
import { issueShareLink } from "./ShareLinks.ts";

const CreateReviewBatchBodySchema = Schema.Struct({
  expiresInDays: Schema.optional(Schema.Int),
  postIds: CreateReviewBatch.fields.postIds,
  recipientEmail: Schema.optional(SingleEmailAddress),
  reviewBatchId: Schema.optional(ReviewBatchId),
  title: CreateReviewBatch.fields.title,
});

const RecordVisitorReviewDecisionBodySchema = Schema.Struct({
  comment: Schema.optional(RecordReviewDecision.fields.comment),
  contentDigest: Schema.NonEmptyString,
  decision: Schema.Literals(["approved", "changesRequested"]),
  postId: PostId,
  reviewerName: RecordReviewDecision.fields.reviewerName,
});

const CreateConnectLinkBodySchema = Schema.Struct({
  allowedAdNetworks: Schema.Array(AdNetwork),
  allowedPlatforms: Schema.Array(SocialPlatform),
  connectLinkId: Schema.optional(ConnectLinkId),
  expiresInDays: Schema.optional(Schema.Int),
  label: Schema.NonEmptyString,
  maxUses: Schema.optional(Schema.Int),
});

const BootstrapWorkspaceBodySchema = Schema.Struct({
  name: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  timeZone: Schema.optional(TimeZone),
});

const StartPublicConnectSocialBodySchema = Schema.Struct({
  loginKind: Schema.optional(SocialLoginKind),
  reconnectAccountId: Schema.optional(Schema.NonEmptyString),
});

interface ResolvedReviewMediaEntry {
  readonly contentType: string;
  readonly fileName: string;
  readonly id: string;
  /** Changes when another file takes the place of this one. */
  readonly identity: string;
  readonly url: string;
}

interface ReviewPostPartRef {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly mediaIds: readonly string[];
}

interface ReviewPostTargetRef {
  readonly options?: TargetOptions | undefined;
  readonly overrideParts?: readonly ReviewPostPartRef[] | undefined;
}

interface ReviewPostSummaryRef {
  readonly parts?: readonly ReviewPostPartRef[] | undefined;
  readonly revision: number;
  readonly targets?: readonly ReviewPostTargetRef[] | undefined;
}

const ContentDigestJson = Schema.fromJsonString(
  Schema.Tuple([
    Schema.String,
    Schema.Int,
    Schema.Array(Schema.Tuple([Schema.String, Schema.NullOr(Schema.String)])),
  ]),
);

/**
 * Whether the page can show all of a post. A post that isn't in the view yet, or that an old version
 * saved without its content, can't be shown, so nobody can decide on it.
 */
const isReviewable = (summary: ReviewPostSummaryRef | undefined): summary is ReviewPostSummaryRef =>
  summary?.parts !== undefined && summary.parts.length > 0 && summary.targets !== undefined;

/**
 * Identifies what a reviewer was shown for one post: the revision of its content (text, targets,
 * settings, media choice) and the files behind its media, including the ones that are missing.
 */
const reviewContentDigest = (
  postId: string,
  summary: ReviewPostSummaryRef,
  mediaIds: readonly string[],
  mediaById: ReadonlyMap<string, ResolvedReviewMediaEntry>,
): Effect.Effect<string> =>
  Schema.encodeEffect(ContentDigestJson)([
    postId,
    summary.revision,
    mediaIds.map((mediaId) => [mediaId, mediaById.get(mediaId)?.identity ?? null] as const),
  ]).pipe(Effect.orDie, Effect.flatMap(sha256Hex));

const contentChangedResponse = HttpServerResponse.jsonUnsafe(
  {
    code: "CONTENT_CHANGED",
    error: "This post changed after you opened it. Check the new version, then decide again.",
  },
  { status: 409 },
);

/**
 * The most files one review page can show. Each comes with a signed address of its own, and anyone
 * with the link can ask for all of them again and again.
 */
const MAX_REVIEW_FILES = 2000;
/** How much of a file's name the page gets. Names saved before uploads had a limit can be longer. */
const MAX_REVIEW_FILE_NAME = 256;

const tooManyFilesResponse = HttpServerResponse.jsonUnsafe(
  {
    code: "REVIEW_TOO_LARGE",
    error: "This review has too many files to show. Ask for it to be split into smaller ones.",
  },
  { status: 413 },
);

const contentUnavailableResponse = HttpServerResponse.jsonUnsafe(
  {
    code: "CONTENT_UNAVAILABLE",
    error: "This post can't be shown right now, so no decision was recorded. Reload the page.",
  },
  { status: 409 },
);

/** Expiry of a new share link: 7 days unless asked otherwise, never past the longest lifetime. */
const shareLinkExpiry = (nowMs: number, days = 7): DateTime.Utc =>
  DateTime.add(DateTime.makeUnsafe(nowMs), {
    days: Math.min(maxShareLinkDays, Math.max(1, days)),
  });

const optionalPublicReviewTitle = (summary: { readonly title?: string } | undefined) =>
  summary?.title !== undefined && summary.title.length > 0 ? { title: summary.title } : {};

type PostSummaryView = (typeof WorkspacePosts)["~state"]["posts"][string];
type ConnectionViews = (typeof WorkspaceConnections)["~state"]["connections"];

/**
 * A target with the account it goes to, as its connection names it. Anyone with the link reads this,
 * so it names each field: one that is added to a post later stays private until it is listed here.
 */
const withAccountNames = (
  target: NonNullable<PostSummaryView["targets"]>[number],
  connections: ConnectionViews | undefined,
) => {
  const connection = connections?.[target.socialAccountId];
  const { firstComment, options, overrideParts, permalink, status } = target;

  return {
    platform: target.platform,
    socialAccountId: target.socialAccountId,
    targetId: target.targetId,
    ...(firstComment !== undefined ? { firstComment } : {}),
    ...(options !== undefined ? { options } : {}),
    ...(overrideParts !== undefined ? { overrideParts } : {}),
    ...(permalink !== undefined ? { permalink } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(connection !== undefined
      ? { accountHandle: connection.handle, accountName: connection.displayName }
      : {}),
  };
};

/** What the review page shows about a post, apart from its media. */
export const describeReviewPost = (
  summary: PostSummaryView | undefined,
  connections: ConnectionViews | undefined,
) => ({
  partCount: summary?.partCount ?? 0,
  parts: summary?.parts ?? [],
  previewText: summary?.previewText ?? "",
  scheduledAt: summary?.scheduledAt ?? null,
  status: summary?.status ?? "draft",
  targetCount: summary?.targetCount ?? 0,
  targets: (summary?.targets ?? []).map((target) => withAccountNames(target, connections)),
  timeZone: summary?.timeZone ?? null,
  ...optionalPublicReviewTitle(summary),
});

const optionalAltText = (altText: string | undefined) =>
  altText !== undefined && altText.length > 0 ? { altText } : {};

const buildPublicReviewMediaItem = (
  entry: ResolvedReviewMediaEntry,
  altText: string | undefined,
) => ({
  ...optionalAltText(altText),
  contentType: entry.contentType,
  fileName: entry.fileName,
  id: entry.id,
  publicUrl: entry.url,
  url: entry.url,
});

const addUniqueId = (list: string[], seen: Set<string>, id: string): void => {
  if (!seen.has(id)) {
    seen.add(id);
    list.push(id);
  }
};

const setFirstNonEmptyAlt = (
  map: Map<string, string>,
  { id, rawAlt }: { readonly id: string; readonly rawAlt: string | undefined },
): void => {
  const alt = rawAlt?.trim() ?? "";
  if (alt.length > 0 && !map.has(id)) {
    map.set(id, alt);
  }
};

/**
 * Media that some account will publish. Shared media counts only when an account uses the shared
 * version, as in `PostDispatchWorker` and on the review page.
 */
const publishedMediaIds = ({ parts, targets }: ReviewPostSummaryRef): ReadonlySet<string> => {
  const effectiveParts =
    targets === undefined || Array.isReadonlyArrayEmpty(targets)
      ? (parts ?? [])
      : targets.flatMap(({ overrideParts }) =>
          overrideParts !== undefined && overrideParts.length > 0 ? overrideParts : (parts ?? []),
        );
  const covers = (targets ?? []).flatMap(({ options }) => coverMediaIdOf(options) ?? []);

  return new Set([...effectiveParts.flatMap((part) => part.mediaIds), ...covers]);
};

const collectPostMediaRefs = (
  summary: ReviewPostSummaryRef | undefined,
  distinctBatchIds: string[],
  seenBatchIds: Set<string>,
  batchAltMap: Map<string, string>,
) => {
  const mediaIds: string[] = [];
  const seenPostIds = new Set<string>();
  const altTextByMediaId = new Map<string, string>();
  const allParts = [
    ...(summary?.parts ?? []),
    ...(summary?.targets ?? []).flatMap((target) => target.overrideParts ?? []),
  ];

  for (const part of allParts) {
    for (const mediaId of part.mediaIds) {
      addUniqueId(mediaIds, seenPostIds, mediaId);
      addUniqueId(distinctBatchIds, seenBatchIds, mediaId);
      const rawAlt = part.altTextByMediaId?.[mediaId];
      setFirstNonEmptyAlt(altTextByMediaId, { id: mediaId, rawAlt });
      setFirstNonEmptyAlt(batchAltMap, { id: mediaId, rawAlt });
    }
  }

  for (const { options } of summary?.targets ?? []) {
    const coverId = coverMediaIdOf(options);
    if (coverId !== undefined) {
      addUniqueId(mediaIds, seenPostIds, coverId);
      addUniqueId(distinctBatchIds, seenBatchIds, coverId);
    }
  }

  return { altTextByMediaId, mediaIds };
};

const collectReviewBatchMediaRefs = (
  postIds: readonly string[],
  postsMap: Readonly<Record<string, ReviewPostSummaryRef>> | undefined,
) => {
  const distinctMediaIds: string[] = [];
  const seenBatchMediaIds = new Set<string>();
  const batchAltTextByMediaId = new Map<string, string>();
  const postMediaRefs = new Map<
    string,
    { readonly altTextByMediaId: Map<string, string>; readonly mediaIds: string[] }
  >();

  for (const postId of postIds) {
    postMediaRefs.set(
      postId,
      collectPostMediaRefs(
        postsMap?.[postId],
        distinctMediaIds,
        seenBatchMediaIds,
        batchAltTextByMediaId,
      ),
    );
  }

  return { batchAltTextByMediaId, distinctMediaIds, postMediaRefs };
};

const REVIEW_MEDIA_LOOKUP_BATCH_SIZE = 500;

const resolvePublicReviewMediaMap = (input: {
  readonly config: ServerConfigValues;
  readonly distinctMediaIds: readonly string[];
  readonly maybeMediaStorage: Option.Option<MediaStorage["Service"]>;
  readonly store: OperationalStoreShape;
  readonly workspaceId: string;
}): Effect.Effect<Map<string, ResolvedReviewMediaEntry>> =>
  Effect.gen(function* () {
    const idChunks: (readonly string[])[] = [];
    for (
      let offset = 0;
      offset < input.distinctMediaIds.length;
      offset += REVIEW_MEDIA_LOOKUP_BATCH_SIZE
    ) {
      idChunks.push(input.distinctMediaIds.slice(offset, offset + REVIEW_MEDIA_LOOKUP_BATCH_SIZE));
    }

    const foundAssets = (yield* Effect.forEach(
      idChunks,
      (chunk) =>
        input.store
          .listMediaAssetsByIds(input.workspaceId, chunk)
          .pipe(Effect.orElseSucceed(() => [])),
      { concurrency: 1 },
    )).flat();

    const resolvedEntries = yield* Effect.forEach(
      foundAssets,
      (asset) =>
        // The reviewer sees the same stored object that publishing sends.
        resolveMediaDeliveryUrl({
          asset,
          config: input.config,
          expiresInSeconds: 900,
          maybeMediaStorage: input.maybeMediaStorage,
        }).pipe(
          Effect.map((resolvedUrl) => ({
            contentType: asset.contentType,
            fileName: asset.fileName.slice(0, MAX_REVIEW_FILE_NAME),
            id: asset.mediaAssetId,
            identity: `${asset.objectKey}\n${asset.contentType}\n${String(asset.byteSize)}`,
            url: resolvedUrl,
          })),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: 8 },
    );

    const byId = new Map<string, ResolvedReviewMediaEntry>();
    for (const entry of resolvedEntries) {
      if (entry !== null) {
        byId.set(entry.id, entry);
      }
    }

    return byId;
  });

const resolveConnectStartRedirect = (input: {
  readonly appUrl: string;
  readonly expectedSessionKind: "social_connect_session" | "ad_connect_session";
  readonly meta: typeof ConnectVisitorMetadataSchema.Type;
  readonly provider: string;
  readonly rawToken: string;
}): { readonly trustedSessionRedirectUrl: string } | { readonly returnTo: string } => {
  const stored = input.meta.redirectUrl?.trim() ?? "";
  if (input.meta.sessionKind === input.expectedSessionKind && stored.length > 0) {
    return { trustedSessionRedirectUrl: stored };
  }

  return {
    returnTo: `${stripTrailingSlashes(input.appUrl)}/connect/${encodeURIComponent(input.rawToken)}?connected=${encodeURIComponent(input.provider)}`,
  };
};

const LINK_UNAVAILABLE = "Peal couldn't check this link. Try again in a moment.";

const actorHasWorkspaceWrite = (actor: Actor): boolean => {
  if (actor._tag !== "Member" || !roleHasCapability(actor.role, "workspace:write")) {
    return false;
  }

  if (actor.via._tag === "ApiKey" || actor.via._tag === "OAuthMcp") {
    return actor.via.scopes.includes("workspace:write");
  }

  return true;
};

interface PublicReviewDecisionEntry {
  readonly comment: string | null;
  readonly decidedAt: string;
  readonly decision: "approved" | "changesRequested";
  readonly postId: string;
  readonly reviewerName: string;
  readonly revision: number;
}

const formatBatchDecisions = (
  batchDecisions: Extract<ReviewBatchState, { readonly _tag: "Active" }>["decisions"],
  postIds: readonly string[],
) => {
  const decisions: Record<string, PublicReviewDecisionEntry> = {};

  for (const postId of postIds) {
    const entry = batchDecisions[postId];
    if (entry !== undefined) {
      decisions[postId] = {
        comment: entry.comment,
        decidedAt: DateTime.formatIso(entry.decidedAt),
        decision: entry.decision,
        postId: entry.postId,
        reviewerName: entry.reviewerName,
        revision: entry.revision ?? 0,
      };
    }
  }

  return decisions;
};

/** How many accounts the workspace behind a public link can use, and whether it is full. */
const readAccountLimit = (
  store: OperationalStore["Service"],
  workspaceId: string,
  defaultBillingEnabled: boolean,
): Effect.Effect<
  { readonly atPlanLimit: boolean; readonly maxSocialAccounts: number | null },
  HttpServerResponse.HttpServerResponse
> =>
  Effect.gen(function* () {
    const billing = yield* store.getWorkspaceBilling(workspaceId);
    const maxSocialAccounts = workspaceAccountLimit(billing, defaultBillingEnabled);
    if (maxSocialAccounts === null) {
      return { atPlanLimit: false, maxSocialAccounts };
    }

    const activeCount = yield* store.countWorkspaceTokens(workspaceId, "social");

    return { atPlanLimit: activeCount >= maxSocialAccounts, maxSocialAccounts };
  }).pipe(
    orUnavailableResponse(
      "Peal couldn't check whether this workspace has room for an account. Try again in a moment.",
    ),
  );

/**
 * Durable public visitor endpoints (`/api/public/review/:token`, `/api/public/connect/:token`),
 * authenticated creator helpers persisting visitor capability hashes in `peal_visitor_tokens`,
 * and atomic workspace bootstrap (`POST /api/workspaces/bootstrap`).
 */
export const PublicVisitorRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const storedPosts = yield* StoredPosts;
    const mailer = yield* Mailer;
    const maybeCommitted = yield* Effect.serviceOption(CommittedDomain);
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const answerOnce = yield* makeAnswerOnce.pipe(Effect.provideService(ServerConfig, config));

    /** Runs a handler, whose failures are the responses it answers. */
    const answerRequest = <A, E, R>(handler: Effect.Effect<A, E, R>) =>
      handler.pipe(
        Effect.catch((response) => Effect.succeed(response)),
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(TokenVault, vault),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
        Effect.provideService(Mailer, mailer),
      );

    /** The link behind a token, or `null` for none. One that can't be looked up may still work. */
    const findVisitorLink = (tokenHash: string) =>
      store.findVisitorTokenByHash(tokenHash).pipe(orUnavailableResponse(LINK_UNAVAILABLE));

    // 1. Atomic Workspace Bootstrap (creates Workspace + BillingAccount + Membership + Billing snapshot)
    yield* router.add("POST", "/api/workspaces/bootstrap", (request) =>
      Effect.gen(function* () {
        const human = yield* requireSignedInHumanActor(request.headers);
        const body = yield* readBoundedJsonBody(request, BootstrapWorkspaceBodySchema);

        return yield* answerOnce(
          { caller: human.userId, payload: body, request, scope: human.userId },
          Effect.gen(function* () {
            const workspaceId = generateWorkspaceId();
            const timeZone = body.timeZone ?? TimeZone.make("UTC");

            const receipt = yield* peal
              .CreateWorkspace(
                new CreateWorkspace({
                  name: body.name,
                  ownerId: UserId.make(human.userId),
                  slug: body.slug,
                  timeZone,
                  workspaceId,
                }),
                { headers: request.headers },
              )
              .pipe(
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Could not create workspace: ${String(error)}` },
                    { status: 400 },
                  ),
                ),
              );

            const sysHeaders = yield* auth.internalSystemHeaders("workspace-bootstrap");
            yield* peal
              .InitializeBilling(
                new InitializeBilling({
                  billingEnabled: config.billingEnabled,
                  workspaceId,
                }),
                { headers: sysHeaders },
              )
              .pipe(Effect.ignore);

            const existingMemberships = yield* store
              .listMembershipsForUser(human.userId)
              .pipe(Effect.orElseSucceed(() => []));
            const existingName = existingMemberships.find(
              (membership) => membership.workspaceId !== workspaceId,
            )?.name;
            const resolvedEmail = human.email ?? `${human.userId}@peal.local`;
            const resolvedUserName =
              existingName !== undefined && existingName.length > 0
                ? existingName
                : (resolvedEmail.split("@")[0] ?? human.userId);
            let resolvedMfaEnabled = false;
            if (human.actor._tag === "Person") {
              resolvedMfaEnabled = human.actor.via.secondFactor;
            } else if (human.actor._tag === "Member" && human.actor.via._tag === "Session") {
              resolvedMfaEnabled = human.actor.via.secondFactor;
            }

            const profile = {
              email: resolvedEmail,
              mfaEnabled: resolvedMfaEnabled,
              name: resolvedUserName,
              userId: human.userId,
              workspaceId,
            };

            // Domain sync has normally written the membership by now. This covers a sync that failed,
            // and only while nothing newer than the creation has been recorded.
            yield* store
              .applyAtVersion(
                {
                  key: workspaceMemberMarkKey(workspaceId, human.userId),
                  version: receipt.version,
                  workspaceId,
                },
                store.upsertMembership({ ...profile, role: "owner" }),
              )
              .pipe(Effect.ignore);

            yield* Effect.gen(function* () {
              const membership = yield* store.getMembership(workspaceId, human.userId);
              if (membership !== null) {
                yield* store.upsertMembership({ ...profile, role: membership.role });
              }

              if ((yield* store.getWorkspaceBilling(workspaceId)) === null) {
                yield* store.upsertWorkspaceBilling({
                  billingEnabled: config.billingEnabled,
                  byoXAppConfigured: false,
                  stripeCustomerId: null,
                  stripeSubscriptionId: null,
                  tier: "free",
                  workspaceId,
                });
              }
            }).pipe(Effect.ignore);

            yield* recordOwnerAudit({
              action: "workspace.bootstrapped",
              category: "workspace",
              metadata: { name: body.name, slug: body.slug },
              store,
              targetId: workspaceId,
              userId: human.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe(
              {
                billingEnabled: config.billingEnabled,
                name: body.name,
                role: "owner",
                slug: body.slug,
                timeZone,
                workspaceId,
              },
              { status: 201 },
            );
          }),
        );
      }).pipe(answerRequest),
    );

    // 2. Owner/Editor creates a Review Batch + durable hashed capability token + optional reviewBatchReady email
    yield* router.add("POST", "/api/workspaces/:workspaceId/review-batches", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const member = yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
          requiredApiScope: "workspace:write",
          requiredCapability: "workspace:write",
        });
        const body = yield* readBoundedJsonBody(request, CreateReviewBatchBodySchema);

        return yield* answerOnce(
          { caller: member.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const expiresAt = shareLinkExpiry(nowMs, body.expiresInDays);
            const reviewBatchId =
              body.reviewBatchId ?? ReviewBatchId.make(`rvb_${randomTokenHex(8)}`);

            const hasMissingPost = storedPosts
              .find(WorkspaceId.make(workspaceId), body.postIds)
              .pipe(
                Effect.map((posts) => body.postIds.some((postId) => !Object.hasOwn(posts, postId))),
                // A post saved a moment ago can take an instant to reach the view.
                Effect.repeat({
                  schedule: Schedule.spaced("150 millis"),
                  times: 3,
                  while: Boolean,
                }),
              );
            if (yield* hasMissingPost) {
              return HttpServerResponse.jsonUnsafe(
                { error: "Every post in a review batch must exist in this workspace" },
                { status: 400 },
              );
            }

            yield* peal
              .CreateReviewBatch(
                new CreateReviewBatch({
                  expiresAt,
                  postIds: [...body.postIds],
                  reviewBatchId,
                  title: body.title,
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: Headers.set(request.headers, "x-peal-workspace-id", workspaceId) },
              )
              .pipe(
                Effect.mapError((error) =>
                  HttpServerResponse.jsonUnsafe(
                    { error: `Failed to create review batch: ${String(error)}` },
                    { status: 400 },
                  ),
                ),
              );

            const link = yield* issueShareLink(config, {
              expiresAt,
              kind: "review",
              resourceId: reviewBatchId,
              workspaceId,
            });

            const sendReviewMail = (to: string) =>
              Effect.gen(function* () {
                const allowed = yield* takeUserMail({
                  billingEnabled: config.billingEnabled,
                  store,
                  to,
                  userId: member.userId,
                  workspaceId,
                });
                if (!allowed) {
                  return "limited" as const;
                }

                return yield* mailer
                  .send({
                    email: {
                      batchTitle: body.title,
                      kind: "reviewBatchReady",
                      postCount: body.postIds.length,
                      reviewUrl: link.url,
                      workspaceName: yield* workspaceDisplayName(workspaceId),
                    },
                    idempotencyKey: compositeKey("review-batch", workspaceId, reviewBatchId, to),
                    to,
                  })
                  .pipe(
                    Effect.as("sent" as const),
                    Effect.orElseSucceed(() => "failed" as const),
                  );
              });
            const emailStatus =
              body.recipientEmail === undefined
                ? undefined
                : yield* sendReviewMail(body.recipientEmail);

            yield* recordOwnerAudit({
              action: "review_batch.created",
              category: "workspace",
              metadata: { postCount: body.postIds.length, title: body.title },
              store,
              targetId: reviewBatchId,
              userId: member.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe(
              {
                ...(emailStatus !== undefined ? { emailStatus } : {}),
                expiresAtIso: DateTime.formatIso(expiresAt),
                reviewBatchId,
                reviewUrl: link.url,
                token: link.token,
              },
              { status: 201 },
            );
          }),
        );
      }).pipe(answerRequest),
    );

    // 2b. Authenticated owner/member readback of full ReviewBatch aggregate state + deterministic reviewUrl
    yield* router.add(
      "GET",
      "/api/workspaces/:workspaceId/review-batches/:reviewBatchId",
      (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const workspaceId = params["workspaceId"] ?? "";
          const reviewBatchId = params["reviewBatchId"] ?? "";
          const member = yield* requireWorkspaceMemberActor(request.headers, workspaceId, {
            requiredApiScope: "workspace:read",
            requiredCapability: "workspace:read",
          });

          if (!isSafeIdentifier(reviewBatchId)) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Invalid review batch identifier" },
              { status: 400 },
            );
          }

          if (Option.isNone(maybeCommitted)) {
            return unavailableResponse(
              "Peal couldn't read this review batch. Try again in a moment.",
            );
          }

          const batchResult = yield* maybeCommitted.value
            .reviewBatch(ReviewBatchId.make(reviewBatchId))
            .pipe(
              Effect.map((found) => ({ batch: found, ok: true as const })),
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                () => Effect.succeed({ ok: false as const }),
              ),
            );
          if (!batchResult.ok) {
            return unavailableResponse(
              "Peal couldn't read this review batch. Try again in a moment.",
            );
          }

          const { batch } = batchResult;
          if (batch._tag !== "Active" || batch.workspaceId !== workspaceId) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Review batch not found" },
              { status: 404 },
            );
          }

          const now = yield* DateTime.now;
          const revoked = batch.status === "revoked";
          const expired = DateTime.isLessThanOrEqualTo(batch.expiresAt, now);

          let reviewUrl: string | null = null;
          if (!revoked && !expired && actorHasWorkspaceWrite(member.actor)) {
            const link = yield* issueShareLink(config, {
              expiresAt: batch.expiresAt,
              kind: "review",
              resourceId: batch.reviewBatchId,
              workspaceId: batch.workspaceId,
            });
            if (Redacted.value(batch.tokenDigest) === link.digest) {
              reviewUrl = link.url;
            }
          }

          const decisions = formatBatchDecisions(batch.decisions, batch.postIds);
          const decisionValues = Object.values(decisions);
          const approvedCount = decisionValues.filter(
            (entry) => entry.decision === "approved",
          ).length;
          const changesRequestedCount = decisionValues.length - approvedCount;

          return HttpServerResponse.jsonUnsafe(
            {
              approvedCount,
              changesRequestedCount,
              createdAt: batch.createdAt !== undefined ? DateTime.formatIso(batch.createdAt) : null,
              decidedCount: decisionValues.length,
              decisions,
              expiresAt: DateTime.formatIso(batch.expiresAt),
              postCount: batch.postIds.length,
              postIds: batch.postIds,
              reviewBatchId: batch.reviewBatchId,
              reviewUrl,
              revoked,
              status: batch.status,
              title: batch.title,
              workspaceId: batch.workspaceId,
            },
            { headers: { "cache-control": "no-store" } },
          );
        }).pipe(answerRequest),
    );

    // 3. Owner creates a Client Connect Link + durable hashed capability token
    yield* router.add("POST", "/api/workspaces/:workspaceId/connect-links", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, CreateConnectLinkBodySchema);

        return yield* answerOnce(
          { caller: owner.userId, payload: body, request, scope: workspaceId },
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const expiresAt = shareLinkExpiry(nowMs, body.expiresInDays);
            const maxUses = Math.min(50, Math.max(1, body.maxUses ?? 5));
            const connectLinkId =
              body.connectLinkId ?? ConnectLinkId.make(`clk_${randomTokenHex(8)}`);

            yield* peal
              .CreateConnectLink(
                new CreateConnectLink({
                  allowedAdNetworks: [...body.allowedAdNetworks],
                  allowedPlatforms: [...body.allowedPlatforms],
                  connectLinkId,
                  expiresAt,
                  label: body.label,
                  maxUses,
                  workspaceId: WorkspaceId.make(workspaceId),
                }),
                { headers: Headers.set(request.headers, "x-peal-workspace-id", workspaceId) },
              )
              .pipe(
                Effect.mapError((error) => {
                  const errText = String(error);
                  const status = errText.includes("Forbidden") ? 403 : 400;
                  return HttpServerResponse.jsonUnsafe(
                    { error: `Failed to create client connect link: ${errText}` },
                    { status },
                  );
                }),
              );

            const link = yield* issueShareLink(config, {
              expiresAt,
              kind: "connect",
              resourceId: connectLinkId,
              workspaceId,
            });

            yield* recordOwnerAudit({
              action: "connect_link.created",
              category: "workspace",
              metadata: { label: body.label, maxUses },
              store,
              targetId: connectLinkId,
              userId: owner.userId,
              workspaceId,
            });

            return HttpServerResponse.jsonUnsafe(
              {
                connectLinkId,
                connectUrl: link.url,
                expiresAtIso: DateTime.formatIso(expiresAt),
                token: link.token,
              },
              { status: 201 },
            );
          }),
        );
      }).pipe(answerRequest),
    );

    // 4. Public read endpoint for external reviewers (`/api/public/review/:token`)
    yield* router.add(
      "GET",
      "/api/public/review/:token",
      () =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const rawToken = params["token"] ?? "";
          if (rawToken.length < 8) {
            return HttpServerResponse.jsonUnsafe({ error: "Invalid review link" }, { status: 404 });
          }

          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* findVisitorLink(tokenHash);
          const nowMs = yield* Clock.currentTimeMillis;

          if (
            record === null ||
            record.kind !== "review" ||
            record.revoked ||
            record.expiresAtMs <= nowMs
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Review link is invalid, revoked, or expired" },
              { status: 404 },
            );
          }

          const meta = yield* Schema.decodeEffect(ReviewVisitorMetadataSchema)(
            record.metadataJson,
          ).pipe(
            Effect.orElseSucceed(() => ({
              postIds: [] as readonly string[],
              title: "Post Review",
            })),
          );

          let liveBatch: ReviewBatchState | null = null;
          if (Option.isSome(maybeCommitted)) {
            const liveBatchResult = yield* maybeCommitted.value
              .reviewBatch(ReviewBatchId.make(record.resourceId))
              .pipe(
                Effect.map((found) => ({ batch: found, ok: true as const })),
                Effect.catchCauseIf(
                  (cause) => !Cause.hasInterruptsOnly(cause),
                  () => Effect.succeed({ ok: false as const }),
                ),
              );
            if (!liveBatchResult.ok) {
              return unavailableResponse(
                "Peal couldn't load this review link right now. Try again in a moment.",
              );
            }
            liveBatch = liveBatchResult.batch;
          }
          if (
            liveBatch !== null &&
            liveBatch._tag === "Active" &&
            (liveBatch.workspaceId !== record.workspaceId || liveBatch.status === "revoked")
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Review link is invalid, revoked, or expired" },
              { status: 404 },
            );
          }

          const postIds = [...new Set(meta.postIds)];
          const decisions =
            liveBatch !== null &&
            liveBatch._tag === "Active" &&
            liveBatch.workspaceId === record.workspaceId
              ? formatBatchDecisions(liveBatch.decisions, postIds)
              : {};
          const postsById = yield* storedPosts.find(WorkspaceId.make(record.workspaceId), postIds);
          const { batchAltTextByMediaId, distinctMediaIds, postMediaRefs } =
            collectReviewBatchMediaRefs(postIds, postsById);
          if (distinctMediaIds.length > MAX_REVIEW_FILES) {
            return tooManyFilesResponse;
          }

          const resolvedMediaById = yield* resolvePublicReviewMediaMap({
            config,
            distinctMediaIds,
            maybeMediaStorage,
            store,
            workspaceId: record.workspaceId,
          });

          const media = distinctMediaIds.flatMap((mediaId) => {
            const entry = resolvedMediaById.get(mediaId);
            return entry !== undefined
              ? [buildPublicReviewMediaItem(entry, batchAltTextByMediaId.get(mediaId))]
              : [];
          });

          const sysHeaders = yield* auth.internalSystemHeaders("public-review-read");
          const connectionsView = yield* peal.WorkspaceConnections.get(
            WorkspaceId.make(record.workspaceId),
            { headers: sysHeaders },
          ).pipe(Effect.orElseSucceed(() => null));

          const posts = yield* Effect.forEach(
            postIds,
            (postId) =>
              Effect.gen(function* () {
                const summary = postsById[postId];
                const refs = postMediaRefs.get(postId);
                return {
                  // Without a digest the page offers no decision.
                  ...(isReviewable(summary)
                    ? {
                        contentDigest: yield* reviewContentDigest(
                          postId,
                          summary,
                          refs?.mediaIds ?? [],
                          resolvedMediaById,
                        ),
                      }
                    : {}),
                  // The files themselves are in the list above, once each: posts can share them.
                  media: (refs?.mediaIds ?? [])
                    .filter((mediaId) => resolvedMediaById.has(mediaId))
                    .map((mediaId) => ({
                      ...optionalAltText(refs?.altTextByMediaId.get(mediaId)),
                      id: mediaId,
                    })),
                  postId,
                  ...describeReviewPost(summary, connectionsView?.connections),
                };
              }),
            { concurrency: 8 },
          );

          return HttpServerResponse.jsonUnsafe({
            decisions,
            expiresAtIso: DateTime.formatIso(DateTime.makeUnsafe(record.expiresAtMs)),
            media,
            posts,
            reviewBatchId: record.resourceId,
            title: meta.title,
            workspaceId: record.workspaceId,
          });
        }).pipe(answerRequest),
      { redactedParams: ["token"] },
    );

    // 5. Public visitor review decision submission (`POST /api/public/review/:token/decisions`)
    yield* router.add(
      "POST",
      "/api/public/review/:token/decisions",
      (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const rawToken = params["token"] ?? "";
          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* findVisitorLink(tokenHash);
          const nowMs = yield* Clock.currentTimeMillis;

          if (
            record === null ||
            record.kind !== "review" ||
            record.revoked ||
            record.expiresAtMs <= nowMs
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Review link is invalid, revoked, or expired" },
              { status: 404 },
            );
          }

          const body = yield* readBoundedJsonBody(request, RecordVisitorReviewDecisionBodySchema);
          const visitorHeaders = Headers.fromInput({ "x-peal-review-token": rawToken });

          const postsById = yield* storedPosts.find(WorkspaceId.make(record.workspaceId), [
            body.postId,
          ]);
          const summary = postsById[body.postId];
          if (!isReviewable(summary)) {
            return contentUnavailableResponse;
          }

          const { distinctMediaIds } = collectReviewBatchMediaRefs([body.postId], postsById);
          if (distinctMediaIds.length > MAX_REVIEW_FILES) {
            return tooManyFilesResponse;
          }

          const mediaById = yield* resolvePublicReviewMediaMap({
            config,
            distinctMediaIds,
            maybeMediaStorage,
            store,
            workspaceId: record.workspaceId,
          });
          const currentDigest = yield* reviewContentDigest(
            body.postId,
            summary,
            distinctMediaIds,
            mediaById,
          );

          if (body.contentDigest !== currentDigest) {
            return contentChangedResponse;
          }

          if (
            body.decision === "approved" &&
            [...publishedMediaIds(summary)].some((mediaId) => !mediaById.has(mediaId))
          ) {
            return HttpServerResponse.jsonUnsafe(
              {
                code: "MEDIA_MISSING",
                error: "Part of this post's media can't be shown, so it can't be approved yet.",
              },
              { status: 409 },
            );
          }

          yield* peal
            .RecordReviewDecision(
              new RecordReviewDecision({
                comment: body.comment ?? null,
                decision: body.decision,
                postId: body.postId,
                reviewBatchId: ReviewBatchId.make(record.resourceId),
                reviewerName: body.reviewerName,
                revision: summary.revision,
                tokenDigest: tokenHash,
              }),
              { headers: visitorHeaders },
            )
            .pipe(
              Effect.mapError((error) => {
                if (error._tag === "PostContentChanged") {
                  return contentChangedResponse;
                }
                // The domain looks the link up again before it records anything.
                if (error._tag === "SignInCheckUnavailable") {
                  return unavailableResponse(LINK_UNAVAILABLE);
                }

                return HttpServerResponse.jsonUnsafe(
                  {
                    error:
                      error._tag === "ReviewBatchClosed"
                        ? "Every post in this review has an answer, so it's closed."
                        : `Could not record review decision: ${String(error)}`,
                  },
                  { status: 400 },
                );
              }),
            );

          return HttpServerResponse.jsonUnsafe({
            decision: body.decision,
            postId: body.postId,
            recorded: true,
            reviewBatchId: record.resourceId,
          });
        }).pipe(answerRequest),
      { redactedParams: ["token"] },
    );

    // 6. Public read endpoint for client connect links (`GET /api/public/connect/:token`)
    yield* router.add(
      "GET",
      "/api/public/connect/:token",
      () =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const rawToken = params["token"] ?? "";
          if (rawToken.length < 8) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Invalid connect link" },
              { status: 404 },
            );
          }

          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* findVisitorLink(tokenHash);
          const nowMs = yield* Clock.currentTimeMillis;

          if (
            record === null ||
            record.kind !== "connect" ||
            record.revoked ||
            record.expiresAtMs <= nowMs
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Connect link is invalid, revoked, or expired" },
              { status: 404 },
            );
          }

          const meta = yield* Schema.decodeEffect(ConnectVisitorMetadataSchema)(
            record.metadataJson,
          ).pipe(
            Effect.orElseSucceed(() => ({
              allowedAdNetworks: [] as readonly AdNetwork[],
              allowedPlatforms: [] as readonly SocialPlatform[],
              label: "Client Connection",
              maxUses: 1,
            })),
          );

          return HttpServerResponse.jsonUnsafe({
            allowedAdNetworks: meta.allowedAdNetworks,
            allowedPlatforms: meta.allowedPlatforms,
            connectLinkId: record.resourceId,
            expiresAtIso: DateTime.formatIso(DateTime.makeUnsafe(record.expiresAtMs)),
            label: meta.label,
            maxUses: meta.maxUses,
            workspaceId: record.workspaceId,
          });
        }).pipe(answerRequest),
      { redactedParams: ["token"] },
    );

    // 7. Public visitor social OAuth start through a valid Connect Link
    yield* router.add(
      "POST",
      "/api/public/connect/:token/social/:platform/start",
      (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const rawToken = params["token"] ?? "";
          const rawPlatform = params["platform"] ?? "";
          const maybePlatform = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
          if (Option.isNone(maybePlatform)) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Invalid social platform" },
              { status: 400 },
            );
          }

          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* findVisitorLink(tokenHash);
          const nowMs = yield* Clock.currentTimeMillis;

          if (
            record === null ||
            record.kind !== "connect" ||
            record.revoked ||
            record.expiresAtMs <= nowMs
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Connect link is invalid, revoked, or expired" },
              { status: 404 },
            );
          }

          const meta = yield* Schema.decodeEffect(ConnectVisitorMetadataSchema)(
            record.metadataJson,
          ).pipe(Effect.orElseSucceed(() => null));
          if (meta === null || !meta.allowedPlatforms.includes(maybePlatform.value)) {
            return HttpServerResponse.jsonUnsafe(
              { error: `Platform "${maybePlatform.value}" is not enabled on this connect link` },
              { status: 403 },
            );
          }

          const rawStartBody = yield* readBoundedRequestText(request, 64 * 1024);
          const body: typeof StartPublicConnectSocialBodySchema.Type =
            rawStartBody.trim().length === 0
              ? {}
              : yield* Schema.decodeEffect(
                  Schema.fromJsonString(StartPublicConnectSocialBodySchema),
                )(rawStartBody).pipe(
                  Effect.mapError((error) =>
                    HttpServerResponse.jsonUnsafe(
                      { error: `Invalid OAuth start payload: ${String(error)}` },
                      { status: 400 },
                    ),
                  ),
                );

          const { atPlanLimit, maxSocialAccounts } = yield* readAccountLimit(
            store,
            record.workspaceId,
            config.billingEnabled,
          );

          const limitRejection = yield* enforceSocialStartPlanLimit({
            atPlanLimit,
            auth,
            maxSocialAccounts,
            peal,
            platform: maybePlatform.value,
            planLimitErrorMessage:
              "This workspace can't take more accounts right now. Ask the person who sent you this link to make room.",
            ...(body.reconnectAccountId !== undefined
              ? { reconnectAccountId: body.reconnectAccountId }
              : {}),
            store,
            workspaceId: record.workspaceId,
          });
          if (limitRejection !== null) {
            return limitRejection;
          }

          return yield* answerOnce(
            { caller: tokenHash, payload: body, request, scope: record.workspaceId },
            Effect.gen(function* () {
              const started = yield* startSocialOAuthFlow({
                connectTokenHash: tokenHash,
                ...(body.loginKind !== undefined ? { loginKind: body.loginKind } : {}),
                platform: maybePlatform.value,
                ...resolveConnectStartRedirect({
                  appUrl: config.appUrl,
                  expectedSessionKind: "social_connect_session",
                  meta,
                  provider: maybePlatform.value,
                  rawToken,
                }),
                userId: `visitor:${record.resourceId}`,
                workspaceId: record.workspaceId,
              });

              return oauthStartedResponse(started, config);
            }),
          );
        }).pipe(answerRequest),
      { redactedParams: ["token"] },
    );

    // 8. Public visitor ads OAuth start through a valid Connect Link
    yield* router.add(
      "POST",
      "/api/public/connect/:token/ads/:network/start",
      (request) =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const rawToken = params["token"] ?? "";
          const rawNetwork = params["network"] ?? "";
          const maybeNetwork = Schema.decodeUnknownOption(AdNetwork)(rawNetwork);
          if (Option.isNone(maybeNetwork)) {
            return HttpServerResponse.jsonUnsafe({ error: "Invalid ad network" }, { status: 400 });
          }

          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* findVisitorLink(tokenHash);
          const nowMs = yield* Clock.currentTimeMillis;

          if (
            record === null ||
            record.kind !== "connect" ||
            record.revoked ||
            record.expiresAtMs <= nowMs
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Connect link is invalid, revoked, or expired" },
              { status: 404 },
            );
          }

          const meta = yield* Schema.decodeEffect(ConnectVisitorMetadataSchema)(
            record.metadataJson,
          ).pipe(Effect.orElseSucceed(() => null));
          if (meta === null || !meta.allowedAdNetworks.includes(maybeNetwork.value)) {
            return HttpServerResponse.jsonUnsafe(
              { error: `Ad network "${maybeNetwork.value}" is not enabled on this connect link` },
              { status: 403 },
            );
          }

          return yield* answerOnce(
            { caller: tokenHash, payload: null, request, scope: record.workspaceId },
            Effect.gen(function* () {
              const started = yield* startAdOAuthFlow({
                connectTokenHash: tokenHash,
                network: maybeNetwork.value,
                ...resolveConnectStartRedirect({
                  appUrl: config.appUrl,
                  expectedSessionKind: "ad_connect_session",
                  meta,
                  provider: maybeNetwork.value,
                  rawToken,
                }),
                userId: `visitor:${record.resourceId}`,
                workspaceId: record.workspaceId,
              });

              return oauthStartedResponse(started, config);
            }),
          );
        }).pipe(answerRequest),
      { redactedParams: ["token"] },
    );
  }),
);
