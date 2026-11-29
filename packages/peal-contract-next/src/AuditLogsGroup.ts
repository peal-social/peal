import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiError from "effect/http-api/HttpApiError";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { Forbidden, Unauthenticated, workspaceHeaders } from "./Errors.ts";

// The workspace's audit logs, `GET /api/v1/audit-logs`: the public shape of
// the log today's contract serves, with the surface a command came through
// and how it ended.

// What the API promises. The contract depends on no model, so these repeat
// the audit logs model's own, and peal-server-next's test/Contract.test.ts
// fails when the two part.
export const defaultAuditLogPageSize = 30;
export const maxAuditLogPageSize = 100;
/** How long an audit log is kept, in days. */
export const auditLogRetentionDays = 90;
/** The longest `actor` and `operation` filters. */
export const maxActorFilterLength = 128;
export const maxOperationFilterLength = 200;

export const AuditLogSurfaceSchema = Schema.Literals(["api", "rpc", "mcp", "internal"]).annotate({
  identifier: "AuditLogSurface",
});

export const AuditLogActorSchema = Schema.Union([
  Schema.TaggedStruct("user", { userId: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("apiKey", { apiKeyId: Schema.String }),
]).annotate({ identifier: "AuditLogActor" });

export const AuditLogSchema = Schema.Struct({
  // Opaque: the audit log's place in its workspace's record.
  id: Schema.String,
  occurredAt: Schema.DateTimeUtc,
  // The command, as `<api>.<Command>` (`shortlinks.ChooseShortLinkDefault`).
  operation: Schema.String,
  // `succeeded`, the tag of the rejection that refused it, or `failed`.
  outcome: Schema.String,
  // Through what the command came: the public API, the command line, MCP.
  surface: AuditLogSurfaceSchema,
  actor: AuditLogActorSchema,
  // The ids the command named, by name (`postId`).
  objectIds: Schema.Record(Schema.String, Schema.String),
  // The request's id, as its `X-Request-Id` header gave it.
  requestId: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AuditLog" });

export const AuditLogPageSchema = Schema.Struct({
  items: Schema.Array(AuditLogSchema),
  // Opaque: pass it as `cursor` for the next page; null on the last one.
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AuditLogPage" });

export class AuditLogsGroup extends HttpApiGroup.make("auditLogs")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        // A member's user id, or an API key's id.
        actor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxActorFilterLength))),
        cursor: Schema.optionalKey(Schema.String),
        limit: Schema.optionalKey(
          Schema.NumberFromString.pipe(
            Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxAuditLogPageSize }))),
          ),
        ),
        operation: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxOperationFilterLength))),
      },
      success: AuditLogPageSchema,
      error: [Forbidden, Unauthenticated, HttpApiError.BadRequest],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the workspace's audit logs",
        description: `Lists the workspace's audit logs, newest first, ${defaultAuditLogPageSize} a page unless \`limit\` (at most ${maxAuditLogPageSize}) says otherwise: every command a member sent through the public API, the command line or MCP, who sent it, through which surface, the operation, the ids it named and how it ended. Reads are not kept. \`operation\` keeps one operation, \`actor\` what one member or one API key did. Pass the page's \`nextCursor\` as \`cursor\` for the next one. An audit log is kept ${auditLogRetentionDays} days. Needs audit-logs:read, which owners hold.`,
      }),
    ),
  )
  .prefix("/api/v1/audit-logs") {}
