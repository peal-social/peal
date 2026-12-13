import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { type AdAccountId, adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { AccountName } from "peal-domain-ads/AdAccount/ConnectAdAccount.command";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { InternalApi as AdsInternalApi } from "peal-domain-ads/InternalApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { Currency } from "peal-domain-ads/Money";
import { Network, NetworkAccountId } from "peal-domain-ads/Network";
import { Gate } from "peal-domain-ads/Placement/Gate";
import type { NetworkUnavailable } from "peal-domain-ads/Placement/NetworkErrors";
import { ListingPace } from "peal-domain-ads/Reads/ListingPace";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Hashes from "../Hashes.ts";
import { SignInStore } from "../Platforms/Connect/SignInStore.ts";
import { publicUrlConfig } from "../PublicUrl.ts";
import { randomBase64Url } from "../RandomIds.ts";
import { TokenCipher } from "../SocialAccounts/TokenCipher.ts";
import { ConnectionTokens } from "./ConnectionTokens.ts";
import { NetworkAdapters, type NetworkSignIn } from "./NetworkAdapter.ts";
import { holdingAccounts } from "./PlatformUsers.ts";
import { SignInFailed } from "./SignInFailed.ts";

/** The server has no adapter for this network: nothing is offered. */
export class NetworkNotConnectable extends Schema.TaggedError<
  NetworkNotConnectable,
  { readonly brand: unique symbol }
>()("NetworkNotConnectable", {}) {}

/** The connection listed what it reaches too often lately: the next listing is allowed at `until`. */
export class ListingLimited extends Schema.TaggedError<
  ListingLimited,
  { readonly brand: unique symbol }
>()("ListingLimited", {
  until: Schema.String,
}) {}

/** An account picked that the listing did not offer, or offered without a time zone Peal counts days in. */
export class NotOffered extends Schema.TaggedError<NotOffered, { readonly brand: unique symbol }>()(
  "NotOffered",
  {},
) {}

/** What a sign-in keeps: as long as the social accounts' sign-ins keep theirs. */
const keptFor = Duration.minutes(15);

/** Where the network sends the member back: the web app's page, which posts what came back to the callback route. */
export const adsCallbackPath = (network: Network): string => `/connect/ads/${network}/callback`;

const digestOf = (...parts: ReadonlyArray<string>) => Hashes.sha256Hex(parts.join("\u0000"));

/** A random secret a browser holds, and the digest the server keeps it under. */
const drawn = Effect.gen(function* () {
  const value = yield* randomBase64Url(32);

  return { value, digest: yield* digestOf(value) };
});

const Started = Schema.fromJsonString(
  Schema.Struct({
    workspaceId: WorkspaceId,
    userId: UserId,
    network: Network,
    verifier: Schema.String,
  }),
);

const Offered = Schema.Struct({
  networkAccountId: NetworkAccountId,
  name: AccountName,
  currency: Currency,
  timeZone: Schema.NullOr(TimeZone),
  status: AccountStatus,
});
type Offered = typeof Offered.Type;

const Choosing = Schema.fromJsonString(
  Schema.Struct({
    workspaceId: WorkspaceId,
    userId: UserId,
    network: Network,
    connectionId: ConnectionId,
    accounts: Schema.Array(Offered),
  }),
);

/** The accounts a sign-in reached, for the member to pick from with `selection`. */
export interface Listing {
  readonly selection: string;
  readonly expiresAt: DateTime.Utc;
  /** `connectable` false where the network gave no time zone Peal counts days in. */
  readonly accounts: ReadonlyArray<Offered & { readonly connectable: boolean }>;
}

type AdsClient = typeof AdsApi.Client.Service;
type SignerFailure = Effect.Error<ReturnType<AdsClient["Signer"]>>;
type InternalClient = typeof AdsInternalApi.Client.Service;
type InternalFailure = Effect.Error<ReturnType<InternalClient["RecordSignIn"]>>;

export type SignInFailure =
  | SignerFailure
  | InternalFailure
  | NetworkNotConnectable
  | SignInFailed
  | ListingLimited
  | NotOffered
  | Effect.Error<ReturnType<NetworkSignIn["accounts"]>>
  | NetworkUnavailable;

/**
 * Connecting ad accounts, as a member's browser goes through it, each
 * step asked of the ads model with the member's own headers first
 * (`Signer`: `ads:manage`, in person, on a network the operator turned
 * on), so nobody else finishes a sign-in another started:
 *
 * - `start`: draws the state and a PKCE verifier, keeps them sealed under
 *   the state's digest for 15 minutes, and answers the network's page;
 * - `callback`: takes what was kept (once), trades the code for the
 *   person's token, seals it under the connection's id (a digest of the
 *   workspace, the network and the person there) in the vault, records the
 *   sign-in (`RecordSignIn`), takes a listing within `ListingPace`, and
 *   answers the accounts reached, kept sealed under a selection's digest;
 * - `choose`: connects the accounts picked from that listing
 *   (`ConnectAdAccount`), as the network listed them, never as a client
 *   sent them.
 *
 * The state, the selection, the code and the token never reach an event, a
 * log or a span.
 */
export class AdsSignIn extends Context.Service<
  AdsSignIn,
  {
    readonly start: (
      headers: Headers.Headers,
      network: Network,
    ) => Effect.Effect<{ readonly url: string; readonly expiresAt: DateTime.Utc }, SignInFailure>;
    readonly callback: (
      headers: Headers.Headers,
      network: Network,
      returned: {
        readonly state: string;
        readonly code: string | null;
        readonly error: string | null;
      },
    ) => Effect.Effect<Listing, SignInFailure>;
    readonly choose: (
      headers: Headers.Headers,
      network: Network,
      request: { readonly selection: string; readonly picked: ReadonlyArray<string> },
    ) => Effect.Effect<{ readonly adAccountIds: ReadonlyArray<AdAccountId> }, SignInFailure>;
    /**
     * Removes a sign-in, as the docs promise: each ad account it connected
     * is disconnected first (refused while one of its boosts runs or may
     * run, nothing removed then), then the model removes the sign-in, then
     * its token is discarded, holding the gate of each account so no read
     * or placement finds it meanwhile.
     */
    readonly remove: (
      headers: Headers.Headers,
      connectionId: ConnectionId,
    ) => Effect.Effect<
      { readonly adAccountIds: ReadonlyArray<AdAccountId> },
      { readonly _tag: string }
    >;
  }
>()("Peal/Ads/AdsSignIn") {}

export const AdsSignInLive = Layer.effect(
  AdsSignIn,
  Effect.gen(function* () {
    const ads = yield* AdsApi.Client;
    const internal = yield* AdsInternalApi.Client;
    const adapters = yield* NetworkAdapters;
    const store = yield* SignInStore;
    const cipher = yield* TokenCipher;
    const tokens = yield* ConnectionTokens;
    const pace = yield* ListingPace;
    const index = yield* AccountIndex;
    const gate = yield* Gate;
    const origin = yield* publicUrlConfig;
    const redirectUriOf = (network: Network) => new URL(adsCallbackPath(network), origin).href;

    const signInOf = (network: Network) => {
      const adapter = adapters.of(network);
      return adapter === undefined
        ? Effect.fail(NetworkNotConnectable.make())
        : Effect.succeed(adapter.signIn);
    };
    const keep = (key: string, plain: string) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const expiresAt = DateTime.addDuration(now, keptFor);
        yield* store.put({ key, sealed: yield* cipher.seal(plain, key), expiresAt });

        return expiresAt;
      });
    const taken = <A>(key: string, schema: Schema.Codec<A, string>) =>
      store.take(key).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeed(Option.none<A>()),
            onSome: (sealed) =>
              cipher
                .open(sealed, key)
                .pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)), Effect.option),
          }),
        ),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(SignInFailed.make({ reason: "expired" })),
            onSome: Effect.succeed,
          }),
        ),
      );
    /** The member asking, checked by the model, who must be the one who started. */
    const signer = (headers: Headers.Headers, network: Network) =>
      ads.Signer({ network }, { headers });
    const same = (
      who: { readonly workspaceId: WorkspaceId; readonly userId: UserId },
      kept: {
        readonly workspaceId: WorkspaceId;
        readonly userId: UserId;
        readonly network: Network;
      },
      network: Network,
    ) =>
      who.workspaceId === kept.workspaceId && who.userId === kept.userId && kept.network === network
        ? Effect.void
        : Effect.fail(SignInFailed.make({ reason: "notYours" }));

    return AdsSignIn.of({
      start: (headers, network) =>
        Effect.gen(function* () {
          const who = yield* signer(headers, network);
          const signIn = yield* signInOf(network);
          const state = yield* drawn;
          const verifier = yield* randomBase64Url(32);
          const startedPayload = yield* Schema.encodeEffect(Started)({
            workspaceId: who.workspaceId,
            userId: who.userId,
            network,
            verifier,
          }).pipe(Effect.orDie);
          const expiresAt = yield* keep(`ads-sign-in:${state.digest}`, startedPayload);
          const codeChallenge = yield* Hashes.sha256Base64Url(verifier);

          return {
            url: signIn.authorizationUrl({
              state: state.value,
              codeChallenge,
              redirectUri: redirectUriOf(network),
            }),
            expiresAt,
          };
        }),
      callback: (headers, network, returned) =>
        Effect.gen(function* () {
          const kept = yield* taken(`ads-sign-in:${yield* digestOf(returned.state)}`, Started);
          const who = yield* signer(headers, network);
          yield* same(who, kept, network);
          if (returned.error !== null || returned.code === null)
            return yield* SignInFailed.make({ reason: "refused" });
          const signIn = yield* signInOf(network);
          const { person, token } = yield* signIn.exchange({
            code: returned.code,
            codeVerifier: Redacted.make(kept.verifier),
            redirectUri: redirectUriOf(network),
          });
          const connectionDigest = yield* digestOf(who.workspaceId, network, person);
          const connectionId = ConnectionId.make(connectionDigest);
          // The person kept with the token: a network's deauthorize and data deletion callbacks name them.
          yield* tokens.save(connectionId, network, token, person);
          yield* internal.RecordSignIn({
            connectionId,
            workspaceId: who.workspaceId,
            network,
            userId: who.userId,
          });
          const now = yield* DateTime.nowAsDate;
          const paced = yield* pace.take(who.workspaceId, connectionId, network, now);
          if (paced._tag === "Limited")
            return yield* ListingLimited.make({ until: paced.until.toISOString() });
          const listing = yield* signIn.accounts(token);
          const accounts = listing.accounts.filter((each) =>
            each.networkAccountId.startsWith(`${network}:`),
          );
          const selection = yield* drawn;
          const choosingPayload = yield* Schema.encodeEffect(Choosing)({
            workspaceId: who.workspaceId,
            userId: who.userId,
            network,
            connectionId,
            accounts,
          }).pipe(Effect.orDie);
          const expiresAt = yield* keep(`ads-choice:${selection.digest}`, choosingPayload);

          return {
            selection: selection.value,
            expiresAt,
            accounts: accounts.map((each) => ({ ...each, connectable: each.timeZone !== null })),
          };
        }),
      choose: (headers, network, request) =>
        Effect.gen(function* () {
          const kept = yield* taken(`ads-choice:${yield* digestOf(request.selection)}`, Choosing);
          const who = yield* signer(headers, network);
          yield* same(who, kept, network);
          const picked: Array<Offered & { readonly timeZone: TimeZone }> = [];
          for (const id of new Set(request.picked)) {
            const offered = kept.accounts.find((each) => each.networkAccountId === id);
            if (offered === undefined || offered.timeZone === null) return yield* NotOffered.make();
            picked.push({ ...offered, timeZone: offered.timeZone });
          }
          const adAccountIds: Array<AdAccountId> = [];
          for (const each of picked) {
            const adAccountId = adAccountIdOf(kept.workspaceId, each.networkAccountId);
            yield* internal.ConnectAdAccount(
              {
                adAccountId,
                connectionId: kept.connectionId,
                connectedBy: kept.userId,
                name: each.name,
                currency: each.currency,
                timeZone: each.timeZone,
                status: each.status,
              },
              { consistency: "strong" },
            );
            adAccountIds.push(adAccountId);
          }

          return { adAccountIds };
        }),
      remove: (headers, connectionId) =>
        Effect.gen(function* () {
          const reached = (yield* index.ofConnection(connectionId)).filter((row) => row.connected);
          for (const row of reached) {
            yield* ads
              .DisconnectAdAccount(
                { adAccountId: row.adAccountId },
                { headers, consistency: "strong" },
              )
              .pipe(Effect.catchTag("AdAccountNotFound", () => Effect.void));
          }
          yield* ads.RemoveSignIn({ connectionId }, { headers, consistency: "strong" });
          yield* holdingAccounts(
            gate,
            reached.map((row) => row.networkAccountId),
            tokens.discard(connectionId),
          );

          return { adAccountIds: reached.map((row) => row.adAccountId) };
        }),
    });
  }),
);
