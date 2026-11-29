import * as Schema from "effect/Schema";
import { WorkspaceId } from "./ids.ts";

/**
 * Who is acting. `Session` provides it as the `CurrentActor` of each
 * request: a member of one workspace with the permissions their role holds,
 * one of the server's staff, or the server itself (publishing, the redirect).
 */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Member", { workspaceId: WorkspaceId, permissions: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Staff", { staffId: Schema.String }),
  Schema.TaggedStruct("System", { name: Schema.String }),
]);
export type Actor = typeof Actor.Type;

export const member = (workspaceId: string, permissions: ReadonlyArray<string>): Actor => ({
  _tag: "Member",
  workspaceId: WorkspaceId.make(workspaceId),
  permissions,
});
export const staff = (staffId: string): Actor => ({ _tag: "Staff", staffId });
export const system = (name: string): Actor => ({ _tag: "System", name });
