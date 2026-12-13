import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ledgerWait } from "../Schedule.ts";
import { SocialAccountRefreshed } from "./RecordSocialAccountRefresh.command.ts";
import { RefreshSocialAccount } from "./RefreshSocialAccount.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountLedger } from "./SocialAccountLedger.projection.ts";
import { SocialAccountTracked } from "./TrackSocialAccount.command.ts";

/**
 * Arms each tracked social account's next refresh, under one id per social account
 * (`refresh:<socialAccountId>`) that every turn replaces: no cron scans the
 * social accounts.
 *
 * A social account's first refresh is armed once `SocialAccountLedger` has
 * written its row, which the refresh saves its counters and days into: its
 * first slot can be the instant it was tracked, before the projection has
 * written anything, and a reading with no row to go into is not kept.
 */
export class SocialAccountDeadlines extends Domain.Policy(
  "SocialAccountDeadlines",
  { from: SocialAccount, on: [SocialAccountTracked, SocialAccountRefreshed] },
  { description: "Arms each tracked social account's next refresh." },
) {}

export const SocialAccountDeadlinesLive = SocialAccountDeadlines.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;
    const ledger = yield* SocialAccountLedger.Progress;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event._tag === "SocialAccountTracked") {
        yield* ledger
          .caughtUp(
            { stream: envelope.stream, version: envelope.seq, events: [event] },
            { timeout: ledgerWait },
          )
          .pipe(
            Effect.catchTag("ConsistencyTimeout", () =>
              Effect.logWarning(
                "A social account's first refresh is armed before its ledger row was written",
                {
                  socialAccountId: source.id,
                },
              ),
            ),
          );
      }
      yield* socialAccounts.schedule(
        RefreshSocialAccount.make({ socialAccountId: source.id, due: event.next }),
        {
          at: event.next,
          commandId: `refresh:${source.id}`,
        },
      );
    });
  }),
);
