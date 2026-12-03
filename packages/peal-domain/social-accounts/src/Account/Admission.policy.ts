import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance, reservationOf } from "../Allowance.external.ts";
import { Account } from "./Account.aggregate.ts";
import { AdmitAccount } from "./AdmitAccount.command.ts";
import { AccountRequested } from "./ConnectAccount.command.ts";
import { RefuseAccount } from "./RefuseAccount.command.ts";

/**
 * Whenever a sign-in adds an account, ask billing for its place in the
 * plan, then let it in or turn it away. The reservation is named after the
 * account, so a redelivered event asks for the same place and gets the
 * same answer, and the commands it sends take ids from the event. An
 * account removed while billing answered (a data deletion, an erasure) is
 * no longer waiting: its place, held too late for `Departure` to release,
 * is released here.
 */
export class Admission extends Domain.Policy(
  "Admission",
  { from: Account, on: [AccountRequested] },
  {
    description:
      "Asks billing for a new account's place in the plan, then lets it in or turns it away.",
  },
) {}

export const AdmissionLive = Admission.toLayer(
  Effect.gen(function* () {
    const allowance = yield* Allowance;
    const accounts = yield* Account;
    return Effect.fn(function* ({ source, event }) {
      const accountId = source.id;
      const reservation = reservationOf(accountId);
      yield* allowance
        .reserve({ reservation, workspaceId: event.workspaceId, platform: event.platform })
        .pipe(
          Effect.andThen(accounts.send(AdmitAccount.make({ accountId }))),
          Effect.flatMap((admitted) =>
            admitted.events.length === 0
              ? allowance.release({ reservation, workspaceId: event.workspaceId })
              : Effect.void,
          ),
          Effect.catchTags({
            LimitReached: () =>
              accounts.send(RefuseAccount.make({ accountId, reason: "planLimit" })),
            PaymentRequired: () =>
              accounts.send(RefuseAccount.make({ accountId, reason: "paymentRequired" })),
          }),
        );
    });
  }),
);
