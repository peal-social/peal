import { resolveTxt } from "node:dns/promises";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs, form } from "../Exchange.ts";
import type { NoAnswer, PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import {
  keyFrom,
  newKey,
  randomToken,
  sendWithProof,
  sha256,
  type SigningKey,
  signedJwt,
} from "./Dpop.ts";

// Bluesky's sign-in, the AT Protocol's OAuth profile (atproto.com/specs/oauth):
// the member's handle resolved to a DID, the DID's document to its PDS, the
// PDS to its authorization server; a pushed authorization request (PAR)
// with PKCE (S256) and a DPoP proof, signed for a confidential client with
// one of the operator's keys (`private_key_jwt`); the code exchanged, the
// account the token names checked against the server that issued it; and
// renewals with the refresh token, which rotates. The old server did this
// with the protocol's OAuth client library, which this branch does not
// install: the steps are written here, on node's crypto and the guarded
// client. Every address (a PDS, a DID document's host, a handle's host) is
// one a member named, so every request goes through `PlatformHttp`.

/** Where the client's documents and the browser's way back are, on `PUBLIC_URL`. */
export const blueskyPaths = {
  callback: "/connect/bluesky/callback",
  metadata: "/api/channels/oauth/bluesky/client-metadata.json",
  jwks: "/api/channels/oauth/bluesky/jwks.json",
} as const;

/**
 * What Peal asks a Bluesky account for: to create and delete posts, to
 * write the gates (who may reply, whether quoting is allowed), to repost,
 * and to upload images and videos (the video service's token is one the
 * PDS signs for `uploadBlob`). `atproto` is required.
 */
export const blueskyScope = [
  "atproto",
  "repo:app.bsky.feed.post?action=create&action=delete",
  "repo:app.bsky.feed.threadgate?action=create",
  "repo:app.bsky.feed.postgate?action=create",
  "repo:app.bsky.feed.repost?action=create",
  "blob:image/*",
  "blob:video/*",
  "rpc:com.atproto.repo.uploadBlob?aud=*",
  "rpc:app.bsky.video.getUploadLimits?aud=*",
].join(" ");

/**
 * How Peal runs its client: `confidential`, with the operator's ES256 keys
 * (`BLUESKY_CLIENT_KEYS`), its metadata and keys published at `PUBLIC_URL`
 * (HTTPS, no port); or `loopback`, the protocol's development client at
 * `http://localhost`, its way back on `127.0.0.1`.
 */
export type ClientMode =
  | {
      readonly _tag: "confidential";
      readonly keys: ReadonlyArray<{ readonly kid: string; readonly key: SigningKey }>;
    }
  | { readonly _tag: "loopback" };

export interface OAuthSettings {
  readonly mode: ClientMode;
  /** The web app's origin (`PUBLIC_URL`). */
  readonly publicUrl: string;
  /** Where a sign-in without a handle starts: Bluesky's entryway, which asks the member for theirs. */
  readonly defaultService: URL;
  /** Where `did:plc` documents are read. */
  readonly plcDirectory: URL;
}

/** The way back the client registers: on `PUBLIC_URL`, or `127.0.0.1` for the loopback client. */
export const redirectOf = (settings: Pick<OAuthSettings, "mode" | "publicUrl">): string => {
  const url = new URL(blueskyPaths.callback, settings.publicUrl);
  if (settings.mode._tag === "loopback") url.hostname = "127.0.0.1";
  return url.href;
};

/** The client's id: its metadata's address, or the loopback client's, which carries its way back and scope. */
export const clientIdOf = (settings: Pick<OAuthSettings, "mode" | "publicUrl">): string =>
  settings.mode._tag === "confidential"
    ? new URL(blueskyPaths.metadata, settings.publicUrl).href
    : `http://localhost?${new URLSearchParams({ redirect_uri: redirectOf(settings), scope: blueskyScope }).toString()}`;

/** The client's metadata, as Bluesky's servers read it at the client id. */
export const clientMetadataOf = (settings: Pick<OAuthSettings, "mode" | "publicUrl">) => ({
  client_id: clientIdOf(settings),
  application_type: "web",
  client_name: "Peal",
  client_uri: new URL(settings.publicUrl).origin,
  dpop_bound_access_tokens: true,
  grant_types: ["authorization_code", "refresh_token"],
  redirect_uris: [redirectOf(settings)],
  response_types: ["code"],
  scope: blueskyScope,
  ...(settings.mode._tag === "confidential"
    ? {
        jwks_uri: new URL(blueskyPaths.jwks, settings.publicUrl).href,
        token_endpoint_auth_method: "private_key_jwt",
        token_endpoint_auth_signing_alg: "ES256",
      }
    : { token_endpoint_auth_method: "none" }),
});

/** The client's public keys, as the authorization servers read them. */
export const jwksOf = (mode: ClientMode) => ({
  keys:
    mode._tag === "confidential"
      ? mode.keys.map(({ kid, key }) => ({ ...key.publicJwk, kid, alg: "ES256", use: "sig" }))
      : [],
});

const DidDocument = Schema.Struct({
  id: Schema.String,
  alsoKnownAs: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  service: Schema.Struct({ id: Schema.String, serviceEndpoint: Schema.Unknown }).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
});
const ProtectedResource = Schema.Struct({ authorization_servers: Schema.Array(Schema.String) });
const ServerMetadata = Schema.Struct({
  issuer: Schema.String,
  authorization_endpoint: Schema.String,
  token_endpoint: Schema.String,
  pushed_authorization_request_endpoint: Schema.String,
  dpop_signing_alg_values_supported: Schema.String.pipe(Schema.Array, Schema.optionalKey),
});
const Pushed = Schema.Struct({ request_uri: Schema.NonEmptyString });
const TokenAnswer = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.String,
  refresh_token: Schema.optionalKey(Schema.String),
  expires_in: Schema.optionalKey(Schema.Finite),
  scope: Schema.optionalKey(Schema.String),
  sub: Schema.String,
});
const TokenError = Schema.Struct({ error: Schema.String });

