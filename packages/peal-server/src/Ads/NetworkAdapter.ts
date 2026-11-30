import type { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import type { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { Network, NetworkAccountId } from "peal-domain-ads/Network";
import type { AccountFacts, ObjectKind } from "peal-domain-ads/Placement/Network.external";
import type {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Snapshot } from "peal-domain-ads/Reads/Insights";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

/** What every call carries: the account at its network, and the connection's token, in clear only here. */
export interface Reach {
  readonly networkAccountId: NetworkAccountId;
  readonly token: Redacted.Redacted<string>;
}

type Writes = OutcomeUnknown | NetworkRefused | NetworkUnavailable | TokenRejected;
type Reads = NetworkRefused | NetworkUnavailable | TokenRejected;

/**
 * One ad network as the server speaks to it, below the model's `Network`
 * external system: the same operations, with the token the server found,
 * plus the read the sweep makes (`read`). An adapter never logs a token or
 * a network's message, and answers its refusals with the model's errors,
 * by code. It orders nothing: the model's `Gate` does.
 */
export interface NetworkAdapter {
  readonly network: Network;
  readonly describe: (reach: Reach) => Effect.Effect<AccountFacts, Reads>;
  readonly create: (
    reach: Reach & { readonly boostId: BoostId; readonly object: ObjectKind; readonly parentId: string | null },
  ) => Effect.Effect<{ readonly objectId: string }, Writes>;
  readonly find: (
    reach: Reach & { readonly boostId: BoostId; readonly object: ObjectKind },
  ) => Effect.Effect<
    { readonly _tag: "Found"; readonly objectId: string } | { readonly _tag: "Absent" } | { readonly _tag: "Unknown" },
    Reads
  >;
  readonly setRunning: (reach: Reach & { readonly objectId: string; readonly running: boolean }) => Effect.Effect<void, Writes>;
  readonly isRunning: (
    reach: Reach & { readonly objectId: string },
  ) => Effect.Effect<{ readonly _tag: "Found"; readonly running: boolean } | { readonly _tag: "Unknown" }, Reads>;
  /** One read of an account for the sweep: its campaigns and the days since `since` (`YYYY-MM-DD`). */
  readonly read: (reach: Reach & { readonly adAccountId: AdAccountId; readonly since: string }) => Effect.Effect<Snapshot, Reads>;
}

/** The adapters this server has, by network: none for a network it cannot reach. */
export class NetworkAdapters extends Context.Service<
  NetworkAdapters,
  { readonly of: (network: Network) => NetworkAdapter | undefined }
>()("Peal/Ads/NetworkAdapters") {}
