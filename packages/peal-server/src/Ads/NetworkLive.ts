import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import type { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { networkOf, type NetworkAccountId } from "peal-domain-ads/Network";
import { Network } from "peal-domain-ads/Placement/Network.external";
import { NetworkUnavailable, TokenRejected } from "peal-domain-ads/Placement/NetworkErrors";
import { ConnectionTokens } from "./ConnectionTokens.ts";
import { type NetworkAdapter, NetworkAdapters, type Reach } from "./NetworkAdapter.ts";
import { Placings } from "./Placings.ts";

/**
 * Finds what a call to one ad account needs: the network's adapter, and
 * the token of the connection the account's own workspace reaches it
 * through (never another workspace's that connected the same account at
 * the network). The connection is the one the `AccountLedger` projection
 * wrote, which lags its event by up to its batch's wait: an account not
 * found there yet is unavailable for now, and the caller tries again.
 * A connection with no token this keyring opens is a refused token: its
 * person signs in again.
 */
export class Reaching extends Context.Service<
  Reaching,
  {
    readonly reach: (
      networkAccountId: NetworkAccountId,
      adAccountId: AdAccountId,
    ) => Effect.Effect<
      { readonly adapter: NetworkAdapter; readonly reach: Reach },
      NetworkUnavailable | TokenRejected
    >;
  }
>()("Peal/Ads/Reaching") {}

export const ReachingLive = Layer.effect(
  Reaching,
  Effect.gen(function* () {
    const adapters = yield* NetworkAdapters;
    const index = yield* AccountIndex;
    const tokens = yield* ConnectionTokens;

    return Reaching.of({
      reach: (networkAccountId, adAccountId) =>
        Effect.gen(function* () {
          const adapter = adapters.of(networkOf(networkAccountId));
          if (adapter === undefined)
            return yield* NetworkUnavailable.make({ code: "noAdapter", retryAfterMillis: null });
          const row = (yield* index.reaching(networkAccountId)).find(
            (each) => each.adAccountId === adAccountId,
          );
          if (row === undefined)
            return yield* NetworkUnavailable.make({
              code: "accountNotFound",
              retryAfterMillis: null,
            });
          const token = yield* tokens.current(row.connectionId);
          if (Option.isNone(token)) return yield* TokenRejected.make();

          return { adapter, reach: { networkAccountId, token: token.value } };
        }),
    });
  }),
);

/**
 * The model's `Network`, over the server's adapters. It orders nothing:
 * the placement and the sweep call it inside the account's `Gate`. A
 * write that fails before it reaches the adapter (no adapter, no token)
 * fails as a refusal or for now, never as a lost answer: nothing left.
 */
export const NetworkLive = Network.toLayer(
  Effect.gen(function* () {
    const reaching = yield* Reaching;
    const placings = yield* Placings;

    return {
      describe: ({ networkAccountId, adAccountId }) =>
        Effect.flatMap(reaching.reach(networkAccountId, adAccountId), ({ adapter, reach }) =>
          adapter.describe(reach),
        ),
      create: ({ networkAccountId, adAccountId, boostId, object, parentId }) =>
        Effect.gen(function* () {
          const { adapter, reach } = yield* reaching.reach(networkAccountId, adAccountId);
          // What to make is read when it is made: no amount or audience in the saga's history.
          const placing = yield* placings.of(boostId);
          return yield* adapter.create({ ...reach, boostId, object, parentId, placing });
        }),
      find: ({ networkAccountId, adAccountId, boostId, object }) =>
        Effect.flatMap(reaching.reach(networkAccountId, adAccountId), ({ adapter, reach }) =>
          adapter.find({ ...reach, boostId, object }),
        ),
      setRunning: ({ networkAccountId, adAccountId, objectId, running }) =>
        Effect.flatMap(reaching.reach(networkAccountId, adAccountId), ({ adapter, reach }) =>
          adapter.setRunning({ ...reach, objectId, running }),
        ),
      isRunning: ({ networkAccountId, adAccountId, objectId }) =>
        Effect.flatMap(reaching.reach(networkAccountId, adAccountId), ({ adapter, reach }) =>
          adapter.isRunning({ ...reach, objectId }),
        ),
    };
  }),
);