/** What `start` keeps for `complete`, sealed by the connect flow. */
const Kept = Schema.fromJsonString(
  Schema.Struct({
    verifier: Schema.String,
    key: Schema.String,
    issuer: Schema.String,
    tokenEndpoint: Schema.String,
    did: Schema.NullOr(Schema.String),
  }),
);

/** An account's identity: its DID, its PDS and its handle, when the document names one that points back. */
export interface Identity {
  readonly did: string;
  readonly pds: string;
  readonly handle: string | null;
}

/** An issued token set, with what the next calls and renewals need. */
export interface Issued {
  readonly secret: Secret;
  readonly expiresAt: DateTime.Utc;
  readonly scopes: ReadonlyArray<string>;
  readonly handle: string | null;
}

const handlePattern =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/u;
const didPattern = /^did:(plc:[a-z2-7]{24}|web:[a-z0-9.%-]+)$/u;

/** A handle or a DID as a member typed it: trimmed, without its `@`, lower-case. */
export const identifierOf = (typed: string): Option.Option<string> => {
  const trimmed = typed.trim().replace(/^@/u, "");
  if (trimmed.startsWith("did:"))
    return didPattern.test(trimmed) ? Option.some(trimmed) : Option.none();
  const handle = trimmed.toLowerCase();
  return handlePattern.test(handle) ? Option.some(handle) : Option.none();
};

/** The DIDs a DNS TXT lookup of `_atproto.<handle>` gives; none when it fails. */
const dnsDidsOf = (handle: string): Effect.Effect<ReadonlyArray<string>> =>
  Effect.tryPromise({
    try: () => resolveTxt(`_atproto.${handle}`),
    catch: () => "noRecords" as const,
  }).pipe(
    Effect.timeout(Duration.seconds(5)),
    Effect.map((records) =>
      records
        .map((chunks) => chunks.join(""))
        .flatMap((record) => (record.startsWith("did=") ? [record.slice(4)] : [])),
    ),
    Effect.orElseSucceed(() => []),
  );

const decoder = new TextDecoder();

