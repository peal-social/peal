import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { Automation, AutomationState, foldAutomation } from "./Automation.aggregate.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";

/** Live read view of one automation rule, scoped to its workspace. */
export class AutomationDetails extends Domain.View(
  "AutomationDetails",
  {
    from: [Automation],
    key: Automation,
    state: AutomationState,
    initial: { _tag: "Absent" },
    middleware: [Session],
    rejects: [MissingPermission, AutomationNotFound],
    evolve: {
      AutomationCreated: (s, e, { at }) => foldAutomation.AutomationCreated(s, e, at),
      AutomationUpdated: (s, e, { at }) => foldAutomation.AutomationUpdated(s, e, at),
      AutomationActivated: (s, e, { at }) => foldAutomation.AutomationActivated(s, e, at),
      AutomationPaused: (s, e, { at }) => foldAutomation.AutomationPaused(s, e, at),
      AutomationDeleted: (s, e, { at }) => foldAutomation.AutomationDeleted(s, e, at),
      AutomationErased: () => foldAutomation.AutomationErased(),
    },
  },
  {
    description:
      "Reads one automation rule's current configuration, status, and optimistic concurrency version. Needs automations:read.",
  },
) {}

/** Authorizes reads of `AutomationDetails` to members of the owning workspace. */
export const AutomationDetailsLive = AutomationDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Present") {
        return yield* AutomationNotFound.make({ automationId: request.key.id });
      }
      yield* memberWith(readAutomations, state.workspaceId);
    }),
  ),
);
