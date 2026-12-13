import { createHash, createPublicKey, verify } from "node:crypto";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";

// The AT Protocol's network for one account signed in with OAuth, behind
// the adapters' HTTP port, speaking the protocol's documented shapes
// (atproto.com/specs/oauth, RFC 9126, RFC 9449): the handle's host (its
// `/.well-known/atproto-did`), the PLC directory (the DID's document), the
// PDS (its protected resource's metadata, the repo's calls under DPoP-bound
// tokens, a nonce asked for first), the authorization server (PAR, the
// token endpoint, rotating refresh tokens, nonces), the public AppView and
// the video service. It checks every proof's signature, method, address,
// token hash and nonce, and every client assertion's signature against the
// key the test names. Synthetic data only.

export const oauthWorld = {
  handleHost: "https://oauth-user.bsky.test",
  plc: "https://plc.test",
  pds: "https://pds.oauth.test",
  auth: "https://auth.oauth.test",
  appView: "https://appview.test",
  video: "https://video.test",
  did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
  handle: "oauth-user.bsky.test",
} as const;

const decoder = new TextDecoder();

interface Jwt {
  readonly header: Schema.JsonObject;
  readonly claims: Schema.JsonObject;
  readonly valid: <T>(jwk: T) => boolean;
}

const jwtOf = (token: string): Jwt | null => {
  const [head, body, signature] = token.split(".");
  if (head === undefined || body === undefined || signature === undefined) return null;
  try {
    const header = JSON.parse(Buffer.from(head, "base64url").toString("utf8")) as Schema.JsonObject;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Schema.JsonObject;
    return {
      header,
      claims,
      valid: (jwk) => {
        try {
          const key = createPublicKey({ key: jwk as never, format: "jwk" });
          return verify(
            "sha256",
            Buffer.from(`${head}.${body}`),
            { key, dsaEncoding: "ieee-p1363" },
            Buffer.from(signature, "base64url"),
          );
        } catch {
          return false;
        }
      },
    };
  } catch {
    return null;
  }
};

const thumbprintOf = (jwk: Schema.JsonObject) =>
  createHash("sha256")
    .update(JSON.stringify({ crv: jwk["crv"], kty: jwk["kty"], x: jwk["x"], y: jwk["y"] }))
    .digest("base64url");

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

/** A record the fake PDS keeps. */
export interface StoredRecord {
  readonly collection: string;
  readonly rkey: string;
  readonly uri: string;
  readonly value: Schema.JsonObject;
}

/**
 * The network, for one account. `clientKey` is the public JWK the client's
 * assertions must verify with (a confidential client); none for a public one.
 */
