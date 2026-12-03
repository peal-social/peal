import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A deleted workspace's publishing is being erased. */
export class WorkspaceErasing extends Domain.Event("WorkspaceErasing", {}) {}

/** A deleted workspace's automations, saved things and posts, with every review thread on them, are gone. */
export class WorkspaceErased extends Domain.Event("WorkspaceErased", {}) {}

/**
 * Erase a deleted workspace's publishing, as its erasure asks: its feeds
 * and their items, its follow-up and recycling rules, its queues, imports,
 * default options, tags, signatures and sets, then each post once no call
 * to a platform is in flight for it, with its history and its review
 * threads (`WorkspaceErasure`). Sent by the access model's erasure under
 * an id made from the workspace; never refused, and one erasing already
 * records nothing.
 */
export class EraseWorkspace extends Domain.Command(
  "EraseWorkspace",
  {
    input: { workspaceId: WorkspaceId },
    events: [WorkspaceErasing],
    reply: { erased: Schema.Boolean },
  },
  {
    description:
      "Erases a deleted workspace's automations, saved things, posts and their review threads.",
  },
) {}

/** Record that a workspace's publishing is erased. Sent by its erasure's run; never refused. */
export class EndErasure extends Domain.Command(
  "EndErasure",
  { input: { workspaceId: WorkspaceId }, events: [WorkspaceErased] },
  { description: "Records that a deleted workspace's publishing is erased." },
) {}
