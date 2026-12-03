import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { IdClaimed } from "./CreateWorkspace.command.ts";

/**
 * One workspace id, and whether a workspace ever had it. Every creation
 * claims its id here, and nothing removes the claim: a workspace's erasure
 * removes the workspace itself, which leaves its id free in `Workspace`,
 * but never this. So an id once used is never a new workspace's, which
 * would otherwise find what other models still knew of the old one (its
 * billing, a key, a link). It holds the id alone, nothing of anyone.
 */
export class IdClaim extends Domain.Aggregate(
  "IdClaim",
  {
    id: WorkspaceId,
    state: Schema.Union([Schema.TaggedStruct("Free", {}), Schema.TaggedStruct("Held", {})]),
    initial: { _tag: "Free" },
    events: [IdClaimed],
    evolve: {
      IdClaimed: () => ({ _tag: "Held" as const }),
    },
  },
  {
    description:
      "One workspace id, and whether a workspace ever had it: never claimed twice, even after an erasure.",
  },
) {}
