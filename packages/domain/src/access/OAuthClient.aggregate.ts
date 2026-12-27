import * as Domain from "@alchemy.run/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireHumanOwner } from "../shared/Authorization.ts";
import {
  EmptyOAuthScopes,
  GrantOAuthConsent,
  OAuthConsentAlreadyExists,
  OAuthConsentGranted,
  OAuthConsentId,
  OAuthConsentNotFound,
  OAuthConsentRevoked,
  RevokeOAuthConsent,
} from "./OAuthClient.command.ts";

export const OAuthClientState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Active", {
    clientId: Schema.NonEmptyString,
    clientName: Schema.NonEmptyString,
    grantedBy: UserId,
    scopes: Schema.Array(ApiScope),
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Revoked", {
    workspaceId: WorkspaceId,
  }),
]);
export type OAuthClientState = typeof OAuthClientState.Type;

export class OAuthClient extends Domain.Aggregate("OAuthClient", {
  commands: [GrantOAuthConsent, RevokeOAuthConsent],
  decide: {
    GrantOAuthConsent: Effect.fn(function* (state, command) {
      const actor = yield* requireHumanOwner(command.workspaceId, "grant MCP OAuth consent");

      if (state._tag !== "Absent") {
        return yield* new OAuthConsentAlreadyExists();
      }

      if (command.scopes.length === 0) {
        return yield* new EmptyOAuthScopes();
      }

      const uniqueScopes = [...new Set(command.scopes)];
      const grantedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new OAuthConsentGranted({
          clientId: command.clientId,
          clientName: command.clientName,
          consentId: command.consentId,
          grantedBy,
          scopes: uniqueScopes,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RevokeOAuthConsent: Effect.fn(function* (state, command) {
      yield* requireHumanOwner(command.workspaceId, "revoke MCP OAuth consent");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
        return yield* new OAuthConsentNotFound();
      }

      if (state._tag === "Revoked") {
        return [];
      }

      return [
        new OAuthConsentRevoked({ consentId: command.consentId, workspaceId: command.workspaceId }),
      ];
    }),
  },
  evolve: {
    OAuthConsentGranted: (_, event) => ({
      _tag: "Active" as const,
      clientId: event.clientId,
      clientName: event.clientName,
      grantedBy: event.grantedBy,
      scopes: event.scopes,
      workspaceId: event.workspaceId,
    }),
    OAuthConsentRevoked: (_, event) => ({
      _tag: "Revoked" as const,
      workspaceId: event.workspaceId,
    }),
  },
  id: OAuthConsentId,
  initial: { _tag: "Absent" },
  invariants: {
    ActiveConsentHasScopes: (state) => state._tag !== "Active" || state.scopes.length >= 1,
  },
  keyOf: (command) => command.consentId,
  state: OAuthClientState,
  transitions: {
    RevokedConsentStaysRevoked: ({ after, before }) =>
      before._tag !== "Revoked" || after._tag === "Revoked",
  },
}) {}
