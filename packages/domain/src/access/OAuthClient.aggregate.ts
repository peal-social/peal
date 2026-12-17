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
    GrantOAuthConsent: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "grant MCP OAuth consent");

      if (state._tag !== "Absent") {
        return yield* new OAuthConsentAlreadyExists();
      }

      if (cmd.scopes.length === 0) {
        return yield* new EmptyOAuthScopes();
      }

      const uniqueScopes = [...new Set(cmd.scopes)];
      const grantedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new OAuthConsentGranted({
          clientId: cmd.clientId,
          clientName: cmd.clientName,
          consentId: cmd.consentId,
          grantedBy,
          scopes: uniqueScopes,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RevokeOAuthConsent: Effect.fn(function* (state, cmd) {
      yield* requireHumanOwner(cmd.workspaceId, "revoke MCP OAuth consent");

      if (state._tag === "Absent" || state.workspaceId !== cmd.workspaceId) {
        return yield* new OAuthConsentNotFound();
      }

      if (state._tag === "Revoked") {
        return [];
      }

      return [new OAuthConsentRevoked({ consentId: cmd.consentId, workspaceId: cmd.workspaceId })];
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
  keyOf: (cmd) => cmd.consentId,
  state: OAuthClientState,
  transitions: {
    RevokedConsentStaysRevoked: ({ after, before }) =>
      before._tag !== "Revoked" || after._tag === "Revoked",
  },
}) {}
