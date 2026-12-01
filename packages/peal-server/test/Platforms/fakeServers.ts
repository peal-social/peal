import { createHash } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type NoAnswer, PlatformHttp, type PlatformRequest } from "../../src/Platforms/PlatformHttp.ts";

// Stand-ins for the platforms, speaking their shapes, behind the adapters'
// own HTTP port: each fake answers the requests to its origin, keeps what
// it was sent, and can lose an answer after acting on the request (the
// server cannot know), or refuse to answer. Synthetic data only.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A request as a fake reads it. */
export interface Incoming {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
  readonly json: unknown;
  readonly bytes: Uint8Array;
}

/** What a fake answers. */
export interface Reply {
  readonly status: number;
  readonly body?: unknown;
}

/** A fake server: what it answers each request. */
export type Handler = (request: Incoming) => Reply;

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** How the next request to an origin goes: answered, acted on and its answer lost, or never reaching it. */
export type Fate = "answer" | "loseAnswer" | "unreachable";

/** The fakes, by origin, behind `PlatformHttp`; `fates` holds how the next requests to each go. */
export const fakeHttp = (servers: Readonly<Record<string, Handler>>) => {
  const fates = new Map<string, Array<{ readonly match: (request: Incoming) => boolean; readonly fate: Fate }>>();
  const layer = Layer.succeed(PlatformHttp, {
    send: (request: PlatformRequest) =>
      Effect.suspend(() => {
        const handler = servers[request.url.origin];
        if (handler === undefined) {
          const noAnswer: NoAnswer = { _tag: "NoAnswer", sent: "unsent", reason: "unknownHost" };
          return Effect.fail(noAnswer);
        }
        const bytes = request.body ?? new Uint8Array();
        const text = decoder.decode(bytes);
        const incoming: Incoming = {
          method: request.method,
          path: request.url.pathname,
          query: request.url.searchParams,
          headers: Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value])),
          text,
          json: parse(text),
          bytes,
        };
        const pending = fates.get(request.url.origin) ?? [];
        const index = pending.findIndex((each) => each.match(incoming));
        const fate = index === -1 ? "answer" : pending[index]?.fate;
        if (index !== -1) pending.splice(index, 1);
        if (fate === "unreachable") return Effect.fail({ _tag: "NoAnswer", sent: "lost", reason: null } satisfies NoAnswer);
        const reply = handler(incoming);
        if (fate === "loseAnswer") return Effect.fail({ _tag: "NoAnswer", sent: "lost", reason: null } satisfies NoAnswer);
        return Effect.succeed({
          status: reply.status,
          headers: { "content-type": "application/json" },
          body: encoder.encode(reply.body === undefined ? "" : JSON.stringify(reply.body)),
        });
      }),
  });
  return {
    layer,
    /** The next request to `origin` that `match` accepts goes as `fate` says. */
    next: (origin: string, match: (request: Incoming) => boolean, fate: Fate) =>
      Effect.sync(() => {
        const pending = fates.get(origin) ?? [];
        pending.push({ match, fate });
        fates.set(origin, pending);
      }),
  };
};

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A made-up JWT that says when it expires; no signature anyone checks. */
export const syntheticJwt = (subject: string, expiresInSeconds: number, nonce: number) =>
  `${base64url({ alg: "none" })}.${base64url({ sub: subject, exp: Math.floor(Date.now() / 1000) + expiresInSeconds, n: nonce })}.synthetic`;

/** A post as the AppView shows it (`app.bsky.feed.defs#postView`). */
const postView = (uri: string, author: { readonly did: string; readonly handle: string }, record: unknown) => ({
  $type: "app.bsky.feed.defs#postView",
  uri,
  cid: `bafy-synthetic-cid-${uri.slice(uri.lastIndexOf("/") + 1)}`,
  author: { $type: "app.bsky.actor.defs#profileViewBasic", ...author },
  record,
  indexedAt: new Date().toISOString(),
});

/** A record the fake PDS keeps. */
export interface BlueskyRecord {
  readonly collection: string;
  readonly rkey: string;
  readonly uri: string;
  readonly value: Record<string, unknown>;
}

