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
    IssueApiKey: Effect.fn(function* (state, command) {
      const actor = yield* requireHumanOwner(command.workspaceId, "issue an API key");

      if (state._tag !== "Absent") {
        return yield* new ApiKeyAlreadyExists();
      }

      if (command.scopes.length === 0) {
        return yield* new EmptyKeyScopes();
      }

      const uniqueScopes = [...new Set(command.scopes)];
      const createdBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new ApiKeyIssued({
          apiKeyId: command.apiKeyId,
          createdBy,
          digest: command.digest,
          label: command.label,
          prefix: command.prefix,
          scopes: uniqueScopes,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RevokeApiKey: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "revoke an API key");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
        return yield* new ApiKeyNotFound();
      }

      if (state._tag === "Revoked") {
        return [];
      }

      return [new ApiKeyRevoked({ apiKeyId: command.apiKeyId, workspaceId: command.workspaceId })];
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
  keyOf: (command) => command.apiKeyId,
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
