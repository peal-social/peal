import {
  AcceptInvitation,
  ChangeMemberRole,
  CreateWorkspace,
  DeleteMediaAsset,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  InitializeBilling,
  InviteMember,
  IssueApiKey,
  PealApi,
  ProposeAdChange,
  RegisterWebhookEndpoint,
  RemoveMember,
  RevokeApiKey,
  RevokeConnectLink,
  RevokeReviewBatch,
  RevokeWebhookEndpoint,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { AuthService } from "../auth/AuthService.ts";
import { encryptSecret, TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";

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
  "DeleteMediaAsset",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "RevokeReviewBatch",
  "RevokeConnectLink",
  "ProposeAdChange",
]);

const CommandEnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({
    input: Schema.Json,
  }),
);

/**
 * Derives a wire-payload `Schema.Struct` directly from a canonical `@peal/domain` `Domain.Command`
 * class (stripping `_tag`), so any domain field rename or schema change is enforced at compile time
 * and can never silently drift in `DomainSync`.
 */
const commandInputSchema = <
  const Fields extends Schema.Struct.Fields & { readonly _tag: Schema.Top },
>(command: {
  readonly fields: Fields;
}) => Schema.toCodecJson(Schema.Struct(Struct.omit(command.fields, ["_tag"])));

const CreateWorkspaceInputSchema = commandInputSchema(CreateWorkspace);
const InviteMemberInputSchema = commandInputSchema(InviteMember);
const AcceptInvitationInputSchema = commandInputSchema(AcceptInvitation);
const ChangeMemberRoleInputSchema = commandInputSchema(ChangeMemberRole);
const RemoveMemberInputSchema = commandInputSchema(RemoveMember);
const IssueApiKeyInputSchema = commandInputSchema(IssueApiKey);
const RevokeApiKeyInputSchema = commandInputSchema(RevokeApiKey);
const SetXAnalyticsOptInInputSchema = commandInputSchema(SetXAnalyticsOptIn);
const DisconnectSocialAccountInputSchema = commandInputSchema(DisconnectSocialAccount);
const DisconnectAdAccountInputSchema = commandInputSchema(DisconnectAdAccount);
const DeleteMediaAssetInputSchema = commandInputSchema(DeleteMediaAsset);
const RegisterWebhookEndpointInputSchema = commandInputSchema(RegisterWebhookEndpoint);
const RevokeWebhookEndpointInputSchema = commandInputSchema(RevokeWebhookEndpoint);
const RevokeReviewBatchInputSchema = commandInputSchema(RevokeReviewBatch);
const RevokeConnectLinkInputSchema = commandInputSchema(RevokeConnectLink);
const ProposeAdChangeInputSchema = commandInputSchema(ProposeAdChange);

const decodeCommandInput = <S extends Schema.Decoder<unknown, never>>(
  commandName: string,
  raw: Schema.Json,
  schema: S,
): Effect.Effect<S["Type"], DomainSyncError> =>
  Schema.decodeEffect(schema)(raw).pipe(
    Effect.mapError(
      (err) =>
        new DomainSyncError({
          commandName,
          reason: `Payload decode failed: ${String(err)}`,
        }),
    ),
  );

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

