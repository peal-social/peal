import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { ResumeAsked } from "../Boost/ResumeBoost.command.ts";
import { ResumeId, Resuming } from "./Resuming.saga.ts";

/** Whenever a member asks to resume a boost, decide and tell the network; one run per ask. */
export class Resumes extends Domain.Policy(
  "Resumes",
  { from: Boost, on: [ResumeAsked] },
  {
    description:
      "Starts turning a paused boost's campaign back on once a member asks to resume it.",
  },
) {}

export const ResumesLive = Resumes.toLayer(
  Effect.gen(function* () {
    const resuming = yield* Resuming;

    return Effect.fn(function* ({ source, envelope }) {
      yield* resuming.start(ResumeId.make(`${source.id}@${envelope.seq}`), { boostId: source.id });
    });
  }),
);
