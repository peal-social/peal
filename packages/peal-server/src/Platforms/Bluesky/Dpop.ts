import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type NoAnswer,
  type PlatformAnswer,
  PlatformHttp,
  type PlatformRequest,
} from "../PlatformHttp.ts";

// The AT Protocol's OAuth binds every token to a key the client holds
// (DPoP, RFC 9449): each request carries a proof, a JWT signed with that
// key, naming the method and the address (and, at the PDS, the token's
// hash), with the nonce the server last gave. Keys are ES256 (P-256), made
// and used with node's own crypto: the AT Protocol's OAuth client library
// is not a dependency of this branch. Nothing here logs a key, a token or
// a proof.

/** A P-256 private key as a JWK (`kty`, `crv`, `x`, `y`, `d`), and its id where it has one. */
const PrivateJwk = Schema.Struct({
  kty: Schema.Literal("EC"),
  crv: Schema.Literal("P-256"),
  x: Schema.NonEmptyString,
  y: Schema.NonEmptyString,
  d: Schema.NonEmptyString,
  kid: Schema.optionalKey(Schema.String),
});
type PrivateJwk = typeof PrivateJwk.Type;

const PrivateJwkJson = Schema.fromJsonString(PrivateJwk);

/** A signing key: its private half for node's crypto, and the public JWK a proof or a key set shows. */
export interface SigningKey {
  readonly privateKey: KeyObject;
  readonly publicJwk: {
    readonly kty: "EC";
    readonly crv: "P-256";
    readonly x: string;
    readonly y: string;
  };
  /** The private JWK as JSON: what a session keeps, sealed, to sign its next proofs. */
  readonly sealed: string;
}

const keyOf = (jwk: PrivateJwk): SigningKey => ({
  privateKey: createPrivateKey({
    key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d },
    format: "jwk",
  }),
  publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
  sealed: JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }),
});

/** A new key for one session. */
export const newKey = (): SigningKey => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  // A key Node just made is always a P-256 JWK: anything else is a defect.
  const jwk = Option.getOrThrowWith(
    Schema.decodeUnknownOption(PrivateJwk)(privateKey.export({ format: "jwk" })),
    () => new Error("Node made a signing key that is not a P-256 JWK"),
  );
  return keyOf(jwk);
};

/** A key a session kept, or none when it does not read as one. */
export const keyFrom = (sealed: string): Option.Option<SigningKey> => {
  const jwk = Schema.decodeOption(PrivateJwkJson)(sealed);
  if (Option.isNone(jwk)) return Option.none();
  try {
    return Option.some(keyOf(jwk.value));
  } catch {
    return Option.none();
  }
};

/** A private JWK given as base64url JSON (`BLUESKY_CLIENT_KEYS`), or none. */
export const keyFromBase64 = (encoded: string): Option.Option<SigningKey> => {
  try {
    return keyFrom(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return Option.none();
  }
};

const segment = <T>(value: T) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A JWT signed with `key` (ES256, the signature as `r || s`). */
export const signedJwt = (
  key: SigningKey,
  header: Readonly<Record<string, Schema.Json | undefined>>,
  claims: Readonly<Record<string, Schema.Json | undefined>>,
): string => {
  const input = `${segment({ ...header, alg: "ES256" })}.${segment(claims)}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: key.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${signature.toString("base64url")}`;
};

/** A random value for a `jti`, a state or a PKCE verifier. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** The SHA-256 of a text, base64url: a PKCE challenge, a token's `ath`. */
export const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

/** The address a proof names: without its query or fragment (RFC 9449, 4.2). */
const htuOf = (url: URL) => `${url.origin}${url.pathname}`;

/** A DPoP proof for one request, with the token's hash at a resource server. */
export const proofOf = (
  key: SigningKey,
  request: { readonly method: string; readonly url: URL },
  extra: { readonly nonce?: string | undefined; readonly accessToken?: string | undefined },
): string =>
  signedJwt(
    key,
    { typ: "dpop+jwt", jwk: key.publicJwk },
    {
      jti: randomToken(16),
      htm: request.method,
      htu: htuOf(request.url),
      iat: Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000),
      ...(extra.nonce === undefined ? {} : { nonce: extra.nonce }),
      ...(extra.accessToken === undefined ? {} : { ath: sha256(extra.accessToken) }),
    },
  );

/**
 * The nonces servers gave, by origin, for this process: each server's
 * latest, sent with the next proof. Lost on a restart, which costs one
 * request answered `use_dpop_nonce`.
 */
export const nonceBook = () => new Map<string, string>();

const ErrorBody = Schema.Struct({ error: Schema.String });

/** Whether a server refused a request to get a fresh nonce, before acting on it. */
const wantsNonce = (answer: PlatformAnswer): boolean => {
  if (answer.status === 401) {
    const challenge = answer.headers["www-authenticate"] ?? "";
    if (challenge.startsWith("DPoP") && challenge.includes("use_dpop_nonce")) return true;
  }
  if (answer.status !== 400 && answer.status !== 401) return false;
  try {
    return Option.exists(
      Schema.decodeUnknownOption(ErrorBody)(JSON.parse(new TextDecoder().decode(answer.body))),
      ({ error }) => error === "use_dpop_nonce",
    );
  } catch {
    return false;
  }
};

/**
 * Sends one request with a proof, and once more with the server's fresh
 * nonce when it refused the first for it: a server that asks for a nonce
 * refuses before acting on the request (RFC 9449, 8 and 9), so the second
 * send never doubles anything.
 */
export const sendWithProof = <E = never>(
  http: PlatformHttp["Service"],
  nonces: Map<string, string>,
  key: SigningKey,
  request: PlatformRequest<E>,
  accessToken?: string,
): Effect.Effect<PlatformAnswer, NoAnswer | E> =>
  Effect.gen(function* () {
    const origin = request.url.origin;
    const attempt = (nonce: string | undefined) =>
      http
        .send({
          ...request,
          headers: {
            ...request.headers,
            ...(accessToken === undefined ? {} : { authorization: `DPoP ${accessToken}` }),
            dpop: proofOf(
              key,
              { method: request.method, url: request.url },
              { nonce, accessToken },
            ),
          },
        })
        .pipe(
          Effect.tap((answer) =>
            Effect.sync(() => {
              const next = answer.headers["dpop-nonce"];
              if (next !== undefined && next !== "") nonces.set(origin, next);
            }),
          ),
        );
    const sent = nonces.get(origin);
    const first = yield* attempt(sent);

    const fresh = nonces.get(origin);
    return wantsNonce(first) && fresh !== undefined && fresh !== sent
      ? yield* attempt(fresh)
      : first;
  });

/**
 * The guarded client as a session bound to `key` uses it: a request the
 * SDK sends with the session's token as a bearer goes with the token as
 * DPoP and a proof instead; any other request (the video service's, under
 * a service token; a read without a session) goes as it is.
 */
export const dpopHttp = (
  http: PlatformHttp["Service"],
  nonces: Map<string, string>,
  key: SigningKey,
  accessToken: string,
): PlatformHttp["Service"] =>
  PlatformHttp.of({
    send: <E>(request: PlatformRequest<E>) => {
      const entries = Object.entries(request.headers);
      const bearer = entries.find(
        ([name, value]) =>
          name.toLowerCase() === "authorization" && value === `Bearer ${accessToken}`,
      );
      if (bearer === undefined) return http.send(request);
      const headers = Object.fromEntries(
        entries.filter(([name]) => name.toLowerCase() !== "authorization"),
      );
      return sendWithProof(http, nonces, key, { ...request, headers }, accessToken);
    },
  });
