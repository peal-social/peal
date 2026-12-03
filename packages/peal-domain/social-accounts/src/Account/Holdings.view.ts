import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Details } from "./Details.view.ts";

/**
 * The ids of the accounts a workspace holds, waiting or connected: what a
 * workspace's erasure removes. Ids only, no middleware: internal, served
 * in process to the server alone, never to a member (who reads `Roster`).
 */
export class Holdings extends Domain.View(
  "Holdings",
  {
    from: [Details],
    key: WorkspaceId,
    keyOf: {
      Details: ({ state }) =>
        state === null || state._tag === "Unknown" ? undefined : state.workspaceId,
    },
    state: Schema.Struct({ accounts: Schema.Array(SocialAccountId) }),
    initial: { accounts: [] },
    evolve: {
      Details: (v, _, { source, state }) => {
        const others = v.accounts.filter((id) => id !== source.id);
        return { accounts: state?._tag === "Present" ? [...others, source.id] : others };
      },
    },
  },
  { description: "The ids of the accounts each workspace holds, for its erasure." },
) {}
