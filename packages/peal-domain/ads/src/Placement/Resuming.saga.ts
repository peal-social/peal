import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { callsOf } from "./Calls.ts";
import { Gate } from "./Gate.ts";
import { Network } from "./Network.external.ts";
import { Resumption } from "./Resumption.decision.ts";
import { Settings } from "./Settings.ts";
import { StartResume } from "./StartResume.command.ts";

/** One resume a member asked: `<boost>@<the position of its ResumeAsked>`. */
export const ResumeId = Schema.String.pipe(Schema.brand("ResumeId"));
export type ResumeId = typeof ResumeId.Type;

/**
 * Turns a paused boost's campaign back on, once a member asked to resume
 * it: the request decided with the ceiling and recorded before it leaves
 * (`StartResume`), its end after (`EndCall`), which resumes the boost once
 * the network confirms, leaves it paused when the network refuses or says
 * it did not run, and unconfirmed when it cannot tell. Sent once: a run cut
 * short after the request left reads the campaign's state back.
 */
export class Resuming extends Domain.Saga(
  "Resuming",
  { key: ResumeId, input: { boostId: BoostId } },
  {
    description:
      "Turns a paused boost's campaign back on, once a member asked and the ceiling still allows it.",
  },
) {}

export const ResumingLive = Resuming.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const resumption = yield* Resumption;
    const network = yield* Network;
    const gate = yield* Gate;
    const settings = yield* Settings;

    return Effect.fn(function* ({ key, boostId }) {
      const { ids, settlePending, sent } = callsOf(boostId, `Resuming/${key}`, {
        boosts,
        network,
        gate,
      });
      yield* Activity.make({
        name: "resume",
        execute: Effect.gen(function* () {
          const s = yield* boosts.get(boostId);
          if (s._tag !== "Asked" || s.resumeAsked === null || s.stopAsked !== null) return;
          if ((yield* settlePending(s)) !== undefined) return;
          const campaignId = s.objects.campaignId;
          if (campaignId === null) return;
          const account = networkAccountOf(s.order.adAccountId);
          // The operator's modes as they are now, read again before the request that spends.
          const modes = yield* settings.modes;
          const { reply } = yield* resumption
            .send(StartResume.make({ boostId, networkAccountId: account }), {
              commandId: ids.start(s),
            })
            .pipe(Effect.provideService(CurrentModes, modes));
          if (reply.call._tag === "Stop") return;
          const resume = network.setRunning({
            networkAccountId: account,
            adAccountId: s.order.adAccountId,
            objectId: campaignId,
            running: true,
          });
          yield* sent(s, reply.call.seq, "resume", resume, () => campaignId);
        }).pipe(
          // A command applied before under its id: the boost is where that left it.
          Effect.catchTag("CommandIdReused", () => Effect.void),
        ),
      });
    });
  }),
);
