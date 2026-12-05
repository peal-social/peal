import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import type { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import type { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { Currency } from "peal-domain-ads/Money";
import type { Network, NetworkAccountId } from "peal-domain-ads/Network";
import type { AccountFacts, ObjectKind } from "peal-domain-ads/Placement/Network.external";
import type {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Snapshot } from "peal-domain-ads/Reads/Insights";
import type { TimeZone } from "peal-domain-ads/TimeZone";
import type { NetworkManagementAdapter } from "./ManagementTypes.ts";
import type { Placed } from "./Placings.ts";
import type { SignInFailed } from "./SignInFailed.ts";

/** What every call carries: the account at its network, and the connection's token, in clear only here. */
export interface Reach {
  readonly networkAccountId: NetworkAccountId;
  readonly token: Redacted.Redacted<string>;
}

type Writes = OutcomeUnknown | NetworkRefused | NetworkUnavailable | TokenRejected;
type Reads = NetworkRefused | NetworkUnavailable | TokenRejected;

/** One ad creative's underlying post/media on its social platform, for reading and moderating ad comments. */
export interface AdStory {
  readonly adId: string;
  readonly platform: "facebook" | "instagram";
  /** Platform Page/IG account id when derivable from the creative (e.g., Page id prefix of `effective_object_story_id`). */
  readonly platformAccountId: string | null;
  /** `effective_object_story_id` (Facebook) or `effective_instagram_media_id` (Instagram). */
  readonly platformPostId: string;
  readonly createdAt: DateTime.Utc | null;
}

/** An ad account a person's sign-in reaches, as the network lists it. */
export interface ListedAccount {
  readonly networkAccountId: NetworkAccountId;
  readonly name: string;
  readonly currency: Currency;
  /** Null where the network gives none Peal can count days in: the account is offered, never connected. */
  readonly timeZone: TimeZone | null;
  readonly status: AccountStatus;
}

/**
 * A network's sign-in, which a member goes through to connect ad
 * accounts: where to send the browser (with a state Peal drew and the
 * S256 challenge of its PKCE verifier, which a network without PKCE
 * ignores), the code traded for the person's token, and the accounts that
 * token reaches. Never logs a code or a token.
 */
export interface NetworkSignIn {
  readonly authorizationUrl: (request: {
    readonly state: string;
    readonly codeChallenge: string;
    readonly redirectUri: string;
  }) => string;
  /** The person's id at the network and their token, for what the callback brought. */
  readonly exchange: (request: {
    readonly code: string;
    readonly codeVerifier: Redacted.Redacted<string>;
    readonly redirectUri: string;
  }) => Effect.Effect<
    { readonly person: string; readonly token: Redacted.Redacted<string> },
    SignInFailed | NetworkUnavailable
  >;
  /** The ad accounts the token's person may use; `complete` when the listing was read whole. */
  readonly accounts: (
    token: Redacted.Redacted<string>,
  ) => Effect.Effect<
    { readonly accounts: ReadonlyArray<ListedAccount>; readonly complete: boolean },
    Reads
  >;
}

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
  /** Makes one object, paused, from what the boost's `Placing` view holds (`placing`). */
  readonly create: (
    reach: Reach & {
      readonly boostId: BoostId;
      readonly object: ObjectKind;
      readonly parentId: string | null;
      readonly placing: Placed;
    },
  ) => Effect.Effect<{ readonly objectId: string }, Writes>;
  readonly find: (
    reach: Reach & { readonly boostId: BoostId; readonly object: ObjectKind },
  ) => Effect.Effect<
    | { readonly _tag: "Found"; readonly objectId: string }
    | { readonly _tag: "Absent" }
    | { readonly _tag: "Unknown" },
    Reads
  >;
  readonly setRunning: (
    reach: Reach & { readonly objectId: string; readonly running: boolean },
  ) => Effect.Effect<void, Writes>;
  readonly isRunning: (
    reach: Reach & { readonly objectId: string },
  ) => Effect.Effect<
    { readonly _tag: "Found"; readonly running: boolean } | { readonly _tag: "Unknown" },
    Reads
  >;
  /** The sign-in that connects its accounts. */
  readonly signIn: NetworkSignIn;
  /**
   * One read of an account for the sweep: its campaigns and the days since
   * `since` (`YYYY-MM-DD`), each ad's and each campaign's own under its id
   * (the `AccountInsights` and `PostInsights` queries read campaigns').
   */
  readonly read: (
    reach: Reach & { readonly adAccountId: AdAccountId; readonly since: string },
  ) => Effect.Effect<Snapshot, Reads>;
  /** Lists active/paused ads' underlying social posts (`effective_object_story_id` / `effective_instagram_media_id`) for inbox comment tracking. */
  readonly adStories?: (reach: Reach) => Effect.Effect<ReadonlyArray<AdStory>, Reads>;
  /** Resolves one ad's underlying social post by its platform ad id, for on-demand ad comment access. */
  readonly adStory?: (
    reach: Reach & { readonly adId: string },
  ) => Effect.Effect<AdStory | null, Reads>;
  /** Full ad hierarchy, creative, targeting, audience, lead, and conversion operations when supported. */
  readonly management?: NetworkManagementAdapter;
}

/** The adapters this server has, by network: none for a network it cannot reach. */
export class NetworkAdapters extends Context.Service<
  NetworkAdapters,
  { readonly of: (network: Network) => NetworkAdapter | undefined }
>()("Peal/Ads/NetworkAdapters") {}
