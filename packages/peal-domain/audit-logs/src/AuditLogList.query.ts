import * as Domain from "@alchemy.run/domain";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuditLogIndex, AuditLogRow, parseCursor } from "./AuditLogIndex.ts";
import { AuditLogLedger } from "./AuditLogLedger.projection.ts";
import { auditLogRetentionDays } from "./AuditLogRetention.ts";

/** How many audit logs a page holds, unless `take` says otherwise, and at most. */
export const defaultAuditLogPageSize = 30;
export const maxAuditLogPageSize = 100;

/** The longest `actor` and `operation` filters. */
export const maxActorFilterLength = 128;
export const maxOperationFilterLength = 200;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  { httpApiStatus: 400, description: "The cursor is not one this list gave. Start again from the first page." },
) {}

/** The caller's workspace's audit logs, newest first. */
export class AuditLogList extends Domain.Query(
  "AuditLogList",
  {
    input: {
      /** Only what one member (a user id) or one API key (its id) asked for. */
      actor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxActorFilterLength))),
      /** Only one operation (`shortlinks.ChooseShortLinkDefault`). */
      operation: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxOperationFilterLength))),
    },
    success: AuditLogRow,
    paged: true,
    waitsFor: [AuditLogLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description: `Lists the caller's workspace's audit logs, newest first: every command a member sent through the public API, the command line or MCP, who sent it, through which surface, the operation (\`<api>.<Command>\`), the ids it named, and how it ended (\`succeeded\` or the rejection that refused it). \`operation\` keeps one operation, \`actor\` what one member or one key did. Reads are not kept, and neither is anything a command carried. An audit log is kept ${auditLogRetentionDays} days. Needs audit-logs:read, which owners hold.`,
  },
) {}

/** A member with audit-logs:read reads their own workspace's log, and no other's. */
export const AuditLogListLive = AuditLogList.toLayer(
  Effect.gen(function* () {
    const index = yield* AuditLogIndex;
    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith("audit-logs:read");
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* new InvalidCursor();
      return yield* index.page(
        actor.workspaceId,
        { actorId: Option.fromUndefinedOr(input.actor), operation: Option.fromUndefinedOr(input.operation) },
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultAuditLogPageSize, max: maxAuditLogPageSize } },
);
