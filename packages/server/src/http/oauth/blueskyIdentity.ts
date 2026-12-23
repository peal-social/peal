import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import { decodeJsonResponse } from "./descriptors.ts";

const PLC_DID_RE = /^did:plc:[a-z0-9]{1,64}$/u;
const WEB_DID_RE = /^did:web:([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/u;
const BLUESKY_ENTRYWAY_ORIGIN = "https://bsky.social";
const BLUESKY_HOSTED_PDS_SUFFIX = ".host.bsky.network";
const RESOLVE_HANDLE_URL =
  "https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=";

/** Identity documents are a few hundred bytes, and did:web ones come from any host. */
const IDENTITY_LOOKUP_POLICY = { maxBytes: 64 * 1024, timeoutMs: 10_000 } as const;

const DidDocumentSchema = Schema.Struct({
  alsoKnownAs: Schema.optional(Schema.Array(Schema.String)),
  id: Schema.String,
  service: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        serviceEndpoint: Schema.optional(Schema.Unknown),
        type: Schema.optional(Schema.Unknown),
      }),
    ),
  ),
});

const ResolvedHandleSchema = Schema.Struct({ did: Schema.String });

/** `unavailable` means a lookup did not answer, so the same request may work later. */
export class BlueskyIdentityError extends Schema.TaggedError<
  BlueskyIdentityError,
  { readonly brand: unique symbol }
>()("BlueskyIdentityError", {
  kind: Schema.Literals(["mismatch", "unavailable"]),
  reason: Schema.String,
}) {}

const mismatch = (reason: string) => new BlueskyIdentityError({ kind: "mismatch", reason });

/** Fetches one identity document. A definite "not found" is a mismatch, never a retry. */
const lookUp = <S extends Schema.Decoder<unknown, never>>(input: {
  readonly notFoundReason: string;
  readonly publicHttp: PublicHttpShape;
  readonly schema: S;
  readonly url: string;
}): Effect.Effect<S["Type"], BlueskyIdentityError> =>
  Effect.gen(function* () {
    const { hostname } = new URL(input.url);
    const unavailable = new BlueskyIdentityError({
      kind: "unavailable",
      reason: `${hostname} did not answer an account identity lookup`,
    });
    const response = yield* input.publicHttp
      .executeWithPolicy(
        HttpClientRequest.get(input.url).pipe(
          HttpClientRequest.setHeader("accept", "application/json"),
        ),
        IDENTITY_LOOKUP_POLICY,
      )
      .pipe(Effect.mapError(() => unavailable));
    if (response.status === 400 || response.status === 404 || response.status === 410) {
      return yield* mismatch(input.notFoundReason);
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* unavailable;
    }

    const text = yield* response.text.pipe(Effect.mapError(() => unavailable));
    const decoded = yield* decodeJsonResponse(text, input.schema);

    return decoded === null ? yield* unavailable : decoded;
  });

const didDocumentUrl = (did: string): string | null => {
  if (PLC_DID_RE.test(did)) {
    return `https://plc.directory/${did}`;
  }
  const webHost = WEB_DID_RE.exec(did)?.[1];

  return webHost === undefined ? null : `https://${webHost}/.well-known/did.json`;
};

const pdsUrlOf = (document: typeof DidDocumentSchema.Type): URL | null => {
  const service = document.service?.find(
    ({ id, type }) =>
      (id === "#atproto_pds" || id === `${document.id}#atproto_pds`) &&
      type === "AtprotoPersonalDataServer",
  );
  const endpoint = service?.serviceEndpoint;

  return Schema.is(Schema.String)(endpoint) && URL.canParse(endpoint) ? new URL(endpoint) : null;
};

/** bsky.social signs in for every account on a server Bluesky runs. */
const servesAccountsOf = (origin: string, pds: URL): boolean =>
  origin === pds.origin ||
  (origin === BLUESKY_ENTRYWAY_ORIGIN &&
    pds.protocol === "https:" &&
    pds.hostname.endsWith(BLUESKY_HOSTED_PDS_SUFFIX));

/**
 * Checks what a server says about an account against the public AT Protocol records, because the
 * server is chosen by whoever connects the account: the DID document must name `origin` as the
 * account's server and list the handle, and the handle must resolve back to the same DID.
 */
export const verifyBlueskyIdentity = (input: {
  readonly did: string;
  readonly handle: string;
  readonly origin: string;
  readonly publicHttp: PublicHttpShape;
}): Effect.Effect<void, BlueskyIdentityError> =>
  Effect.gen(function* () {
    const { did, origin, publicHttp } = input;
    const handle = input.handle.replace(/^@/u, "").toLowerCase();
    const documentUrl = didDocumentUrl(did);
    if (documentUrl === null) {
      return yield* mismatch("The server returned an account ID Peal does not recognize");
    }

    const document = yield* lookUp({
      notFoundReason: "The account ID the server returned is not registered",
      publicHttp,
      schema: DidDocumentSchema,
      url: documentUrl,
    });
    const pds = pdsUrlOf(document);
    if (document.id !== did || pds === null || !servesAccountsOf(origin, pds)) {
      return yield* mismatch(`${new URL(origin).hostname} does not host this Bluesky account`);
    }

    const handleReason = `The handle ${handle} does not point to this Bluesky account`;
    if (document.alsoKnownAs?.some((uri) => uri.toLowerCase() === `at://${handle}`) !== true) {
      return yield* mismatch(handleReason);
    }
    const resolved = yield* lookUp({
      notFoundReason: handleReason,
      publicHttp,
      schema: ResolvedHandleSchema,
      url: `${RESOLVE_HANDLE_URL}${encodeURIComponent(handle)}`,
    });
    if (resolved.did !== did) {
      return yield* mismatch(handleReason);
    }
  });
