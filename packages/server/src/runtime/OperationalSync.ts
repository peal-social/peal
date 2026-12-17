import {
  BillingAccount,
  CurrentActor,
  InitializeBilling,
  OperationalProjection,
  system,
  WorkspaceNotifications,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { encryptSecret, TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";

const ReviewVisitorMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    postIds: Schema.Array(Schema.String),
    title: Schema.String,
  }),
);

const ConnectVisitorMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    allowedAdNetworks: Schema.Array(AdNetwork),
    allowedPlatforms: Schema.Array(SocialPlatform),
    label: Schema.String,
    maxUses: Schema.Int,
  }),
);

/**
 * Durable `@alchemy.run/domain` projection keeping `OperationalStore` and `TokenVault`
 * strictly synchronized with committed domain events regardless of transport
 * (`/v1/*`, `/rpc`, `/api/mcp`, CLI, or in-process calls).
 */
export const OperationalProjectionLive = OperationalProjection.toLayer(
  Effect.gen(function* () {
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);

    return Effect.fn(function* (batch) {
      const store = Option.getOrUndefined(maybeStore);
      const vault = Option.getOrUndefined(maybeVault);
      const config = Option.getOrUndefined(maybeConfig);
      const nowMs = yield* Clock.currentTimeMillis;
      const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

      for (const { event, key: workspaceId } of batch) {
        yield* Match.value(event).pipe(
          Match.tagsExhaustive({
            AdAccountDisconnected: (e) =>
              vault === undefined
                ? Effect.void
                : vault.deleteCredential(e.adAccountId).pipe(Effect.ignore),
            ApiKeyIssued: (e) =>
              store === undefined
                ? Effect.void
                : store
                    .saveApiKey({
                      createdAtIso: nowIso,
                      id: e.apiKeyId,
                      lastUsedAtIso: null,
                      name: e.label,
                      prefix: e.prefix,
                      revoked: false,
                      role: "editor",
                      scopes: [...e.scopes],
                      secretHash: Redacted.value(e.digest),
                      userId: e.createdBy,
                      workspaceId: e.workspaceId,
                    })
                    .pipe(Effect.ignore),
            ApiKeyRevoked: (e) =>
              store === undefined
                ? Effect.void
                : store.revokeApiKey(e.apiKeyId).pipe(Effect.ignore),
            BillingInitialized: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const existing = yield* store
                      .getWorkspaceBilling(e.workspaceId)
                      .pipe(Effect.orElseSucceed(() => null));
                    yield* store
                      .upsertWorkspaceBilling({
                        billingEnabled: e.billingEnabled,
                        byoXAppConfigured: existing?.byoXAppConfigured ?? false,
                        stripeCustomerId: existing?.stripeCustomerId ?? null,
                        stripeSubscriptionId: existing?.stripeSubscriptionId ?? null,
                        tier: e.tier,
                        workspaceId: e.workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            ByoXAppStatusUpdated: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const existing = yield* store
                      .getWorkspaceBilling(e.workspaceId)
                      .pipe(Effect.orElseSucceed(() => null));
                    yield* store
                      .upsertWorkspaceBilling({
                        billingEnabled: existing?.billingEnabled ?? config?.billingEnabled ?? false,
                        byoXAppConfigured: e.configured,
                        stripeCustomerId: existing?.stripeCustomerId ?? null,
                        stripeSubscriptionId: existing?.stripeSubscriptionId ?? null,
                        tier: existing?.tier ?? "free",
                        workspaceId: e.workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            ConnectLinkCreated: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const metadataJson = yield* Schema.encodeEffect(ConnectVisitorMetaSchema)({
                      allowedAdNetworks: [...e.allowedAdNetworks],
                      allowedPlatforms: [...e.allowedPlatforms],
                      label: e.label,
                      maxUses: e.maxUses,
                    }).pipe(Effect.orElseSucceed(() => "{}"));
                    yield* store
                      .saveVisitorToken({
                        expiresAtMs: DateTime.toEpochMillis(e.expiresAt),
                        kind: "connect",
                        metadataJson,
                        resourceId: e.connectLinkId,
                        revoked: false,
                        tokenHash: Redacted.value(e.tokenDigest),
                        workspaceId: e.workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            ConnectLinkRevoked: (e) =>
              store === undefined
                ? Effect.void
                : store
                    .revokeVisitorTokenByResource(e.workspaceId, "connect", e.connectLinkId)
                    .pipe(Effect.ignore),
            InvitationAccepted: (e) =>
              store === undefined
                ? Effect.void
                : store
                    .upsertMembership({
                      email: e.email ?? `${e.userId}@peal.local`,
                      mfaEnabled: false,
                      name: e.email ?? e.userId,
                      role: e.role,
                      userId: e.userId,
                      workspaceId,
                    })
                    .pipe(Effect.ignore),
            MemberRemoved: (e) =>
              store === undefined
                ? Effect.void
                : store.deleteMembership(workspaceId, e.userId).pipe(Effect.ignore),
            MemberRoleChanged: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const existing = yield* store
                      .getMembership(workspaceId, e.userId)
                      .pipe(Effect.orElseSucceed(() => null));
                    yield* store
                      .upsertMembership({
                        email: existing?.email ?? `${e.userId}@peal.local`,
                        mfaEnabled: existing?.mfaEnabled ?? false,
                        name: existing?.name ?? e.userId,
                        role: e.role,
                        userId: e.userId,
                        workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            PlanTierChanged: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const existing = yield* store
                      .getWorkspaceBilling(e.workspaceId)
                      .pipe(Effect.orElseSucceed(() => null));
                    yield* store
                      .upsertWorkspaceBilling({
                        billingEnabled: existing?.billingEnabled ?? config?.billingEnabled ?? false,
                        byoXAppConfigured: existing?.byoXAppConfigured ?? false,
                        stripeCustomerId: e.stripeCustomerId,
                        stripeSubscriptionId: e.stripeSubscriptionId,
                        tier: e.tier,
                        workspaceId: e.workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            ReviewBatchCreated: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const metadataJson = yield* Schema.encodeEffect(ReviewVisitorMetaSchema)({
                      postIds: [...e.postIds],
                      title: e.title,
                    }).pipe(Effect.orElseSucceed(() => "{}"));
                    yield* store
                      .saveVisitorToken({
                        expiresAtMs: DateTime.toEpochMillis(e.expiresAt),
                        kind: "review",
                        metadataJson,
                        resourceId: e.reviewBatchId,
                        revoked: false,
                        tokenHash: Redacted.value(e.tokenDigest),
                        workspaceId: e.workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            ReviewBatchRevoked: (e) =>
              store === undefined
                ? Effect.void
                : store
                    .revokeVisitorTokenByResource(e.workspaceId, "review", e.reviewBatchId)
                    .pipe(Effect.ignore),
            SocialAccountDisconnected: (e) =>
              vault === undefined
                ? Effect.void
                : vault.deleteCredential(e.socialAccountId).pipe(Effect.ignore),
            SubscriptionCanceled: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const existing = yield* store
                      .getWorkspaceBilling(e.workspaceId)
                      .pipe(Effect.orElseSucceed(() => null));
                    if (existing === null) return;
                    yield* store
                      .upsertWorkspaceBilling({
                        ...existing,
                        ...(e.cancelImmediately
                          ? { stripeSubscriptionId: null, tier: "free" }
                          : {}),
                      })
                      .pipe(Effect.ignore);
                  }),
            WebhookEndpointRegistered: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const rawSecret = Redacted.value(e.secret);
                    const secretCiphertext =
                      config !== undefined
                        ? yield* encryptSecret(
                            Redacted.value(config.encryptionKey),
                            rawSecret,
                          ).pipe(Effect.orElseSucceed(() => rawSecret))
                        : rawSecret;
                    yield* store
                      .saveWebhookEndpoint({
                        createdAtIso: nowIso,
                        events: [...e.events],
                        id: e.endpointId,
                        revoked: false,
                        secretCiphertext,
                        url: e.url,
                        workspaceId: e.workspaceId,
                      })
                      .pipe(Effect.ignore);
                  }),
            WebhookEndpointRevoked: (e) =>
              store === undefined
                ? Effect.void
                : store.revokeWebhookEndpoint(e.workspaceId, e.endpointId).pipe(Effect.ignore),
            WorkspaceCreated: (e) =>
              store === undefined
                ? Effect.void
                : Effect.gen(function* () {
                    const existing = yield* store
                      .getMembership(e.workspaceId, e.ownerId)
                      .pipe(Effect.orElseSucceed(() => null));
                    if (existing === null) {
                      const prior = yield* store
                        .listMembershipsForUser(e.ownerId)
                        .pipe(Effect.orElseSucceed(() => []));
                      const resolvedEmail = e.ownerEmail ?? `${e.ownerId}@peal.local`;
                      const resolvedName =
                        prior[0]?.name !== undefined && prior[0].name.length > 0
                          ? prior[0].name
                          : (resolvedEmail.split("@")[0] ?? e.ownerId);
                      yield* store
                        .upsertMembership({
                          email: resolvedEmail,
                          mfaEnabled: e.ownerSecondFactor ?? prior[0]?.mfaEnabled ?? false,
                          name: resolvedName,
                          role: "owner",
                          userId: e.ownerId,
                          workspaceId: e.workspaceId,
                        })
                        .pipe(Effect.ignore);
                    }

                    const existingBilling = yield* store
                      .getWorkspaceBilling(e.workspaceId)
                      .pipe(Effect.orElseSucceed(() => null));
                    if (existingBilling === null) {
                      yield* store
                        .upsertWorkspaceBilling({
                          billingEnabled: config?.billingEnabled ?? false,
                          byoXAppConfigured: false,
                          stripeCustomerId: null,
                          stripeSubscriptionId: null,
                          tier: "free",
                          workspaceId: e.workspaceId,
                        })
                        .pipe(Effect.ignore);
                    }
                  }),
            XAnalyticsOptInUpdated: (e) =>
              vault === undefined
                ? Effect.void
                : vault
                    .updateXAnalyticsOptIn(e.workspaceId, e.socialAccountId, e.enabled)
                    .pipe(Effect.ignore),
          }),
        );
      }
    });
  }),
);

/**
 * Durable `@alchemy.run/domain` policy handling workspace billing provisioning
 * and transactional emails (`workspaceInvitation`, `adChangePendingApproval`).
 */
export const WorkspaceNotificationsLive = WorkspaceNotifications.toLayer(
  Effect.gen(function* () {
    const billing = yield* BillingAccount;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);

    return Effect.fn(function* ({ event, key: workspaceId }) {
      const store = Option.getOrUndefined(maybeStore);
      const mailer = Option.getOrUndefined(maybeMailer);
      const config = Option.getOrUndefined(maybeConfig);
      const appBase = (config?.appUrl ?? "http://localhost:5173").replace(/\/+$/u, "");

      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          AdChangeProposed: Effect.fn(function* (e) {
            if (store === undefined || mailer === undefined) return;
            const owners = yield* store
              .listOwnerEmails(e.workspaceId)
              .pipe(Effect.orElseSucceed(() => [] as readonly string[]));
            const reviewUrl = `${appBase}/${encodeURIComponent(e.workspaceId)}/ads?proposal=${encodeURIComponent(e.proposalId)}`;
            for (const to of owners) {
              yield* mailer
                .send({
                  email: {
                    currentValue: e.currentValue,
                    field: e.field,
                    kind: "adChangePendingApproval",
                    network: e.network,
                    proposedValue: e.proposedValue,
                    rationale: e.rationale,
                    reviewUrl,
                    workspaceName: e.workspaceId,
                  },
                  idempotencyKey: `ad-proposal-${e.proposalId}-${to}`,
                  to,
                })
                .pipe(Effect.ignore);
            }
          }),
          MemberInvited: Effect.fn(function* (e) {
            if (mailer === undefined) return;
            const inviteUrl = `${appBase}/invite/${encodeURIComponent(e.invitationId)}?workspace=${encodeURIComponent(workspaceId)}`;
            yield* mailer
              .send({
                email: {
                  inviterName: e.inviterEmail ?? e.invitedBy,
                  inviteUrl,
                  kind: "workspaceInvitation",
                  role: e.role,
                  workspaceName: e.workspaceName ?? workspaceId,
                },
                idempotencyKey: `invite-${workspaceId}-${e.invitationId}-${e.email}`,
                to: e.email,
              })
              .pipe(Effect.ignore);
          }),
          WorkspaceCreated: (e) =>
            billing
              .send(
                new InitializeBilling({
                  billingEnabled: config?.billingEnabled ?? false,
                  workspaceId: e.workspaceId,
                }),
              )
              .pipe(
                Effect.provideService(CurrentActor, system("workspace-lifecycle")),
                Effect.ignore,
              ),
        }),
      );
    });
  }),
);

export const OperationalSyncLive = Layer.mergeAll(
  OperationalProjectionLive,
  WorkspaceNotificationsLive,
);
