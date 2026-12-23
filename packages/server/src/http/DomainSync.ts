import type { Actor, Session } from "@peal/domain";
import {
  AcceptInvitation,
  ChangeMemberRole,
  CreateConnectLink,
  CreateReviewBatch,
  CreateWorkspace,
  DeleteMediaAsset,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  InitializeBilling,
  InviteMember,
  IssueApiKey,
  MarkMediaReady,
  PealApi,
  ProposeAdChange,
  RegisterWebhookEndpoint,
  RemoveMember,
  ReserveMediaUpload,
  RevokeApiKey,
  RevokeConnectLink,
  RevokeReviewBatch,
  RevokeWebhookEndpoint,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import { WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Match from "effect/Match";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { AuthService } from "../auth/AuthContext.ts";
import type { PealBetterAuthShape } from "../auth/EnterpriseAuth.ts";
import { PealBetterAuth } from "../auth/EnterpriseAuth.ts";
import type { TokenVaultShape } from "../auth/TokenVault.ts";
import { encryptSecret, TokenVault } from "../auth/TokenVault.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { MediaAssetRecord, OperationalStoreShape } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { MailerShape } from "../mail/Mailer.ts";
import { Mailer } from "../mail/Mailer.ts";
import { isSafeMediaObjectKey, resolveMediaPublicUrl } from "../media/MediaStorage.ts";
import type { PublicHttpShape } from "../outbound/PublicHttp.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { revokeTikTokAdsTokenIfUnused } from "./oauth/tiktokAdsToken.ts";
import {
  revokeGoogleOAuthToken,
  revokeTikTokOrganicToken,
  revokeXOAuthToken,
} from "./oauth/tokenRevocation.ts";

export class DomainSyncError extends Schema.TaggedError<
  DomainSyncError,
  { readonly brand: unique symbol }
>()("DomainSyncError", {
  commandName: Schema.String,
  reason: Schema.String,
}) {}

export const domainSyncErrorsCounter = Metric.counter("peal.domain_sync.errors", {
  description: "Total DomainSync side-effect failures across /v1, /rpc, and /api/mcp",
  incremental: true,
});

export const SYNCED_DOMAIN_COMMANDS: ReadonlySet<string> = new Set([
  "CreateWorkspace",
  "InviteMember",
  "AcceptInvitation",
  "ChangeMemberRole",
  "RemoveMember",
  "IssueApiKey",
  "RevokeApiKey",
  "SetXAnalyticsOptIn",
  "DisconnectSocialAccount",
  "DisconnectAdAccount",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "DeleteMediaAsset",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "CreateReviewBatch",
  "RevokeReviewBatch",
  "CreateConnectLink",
  "RevokeConnectLink",
  "ProposeAdChange",
]);

export const ReviewVisitorMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    postIds: Schema.Array(Schema.String),
    title: Schema.String,
  }),
);

export const ConnectVisitorMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    allowedAdNetworks: Schema.Array(AdNetwork),
    allowedPlatforms: Schema.Array(SocialPlatform),
    label: Schema.String,
    maxUses: Schema.Int,
    profileId: Schema.optionalKey(Schema.String),
    redirectUrl: Schema.optionalKey(Schema.String),
    sessionKind: Schema.optionalKey(
      Schema.Literals(["connect_link", "social_connect_session", "ad_connect_session"]),
    ),
  }),
);

export interface DomainSyncErrorSlot {
  error?: DomainSyncError;
}

export const RequestDomainSyncSlot = Context.Reference<DomainSyncErrorSlot | undefined>(
  "Peal/RequestDomainSyncSlot",
  { defaultValue: () => undefined },
);

export const RequestDomainSyncId = Context.Reference<string | undefined>(
  "Peal/RequestDomainSyncId",
  { defaultValue: () => undefined },
);

export const INTERNAL_DOMAIN_SYNC_HEADER = "x-peal-internal-domain-sync-id";

type PealApiClientService = Context.Service.Shape<typeof PealApi.Client>;

export interface DomainSyncBoundServices {
  readonly betterAuth?: PealBetterAuthShape | undefined;
  readonly config?: ServerConfigValues | undefined;
  readonly mailer?: MailerShape | undefined;
  readonly peal?: PealApiClientService | undefined;
  readonly publicHttp?: PublicHttpShape | undefined;
  readonly store?: OperationalStoreShape | undefined;
  readonly vault?: TokenVaultShape | undefined;
}

interface DomainSyncRuntimeBinding {
  betterAuth?: PealBetterAuthShape | undefined;
  config?: ServerConfigValues | undefined;
  mailer?: MailerShape | undefined;
  peal?: PealApiClientService | undefined;
  publicHttp?: PublicHttpShape | undefined;
  store?: OperationalStoreShape | undefined;
  readonly syncSlots: Map<string, DomainSyncErrorSlot>;
  vault?: TokenVaultShape | undefined;
}

type SessionMiddlewareService = Session["Service"];