/**
 * A Bluesky PDS (and entryway) for one account: an app password signs in,
 * the session's access token is refused once `expire()` says so, a refresh
 * token works once (each refresh rotates it), records are kept by key and
 * a second create under a key is refused, blobs are taken, and the
 * AppView's reads (profiles, posts' counts, threads) answer from what it
 * holds.
 */
export const fakeBluesky = (origin: string, account: { readonly did: string; readonly handle: string; readonly appPassword: string }) => {
  let issued = 0;
  let access = "";
  let refresh = "";
  const usedRefresh = new Set<string>();
  const records: Array<BlueskyRecord> = [];
  const blobs: Array<{ readonly size: number; readonly mimeType: string }> = [];
  const replies: Array<{ readonly uri: string; readonly parent: string; readonly did: string; readonly handle: string; readonly text: string }> = [];
  const issue = () => {
    issued += 1;
    access = syntheticJwt(account.did, 7200, issued);
    refresh = `synthetic-refresh-${issued}`;
    return {
      accessJwt: access,
      refreshJwt: refresh,
      did: account.did,
      handle: account.handle,
      didDoc: { service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: origin }] },
    };
  };
  const authorized = (request: Incoming, token: string) => request.headers["authorization"] === `Bearer ${token}`;
  const expired = { status: 400, body: { error: "ExpiredToken", message: "synthetic: token has expired" } };
  const handler: Handler = (request) => {
    const method = request.path.replace(/^\/xrpc\//u, "");
    if (method === "com.atproto.server.createSession") {
      const body = request.json as { identifier?: string; password?: string };
      return body.identifier === account.handle && body.password === account.appPassword
        ? { status: 200, body: issue() }
        : { status: 401, body: { error: "AuthenticationRequired", message: "synthetic: invalid identifier or password" } };
    }
    if (method === "com.atproto.server.refreshSession") {
      const presented = (request.headers["authorization"] ?? "").replace(/^Bearer /u, "");
      if (presented !== refresh || usedRefresh.has(presented)) return expired;
      usedRefresh.add(presented);
      return { status: 200, body: issue() };
    }
    if (!authorized(request, access)) return expired;
    switch (method) {
      case "app.bsky.actor.getProfile":
        return {
          status: 200,
          body: { did: account.did, handle: account.handle, displayName: "Synthetic Sky", followersCount: 12, followsCount: 3, postsCount: records.length },
        };
      case "com.atproto.repo.uploadBlob":
        blobs.push({ size: request.bytes.byteLength, mimeType: request.headers["content-type"] ?? "" });
        return {
          status: 200,
          body: { blob: { $type: "blob", ref: { $link: `bafy-synthetic-${blobs.length}` }, mimeType: request.headers["content-type"], size: request.bytes.byteLength } },
        };
      case "com.atproto.repo.createRecord": {
        const body = request.json as { collection: string; rkey: string; record: Record<string, unknown> };
        if (records.some((each) => each.collection === body.collection && each.rkey === body.rkey)) {
          return { status: 400, body: { error: "InvalidRequest", message: "synthetic: record already exists" } };
        }
        const uri = `at://${account.did}/${body.collection}/${body.rkey}`;
        records.push({ collection: body.collection, rkey: body.rkey, uri, value: body.record });
        return { status: 200, body: { uri, cid: `bafy-synthetic-cid-${records.length}` } };
      }
      case "com.atproto.repo.getRecord": {
        const found = records.find((each) => each.collection === request.query.get("collection") && each.rkey === request.query.get("rkey"));
        return found === undefined
          ? { status: 400, body: { error: "RecordNotFound", message: "synthetic: not found" } }
          : { status: 200, body: { uri: found.uri, cid: `bafy-synthetic-cid-${found.rkey}`, value: found.value } };
      }
      case "com.atproto.repo.deleteRecord": {
        const body = request.json as { collection: string; rkey: string };
        const index = records.findIndex((each) => each.collection === body.collection && each.rkey === body.rkey);
        if (index !== -1) records.splice(index, 1);
        return { status: 200, body: {} };
      }
      case "app.bsky.feed.getPosts": {
        const uri = request.query.get("uris") ?? "";
        const found = records.find((each) => each.uri === uri);
        return {
          status: 200,
          body: {
            posts:
              found === undefined
                ? []
                : [
                    {
                      ...postView(uri, { did: account.did, handle: account.handle }, found.value),
                      likeCount: 7,
                      repostCount: 2,
                      replyCount: replies.filter((each) => each.parent === uri).length,
                      quoteCount: 1,
                    },
                  ],
          },
        };
      }
      case "app.bsky.feed.getPostThread": {
        const uri = request.query.get("uri") ?? "";
        const node = (at: string): unknown => ({
          $type: "app.bsky.feed.defs#threadViewPost",
          post: postView(at, { did: account.did, handle: account.handle }, { $type: "app.bsky.feed.post", text: "", createdAt: new Date().toISOString() }),
          replies: replies
            .filter((each) => each.parent === at)
            .map((each) => ({
              $type: "app.bsky.feed.defs#threadViewPost",
              post: postView(each.uri, { did: each.did, handle: each.handle }, { $type: "app.bsky.feed.post", text: each.text, createdAt: new Date().toISOString() }),
              replies: [],
            })),
        });
        return records.some((each) => each.uri === uri)
          ? { status: 200, body: { thread: node(uri) } }
          : { status: 400, body: { error: "NotFound", message: "synthetic: not found" } };
      }
      default:
        return { status: 404, body: { error: "MethodNotImplemented" } };
    }
  };
  return {
    origin,
    handler,
    records: () => [...records],
    blobs: () => [...blobs],
    /** The session's access token is refused from now on, as when its two hours are up. */
    expire: () => void (access = "expired"),
    /** Someone replied to a post. */
    replyTo: (parent: string, text: string) =>
      void replies.push({ uri: `at://did:plc:synthetic-reader/app.bsky.feed.post/r${replies.length}`, parent, did: "did:plc:synthetic-reader", handle: "reader.example", text }),
    sessions: () => issued,
  };
};

