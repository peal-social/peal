import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImportKey } from "./Import.id.ts";
import type { ImportAccepted } from "./ImportPosts.command.ts";
import { RowRejection, type RowRefused, type RowSent } from "./RecordRow.command.ts";

/** What became of one row: its post made, or why not. */
export const RowOutcome = Schema.Union([
  Schema.TaggedStruct("Sent", { row: Schema.Int, postId: PostId }),
  Schema.TaggedStruct("Refused", { row: Schema.Int, postId: PostId, rejection: RowRejection }),
]);
export type RowOutcome = typeof RowOutcome.Type;

/**
 * An import as its members read it: who sent it, how many rows its file
 * has, and what became of each row sent so far, in the file's order. It is
 * `done` once every row has its outcome. Never the file's text.
 */
export const Progress = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Accepted", {
    workspaceId: WorkspaceId,
    importKey: ImportKey,
    importedBy: UserId,
    acceptedAt: Schema.DateTimeUtc,
    rows: Schema.Int,
    outcomes: Schema.Array(RowOutcome),
    done: Schema.Boolean,
  }),
]);
export type Progress = typeof Progress.Type;

const recorded = (s: Progress, outcome: RowOutcome): Progress =>
  s._tag !== "Accepted" || s.outcomes.some((each) => each.row === outcome.row)
    ? s
    : (() => {
        const outcomes = [...s.outcomes, outcome].sort((a, b) => a.row - b.row);
        return { ...s, outcomes, done: outcomes.length >= s.rows };
      })();

/** Folding an import's events, which its aggregate and its view share. */
export const progressFold = {
  ImportAccepted: (_: Progress, e: ImportAccepted, at: DateTime.Utc): Progress => ({
    _tag: "Accepted",
    workspaceId: e.workspaceId,
    importKey: e.importKey,
    importedBy: e.starter.userId,
    acceptedAt: at,
    rows: e.rows,
    outcomes: [],
    done: e.rows === 0,
  }),
  RowSent: (s: Progress, e: RowSent): Progress =>
    recorded(s, { _tag: "Sent", row: e.row, postId: e.postId }),
  RowRefused: (s: Progress, e: RowRefused): Progress =>
    recorded(s, { _tag: "Refused", row: e.row, postId: e.postId, rejection: e.rejection }),
};
