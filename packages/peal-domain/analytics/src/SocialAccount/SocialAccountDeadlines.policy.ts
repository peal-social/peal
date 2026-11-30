import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountRefreshed } from "./RecordSocialAccountRefresh.command.ts";
import { RefreshSocialAccount } from "./RefreshSocialAccount.command.ts";
import { SocialAccountTracked } from "./TrackSocialAccount.command.ts";

/**
 * Arms each tracked social account's next refresh, under one id per social account
 * (`refresh:<socialAccountId>`) that every turn replaces: no cron scans the
 * social accounts.
 */
export class SocialAccountDeadlines extends Domain.Policy(
  "SocialAccountDeadlines",
  { from: SocialAccount, on: [SocialAccountTracked, SocialAccountRefreshed] },
  { description: "Arms each tracked social account's next refresh." },
) {}

export const SocialAccountDeadlinesLive = SocialAccountDeadlines.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;
    return Effect.fn(function* ({ source, event }) {
      yield* socialAccounts.schedule(new RefreshSocialAccount({ socialAccountId: source.id, due: event.next }), {
        at: event.next,
        commandId: `refresh:${source.id}`,
      });
    });
  }),
);
