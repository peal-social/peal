import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAutomations } from "../Permissions.ts";
import { Controls, ControlsState, foldControls, initialControls } from "./Controls.aggregate.ts";

/** Live member view of a workspace's automation controls. */
export class WorkspaceControls extends Domain.View(
  "WorkspaceControls",
  {
    from: [Controls],
    key: Controls,
    state: ControlsState,
    initial: initialControls,
    middleware: [Session],
    rejects: [MissingPermission],
    evolve: {
      ControlsUpdated: (s, e) => foldControls.ControlsUpdated(s, e),
      AdAccountControlUpdated: (s, e) => foldControls.AdAccountControlUpdated(s, e),
      AllowancePauseChanged: (s, e) => foldControls.AllowancePauseChanged(s, e),
      ControlsErased: () => foldControls.ControlsErased(),
    },
  },
  {
    description:
      "Reads global and per-ad-account automation kill switches and daily raise limits. Needs automations:read.",
  },
) {}

export const WorkspaceControlsLive = WorkspaceControls.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readAutomations, request.key.id);
    }),
  ),
);

/** Internal unauthenticated view of workspace controls read by the execution dispatcher. */
export class InternalControls extends Domain.View(
  "InternalControls",
  {
    from: [Controls],
    key: Controls,
    state: ControlsState,
    initial: initialControls,
    evolve: {
      ControlsUpdated: (s, e) => foldControls.ControlsUpdated(s, e),
      AdAccountControlUpdated: (s, e) => foldControls.AdAccountControlUpdated(s, e),
      AllowancePauseChanged: (s, e) => foldControls.AllowancePauseChanged(s, e),
      ControlsErased: () => foldControls.ControlsErased(),
    },
  },
  {
    description: "Internal read view of workspace automation kill switches and limits.",
  },
) {}
