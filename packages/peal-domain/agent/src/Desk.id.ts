import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** One person in one workspace: whose skills and conversations a list holds, `${workspaceId}/${userId}`. */
export const DeskId = Schema.String.pipe(Schema.brand("DeskId"));
export type DeskId = typeof DeskId.Type;

export const deskId = (workspaceId: WorkspaceId, userId: UserId): DeskId =>
  DeskId.make(`${workspaceId}/${userId}`);

export interface DeskParts {
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
}

/** The workspace and the person of a desk. A workspace id holds no `/`, so the first one splits them. */
export const deskOf = (id: string): DeskParts => {
  const split = id.indexOf("/");
  return {
    workspaceId: WorkspaceId.make(id.slice(0, split)),
    userId: UserId.make(id.slice(split + 1)),
  };
};