/**
 * Synchronizes a verified, successful domain command mutation (from `/v1/*`, `/rpc`, or `/api/mcp`)
 * into `OperationalStore`, `TokenVault`, and `Mailer` so Auth memberships, API keys, webhooks,
 * visitor revocations, X analytics opt-in, and transactional emails (`workspaceInvitation`,
 * `adChangePendingApproval`) stay in sync with the domain event store across every transport.
 *
 * Fails explicitly with `DomainSyncError` on schema decode failure or operational side-effect error
 * so callers (e.g., `PealHttpServer` in `strictDomainSync` mode) never swallow dropped syncs silently.
 */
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
  Effect.gen(function* () {
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;

    const payload = input.payload;
    const commandName = input.commandName;
    const nowMs = yield* Clock.currentTimeMillis;
    const appBase = config.appUrl.replace(/\/+$/u, "");

    yield* Match.value(commandName).pipe(
      Match.when("CreateWorkspace", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, CreateWorkspaceInputSchema);

          const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
          yield* peal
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
            );

          yield* whenPresent(maybeStore, (store) =>
            Effect.all(
              [
                store
                  .upsertMembership({
                    email: input.actorEmail ?? `${data.ownerId}@peal.local`,
                    mfaEnabled: false,
                    name: data.name,
                    role: "owner",
                    userId: data.ownerId,
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.mapError(mapSyncError(commandName, "upsertMembership failed"))),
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
              ],
              { concurrency: 2 },
            ),
          );
        }),
      ),
      Match.when("InviteMember", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, InviteMemberInputSchema);
          yield* whenPresent(maybeMailer, (mailer) => {
            const inviteUrl = `${appBase}/invite/${encodeURIComponent(data.invitationId)}?workspace=${encodeURIComponent(data.workspaceId)}`;
            return mailer
              .send({
                email: {
                  inviterName: input.actorEmail ?? input.actorUserId ?? "A workspace owner",
                  inviteUrl,
                  kind: "workspaceInvitation",
                  role: data.role,
                  workspaceName: data.workspaceId,
                },
                idempotencyKey: `invite-${data.workspaceId}-${data.invitationId}-${data.email}`,
                to: data.email,
              })
              .pipe(Effect.mapError(mapSyncError(commandName, "workspaceInvitation email failed")));
          });
        }),
      ),
      Match.when("AcceptInvitation", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, AcceptInvitationInputSchema);
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
              const membersView = yield* peal.WorkspaceMembers.get(
                WorkspaceId.make(data.workspaceId),
                {
                  headers: sysHeaders,
                },
              ).pipe(Effect.mapError(mapSyncError(commandName, "WorkspaceMembers.get failed")));
              const memberRole = membersView?.members[data.userId];
              if (memberRole === undefined) {
                return yield* new DomainSyncError({
                  commandName,
                  reason: `User "${data.userId}" missing from WorkspaceMembers view for workspace "${data.workspaceId}"`,
                });
              }
              const memberEmail = input.actorEmail ?? data.email;
              yield* store
                .upsertMembership({
                  email: memberEmail,
                  mfaEnabled: false,
                  name: memberEmail,
                  role: memberRole,
                  userId: data.userId,
                  workspaceId: data.workspaceId,
                })
                .pipe(Effect.mapError(mapSyncError(commandName, "upsertMembership failed")));
            }),
          );
        }),
      ),
      Match.when("ChangeMemberRole", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, ChangeMemberRoleInputSchema);
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const existing = yield* store
                .getMembership(data.workspaceId, data.userId)
                .pipe(Effect.mapError(mapSyncError(commandName, "getMembership failed")));
              if (existing === null) {
                yield* Effect.logWarning(
                  `DomainSync ChangeMemberRole skipped role sync: membership not found for workspace "${data.workspaceId}" and user "${data.userId}"`,
                );
                return;
              }
              yield* store
                .upsertMembership({
                  email: existing.email,
                  mfaEnabled: existing.mfaEnabled,
                  name: existing.name,
                  role: data.role,
                  userId: data.userId,
                  workspaceId: data.workspaceId,
                })
                .pipe(Effect.mapError(mapSyncError(commandName, "upsertMembership failed")));
            }),
          );
        }),
      ),
      Match.when("RemoveMember", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, RemoveMemberInputSchema);
          yield* whenPresent(maybeStore, (store) =>
            store
              .deleteMembership(data.workspaceId, data.userId)
              .pipe(Effect.mapError(mapSyncError(commandName, "deleteMembership failed"))),
          );
        }),
      ),
      Match.when("IssueApiKey", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, IssueApiKeyInputSchema);
          yield* whenPresent(maybeStore, (store) =>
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
          );
        }),
      ),
      Match.when("RevokeApiKey", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, RevokeApiKeyInputSchema);
          yield* whenPresent(maybeStore, (store) =>
            store
              .revokeApiKey(data.apiKeyId)
              .pipe(Effect.mapError(mapSyncError(commandName, "revokeApiKey failed"))),
          );
        }),
      ),
      Match.when("SetXAnalyticsOptIn", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            SetXAnalyticsOptInInputSchema,
          );
          yield* whenPresent(maybeVault, (vault) =>
            vault
              .updateXAnalyticsOptIn(data.workspaceId, data.socialAccountId, data.enabled)
              .pipe(Effect.mapError(mapSyncError(commandName, "updateXAnalyticsOptIn failed"))),
          );
        }),
      ),
      Match.when("DisconnectSocialAccount", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            DisconnectSocialAccountInputSchema,
          );
          yield* whenPresent(maybeVault, (vault) =>
            vault
              .deleteCredential(data.workspaceId, data.socialAccountId)
              .pipe(Effect.mapError(mapSyncError(commandName, "deleteCredential failed"))),
          );
        }),
      ),
      Match.when("DisconnectAdAccount", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            DisconnectAdAccountInputSchema,
          );
          yield* whenPresent(maybeVault, (vault) =>
            vault
              .deleteCredential(data.workspaceId, data.adAccountId)
              .pipe(Effect.mapError(mapSyncError(commandName, "deleteCredential failed"))),
          );
        }),
      ),
      Match.when("RegisterWebhookEndpoint", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RegisterWebhookEndpointInputSchema,
          );
          yield* whenPresent(maybeStore, (store) =>
            Effect.gen(function* () {
              const encrypted = yield* encryptSecret(
                Redacted.value(config.encryptionKey),
                Redacted.value(data.secret),
              ).pipe(Effect.mapError(mapSyncError(commandName, "encryptSecret failed")));
              yield* store
                .saveWebhookEndpoint({
                  createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
                  events: [...data.events],
                  id: data.endpointId,
                  revoked: false,
                  secretCiphertext: encrypted,
                  url: data.url,
                  workspaceId: data.workspaceId,
                })
                .pipe(Effect.mapError(mapSyncError(commandName, "saveWebhookEndpoint failed")));
            }),
          );
        }),
      ),
      Match.when("RevokeWebhookEndpoint", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeWebhookEndpointInputSchema,
          );
          yield* whenPresent(maybeStore, (store) =>
            store
              .revokeWebhookEndpoint(data.workspaceId, data.endpointId)
              .pipe(Effect.mapError(mapSyncError(commandName, "revokeWebhookEndpoint failed"))),
          );
        }),
      ),
      Match.when("RevokeReviewBatch", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeReviewBatchInputSchema,
          );
          yield* whenPresent(maybeStore, (store) =>
            store
              .revokeVisitorTokenByResource(data.workspaceId, "review", data.reviewBatchId)
              .pipe(
                Effect.mapError(mapSyncError(commandName, "revokeVisitorTokenByResource failed")),
              ),
          );
        }),
      ),
      Match.when("RevokeConnectLink", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(
            commandName,
            payload,
            RevokeConnectLinkInputSchema,
          );
          yield* whenPresent(maybeStore, (store) =>
            store
              .revokeVisitorTokenByResource(data.workspaceId, "connect", data.connectLinkId)
              .pipe(
                Effect.mapError(mapSyncError(commandName, "revokeVisitorTokenByResource failed")),
              ),
          );
        }),
      ),
      Match.when("ProposeAdChange", () =>
        Effect.gen(function* () {
          const data = yield* decodeCommandInput(commandName, payload, ProposeAdChangeInputSchema);
          yield* whenPresent(Option.all([maybeStore, maybeMailer]), ([store, mailer]) =>
            Effect.gen(function* () {
              const owners = yield* store
                .listOwnerEmails(data.workspaceId)
                .pipe(Effect.mapError(mapSyncError(commandName, "listOwnerEmails failed")));
              const reviewUrl = `${appBase}/${encodeURIComponent(data.workspaceId)}/ads?proposal=${encodeURIComponent(data.proposalId)}`;
              yield* Effect.forEach(
                owners,
                (to) =>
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
                      idempotencyKey: `ad-proposal-${data.proposalId}-${to}`,
                      to,
                    })
                    .pipe(
                      Effect.mapError(
                        mapSyncError(commandName, "adChangePendingApproval email failed"),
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
            input.payload,
            DeleteMediaAssetInputSchema,
          );
          yield* whenPresent(maybeStore, (store) =>
            store
              .deleteMediaAsset(data.workspaceId, data.mediaId)
              .pipe(Effect.mapError(mapSyncError(commandName, "deleteMediaAsset failed"))),
          );
        }),
      ),
      Match.orElse(() => Effect.void),
    );
  });

