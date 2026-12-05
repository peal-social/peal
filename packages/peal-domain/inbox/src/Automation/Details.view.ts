import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { readInbox } from "../Permissions.ts";
import { Automation, AutomationState, fold } from "./Automation.aggregate.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";

/**
 * An automation as its workspace's members read it: where it answers, its
 * keywords and reply, whether it is paused, today's count, the comments it
 * answered or left (by id), or why it ended. The digests of the people it
 * answered are part of its state, never shown by a surface.
 */
export class Details extends Domain.View(
  "Details",
  {
    from: [Automation],
    key: Automation,
    middleware: [Session],
    rejects: [MissingPermission, AutomationNotFound],
    state: AutomationState,
    initial: { _tag: "Absent" },
    evolve: {
      AutomationStarted: (s, e, { at }) => fold.AutomationStarted(s, e, at),
      AutomationChanged: (s, e) => fold.AutomationChanged(s, e),
      AutomationPaused: (s) => fold.AutomationPaused(s),
      AutomationResumed: (s, e) => fold.AutomationResumed(s, e),
      AutomationEnded: (s, e, { at }) => fold.AutomationEnded(s, e, at),
      AutomationTriggered: (s, e, { at }) => fold.AutomationTriggered(s, e, at),
      AutomationSkipped: (s, e) => fold.AutomationSkipped(s, e),
      AutomationDmTriggered: (s, e, { at }) => fold.AutomationDmTriggered(s, e, at),
    },
  },
  {
    description:
      "An automation: where it answers, its keywords and reply, whether it is paused, today's replies and the comments it answered or left, or why it ended. Needs inbox:read.",
  },
) {}

/** A member of the automation's workspace with inbox:read. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag === "Absent")
        return yield* AutomationNotFound.make({ automationId: request.key.id });
      yield* memberActing(readInbox, state.workspaceId);
    }),
  ),
);
