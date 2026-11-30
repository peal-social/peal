import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A deleted workspace's posts are being erased. */
export class WorkspaceErasing extends Domain.Event("WorkspaceErasing", {}) {}

/** Every post of a deleted workspace, and every review thread on them, is gone. */
export class WorkspaceErased extends Domain.Event("WorkspaceErased", {}) {}

/**
 * Erase a deleted workspace's posts, as its erasure asks: each post once
 * no call to a platform is in flight for it, with its history and its
 * review threads. Sent by the access model's erasure under an id made from
 * the workspace; never refused, and one erasing already records nothing.
 */
export class EraseWorkspace extends Domain.Command(
  "EraseWorkspace",
  {
    input: { workspaceId: WorkspaceId },
    events: [WorkspaceErasing],
    reply: { erased: Schema.Boolean },
  },
  { description: "Erases a deleted workspace's posts and their review threads." },
) {}

/** Record that a workspace's posts are erased. Sent by its erasure's run; never refused. */
export class EndErasure extends Domain.Command(
  "EndErasure",
  { input: { workspaceId: WorkspaceId }, events: [WorkspaceErased] },
  { description: "Records that a deleted workspace's posts are erased." },
) {}
