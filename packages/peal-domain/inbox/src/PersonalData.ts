import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type DataSubject, soleWorkspaces } from "peal-domain-shared/DataSubject";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConversationRow, MessageRow } from "./Conversation/ConversationStore.ts";

/** One conversation and its messages, as the workspace's members read them. */
export const ConversationCopy = Schema.Struct({
  conversation: ConversationRow,
  messages: Schema.Array(MessageRow),
});
export type ConversationCopy = typeof ConversationCopy.Type;

/** A workspace's direct conversations. */
export const WorkspaceMessages = Schema.Struct({
  workspaceId: WorkspaceId,
  conversations: Schema.Array(ConversationCopy),
});
export type WorkspaceMessages = typeof WorkspaceMessages.Type;

/**
 * What the inbox keeps of a person, for a copy of their data: the direct
 * conversations of each workspace they alone belong to, with their
 * messages. A message keeps no member who sent it, so a shared
 * workspace's conversations stay the team's.
 */
export const Section = Schema.Struct({ workspaces: Schema.Array(WorkspaceMessages) });
export type Section = typeof Section.Type;

/** The conversations of the person's copy, among those read. */
export const sectionOf = (
  subject: DataSubject,
  read: ReadonlyArray<WorkspaceMessages>,
): Section => {
  const sole = new Set<string>(soleWorkspaces(subject));
  return { workspaces: read.filter(({ workspaceId }) => sole.has(workspaceId)) };
};

/** The inbox's part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Inbox/PersonalData") {}

/** Over conversations held in memory, for stories and tests. */
export const memoryPersonalData = (read: ReadonlyArray<WorkspaceMessages>) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({ of: (subject) => Effect.succeed(sectionOf(subject, read)) }),
  );
