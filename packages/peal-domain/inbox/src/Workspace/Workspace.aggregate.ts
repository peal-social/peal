import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { SocialAccountAdded } from "./SocialAccountAdded.event.ts";
import { AutomationListed, AutomationUnlisted } from "./AutomationListed.event.ts";
import { EraseWorkspace, WorkspaceErased } from "./EraseWorkspace.command.ts";

export const WorkspaceState = Schema.Struct({
  /** Every social account a thread of the workspace was followed on. */
  socialAccounts: Schema.Array(SocialAccountId),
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
 * What the inbox keeps of one workspace as a whole: the social accounts it
 * follows, its automations and their count, and, once erased, that it was,
 * so nothing of it is followed again.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { socialAccounts: [], automations: [], started: [], erased: false },
    events: [SocialAccountAdded, AutomationListed, AutomationUnlisted],
    commands: [EraseWorkspace],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWorkspace: (s) =>
        s.erased ? [] : [new WorkspaceErased({ socialAccounts: s.socialAccounts, automations: s.started })],
    },
    evolve: {
      SocialAccountAdded: (s, e) => (s.socialAccounts.includes(e.socialAccountId) ? s : { ...s, socialAccounts: [...s.socialAccounts, e.socialAccountId] }),
      AutomationListed: (s, e) =>
        s.automations.includes(e.automationId)
          ? s
          : { ...s, automations: [...s.automations, e.automationId], started: [...s.started, e.automationId] },
      AutomationUnlisted: (s, e) => ({ ...s, automations: s.automations.filter((id) => id !== e.automationId) }),
      WorkspaceErased: (s) => ({ ...s, erased: true, socialAccounts: [], automations: [], started: [] }),
    },
  },
  { description: "A workspace as the inbox holds it: its social accounts, its automations, and whether it was erased." },
) {}
