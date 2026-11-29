import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-kernel/CalendarDay";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Schema from "effect/Schema";
import { ActivityActor, ActivityApplication, ActivityVia, ObjectIds, Operation } from "./ActivityEntry.ts";

const entry = {
  operation: Operation,
  /** The HTTP status answered; null when there is none, as for an MCP tool call. */
  status: Schema.NullOr(Schema.Int),
  /** The error's `code` when the request was refused or failed. */
  errorCode: Schema.NullOr(Schema.NonEmptyString),
  actor: ActivityActor,
  via: ActivityVia,
  application: Schema.NullOr(ActivityApplication),
  /** Staff acting as the member asked; never who. */
  impersonated: Schema.Boolean,
  objectIds: ObjectIds,
  requestId: Schema.NullOr(Schema.NonEmptyString),
};

/**
 * A request that asked to change something in the workspace was answered.
 * `entriesAfter` is how many entries the day's book holds with it.
 */
export class ActivityRecorded extends Domain.Event("ActivityRecorded", {
  ...entry,
  entriesAfter: Schema.Int,
}) {}

/**
 * Keep a request in its workspace's log, on the book of the day it was
 * answered. Sent with the request's id as its command id, so a retry records
 * once. Never refused.
 */
export class RecordActivity extends Domain.Command(
  "RecordActivity",
  {
    input: { workspaceId: WorkspaceId, day: CalendarDay, ...entry },
    events: [ActivityRecorded],
  },
  {
    description:
      "Keeps one request that asked to change something in its workspace's activity log: who, through what, which operation on which ids, and how it was answered. Metadata only. Never refused.",
  },
) {}