const sessionSyncBindings = new WeakMap<SessionMiddlewareService, DomainSyncRuntimeBinding>();

const getOrCreateBinding = (session: SessionMiddlewareService): DomainSyncRuntimeBinding => {
  const existing = sessionSyncBindings.get(session);
  if (existing !== undefined) {
    return existing;
  }

  const created: DomainSyncRuntimeBinding = {
    syncSlots: new Map(),
  };
  sessionSyncBindings.set(session, created);
  return created;
};

/**
 * Lazily attaches runtime services (including `PealApi.Client`, which depends on `Session`)
 * to a `SessionLive` middleware instance without creating a layer cycle or global singletons.
 */
export const bindDomainSyncServices = (
  session: SessionMiddlewareService,
  services: DomainSyncBoundServices,
): void => {
  const binding = getOrCreateBinding(session);
  binding.betterAuth = services.betterAuth ?? binding.betterAuth;
  binding.config = services.config ?? binding.config;
  binding.mailer = services.mailer ?? binding.mailer;
  binding.peal = services.peal ?? binding.peal;
  binding.publicHttp = services.publicHttp ?? binding.publicHttp;
  binding.store = services.store ?? binding.store;
  binding.vault = services.vault ?? binding.vault;
};

export const registerRequestDomainSyncSlot = (
  session: SessionMiddlewareService,
  syncId: string,
  slot: DomainSyncErrorSlot,
): void => {
  getOrCreateBinding(session).syncSlots.set(syncId, slot);
};

export const unregisterRequestDomainSyncSlot = (
  session: SessionMiddlewareService,
  syncId: string,
): void => {
  sessionSyncBindings.get(session)?.syncSlots.delete(syncId);
};

const DOMAIN_SYNC_RETRY_SCHEDULE = Schedule.exponential("25 millis").pipe(
  Schedule.upTo({ times: 3 }),
);

const isNonRetryableSyncError = (err: DomainSyncError): boolean =>
  err.reason.includes("Payload decode failed") ||
  err.reason.includes("belongs to another workspace") ||
  err.reason.includes("Invalid storageKey");

const retryTransientSync = <A, R>(
  run: () => Effect.Effect<A, DomainSyncError, R>,
): Effect.Effect<A, DomainSyncError, R> =>
  Effect.suspend(run).pipe(
    Effect.retry({
      schedule: DOMAIN_SYNC_RETRY_SCHEDULE,
      while: (err) => !isNonRetryableSyncError(err),
    }),
  );

const deliverBestEffortSyncEmail = (
  commandName: string,
  step: string,
  send: () => Effect.Effect<void, DomainSyncError>,
): Effect.Effect<void> =>
  retryTransientSync(send).pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) {
        return Effect.interrupt;
      }

      const typedError = Cause.findErrorOption(cause);
      const err = Option.isSome(typedError)
        ? typedError.value
        : new DomainSyncError({
            commandName,
            reason: `${step}: Unexpected defect: ${String(Cause.squash(cause))}`,
          });
      const defect = Option.isNone(typedError) ? Cause.squash(cause) : undefined;

      return Effect.gen(function* () {
        yield* Metric.update(
          Metric.withAttributes(domainSyncErrorsCounter, {
            command: err.commandName,
          }),
          1,
        );
        yield* Effect.logError(
          `Domain sync email side-effect failed for ${err.commandName}: ${err.reason}`,
          ...(defect !== undefined ? [defect] : []),
        );
      });
    }),
  );

/**
 * Derives both a decoded-type validator (`Schema.toType`) for RPC middleware payloads and a
 * wire-JSON decoder (`Schema.toCodecJson`) directly from a canonical `@peal/domain` `Domain.Command`
 * class (stripping `_tag`), so any domain field rename or schema change is enforced at compile time
 * and can never silently drift in `DomainSync`.
 */
const commandSchemas = <
  const Fields extends Schema.Struct.Fields & { readonly _tag: Schema.Top },
>(command: {
  readonly fields: Fields;
}) => {
  const base = Schema.Struct(Struct.omit(command.fields, ["_tag"]));
  return {
    decoded: Schema.toType(base),
    wire: Schema.toCodecJson(base),
  };
};

