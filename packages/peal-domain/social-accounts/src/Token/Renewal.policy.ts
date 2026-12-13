import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "../Account/Account.aggregate.ts";
import { Tokens } from "../Tokens.external.ts";
import { RecordRenewal } from "./RecordRenewal.command.ts";
import { RejectToken } from "./RejectToken.command.ts";
import { RenewalDue, RenewToken } from "./RenewToken.command.ts";

/** How long to wait before asking again a platform that did not answer a renewal. */
export const retryAfter = "1 hour";

/**
 * Whenever a token set is due to be renewed unasked, have the `Tokens`
 * store renew and save it in one call, then record how it ended: renewed,
 * refused for good (the account needs reconnecting), superseded by a
 * sign-in's newer set (nothing to record), or not answered (ask again in
 * an hour, under its own deadline, `renew-retry:`, so a newer set's
 * `renew:` stays armed; a call that needs the token renews it meanwhile,
 * and the retry of a set no longer in force records nothing). A
 * redelivered event asks the store again with the same set, which answers
 * the set it saved without asking the platform twice.
 */
export class Renewal extends Domain.Policy(
  "Renewal",
  { from: Account, on: [RenewalDue] },
  {
    description:
      "Renews a token due for renewal through the Tokens store, and records the outcome.",
  },
) {}

export const RenewalLive = Renewal.toLayer(
  Effect.gen(function* () {
    const tokens = yield* Tokens;
    const accounts = yield* Account;

    return Effect.fn(function* ({ source, event }) {
      const accountId = source.id;
      const { generation } = event;
      yield* tokens.renew({ accountId, generation }).pipe(
        Effect.flatMap((renewed) => accounts.send(RecordRenewal.make({ accountId, ...renewed }))),
        Effect.catchTags({
          RenewalRefused: () =>
            accounts.send(
              RejectToken.make({ accountId, generation, cause: "renewalRefused", issuedAt: null }),
            ),
          // A sign-in's newer set: the account records it with the sign-in.
          Superseded: () => Effect.void,
          // Under its own name: `renew:` may hold a newer set's deadline by now
          // (a sign-in meanwhile), which this retry must not replace.
          PlatformUnavailable: () =>
            accounts.schedule(RenewToken.make({ accountId, generation }), {
              after: retryAfter,
              commandId: `renew-retry:${accountId}`,
            }),
        }),
      );
    });
  }),
);