/**
 * A Mastodon instance: apps registered once, the authorization code
 * exchanged once with its PKCE verifier, statuses kept under their
 * Idempotency-Key for the hour (the same key answers the same status),
 * media taken (an image answered 202 at first when `processing`), and the
 * statuses' counts and context answered from what it holds.
 */
export const fakeMastodon = (origin: string, options: { readonly processing?: boolean } = {}) => {
  const apps: Array<{ readonly clientId: string; readonly clientSecret: string; readonly redirectUri: string }> = [];
  const codes = new Map<string, { readonly challenge: string; readonly clientId: string }>();
  const statuses: Array<{ readonly id: string; text: string; readonly mediaIds: ReadonlyArray<string>; readonly inReplyTo: string | null; readonly key: string | null; deleted: boolean; readonly account: string }> = [];
  const media = new Map<string, { polls: number; readonly description: string; readonly size: number }>();
  const token = "synthetic-mastodon-token";
  const handler: Handler = (request) => {
    if (request.path === "/.well-known/oauth-authorization-server") {
      return { status: 200, body: { scopes_supported: ["profile", "read:statuses", "write:statuses", "write:media"] } };
    }
    if (request.path === "/api/v1/apps" && request.method === "POST") {
      const body = request.json as { redirect_uris: string };
      const app = { clientId: `synthetic-client-${apps.length + 1}`, clientSecret: `synthetic-secret-${apps.length + 1}`, redirectUri: body.redirect_uris };
      apps.push(app);
      return { status: 200, body: { client_id: app.clientId, client_secret: app.clientSecret } };
    }
    if (request.path === "/oauth/token" && request.method === "POST") {
      const form = new URLSearchParams(request.text);
      const code = codes.get(form.get("code") ?? "");
      const app = apps.find((each) => each.clientId === form.get("client_id"));
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (code === undefined || app === undefined || app.clientSecret !== form.get("client_secret") || code.challenge !== challenge) {
        return { status: 400, body: { error: "invalid_grant" } };
      }
      codes.delete(form.get("code") ?? "");
      return { status: 200, body: { access_token: token, token_type: "Bearer", scope: "profile read:statuses write:statuses write:media" } };
    }
    if (request.headers["authorization"] !== `Bearer ${token}`) return { status: 401, body: { error: "The access token is invalid" } };
    if (request.path === "/api/v1/accounts/verify_credentials") {
      return { status: 200, body: { id: "109", username: "synthetic", display_name: "Synthetic Toot", followers_count: 40, following_count: 5, statuses_count: statuses.length } };
    }
    if (request.path === "/api/v2/media" && request.method === "POST") {
      const id = `${media.size + 1}`;
      const description = /name="description"\r\n\r\n([^\r]*)/u.exec(request.text)?.[1] ?? "";
      media.set(id, { polls: options.processing === true ? 1 : 0, description, size: request.bytes.byteLength });
      return { status: options.processing === true ? 202 : 200, body: { id } };
    }
    const mediaMatch = /^\/api\/v1\/media\/(\d+)$/u.exec(request.path);
    if (mediaMatch !== null) {
      const found = media.get(mediaMatch[1] ?? "");
      if (found === undefined) return { status: 404, body: {} };
      if (found.polls > 0) {
        found.polls -= 1;
        return { status: 206, body: { id: mediaMatch[1] } };
      }
      return { status: 200, body: { id: mediaMatch[1] } };
    }
    const view = (status: (typeof statuses)[number]) => ({
      id: status.id,
      url: `${origin}/@synthetic/${status.id}`,
      content: `<p>${status.text}</p>`,
      created_at: new Date().toISOString(),
      in_reply_to_id: status.inReplyTo,
      favourites_count: 4,
      reblogs_count: 1,
      replies_count: statuses.filter((each) => each.inReplyTo === status.id && !each.deleted).length,
      account: { id: status.account, acct: status.account === "109" ? "synthetic" : "reader@elsewhere.example", display_name: "" },
      media_attachments: status.mediaIds.map((id) => ({ id })),
    });
    if (request.path === "/api/v1/statuses" && request.method === "POST") {
      const key = request.headers["idempotency-key"] ?? null;
      const again = key === null ? undefined : statuses.find((each) => each.key === key);
      if (again !== undefined) return { status: 200, body: view(again) };
      const body = request.json as { status: string; media_ids?: ReadonlyArray<string>; in_reply_to_id?: string };
      const status = { id: `${1000 + statuses.length}`, text: body.status, mediaIds: body.media_ids ?? [], inReplyTo: body.in_reply_to_id ?? null, key, deleted: false, account: "109" };
      statuses.push(status);
      return { status: 200, body: view(status) };
    }
    const statusMatch = /^\/api\/v1\/statuses\/(\d+)(\/context|\/reblog)?$/u.exec(request.path);
    if (statusMatch !== null) {
      const found = statuses.find((each) => each.id === statusMatch[1] && !each.deleted);
      if (found === undefined) return { status: 404, body: { error: "Record not found" } };
      if (statusMatch[2] === "/context") {
        return { status: 200, body: { ancestors: [], descendants: statuses.filter((each) => each.inReplyTo === found.id && !each.deleted).map(view) } };
      }
      if (request.method === "DELETE") {
        found.deleted = true;
        return { status: 200, body: view(found) };
      }
      if (request.method === "PUT") {
        found.text = (request.json as { status: string }).status;
        return { status: 200, body: view(found) };
      }
      return { status: 200, body: view(found) };
    }
    return { status: 404, body: { error: "synthetic: not found" } };
  };
  return {
    origin,
    handler,
    apps: () => [...apps],
    statuses: () => statuses.filter((each) => !each.deleted).map((each) => ({ ...each })),
    media: () => [...media.entries()],
    /** The member approved Peal on the instance's page: the code the browser comes back with. */
    approve: (authorizeUrl: string) => {
      const url = new URL(authorizeUrl);
      const code = `synthetic-code-${codes.size + 1}`;
      codes.set(code, { challenge: url.searchParams.get("code_challenge") ?? "", clientId: url.searchParams.get("client_id") ?? "" });
      return { code, state: url.searchParams.get("state") ?? "" };
    },
    /** Someone else replied to a status. */
    replyTo: (statusId: string, text: string) =>
      void statuses.push({ id: `${1000 + statuses.length}`, text, mediaIds: [], inReplyTo: statusId, key: null, deleted: false, account: "77" }),
  };
};
