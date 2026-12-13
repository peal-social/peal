import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { manageApprovals } from "../Permissions.ts";
import { Approvals, ApprovalsChosen, ChooseApprovals } from "./ChooseApprovals.command.ts";

/**
 * A workspace's publishing settings: which of its posts wait for an
 * approval. Every decision that gives a post its time reads it.
 */
export class Settings extends Domain.Aggregate(
  "Settings",
  {
    id: WorkspaceId,
    state: Schema.Struct({ approvals: Approvals }),
    initial: { approvals: "never" },
    commands: [ChooseApprovals],
    keyOf: (command) => command.workspaceId,
    decide: {
      ChooseApprovals: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageApprovals, cmd.workspaceId);

        return s.approvals === cmd.approvals
          ? []
          : [ApprovalsChosen.make({ approvals: cmd.approvals })];
      }),
    },
    evolve: {
      ApprovalsChosen: (_, e) => ({ approvals: e.approvals }),
    },
    reply: {
      ChooseApprovals: (s) => ({ approvals: s.approvals }),
    },
  },
  { description: "A workspace's publishing settings: which of its posts wait for an approval." },
) {}
