import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { ConversationId } from "peal-domain-agent/Conversation/Conversation.id";
import { UploadTarget } from "peal-domain-media/Asset/Target.query";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { t } from "#lib/i18n";
import { webAddress } from "#lib/platforms";
import { DenialTagSchema, type DenialTag } from "#sync/refusals";

const encodeJsonBody = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const readJsonSafe = (response: Response): Effect.Effect<unknown> =>
  Effect.tryPromise({
    try: () => response.json(),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));

const RefusalSchema = Schema.Struct({
  _tag: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});
type RefusalPayload = typeof RefusalSchema.Type;
const decodeRefusal = Schema.decodeUnknownOption(RefusalSchema);

interface ParsedRefusal {
  readonly tag: string | null;
  readonly denial: DenialTag | null;
}

const refusalTagOf = (status: number, decoded: RefusalPayload | null): ParsedRefusal => {
  const tag = decoded?._tag ?? decoded?.code ?? null;
  const reason = decoded?.reason ?? null;
  if (tag === "Unauthorized" || tag === "Unauthenticated" || status === 401) {
    return { tag: tag ?? "Unauthorized", denial: "Unauthorized" };
  }
  if (tag === "WorkspaceNotFound") {
    return { tag, denial: "WorkspaceNotFound" };
  }
  if (tag === "SecondStepRequired" || (tag === "Forbidden" && reason === "secondStepRequired")) {
    return { tag: "SecondStepRequired", denial: "SecondStepRequired" };
  }
  return { tag, denial: null };
};

