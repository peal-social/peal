import { Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { InboxApi, inWorkspace } from "#api/domain.ts";

import type { AutomationRequest } from "./rules.ts";

// A workspace's comment rules: the inbox model's automations, listed by
// `Automations`, each one's latest matches by `Matches`, and the
// commands that start, change, pause, resume and stop one, each sent once
// with its own command id. A change reads the list again.

/** What reads a workspace's comment rules again. */
export const commentRulesChanged = (workspaceId: string): readonly string[] => [
  `comment-rules:${workspaceId}`,
];

/** The workspace's rules still running or paused, oldest first (100 at most). */
export const automationsAtom = Atom.family((workspaceId: string) =>
  domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Automations({}, inWorkspace(workspaceId))
        )
      )
    )
    .pipe(Atom.withReactivity(commentRulesChanged(workspaceId)))
);

/** A rule's latest matches, newest first: what it answered or left. */
export const matchesAtom = Atom.family((key: string) => {
  const [workspaceId = "", automationId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Matches(
            { automationId: AutomationId.make(automationId) },
            inWorkspace(workspaceId)
          )
        )
      )
    )
    .pipe(Atom.withReactivity(commentRulesChanged(workspaceId)));
});

/** The key of a rule's matches. */
export const matchesKey = (workspaceId: string, automationId: string): string =>
  `${workspaceId} ${automationId}`;

/** What every command about a rule names. */
interface RuleCall {
  readonly workspaceId: string;
  readonly automationId: string;
  readonly commandId?: string;
}

/**
 * Starts a rule under the id the form drew for it: sent again after a
 * lost answer, it names the same rule.
 */
export const startAutomation = domainRuntime.fn(
  (input: RuleCall & { readonly request: AutomationRequest }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.StartAutomation(
              {
                automationId: AutomationId.make(input.automationId),
                keywords: input.request.keywords,
                reply: input.request.reply,
                scope: input.request.scope,
                workspaceId: WorkspaceId.make(input.workspaceId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(commentRulesChanged(input.workspaceId)))
);

/** Changes a rule's keywords or reply. */
export const changeAutomation = domainRuntime.fn(
  (
    input: RuleCall & {
      readonly keywords: readonly string[];
      readonly reply: string;
    }
  ) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ChangeAutomation(
              {
                automationId: AutomationId.make(input.automationId),
                keywords: input.keywords,
                reply: input.reply,
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(commentRulesChanged(input.workspaceId)))
);

/** Pauses a rule (`paused`), or sets it going again. */
export const pauseAutomation = domainRuntime.fn(
  (input: RuleCall & { readonly paused: boolean }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce((commandId) => {
          const options = { ...inWorkspace(input.workspaceId), commandId };
          const automationId = AutomationId.make(input.automationId);

          return input.paused
            ? inbox.PauseAutomation({ automationId }, options)
            : inbox.ResumeAutomation({ automationId }, options);
        }, input.commandId)
      )
    ).pipe(Reactivity.mutation(commentRulesChanged(input.workspaceId)))
);

/** Stops a rule for good. */
export const stopAutomation = domainRuntime.fn((input: RuleCall) =>
  InboxApi.Client.pipe(
    Effect.flatMap((inbox) =>
      sendOnce(
        (commandId) =>
          inbox.StopAutomation(
            {
              automationId: AutomationId.make(input.automationId),
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            { ...inWorkspace(input.workspaceId), commandId }
          ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(commentRulesChanged(input.workspaceId)))
);
