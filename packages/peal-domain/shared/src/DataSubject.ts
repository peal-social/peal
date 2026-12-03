import * as Schema from "effect/Schema";
import { UserId } from "./User.id.ts";
import { WorkspaceId } from "./Workspace.id.ts";

/**
 * Whose copy of their data a model gives (the right of access), and the
 * workspaces they are in. A workspace they alone belong to is theirs and
 * comes whole, as closing the account would delete it; of a workspace they
 * share, a model gives only what they made there, which stays with the
 * team when they leave.
 */
export const DataSubject = Schema.Struct({
  userId: UserId,
  workspaces: Schema.Array(Schema.Struct({ workspaceId: WorkspaceId, alone: Schema.Boolean })),
});
export type DataSubject = typeof DataSubject.Type;

/** The workspaces the person alone belongs to. */
export const soleWorkspaces = (subject: DataSubject): ReadonlyArray<WorkspaceId> =>
  subject.workspaces.flatMap(({ workspaceId, alone }) => (alone ? [workspaceId] : []));

/**
 * Whether something a workspace keeps is part of the person's copy: every
 * thing of a workspace they alone belong to, and elsewhere what they made
 * (`madeBy`, null for what no person made: an API key's, the server's).
 */
export const isTheirs = (
  subject: DataSubject,
  workspaceId: string,
  madeBy: string | null,
): boolean =>
  subject.workspaces.some(
    (each) => each.workspaceId === workspaceId && (each.alone || madeBy === subject.userId),
  );
