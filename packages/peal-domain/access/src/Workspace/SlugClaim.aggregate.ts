import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SlugClaimed } from "./CreateWorkspace.command.ts";
import { Slug } from "./Slug.id.ts";

/**
 * One slug, and the workspace that holds it. A slug names one workspace at
 * most, across the server, so the rule has an aggregate of its own, keyed
 * by the slug, that every creation and every change of slug reads. A slug
 * a workspace left stays its own, so an old address never leads to
 * someone else's workspace.
 */
export class SlugClaim extends Domain.Aggregate(
  "SlugClaim",
  {
    id: Slug,
    state: Schema.Union([
      Schema.TaggedStruct("Free", {}),
      Schema.TaggedStruct("Held", { workspaceId: WorkspaceId }),
    ]),
    initial: { _tag: "Free" },
    events: [SlugClaimed],
    evolve: {
      SlugClaimed: (_, e) => ({ _tag: "Held" as const, workspaceId: e.workspaceId }),
    },
  },
  { description: "One workspace slug, and the workspace that holds it." },
) {}
