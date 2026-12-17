import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { ReconnectAlerts } from "./ReconnectAlerts.external.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { AccountMarkedNeedsReconnect, TokenMarkedExpiringSoon } from "./SocialAccount.command.ts";

/** Alerts workspace owners and webhooks immediately whenever a connection token is expiring or broken. */
export class TokenExpiryAlerting extends Domain.Policy("TokenExpiryAlerting", {
  from: SocialAccount,
  on: [TokenMarkedExpiringSoon, AccountMarkedNeedsReconnect],
}) {}

export const TokenExpiryAlertingLive = TokenExpiryAlerting.toLayer(
  Effect.gen(function* () {
    const alerts = yield* ReconnectAlerts;

    return Effect.fn(function* ({ event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          AccountMarkedNeedsReconnect: (marked) =>
            alerts
              .notifyReconnectRequired({
                expiresAt: null,
                platform: marked.platform,
                reason: marked.reason,
                socialAccountId: marked.socialAccountId,
                workspaceId: marked.workspaceId,
              })
              .pipe(Effect.catchTag("ReconnectAlertFailed", () => Effect.void)),
          TokenMarkedExpiringSoon: (expiring) =>
            alerts
              .notifyReconnectRequired({
                expiresAt: expiring.expiresAt,
                platform: expiring.platform,
                reason: "OAuth token expires within 48 hours.",
                socialAccountId: expiring.socialAccountId,
                workspaceId: expiring.workspaceId,
              })
              .pipe(Effect.catchTag("ReconnectAlertFailed", () => Effect.void)),
        }),
      );
    });
  }),
);
