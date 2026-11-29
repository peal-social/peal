import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Part } from "./Part.ts";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Link } from "./Link.aggregate.ts";

/** What the view keeps of an created link. */
const linkFields = {
  destination: Schema.String,
  workspaceId: WorkspaceId,
  targetId: PostTargetId,
  part: Part,
};

export const RedirectState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Active", linkFields),
  Schema.TaggedStruct("Disabled", linkFields),
]);
export type RedirectState = typeof RedirectState.Type;

/**
 * What the redirect needs to answer a code: whether it leads anywhere, where,
 * and what to ask the other contexts about it. Internal: no middleware, so
 * only the in-process InternalApi serves it.
 */
export class Redirect extends Domain.View(
  "Redirect",
  {
    from: [Link],
    key: Link,
    state: RedirectState,
    initial: { _tag: "Unknown" },
    evolve: {
      LinkCreated: (_, e) => ({
        _tag: "Active" as const,
        destination: e.destination,
        workspaceId: e.workspaceId,
        targetId: e.targetId,
        part: e.part,
      }),
      LinkDisabled: (v) => (v._tag === "Unknown" ? v : { ...v, _tag: "Disabled" as const }),
      LinkEnabled: (v) => (v._tag === "Unknown" ? v : { ...v, _tag: "Active" as const }),
    },
  },
  {
    description:
      "Where a short link's code leads, whether staff turned it off, and the workspace, target and part it belongs to.",
  },
) {}
