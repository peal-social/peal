import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { callInFlight } from "../Boost/BoostState.ts";
import { ResumeRefused } from "../Boost/ResumeBoost.command.ts";
import { Ceiling } from "../Ceiling/Ceiling.aggregate.ts";
import { commitmentOf } from "../Ceiling/CeilingState.ts";
import { CommitmentAdjusted } from "../Ceiling/CommitmentAdjusted.event.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { refusalOf } from "./Activation.decision.ts";
import { CallStarted } from "./CallStarted.event.ts";
import { StartResume } from "./StartResume.command.ts";

/**
 * The check before the request that turns a paused boost back on, decided
 * with the account's ceiling as it is now, in one step with recording that
 * request: the same as `Activation`'s. A paused boost still counts whole,
 * so no other boost took its room; but an owner may have lowered the
 * ceiling, stopped spending or the run ended since, and then nothing is
 * sent and the boost stays paused, counted (`ResumeRefused`).
 */
export class Resumption extends Domain.Decision(StartResume, {
  reads: { boost: Boost, ceiling: Ceiling },
  keyOf: (cmd) => ({ boost: cmd.boostId, ceiling: cmd.networkAccountId }),
  decide: Effect.fn(function* ({ boost, ceiling }, cmd, { now }) {
    const s = boost.state;
    if (
      s._tag !== "Asked" ||
      s.status._tag !== "Paused" ||
      s.resumeAsked === null ||
      s.stopAsked !== null ||
      s.objects.campaignId === null ||
      callInFlight(s) !== undefined
    ) {
      return [];
    }
    const modes = yield* CurrentModes;

    const refused = refusalOf(s, ceiling.state, cmd.boostId, modes, now);
    if (refused !== null) return [boost.record(ResumeRefused.make({ reason: refused }))];
    const commitment = commitmentOf(ceiling.state, cmd.boostId);
    const reopening =
      commitment !== undefined && commitment.standing === "paused"
        ? [
            ceiling.record(
              CommitmentAdjusted.make({
                boostId: cmd.boostId,
                committed: commitment.committed,
                standing: "open",
              }),
            ),
          ]
        : [];
    return [
      boost.record(CallStarted.make({ seq: s.calls.length + 1, step: "resume" })),
      ...reopening,
    ];
  }),
  reply: (_, events) => {
    const started = events.find((event) => event._tag === "CallStarted");
    return {
      call:
        started === undefined
          ? { _tag: "Stop" as const }
          : { _tag: "Go" as const, seq: started.seq },
    };
  },
}) {}