export const oauthClient = (
  settings: OAuthSettings,
  http: PlatformHttp["Service"],
  nonces: Map<string, string>,
) => {
  const clientId = clientIdOf(settings);
  const get = (url: URL) =>
    http.send({ url, method: "GET", headers: { accept: "application/json" }, body: null });

  /** No answer while signing in: a server Peal may not call is the member's to fix; anything else is down. */
  const unreachable = (noAnswer: NoAnswer) => {
    if (noAnswer.reason === "unknownHost") return SignInRefused.make({ reason: "invalidServer" });
    if (noAnswer.sent === "unsent" && noAnswer.reason !== "lookupFailed") {
      return SignInRefused.make({ reason: "serverNotAllowed" });
    }
    return Unavailable.make({ code: noAnswer.reason ?? "noAnswer" });
  };

  /** An answer that is not the one wanted: down when the server failed or slowed us, else unusable. */
  const downOr = (answer: PlatformAnswer) =>
    answer.status === 429 || answer.status >= 500
      ? Unavailable.make({ code: `http${answer.status}` })
      : SignInRefused.make({ reason: "failed" });

  const readJson = <A>(schema: Schema.Codec<A, unknown>, answer: PlatformAnswer) =>
    answer.status === 200
      ? Effect.fromOption(bodyAs(schema)(answer), () => SignInRefused.make({ reason: "failed" }))
      : Effect.fail(downOr(answer));

  /** A handle's DID: from `https://<handle>/.well-known/atproto-did`, else its DNS record. */
  const didOfHandle = (handle: string) =>
    Effect.gen(function* () {
      const answer = yield* get(new URL(`https://${handle}/.well-known/atproto-did`)).pipe(
        Effect.option,
      );
      if (Option.isSome(answer) && answer.value.status === 200) {
        const did = decoder.decode(answer.value.body).trim();
        if (didPattern.test(did)) return Option.some(did);
      }
      const dnsDids = yield* dnsDidsOf(handle);
      const dids = [...new Set(dnsDids)];

      return dids.length === 1 && dids[0] !== undefined && didPattern.test(dids[0])
        ? Option.some(dids[0])
        : Option.none<string>();
    });

  /** A DID's document, from the PLC directory or the `did:web` host. */
  const documentOf = (did: string) =>
    Effect.gen(function* () {
      const url = did.startsWith("did:plc:")
        ? new URL(`/${did}`, settings.plcDirectory)
        : new URL(
            "/.well-known/did.json",
            `https://${decodeURIComponent(did.slice("did:web:".length))}`,
          );
      const answer = yield* get(url).pipe(Effect.mapError(unreachable));
      const document = yield* readJson(DidDocument, answer);
      if (document.id !== did) return yield* SignInRefused.make({ reason: "failed" });
      const pds = document.service?.find(
        (service) => service.id === "#atproto_pds" || service.id === `${did}#atproto_pds`,
      );
      const serviceEndpoint = pds?.serviceEndpoint;
      const endpoint = Predicate.isString(serviceEndpoint) ? URL.parse(serviceEndpoint) : null;
      if (endpoint === null || endpoint.protocol !== "https:")
        return yield* SignInRefused.make({ reason: "failed" });

      const named =
        document.alsoKnownAs?.find((alias) => alias.startsWith("at://"))?.slice("at://".length) ??
        null;
      return { did, pds: endpoint.origin, named };
    });

  /** The account's identity, its handle kept only when it resolves back to the DID. */
  const identityOf = (did: string) =>
    Effect.gen(function* () {
      const document = yield* documentOf(did);
      let handle: string | null = null;
      if (document.named !== null) {
        const resolvedDid = yield* didOfHandle(document.named);
        if (Option.exists(resolvedDid, (resolved) => resolved === did)) {
          handle = document.named;
        }
      }

      const identity: Identity = { did, pds: document.pds, handle };
      return identity;
    });

  /** The authorization server a PDS (or the entryway) names, and its metadata. */
  const serverOf = (service: string) =>
    Effect.gen(function* () {
      const resource = yield* get(new URL("/.well-known/oauth-protected-resource", service)).pipe(
        Effect.mapError(unreachable),
      );
      const issuer =
        resource.status === 200
          ? Option.flatMap(bodyAs(ProtectedResource)(resource), ({ authorization_servers }) =>
              Option.fromUndefinedOr(authorization_servers[0]),
            )
          : Option.none<string>();
      // A service that is its own authorization server (an entryway) names none.
      const at = Option.getOrElse(issuer, () => new URL(service).origin);
      const answer = yield* get(new URL("/.well-known/oauth-authorization-server", at)).pipe(
        Effect.mapError(unreachable),
      );
      const metadata = yield* readJson(ServerMetadata, answer);
      const sameOrigin = (address: string) => URL.parse(address)?.protocol === "https:";
      if (
        new URL(metadata.issuer).origin !== new URL(at).origin ||
        !sameOrigin(metadata.token_endpoint) ||
        !sameOrigin(metadata.pushed_authorization_request_endpoint) ||
        !sameOrigin(metadata.authorization_endpoint) ||
        (metadata.dpop_signing_alg_values_supported !== undefined &&
          !metadata.dpop_signing_alg_values_supported.includes("ES256"))
      ) {
        return yield* SignInRefused.make({ reason: "failed" });
      }

      return metadata;
    });

  /**
   * The key a confidential client signs with: the one a session began with
   * (`kid`, sealed with its set), as the server binds the session to it;
   * else the first, which signs every new sign-in. Rotating the keys (a new
   * one first, the old kept until its sessions are renewed under the new
   * sign-ins) so leaves every session working.
   */
  const signingKey = (kid: string | undefined) =>
    settings.mode._tag === "loopback"
      ? undefined
      : (settings.mode.keys.find((each) => kid !== undefined && each.kid === kid) ??
        settings.mode.keys[0]);

  /** The client's authentication at a server: a signed assertion for a confidential client, its id alone otherwise. */
  const clientAuth = (issuer: string, kid?: string) => {
    const auth: Record<string, string> = {};
    auth["client_id"] = clientId;
    const first = signingKey(kid);
    if (first === undefined) return auth;
    const now = Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000);
    auth["client_assertion_type"] = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
    auth["client_assertion"] = signedJwt(
      first.key,
      { kid: first.kid, typ: "JWT" },
      {
        iss: clientId,
        sub: clientId,
        aud: issuer,
        jti: randomToken(16),
        iat: now,
        exp: now + 60,
      },
    );
    return auth;
  };

  /** A form posted to the authorization server with a proof under the session's key. */
  const post = (
    url: string,
    key: SigningKey,
    fields: Record<string, string>,
    timeout?: Duration.Input,
  ) =>
    sendWithProof(http, nonces, key, {
      url: new URL(url),
      method: "POST",
      ...form(fields),
      ...(timeout === undefined ? {} : { timeout }),
    });

  /** The token answer as a token set bound to `key`, for the DID it names. */
  const issuedOf = (
    token: typeof TokenAnswer.Type,
    key: SigningKey,
    server: typeof ServerMetadata.Type,
    identity: Identity,
    at: DateTime.Utc,
  ): Issued => ({
    secret: {
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? null,
      account: { id: identity.did, server: identity.pds },
      dpop: {
        key: key.sealed,
        issuer: server.issuer,
        tokenEndpoint: server.token_endpoint,
        clientId,
        // The client key the session began with, which its renewals sign with.
        ...Option.match(Option.fromUndefinedOr(signingKey(undefined)), {
          onNone: () => ({}),
          onSome: ({ kid }) => ({ kid }),
        }),
      },
    },
    expiresAt: DateTime.addDuration(at, Duration.seconds(token.expires_in ?? 3600)),
    scopes: (token.scope ?? "").split(" ").filter((scope) => scope !== ""),
    handle: identity.handle,
  });

  const start = ({
    state,
    redirectUri,
    server,
  }: {
    readonly state: string;
    readonly redirectUri: string;
    readonly server: string | null;
  }) =>
    Effect.gen(function* () {
      const typed =
        server === null || server.trim() === "" ? Option.none<string>() : Option.some(server);
      let did: string | null = null;
      let service = settings.defaultService.origin;
      if (Option.isSome(typed)) {
        const identifier = identifierOf(typed.value);
        if (Option.isNone(identifier))
          return yield* SignInRefused.make({ reason: "invalidServer" });
        const resolved = identifier.value.startsWith("did:")
          ? Option.some(identifier.value)
          : yield* didOfHandle(identifier.value);
        if (Option.isNone(resolved)) return yield* SignInRefused.make({ reason: "invalidServer" });
        did = resolved.value;
        service = (yield* documentOf(did)).pds;
      }
      const metadata = yield* serverOf(service);
      const key = newKey();
      const verifier = randomToken(32);
      const redirect = settings.mode._tag === "loopback" ? redirectOf(settings) : redirectUri;
      const answer = yield* post(metadata.pushed_authorization_request_endpoint, key, {
        ...clientAuth(metadata.issuer),
        response_type: "code",
        redirect_uri: redirect,
        scope: blueskyScope,
        state,
        code_challenge: sha256(verifier),
        code_challenge_method: "S256",
        ...(Option.isSome(typed) ? { login_hint: typed.value.trim().replace(/^@/u, "") } : {}),
      }).pipe(Effect.mapError(unreachable));
      if (answer.status !== 200 && answer.status !== 201) return yield* downOr(answer);
      const pushed = yield* readJson(Pushed, { ...answer, status: 200 });
      const url = new URL(metadata.authorization_endpoint);
      url.search = new URLSearchParams({
        client_id: clientId,
        request_uri: pushed.request_uri,
      }).toString();
      const kept = yield* Schema.encodeEffect(Kept)({
        verifier,
        key: key.sealed,
        issuer: metadata.issuer,
        tokenEndpoint: metadata.token_endpoint,
        did,
      }).pipe(Effect.orDie);

      return { url: url.href, kept, server: null };
    });

  const complete = ({
    code,
    redirectUri,
    kept,
    issuer,
  }: {
    readonly code: string;
    readonly redirectUri: string;
    readonly kept: string;
    readonly issuer?: string | null;
  }) =>
    Effect.gen(function* () {
      const pending = Schema.decodeOption(Kept)(kept);
      if (Option.isNone(pending)) return yield* SignInRefused.make({ reason: "failed" });
      // The way back names the server that issued the code (RFC 9207, which the AT Protocol requires):
      // a code another server sent the browser back with is never handed to this one.
      if (issuer !== pending.value.issuer) return yield* SignInRefused.make({ reason: "failed" });
      const key = keyFrom(pending.value.key);
      if (Option.isNone(key)) return yield* SignInRefused.make({ reason: "failed" });
      const redirect = settings.mode._tag === "loopback" ? redirectOf(settings) : redirectUri;
      const answer = yield* post(pending.value.tokenEndpoint, key.value, {
        ...clientAuth(pending.value.issuer),
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: pending.value.verifier,
      }).pipe(Effect.mapError(unreachable));
      if (answer.status === 400 || answer.status === 401)
        return yield* SignInRefused.make({ reason: "denied" });
      const token = yield* readJson(TokenAnswer, answer);
      if (token.token_type.toLowerCase() !== "dpop" || !didPattern.test(token.sub))
        return yield* SignInRefused.make({ reason: "failed" });
      if (pending.value.did !== null && pending.value.did !== token.sub)
        return yield* SignInRefused.make({ reason: "failed" });
      // The token is only as good as its issuer: the account it names must live on a PDS this server answers for.
      const identity = yield* identityOf(token.sub);
      const metadata = yield* serverOf(identity.pds);
      if (metadata.issuer !== pending.value.issuer)
        return yield* SignInRefused.make({ reason: "failed" });
      if (!(token.scope ?? "").split(" ").includes("atproto"))
        return yield* SignInRefused.make({ reason: "denied" });

      const now = yield* DateTime.now;

      return issuedOf(token, key.value, metadata, identity, now);
    });

  /**
   * Renews a set with its refresh token, under the key it is bound to and
   * the client key its session began with. Only the server's refusal of
   * the grant (`invalid_grant`) is the token's; any other refusal (the
   * client's, a proof's), no answer, a 429 or a 5xx keeps it.
   */
  const renew = (secret: Secret) =>
    Effect.gen(function* () {
      const bound = secret.dpop;
      const key = bound === undefined ? Option.none<SigningKey>() : keyFrom(bound.key);
      if (
        bound === undefined ||
        Option.isNone(key) ||
        secret.refreshToken === null ||
        secret.account === undefined
      ) {
        return yield* TokenRefused.make();
      }
      // A set issued to another client (the server changed modes) cannot be renewed by this one.
      if (bound.clientId !== clientId) return yield* TokenRefused.make();
      const answer = yield* post(bound.tokenEndpoint, key.value, {
        ...clientAuth(bound.issuer, bound.kid),
        grant_type: "refresh_token",
        refresh_token: secret.refreshToken,
      }).pipe(
        Effect.mapError((noAnswer) => Unavailable.make({ code: noAnswer.reason ?? "noAnswer" })),
      );
      if (answer.status === 429 || answer.status >= 500)
        return yield* Unavailable.make({ code: `http${answer.status}` });
      if (answer.status !== 200) {
        return yield* Option.exists(
          bodyAs(TokenError)(answer),
          ({ error }) => error === "invalid_grant",
        )
          ? TokenRefused.make()
          : Unavailable.make({ code: `http${answer.status}` });
      }
      const token = yield* Effect.fromOption(bodyAs(TokenAnswer)(answer), () =>
        Unavailable.make({ code: "unreadableAnswer" }),
      );
      if (token.sub !== secret.account.id) return yield* TokenRefused.make();
      const at = yield* DateTime.now;

      const renewed: Issued = {
        secret: {
          ...secret,
          accessToken: token.access_token,
          refreshToken: token.refresh_token ?? secret.refreshToken,
        },
        expiresAt: DateTime.addDuration(at, Duration.seconds(token.expires_in ?? 3600)),
        scopes: (token.scope ?? "").split(" ").filter((scope) => scope !== ""),
        handle: null,
      };
      return renewed;
    });

  return { clientId, start, complete, renew };
};
