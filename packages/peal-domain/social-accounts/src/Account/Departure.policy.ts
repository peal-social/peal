import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance, reservationOf } from "../Allowance.external.ts";
import { Tokens } from "../Tokens.external.ts";
import { Account } from "./Account.aggregate.ts";
import { Claim } from "./Claim.aggregate.ts";
import { AccountDisconnected } from "./DisconnectAccount.command.ts";
import { ForgetAccount } from "./ForgetAccount.command.ts";
import { AccountRefused } from "./RefuseAccount.command.ts";
import { ReleaseClaim } from "./ReleaseClaim.command.ts";

/** How long an account that left is kept before it is removed: every model has heard it go by then. */
export const forgetAfter = "1 day";

/**
 * Whenever an account leaves its workspace or is turned away, let go of
 * what it held: its claim, so the platform account can be connected again
 * as a new account; its token sets, deleted (and revoked) by the store;
 * its place in the plan, when it had one; then forget it a day later (at
 * once when its workspace is erased). An
 * account that moved hands its token sets and its place to the account it
 * became instead, and lets them go when that account has left already.
 * Each step is safe to run again: the claim is released once, the store
 * and billing are idempotent, and the deadline has one id per account.
 */
export class Departure extends Domain.Policy(
  "Departure",
  { from: Account, on: [AccountRefused, AccountDisconnected] },
  {
    description:
      "Frees what an account that left held: its claim, its tokens and its place in the plan.",
  },
) {}

export const DepartureLive = Departure.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;
    const claims = yield* Claim;
    const tokens = yield* Tokens;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ source, event }) {
      const accountId = source.id;
      yield* claims.send(ReleaseClaim.make({ claim: event.claim, accountId }));
      const movedTo = event._tag === "AccountDisconnected" ? event.movedTo : null;
      if (movedTo !== null) {
        // Its tokens and its place follow it to the account it became.
        yield* tokens.rebind({ from: accountId, to: movedTo.accountId });
        yield* allowance.transfer({
          from: reservationOf(accountId),
          to: reservationOf(movedTo.accountId),
          workspaceId: movedTo.workspaceId,
        });
        // The account it became may have left already, its own departure run
        // before anything was handed to it: then what was just handed is let
        // go here. Read after the handover, so a departure that comes later
        // finds it handed and lets it go itself.
        const arrived = yield* accounts.get(movedTo.accountId);
        if (arrived._tag === "Gone") {
          yield* tokens.discard({ accountId: movedTo.accountId });
          yield* allowance.release({
            reservation: reservationOf(movedTo.accountId),
            workspaceId: movedTo.workspaceId,
          });
        }
      } else {
        yield* tokens.discard({ accountId });
        // A refused account never got a place.
        if (event._tag === "AccountDisconnected")
          yield* allowance.release({
            reservation: reservationOf(accountId),
            workspaceId: event.workspaceId,
          });
      }
      // A workspace's erasure forgets its accounts at once: the other models erase it themselves.
      const erased = event._tag === "AccountDisconnected" && event.cause === "workspaceErased";
      yield* accounts.schedule(ForgetAccount.make({ accountId }), {
        after: erased ? "0 seconds" : forgetAfter,
        commandId: `forget:${accountId}`,
      });
    });
  }),
);
