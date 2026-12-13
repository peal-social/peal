import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import type { Network } from "peal-domain-ads/Network";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";

/**
 * Where a connection's token is kept in the social accounts' vault: its own
 * key, which no social account id can take (theirs never start so). The
 * vault seals it for that key, so a sealed token copied under another key
 * does not open.
 */
export const vaultKeyOf = (connectionId: ConnectionId): SocialAccountId =>
  SocialAccountId.make(`ads-connection:${connectionId}`);

// The vault records the platform a set is for, to find its renewal adapter;
// an ad connection's token is renewed by signing in again, so this only
// names the company that issued it.
const vaultPlatformByNetwork: Readonly<
  Record<Network, "facebook" | "youtube" | "linkedin" | "tiktok" | "pinterest" | "x" | "snapchat">
> = {
  meta: "facebook",
  google: "youtube",
  linkedin: "linkedin",
  tiktok: "tiktok",
  pinterest: "pinterest",
  x: "x",
  // Ad-only networks have no social-channel renewal adapter; the vault key
  // (`ads-connection:<id>`) isolates each token independently of this label.
  reddit: "x",
  snapchat: "snapchat",
  microsoft: "linkedin",
};
const platformOf = (network: Network) => vaultPlatformByNetwork[network];

/**
 * The tokens of ad connections, sealed in the encrypted vault the social
 * accounts use (`PEAL_TOKEN_KEYS`), never in an event, a log or a span.
 * The sign-in saves one, the network adapters read it, and a workspace's
 * erasure discards it.
 */
export class ConnectionTokens extends Context.Service<
  ConnectionTokens,
  {
    /**
     * Keeps the token, and sealed with it the person at the network who
     * granted it (`grant`, their id there): Meta's deauthorize and data
     * deletion callbacks find the connections it holds by it
     * (`TokenVault.holdersOf`), and a Google revocation knows the grant is
     * held here too.
     */
    readonly save: (
      connectionId: ConnectionId,
      network: Network,
      token: Redacted.Redacted<string>,
      grant?: string,
    ) => Effect.Effect<void>;
    /** The token in force; none when there is none, or none this keyring opens. */
    readonly current: (
      connectionId: ConnectionId,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>>;
    readonly discard: (connectionId: ConnectionId) => Effect.Effect<void>;
  }
>()("Peal/Ads/ConnectionTokens") {}

export const ConnectionTokensLive = Layer.effect(
  ConnectionTokens,
  Effect.gen(function* () {
    const vault = yield* TokenVault;

    return ConnectionTokens.of({
      save: (connectionId, network, token, grant) =>
        vault
          .save(
            vaultKeyOf(connectionId),
            platformOf(network),
            {
              accessToken: Redacted.value(token),
              refreshToken: null,
              ...(grant === undefined ? {} : { grant }),
            },
            "signIn",
          )
          .pipe(Effect.asVoid),
      current: (connectionId) =>
        Effect.map(
          vault.current(vaultKeyOf(connectionId)),
          Option.map((set) => Redacted.make(set.secret.accessToken)),
        ),
      discard: (connectionId) => vault.discard(vaultKeyOf(connectionId)),
    });
  }),
);