const CreateWorkspaceSchemas = commandSchemas(CreateWorkspace);
const InviteMemberSchemas = commandSchemas(InviteMember);
const AcceptInvitationSchemas = commandSchemas(AcceptInvitation);
const ChangeMemberRoleSchemas = commandSchemas(ChangeMemberRole);
const RemoveMemberSchemas = commandSchemas(RemoveMember);
const IssueApiKeySchemas = commandSchemas(IssueApiKey);
const RevokeApiKeySchemas = commandSchemas(RevokeApiKey);
const SetXAnalyticsOptInSchemas = commandSchemas(SetXAnalyticsOptIn);
const DisconnectSocialAccountSchemas = commandSchemas(DisconnectSocialAccount);
const DisconnectAdAccountSchemas = commandSchemas(DisconnectAdAccount);
const ReserveMediaUploadSchemas = commandSchemas(ReserveMediaUpload);
const MarkMediaReadySchemas = commandSchemas(MarkMediaReady);
const DeleteMediaAssetSchemas = commandSchemas(DeleteMediaAsset);
const RegisterWebhookEndpointSchemas = commandSchemas(RegisterWebhookEndpoint);
const RevokeWebhookEndpointSchemas = commandSchemas(RevokeWebhookEndpoint);
const CreateReviewBatchSchemas = commandSchemas(CreateReviewBatch);
const RevokeReviewBatchSchemas = commandSchemas(RevokeReviewBatch);
const CreateConnectLinkSchemas = commandSchemas(CreateConnectLink);
const RevokeConnectLinkSchemas = commandSchemas(RevokeConnectLink);
const ProposeAdChangeSchemas = commandSchemas(ProposeAdChange);

const CommandReceiptSchema = Schema.Struct({
  commits: Schema.Array(
    Schema.Struct({
      stream: Schema.String,
      version: Schema.Finite,
    }),
  ),
  stream: Schema.String,
  version: Schema.Finite,
});

const RpcCommandEnvelopeSchema = Schema.Struct({
  input: Schema.Unknown,
});

const isCommandReceipt = Schema.is(CommandReceiptSchema);
const decodeRpcCommandEnvelope = Schema.decodeUnknownOption(RpcCommandEnvelopeSchema);

type PayloadEncoding = "decoded" | "wire";

const decodeCommandInput = <
  D extends Schema.Decoder<unknown, never>,
  W extends Schema.Decoder<D["Type"], never>,
>(
  commandName: string,
  raw: Schema.Top["Type"],
  schemas: { readonly decoded: D; readonly wire: W },
  encoding: PayloadEncoding,
): Effect.Effect<D["Type"], DomainSyncError> => {
  const decoder: Schema.Decoder<D["Type"], never> =
    encoding === "decoded" ? schemas.decoded : schemas.wire;
  return Schema.decodeUnknownEffect(decoder)(raw).pipe(
    Effect.mapError(
      (err) =>
        new DomainSyncError({
          commandName,
          reason: `Payload decode failed: ${String(err)}`,
        }),
    ),
  );
};

const SyncErrorDetailsSchema = Schema.Struct({
  _tag: Schema.String,
  reason: Schema.String,
});

const decodeSyncErrorDetails = Schema.decodeUnknownOption(SyncErrorDetailsSchema);

const formatSyncError = <E>(err: E): string => {
  const details = decodeSyncErrorDetails(err);

  return Option.isSome(details) ? `${details.value._tag}: ${details.value.reason}` : String(err);
};

const mapSyncError =
  (commandName: string, step: string) =>
  <E>(err: E): DomainSyncError =>
    new DomainSyncError({
      commandName,
      reason: `${step}: ${formatSyncError(err)}`,
    });

const whenPresent = <A, E>(
  service: Option.Option<A>,
  run: (value: A) => Effect.Effect<void, E>,
): Effect.Effect<void, E> =>
  Option.match(service, {
    onNone: () => Effect.void,
    onSome: run,
  });

