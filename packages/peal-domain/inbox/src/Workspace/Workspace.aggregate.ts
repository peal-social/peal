import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberInPerson } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { AutomationId } from "../Automation/Automation.id.ts";
import { manageMessages } from "../Permissions.ts";
import { AllowApplication, ApplicationAllowed } from "./AllowApplication.command.ts";
import { AutomationListed, AutomationUnlisted } from "./AutomationListed.event.ts";
import { ApplicationDisallowed, DisallowApplication } from "./DisallowApplication.command.ts";
import { EraseWorkspace, WorkspaceErased } from "./EraseWorkspace.command.ts";
import { SocialAccountAdded } from "./SocialAccountAdded.event.ts";

export const WorkspaceState = Schema.Struct({
  /** Every social account a thread of the workspace was followed on, or whose messages it turned on. */
  socialAccounts: Schema.Array(SocialAccountId),
  /** The automations started and not ended. */
  automations: Schema.Array(AutomationId),
  /** Every automation the workspace ever started, ended ones too: what erasing it removes. */
  started: Schema.Array(AutomationId),
  /** The applications (OAuth client ids) allowed to read and send its messages. */
  applications: Schema.Array(Schema.String),
  erased: Schema.Boolean,
});
export type WorkspaceState = typeof WorkspaceState.Type;

/** The most automations a workspace keeps running or paused. */
export const maxAutomations = 100;

/** A member who may manage the workspace's messages, in person. */
const managing = Effect.fn(function* (workspaceId: WorkspaceId) {
  yield* memberActing(manageMessages, workspaceId);
  return yield* memberInPerson(manageMessages, workspaceId);
});

/**
 * What the inbox keeps of one workspace as a whole: the social accounts it
 * follows, its automations and their count, the applications allowed to
 * its messages, and, once erased, that it was, so nothing of it is followed
 * again.
 */
export class Workspace extends Domain.Aggregate(
  "Workspace",
  {
    id: WorkspaceId,
    state: WorkspaceState,
    initial: { socialAccounts: [], automations: [], started: [], applications: [], erased: false },
    events: [SocialAccountAdded, AutomationListed, AutomationUnlisted],
    commands: [EraseWorkspace, AllowApplication, DisallowApplication],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWorkspace: (s) =>
        s.erased
          ? []
          : [WorkspaceErased.make({ socialAccounts: s.socialAccounts, automations: s.started })],
      AllowApplication: Effect.fn(function* (s, cmd) {
        yield* managing(cmd.workspaceId);

        return s.erased || s.applications.includes(cmd.clientId)
          ? []
          : [ApplicationAllowed.make({ clientId: cmd.clientId })];
      }),
      DisallowApplication: Effect.fn(function* (s, cmd) {
        yield* managing(cmd.workspaceId);

        return s.applications.includes(cmd.clientId)
          ? [ApplicationDisallowed.make({ clientId: cmd.clientId })]
          : [];
      }),
    },
    evolve: {
      SocialAccountAdded: (s, e) =>
        s.socialAccounts.includes(e.socialAccountId)
          ? s
          : { ...s, socialAccounts: [...s.socialAccounts, e.socialAccountId] },
      AutomationListed: (s, e) =>
        s.automations.includes(e.automationId)
          ? s
          : {
              ...s,
              automations: [...s.automations, e.automationId],
              started: [...s.started, e.automationId],
            },
      AutomationUnlisted: (s, e) => ({
        ...s,
        automations: s.automations.filter((id) => id !== e.automationId),
      }),
      ApplicationAllowed: (s, e) => ({ ...s, applications: [...s.applications, e.clientId] }),
      ApplicationDisallowed: (s, e) => ({
        ...s,
        applications: s.applications.filter((id) => id !== e.clientId),
      }),
      WorkspaceErased: (s) => ({
        ...s,
        erased: true,
        socialAccounts: [],
        automations: [],
        started: [],
        applications: [],
      }),
    },
  },
  {
    description:
      "A workspace as the inbox holds it: its social accounts, its automations, the applications allowed to its messages, and whether it was erased.",
  },
) {}
