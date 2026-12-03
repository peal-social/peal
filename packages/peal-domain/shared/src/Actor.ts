import * as Schema from "effect/Schema";
import { Credential } from "./Credential.ts";
import { UserId } from "./User.id.ts";
import { WorkspaceId } from "./Workspace.id.ts";

/**
 * Who is acting. `Session` provides it as the `CurrentActor` of each
 * request:
 *
 * - `Member`: a member of one workspace, with the permissions their role
 *   holds there (an API key's, its own list within its maker's role), and
 *   `via` the credential they came with. `via` is absent only for an actor
 *   made in process (a test, a policy acting for a member).
 * - `Person`: someone signed in who names no workspace, or one they may not
 *   act in. They hold no permission; what a person may do on their own
 *   (create a workspace, list theirs) reads them.
 * - `Staff`: one of the server's staff, in their own session.
 * - `System`: the server itself (publishing, the redirect).
 */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Member", {
    userId: UserId,
    workspaceId: WorkspaceId,
    permissions: Schema.Array(Schema.String),
    via: Schema.optionalKey(Credential),
  }),
  Schema.TaggedStruct("Person", { userId: UserId, via: Credential }),
  Schema.TaggedStruct("Staff", { staffId: Schema.String }),
  Schema.TaggedStruct("System", { name: Schema.String }),
]);
export type Actor = typeof Actor.Type;

/** A member actor. */
export type MemberActor = Extract<Actor, { readonly _tag: "Member" }>;

export const member = (
  workspaceId: string,
  permissions: ReadonlyArray<string>,
  userId = `user-of-${workspaceId}`,
  via?: Credential,
): Actor => ({
  _tag: "Member",
  userId: UserId.make(userId),
  workspaceId: WorkspaceId.make(workspaceId),
  permissions,
  ...(via === undefined ? {} : { via }),
});
/** Someone signed in in their own session, acting in no workspace. */
export const person = (
  userId: string,
  via: Credential = { _tag: "Session", secondFactor: false },
): Actor => ({
  _tag: "Person",
  userId: UserId.make(userId),
  via,
});
export const staff = (staffId: string): Actor => ({ _tag: "Staff", staffId });
export const system = (name: string): Actor => ({ _tag: "System", name });
