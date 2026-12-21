import {
  CreateConnectLink,
  CreateReviewBatch,
  CreateWorkspace,
  InitializeBilling,
  PealApi,
  RecordReviewDecision,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { ConnectLinkId, PostId, ReviewBatchId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { entitlementsFor } from "@peal/shared/Pricing";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import {
  randomTokenHex,
  readBoundedJsonBody,
  readBoundedRequestText,
  recordOwnerAudit,
  requireHumanOwnerActor,
  requireSignedInHumanActor,
  requireWorkspaceMemberActor,
} from "./HttpHelpers.ts";
import {
  setOAuthStateCookie,
  startAdOAuthFlow,
  startSocialOAuthFlow,
} from "./OAuthConnectRoutes.ts";

const ReviewMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    postIds: Schema.Array(Schema.String),
    title: Schema.String,
  }),
);

const ConnectMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    allowedAdNetworks: Schema.Array(AdNetwork),
    allowedPlatforms: Schema.Array(SocialPlatform),
    label: Schema.String,
    maxUses: Schema.Int,
  }),
);

const CreateReviewBatchBodySchema = Schema.Struct({
  expiresInDays: Schema.optional(Schema.Int),
  postIds: Schema.Array(PostId),
  recipientEmail: Schema.optional(Schema.String),
  reviewBatchId: Schema.optional(ReviewBatchId),
  title: Schema.NonEmptyString,
});

const RecordVisitorReviewDecisionBodySchema = Schema.Struct({
  comment: Schema.optional(Schema.NullOr(Schema.String)),
  decision: Schema.Literals(["approved", "changesRequested"]),
  postId: PostId,
  reviewerName: Schema.NonEmptyString,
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
  workspaceId: Schema.optional(WorkspaceId),
});

