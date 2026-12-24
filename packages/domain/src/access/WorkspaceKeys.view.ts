import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { ApiKey } from "./ApiKey.aggregate.ts";
import { OAuthClient } from "./OAuthClient.aggregate.ts";

const ActiveApiKeySummary = Schema.Struct({
  label: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(ApiScope),
});

const ActiveOAuthSummary = Schema.Struct({
  clientId: Schema.String,
  clientName: Schema.String,
  scopes: Schema.Array(ApiScope),
});

export const WorkspaceKeysViewState = Schema.Struct({
  apiKeys: Schema.Record(Schema.String, ActiveApiKeySummary),
  oauthClients: Schema.Record(Schema.String, ActiveOAuthSummary),
});

export class WorkspaceKeys extends Domain.View("WorkspaceKeys", {
  events: [],
  evolve: {
    ApiKeyIssued: (view, event) => ({
      ...view,
      apiKeys: {
        ...view.apiKeys,
        [event.apiKeyId]: {
          label: event.label,
          prefix: event.prefix,
          scopes: Array.dedupe(event.scopes),
        },
      },
    }),
    ApiKeyRevoked: (view, event) => ({
      ...view,
      apiKeys: Record.remove(view.apiKeys, event.apiKeyId),
    }),
    OAuthConsentGranted: (view, event) => ({
      ...view,
      oauthClients: {
        ...view.oauthClients,
        [event.consentId]: {
          clientId: event.clientId,
          clientName: event.clientName,
          scopes: Array.dedupe(event.scopes),
        },
      },
    }),
    OAuthConsentRevoked: (view, event) => ({
      ...view,
      oauthClients: Record.remove(view.oauthClients, event.consentId),
    }),
  },
  from: [ApiKey, OAuthClient],
  initial: { apiKeys: {}, oauthClients: {} },
  key: WorkspaceId,
  keyOf: {
    ApiKeyIssued: ({ event }) => event.workspaceId,
    ApiKeyRevoked: ({ event }) => event.workspaceId,
    OAuthConsentGranted: ({ event }) => event.workspaceId,
    OAuthConsentRevoked: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceKeysViewState,
}) {}

export const WorkspaceKeysLive = WorkspaceKeys.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "workspace:read", "workspace:read");
    }),
  ),
);
