import { InitializeBilling, PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { encryptSecret, TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";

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

const CreateWorkspaceInputSchema = Schema.Struct({
  name: Schema.String,
  ownerId: Schema.String,
  workspaceId: Schema.String,
});

const InviteMemberInputSchema = Schema.Struct({
  email: Schema.String,
  invitationId: Schema.String,
  role: WorkspaceRole,
  workspaceId: Schema.String,
});

const AcceptInvitationInputSchema = Schema.Struct({
  email: Schema.String,
  invitationId: Schema.String,
  userId: Schema.String,
  workspaceId: Schema.String,
});

const ChangeMemberRoleInputSchema = Schema.Struct({
  role: WorkspaceRole,
  userId: Schema.String,
  workspaceId: Schema.String,
});

const RemoveMemberInputSchema = Schema.Struct({
  userId: Schema.String,
  workspaceId: Schema.String,
});

const IssueApiKeyInputSchema = Schema.Struct({
  apiKeyId: Schema.String,
  digest: Schema.String,
  label: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(ApiScope),
  workspaceId: Schema.String,
});

const RevokeApiKeyInputSchema = Schema.Struct({
  apiKeyId: Schema.String,
  workspaceId: Schema.String,
});

const SetXAnalyticsOptInInputSchema = Schema.Struct({
  enabled: Schema.Boolean,
  socialAccountId: Schema.String,
  workspaceId: Schema.String,
});

const DisconnectSocialAccountInputSchema = Schema.Struct({
  socialAccountId: Schema.String,
  workspaceId: Schema.String,
});

const DisconnectAdAccountInputSchema = Schema.Struct({
  adAccountId: Schema.String,
  workspaceId: Schema.String,
});

const RegisterWebhookEndpointInputSchema = Schema.Struct({
  endpointId: Schema.String,
  events: Schema.Array(Schema.String),
  secret: Schema.String,
  url: Schema.String,
  workspaceId: Schema.String,
});

const RevokeWebhookEndpointInputSchema = Schema.Struct({
  endpointId: Schema.String,
  workspaceId: Schema.String,
});

const RevokeReviewBatchInputSchema = Schema.Struct({
  reviewBatchId: Schema.String,
  workspaceId: Schema.String,
});

const RevokeConnectLinkInputSchema = Schema.Struct({
  connectLinkId: Schema.String,
  workspaceId: Schema.String,
});

const ProposeAdChangeInputSchema = Schema.Struct({
  adAccountId: Schema.String,
  currentValue: Schema.String,
  field: Schema.String,
  network: Schema.Literals(["meta", "google"]),
  proposalId: Schema.String,
  proposedValue: Schema.String,
  rationale: Schema.String,
  workspaceId: Schema.String,
});

const decodeInput = <S extends Schema.Decoder<unknown, never>>(
  raw: Schema.Json,
  schema: S,
): Option.Option<S["Type"]> => Schema.decodeOption(schema)(raw);

/**
 * Synchronizes a verified, successful domain command mutation (from `/v1/*`, `/rpc`, or `/api/mcp`)
 * into `OperationalStore`, `TokenVault`, and `Mailer` so Auth memberships, API keys, webhooks,
 * visitor revocations, X analytics opt-in, and transactional emails (`workspaceInvitation`,
 * `adChangePendingApproval`) stay in sync with the domain event store across every transport.
 */
export const syncDomainCommandPayload = (input: {
  readonly actorEmail?: string;
  readonly actorUserId?: string;
  readonly commandName: string;
  readonly payload: Schema.Json;
}): Effect.Effect<void, never, ServerConfig | AuthService | typeof PealApi.Client.Identifier> =>
  Effect.gen(function* () {
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;

    const payload = input.payload;
    const nowMs = yield* Clock.currentTimeMillis;
    const appBase = config.appUrl.replace(/\/+$/u, "");

    yield* Match.value(input.commandName).pipe(
      Match.when("CreateWorkspace", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, CreateWorkspaceInputSchema);
          if (Option.isNone(parsed)) return;
          const data = parsed.value;

          const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
          yield* peal
            .InitializeBilling(
              new InitializeBilling({
                billingEnabled: config.billingEnabled,
                workspaceId: WorkspaceId.make(data.workspaceId),
              }),
              { headers: sysHeaders },
            )
            .pipe(Effect.ignore);

          if (Option.isSome(maybeStore)) {
            yield* Effect.all(
              [
                maybeStore.value
                  .upsertMembership({
                    email: input.actorEmail ?? `${data.ownerId}@peal.local`,
                    mfaEnabled: false,
                    name: data.name,
                    role: "owner",
                    userId: data.ownerId,
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.ignore),
                maybeStore.value
                  .upsertWorkspaceBilling({
                    billingEnabled: config.billingEnabled,
                    byoXAppConfigured: false,
                    stripeCustomerId: null,
                    stripeSubscriptionId: null,
                    tier: "free",
                    workspaceId: data.workspaceId,
                  })
                  .pipe(Effect.ignore),
              ],
              { concurrency: 2 },
            );
          }
        }),
      ),
      Match.when("InviteMember", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, InviteMemberInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeMailer)) return;
          const data = parsed.value;
          const inviteUrl = `${appBase}/invite/${encodeURIComponent(data.invitationId)}?workspace=${encodeURIComponent(data.workspaceId)}`;
          yield* maybeMailer.value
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
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("AcceptInvitation", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, AcceptInvitationInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          const data = parsed.value;
          const sysHeaders = yield* auth.internalSystemHeaders("domain-sync");
          const membersResult = yield* peal.WorkspaceMembers.get(
            WorkspaceId.make(data.workspaceId),
            {
              headers: sysHeaders,
            },
          ).pipe(Effect.result);
          if (Result.isFailure(membersResult)) {
            yield* Effect.logError(
              `DomainSync AcceptInvitation failed to load WorkspaceMembers for workspace "${data.workspaceId}" and user "${data.userId}": ${String(membersResult.failure)}`,
            );
            return;
          }
          const memberRole = membersResult.success?.members[data.userId];
          if (memberRole === undefined) {
            yield* Effect.logWarning(
              `DomainSync AcceptInvitation skipped membership sync: user "${data.userId}" missing from WorkspaceMembers view for workspace "${data.workspaceId}"`,
            );
            return;
          }
          yield* maybeStore.value
            .upsertMembership({
              email: input.actorEmail ?? data.email,
              mfaEnabled: false,
              name: input.actorEmail ?? data.email,
              role: memberRole,
              userId: data.userId,
              workspaceId: data.workspaceId,
            })
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("ChangeMemberRole", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, ChangeMemberRoleInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          const data = parsed.value;
          const existingResult = yield* maybeStore.value
            .getMembership(data.workspaceId, data.userId)
            .pipe(Effect.result);
          if (Result.isFailure(existingResult)) {
            yield* Effect.logError(
              `DomainSync ChangeMemberRole failed to load membership for workspace "${data.workspaceId}" and user "${data.userId}": ${String(existingResult.failure)}`,
            );
            return;
          }
          const existing = existingResult.success;
          if (existing === null) {
            yield* Effect.logWarning(
              `DomainSync ChangeMemberRole skipped role sync: membership not found for workspace "${data.workspaceId}" and user "${data.userId}"`,
            );
            return;
          }
          yield* maybeStore.value
            .upsertMembership({
              email: existing.email,
              mfaEnabled: existing.mfaEnabled,
              name: existing.name,
              role: data.role,
              userId: data.userId,
              workspaceId: data.workspaceId,
            })
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("RemoveMember", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, RemoveMemberInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          yield* maybeStore.value
            .deleteMembership(parsed.value.workspaceId, parsed.value.userId)
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("IssueApiKey", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, IssueApiKeyInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          const data = parsed.value;
          yield* maybeStore.value
            .saveApiKey({
              createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              id: data.apiKeyId,
              lastUsedAtIso: null,
              name: data.label,
              prefix: data.prefix,
              revoked: false,
              role: "editor",
              scopes: [...data.scopes],
              secretHash: data.digest,
              userId: input.actorUserId ?? `key_owner_${data.workspaceId}`,
              workspaceId: data.workspaceId,
            })
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("RevokeApiKey", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, RevokeApiKeyInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          yield* maybeStore.value.revokeApiKey(parsed.value.apiKeyId).pipe(Effect.ignore);
        }),
      ),
      Match.when("SetXAnalyticsOptIn", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, SetXAnalyticsOptInInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeVault)) return;
          yield* maybeVault.value
            .updateXAnalyticsOptIn(
              parsed.value.workspaceId,
              parsed.value.socialAccountId,
              parsed.value.enabled,
            )
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("DisconnectSocialAccount", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, DisconnectSocialAccountInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeVault)) return;
          yield* maybeVault.value
            .deleteCredential(parsed.value.socialAccountId)
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("DisconnectAdAccount", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, DisconnectAdAccountInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeVault)) return;
          yield* maybeVault.value.deleteCredential(parsed.value.adAccountId).pipe(Effect.ignore);
        }),
      ),
      Match.when("RegisterWebhookEndpoint", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, RegisterWebhookEndpointInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          const data = parsed.value;
          const encryptedResult = yield* encryptSecret(
            Redacted.value(config.encryptionKey),
            data.secret,
          ).pipe(Effect.result);
          if (Result.isFailure(encryptedResult)) {
            yield* Effect.logError(
              `DomainSync RegisterWebhookEndpoint aborted for endpoint "${data.endpointId}" in workspace "${data.workspaceId}": failed to encrypt webhook secret (${String(encryptedResult.failure)})`,
            );
            return;
          }
          yield* maybeStore.value
            .saveWebhookEndpoint({
              createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              events: [...data.events],
              id: data.endpointId,
              revoked: false,
              secretCiphertext: encryptedResult.success,
              url: data.url,
              workspaceId: data.workspaceId,
            })
            .pipe(
              Effect.tapError((err) =>
                Effect.logError(
                  `DomainSync RegisterWebhookEndpoint failed to persist endpoint "${data.endpointId}" in workspace "${data.workspaceId}": ${err.reason}`,
                ),
              ),
              Effect.ignore,
            );
        }),
      ),
      Match.when("RevokeWebhookEndpoint", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, RevokeWebhookEndpointInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          yield* maybeStore.value
            .revokeWebhookEndpoint(parsed.value.workspaceId, parsed.value.endpointId)
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("RevokeReviewBatch", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, RevokeReviewBatchInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          yield* maybeStore.value
            .revokeVisitorTokenByResource(
              parsed.value.workspaceId,
              "review",
              parsed.value.reviewBatchId,
            )
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("RevokeConnectLink", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, RevokeConnectLinkInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore)) return;
          yield* maybeStore.value
            .revokeVisitorTokenByResource(
              parsed.value.workspaceId,
              "connect",
              parsed.value.connectLinkId,
            )
            .pipe(Effect.ignore);
        }),
      ),
      Match.when("ProposeAdChange", () =>
        Effect.gen(function* () {
          const parsed = decodeInput(payload, ProposeAdChangeInputSchema);
          if (Option.isNone(parsed) || Option.isNone(maybeStore) || Option.isNone(maybeMailer)) {
            return;
          }
          const data = parsed.value;
          const owners = yield* maybeStore.value
            .listOwnerEmails(data.workspaceId)
            .pipe(Effect.orElseSucceed(() => [] as readonly string[]));
          const reviewUrl = `${appBase}/${encodeURIComponent(data.workspaceId)}/ads?proposal=${encodeURIComponent(data.proposalId)}`;
          yield* Effect.forEach(
            owners,
            (to) =>
              maybeMailer.value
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
                .pipe(Effect.ignore),
            { concurrency: 4 },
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
}): Effect.Effect<void, never, ServerConfig | AuthService | typeof PealApi.Client.Identifier> =>
  Effect.gen(function* () {
    const envelope = yield* Schema.decodeEffect(CommandEnvelopeSchema)(input.rawBodyText).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (envelope === null) {
      return;
    }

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
