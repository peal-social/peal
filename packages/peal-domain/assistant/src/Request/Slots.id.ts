import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Whose slots: the whole server's (`server`), or one workspace's (`workspace:<id>`). */
export const SlotsId = Schema.String.pipe(Schema.brand("SlotsId"));
export type SlotsId = typeof SlotsId.Type;

/** The slots every workspace shares: what the old server counted in its memory, now for every runner. */
export const serverSlots: SlotsId = SlotsId.make("server");

export const workspaceSlots = (workspaceId: WorkspaceId): SlotsId =>
  SlotsId.make(`workspace:${workspaceId}`);
