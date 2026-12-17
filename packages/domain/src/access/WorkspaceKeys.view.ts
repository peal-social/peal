import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { ApiScope } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { ApiKey } from "./ApiKey.aggregate.ts";

const ActiveApiKeySummary = Schema.Struct({
  label: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(ApiScope),
});

export const WorkspaceKeysViewState = Schema.Struct({
  apiKeys: Schema.Record(Schema.String, ActiveApiKeySummary),
});

export class WorkspaceKeys extends Domain.View("WorkspaceKeys", {
  evolve: {
    ApiKeyIssued: (view, event) => ({
      ...view,
      apiKeys: {
        ...view.apiKeys,
        [event.apiKeyId]: {
          label: event.label,
          prefix: event.prefix,
          scopes: event.scopes,
        },
      },
    }),
    ApiKeyRevoked: (view, event) => ({
      ...view,
      apiKeys: Record.remove(view.apiKeys, event.apiKeyId),
    }),
  },
  from: [ApiKey],
  initial: { apiKeys: {} },
  key: WorkspaceId,
  keyOf: {
    ApiKeyIssued: ({ event }) => event.workspaceId,
    ApiKeyRevoked: ({ event }) => event.workspaceId,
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
