import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance, claimIdOf } from "./Allowance.external.ts";
import { RequestClosed } from "./CloseRequest.command.ts";
import { Day } from "./Day.aggregate.ts";
import { FreeSlot } from "./FreeSlot.command.ts";
import { Request } from "./Request.aggregate.ts";
import { ReturnUnits } from "./ReturnUnits.command.ts";
import { Slots } from "./Slots.aggregate.ts";

/**
 * Whenever a request closes, settle what it counted and free its slots:
 * units of the day given back, or billing's claim released or forgiven, as
 * `settlementOf` decided. Each command's id is derived from the request, so
 * a redelivered event settles once.
 */
export class Settling extends Domain.Policy(
  "Settling",
  { from: Request, on: [RequestClosed] },
  {
    description:
      "Gives back, keeps or forgives what a closed request counted, and frees its slots.",
  },
) {}

export const SettlingLive = Settling.toLayer(
  Effect.gen(function* () {
    const requests = yield* Request;
    const days = yield* Day;
    const slots = yield* Slots;
    const allowance = yield* Allowance;
    return Effect.fn(function* ({ source, event }) {
      const request = yield* requests.get(source);
      if (request._tag !== "Closed") return;
      for (const held of request.slots) {
        yield* (
          slots
            .send(FreeSlot.make({ slotsId: held.slotsId, holder: source.id }), {
              commandId: `free:${source.id}:${held.slotsId}`,
            })
            // A run again after a crash finds its ids applied the first time: done.
            .pipe(Effect.catchTag("CommandIdReused", () => Effect.void))
        );
      }
      if (event.settlement === "kept") return;
      if (event.regime === "daily") {
        yield* days
          .send(
            ReturnUnits.make({
              poolId: request.poolId,
              day: request.day,
              workspaceId: request.workspaceId,
              requestId: source.id,
              units: request.units,
            }),
            { commandId: `return:${source.id}` },
          )
          .pipe(Effect.catchTag("CommandIdReused", () => Effect.void));
        return;
      }
      if (event.regime !== "metered") return;
      const args = {
        claimId: claimIdOf(source.id),
        workspaceId: request.workspaceId,
        meter:
          request.use === "image" ? ("assistantImages" as const) : ("assistantRequests" as const),
        units: request.units,
      };
      yield* event.settlement === "returned" ? allowance.release(args) : allowance.forgive(args);
    });
  }),
);