const syncCommandCore = (input: {
  readonly actorEmail?: string;
  readonly actorUserId?: string;
  readonly commandName: string;
  readonly encoding: PayloadEncoding;
  readonly payload: Schema.Top["Type"];
}): Effect.Effect<
  void,
  DomainSyncError,
  ServerConfig | AuthService | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;

    const payload = input.payload;
    const commandName = input.commandName;
    const encoding = input.encoding;
    const nowMs = yield* Clock.currentTimeMillis;
    const appBase = config.appUrl.replace(/\/+$/u, "");

    const deleteMemberOAuthGrants = (workspaceId: string, userId: string) =>
      whenPresent(maybeBetterAuth, (betterAuth) =>
        retryTransientSync(() =>
          betterAuth
            .deleteMemberOAuthGrants(workspaceId, userId)
            .pipe(Effect.mapError(mapSyncError(commandName, "deleteMemberOAuthGrants failed"))),
        ),
      );

    const syncMediaAsset = (
      workspaceId: string,
      mediaId: string,
      onExisting: (
        store: OperationalStoreShape,
        existing: MediaAssetRecord | null,
      ) => Effect.Effect<void, DomainSyncError>,
    ) =>
      whenPresent(maybeStore, (store) =>
        Effect.gen(function* () {
          const existing = yield* retryTransientSync(() =>
            store
              .getMediaAsset(workspaceId, mediaId)
              .pipe(Effect.mapError(mapSyncError(commandName, "getMediaAsset failed"))),
          );
          yield* onExisting(store, existing);
        }),
      );

    if (commandName === "ReserveMediaUpload") {
      const data = yield* decodeCommandInput(
        commandName,
        payload,
        ReserveMediaUploadSchemas,
        encoding,
      );
      if (!isSafeMediaObjectKey(data.storageKey, data.workspaceId)) {
        return yield* new DomainSyncError({
          commandName,
          reason: `Invalid storageKey for workspace "${data.workspaceId}": key belongs to another workspace or contains unsafe path segments`,
        });
      }
      yield* syncMediaAsset(data.workspaceId, data.mediaId, (store, existing) => {
        const publicUrl =
          existing?.publicUrl ??
          resolveMediaPublicUrl(config, {
            mediaAssetId: data.mediaId,
            storageKey: data.storageKey,
            workspaceId: data.workspaceId,
          });
        const createdAtIso =
          existing?.createdAtIso ?? DateTime.formatIso(DateTime.makeUnsafe(nowMs));

        return retryTransientSync(() =>
          store
            .saveMediaAsset({
              byteSize: data.byteSize,
              contentType: data.contentType,
              createdAtIso,
              fileName: data.fileName,
              mediaAssetId: data.mediaId,
              objectKey: data.storageKey,
              publicUrl,
              workspaceId: data.workspaceId,
            })
            .pipe(Effect.mapError(mapSyncError(commandName, "saveMediaAsset failed"))),
        );
      });
      return;
    }

    if (commandName === "MarkMediaReady") {
      const data = yield* decodeCommandInput(commandName, payload, MarkMediaReadySchemas, encoding);
      yield* syncMediaAsset(data.workspaceId, data.mediaId, (store, existing) => {
        if (existing === null) {
          return Effect.logWarning(
            `DomainSync MarkMediaReady skipped metadata update: media asset "${data.mediaId}" not found in OperationalStore for workspace "${data.workspaceId}"`,
          );
        }

        if (!isSafeMediaObjectKey(existing.objectKey, data.workspaceId)) {
          return Effect.fail(
            new DomainSyncError({
              commandName,
              reason: `Invalid storageKey for workspace "${data.workspaceId}": key belongs to another workspace or contains unsafe path segments`,
            }),
          );
        }

        return retryTransientSync(() =>
          store
            .saveMediaAsset({
              ...existing,
              byteSize: data.byteSize,
            })
            .pipe(Effect.mapError(mapSyncError(commandName, "saveMediaAsset failed"))),
        );
      });
      return;
    }

    yield* Match.value(commandName).pipe(
      Match.when("CreateWorkspace", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            CreateWorkspaceSchemas,
            encoding,
          );

          const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
          yield* retryTransientSync(() =>
            peal
              .InitializeBilling(
                new InitializeBilling({
                  billingEnabled: config.billingEnabled,
                  workspaceId: WorkspaceId.make(data.workspaceId),
                }),
                { headers: sysHeaders },
              )
              .pipe(
                Effect.catchTag("BillingAlreadyInitialized", () => Effect.void),
                Effect.mapError(mapSyncError(commandName, "InitializeBilling failed")),
              ),
          );

          yield* whenPresent(maybeStore, (store) =>
            Effect.all(
              [
                Effect.gen(function* () {
                  const existing = yield* retryTransientSync(() =>
                    store
                      .getMembership(data.workspaceId, data.ownerId)
                      .pipe(Effect.mapError(mapSyncError(commandName, "getMembership failed"))),
                  );
                  const resolvedEmail =
                    existing?.email ?? input.actorEmail ?? `${data.ownerId}@peal.local`;
                  const resolvedName =
                    existing?.name ?? resolvedEmail.split("@")[0] ?? data.ownerId;
                  yield* retryTransientSync(() =>
                    store
                      .upsertMembership({
                        email: resolvedEmail,
                        mfaEnabled: existing?.mfaEnabled ?? false,
                        name: resolvedName,
                        role: "owner",
                        userId: data.ownerId,
                        workspaceId: data.workspaceId,
                      })
                      .pipe(Effect.mapError(mapSyncError(commandName, "upsertMembership failed"))),
                  );
                }),
                retryTransientSync(() =>
                  store
                    .upsertWorkspaceBilling({
                      billingEnabled: config.billingEnabled,
                      byoXAppConfigured: false,
                      stripeCustomerId: null,
                      stripeSubscriptionId: null,
                      tier: "free",
                      workspaceId: data.workspaceId,
                    })
                    .pipe(
                      Effect.mapError(mapSyncError(commandName, "upsertWorkspaceBilling failed")),
                    ),
                ),
              ],
              { concurrency: 2 },
            ),
          );
        }),
      ),
      Match.when("InviteMember", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            InviteMemberSchemas,
            encoding,
          );
          yield* whenPresent(maybeMailer, (mailer) => {
            const inviteUrl = `${appBase}/invite/${encodeURIComponent(data.invitationId)}?workspace=${encodeURIComponent(data.workspaceId)}`;
            return deliverBestEffortSyncEmail(commandName, "workspaceInvitation email failed", () =>
              mailer
                .send({
                  email: {
                    inviterName: input.actorEmail ?? input.actorUserId ?? "A workspace owner",
                    inviteUrl,
                    kind: "workspaceInvitation",
                    role: data.role,
                    workspaceName: data.workspaceId,
                  },
                  idempotencyKey: compositeKey(
                    "invite",
                    data.workspaceId,
                    data.invitationId,
                    data.email,
                  ),
                  to: data.email,
                })
                .pipe(
                  Effect.mapError(mapSyncError(commandName, "workspaceInvitation email failed")),
                ),
            );
          });
        }),
      ),
      Match.when("AcceptInvitation", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            AcceptInvitationSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
              const memberRole = yield* retryTransientSync(() =>
                Effect.gen(function* () {
                  const membersView = yield* peal.WorkspaceMembers.get(
                    WorkspaceId.make(data.workspaceId),
                    { headers: sysHeaders },
                  ).pipe(Effect.mapError(mapSyncError(commandName, "WorkspaceMembers.get failed")));
                  const role = membersView?.members[data.userId];
                  if (role === undefined) {
                    return yield* new DomainSyncError({
                      commandName,
                      reason: `User "${data.userId}" missing from WorkspaceMembers view for workspace "${data.workspaceId}"`,
                    });
                  }

                  return role;
                }),
              );
              // A grant older than the membership belongs to an earlier one and must not work again.
              const existing = yield* retryTransientSync(() =>
                store
                  .getMembership(data.workspaceId, data.userId)
                  .pipe(Effect.mapError(mapSyncError(commandName, "getMembership failed"))),
              );
              if (existing === null) {
                yield* deleteMemberOAuthGrants(data.workspaceId, data.userId);
              }
              const memberEmail = input.actorEmail ?? data.email;
              yield* retryTransientSync(() =>
                store
                  .upsertMembership({
                    email: memberEmail,
                    mfaEnabled: false,
                    name: memberEmail,
                    role: memberRole,
                    userId: data.userId,
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.mapError(mapSyncError(commandName, "upsertMembership failed"))),
              );
            }),
          );
        }),
      ),
      Match.when("ChangeMemberRole", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            ChangeMemberRoleSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const existing = yield* retryTransientSync(() =>
                store
                  .getMembership(data.workspaceId, data.userId)
                  .pipe(Effect.mapError(mapSyncError(commandName, "getMembership failed"))),
              );
              if (existing === null) {
                yield* Effect.logWarning(
                  `DomainSync ChangeMemberRole skipped role sync: membership not found for workspace "${data.workspaceId}" and user "${data.userId}"`,
                );
                return;
              }
              yield* retryTransientSync(() =>
                store
                  .upsertMembership({
                    email: existing.email,
                    mfaEnabled: existing.mfaEnabled,
                    name: existing.name,
                    role: data.role,
                    userId: data.userId,
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.mapError(mapSyncError(commandName, "upsertMembership failed"))),
              );
            }),
          );
        }),
      ),
      Match.when("RemoveMember", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RemoveMemberSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .deleteMembership(data.workspaceId, data.userId)
                .pipe(Effect.mapError(mapSyncError(commandName, "deleteMembership failed"))),
            ),
          );
          yield* deleteMemberOAuthGrants(data.workspaceId, data.userId);
        }),
      ),
      Match.when("IssueApiKey", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            IssueApiKeySchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .saveApiKey({
                  createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                  id: data.apiKeyId,
                  lastUsedAtIso: null,
                  name: data.label,
                  prefix: data.prefix,
                  revoked: false,
                  role: "editor",
                  scopes: [...data.scopes],
                  secretHash: Redacted.value(data.digest),
                  userId: input.actorUserId ?? `key_owner_${data.workspaceId}`,
                  workspaceId: data.workspaceId,
                })
                .pipe(Effect.mapError(mapSyncError(commandName, "saveApiKey failed"))),
            ),
          );
        }),
      ),
      Match.when("RevokeApiKey", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeApiKeySchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .revokeApiKey(data.workspaceId, data.apiKeyId)
                .pipe(Effect.mapError(mapSyncError(commandName, "revokeApiKey failed"))),
            ),
          );
        }),
      ),
      Match.when("SetXAnalyticsOptIn", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            SetXAnalyticsOptInSchemas,
            encoding,
          );
          yield* whenPresent(maybeVault, (vault) =>
            retryTransientSync(() =>
              vault
                .updateXAnalyticsOptIn(data.workspaceId, data.socialAccountId, data.enabled)
                .pipe(Effect.mapError(mapSyncError(commandName, "updateXAnalyticsOptIn failed"))),
            ),
          );
        }),
      ),
      Match.when("DisconnectSocialAccount", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            DisconnectSocialAccountSchemas,
            encoding,
          );
          const stored = Option.isSome(maybeVault)
            ? yield* maybeVault.value
                .getSocialCredential(data.socialAccountId, { workspaceId: data.workspaceId })
                .pipe(Effect.option)
            : Option.none();
          const byoXApp =
            Option.isSome(stored) && stored.value.platform === "x" && Option.isSome(maybeVault)
              ? yield* maybeVault.value
                  .getByoXAppCredentials(data.workspaceId)
                  .pipe(Effect.orElseSucceed(() => null))
              : null;
          yield* whenPresent(maybeVault, (vault) =>
            retryTransientSync(() =>
              vault
                .deleteCredential(data.workspaceId, data.socialAccountId)
                .pipe(Effect.mapError(mapSyncError(commandName, "deleteCredential failed"))),
            ),
          );
          yield* revokeDisconnectedSocialTokenUpstream({
            byoXApp,
            config,
            maybePublicHttp,
            stored,
          });
        }),
      ),
      Match.when("DisconnectAdAccount", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            DisconnectAdAccountSchemas,
            encoding,
          );
          // Read before deleting: revocation needs the token, and must run after the row is gone.
          const stored = Option.isSome(maybeVault)
            ? yield* maybeVault.value
                .getAdCredential(data.adAccountId, { workspaceId: data.workspaceId })
                .pipe(Effect.option)
            : Option.none();
          yield* whenPresent(maybeVault, (vault) =>
            retryTransientSync(() =>
              vault
                .deleteCredential(data.workspaceId, data.adAccountId)
                .pipe(Effect.mapError(mapSyncError(commandName, "deleteCredential failed"))),
            ),
          );
          if (Option.isSome(stored) && Option.isSome(maybePublicHttp)) {
            if (
              stored.value.network === "tiktok" &&
              Option.isSome(maybeVault) &&
              Option.isSome(maybeStore)
            ) {
              yield* revokeTikTokAdsTokenIfUnused({
                accessToken: stored.value.credentials.accessToken,
                config,
                publicHttp: maybePublicHttp.value,
                store: maybeStore.value,
                vault: maybeVault.value,
              });
            } else if (stored.value.network === "google") {
              yield* revokeGoogleOAuthToken({
                publicHttp: maybePublicHttp.value,
                token: stored.value.refreshToken ?? stored.value.credentials.accessToken,
              });
            }
          }
        }),
      ),
      Match.when("RegisterWebhookEndpoint", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RegisterWebhookEndpointSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const encrypted = yield* encryptSecret(
                Redacted.value(config.encryptionKey),
                Redacted.value(data.secret),
              ).pipe(Effect.mapError(mapSyncError(commandName, "encryptSecret failed")));
              yield* retryTransientSync(() =>
                store
                  .saveWebhookEndpoint({
                    createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                    events: [...data.events],
                    id: data.endpointId,
                    revoked: false,
                    secretCiphertext: encrypted,
                    url: data.url,
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.mapError(mapSyncError(commandName, "saveWebhookEndpoint failed"))),
              );
            }),
          );
        }),
      ),
      Match.when("RevokeWebhookEndpoint", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeWebhookEndpointSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .revokeWebhookEndpoint(data.workspaceId, data.endpointId)
                .pipe(Effect.mapError(mapSyncError(commandName, "revokeWebhookEndpoint failed"))),
            ),
          );
        }),
      ),
      Match.when("CreateReviewBatch", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            CreateReviewBatchSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const metadataJson = yield* Schema.encodeEffect(ReviewVisitorMetadataSchema)({
                postIds: [...new Set(data.postIds)],
                title: data.title,
              }).pipe(
                Effect.mapError(mapSyncError(commandName, "encode ReviewVisitorMetadata failed")),
              );
              yield* retryTransientSync(() =>
                store
                  .saveVisitorToken({
                    expiresAtMs: DateTime.toEpochMillis(data.expiresAt),
                    kind: "review",
                    metadataJson,
                    resourceId: data.reviewBatchId,
                    revoked: false,
                    tokenHash: Redacted.value(data.tokenDigest),
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.mapError(mapSyncError(commandName, "saveVisitorToken failed"))),
              );
            }),
          );
        }),
      ),
      Match.when("RevokeReviewBatch", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeReviewBatchSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .revokeVisitorTokenByResource(data.workspaceId, "review", data.reviewBatchId)
                .pipe(
                  Effect.mapError(mapSyncError(commandName, "revokeVisitorTokenByResource failed")),
                ),
            ),
          );
        }),
      ),
      Match.when("CreateConnectLink", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            CreateConnectLinkSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const metadataJson = yield* Schema.encodeEffect(ConnectVisitorMetadataSchema)({
                allowedAdNetworks: [...data.allowedAdNetworks],
                allowedPlatforms: [...data.allowedPlatforms],
                label: data.label,
                maxUses: data.maxUses,
              }).pipe(
                Effect.mapError(mapSyncError(commandName, "encode ConnectVisitorMetadata failed")),
              );
              yield* retryTransientSync(() =>
                store
                  .saveVisitorToken({
                    expiresAtMs: DateTime.toEpochMillis(data.expiresAt),
                    kind: "connect",
                    metadataJson,
                    resourceId: data.connectLinkId,
                    revoked: false,
                    tokenHash: Redacted.value(data.tokenDigest),
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.mapError(mapSyncError(commandName, "saveVisitorToken failed"))),
              );
            }),
          );
        }),
      ),
      Match.when("RevokeConnectLink", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeConnectLinkSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .revokeVisitorTokenByResource(data.workspaceId, "connect", data.connectLinkId)
                .pipe(
                  Effect.mapError(mapSyncError(commandName, "revokeVisitorTokenByResource failed")),
                ),
            ),
          );
        }),
      ),
      Match.when("ProposeAdChange", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            ProposeAdChangeSchemas,
            encoding,
          );
          yield* whenPresent(Option.all([maybeStore, maybeMailer]), ([store, mailer]) =>
            Effect.gen(function* () {
              const owners = yield* retryTransientSync(() =>
                store
                  .listOwnerEmails(data.workspaceId)
                  .pipe(Effect.mapError(mapSyncError(commandName, "listOwnerEmails failed"))),
              );
              const reviewUrl = `${appBase}/${encodeURIComponent(data.workspaceId)}/ads?proposal=${encodeURIComponent(data.proposalId)}`;
              yield* Effect.forEach(
                owners,
                (to) =>
                  deliverBestEffortSyncEmail(
                    commandName,
                    "adChangePendingApproval email failed",
                    () =>
                      mailer
                        .send({
                          email: {
                            currentValue: data.currentValue,
                            field: data.field,
                            kind: "adChangePendingApproval",
                            network: data.network,
                            proposedValue: data.proposedValue,
                            rationale: data.rationale,
                            reviewUrl,
                            workspaceName: data.workspaceId,
                          },
                          idempotencyKey: compositeKey(
                            "ad-proposal",
                            data.workspaceId,
                            data.proposalId,
                            to,
                          ),
                          to,
                        })
                        .pipe(
                          Effect.mapError(
                            mapSyncError(commandName, "adChangePendingApproval email failed"),
                          ),
                        ),
                  ),
                { concurrency: 4 },
              );
            }),
          );
        }),
      ),
      Match.when("DeleteMediaAsset", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            DeleteMediaAssetSchemas,
            encoding,
          );
          yield* whenPresent(maybeStore, (store) =>
            retryTransientSync(() =>
              store
                .deleteMediaAsset(data.workspaceId, data.mediaId)
                .pipe(Effect.mapError(mapSyncError(commandName, "deleteMediaAsset failed"))),
            ),
          );
        }),
      ),
      Match.orElse(() => Effect.void),
    );
  });

