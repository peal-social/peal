import * as Domain from "@alchemy.run/domain";
import { emptyRoster, Roster, rosterEvolve } from "./Roster.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * What the server's session reads of a workspace on every request: each
 * member's role and whether it requires two-step verification. Internal: no
 * middleware, so only the in-process InternalApi serves it. Commands that
 * change it are sent with `consistency: "strong"`, so a removed member or a
 * changed role holds from the next request.
 */
export class Standing extends Domain.View(
  "Standing",
  {
    from: [Workspace],
    key: Workspace,
    state: Roster,
    initial: emptyRoster,
    evolve: rosterEvolve,
  },
  {
    description:
      "Each member's role in a workspace, and whether it requires two-step verification.",
  },
) {}