const StartPublicConnectSocialBodySchema = Schema.Struct({
  loginKind: Schema.optional(SocialLoginKind),
});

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
    const mailer = yield* Mailer;

    const withServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(ServerConfig, config),
        Effect.provideService(OperationalStore, store),
        Effect.provideService(TokenVault, vault),
        Effect.provideService(AuthService, auth),
        Effect.provideService(PealApi.Client, peal),
        Effect.provideService(Mailer, mailer),
      );

    // 1. Atomic Workspace Bootstrap (creates Workspace + BillingAccount + Membership + Billing snapshot)
    yield* router.add("POST", "/api/workspaces/bootstrap", (request) =>
      Effect.gen(function* () {
        const human = yield* requireSignedInHumanActor(request.headers);
        const body = yield* readBoundedJsonBody(request, BootstrapWorkspaceBodySchema);
        const workspaceId = body.workspaceId ?? WorkspaceId.make(`ws_${randomTokenHex(8)}`);
        const timeZone = body.timeZone ?? TimeZone.make("UTC");

        yield* peal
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
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe(
                { error: `Could not create workspace: ${String(err)}` },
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
        const existingName = existingMemberships[0]?.name;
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

        yield* store
          .upsertMembership({
            email: resolvedEmail,
            mfaEnabled: resolvedMfaEnabled,
            name: resolvedUserName,
            role: "owner",
            userId: human.userId,
            workspaceId,
          })
          .pipe(Effect.ignore);

        yield* store
          .upsertWorkspaceBilling({
            billingEnabled: config.billingEnabled,
            byoXAppConfigured: false,
            stripeCustomerId: null,
            stripeSubscriptionId: null,
            tier: "free",
            workspaceId,
          })
          .pipe(Effect.ignore);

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
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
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

        const rawToken = `rev_${randomTokenHex(20)}`;
        const tokenHash = yield* sha256Hex(rawToken);
        const nowMs = yield* Clock.currentTimeMillis;
        const days = Math.min(30, Math.max(1, body.expiresInDays ?? 7));
        const expiresAtMs = nowMs + days * 24 * 60 * 60 * 1000;
        const reviewBatchId = body.reviewBatchId ?? ReviewBatchId.make(`rvb_${randomTokenHex(8)}`);

        yield* peal
          .CreateReviewBatch(
            new CreateReviewBatch({
              expiresAt: DateTime.makeUnsafe(expiresAtMs),
              postIds: [...body.postIds],
              reviewBatchId,
              title: body.title,
              tokenDigest: Redacted.make(tokenHash),
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers: Headers.set(request.headers, "x-peal-workspace-id", workspaceId) },
          )
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe(
                { error: `Failed to create review batch: ${String(err)}` },
                { status: 400 },
              ),
            ),
          );

        const metadataJson = yield* Schema.encodeEffect(ReviewMetadataSchema)({
          postIds: [...body.postIds],
          title: body.title,
        }).pipe(Effect.orElseSucceed(() => "{}"));

        yield* store
          .saveVisitorToken({
            expiresAtMs,
            kind: "review",
            metadataJson,
            resourceId: reviewBatchId,
            revoked: false,
            tokenHash,
            workspaceId,
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
            ),
          );

        const appBase = config.appUrl.replace(/\/+$/u, "");
        const reviewUrl = `${appBase}/review/${rawToken}`;

        if (body.recipientEmail !== undefined && body.recipientEmail.trim().length > 3) {
          yield* mailer
            .send({
              email: {
                batchTitle: body.title,
                kind: "reviewBatchReady",
                postCount: body.postIds.length,
                reviewUrl,
                workspaceName: workspaceId,
              },
              idempotencyKey: `review-batch-${reviewBatchId}-${body.recipientEmail.trim()}`,
              to: body.recipientEmail.trim(),
            })
            .pipe(Effect.ignore);
        }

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
            expiresAtIso: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
            reviewBatchId,
            reviewUrl,
            token: rawToken,
          },
          { status: 201 },
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
    );

    // 3. Owner creates a Client Connect Link (plan-gated!) + durable hashed capability token
    yield* router.add("POST", "/api/workspaces/:workspaceId/connect-links", (request) =>
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const workspaceId = params["workspaceId"] ?? "";
        const owner = yield* requireHumanOwnerActor(request.headers, workspaceId);
        const body = yield* readBoundedJsonBody(request, CreateConnectLinkBodySchema);

        const rawToken = `con_${randomTokenHex(20)}`;
        const tokenHash = yield* sha256Hex(rawToken);
        const nowMs = yield* Clock.currentTimeMillis;
        const days = Math.min(30, Math.max(1, body.expiresInDays ?? 7));
        const expiresAtMs = nowMs + days * 24 * 60 * 60 * 1000;
        const maxUses = Math.min(50, Math.max(1, body.maxUses ?? 5));
        const connectLinkId = body.connectLinkId ?? ConnectLinkId.make(`clk_${randomTokenHex(8)}`);

        yield* peal
          .CreateConnectLink(
            new CreateConnectLink({
              allowedAdNetworks: [...body.allowedAdNetworks],
              allowedPlatforms: [...body.allowedPlatforms],
              connectLinkId,
              expiresAt: DateTime.makeUnsafe(expiresAtMs),
              label: body.label,
              maxUses,
              tokenDigest: Redacted.make(tokenHash),
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers: Headers.set(request.headers, "x-peal-workspace-id", workspaceId) },
          )
          .pipe(
            Effect.mapError((err) => {
              const errText = String(err);
              const status = errText.includes("Forbidden") ? 403 : 400;
              return HttpServerResponse.jsonUnsafe(
                { error: `Failed to create client connect link: ${errText}` },
                { status },
              );
            }),
          );

        const metadataJson = yield* Schema.encodeEffect(ConnectMetadataSchema)({
          allowedAdNetworks: [...body.allowedAdNetworks],
          allowedPlatforms: [...body.allowedPlatforms],
          label: body.label,
          maxUses,
        }).pipe(Effect.orElseSucceed(() => "{}"));

        yield* store
          .saveVisitorToken({
            expiresAtMs,
            kind: "connect",
            metadataJson,
            resourceId: connectLinkId,
            revoked: false,
            tokenHash,
            workspaceId,
          })
          .pipe(
            Effect.mapError((err) =>
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: 500 }),
            ),
          );

        const appBase = config.appUrl.replace(/\/+$/u, "");
        const connectUrl = `${appBase}/connect/${rawToken}`;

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
            connectUrl,
            expiresAtIso: DateTime.formatIso(DateTime.makeUnsafe(expiresAtMs)),
            token: rawToken,
          },
          { status: 201 },
        );
      }).pipe(
        Effect.catch((res) => Effect.succeed(res)),
        withServices,
      ),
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
          const record = yield* store
            .findVisitorTokenByHash(tokenHash)
            .pipe(Effect.orElseSucceed(() => null));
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

          const meta = yield* Schema.decodeEffect(ReviewMetadataSchema)(record.metadataJson).pipe(
            Effect.orElseSucceed(() => ({
              postIds: [] as readonly string[],
              title: "Post Review",
            })),
          );

          const sysHeaders = yield* auth.internalSystemHeaders("public-review-read");
          const postsView = yield* peal.WorkspacePosts.get(WorkspaceId.make(record.workspaceId), {
            headers: sysHeaders,
          }).pipe(Effect.orElseSucceed(() => null));

          const posts = meta.postIds.map((postId) => {
            const summary = postsView?.posts[postId];
            return {
              partCount: summary?.partCount ?? 0,
              parts: summary?.parts ?? [],
              postId,
              previewText: summary?.previewText ?? "",
              scheduledAt: summary?.scheduledAt ?? null,
              status: summary?.status ?? "draft",
              targetCount: summary?.targetCount ?? 0,
              targets: summary?.targets ?? [],
            };
          });

          return HttpServerResponse.jsonUnsafe({
            expiresAtIso: DateTime.formatIso(DateTime.makeUnsafe(record.expiresAtMs)),
            posts,
            reviewBatchId: record.resourceId,
            title: meta.title,
            workspaceId: record.workspaceId,
          });
        }).pipe(withServices),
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
          const record = yield* store
            .findVisitorTokenByHash(tokenHash)
            .pipe(Effect.orElseSucceed(() => null));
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

          yield* peal
            .RecordReviewDecision(
              new RecordReviewDecision({
                comment: body.comment ?? null,
                decision: body.decision,
                postId: body.postId,
                reviewBatchId: ReviewBatchId.make(record.resourceId),
                reviewerName: body.reviewerName,
                tokenDigest: tokenHash,
              }),
              { headers: visitorHeaders },
            )
            .pipe(
              Effect.mapError((err) =>
                HttpServerResponse.jsonUnsafe(
                  { error: `Could not record review decision: ${String(err)}` },
                  { status: 400 },
                ),
              ),
            );

          return HttpServerResponse.jsonUnsafe({
            decision: body.decision,
            postId: body.postId,
            recorded: true,
            reviewBatchId: record.resourceId,
          });
        }).pipe(
          Effect.catch((res) => Effect.succeed(res)),
          withServices,
        ),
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
          const record = yield* store
            .findVisitorTokenByHash(tokenHash)
            .pipe(Effect.orElseSucceed(() => null));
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

          const meta = yield* Schema.decodeEffect(ConnectMetadataSchema)(record.metadataJson).pipe(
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
        }).pipe(withServices),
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
          const platformOpt = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
          if (Option.isNone(platformOpt)) {
            return HttpServerResponse.jsonUnsafe(
              { error: "Invalid social platform" },
              { status: 400 },
            );
          }

          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* store
            .findVisitorTokenByHash(tokenHash)
            .pipe(Effect.orElseSucceed(() => null));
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

          const meta = yield* Schema.decodeEffect(ConnectMetadataSchema)(record.metadataJson).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (meta === null || !meta.allowedPlatforms.includes(platformOpt.value)) {
            return HttpServerResponse.jsonUnsafe(
              { error: `Platform "${platformOpt.value}" is not enabled on this connect link` },
              { status: 403 },
            );
          }

          const billing = yield* store
            .getWorkspaceBilling(record.workspaceId)
            .pipe(Effect.orElseSucceed(() => null));
          const billingEnabled = billing?.billingEnabled ?? config.billingEnabled;
          const planEntitlement = entitlementsFor(billing?.tier ?? "free", billingEnabled);
          if (planEntitlement.maxSocialAccounts !== null) {
            const activeCount = yield* store
              .countWorkspaceTokens(record.workspaceId, "social")
              .pipe(Effect.orElseSucceed(() => 0));
            if (activeCount >= planEntitlement.maxSocialAccounts) {
              return HttpServerResponse.jsonUnsafe(
                {
                  error: `Workspace plan limit reached (${String(planEntitlement.maxSocialAccounts)} connected social accounts).`,
                },
                { status: 403 },
              );
            }
          }

          const rawStartBody = yield* readBoundedRequestText(request, 64 * 1024);
          const body: typeof StartPublicConnectSocialBodySchema.Type =
            rawStartBody.trim().length === 0
              ? {}
              : yield* Schema.decodeEffect(
                  Schema.fromJsonString(StartPublicConnectSocialBodySchema),
                )(rawStartBody).pipe(
                  Effect.mapError((err) =>
                    HttpServerResponse.jsonUnsafe(
                      { error: `Invalid OAuth start payload: ${String(err)}` },
                      { status: 400 },
                    ),
                  ),
                );

          const started = yield* startSocialOAuthFlow({
            connectTokenHash: tokenHash,
            ...(body.loginKind !== undefined ? { loginKind: body.loginKind } : {}),
            platform: platformOpt.value,
            returnTo: `${config.appUrl.replace(/\/+$/u, "")}/connect/${encodeURIComponent(rawToken)}?connected=${encodeURIComponent(platformOpt.value)}`,
            userId: `visitor:${record.resourceId}`,
            workspaceId: record.workspaceId,
          });

          return setOAuthStateCookie(
            HttpServerResponse.jsonUnsafe(started),
            started.state,
            config.appUrl,
            config.apiUrl,
          );
        }).pipe(
          Effect.catch((res) => Effect.succeed(res)),
          withServices,
        ),
      { redactedParams: ["token"] },
    );

    // 8. Public visitor ads OAuth start through a valid Connect Link
    yield* router.add(
      "POST",
      "/api/public/connect/:token/ads/:network/start",
      () =>
        Effect.gen(function* () {
          const params = yield* HttpRouter.params;
          const rawToken = params["token"] ?? "";
          const rawNetwork = params["network"] ?? "";
          const networkOpt = Schema.decodeUnknownOption(AdNetwork)(rawNetwork);
          if (Option.isNone(networkOpt)) {
            return HttpServerResponse.jsonUnsafe({ error: "Invalid ad network" }, { status: 400 });
          }

          const tokenHash = yield* sha256Hex(rawToken);
          const record = yield* store
            .findVisitorTokenByHash(tokenHash)
            .pipe(Effect.orElseSucceed(() => null));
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

          const meta = yield* Schema.decodeEffect(ConnectMetadataSchema)(record.metadataJson).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (meta === null || !meta.allowedAdNetworks.includes(networkOpt.value)) {
            return HttpServerResponse.jsonUnsafe(
              { error: `Ad network "${networkOpt.value}" is not enabled on this connect link` },
              { status: 403 },
            );
          }

          const started = yield* startAdOAuthFlow({
            connectTokenHash: tokenHash,
            network: networkOpt.value,
            returnTo: `${config.appUrl.replace(/\/+$/u, "")}/connect/${encodeURIComponent(rawToken)}?connected=${encodeURIComponent(networkOpt.value)}`,
            userId: `visitor:${record.resourceId}`,
            workspaceId: record.workspaceId,
          });

          return setOAuthStateCookie(
            HttpServerResponse.jsonUnsafe(started),
            started.state,
            config.appUrl,
            config.apiUrl,
          );
        }).pipe(
          Effect.catch((res) => Effect.succeed(res)),
          withServices,
        ),
      { redactedParams: ["token"] },
    );
  }),
);
