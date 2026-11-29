import { activityRetentionDays } from "peal-activity/Log/ActivityRetention";
import { defaultActivityPageSize, maxActivityPageSize } from "peal-activity/Log/ActivityList.query";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiError from "effect/http-api/HttpApiError";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { Forbidden, Unauthenticated, workspaceHeaders } from "./Errors.ts";

// The contract's workspace activity group (packages/peal-contract/src/activity.ts).

export const ActivityViaSchema = Schema.Literals([
  "session",
  "apiKey",
  "oauth",
  "mcp",
  "partnerKey",
  "connectLink",
]).annotate({ identifier: "ActivityVia" });

export const ActivityActorSchema = Schema.Union([
  Schema.TaggedStruct("user", { userId: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("apiKey", { apiKeyId: Schema.String }),
]).annotate({ identifier: "ActivityActor" });

export const ActivityApplicationSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
}).annotate({ identifier: "ActivityApplication" });

export const ActivityEventSchema = Schema.Struct({
  actor: ActivityActorSchema,
  application: Schema.NullOr(ActivityApplicationSchema),
  errorCode: Schema.NullOr(Schema.String),
  // Opaque: the entry's place in its workspace's log.
  id: Schema.String,
  impersonated: Schema.Boolean,
  objectIds: Schema.Record(Schema.String, Schema.String),
  occurredAt: Schema.DateTimeUtc,
  operation: Schema.String,
  requestId: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.Int),
  via: ActivityViaSchema,
}).annotate({ identifier: "ActivityEvent" });

export const ActivityPageSchema = Schema.Struct({
  items: Schema.Array(ActivityEventSchema),
  // Pass it as `cursor` for the next page; null on the last one.
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "ActivityPage" });

export class ActivityGroup extends HttpApiGroup.make("workspace.activity")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        // A member's user id, or an API key's id.
        actor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
        cursor: Schema.optionalKey(Schema.String),
        limit: Schema.optionalKey(
          Schema.NumberFromString.pipe(
            Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxActivityPageSize }))),
          ),
        ),
        operation: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
      },
      success: ActivityPageSchema,
      error: [Forbidden, Unauthenticated, HttpApiError.BadRequest],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the workspace's activity",
        description: `Lists the requests that asked to change something in the workspace, newest first, ${defaultActivityPageSize} a page unless \`limit\` (at most ${maxActivityPageSize}) says otherwise: who asked, how they authenticated, the key or the application it came through, the operation, the ids its path named, the status answered and, when it was refused or failed, the error's code. Requests that only read are not kept. \`operation\` keeps one operation, \`actor\` what one member or one API key asked for. Pass the page's \`nextCursor\` as \`cursor\` for the next one. An event is kept ${activityRetentionDays} days. Needs activity:read, which owners hold.`,
      }),
    ),
  )
  .prefix("/api/v1/workspace/activity") {}
