import type { Actor, Session, SocialAccountState } from "@peal/domain";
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
  PauseSocialAccount,
  PealApi,
  ProposeAdChange,
  RecordReviewDecision,
  RegisterWebhookEndpoint,
  RemoveMember,
  ReserveMediaUpload,
  ResumeSocialAccount,
  RevokeApiKey,
  RevokeConnectLink,
  RevokeReviewBatch,
  RevokeWebhookEndpoint,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { AdNetwork } from "@peal/shared/Ads";
import type {
  AdAccountId,
  AdChangeProposalId,
  ApiKeyId,
  ConnectLinkId,
  MediaAssetId,
  PostId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import { accountLimitReason } from "@peal/shared/Pricing";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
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
import {
  followAccountPause,
  socialAccountMarkKey,
  workspaceAccountLimit,
} from "../billing/AccountLimit.ts";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { DomainSyncMark, OperationalStoreShape } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { adChangeApprovalEmail } from "../mail/AdChangeEmail.ts";
import type { MailerShape } from "../mail/Mailer.ts";
import { Mailer } from "../mail/Mailer.ts";
import { sendReviewDecisionNotification } from "../mail/ReviewDecisionEmail.ts";
import { UNNAMED_WORKSPACE } from "../mail/UnnamedWorkspace.ts";
import { sendMailOnce, takeOwnerMail, takeUserMail } from "../mail/UserMail.ts";
import {
  isObjectKeyOfMedia,
  isSafeMediaObjectKey,
  resolveMediaPublicUrl,
} from "../media/MediaStorage.ts";
import type { PublicHttpShape } from "../outbound/PublicHttp.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import type { CommittedDomainShape } from "../runtime/CommittedDomain.ts";
import { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { scheduleMediaDeletion } from "../workers/JobIds.ts";
import { forgetSocialAccountPollingState } from "../workers/SocialAccountPollingCadence.ts";
import { revokeTikTokAdsTokenIfUnused } from "./oauth/tiktokAdsToken.ts";
import {
  revokeGoogleOAuthToken,
  revokeLinkedInCredentialTokensIfUnused,
  revokeSocialTokenUpstream,
} from "./oauth/tokenRevocation.ts";

export class DomainSyncError extends Schema.TaggedError<
  DomainSyncError,
  { readonly brand: unique symbol }
>()("DomainSyncError", {
  /** Set when the caller's own input is at fault: what to tell them. `reason` is for the log. */
  callerReason: Schema.optionalKey(Schema.String),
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
  "ResumeSocialAccount",
  "DisconnectSocialAccount",
  "DisconnectAdAccount",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "DeleteMediaAsset",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "CreateReviewBatch",
  "RecordReviewDecision",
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

type DomainSyncRequirements =
  | AuthService
  | CommittedDomain
  | ServerConfig
  | typeof PealApi.Client.Identifier;

export interface DomainSyncBoundServices {
  readonly betterAuth?: PealBetterAuthShape | undefined;
  readonly committed?: CommittedDomainShape | undefined;
  readonly config?: ServerConfigValues | undefined;
  readonly mailer?: MailerShape | undefined;
  readonly peal?: PealApiClientService | undefined;
  readonly publicHttp?: PublicHttpShape | undefined;
  readonly store?: OperationalStoreShape | undefined;
  readonly vault?: TokenVaultShape | undefined;
}

interface DomainSyncRuntimeBinding {
  betterAuth?: PealBetterAuthShape | undefined;
  committed?: CommittedDomainShape | undefined;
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
  binding.committed = services.committed ?? binding.committed;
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

const isNonRetryableSyncError = (error: DomainSyncError): boolean =>
  error.reason.includes("Payload decode failed") ||
  error.reason.includes("belongs to another workspace") ||
  error.reason.includes("Invalid storageKey");

const retryTransientSync = <A, R>(
  run: () => Effect.Effect<A, DomainSyncError, R>,
): Effect.Effect<A, DomainSyncError, R> =>
  Effect.suspend(run).pipe(
    Effect.retry({
      schedule: DOMAIN_SYNC_RETRY_SCHEDULE,
      while: (error) => !isNonRetryableSyncError(error),
    }),
  );

const deliverBestEffortSyncEmail = (
  commandName: string,
  {
    step,
    send,
  }: { readonly step: string; readonly send: () => Effect.Effect<void, DomainSyncError> },
): Effect.Effect<boolean> =>
  retryTransientSync(send).pipe(
    Effect.as(true),
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) {
        return Effect.interrupt;
      }

      const maybeError = Cause.findErrorOption(cause);
      const error = Option.isSome(maybeError)
        ? maybeError.value
        : new DomainSyncError({
            commandName,
            reason: `${step}: Unexpected defect: ${String(Cause.squash(cause))}`,
          });
      const defect = Option.isNone(maybeError) ? Cause.squash(cause) : undefined;

      return Effect.gen(function* () {
        yield* Metric.update(
          Metric.withAttributes(domainSyncErrorsCounter, {
            command: error.commandName,
          }),
          1,
        );
        yield* Effect.logError(
          `Domain sync email side-effect failed for ${error.commandName}: ${error.reason}`,
          ...(defect !== undefined ? [defect] : []),
        );

        return false;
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
const ResumeSocialAccountSchemas = commandSchemas(ResumeSocialAccount);
const DisconnectSocialAccountSchemas = commandSchemas(DisconnectSocialAccount);
const DisconnectAdAccountSchemas = commandSchemas(DisconnectAdAccount);
const ReserveMediaUploadSchemas = commandSchemas(ReserveMediaUpload);
const MarkMediaReadySchemas = commandSchemas(MarkMediaReady);
const DeleteMediaAssetSchemas = commandSchemas(DeleteMediaAsset);
const RegisterWebhookEndpointSchemas = commandSchemas(RegisterWebhookEndpoint);
const RevokeWebhookEndpointSchemas = commandSchemas(RevokeWebhookEndpoint);
const CreateReviewBatchSchemas = commandSchemas(CreateReviewBatch);
const RecordReviewDecisionSchemas = commandSchemas(RecordReviewDecision);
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
      (error) =>
        new DomainSyncError({
          commandName,
          reason: `Payload decode failed: ${String(error)}`,
        }),
    ),
  );
};

const SyncErrorDetailsSchema = Schema.Struct({
  _tag: Schema.String,
  reason: Schema.String,
});

const decodeSyncErrorDetails = Schema.decodeUnknownOption(SyncErrorDetailsSchema);

const formatSyncError = <E>(error: E): string => {
  const details = decodeSyncErrorDetails(error);

  return Option.isSome(details) ? `${details.value._tag}: ${details.value.reason}` : String(error);
};

const mapSyncError =
  (commandName: string, step: string) =>
  <E>(error: E): DomainSyncError =>
    new DomainSyncError({
      commandName,
      reason: `${step}: ${formatSyncError(error)}`,
    });

const whenPresent = <A, E>(
  service: Option.Option<A>,
  run: (value: A) => Effect.Effect<void, E>,
): Effect.Effect<void, E> =>
  Option.match(service, {
    onNone: () => Effect.void,
    onSome: run,
  });

const isDomainSyncError = Schema.is(DomainSyncError);

const revokeDisconnectedSocialTokenUpstream = (input: {
  readonly byoXApp: {
    readonly clientId: string;
    readonly clientSecret: Redacted.Redacted<string>;
  } | null;
  readonly config: ServerConfig["Service"];
  readonly excludeAccountRefId: string;
  readonly loginKind: "linkedinPage" | "linkedinProfile" | null;
  readonly maybePublicHttp: Option.Option<PublicHttp["Service"]>;
  readonly store: OperationalStore["Service"];
  readonly stored: Option.Option<{
    readonly credentials: {
      readonly accessToken: Redacted.Redacted<string>;
      readonly externalAccountId: string;
      readonly serviceUrl?: string;
    };
    readonly oauthClientId?: string | null;
    readonly platform: SocialPlatform;
    readonly providerUserId?: string | null;
    readonly refreshToken: Redacted.Redacted<string> | null;
    readonly scopes: string;
  }>;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: string;
}): Effect.Effect<void> => {
  if (Option.isNone(input.stored) || Option.isNone(input.maybePublicHttp)) {
    return Effect.void;
  }

  const stored = input.stored.value;
  if (stored.platform === "linkedin") {
    return revokeLinkedInCredentialTokensIfUnused({
      accessToken: stored.credentials.accessToken,
      config: input.config,
      excludeAccountRefId: input.excludeAccountRefId,
      externalAccountId: stored.credentials.externalAccountId,
      loginKind: input.loginKind,
      providerUserId: stored.providerUserId ?? null,
      publicHttp: input.maybePublicHttp.value,
      refreshToken: stored.refreshToken,
      scopes: stored.scopes,
      store: input.store,
      vault: input.vault,
      workspaceId: input.workspaceId,
    });
  }

  return revokeSocialTokenUpstream({
    byoXApp: input.byoXApp,
    config: input.config,
    credentials: stored.credentials,
    ...(stored.oauthClientId !== undefined ? { oauthClientId: stored.oauthClientId } : {}),
    platform: stored.platform,
    publicHttp: input.maybePublicHttp.value,
    refreshToken: stored.refreshToken,
  }).pipe(Effect.asVoid);
};

/** The record of one member of a workspace, as the domain sync marks name it. */
export const workspaceMemberMarkKey = (workspaceId: string, userId: string): string =>
  `Workspace/${workspaceId}/member/${userId}`;

/**
 * Brings the operational records a command concerns in line with what the domain has committed.
 *
 * The command only says which records to look at. What is written is the aggregate's current
 * state, which is at `version` (the command's commit) or later. Each record remembers the latest
 * commit it followed, so running this again after a failure repairs it, while a command that was
 * already followed changes nothing when it is sent again.
 */
const syncCommandCore = (input: {
  readonly actor?: Actor;
  readonly actorEmail?: string;
  readonly actorUserId?: string;
  readonly commandName: string;
  readonly encoding: PayloadEncoding;
  readonly payload: Schema.Top["Type"];
  readonly version: number;
}): Effect.Effect<void, DomainSyncError, DomainSyncRequirements> =>
  Effect.gen(function* () {
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const committed = yield* CommittedDomain;

    const { commandName, encoding, payload, version } = input;
    const nowIso = yield* DateTime.now.pipe(Effect.map(DateTime.formatIso));
    const appBase = config.appUrl.replace(/\/+$/u, "");

    const step =
      (name: string) =>
      <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, DomainSyncError> =>
        Effect.mapError(effect, mapSyncError(commandName, `${name} failed`));

    /** Applies a record's committed state unless it already followed this commit or a later one. */
    const follow = (
      store: OperationalStoreShape,
      mark: DomainSyncMark,
      apply: Effect.Effect<void, DomainSyncError>,
    ): Effect.Effect<boolean, DomainSyncError> =>
      store
        .applyAtVersion(mark, apply)
        .pipe(
          Effect.mapError((error) =>
            isDomainSyncError(error)
              ? error
              : mapSyncError(commandName, "applyAtVersion failed")(error),
          ),
        );

    const withStore = (
      sync: (store: OperationalStoreShape) => Effect.Effect<void, DomainSyncError>,
    ): Effect.Effect<void, DomainSyncError> =>
      whenPresent(maybeStore, (store) => retryTransientSync(() => sync(store)));

    const deleteMemberOAuthGrants = (workspaceId: WorkspaceId, userId: UserId) =>
      whenPresent(maybeBetterAuth, (betterAuth) =>
        betterAuth
          .deleteMemberOAuthGrants(workspaceId, userId)
          .pipe(step("deleteMemberOAuthGrants")),
      );

    const syncMember = (
      workspaceId: WorkspaceId,
      userId: UserId,
      newMember: Option.Option<{ readonly nameOf: (email: string) => string }>,
    ) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.workspace(workspaceId);
          const role = state._tag === "Active" ? state.members[userId] : undefined;
          const membership = store.getMembership(workspaceId, userId).pipe(step("getMembership"));
          const mayAdd = role === undefined || Option.isSome(newMember);
          // The sync that adds this member may still be writing the role from before this commit.
          const existing =
            (yield* membership) ??
            (mayAdd
              ? null
              : yield* membership.pipe(
                  Effect.delay("50 millis"),
                  Effect.repeat({ times: 3, until: (found) => found !== null }),
                ));

          if (existing === null && !mayAdd) {
            yield* Effect.logWarning(
              `DomainSync ${commandName} skipped role sync: membership not found for workspace "${workspaceId}" and user "${userId}"`,
            );
            return;
          }

          const ownEmail = input.actorUserId === userId ? input.actorEmail : undefined;
          const email = ownEmail ?? existing?.email ?? `${userId}@peal.local`;
          const name =
            existing?.name ??
            Option.match(newMember, { onNone: () => email, onSome: ({ nameOf }) => nameOf(email) });

          const mark = {
            allowSameVersion: role === undefined,
            key: workspaceMemberMarkKey(workspaceId, userId),
            version,
            workspaceId,
          };
          if (role === undefined) {
            yield* follow(
              store,
              mark,
              store.deleteMembership(workspaceId, userId).pipe(step("deleteMembership")),
            );
            yield* retryTransientSync(() => deleteMemberOAuthGrants(workspaceId, userId));
            return;
          }

          // A grant older than the membership belongs to an earlier one and must not work again.
          // It goes first, so sending the command again finishes what failed here, while one that
          // was already followed leaves newer grants alone.
          if (
            Option.isSome(newMember) &&
            (yield* store.isBehindVersion(mark).pipe(step("isBehindVersion")))
          ) {
            yield* deleteMemberOAuthGrants(workspaceId, userId);
          }
          yield* follow(
            store,
            mark,
            store
              .upsertMembership({
                email,
                mfaEnabled: existing?.mfaEnabled ?? false,
                name,
                role,
                userId,
                workspaceId,
              })
              .pipe(step("upsertMembership")),
          );
        }),
      );

    const syncNewWorkspaceBilling = (workspaceId: WorkspaceId) =>
      Effect.gen(function* () {
        const state = yield* committed.workspace(workspaceId);
        if (state._tag !== "Active") {
          return;
        }

        const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
        yield* retryTransientSync(() =>
          peal
            .InitializeBilling(
              new InitializeBilling({ billingEnabled: config.billingEnabled, workspaceId }),
              { headers: sysHeaders },
            )
            .pipe(
              Effect.catchTag("BillingAlreadyInitialized", () => Effect.void),
              step("InitializeBilling"),
            ),
        );
        yield* withStore((store) =>
          Effect.gen(function* () {
            // Stripe events own this row once it exists.
            const existing = yield* store
              .getWorkspaceBilling(workspaceId)
              .pipe(step("getWorkspaceBilling"));
            if (existing === null) {
              yield* store
                .upsertWorkspaceBilling({
                  billingEnabled: config.billingEnabled,
                  byoXAppConfigured: false,
                  stripeCustomerId: null,
                  stripeSubscriptionId: null,
                  tier: "free",
                  workspaceId,
                })
                .pipe(step("upsertWorkspaceBilling"));
            }
          }),
        );
      });

    const sendInvitation = (workspaceId: WorkspaceId, invitationId: string) =>
      whenPresent(Option.all([maybeStore, maybeMailer]), ([store, mailer]) =>
        Effect.gen(function* () {
          const state = yield* committed.workspace(workspaceId);
          const invitation = state._tag === "Active" ? state.invitations[invitationId] : undefined;
          if (invitation === undefined) {
            return;
          }

          const mailKey = compositeKey("invite", workspaceId, invitationId, invitation.email);
          const sendInvite = Effect.gen(function* () {
            const allowed = yield* takeUserMail({
              billingEnabled: config.billingEnabled,
              store,
              to: invitation.email,
              userId: input.actorUserId ?? workspaceId,
              workspaceId,
            });
            if (!allowed) {
              return false;
            }

            const workspaceName = state._tag === "Active" ? state.name : workspaceId;
            const inviteUrl = `${appBase}/invite/${encodeURIComponent(invitationId)}?workspace=${encodeURIComponent(workspaceId)}&name=${encodeURIComponent(workspaceName)}`;

            return yield* deliverBestEffortSyncEmail(commandName, {
              step: "workspaceInvitation email failed",
              send: () =>
                mailer
                  .send({
                    email: {
                      inviterName: input.actorEmail ?? "A workspace owner",
                      inviteUrl,
                      kind: "workspaceInvitation",
                      role: invitation.role,
                      workspaceName,
                    },
                    idempotencyKey: mailKey,
                    to: invitation.email,
                  })
                  .pipe(step("workspaceInvitation email")),
            });
          });
          yield* sendMailOnce(store, mailKey, sendInvite);
        }),
      );

    const syncApiKey = (apiKeyId: ApiKeyId) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.apiKey(apiKeyId);
          if (state._tag === "Absent") {
            return;
          }

          yield* follow(
            store,
            {
              allowSameVersion: state._tag === "Revoked",
              key: `ApiKey/${apiKeyId}`,
              version,
              workspaceId: state.workspaceId,
            },
            state._tag === "Revoked"
              ? store.revokeApiKey(state.workspaceId, apiKeyId).pipe(step("revokeApiKey"))
              : store
                  .saveApiKey({
                    createdAtIso: nowIso,
                    id: apiKeyId,
                    lastUsedAtIso: null,
                    name: state.label,
                    prefix: state.prefix,
                    revoked: false,
                    role: "editor",
                    scopes: [...state.scopes],
                    secretHash: Redacted.value(state.digest),
                    userId: state.createdBy,
                    workspaceId: state.workspaceId,
                  })
                  .pipe(step("saveApiKey")),
          );
        }),
      );

    /** Pauses an account the domain resumed without room for it, and says why to the caller. */
    const refuseResume = (
      store: OperationalStoreShape,
      account: { readonly socialAccountId: SocialAccountId; readonly workspaceId: WorkspaceId },
      limit: number,
    ) =>
      Effect.gen(function* () {
        const headers = yield* auth.internalSystemHeaders("domain-sync");
        yield* retryTransientSync(() =>
          peal.PauseSocialAccount(new PauseSocialAccount(account), { headers }).pipe(
            step("PauseSocialAccount"),
            Effect.flatMap(({ version: pausedAt }) =>
              followAccountPause(store, { ...account, paused: true, version: pausedAt }).pipe(
                step("followAccountPause"),
              ),
            ),
          ),
        );

        return yield* new DomainSyncError({
          callerReason: accountLimitReason(limit),
          commandName,
          reason: `Social account "${account.socialAccountId}" is over the plan limit`,
        });
      });

    /**
     * The domain checks a resume against a count read before it decided, so accounts resumed at the
     * same time can all pass there. The store counts them one at a time, and has the last word.
     */
    const syncConnectedAccount = (
      store: OperationalStoreShape,
      vault: TokenVaultShape,
      mark: DomainSyncMark,
      state: Extract<SocialAccountState, { readonly _tag: "Connected" }>,
    ) =>
      Effect.gen(function* () {
        const { socialAccountId, workspaceId } = state;
        const billing = yield* retryTransientSync(() =>
          store.getWorkspaceBilling(workspaceId).pipe(step("getWorkspaceBilling")),
        );
        const limit = workspaceAccountLimit(billing, config.billingEnabled);
        let hasRoom = true;
        const syncPause =
          state.paused === true
            ? store
                .setTokenPaused({ workspaceId, accountRefId: socialAccountId, paused: true })
                .pipe(step("setTokenPaused"))
            : store
                .resumeToken({ workspaceId, accountRefId: socialAccountId, maxAccounts: limit })
                .pipe(
                  step("resumeToken"),
                  Effect.map((resumed) => {
                    hasRoom = resumed;
                  }),
                );
        yield* retryTransientSync(() =>
          follow(
            store,
            mark,
            syncPause.pipe(
              Effect.andThen(
                vault
                  .updateXAnalyticsOptIn({
                    workspaceId,
                    socialAccountId,
                    enabled: state.xAnalyticsOptIn,
                  })
                  .pipe(step("updateXAnalyticsOptIn")),
              ),
            ),
          ),
        );
        if (!hasRoom && limit !== null) {
          return yield* refuseResume(store, { socialAccountId, workspaceId }, limit);
        }
      });

    const syncSocialAccount = (socialAccountId: SocialAccountId) =>
      whenPresent(Option.all([maybeStore, maybeVault]), ([store, vault]) =>
        Effect.gen(function* () {
          const state = yield* committed.socialAccount(socialAccountId);
          if (state._tag === "Absent") {
            return;
          }

          const { workspaceId } = state;
          forgetSocialAccountPollingState(vault, { workspaceId, accountRefId: socialAccountId });
          const mark = {
            // The login only repeats what the domain says, so a resend may finish what failed here.
            allowSameVersion: true,
            key: socialAccountMarkKey(socialAccountId),
            version,
            workspaceId,
          };
          if (state.status !== "disconnected") {
            yield* syncConnectedAccount(store, vault, mark, state);
            return;
          }

          // Read before deleting: revocation needs the token, and must run after the row is gone.
          const maybeCredential = yield* vault
            .getSocialCredential(socialAccountId, { workspaceId })
            .pipe(Effect.option);
          const byoXApp =
            Option.isSome(maybeCredential) && maybeCredential.value.platform === "x"
              ? yield* vault
                  .getByoXAppCredentials(workspaceId)
                  .pipe(Effect.orElseSucceed(() => null))
              : null;
          const deleted = yield* retryTransientSync(() =>
            follow(
              store,
              mark,
              vault.deleteCredential(workspaceId, socialAccountId).pipe(step("deleteCredential")),
            ),
          );
          if (deleted) {
            const linkedinLoginKind =
              state.loginKind === "linkedinPage" || state.loginKind === "linkedinProfile"
                ? state.loginKind
                : null;
            yield* revokeDisconnectedSocialTokenUpstream({
              byoXApp,
              config,
              excludeAccountRefId: socialAccountId,
              loginKind: linkedinLoginKind,
              maybePublicHttp,
              store,
              stored: maybeCredential,
              vault,
              workspaceId,
            });
          }
        }),
      );

    const syncDisconnectedAdAccount = (adAccountId: AdAccountId) =>
      whenPresent(Option.all([maybeStore, maybeVault]), ([store, vault]) =>
        Effect.gen(function* () {
          const state = yield* committed.adAccount(adAccountId);
          if (state._tag === "Absent" || state.status !== "disconnected") {
            return;
          }

          // Read before deleting: revocation needs the token, and must run after the row is gone.
          const maybeCredential = yield* vault
            .getAdCredential(adAccountId, { workspaceId: state.workspaceId })
            .pipe(Effect.option);
          const deleted = yield* retryTransientSync(() =>
            follow(
              store,
              {
                allowSameVersion: true,
                key: `AdAccount/${adAccountId}`,
                version,
                workspaceId: state.workspaceId,
              },
              vault.deleteCredential(state.workspaceId, adAccountId).pipe(step("deleteCredential")),
            ),
          );
          if (!deleted || Option.isNone(maybeCredential) || Option.isNone(maybePublicHttp)) {
            return;
          }

          const { credentials, network, refreshToken } = maybeCredential.value;
          if (network === "tiktok") {
            yield* revokeTikTokAdsTokenIfUnused({
              accessToken: credentials.accessToken,
              config,
              publicHttp: maybePublicHttp.value,
              store,
              vault,
            });
          } else if (network === "google") {
            yield* revokeGoogleOAuthToken({
              publicHttp: maybePublicHttp.value,
              token: refreshToken ?? credentials.accessToken,
            });
          }
        }),
      );

    const syncMediaAsset = (mediaId: MediaAssetId) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.mediaAsset(mediaId);
          if (state._tag === "Absent" || state._tag === "Failed") {
            return;
          }

          const { workspaceId } = state;
          const mark = {
            allowSameVersion: state._tag === "Deleted",
            key: `MediaAsset/${mediaId}`,
            version,
            workspaceId,
          };
          if (state._tag === "Deleted") {
            yield* follow(
              store,
              mark,
              Effect.andThen(
                store.deleteMediaAsset(workspaceId, mediaId).pipe(step("deleteMediaAsset")),
                scheduleMediaDeletion(store, { mediaId, workspaceId }).pipe(
                  step("scheduleMediaDeletion"),
                ),
              ),
            );
            return;
          }

          const existing = yield* store
            .getMediaAsset(workspaceId, mediaId)
            .pipe(step("getMediaAsset"));
          const invalidKey = `Invalid storageKey for workspace "${workspaceId}": key belongs to another workspace, belongs to another media or contains unsafe path segments`;
          if (existing !== null && !isSafeMediaObjectKey(existing.objectKey, workspaceId)) {
            return yield* new DomainSyncError({ commandName, reason: invalidKey });
          }
          // Files registered before keys had to name their media keep the key they already have.
          if (
            existing?.objectKey !== state.storageKey &&
            !isObjectKeyOfMedia(state.storageKey, { workspaceId, mediaAssetId: mediaId })
          ) {
            return yield* new DomainSyncError({
              callerReason: `Peal can't use this storageKey. It must be the objectKey you got when you started the upload, which begins with workspaces/${workspaceId}/. Start a new upload and use the mediaId and objectKey you get.`,
              commandName,
              reason: invalidKey,
            });
          }

          // Posts refer to media by id alone, so an id keeps the file it was first registered with.
          const namesAnotherFile = new DomainSyncError({
            callerReason: `Media "${mediaId}" was deleted or names another file. Start a new upload and use the mediaId and objectKey you get.`,
            commandName,
            reason: `Media "${mediaId}" was deleted or names another file; use a new mediaId`,
          });
          if (existing !== null && existing.objectKey !== state.storageKey) {
            return yield* namesAnotherFile;
          }

          const register = store
            .saveMediaAsset({
              byteSize: state.byteSize,
              contentType: state.contentType,
              createdAtIso: nowIso,
              fileName: state.fileName,
              mediaAssetId: mediaId,
              objectKey: state.storageKey,
              publicUrl: resolveMediaPublicUrl(config, {
                mediaAssetId: mediaId,
                storageKey: state.storageKey,
                workspaceId,
              }),
              workspaceId,
            })
            .pipe(
              step("saveMediaAsset"),
              Effect.flatMap((outcome) =>
                outcome === "saved" ? Effect.void : Effect.fail(namesAnotherFile),
              ),
            );
          // A stored file keeps the size its upload was signed for. The size a caller sends later isn't
          // checked against the file, and publishing sets memory aside by it.
          yield* follow(store, mark, existing === null ? register : Effect.void);
        }),
      );

    const syncRevokedWebhookEndpoint = (endpointId: WebhookEndpointId) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.webhookEndpoint(endpointId);
          if (state._tag !== "Revoked") {
            return;
          }

          yield* follow(
            store,
            {
              allowSameVersion: true,
              key: `WebhookEndpoint/${endpointId}`,
              version,
              workspaceId: state.workspaceId,
            },
            store
              .revokeWebhookEndpoint(state.workspaceId, endpointId)
              .pipe(step("revokeWebhookEndpoint")),
          );
        }),
      );

    const syncRegisteredWebhookEndpoint = (
      endpointId: WebhookEndpointId,
      plaintextSecret: Redacted.Redacted<string>,
    ) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.webhookEndpoint(endpointId);
          if (state._tag === "Absent") {
            return;
          }

          const { workspaceId } = state;
          const mark = {
            allowSameVersion: state._tag === "Revoked",
            key: `WebhookEndpoint/${endpointId}`,
            version,
            workspaceId,
          };
          if (state._tag === "Revoked") {
            yield* follow(
              store,
              mark,
              store
                .revokeWebhookEndpoint(workspaceId, endpointId)
                .pipe(step("revokeWebhookEndpoint")),
            );
            return;
          }

          const secretCiphertext = yield* encryptSecret(
            Redacted.value(config.encryptionKey),
            Redacted.value(plaintextSecret),
          ).pipe(step("encryptSecret"));
          yield* follow(
            store,
            mark,
            store
              .saveWebhookEndpoint({
                createdAtIso: nowIso,
                events: [...state.events],
                id: endpointId,
                revoked: false,
                secretCiphertext,
                url: state.url,
                workspaceId,
              })
              .pipe(step("saveWebhookEndpoint")),
          );
        }),
      );

    const syncReviewLink = (reviewBatchId: ReviewBatchId) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.reviewBatch(reviewBatchId);
          if (state._tag === "Absent") {
            return;
          }

          const { workspaceId } = state;
          const mark = {
            allowSameVersion: state.status === "revoked",
            key: `ReviewBatch/${reviewBatchId}`,
            version,
            workspaceId,
          };
          if (state.status === "revoked") {
            yield* follow(
              store,
              mark,
              store
                .revokeVisitorTokenByResource(workspaceId, "review", reviewBatchId)
                .pipe(step("revokeVisitorTokenByResource")),
            );
            return;
          }

          const metadataJson = yield* Schema.encodeEffect(ReviewVisitorMetadataSchema)({
            postIds: state.postIds,
            title: state.title,
          }).pipe(step("encode ReviewVisitorMetadata"));
          yield* follow(
            store,
            mark,
            // A completed batch keeps its link, for posts that change after their answer.
            store
              .saveVisitorToken({
                expiresAtMs: DateTime.toEpochMillis(state.expiresAt),
                kind: "review",
                metadataJson,
                resourceId: reviewBatchId,
                revoked: false,
                tokenHash: Redacted.value(state.tokenDigest),
                workspaceId,
              })
              .pipe(step("saveVisitorToken")),
          );
        }),
      );

    const syncConnectLink = (connectLinkId: ConnectLinkId) =>
      withStore((store) =>
        Effect.gen(function* () {
          const state = yield* committed.connectLink(connectLinkId);
          if (state._tag === "Absent") {
            return;
          }

          const { workspaceId } = state;
          const mark = {
            allowSameVersion: state._tag === "Revoked",
            key: `ConnectLink/${connectLinkId}`,
            version,
            workspaceId,
          };
          if (state._tag === "Revoked") {
            yield* follow(
              store,
              mark,
              store
                .revokeVisitorTokenByResource(workspaceId, "connect", connectLinkId)
                .pipe(step("revokeVisitorTokenByResource")),
            );
            return;
          }

          const metadataJson = yield* Schema.encodeEffect(ConnectVisitorMetadataSchema)({
            allowedAdNetworks: [...state.allowedAdNetworks],
            allowedPlatforms: [...state.allowedPlatforms],
            label: state.label,
            maxUses: state.maxUses,
          }).pipe(step("encode ConnectVisitorMetadata"));
          yield* follow(
            store,
            mark,
            store
              .saveVisitorToken({
                expiresAtMs: DateTime.toEpochMillis(state.expiresAt),
                kind: "connect",
                metadataJson,
                resourceId: connectLinkId,
                revoked: false,
                tokenHash: Redacted.value(state.tokenDigest),
                workspaceId,
              })
              .pipe(step("saveVisitorToken")),
          );
        }),
      );

    const sendProposalForApproval = (proposalId: AdChangeProposalId) =>
      whenPresent(Option.all([maybeStore, maybeMailer]), ([store, mailer]) =>
        Effect.gen(function* () {
          const state = yield* committed.adChangeProposal(proposalId);
          if (state._tag === "Absent" || state.status !== "pendingApproval") {
            return;
          }

          const { workspaceId } = state;
          const account = yield* committed.adAccount(state.adAccountId);
          const currency =
            account._tag === "Connected" && account.workspaceId === workspaceId
              ? account.currency
              : undefined;
          const owners = yield* retryTransientSync(() =>
            store.listOwnerEmails(workspaceId).pipe(step("listOwnerEmails")),
          );
          const reviewUrl = `${appBase}/${encodeURIComponent(workspaceId)}/ads?proposal=${encodeURIComponent(proposalId)}`;
          const workspace = yield* committed.workspace(workspaceId);
          const workspaceName = workspace._tag === "Active" ? workspace.name : UNNAMED_WORKSPACE;
          yield* Effect.forEach(
            owners,
            (to) => {
              const mailKey = compositeKey("ad-proposal", workspaceId, proposalId, to);
              const sendForApproval = Effect.gen(function* () {
                const allowed = yield* retryTransientSync(() =>
                  takeOwnerMail({
                    billingEnabled: config.billingEnabled,
                    sort: "adApproval",
                    store,
                    to,
                    workspaceId,
                  }).pipe(step("takeOwnerMail")),
                );
                if (!allowed) {
                  return false;
                }

                return yield* deliverBestEffortSyncEmail(commandName, {
                  step: "adChangePendingApproval email failed",
                  send: () =>
                    mailer
                      .send({
                        email: adChangeApprovalEmail({
                          actor: input.actor,
                          currency,
                          proposal: state,
                          reviewUrl,
                          workspaceName,
                        }),
                        idempotencyKey: mailKey,
                        to,
                      })
                      .pipe(step("adChangePendingApproval email")),
                });
              });

              return sendMailOnce(store, mailKey, sendForApproval);
            },
            { concurrency: 4, discard: true },
          );
        }),
      );

    const notifyReviewDecision = (reviewBatchId: ReviewBatchId, postId: PostId) =>
      whenPresent(Option.all([maybeStore, maybeMailer]), ([store, mailer]) =>
        sendReviewDecisionNotification({
          appUrl: appBase,
          billingEnabled: config.billingEnabled,
          committed,
          deliverEmail: (send) =>
            deliverBestEffortSyncEmail(commandName, {
              send,
              step: "reviewDecisionRecorded email failed",
            }),
          mailer,
          mapStepError: step,
          postId,
          retry: retryTransientSync,
          reviewBatchId,
          store,
        }).pipe(
          Effect.timeoutOption("5 seconds"),
          Effect.flatMap((completed) =>
            Option.isNone(completed)
              ? Effect.logWarning(
                  `Review decision notification timed out for ${reviewBatchId}/${postId}`,
                )
              : Effect.void,
          ),
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.gen(function* () {
                yield* Metric.update(
                  Metric.withAttributes(domainSyncErrorsCounter, {
                    command: commandName,
                  }),
                  1,
                );
                yield* Effect.logError(
                  `Best-effort review decision notification failed for ${reviewBatchId}/${postId}: ${String(Cause.squash(cause))}`,
                );
              }),
          ),
        ),
      );

    const decoded = <
      D extends Schema.Decoder<unknown, never>,
      W extends Schema.Decoder<D["Type"], never>,
    >(schemas: {
      readonly decoded: D;
      readonly wire: W;
    }) => decodeCommandInput(commandName, payload, schemas, encoding);

    const syncs = new Map<string, () => Effect.Effect<void, DomainSyncError>>([
      [
        "CreateWorkspace",
        () =>
          Effect.gen(function* () {
            const { ownerId, workspaceId } = yield* decoded(CreateWorkspaceSchemas);
            yield* syncNewWorkspaceBilling(workspaceId);
            yield* syncMember(
              workspaceId,
              ownerId,
              Option.some({ nameOf: (email) => email.split("@")[0] ?? ownerId }),
            );
          }),
      ],
      [
        "InviteMember",
        () =>
          Effect.flatMap(decoded(InviteMemberSchemas), ({ invitationId, workspaceId }) =>
            sendInvitation(workspaceId, invitationId),
          ),
      ],
      [
        "AcceptInvitation",
        () =>
          Effect.flatMap(decoded(AcceptInvitationSchemas), ({ userId, workspaceId }) =>
            syncMember(workspaceId, userId, Option.some({ nameOf: (email) => email })),
          ),
      ],
      [
        "ChangeMemberRole",
        () =>
          Effect.flatMap(decoded(ChangeMemberRoleSchemas), ({ userId, workspaceId }) =>
            syncMember(workspaceId, userId, Option.none()),
          ),
      ],
      [
        "RemoveMember",
        () =>
          Effect.flatMap(decoded(RemoveMemberSchemas), ({ userId, workspaceId }) =>
            syncMember(workspaceId, userId, Option.none()),
          ),
      ],
      [
        "IssueApiKey",
        () => Effect.flatMap(decoded(IssueApiKeySchemas), ({ apiKeyId }) => syncApiKey(apiKeyId)),
      ],
      [
        "RevokeApiKey",
        () => Effect.flatMap(decoded(RevokeApiKeySchemas), ({ apiKeyId }) => syncApiKey(apiKeyId)),
      ],
      [
        "SetXAnalyticsOptIn",
        () =>
          Effect.flatMap(decoded(SetXAnalyticsOptInSchemas), ({ socialAccountId }) =>
            syncSocialAccount(socialAccountId),
          ),
      ],
      [
        "ResumeSocialAccount",
        () =>
          Effect.flatMap(decoded(ResumeSocialAccountSchemas), ({ socialAccountId }) =>
            syncSocialAccount(socialAccountId),
          ),
      ],
      [
        "DisconnectSocialAccount",
        () =>
          Effect.flatMap(decoded(DisconnectSocialAccountSchemas), ({ socialAccountId }) =>
            syncSocialAccount(socialAccountId),
          ),
      ],
      [
        "DisconnectAdAccount",
        () =>
          Effect.flatMap(decoded(DisconnectAdAccountSchemas), ({ adAccountId }) =>
            syncDisconnectedAdAccount(adAccountId),
          ),
      ],
      [
        "ReserveMediaUpload",
        () =>
          Effect.flatMap(decoded(ReserveMediaUploadSchemas), ({ mediaId }) =>
            syncMediaAsset(mediaId),
          ),
      ],
      [
        "MarkMediaReady",
        () =>
          Effect.flatMap(decoded(MarkMediaReadySchemas), ({ mediaId }) => syncMediaAsset(mediaId)),
      ],
      [
        "DeleteMediaAsset",
        () =>
          Effect.flatMap(decoded(DeleteMediaAssetSchemas), ({ mediaId }) =>
            syncMediaAsset(mediaId),
          ),
      ],
      [
        "RegisterWebhookEndpoint",
        () =>
          Effect.flatMap(decoded(RegisterWebhookEndpointSchemas), ({ endpointId, secret }) =>
            syncRegisteredWebhookEndpoint(endpointId, secret),
          ),
      ],
      [
        "RevokeWebhookEndpoint",
        () =>
          Effect.flatMap(decoded(RevokeWebhookEndpointSchemas), ({ endpointId }) =>
            syncRevokedWebhookEndpoint(endpointId),
          ),
      ],
      [
        "CreateReviewBatch",
        () =>
          Effect.flatMap(decoded(CreateReviewBatchSchemas), ({ reviewBatchId }) =>
            syncReviewLink(reviewBatchId),
          ),
      ],
      [
        "RecordReviewDecision",
        () =>
          Effect.flatMap(
            decoded(RecordReviewDecisionSchemas),
            ({ postId, reviewBatchId, tokenDigest }) =>
              tokenDigest === null ? Effect.void : notifyReviewDecision(reviewBatchId, postId),
          ),
      ],
      [
        "RevokeReviewBatch",
        () =>
          Effect.flatMap(decoded(RevokeReviewBatchSchemas), ({ reviewBatchId }) =>
            syncReviewLink(reviewBatchId),
          ),
      ],
      [
        "CreateConnectLink",
        () =>
          Effect.flatMap(decoded(CreateConnectLinkSchemas), ({ connectLinkId }) =>
            syncConnectLink(connectLinkId),
          ),
      ],
      [
        "RevokeConnectLink",
        () =>
          Effect.flatMap(decoded(RevokeConnectLinkSchemas), ({ connectLinkId }) =>
            syncConnectLink(connectLinkId),
          ),
      ],
      [
        "ProposeAdChange",
        () =>
          Effect.flatMap(decoded(ProposeAdChangeSchemas), ({ proposalId }) =>
            sendProposalForApproval(proposalId),
          ),
      ],
    ]);

    yield* syncs.get(commandName)?.() ?? Effect.void;
  });