export const syncDomainCommandSideEffects = (input: {
  readonly actorEmail?: string;
  readonly actorUserId?: string;
  readonly commandName: string;
  readonly rawBodyText: string;
}): Effect.Effect<
  void,
  DomainSyncError,
  ServerConfig | AuthService | typeof PealApi.Client.Identifier
> =>
  Effect.gen(function* () {
    const envelope = yield* Schema.decodeEffect(CommandEnvelopeSchema)(input.rawBodyText).pipe(
      Effect.mapError(
        (err) =>
          new DomainSyncError({
            commandName: input.commandName,
            reason: `Command envelope decode failed: ${String(err)}`,
          }),
      ),
    );

    yield* syncDomainCommandPayload({
      ...(input.actorEmail !== undefined ? { actorEmail: input.actorEmail } : {}),
      ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
      commandName: input.commandName,
      payload: envelope.input,
    });
  });

const RpcRequestLineSchema = Schema.fromJsonString(
  Schema.TaggedStruct("Request", {
    id: Schema.Union([Schema.String, Schema.Finite]),
    payload: Schema.Struct({
      input: Schema.Json,
    }),
    tag: Schema.String,
  }),
);

const RpcExitLineSchema = Schema.fromJsonString(
  Schema.TaggedStruct("Exit", {
    exit: Schema.Struct({
      _tag: Schema.String,
    }),
    requestId: Schema.Union([Schema.String, Schema.Finite]),
  }),
);

