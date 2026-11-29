import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Schema from "effect/Schema";
import { AuditLogActor, ObjectIds, Operation, Outcome, Surface } from "./AuditLog.ts";

const entry = {
  operation: Operation,
  outcome: Outcome,
  surface: Surface,
  actor: AuditLogActor,
  objectIds: ObjectIds,
  requestId: Schema.NullOr(Schema.NonEmptyString),
};

/**
 * A command a member sent was answered. `logsAfter` is how many audit logs
 * the day's book holds with it.
 */
export class AuditLogRecorded extends Domain.Event("AuditLogRecorded", {
  ...entry,
  logsAfter: Schema.Int,
}) {}

/**
 * Keep one command a member sent in its workspace's audit log, on the book of
 * the day it was answered. Sent with the request's id as its command id, so
 * a retry records once. Never refused.
 */
export class RecordAuditLog extends Domain.Command(
  "RecordAuditLog",
  {
    input: { workspaceId: WorkspaceId, day: CalendarDay, ...entry },
    events: [AuditLogRecorded],
  },
  {
    description:
      "Keeps one command a member sent in its workspace's audit log: who, through which surface, which operation on which ids, and how it ended. Metadata only. Never refused.",
  },
) {}