/**
 * Synchronizes a verified, successful domain command mutation (wire JSON payload)
 * into `OperationalStore`, `TokenVault`, and `Mailer`, retrying transient failures
 * with bounded backoff and failing explicitly with `DomainSyncError` if sync still fails.
 */
const revokeDisconnectedSocialTokenUpstream = (input: {
  readonly byoXApp: {
    readonly clientId: string;
    readonly clientSecret: Redacted.Redacted<string>;
  } | null;
  readonly config: ServerConfig["Service"];
  readonly maybePublicHttp: Option.Option<PublicHttp["Service"]>;
  readonly stored: Option.Option<{
    readonly credentials: { readonly accessToken: Redacted.Redacted<string> };
    readonly platform: string;
    readonly refreshToken: Redacted.Redacted<string> | null;
  }>;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (Option.isNone(input.stored) || Option.isNone(input.maybePublicHttp)) {
      return;
    }

    const { credentials, platform, refreshToken } = input.stored.value;
    if (platform === "youtube") {
      yield* revokeGoogleOAuthToken({
        publicHttp: input.maybePublicHttp.value,
        token: refreshToken ?? credentials.accessToken,
      });
    } else if (platform === "tiktok") {
      yield* revokeTikTokOrganicToken({
        accessToken: credentials.accessToken,
        config: input.config,
        publicHttp: input.maybePublicHttp.value,
      });
    } else if (platform === "x") {
      yield* revokeXOAuthToken({
        byoXApp:
          input.byoXApp !== null
            ? {
                clientId: input.byoXApp.clientId,
                clientSecret: Redacted.value(input.byoXApp.clientSecret),
              }
            : null,
        config: input.config,
        publicHttp: input.maybePublicHttp.value,
        token: refreshToken ?? credentials.accessToken,
        tokenTypeHint: refreshToken !== null ? "refresh_token" : "access_token",
      });
    }
  });

