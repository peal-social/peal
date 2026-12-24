import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { WebhookEndpoint } from "./QueueAndWebhooks.aggregate.ts";

const WebhookEndpointSummary = Schema.Struct({
  createdAt: Schema.DateTimeUtc,
  events: Schema.Array(Schema.String),
  url: Schema.String,
});

export const WorkspaceWebhooksViewState = Schema.Struct({
  endpoints: Schema.Record(Schema.String, WebhookEndpointSummary),
});

/** Active webhook endpoints of a workspace, by endpoint id. Revoked endpoints are removed. */
export class WorkspaceWebhooks extends Domain.View("WorkspaceWebhooks", {
  // Emits nothing. Without this, the view re-emits `WebhookEndpointRegistered`, secret
  // included, to every reader of `WorkspaceWebhooks.events` on `/rpc`.
  events: [],
  evolve: {
    WebhookEndpointRegistered: (view, event, context) => ({
      endpoints: {
        ...view.endpoints,
        [event.endpointId]: {
          createdAt: context.at,
          events: Array.dedupe(event.events),
          url: event.url,
        },
      },
    }),
    WebhookEndpointRevoked: (view, event) => ({
      endpoints: Record.remove(view.endpoints, event.endpointId),
    }),
  },
  from: [WebhookEndpoint],
  initial: { endpoints: {} },
  key: WorkspaceId,
  keyOf: {
    WebhookEndpointRegistered: ({ event }) => event.workspaceId,
    WebhookEndpointRevoked: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceWebhooksViewState,
}) {}

export const WorkspaceWebhooksLive = WorkspaceWebhooks.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      // Endpoint URLs can carry credentials, so read-only tokens may not list them.
      yield* requireWorkspaceAccess(request.key, "webhooks:manage", "workspace:write");
    }),
  ),
);