/**
 * Synchronizes what a successful domain command (wire JSON payload) committed
 * into `OperationalStore`, `TokenVault`, and `Mailer`, retrying transient failures
 * with bounded backoff and failing explicitly with `DomainSyncError` if sync still fails.
 */
export const syncDomainCommandPayload = (input: {
  readonly actorEmail?: string;
  readonly actorUserId?: string;
  readonly commandName: string;
  readonly payload: Schema.Json;
  readonly version: number;
}): Effect.Effect<void, DomainSyncError, DomainSyncRequirements> =>
  syncCommandCore({
    ...(input.actorEmail !== undefined ? { actorEmail: input.actorEmail } : {}),
    ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
    commandName: input.commandName,
    encoding: "wire",
    payload: input.payload,
    version: input.version,
  });

const provideBoundServices = (
  effect: Effect.Effect<void, DomainSyncError, DomainSyncRequirements>,
  binding: DomainSyncRuntimeBinding,
  config: ServerConfigValues,
  peal: PealApiClientService,
  committed: CommittedDomainShape,
): Effect.Effect<void, DomainSyncError, AuthService> => {
  let provided = effect.pipe(
    Effect.provideService(ServerConfig, config),
    Effect.provideService(PealApi.Client, peal),
    Effect.provideService(CommittedDomain, committed),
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
  error: DomainSyncError,
  strictDomainSync: boolean,
  cause?: Schema.Top["Type"],
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Metric.update(
      Metric.withAttributes(domainSyncErrorsCounter, {
        command: error.commandName,
      }),
      1,
    );
    yield* Effect.logError(
      `Domain sync side-effect failed for ${error.commandName}: ${error.reason}`,
      ...(cause !== undefined ? [cause] : []),
    );
    if (!strictDomainSync) {
      return;
    }

    const requestSlot = yield* RequestDomainSyncSlot;
    if (requestSlot !== undefined && requestSlot.error === undefined) {
      requestSlot.error = error;
    } else {
      const syncId = headers[INTERNAL_DOMAIN_SYNC_HEADER];
      if (syncId !== undefined) {
        const mappedSlot = binding.syncSlots.get(syncId);
        if (mappedSlot !== undefined && mappedSlot.error === undefined) {
          mappedSlot.error = error;
        }
      }
    }

    return yield* Effect.die(error);
  });

/**
 * Invoked through the `Session` RPC middleware as soon as a domain command is committed.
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

    const receipt = input.result;
    if (!isCommandReceipt(receipt)) {
      return;
    }

    const binding = sessionSyncBindings.get(input.session);
    if (
      binding === undefined ||
      binding.committed === undefined ||
      binding.config === undefined ||
      binding.peal === undefined
    ) {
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
        actor: input.actor,
        ...(actorEmail !== undefined ? { actorEmail } : {}),
        ...(actorUserId !== undefined ? { actorUserId } : {}),
        commandName: input.commandName,
        encoding: "decoded",
        payload: envelope.value.input,
        version: receipt.version,
      }),
      binding,
      config,
      binding.peal,
      binding.committed,
    );

    yield* syncEffect.pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) {
          return Effect.interrupt;
        }
        const maybeError = Cause.findErrorOption(cause);
        if (Option.isSome(maybeError)) {
          return recordSyncFailure(
            binding,
            input.headers,
            maybeError.value,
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
