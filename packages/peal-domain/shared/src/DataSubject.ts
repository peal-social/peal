import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
const DataSubject = Schema.Struct({
  userId: UserId,
  workspaces: Schema.Array(Schema.Struct({ workspaceId: WorkspaceId, alone: Schema.Boolean })),
});
export type DataSubject = typeof DataSubject.Type;

/** A bounded context's port for reading a person's copy of their data. */
export interface PersonalDataPort<Section> {
  readonly of: (subject: DataSubject) => Effect.Effect<Section>;
}

/** The workspaces the person alone belongs to. */
export const soleWorkspaces = (subject: DataSubject): ReadonlyArray<WorkspaceId> =>
  subject.workspaces.flatMap(({ workspaceId, alone }) => (alone ? [workspaceId] : []));

/** Keeps only rows belonging to workspaces the person alone belongs to. */
export const inSoleWorkspaces = <A extends { readonly workspaceId: WorkspaceId }>(
  subject: DataSubject,
  rows: ReadonlyArray<A>,
): ReadonlyArray<A> => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return rows.filter(({ workspaceId }) => sole.has(workspaceId));
};

/** Keeps only workspace rows the person alone belongs to, wrapped in `{ workspaces }`. */
export const workspaceSectionOf = <A extends { readonly workspaceId: WorkspaceId }>(
  subject: DataSubject,
  read: ReadonlyArray<A>,
): { readonly workspaces: ReadonlyArray<A> } => ({
  workspaces: inSoleWorkspaces(subject, read),
});

/** Builds an in-memory layer for a `PersonalData` port from its `sectionOf` projection. */
export const memoryPersonalDataOf =
  <Id, Section, Item>(
    service: Context.Key<Id, PersonalDataPort<Section>>,
    sectionOf: (subject: DataSubject, read: ReadonlyArray<Item>) => Section,
  ) =>
  (read: ReadonlyArray<Item>): Layer.Layer<Id> =>
    Layer.succeed(service, { of: (subject) => Effect.succeed(sectionOf(subject, read)) });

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
