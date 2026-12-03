import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAds } from "../Permissions.ts";
import { Boost, fold } from "./Boost.aggregate.ts";
import { BoostNotFound } from "./BoostNotFound.rejection.ts";
import { BoostState } from "./BoostState.ts";

/**
 * A boost as the workspace's members read it: what was asked, what it
 * commits, where it stands, the objects made at the network and every
 * request sent there. It folds the boost's events with the boost's own
 * functions, so it says what the boost decides on.
 */
export class Details extends Domain.View(
  "Details",
  {
    from: [Boost],
    key: Boost,
    middleware: [Session],
    rejects: [MissingPermission, BoostNotFound],
    state: BoostState,
    initial: { _tag: "Absent" },
    evolve: {
      BoostRequested: (s, e) => fold.BoostRequested(s, e),
      AccountChecked: (s, e) => fold.AccountChecked(s, e),
      CallStarted: (s, e, { at }) => fold.CallStarted(s, e, at),
      CallEnded: (s, e) => fold.CallEnded(s, e),
      BoostStarted: (s, e, { at }) => fold.BoostStarted(s, e, at),
      BoostUnconfirmed: (s, e, { at }) => fold.BoostUnconfirmed(s, e, at),
      BoostFailed: (s, e, { at }) => fold.BoostFailed(s, e, at),
      BoostCompleted: (s, e, { at }) => fold.BoostCompleted(s, e, at),
      StopAsked: (s, e, { at }) => fold.StopAsked(s, e, at),
      StopNotConfirmed: (s) => fold.StopNotConfirmed(s),
      BoostStopped: (s, e, { at }) => fold.BoostStopped(s, e, at),
      PauseAsked: (s, e, { at }) => fold.PauseAsked(s, e, at),
      PauseNotConfirmed: (s) => fold.PauseNotConfirmed(s),
      BoostPaused: (s, e, { at }) => fold.BoostPaused(s, e, at),
      ResumeAsked: (s, e, { at }) => fold.ResumeAsked(s, e, at),
      ResumeNotConfirmed: (s) => fold.ResumeNotConfirmed(s),
      ResumeRefused: (s, e) => fold.ResumeRefused(s, e),
      BoostResumed: (s, e, { at }) => fold.BoostResumed(s, e, at),
    },
  },
  {
    description:
      "A boost: what was asked, what it commits against the ceiling, where it stands, and each request sent to the network. Needs ads:read.",
  },
) {}

/** A member of the boost's workspace with ads:read; a boost never asked is not found. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Asked")
        return yield* BoostNotFound.make({ boostId: request.key.id });
      yield* memberWith(readAds, state.order.workspaceId);
    }),
  ),
);
