import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import type { NetworkAccountId } from "peal-domain-ads/Network";
import { Gate, Lost, NotTaken } from "peal-domain-ads/Placement/Gate";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { vaultKeyOf } from "./ConnectionTokens.ts";

// Meta's deauthorize and data deletion callbacks, as they reach the ad
// connections: the ads sign-in runs on Meta's main app, so a request
// through the `facebook` app about a user reaches the connections that
// user signed in with too. Their tokens are in the social accounts' vault
// under keys of their own (`ads-connection:<id>`), each sealed with its
// person (`Secret.grant`), so `TokenVault.holdersOf` finds them beside the
// social accounts; these split them out and act on them in the ads model.

const prefix = "ads-connection:";

/** A holder `TokenVault.holdersOf` answered, split: a social account, or an ad connection. */
export const splitHolders = <H extends { readonly accountId: SocialAccountId }>(
  holders: ReadonlyArray<H>,
) => ({
  accounts: holders.filter((each) => !each.accountId.startsWith(prefix)),
  connections: holders
    .values()
    .filter((each) => each.accountId.startsWith(prefix))
    .map((each) => ({
      ...each,
      connectionId: ConnectionId.make(each.accountId.slice(prefix.length)),
    }))
    .toArray(),
});

/**
 * The user removed Peal at Meta: each connection whose token they granted
 * no longer works, and is recorded so (`RejectToken`: its accounts are not
 * read, nor its boosts placed, until the person signs in again), unless it
 * was signed in again after the request was made. Nothing is deleted.
 */
export const deauthorizeConnections = (
  connections: ReadonlyArray<{ readonly connectionId: ConnectionId; readonly savedAt: Date }>,
  issuedAt: DateTime.Utc | null,
) =>
  Effect.gen(function* () {
    const ads = yield* AdsInternalApi.Client;
    for (const { connectionId, savedAt } of connections) {
      if (issuedAt !== null && savedAt.getTime() > DateTime.toEpochMillis(issuedAt)) continue;
      yield* ads
        .RejectToken(
          { connectionId },
          { commandId: `deauthorized:${connectionId}:${savedAt.getTime()}` },
        )
        .pipe(Effect.orDie);
    }
  });

/**
 * Runs `drop` holding the ads' gate of every account `accounts` names, in
 * the order of their ids (so two drops never wait on each other): no
 * placement, pause or read of one of them runs meanwhile, and none that
 * starts after finds the token. A gate that does not give its turn after
 * its retries leaves the drop to go ahead without it: the person's
 * request outranks a call that was not running.
 */
export const holdingAccounts = <A, E, R>(
  gate: Gate["Service"],
  accounts: ReadonlyArray<NetworkAccountId>,
  drop: Effect.Effect<A, E, R>,
) =>
  [...new Set(accounts)].toSorted().reduceRight(
    (inner: Effect.Effect<A, E, R>, account) =>
      gate.serial(account, inner).pipe(
        Effect.catch((error): Effect.Effect<A, E, R> => {
          if (Schema.is(NotTaken)(error)) return inner;
          // The turn ended while the drop ran: it ran, or will be asked for again.
          if (Schema.is(Lost)(error))
            return Effect.die(new Error("the ads' gate lost a token's drop"));
          return Effect.fail(error);
        }),
      ),
    drop,
  );

/**
 * The user asked Meta for their data to be deleted: each connection they
 * granted loses its token (the person's grant at Meta, the one personal
 * thing Peal keeps of the connection), and is recorded as needing its
 * person. The token is dropped holding the gate of every ad account the
 * connection reaches, so no placement running then finishes with it, and
 * none after finds it. Its accounts' numbers are the advertiser's, not
 * the person's, and stay; boosts running at Meta are Meta's to stop, as
 * the user took Peal's access away.
 */
export const eraseConnections = (
  connections: ReadonlyArray<{ readonly connectionId: ConnectionId }>,
  code: string,
) =>
  Effect.gen(function* () {
    const ads = yield* AdsInternalApi.Client;
    const vault = yield* TokenVault;
    const index = yield* AccountIndex;
    const gate = yield* Gate;
    for (const { connectionId } of connections) {
      const reached = yield* index.ofConnection(connectionId);
      yield* holdingAccounts(
        gate,
        reached.map((row) => row.networkAccountId),
        vault.discard(vaultKeyOf(connectionId)),
      );
      yield* ads
        .RejectToken({ connectionId }, { commandId: `data-deletion:${code}:${connectionId}` })
        .pipe(Effect.orDie);
    }
  });
