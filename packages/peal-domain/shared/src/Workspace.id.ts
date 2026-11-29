import * as Schema from "effect/Schema";

/** A workspace's id, as the context that owns it makes it. Branded: the models never look inside it. */
export const WorkspaceId = Schema.String.pipe(Schema.brand("WorkspaceId"));
export type WorkspaceId = typeof WorkspaceId.Type;
