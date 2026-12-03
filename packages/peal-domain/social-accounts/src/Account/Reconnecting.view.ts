import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { Details } from "./Details.view.ts";

/** The one key of the view: every workspace's accounts at once. */
export const everyWorkspace = "all";

/** An account its workspace must connect again: where, and on which platform. Ids only. */
export const ReconnectingEntry = Schema.Struct({ workspaceId: WorkspaceId, platform: Platform });

/**
 * The accounts, across every workspace, whose platform refused their
 * token or whose token ran out, until they are connected again: what the
 * staff's health page counts and lists. Only accounts in that state are
 * kept, so the view stays as small as an outage. Internal: no middleware,
 * served in process only.
 */
export class Reconnecting extends Domain.View(
  "Reconnecting",
  {
    from: [Details],
    key: Schema.Literal(everyWorkspace),
    keyOf: { Details: () => everyWorkspace },
    state: Schema.Struct({ accounts: Schema.Record(SocialAccountId, ReconnectingEntry) }),
    initial: { accounts: {} },
    evolve: {
      Details: (v, _, { source, state }) => {
        const { [source.id]: _left, ...rest } = v.accounts;
        return state?._tag === "Present" && state.reconnectNeeded
          ? {
              accounts: {
                ...rest,
                [source.id]: { workspaceId: state.workspaceId, platform: state.platform },
              },
            }
          : { accounts: rest };
      },
    },
  },
  {
    description:
      "Every workspace's accounts that must be connected again, by id, with their workspace and platform.",
  },
) {}
