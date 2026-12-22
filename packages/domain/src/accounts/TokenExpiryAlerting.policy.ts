import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { retryPolicyDelivery } from "../shared/PolicyRetry.ts";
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

    return Effect.fn(function* ({ envelope, event }) {
      const eventId = `seq-${String(envelope.seq)}-${String(DateTime.toEpochMillis(envelope.at))}`;

      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          AccountMarkedNeedsReconnect: (marked) =>
            retryPolicyDelivery(
              "TokenExpiryAlerting.notifyReconnectRequired",
              {
                platform: marked.platform,
                socialAccountId: marked.socialAccountId,
                workspaceId: marked.workspaceId,
              },
              alerts.notifyReconnectRequired({
                eventId,
                expiresAt: null,
                platform: marked.platform,
                reason: marked.reason,
                socialAccountId: marked.socialAccountId,
                workspaceId: marked.workspaceId,
              }),
            ),
          TokenMarkedExpiringSoon: (expiring) =>
            retryPolicyDelivery(
              "TokenExpiryAlerting.notifyReconnectRequired",
              {
                platform: expiring.platform,
                socialAccountId: expiring.socialAccountId,
                workspaceId: expiring.workspaceId,
              },
              alerts.notifyReconnectRequired({
                eventId,
                expiresAt: expiring.expiresAt,
                platform: expiring.platform,
                reason: `OAuth token expires on ${DateTime.formatIso(expiring.expiresAt)}. Reconnect before scheduled posts run.`,
                socialAccountId: expiring.socialAccountId,
                workspaceId: expiring.workspaceId,
              }),
            ),
        }),
      );
    });
  }),
);