const McpToolCallRequestSchema = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.Literal("tools/call"),
    params: Schema.Struct({
      arguments: Schema.Struct({
        input: Schema.Json,
      }),
      name: Schema.String,
    }),
  }),
);

const McpToolCallResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.optionalKey(Schema.Boolean),
    }),
  }),
);

export interface SyncedDomainCommandCall {
  readonly commandName: string;
  readonly payload: Schema.Json;
}

const SYNCED_COMMAND_PRECHECK_RE = new RegExp(
  `"(?:${[...SYNCED_DOMAIN_COMMANDS].join("|")})"`,
  "u",
);

/**
 * Extracts Effect RPC command requests from an NDJSON `POST /rpc` body keyed by request ID,
 * selecting ONLY commands in `SYNCED_DOMAIN_COMMANDS` (never `*.watch`, `*.events`, or views).
 */
export const parseRpcSyncedCommands = (
  rawBodyText: string,
): Map<string, SyncedDomainCommandCall> => {
  const matched = new Map<string, SyncedDomainCommandCall>();
  if (!SYNCED_COMMAND_PRECHECK_RE.test(rawBodyText)) {
    return matched;
  }

  for (const rawLine of rawBodyText.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || !SYNCED_COMMAND_PRECHECK_RE.test(line)) continue;
    const decoded = Schema.decodeOption(RpcRequestLineSchema)(line);
    if (Option.isNone(decoded)) continue;
    const req = decoded.value;
    if (!SYNCED_DOMAIN_COMMANDS.has(req.tag)) continue;
    matched.set(String(req.id), { commandName: req.tag, payload: req.payload.input });
  }
  return matched;
};

/**
 * Extracts RPC request IDs whose NDJSON `Exit` frame reports `_tag: "Success"`.
 */
export const extractSuccessfulRpcExitIds = (ndjsonText: string): readonly string[] => {
  const ids: string[] = [];
  for (const rawLine of ndjsonText.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const decoded = Schema.decodeOption(RpcExitLineSchema)(line);
    if (Option.isNone(decoded)) continue;
    if (decoded.value.exit._tag === "Success") {
      ids.push(String(decoded.value.requestId));
    }
  }
  return ids;
};

const MCP_SEND_TOOL_PATTERN = /^Peal_([A-Za-z0-9]+)_send$/u;

const MCP_SYNCED_PRECHECK_RE = new RegExp(
  `Peal_(?:${[...SYNCED_DOMAIN_COMMANDS].join("|")})_send`,
  "u",
);

/**
 * Extracts a synced command call from a JSON-RPC `tools/call` body on `POST /api/mcp`.
 */
export const parseMcpSyncedCommand = (rawBodyText: string): SyncedDomainCommandCall | null => {
  if (!MCP_SYNCED_PRECHECK_RE.test(rawBodyText)) {
    return null;
  }

  const decoded = Schema.decodeOption(McpToolCallRequestSchema)(rawBodyText);
  if (Option.isNone(decoded)) return null;
  const match = MCP_SEND_TOOL_PATTERN.exec(decoded.value.params.name);
  const commandName = match?.[1];
  if (commandName === undefined || !SYNCED_DOMAIN_COMMANDS.has(commandName)) {
    return null;
  }
  return { commandName, payload: decoded.value.params.arguments.input };
};

/**
 * Returns `true` iff a JSON or SSE `POST /api/mcp` response body contains a non-error `result`.
 */
export const isSuccessfulMcpResponse = (responseText: string): boolean => {
  const trimmed = responseText.trim();
  if (trimmed.length === 0) return false;

  const direct = Schema.decodeOption(McpToolCallResponseSchema)(trimmed);
  if (Option.isSome(direct)) {
    return direct.value.result.isError !== true;
  }

  for (const rawLine of trimmed.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const dataPayload = line.slice("data:".length).trim();
    const parsed = Schema.decodeOption(McpToolCallResponseSchema)(dataPayload);
    if (Option.isSome(parsed) && parsed.value.result.isError !== true) {
      return true;
    }
  }

  return false;
};