export const syncDomainCommandPayload = (input: {
  readonly actorEmail?: string;
  readonly actorUserId?: string;
  readonly commandName: string;
  readonly payload: Schema.Json;
}): Effect.Effect<
  void,
  DomainSyncError,
  ServerConfig | AuthService | typeof PealApi.Client.Identifier
> =>
  syncCommandCore({
    ...(input.actorEmail !== undefined ? { actorEmail: input.actorEmail } : {}),
    ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
    commandName: input.commandName,
    encoding: "wire",
    payload: input.payload,
  });

const provideBoundServices = (
  effect: Effect.Effect<
    void,
    DomainSyncError,
    ServerConfig | AuthService | typeof PealApi.Client.Identifier
  >,
  binding: DomainSyncRuntimeBinding,
  config: ServerConfigValues,
  peal: PealApiClientService,
): Effect.Effect<void, DomainSyncError, AuthService> => {
  let provided = effect.pipe(
    Effect.provideService(ServerConfig, config),
    Effect.provideService(PealApi.Client, peal),
  );
  if (binding.betterAuth !== undefined) {
    provided = Effect.provideService(provided, PealBetterAuth, binding.betterAuth);
  }
  if (binding.store !== undefined) {
    provided = Effect.provideService(provided, OperationalStore, binding.store);
  }
  if (binding.vault !== undefined) {
    provided = Effect.provideService(provided, TokenVault, binding.vault);
  }
  if (binding.mailer !== undefined) {
    provided = Effect.provideService(provided, Mailer, binding.mailer);
  }
  if (binding.publicHttp !== undefined) {
    provided = Effect.provideService(provided, PublicHttp, binding.publicHttp);
  }
  return provided;
};

