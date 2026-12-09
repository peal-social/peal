import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import { InvalidCursor, workspaceErrors, workspaceHeaders } from "./Errors.ts";

// The workspace's audit logs, `GET /api/v1/audit-logs`: the public shape of
// the log today's contract serves, with the surface a command came through
// and how it ended.

// What the API promises. The contract depends on no model, so these repeat
// the audit logs model's own, and peal-server's test/Contract.test.ts
// fails when the two part.
export const defaultAuditLogPageSize = 30;
export const maxAuditLogPageSize = 100;
/** How long an audit log is kept, in days. */
export const auditLogRetentionDays = 90;
/** The longest `actor` and `action` filters. */
export const maxActorFilterLength = 128;
export const maxActionFilterLength = 200;

export const AuditLogSurfaceSchema = Schema.Literals(["api", "rpc", "mcp", "internal"]).annotate({
  identifier: "AuditLogSurface",
});

// Who did it: a member (`user`) or an API key (`apiKey`), by its id.
export const AuditLogActorSchema = Schema.Struct({
  type: Schema.Literals(["user", "apiKey"]),
  id: Schema.String,
}).annotate({ identifier: "AuditLogActor" });

// One thing a command acted on: its type (`workspace`, `post`, `link`…) and its id.
export const AuditLogTargetSchema = Schema.Struct({
  type: Schema.String,
  id: Schema.String,
}).annotate({ identifier: "AuditLogTarget" });

export const AuditLogResultSchema = Schema.Literals(["success", "failure"]).annotate({
  identifier: "AuditLogResult",
});

export const AuditLogSchema = Schema.Struct({
  // Opaque: the audit log's place in its workspace's record.
  id: Schema.String,
  occurredAt: Schema.DateTimeUtc,
  // What was done: the command, as `<domain>.<command>` (`shortLinks.chooseDefault`).
  action: Schema.String,
  actor: AuditLogActorSchema,
  // What it acted on, as the command named them.
  targets: Schema.Array(AuditLogTargetSchema),
  result: AuditLogResultSchema,
  // On a failure, the tag of the rejection that refused it (`MissingPermission`);
  // null on a success, and on a failure of the server's own.
  reason: Schema.NullOr(Schema.String),
  // Through what the command came: the public API, the command line, MCP.
  surface: AuditLogSurfaceSchema,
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
            Schema.decodeTo(
              Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxAuditLogPageSize })),
            ),
          ),
        ),
        action: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxActionFilterLength))),
      },
      success: AuditLogPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the workspace's audit logs",
        description: `Lists the workspace's audit logs, newest first, ${defaultAuditLogPageSize} a page unless \`limit\` (at most ${maxAuditLogPageSize}) says otherwise: every command a member sent through the public API, the command line or MCP, who sent it, through which surface, the action, what it acted on and how it ended. Reads are not kept. \`action\` keeps one action (\`shortLinks.chooseDefault\`), \`actor\` what one member or one API key did. Pass the page's \`nextCursor\` as \`cursor\` for the next one. An audit log is kept ${auditLogRetentionDays} days. Needs audit-logs:read, which owners hold.`,
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Chronological record of actions taken in the workspace by members, API keys, and connected apps.",
      externalDocs: docsLink("/peal-creative/workspace", "Audit logs"),
      override: tagLabel("Audit logs"),
    }),
  )
  .prefix("/api/v1/audit-logs") {}
