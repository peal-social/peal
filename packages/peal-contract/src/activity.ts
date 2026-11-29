import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** How many days a workspace's activity log keeps an event. */
export const activityRetentionDays = 90;

/** How many events a page holds, unless `limit` says otherwise. */
export const defaultActivityPageSize = 30;

/** The most events a page holds. */
export const maxActivityPageSize = 100;

export const ActivityViaSchema = Schema.Literals([
  "session",
  "apiKey",
  "oauth",
  "mcp",
  "partnerKey",
  "connectLink",
]).annotate({
  description:
    "How a request authenticated. `session`: a person's session in the web app; `apiKey`: an API key of the workspace; `oauth`: an OAuth client acting for a member through the API (the command line, another application); `mcp`: an OAuth client through the MCP endpoint; `partnerKey`: a partner key, in a workspace its partner owns; `connectLink`: a connect link, on its hosted page, where nobody signs in.",
  identifier: "ActivityVia",
});

export type ActivityVia = typeof ActivityViaSchema.Type;

export const ActivityActorSchema = Schema.Union([
  Schema.TaggedStruct("user", {
    userId: Schema.NullOr(
      Schema.String.annotate({ format: "uuid" })
    ).annotateKey({
      description:
        "The member's user id. Null once the member closed their account.",
    }),
  }),
  Schema.TaggedStruct("apiKey", {
    apiKeyId: Schema.String.annotateKey({
      description:
        "The key's id: an API key of the workspace, a key of the partner that owns it (`via` is `partnerKey`), or a connect link, as `connect-link:` followed by its id (`via` is `connectLink`).",
    }),
  }),
]).annotate({
  description:
    "Who asked: a member (`user`), or a key (`apiKey`). A connect link stands for whoever held the link's address, who is never named.",
  identifier: "ActivityActor",
});

export type ActivityActor = typeof ActivityActorSchema.Type;

export const ActivityApplicationSchema = Schema.Struct({
  id: Schema.String.annotateKey({
    description: "The key's id, or the OAuth client's `client_id`.",
  }),
  name: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The name the key or the client had then. Null when it had none.",
  }),
}).annotate({
  description: "The API key or the OAuth client a request came through.",
  identifier: "ActivityApplication",
});

export type ActivityApplication = typeof ActivityApplicationSchema.Type;

export const ActivityEventSchema = Schema.Struct({
  actor: ActivityActorSchema.annotateKey({ description: "Who asked." }),
  application: Schema.NullOr(ActivityApplicationSchema).annotateKey({
    description:
      "The key or the OAuth client the request came through. Null for a person in the web app, and on an event whose member closed their account since.",
  }),
  errorCode: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The error's `code` when the request was refused or failed. Null when it succeeded.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The event's id.",
  }),
  impersonated: Schema.Boolean.annotateKey({
    description: "Whether staff acting as the member asked.",
  }),
  objectIds: Schema.Record(Schema.String, Schema.String).annotateKey({
    description:
      "The ids the request's path named, by name (`postId`, `channelId`).",
  }),
  occurredAt: InstantSchema.annotateKey({
    description: "When the request was made, in UTC (ISO 8601).",
  }),
  operation: Schema.String.annotateKey({
    description:
      "What was asked: the endpoint, as `group.endpoint` (`posts.schedule`), the MCP tool, as `mcp.<tool>` (`mcp.create_draft`), or the sign-in service's route, as `auth:<path>` (`auth:/organization/remove-member`).",
  }),
  requestId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The request's id, as its `X-Request-Id` header gave it. Null when it had none.",
  }),
  status: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The HTTP status answered. Null when there is none, as for an MCP tool call.",
  }),
  via: ActivityViaSchema.annotateKey({
    description: "How the request authenticated.",
  }),
}).annotate({
  description:
    "One request that asked to change something in the workspace, as its activity log keeps it. Metadata only: never what the request or its answer carried.",
  identifier: "ActivityEvent",
});

export type ActivityEvent = typeof ActivityEventSchema.Type;

export const ActivityPageSchema = Schema.Struct({
  items: Schema.Array(ActivityEventSchema).annotateKey({
    description: "The page's events, newest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Pass it as `cursor` for the next page. Null on the last page.",
  }),
}).annotate({
  description: "A page of the workspace's activity log, newest first.",
  identifier: "ActivityPage",
});

export type ActivityPage = typeof ActivityPageSchema.Type;

/**
 * A workspace's activity log: who changed what, through which application.
 */
export class ActivityApi extends HttpApiGroup.make("workspace.activity")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        actor: Schema.optionalKey(
          Schema.String.check(Schema.isMaxLength(128)).annotate({
            description:
              "Only what one member (their user id) or one API key (its id) asked for.",
          })
        ),
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "The `nextCursor` of the page before, for the next page. The first page when left out.",
          })
        ),
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxActivityPageSize, minimum: 1 })
          ).annotate({
            description: `How many events to answer, from 1 to ${String(maxActivityPageSize)}. ${String(defaultActivityPageSize)} when left out.`,
          })
        ),
        operation: Schema.optionalKey(
          Schema.String.check(Schema.isMaxLength(200)).annotate({
            description:
              "Only the events of this operation, as `operation` names it (`posts.schedule`).",
          })
        ),
      },
      success: ActivityPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the requests that asked to change something in the workspace, newest first, ${defaultActivityPageSize} a page unless \`limit\` (at most ${maxActivityPageSize}) says otherwise: who asked (a member or an API key), how they authenticated, the key or the application it came through, the operation, the ids its path named, the status answered and, when it was refused or failed, the error's code. What the web app's settings change through the sign-in service's routes (roles, members, invitations, the subscription) is kept as \`auth:\` and the route's path. Requests that only read are not kept, and neither is anything a request or its answer carried. \`operation\` keeps one operation (\`posts.schedule\`), \`actor\` what one member (a user id) or one API key (its id) asked for. Pass the page's \`nextCursor\` as \`cursor\` for the next one. An event is kept ${activityRetentionDays} days. Needs activity:read, which owners hold.`,
        externalDocs: docsLink("/guides/workspace", "Workspace settings"),
        summary: "List the workspace's activity",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/workspace/activity") {}
