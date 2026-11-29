import * as Schema from "effect/Schema";
import { UserId } from "./User.id.ts";
import { WorkspaceId } from "./Workspace.id.ts";

/**
 * Who is acting. `Session` provides it as the `CurrentActor` of each
 * request: a member of one workspace with the permissions their role holds,
 * one of the server's staff, or the server itself (publishing, the redirect).
 */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Member", {
    userId: UserId,
    workspaceId: WorkspaceId,
    permissions: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("Staff", { staffId: Schema.String }),
  Schema.TaggedStruct("System", { name: Schema.String }),
]);
export type Actor = typeof Actor.Type;

export const member = (
  workspaceId: string,
  permissions: ReadonlyArray<string>,
  userId = `user-of-${workspaceId}`,
): Actor => ({
  _tag: "Member",
  userId: UserId.make(userId),
  workspaceId: WorkspaceId.make(workspaceId),
  permissions,
});
export const staff = (staffId: string): Actor => ({ _tag: "Staff", staffId });
export const system = (name: string): Actor => ({ _tag: "System", name });
