import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Schema from "effect/Schema";
import { Action, EntryActor, EntryResult, Reason, Surface, Targets } from "./Entry.ts";

const entry = {
  action: Action,
  result: EntryResult,
  reason: Reason,
  surface: Surface,
  actor: EntryActor,
  targets: Targets,
  requestId: Schema.NullOr(Schema.NonEmptyString),
};

/**
 * A command a member sent was answered. `logsAfter` is how many audit logs
 * the day's book holds with it.
 */
export class EntryRecorded extends Domain.Event("EntryRecorded", {
  ...entry,
  logsAfter: Schema.Int,
}) {}

/**
 * Keep one command a member sent in its workspace's audit log, on the book of
 * the day it was answered. Sent with the request's id as its command id, so
 * a retry records once. Never refused.
 */
export class RecordEntry extends Domain.Command(
  "RecordEntry",
  {
    input: { workspaceId: WorkspaceId, day: CalendarDay, ...entry },
    events: [EntryRecorded],
  },
  {
    description:
      "Keeps one command a member sent in its workspace's audit log: who, through which surface, which action on which targets, and how it ended. Metadata only. Never refused.",
  },
) {}
