import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AccountAdded } from "./AccountAdded.event.ts";
import { AutomationListed, AutomationUnlisted } from "./AutomationListed.event.ts";
import { EraseWorkspace, WorkspaceErased } from "./EraseWorkspace.command.ts";

export const WorkspaceState = Schema.Struct({
  /** Every account a thread of the workspace was followed on. */
  accounts: Schema.Array(ChannelId),
  /** The automations started and not ended. */
  automations: Schema.Array(AutomationId),
  /** Every automation the workspace ever started, ended ones too: what erasing it removes. */
  started: Schema.Array(AutomationId),
  erased: Schema.Boolean,
});
export type WorkspaceState = typeof WorkspaceState.Type;

/** The most automations a workspace keeps running or paused. */
export const maxAutomations = 100;

/**
 * What the inbox keeps of one workspace as a whole: the accounts it
 * follows, its automations and their count, and, once erased, that it was,
 * so nothing of it is followed again.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { accounts: [], automations: [], started: [], erased: false },
    events: [AccountAdded, AutomationListed, AutomationUnlisted],
    commands: [EraseWorkspace],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWorkspace: (s) =>
        s.erased ? [] : [new WorkspaceErased({ accounts: s.accounts, automations: s.started })],
    },
    evolve: {
      AccountAdded: (s, e) => (s.accounts.includes(e.accountId) ? s : { ...s, accounts: [...s.accounts, e.accountId] }),
      AutomationListed: (s, e) =>
        s.automations.includes(e.automationId)
          ? s
          : { ...s, automations: [...s.automations, e.automationId], started: [...s.started, e.automationId] },
      AutomationUnlisted: (s, e) => ({ ...s, automations: s.automations.filter((id) => id !== e.automationId) }),
      WorkspaceErased: (s) => ({ ...s, erased: true, accounts: [], automations: [], started: [] }),
    },
  },
  { description: "A workspace as the inbox holds it: its accounts, its automations, and whether it was erased." },
) {}