const recordSyncFailure = (
  binding: DomainSyncRuntimeBinding,
  headers: Headers.Headers,
  err: DomainSyncError,
  strictDomainSync: boolean,
  cause?: Schema.Top["Type"],
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Metric.update(
      Metric.withAttributes(domainSyncErrorsCounter, {
        command: err.commandName,
      }),
      1,
    );
    yield* Effect.logError(
      `Domain sync side-effect failed for ${err.commandName}: ${err.reason}`,
      ...(cause !== undefined ? [cause] : []),
    );
    if (!strictDomainSync) {
      return;
    }

    const requestSlot = yield* RequestDomainSyncSlot;
    if (requestSlot !== undefined && requestSlot.error === undefined) {
      requestSlot.error = err;
    } else {
      const syncId = headers[INTERNAL_DOMAIN_SYNC_HEADER];
      if (syncId !== undefined) {
        const mappedSlot = binding.syncSlots.get(syncId);
        if (mappedSlot !== undefined && mappedSlot.error === undefined) {
          mappedSlot.error = err;
        }
      }
    }

    return yield* Effect.die(err);
  });

/**
 * Invoked inside `Session` RPC middleware immediately after a domain command handler succeeds.
 * Receives the RPC server's decoded command payload and verified `CommandReceipt` directly —
 * eliminating raw NDJSON/SSE wire parsing and making sync immune to duplicate IDs, numeric/string
 * ID collisions, and `discard: true` / notification acks on rejected commands.
 */
