import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance, reservationOf } from "../Allowance.external.ts";
import { Account } from "./Account.aggregate.ts";
import { AdmitAccount } from "./AdmitAccount.command.ts";
import { AccountRequested } from "./ConnectAccount.command.ts";
import { RefuseAccount } from "./RefuseAccount.command.ts";

/**
 * Whenever a sign-in adds an account, ask billing for its place in the
 * plan, then let it in or turn it away. Before reserving, check that the
 * account is still `Pending`: a redelivery after the account was admitted
 * and later disconnected (`Gone`) must never reserve a fresh place, while a
 * redelivery after a crash between `reserve` and `AdmitAccount` on a `Gone`
 * account still releases the late reservation when `AdmitAccount` never
 * committed (`events.length === 0`). An account removed while billing
 * answered (a data deletion, an erasure) is no longer waiting: its place,
 * held too late for `Departure` to release, is released here.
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
      const admit = accounts
        .send(AdmitAccount.make({ accountId }), { commandId: `admit:${accountId}` })
        .pipe(Effect.orDie);
      const releaseIfNotAdmitted = (admitted: { readonly events: ReadonlyArray<unknown> }) =>
        admitted.events.length === 0
          ? allowance.release({ reservation, workspaceId: event.workspaceId })
          : Effect.void;
      const account = yield* accounts.get(source);
      if (account._tag === "Connected") return;
      if (account._tag === "Absent") {
        yield* allowance.release({ reservation, workspaceId: event.workspaceId });
        return;
      }
      if (account._tag === "Gone") {
        const admitted = yield* admit;
        yield* releaseIfNotAdmitted(admitted);
        return;
      }
      yield* allowance
        .reserve({ reservation, workspaceId: event.workspaceId, platform: event.platform })
        .pipe(
          Effect.andThen(admit),
          Effect.flatMap(releaseIfNotAdmitted),
          Effect.catchTags({
            LimitReached: () =>
              accounts
                .send(RefuseAccount.make({ accountId, reason: "planLimit" }), {
                  commandId: `refuse:${accountId}`,
                })
                .pipe(Effect.orDie),
            PaymentRequired: () =>
              accounts
                .send(RefuseAccount.make({ accountId, reason: "paymentRequired" }), {
                  commandId: `refuse:${accountId}`,
                })
                .pipe(Effect.orDie),
          }),
        );
    });
  }),
);
