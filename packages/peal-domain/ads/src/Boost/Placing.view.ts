import * as Domain from "@alchemy.run/domain";
import { Boost, fold } from "./Boost.aggregate.ts";
import { BoostState } from "./BoostState.ts";

/**
 * What the network's adapter makes for a boost: its order (budget, run,
 * targeting, the parties of an EU audience), the objects made so far and
 * the post's target. The `Network` system's calls carry ids only and the
 * adapter reads the rest here, so no amount or audience travels in a
 * saga's history. Internal: served in process only, with no middleware.
 */
export class Placing extends Domain.View(
  "Placing",
  {
    from: [Boost],
    key: Boost,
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
  { description: "A boost as the network's adapter reads it to make its objects." },
) {}