const transcriptErrorMessage = (tag: string | null): string => {
  if (tag === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (tag === "MissingPermission") {
    return t("agent.error.permission");
  }
  return t("agent.error.transcript");
};

const createApiKeyErrorMessage = (tag: string | null): string => {
  if (tag === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (tag === "MissingPermission" || tag === "PermissionNotGrantable") {
    return t("settings.error.permission");
  }
  if (tag === "InvalidExpiry") {
    return t("settings.keys.invalidExpiry");
  }
  return t("settings.keys.errorCreate");
};

const createWebhookErrorMessage = (tag: string | null): string => {
  if (tag === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (tag === "InvalidUrl" || tag === "UrlNotDeliverable") {
    return t("settings.webhooks.invalidUrl");
  }
  if (tag === "TooManyEndpoints") {
    return t("settings.webhooks.tooMany");
  }
  if (tag === "MissingPermission" || tag === "Forbidden") {
    return t("settings.error.permission");
  }
  return t("settings.webhooks.errorCreate");
};

const memberDirectoryErrorMessage = (tag: string | null): string => {
  if (tag === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (tag === "MissingPermission") {
    return t("settings.error.permission");
  }
  return t("settings.members.errorLoad");
};

// Ephemeral in-memory browser file registry so `File` objects never enter
// serializable Effect UI models or command schemas. Always cleared on completion or cancel.
const pendingUploadFiles = new Map<string, File>();

export const registerPendingUploadFile = (handle: string, file: File): void => {
  pendingUploadFiles.set(handle, file);
};

export const releasePendingUploadFile = (handle: string | null): void => {
  if (handle !== null) {
    pendingUploadFiles.delete(handle);
  }
};

export const hasPendingUploadFile = (handle: string): boolean => pendingUploadFiles.has(handle);

export const getPendingUploadFile = (handle: string): File | undefined =>
  pendingUploadFiles.get(handle);

export const TranscriptMessageSchema = Schema.Union([
  Schema.Struct({
    role: Schema.Literal("person"),
    seq: Schema.Int,
  }),
  Schema.Struct({
    role: Schema.Literal("agent"),
    text: Schema.String,
    seq: Schema.Int,
  }),
]);
export type TranscriptMessage = typeof TranscriptMessageSchema.Type;

const TranscriptPayloadSchema = Schema.Struct({
  status: Schema.Literals(["idle", "working"]),
  messages: Schema.Array(TranscriptMessageSchema),
  next: Schema.optionalKey(Schema.Int),
});

export const FetchAgentTranscriptResultSchema = Schema.Union([
  Schema.TaggedStruct("Loaded", {
    status: Schema.Literals(["idle", "working"]),
    messages: Schema.Array(TranscriptMessageSchema),
    next: Schema.NullOr(Schema.Int),
  }),
  Schema.TaggedStruct("NothingWritten", {}),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);

export class FetchAgentTranscriptCommand extends Command.Service<FetchAgentTranscriptCommand>()(
  "peal/rest/FetchAgentTranscript",
  {
    args: {
      workspaceId: WorkspaceId,
      conversationId: ConversationId,
      after: Schema.NullOr(Schema.Int),
    },
    success: FetchAgentTranscriptResultSchema,
  },
) {}

export const UploadSignedTargetResultSchema = Schema.Union([
  Schema.TaggedStruct("Uploaded", {}),
  Schema.TaggedStruct("Error", { message: Schema.String }),
]);

export class UploadSignedTargetCommand extends Command.Service<UploadSignedTargetCommand>()(
  "peal/rest/UploadSignedTarget",
  {
    args: {
      uploadHandle: Schema.String,
      target: UploadTarget,
    },
    success: UploadSignedTargetResultSchema,
  },
) {}

const CreatedKeyPayloadSchema = Schema.Struct({
  keyId: Schema.String,
  start: Schema.String,
  key: Schema.String,
});

export const CreateApiKeyResultSchema = Schema.Union([
  Schema.TaggedStruct("Created", {
    keyId: Schema.String,
    start: Schema.String,
    secret: Schema.Redacted(Schema.String),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);

export class CreateApiKeyCommand extends Command.Service<CreateApiKeyCommand>()(
  "peal/rest/CreateApiKey",
  {
    args: {
      workspaceId: WorkspaceId,
      name: Schema.String,
      permissions: Schema.Array(Schema.String),
      expiresAt: Schema.NullOr(Schema.String),
    },
    success: CreateApiKeyResultSchema,
  },
) {}

const RevealedKeyPayloadSchema = Schema.Struct({
  key: Schema.NonEmptyString,
});

export const RevealApiKeySecretResultSchema = Schema.Union([
  Schema.TaggedStruct("Revealed", {
    secret: Schema.Redacted(Schema.String),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);

export class RevealApiKeySecretCommand extends Command.Service<RevealApiKeySecretCommand>()(
  "peal/rest/RevealApiKeySecret",
  {
    args: {
      workspaceId: WorkspaceId,
      keyId: Schema.String,
    },
    success: RevealApiKeySecretResultSchema,
  },
) {}

const CreatedWebhookPayloadSchema = Schema.Struct({
  endpoint: Schema.Struct({
    endpointId: Schema.String,
  }),
  secret: Schema.String,
});

export const CreateWebhookEndpointResultSchema = Schema.Union([
  Schema.TaggedStruct("Created", {
    endpointId: Schema.String,
    secret: Schema.Redacted(Schema.String),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);

export class CreateWebhookEndpointCommand extends Command.Service<CreateWebhookEndpointCommand>()(
  "peal/rest/CreateWebhookEndpoint",
  {
    args: {
      workspaceId: WorkspaceId,
      url: Schema.String,
      description: Schema.String,
      eventTypes: Schema.Array(SubscribableType),
      enabled: Schema.Boolean,
    },
    success: CreateWebhookEndpointResultSchema,
  },
) {}

export const DirectoryMemberSchema = Schema.Struct({
  userId: Schema.String,
  role: Schema.String,
  name: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  twoFactor: Schema.Boolean,
});
export type DirectoryMember = typeof DirectoryMemberSchema.Type;

const DirectoryPayloadSchema = Schema.Struct({
  items: Schema.Array(DirectoryMemberSchema),
});

export const FetchMemberDirectoryResultSchema = Schema.Union([
  Schema.TaggedStruct("Loaded", {
    items: Schema.Array(DirectoryMemberSchema),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  }),
]);

export class FetchMemberDirectoryCommand extends Command.Service<FetchMemberDirectoryCommand>()(
  "peal/rest/FetchMemberDirectory",
  {
    args: {
      workspaceId: WorkspaceId,
    },
    success: FetchMemberDirectoryResultSchema,
  },
) {}

export interface WorkspaceRestCommandsOptions {
  readonly fetchImpl?: typeof fetch | undefined;
}

export const makeWorkspaceRestCommandsLayer = (options?: WorkspaceRestCommandsOptions) => {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

  return Layer.mergeAll(
    FetchAgentTranscriptCommand.toLayer(({ workspaceId, conversationId, after }) =>
      Effect.gen(function* () {
        const suffix = after === null ? "" : `?after=${encodeURIComponent(String(after))}`;
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchFn(
              `/api/agent/conversations/${encodeURIComponent(conversationId)}/transcript${suffix}`,
              {
                method: "GET",
                credentials: "include",
                headers: {
                  accept: "application/json",
                  [workspaceHeader]: workspaceId,
                },
              },
            ),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);

        const refusal = refusalTagOf(response.status, Option.getOrNull(decodeRefusal(body)));
        if (response.status === 404 && refusal.tag === "NothingWritten") {
          return { _tag: "NothingWritten" as const };
        }
        if (!response.ok) {
          return {
            _tag: "Error" as const,
            message: transcriptErrorMessage(refusal.tag),
            denial: refusal.denial,
          };
        }
        const decoded = Schema.decodeUnknownOption(TranscriptPayloadSchema)(body);
        if (Option.isNone(decoded)) {
          return { _tag: "Error" as const, message: t("agent.error.transcript"), denial: null };
        }
        return {
          _tag: "Loaded" as const,
          status: decoded.value.status,
          messages: decoded.value.messages,
          next: decoded.value.next ?? null,
        };
      }),
    ),
    UploadSignedTargetCommand.toLayer(({ uploadHandle, target }) =>
      Effect.gen(function* () {
        const file = pendingUploadFiles.get(uploadHandle);
        if (file === undefined) {
          return { _tag: "Error" as const, message: t("media.upload.missingFile") };
        }
        const putSlice = (
          url: string,
          method: string,
          headers: Readonly<Record<string, string>>,
          body: Blob,
        ) =>
          Effect.gen(function* () {
            if (webAddress(url) === null) {
              return false;
            }
            const response = yield* Effect.tryPromise({
              try: () =>
                fetchFn(url, {
                  method,
                  headers: { ...headers },
                  body,
                }),
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));

            return response !== null && response.ok;
          });

        if (target._tag === "Single") {
          const ok = yield* putSlice(
            target.request.url,
            target.request.method,
            target.request.headers,
            file,
          );
          if (!ok) {
            return { _tag: "Error" as const, message: t("media.upload.failed") };
          }
          return { _tag: "Uploaded" as const };
        }

        let offset = 0;
        for (const part of target.parts) {
          const slice = file.slice(offset, offset + part.byteSize);
          offset += part.byteSize;
          const ok = yield* putSlice(
            part.request.url,
            part.request.method,
            part.request.headers,
            slice,
          );
          if (!ok) {
            return { _tag: "Error" as const, message: t("media.upload.failed") };
          }
        }

        return { _tag: "Uploaded" as const };
      }),
    ),
    CreateApiKeyCommand.toLayer(({ workspaceId, name, permissions, expiresAt }) =>
      Effect.gen(function* () {
        const encoded = yield* encodeJsonBody({
          name,
          permissions,
          ...(expiresAt === null ? {} : { expiresAt }),
        }).pipe(Effect.orElseSucceed(() => null));
        if (encoded === null) {
          return { _tag: "Error" as const, message: t("settings.keys.errorCreate"), denial: null };
        }
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchFn("/api/keys", {
              method: "POST",
              credentials: "include",
              headers: {
                "content-type": "application/json",
                accept: "application/json",
                [workspaceHeader]: workspaceId,
              },
              body: encoded,
            }),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);

        if (!response.ok) {
          const refusal = refusalTagOf(response.status, Option.getOrNull(decodeRefusal(body)));
          return {
            _tag: "Error" as const,
            message: createApiKeyErrorMessage(refusal.tag),
            denial: refusal.denial,
          };
        }
        const decoded = Schema.decodeUnknownOption(CreatedKeyPayloadSchema)(body);
        if (Option.isNone(decoded)) {
          return { _tag: "Error" as const, message: t("settings.keys.errorCreate"), denial: null };
        }
        const secret = Redacted.make(decoded.value.key);
        return {
          _tag: "Created" as const,
          keyId: decoded.value.keyId,
          start: decoded.value.start,
          secret,
        };
      }),
    ),
    RevealApiKeySecretCommand.toLayer(({ workspaceId, keyId }) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchFn(`/api/keys/${encodeURIComponent(keyId)}/secret`, {
              method: "GET",
              credentials: "include",
              headers: {
                accept: "application/json",
                [workspaceHeader]: workspaceId,
              },
            }),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);
        if (!response.ok) {
          const refusal = refusalTagOf(response.status, Option.getOrNull(decodeRefusal(body)));
          let message = t("home.quickstart.apiKeyCopyError");
          if (refusal.tag === "SecondStepRequired") {
            message = t("common.secondStepRequired");
          } else if (refusal.tag === "MissingPermission") {
            message = t("settings.error.permission");
          }
          return {
            _tag: "Error" as const,
            message,
            denial: refusal.denial,
          };
        }
        const decoded = Schema.decodeUnknownOption(RevealedKeyPayloadSchema)(body);
        if (Option.isNone(decoded)) {
          return {
            _tag: "Error" as const,
            message: t("home.quickstart.apiKeyCopyError"),
            denial: null,
          };
        }

        return {
          _tag: "Revealed" as const,
          secret: Redacted.make(decoded.value.key),
        };
      }),
    ),
    CreateWebhookEndpointCommand.toLayer(({ workspaceId, url, description, eventTypes, enabled }) =>
      Effect.gen(function* () {
        const encoded = yield* encodeJsonBody({
          url,
          description,
          eventTypes,
          enabled,
        }).pipe(Effect.orElseSucceed(() => null));
        if (encoded === null) {
          return {
            _tag: "Error" as const,
            message: t("settings.webhooks.errorCreate"),
            denial: null,
          };
        }
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchFn("/api/webhooks/endpoints", {
              method: "POST",
              credentials: "include",
              headers: {
                "content-type": "application/json",
                accept: "application/json",
                [workspaceHeader]: workspaceId,
              },
              body: encoded,
            }),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);

        if (!response.ok) {
          const refusal = refusalTagOf(response.status, Option.getOrNull(decodeRefusal(body)));
          return {
            _tag: "Error" as const,
            message: createWebhookErrorMessage(refusal.tag),
            denial: refusal.denial,
          };
        }
        const decoded = Schema.decodeUnknownOption(CreatedWebhookPayloadSchema)(body);
        if (Option.isNone(decoded)) {
          return {
            _tag: "Error" as const,
            message: t("settings.webhooks.errorCreate"),
            denial: null,
          };
        }
        return {
          _tag: "Created" as const,
          endpointId: decoded.value.endpoint.endpointId,
          secret: Redacted.make(decoded.value.secret),
        };
      }),
    ),
    FetchMemberDirectoryCommand.toLayer(({ workspaceId }) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchFn("/api/workspace/members", {
              method: "GET",
              credentials: "include",
              headers: {
                accept: "application/json",
                [workspaceHeader]: workspaceId,
              },
            }),
          catch: () => null,
        }).pipe(Effect.orElseSucceed(() => null));
        if (response === null) {
          return { _tag: "Error" as const, message: t("auth.networkError"), denial: null };
        }
        const body = yield* readJsonSafe(response);

        if (!response.ok) {
          const refusal = refusalTagOf(response.status, Option.getOrNull(decodeRefusal(body)));
          return {
            _tag: "Error" as const,
            message: memberDirectoryErrorMessage(refusal.tag),
            denial: refusal.denial,
          };
        }
        const decoded = Schema.decodeUnknownOption(DirectoryPayloadSchema)(body);
        if (Option.isNone(decoded)) {
          return {
            _tag: "Error" as const,
            message: t("settings.members.errorLoad"),
            denial: null,
          };
        }
        return { _tag: "Loaded" as const, items: decoded.value.items };
      }),
    ),
  );
};

export const OfflineWorkspaceRestCommandsLayer = Layer.mergeAll(
  FetchAgentTranscriptCommand.toLayer(() => Effect.succeed({ _tag: "NothingWritten" as const })),
  UploadSignedTargetCommand.toLayer(() =>
    Effect.succeed({ _tag: "Error" as const, message: t("media.upload.failed") }),
  ),
  CreateApiKeyCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("settings.keys.errorCreate"),
      denial: null,
    }),
  ),
  RevealApiKeySecretCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("home.quickstart.apiKeyCopyError"),
      denial: null,
    }),
  ),
  CreateWebhookEndpointCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Error" as const,
      message: t("settings.webhooks.errorCreate"),
      denial: null,
    }),
  ),
  FetchMemberDirectoryCommand.toLayer(() => Effect.succeed({ _tag: "Loaded" as const, items: [] })),
);