export const runSessionDomainSync = (input: {
  readonly actor: Actor;
  readonly commandName: string;
  readonly headers: Headers.Headers;
  readonly payload: Schema.Top["Type"];
  readonly result: Schema.Top["Type"];
  readonly session: SessionMiddlewareService;
}): Effect.Effect<void, never, AuthService> =>
  Effect.gen(function* () {
    if (!SYNCED_DOMAIN_COMMANDS.has(input.commandName)) {
      return;
    }

    if (!isCommandReceipt(input.result)) {
      return;
    }

    const binding = sessionSyncBindings.get(input.session);
    if (binding === undefined || binding.config === undefined || binding.peal === undefined) {
      return;
    }

    const envelope = decodeRpcCommandEnvelope(input.payload);
    if (Option.isNone(envelope)) {
      yield* recordSyncFailure(
        binding,
        input.headers,
        new DomainSyncError({
          commandName: input.commandName,
          reason: "Payload decode failed: missing command input envelope",
        }),
        binding.config.strictDomainSync,
      );
      return;
    }

    const actorUserId =
      input.actor._tag === "Member" || input.actor._tag === "Person"
        ? input.actor.userId
        : undefined;
    const actorEmail =
      input.actor._tag === "Member" || input.actor._tag === "Person"
        ? input.actor.email
        : undefined;

    const config = binding.config;
    const syncEffect = provideBoundServices(
      syncCommandCore({
        ...(actorEmail !== undefined ? { actorEmail } : {}),
        ...(actorUserId !== undefined ? { actorUserId } : {}),
        commandName: input.commandName,
        encoding: "decoded",
        payload: envelope.value.input,
      }),
      binding,
      config,
      binding.peal,
    );

    yield* syncEffect.pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.interrupt;
        }
        const typedError = Cause.findErrorOption(cause);
        if (Option.isSome(typedError)) {
          return recordSyncFailure(
            binding,
            input.headers,
            typedError.value,
            config.strictDomainSync,
          );
        }
        const defect = Cause.squash(cause);
        return recordSyncFailure(
          binding,
          input.headers,
          new DomainSyncError({
            commandName: input.commandName,
            reason: `Unexpected defect: ${String(defect)}`,
          }),
          config.strictDomainSync,
          defect,
        );
      }),
    );
  });