export const fakeOAuthWorld = (
  options: {
    readonly clientKey?: Schema.JsonObject;
    /** More of the client's public keys, by `kid` (a rotation): a session is bound to the key that authenticated its sign-in. */
    readonly clientKeys?: Readonly<Record<string, Schema.JsonObject>>;
    readonly accessSeconds?: number;
  } = {},
) => {
  const w = oauthWorld;
  let nonceCount = 0;
  let authNonce = "auth-nonce-0";
  let pdsNonce = "pds-nonce-0";
  const pars = new Map<string, { readonly fields: URLSearchParams; readonly jkt: string }>();
  const codes = new Map<string, { readonly fields: URLSearchParams; readonly jkt: string }>();
  const access = new Map<string, { readonly jkt: string; readonly expires: number }>();
  const refreshTokens = new Map<
    string,
    { readonly jkt: string; readonly kid: string | null; used: boolean }
  >();
  const records: Array<StoredRecord> = [];
  const blobs: Array<{ readonly size: number }> = [];
  const videos: Array<{
    readonly name: string;
    readonly did: string;
    readonly size: number;
    readonly declaredLength: string | null;
  }> = [];
  let uploads = 0;
  const replies: Array<{
    readonly uri: string;
    readonly cid: string;
    readonly parent: string;
    readonly did: string;
    readonly handle: string;
    readonly text: string;
    readonly root: string;
  }> = [];
  const serviceTokens = new Set<string>();
  const jobs = new Map<string, { polls: number }>();
  let issued = 0;
  /** Every proof the servers checked: method, address, whether it carried a nonce. */
  const proofs: Array<{ readonly htm: unknown; readonly htu: unknown; readonly nonce: unknown }> =
    [];
  /** What the client asked the authorization server for, at PAR. */
  const asked: Array<URLSearchParams> = [];

  /** A DPoP proof checked: its key's thumbprint, or a reason it failed. */
  const proofOf = (
    request: Incoming,
    origin: string,
    expectedNonce: string,
    accessToken?: string,
  ): { readonly jkt: string } | { readonly error: string } => {
    const proof = jwtOf(request.headers["dpop"] ?? "");
    if (proof === null || proof.header["typ"] !== "dpop+jwt" || proof.header["alg"] !== "ES256")
      return { error: "invalid_dpop_proof" };
    const jwk = proof.header["jwk"] as Schema.JsonObject;
    if (!proof.valid(jwk)) return { error: "invalid_dpop_proof" };
    proofs.push({
      htm: proof.claims["htm"],
      htu: proof.claims["htu"],
      nonce: proof.claims["nonce"],
    });
    if (
      proof.claims["htm"] !== request.method ||
      proof.claims["htu"] !== `${origin}${request.path}`
    )
      return { error: "invalid_dpop_proof" };
    if (accessToken !== undefined && proof.claims["ath"] !== sha256(accessToken))
      return { error: "invalid_dpop_proof" };
    if (proof.claims["nonce"] !== expectedNonce) return { error: "use_dpop_nonce" };
    return { jkt: thumbprintOf(jwk) };
  };

  /** The key id the client authenticated with (null for a public client), or false when it did not. */
  const clientChecked = (fields: URLSearchParams): string | null | false => {
    if (options.clientKey === undefined)
      return fields.get("client_assertion") === null ? null : false;
    const assertion = jwtOf(fields.get("client_assertion") ?? "");
    if (assertion === null) return false;
    const kid = Predicate.isString(assertion.header["kid"]) ? assertion.header["kid"] : null;
    const key = (kid === null ? undefined : options.clientKeys?.[kid]) ?? options.clientKey;
    return fields.get("client_assertion_type") ===
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" &&
      assertion.valid(key) &&
      assertion.claims["iss"] === fields.get("client_id") &&
      assertion.claims["aud"] === w.auth
      ? kid
      : false;
  };

  const issue = (jkt: string, kid: string | null, scope: string): Reply => {
    issued += 1;
    const token = `synthetic-access-${issued}`;
    const refresh = `synthetic-refresh-${issued}`;
    access.set(token, { jkt, expires: Date.now() + (options.accessSeconds ?? 3600) * 1000 });
    refreshTokens.set(refresh, { jkt, kid, used: false });
    return {
      status: 200,
      body: {
        access_token: token,
        token_type: "DPoP",
        refresh_token: refresh,
        expires_in: options.accessSeconds ?? 3600,
        scope,
        sub: w.did,
      },
    };
  };

  const auth: Handler = (request) => {
    if (request.path === "/.well-known/oauth-authorization-server") {
      return {
        status: 200,
        body: {
          issuer: w.auth,
          authorization_endpoint: `${w.auth}/oauth/authorize`,
          token_endpoint: `${w.auth}/oauth/token`,
          pushed_authorization_request_endpoint: `${w.auth}/oauth/par`,
          dpop_signing_alg_values_supported: ["ES256"],
        },
      };
    }
    const fields = new URLSearchParams(request.text);
    const checked = proofOf(request, w.auth, authNonce);
    if ("error" in checked)
      return { status: 400, body: { error: checked.error }, headers: { "dpop-nonce": authNonce } };
    const kid = clientChecked(fields);
    if (kid === false) return { status: 401, body: { error: "invalid_client" } };
    if (request.path === "/oauth/par") {
      asked.push(fields);
      const requestUri = `urn:ietf:params:oauth:request_uri:synthetic-${pars.size + 1}`;
      pars.set(requestUri, { fields, jkt: checked.jkt });
      return { status: 201, body: { request_uri: requestUri, expires_in: 300 } };
    }
    if (request.path === "/oauth/token") {
      if (fields.get("grant_type") === "authorization_code") {
        const code = codes.get(fields.get("code") ?? "");
        codes.delete(fields.get("code") ?? "");
        if (
          code === undefined ||
          code.jkt !== checked.jkt ||
          code.fields.get("code_challenge") !== sha256(fields.get("code_verifier") ?? "") ||
          code.fields.get("redirect_uri") !== fields.get("redirect_uri")
        ) {
          return { status: 400, body: { error: "invalid_grant" } };
        }
        return issue(checked.jkt, kid, code.fields.get("scope") ?? "");
      }
      if (fields.get("grant_type") === "refresh_token") {
        const refresh = refreshTokens.get(fields.get("refresh_token") ?? "");
        if (refresh === undefined || refresh.used || refresh.jkt !== checked.jkt)
          return { status: 400, body: { error: "invalid_grant" } };
        // A confidential client's session is bound to the key that authenticated it.
        if (refresh.kid !== kid) return { status: 400, body: { error: "invalid_client" } };
        refresh.used = true;
        return issue(
          checked.jkt,
          kid,
          "atproto repo:app.bsky.feed.post?action=create&action=delete",
        );
      }
    }
    return { status: 404, body: { error: "not_found" } };
  };

  interface PostView {
    readonly $type: "app.bsky.feed.defs#postView";
    readonly uri: string;
    readonly cid: string;
    readonly author: {
      readonly $type: "app.bsky.actor.defs#profileViewBasic";
      readonly did: string;
      readonly handle: string;
    };
    readonly record: unknown;
    readonly indexedAt: string;
  }

  const postView = <T>(
    uri: string,
    author: { readonly did: string; readonly handle: string },
    record: T,
    cid: string,
  ): PostView => ({
    $type: "app.bsky.feed.defs#postView",
    uri,
    cid,
    author: { $type: "app.bsky.actor.defs#profileViewBasic", ...author },
    record,
    indexedAt: new Date().toISOString(),
  });

  const pds: Handler = (request) => {
    if (request.path === "/.well-known/oauth-protected-resource") {
      return { status: 200, body: { resource: w.pds, authorization_servers: [w.auth] } };
    }
    const method = request.path.replace(/^\/xrpc\//u, "");
    // Public: a record read by anyone, a handle resolved.
    if (method === "com.atproto.repo.getRecord") {
      if (request.headers["authorization"] !== undefined)
        return {
          status: 400,
          body: { error: "InvalidRequest", message: "synthetic: no token here" },
        };
      const found = records.find(
        (each) =>
          each.collection === request.query.get("collection") &&
          each.rkey === request.query.get("rkey"),
      );
      return found === undefined
        ? { status: 400, body: { error: "RecordNotFound", message: "synthetic: not found" } }
        : {
            status: 200,
            body: { uri: found.uri, cid: `bafy-oauth-${found.rkey}`, value: found.value },
          };
    }
    const authorization = request.headers["authorization"] ?? "";
    if (!authorization.startsWith("DPoP "))
      return { status: 401, body: { error: "AuthenticationRequired", message: "synthetic" } };
    const token = authorization.slice("DPoP ".length);
    const checked = proofOf(request, w.pds, pdsNonce, token);
    if ("error" in checked) {
      return checked.error === "use_dpop_nonce"
        ? {
            status: 401,
            body: { error: "use_dpop_nonce" },
            headers: { "dpop-nonce": pdsNonce, "www-authenticate": 'DPoP error="use_dpop_nonce"' },
          }
        : { status: 400, body: { error: "InvalidToken", message: "synthetic" } };
    }
    const bound = access.get(token);
    if (bound === undefined || bound.jkt !== checked.jkt || bound.expires < Date.now()) {
      return {
        status: 401,
        body: { error: "invalid_token" },
        headers: { "www-authenticate": 'DPoP error="invalid_token"' },
      };
    }
    return Match.value(method).pipe(
      Match.withReturnType<Reply>(),
      Match.when("com.atproto.repo.uploadBlob", () => {
        blobs.push({ size: request.bytes.byteLength });
        return {
          status: 200,
          body: {
            blob: {
              $type: "blob",
              ref: { $link: `bafy-oauth-blob-${blobs.length}` },
              mimeType: request.headers["content-type"],
              size: request.bytes.byteLength,
            },
          },
        };
      }),
      Match.when("com.atproto.server.getServiceAuth", () => {
        const serviceToken = `synthetic-service-${serviceTokens.size + 1}`;
        if (
          request.query.get("aud") !== `did:web:${new URL(w.pds).host}` ||
          request.query.get("lxm") !== "com.atproto.repo.uploadBlob"
        ) {
          return { status: 400, body: { error: "BadExpiration", message: "synthetic" } };
        }
        serviceTokens.add(serviceToken);
        return { status: 200, body: { token: serviceToken } };
      }),
      Match.whenOr("com.atproto.repo.createRecord", "com.atproto.repo.applyWrites", (matched) => {
        const body = request.json as {
          collection?: string;
          rkey?: string;
          record?: Schema.JsonObject;
          writes?: ReadonlyArray<{
            collection: string;
            rkey: string;
            value: Schema.JsonObject;
          }>;
        };
        const writes = body.writes ?? [
          { collection: body.collection ?? "", rkey: body.rkey ?? "", value: body.record ?? {} },
        ];
        if (
          writes.some((write) =>
            records.some(
              (each) => each.collection === write.collection && each.rkey === write.rkey,
            ),
          )
        ) {
          return {
            status: 400,
            body: { error: "InvalidRequest", message: "synthetic: record already exists" },
          };
        }
        for (const write of writes) {
          records.push({
            collection: write.collection,
            rkey: write.rkey,
            uri: `at://${w.did}/${write.collection}/${write.rkey}`,
            value: write.value,
          });
        }
        const [first] = writes;
        return matched === "com.atproto.repo.createRecord"
          ? {
              status: 200,
              body: {
                uri: `at://${w.did}/${first?.collection}/${first?.rkey}`,
                cid: `bafy-oauth-${first?.rkey}`,
              },
            }
          : { status: 200, body: { results: [] } };
      }),
      Match.when("com.atproto.repo.deleteRecord", () => {
        const body = request.json as { collection: string; rkey: string };
        const index = records.findIndex(
          (each) => each.collection === body.collection && each.rkey === body.rkey,
        );
        if (index !== -1) records.splice(index, 1);
        return { status: 200, body: {} };
      }),
      Match.when("com.atproto.repo.putRecord", () => {
        // A record written whole, made or replaced; `swapRecord` must name the record's hash as it is.
        const body = request.json as {
          collection: string;
          rkey: string;
          record: Schema.JsonObject;
          swapRecord?: string | null;
        };
        const index = records.findIndex(
          (each) => each.collection === body.collection && each.rkey === body.rkey,
        );
        const now = index === -1 ? null : `bafy-oauth-${records[index]?.rkey}`;
        if (body.swapRecord !== undefined && body.swapRecord !== now)
          return { status: 400, body: { error: "InvalidSwap", message: "synthetic" } };
        const stored = {
          collection: body.collection,
          rkey: body.rkey,
          uri: `at://${w.did}/${body.collection}/${body.rkey}`,
          value: body.record,
        };
        if (index === -1) records.push(stored);
        else records[index] = stored;
        return { status: 200, body: { uri: stored.uri, cid: `bafy-oauth-${body.rkey}` } };
      }),
      Match.orElse(() => ({ status: 404, body: { error: "MethodNotImplemented" } })),
    );
  };

  /** The public AppView: anyone reads, a token is refused (Peal sends none). */
  const appView: Handler = (request) => {
    if (request.headers["authorization"] !== undefined)
      return {
        status: 400,
        body: { error: "InvalidRequest", message: "synthetic: no token here" },
      };
    const method = request.path.replace(/^\/xrpc\//u, "");
    return Match.value(method).pipe(
      Match.withReturnType<Reply>(),
      Match.when("app.bsky.actor.getProfile", () => ({
        status: 200,
        body: {
          did: w.did,
          handle: w.handle,
          displayName: "Synthetic OAuth Sky",
          followersCount: 21,
          followsCount: 4,
          postsCount: records.length,
        },
      })),
      Match.when("com.atproto.identity.resolveHandle", () => {
        const handle = request.query.get("handle");
        return handle === "friend.bsky.test"
          ? { status: 200, body: { did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb" } }
          : { status: 400, body: { error: "HandleNotFound", message: "synthetic" } };
      }),
      Match.when("app.bsky.feed.getPosts", () => {
        const uris = request.query.getAll("uris");
        const posts = uris.flatMap((uri) => {
          const own = records.find((each) => each.uri === uri);
          if (own !== undefined) {
            return [
              {
                ...postView(
                  uri,
                  { did: w.did, handle: w.handle },
                  own.value,
                  `bafy-oauth-${own.rkey}`,
                ),
                likeCount: 3,
                repostCount: 1,
                replyCount: replies.filter((each) => each.parent === uri).length,
                quoteCount: 0,
              },
            ];
          }
          const reply = replies.find((each) => each.uri === uri);
          return reply === undefined
            ? []
            : [
                postView(
                  uri,
                  { did: reply.did, handle: reply.handle },
                  {
                    $type: "app.bsky.feed.post",
                    text: reply.text,
                    createdAt: new Date().toISOString(),
                    reply: {
                      root: { uri: reply.root, cid: "bafy-root" },
                      parent: { uri: reply.parent, cid: "bafy-parent" },
                    },
                  },
                  reply.cid,
                ),
              ];
        });
        return { status: 200, body: { posts } };
      }),
      Match.when("app.bsky.feed.getPostThread", () => {
        interface ThreadViewPost {
          readonly $type: "app.bsky.feed.defs#threadViewPost";
          readonly post: ReturnType<typeof postView>;
          readonly replies: ReadonlyArray<ThreadViewPost>;
        }
        const uri = request.query.get("uri") ?? "";
        const node = <T>(
          at: string,
          author: { readonly did: string; readonly handle: string },
          record: T,
          cid: string,
        ): ThreadViewPost => ({
          $type: "app.bsky.feed.defs#threadViewPost",
          post: postView(at, author, record, cid),
          replies: [
            ...records
              .values()
              .filter(
                (each) =>
                  each.collection === "app.bsky.feed.post" &&
                  (each.value["reply"] as { parent?: { uri?: string } } | undefined)?.parent
                    ?.uri === at,
              )
              .map((each) =>
                node(
                  each.uri,
                  { did: w.did, handle: w.handle },
                  each.value,
                  `bafy-oauth-${each.rkey}`,
                ),
              ),
            ...replies
              .values()
              .filter((each) => each.parent === at)
              .map((each) =>
                node(
                  each.uri,
                  { did: each.did, handle: each.handle },
                  {
                    $type: "app.bsky.feed.post",
                    text: each.text,
                    createdAt: new Date().toISOString(),
                  },
                  each.cid,
                ),
              ),
          ],
        });
        const own = records.find((each) => each.uri === uri);
        return own === undefined
          ? { status: 400, body: { error: "NotFound", message: "synthetic: not found" } }
          : {
              status: 200,
              body: {
                thread: node(
                  uri,
                  { did: w.did, handle: w.handle },
                  own.value,
                  `bafy-oauth-${own.rkey}`,
                ),
              },
            };
      }),
      Match.orElse(() => ({ status: 404, body: { error: "MethodNotImplemented" } })),
    );
  };

  /** The video service: a file under a service token the PDS signed, processed after one look at its job. */
  const video: Handler = (request) => {
    const method = request.path.replace(/^\/xrpc\//u, "");
    if (method === "app.bsky.video.uploadVideo") {
      const token = (request.headers["authorization"] ?? "").replace(/^Bearer /u, "");
      if (!serviceTokens.has(token))
        return { status: 401, body: { error: "AuthenticationRequired", message: "synthetic" } };
      const name = request.query.get("name") ?? "";
      const did = request.query.get("did") ?? "";
      uploads += 1;
      const again = videos.findIndex(
        (each) => each.name === name && each.size === request.bytes.byteLength,
      );
      // A video processed before: 409 `already_exists` with that job, as the service answers it.
      if (again !== -1) {
        jobs.set(`job-${again + 1}`, { polls: 0 });
        return {
          status: 409,
          body: {
            error: "already_exists",
            message: "Video already processed",
            jobId: `job-${again + 1}`,
            did,
            state: "JOB_STATE_COMPLETED",
          },
        };
      }
      videos.push({
        name,
        did,
        size: request.bytes.byteLength,
        declaredLength: request.headers["content-length"] ?? null,
      });
      jobs.set(`job-${videos.length}`, { polls: 1 });
      // The job's status itself, not wrapped in `jobStatus` as `getJobStatus` answers it.
      return {
        status: 200,
        body: { jobId: `job-${videos.length}`, did, state: "JOB_STATE_ENCODING" },
      };
    }
    if (method === "app.bsky.video.getJobStatus") {
      const jobId = request.query.get("jobId") ?? "";
      const job = jobs.get(jobId);
      if (job === undefined)
        return { status: 400, body: { error: "InvalidRequest", message: "synthetic" } };
      if (job.polls > 0) {
        job.polls -= 1;
        return {
          status: 200,
          body: { jobStatus: { jobId, did: w.did, state: "JOB_STATE_ENCODING", progress: 50 } },
        };
      }
      return {
        status: 200,
        body: {
          jobStatus: {
            jobId,
            did: w.did,
            state: "JOB_STATE_COMPLETED",
            blob: videoBlob(Number(jobId.slice(4))),
          },
        },
      };
    }
    return { status: 404, body: { error: "MethodNotImplemented" } };
  };

  const videoBlob = (index: number) => ({
    $type: "blob",
    ref: { $link: `bafy-oauth-video-${index}` },
    mimeType: "video/mp4",
    size: 1024,
  });

  const handleHost: Handler = (request) =>
    request.path === "/.well-known/atproto-did"
      ? { status: 200, text: w.did }
      : { status: 404, body: {} };

  const plc: Handler = (request) =>
    request.path === `/${w.did}`
      ? {
          status: 200,
          body: {
            id: w.did,
            alsoKnownAs: [`at://${w.handle}`],
            service: [
              { id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: w.pds },
            ],
          },
        }
      : { status: 404, body: { message: "DID not registered" } };

  return {
    servers: {
      [w.handleHost]: handleHost,
      [w.plc]: plc,
      [w.pds]: pds,
      [w.auth]: auth,
      [w.appView]: appView,
      [w.video]: video,
    },
    records: () => [...records],
    blobs: () => [...blobs],
    videos: () => [...videos],
    /** Every upload the video service received, a repeat included. */
    uploads: () => uploads,
    proofs: () => [...proofs],
    asked: () => [...asked],
    sessions: () => issued,
    /** The member approved Peal on the authorization server's page: the code the browser comes back with, for the state it was given. */
    approve: (authorizeUrl: string) => {
      const url = new URL(authorizeUrl);
      const par = pars.get(url.searchParams.get("request_uri") ?? "");
      if (par === undefined || par.fields.get("client_id") !== url.searchParams.get("client_id"))
        return null;
      const code = `synthetic-code-${codes.size + 1}`;
      codes.set(code, par);
      // The authorization server names itself on the way back (RFC 9207), as the AT Protocol asks.
      return { code, state: par.fields.get("state") ?? "", iss: w.auth };
    },
    /** Each server asks a fresh nonce from now on. */
    rotateNonces: () => {
      nonceCount += 1;
      authNonce = `auth-nonce-${nonceCount}`;
      pdsNonce = `pds-nonce-${nonceCount}`;
    },
    /** Every access token issued so far is refused from now on, as when it ran out. */
    expire: () => {
      for (const [token, bound] of access) access.set(token, { ...bound, expires: 0 });
    },
    /** Someone replied to a post. */
    replyTo: (parent: string, text: string) => {
      const index = replies.length;
      replies.push({
        uri: `at://did:plc:cccccccccccccccccccccccc/app.bsky.feed.post/r${index}`,
        cid: `bafy-reply-${index}`,
        parent,
        root: parent,
        did: "did:plc:cccccccccccccccccccccccc",
        handle: "reader.bsky.test",
        text,
      });
      return `at://did:plc:cccccccccccccccccccccccc/app.bsky.feed.post/r${index}`;
    },
  };
};

export const textOf = (bytes: Uint8Array) => decoder.decode(bytes);
