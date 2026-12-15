import * as Domain from "@alchemy.run/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireHumanOwner } from "../shared/Authorization.ts";
import {
  ApiKeyAlreadyExists,
  ApiKeyIssued,
  ApiKeyNotFound,
  ApiKeyRevoked,
  EmptyKeyScopes,
  IssueApiKey,
  KeyLabel,
  KeyPrefix,
  RevokeApiKey,
  SecretDigest,
} from "./ApiKey.command.ts";

export const ApiKeyState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    apiKeyId: ApiKeyId,
    createdBy: UserId,
    digest: SecretDigest,
    label: KeyLabel,
    prefix: KeyPrefix,
    scopes: Schema.Array(ApiScope),
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Revoked", {
    workspaceId: WorkspaceId,
  }),
]);
export type ApiKeyState = typeof ApiKeyState.Type;

export class ApiKey extends Domain.Aggregate("ApiKey", {
  commands: [IssueApiKey, RevokeApiKey],
  decide: {
    IssueApiKey: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "issue an API key");

      if (state._tag !== "Absent") {
        return yield* new ApiKeyAlreadyExists();
      }

      if (cmd.scopes.length === 0) {
        return yield* new EmptyKeyScopes();
      }

      const uniqueScopes = [...new Set(cmd.scopes)];
      const createdBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new ApiKeyIssued({
          apiKeyId: cmd.apiKeyId,
          createdBy,
          digest: cmd.digest,
          label: cmd.label,
          prefix: cmd.prefix,
          scopes: uniqueScopes,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RevokeApiKey: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "revoke an API key");

      if (state._tag === "Absent") {
        return yield* new ApiKeyNotFound();
      }

      if (state._tag === "Revoked") {
        return [];
      }

      if (state.workspaceId !== cmd.workspaceId) {
        return yield* new ApiKeyNotFound();
      }

      return [new ApiKeyRevoked({ apiKeyId: cmd.apiKeyId, workspaceId: cmd.workspaceId })];
    }),
  },
  evolve: {
    ApiKeyIssued: (_, event) => ({
      _tag: "Active" as const,
      apiKeyId: event.apiKeyId,
      createdBy: event.createdBy,
      digest: event.digest,
      label: event.label,
      prefix: event.prefix,
      scopes: event.scopes,
      workspaceId: event.workspaceId,
    }),
    ApiKeyRevoked: (_, event) => ({
      _tag: "Revoked" as const,
      workspaceId: event.workspaceId,
    }),
  },
  id: ApiKeyId,
  initial: { _tag: "Absent" },
  invariants: {
    ActiveKeyHasAtLeastOneScope: (state) => state._tag !== "Active" || state.scopes.length >= 1,
  },
  keyOf: (cmd) => cmd.apiKeyId,
  reply: {
    IssueApiKey: (state) => ({
      apiKeyId: state._tag === "Active" ? state.apiKeyId : ApiKeyId.make("absent"),
    }),
  },
  state: ApiKeyState,
  transitions: {
    RevokedKeyStaysRevoked: ({ after, before }) =>
      before._tag !== "Revoked" || after._tag === "Revoked",
  },
}) {}
