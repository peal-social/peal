import { createHash } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  type NoAnswer,
  type PlatformAnswer,
  PlatformHttp,
  type PlatformRequest,
} from "../../src/Platforms/PlatformHttp.ts";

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
  readonly headers: Readonly<globalThis.Record<string, string>>;
  readonly text: string;
  readonly json: unknown;
  readonly bytes: Uint8Array;
  /** How a streamed body came: its chunks and the largest of them; null for a body in one piece. */
  readonly streamed: { readonly chunks: number; readonly largest: number } | null;
}

/**
 * A streamed body read whole, as a server receives it, and how it came;
 * a stream whose bytes are not the length it said is a defect.
 */
export const received = <E>(
  request: PlatformRequest<E>,
): Effect.Effect<{ readonly bytes: Uint8Array; readonly streamed: Incoming["streamed"] }, E> =>
  request.stream === undefined
    ? Effect.succeed({ bytes: request.body ?? new Uint8Array(), streamed: null })
    : Effect.map(Stream.runCollect(request.stream.chunks), (chunks) => {
        const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
        if (size !== request.stream?.length)
          throw new Error(`a streamed body of ${size} bytes said ${request.stream?.length}`);
        const bytes = new Uint8Array(size);
        let at = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, at);
          at += chunk.byteLength;
        }
        return {
          bytes,
          streamed: {
            chunks: chunks.length,
            largest: Math.max(0, ...chunks.map((chunk) => chunk.byteLength)),
          },
        };
      });

/** What a fake answers. */
export interface Reply {
  readonly status: number;
  readonly body?: unknown;
  /** Headers besides the JSON content type (lower-case names): a created resource's id, an upload's ETag. */
  readonly headers?: Readonly<globalThis.Record<string, string>>;
  /** A body sent as it is, not as JSON (a text answer). */
  readonly text?: string;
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
export const fakeHttp = (servers: Readonly<globalThis.Record<string, Handler>>) => {
  const fates = new Map<
    string,
    Array<{ readonly match: (request: Incoming) => boolean; readonly fate: Fate }>
  >();
  const layer = Layer.succeed(PlatformHttp, {
    send: <E>(request: PlatformRequest<E>): Effect.Effect<PlatformAnswer, NoAnswer | E> =>
      Effect.suspend((): Effect.Effect<PlatformAnswer, NoAnswer | E> => {
        const handler = servers[request.url.origin];
        if (handler === undefined) {
          const noAnswer: NoAnswer = { _tag: "NoAnswer", sent: "unsent", reason: "unknownHost" };
          return Effect.fail(noAnswer);
        }
        return Effect.flatMap(received(request), ({ bytes, streamed }) => {
          const text = decoder.decode(bytes);
          const incoming: Incoming = {
            method: request.method,
            path: request.url.pathname,
            query: request.url.searchParams,
            headers: Record.mapKeys(request.headers, (name) => name.toLowerCase()),
            text,
            json: parse(text),
            bytes,
            streamed,
          };
          const pending = fates.get(request.url.origin) ?? [];
          const index = pending.findIndex((each) => each.match(incoming));
          const fate = index === -1 ? "answer" : pending[index]?.fate;
          if (index !== -1) pending.splice(index, 1);
          if (fate === "unreachable")
            return Effect.fail({ _tag: "NoAnswer", sent: "lost", reason: null } satisfies NoAnswer);
          const reply = handler(incoming);
          if (fate === "loseAnswer")
            return Effect.fail({ _tag: "NoAnswer", sent: "lost", reason: null } satisfies NoAnswer);
          return Effect.succeed({
            status: reply.status,
            headers: { "content-type": "application/json", ...reply.headers },
            body: encoder.encode(
              reply.text ?? (reply.body === undefined ? "" : JSON.stringify(reply.body)),
            ),
          });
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

const base64url = <T>(value: T) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A made-up JWT that says when it expires; no signature anyone checks. */
export const syntheticJwt = (subject: string, expiresInSeconds: number, nonce: number) =>
  `${base64url({ alg: "none" })}.${base64url({ sub: subject, exp: Math.floor(Date.now() / 1000) + expiresInSeconds, n: nonce })}.synthetic`;

/** A post as the AppView shows it (`app.bsky.feed.defs#postView`). */
const postView = <T>(
  uri: string,
  author: { readonly did: string; readonly handle: string },
  record: T,
) => ({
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
  readonly value: Schema.JsonObject;
}

/**
 * A Bluesky PDS (and entryway) for one account: an app password signs in,
 * the session's access token is refused once `expire()` says so, a refresh
 * token works once (each refresh rotates it), records are kept by key and
 * a second create under a key is refused, blobs are taken, and the
 * AppView's reads (profiles, posts' counts, threads) answer from what it
 * holds.
 */
export const fakeBluesky = (
  origin: string,
  account: { readonly did: string; readonly handle: string; readonly appPassword: string },
  /** How long an access token it issues lasts: two hours, as Bluesky's, unless said (a token that ran out at once). */
  options: { readonly accessSeconds?: number } = {},
) => {
  let issued = 0;
  let access = "";
  let refresh = "";
  let refusing = false;
  const usedRefresh = new Set<string>();
  const records: Array<BlueskyRecord> = [];
  const blobs: Array<{ readonly size: number; readonly mimeType: string }> = [];
  const replies: Array<{
    readonly uri: string;
    readonly parent: string;
    readonly did: string;
    readonly handle: string;
    readonly text: string;
  }> = [];
  const issue = () => {
    issued += 1;
    access = syntheticJwt(account.did, options.accessSeconds ?? 7200, issued);
    refresh = `synthetic-refresh-${issued}`;
    return {
      accessJwt: access,
      refreshJwt: refresh,
      did: account.did,
      handle: account.handle,
      didDoc: {
        service: [
          { id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: origin },
        ],
      },
    };
  };
  const authorized = (request: Incoming, token: string) =>
    request.headers["authorization"] === `Bearer ${token}`;
  const expired = {
    status: 400,
    body: { error: "ExpiredToken", message: "synthetic: token has expired" },
  };
  const handler: Handler = (request) => {
    const method = request.path.replace(/^\/xrpc\//u, "");
    if (method === "com.atproto.server.createSession") {
      const body = request.json as { identifier?: string; password?: string };
      return body.identifier === account.handle && body.password === account.appPassword
        ? { status: 200, body: issue() }
        : {
            status: 401,
            body: {
              error: "AuthenticationRequired",
              message: "synthetic: invalid identifier or password",
            },
          };
    }
    if (method === "com.atproto.server.refreshSession") {
      const presented = (request.headers["authorization"] ?? "").replace(/^Bearer /u, "");
      if (presented !== refresh || usedRefresh.has(presented)) return expired;
      usedRefresh.add(presented);
      return { status: 200, body: issue() };
    }
    if (refusing || !authorized(request, access)) return expired;
    return Match.value(method).pipe(
      Match.withReturnType<Reply>(),
      Match.when("app.bsky.actor.getProfile", () => ({
        status: 200,
        body: {
          did: account.did,
          handle: account.handle,
          displayName: "Synthetic Sky",
          followersCount: 12,
          followsCount: 3,
          postsCount: records.length,
        },
      })),
      Match.when("com.atproto.repo.uploadBlob", () => {
        blobs.push({
          size: request.bytes.byteLength,
          mimeType: request.headers["content-type"] ?? "",
        });
        return {
          status: 200,
          body: {
            blob: {
              $type: "blob",
              ref: { $link: `bafy-synthetic-${blobs.length}` },
              mimeType: request.headers["content-type"],
              size: request.bytes.byteLength,
            },
          },
        };
      }),
      Match.when("com.atproto.repo.createRecord", () => {
        const body = request.json as {
          collection: string;
          rkey: string;
          record: Schema.JsonObject;
        };
        if (
          records.some((each) => each.collection === body.collection && each.rkey === body.rkey)
        ) {
          return {
            status: 400,
            body: { error: "InvalidRequest", message: "synthetic: record already exists" },
          };
        }
        const uri = `at://${account.did}/${body.collection}/${body.rkey}`;
        records.push({ collection: body.collection, rkey: body.rkey, uri, value: body.record });
        return { status: 200, body: { uri, cid: `bafy-synthetic-cid-${records.length}` } };
      }),
      Match.when("com.atproto.repo.getRecord", () => {
        const found = records.find(
          (each) =>
            each.collection === request.query.get("collection") &&
            each.rkey === request.query.get("rkey"),
        );
        return found === undefined
          ? { status: 400, body: { error: "RecordNotFound", message: "synthetic: not found" } }
          : {
              status: 200,
              body: { uri: found.uri, cid: `bafy-synthetic-cid-${found.rkey}`, value: found.value },
            };
      }),
      Match.when("com.atproto.repo.deleteRecord", () => {
        const body = request.json as { collection: string; rkey: string };
        const index = records.findIndex(
          (each) => each.collection === body.collection && each.rkey === body.rkey,
        );
        if (index !== -1) records.splice(index, 1);
        return { status: 200, body: {} };
      }),
      Match.when("app.bsky.feed.getPosts", () => {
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
      }),
      Match.when("app.bsky.feed.getPostThread", () => {
        interface ThreadViewPost {
          readonly $type: "app.bsky.feed.defs#threadViewPost";
          readonly post: ReturnType<typeof postView>;
          readonly replies: ReadonlyArray<ThreadViewPost>;
        }
        const uri = request.query.get("uri") ?? "";
        const node = (at: string): ThreadViewPost => ({
          $type: "app.bsky.feed.defs#threadViewPost",
          post: postView(
            at,
            { did: account.did, handle: account.handle },
            { $type: "app.bsky.feed.post", text: "", createdAt: new Date().toISOString() },
          ),
          replies: replies
            .values()
            .filter((each) => each.parent === at)
            .map((each): ThreadViewPost => ({
              $type: "app.bsky.feed.defs#threadViewPost",
              post: postView(
                each.uri,
                { did: each.did, handle: each.handle },
                {
                  $type: "app.bsky.feed.post",
                  text: each.text,
                  createdAt: new Date().toISOString(),
                },
              ),
              replies: [],
            }))
            .toArray(),
        });
        return records.some((each) => each.uri === uri)
          ? { status: 200, body: { thread: node(uri) } }
          : { status: 400, body: { error: "NotFound", message: "synthetic: not found" } };
      }),
      Match.orElse(() => ({ status: 404, body: { error: "MethodNotImplemented" } })),
    );
  };
  return {
    origin,
    handler,
    records: () => [...records],
    blobs: () => [...blobs],
    /** The session's access token is refused from now on, as when its two hours are up. */
    expire: () => void (access = "expired"),
    /** Every access token is refused from now on, a renewed one too, while a refresh still works. */
    refuseTokens: () => void (refusing = true),
    /** Someone replied to a post. */
    replyTo: (parent: string, text: string) =>
      void replies.push({
        uri: `at://did:plc:synthetic-reader/app.bsky.feed.post/r${replies.length}`,
        parent,
        did: "did:plc:synthetic-reader",
        handle: "reader.example",
        text,
      }),
    sessions: () => issued,
  };
};

/**
 * A Mastodon instance: apps registered once, the authorization code
 * exchanged once with its PKCE verifier, statuses kept under their
 * Idempotency-Key for the hour (the same key answers the same status),
 * media taken (an image answered 202 at first when `processing`), and the
 * statuses' counts and context answered from what it holds: a status's
 * visibility, warning, sensitivity and poll as sent, the accounts its text
 * mentions, and the account's direct conversations (by the accounts their
 * statuses reach, the latest first). Account 109 is the connected one
 * (`synthetic`), 77 someone elsewhere (`reader@elsewhere.example`).
 */
export const fakeMastodon = (origin: string, options: { readonly processing?: boolean } = {}) => {
  const apps: Array<{
    readonly clientId: string;
    readonly clientSecret: string;
    readonly redirectUri: string;
  }> = [];
  const codes = new Map<string, { readonly challenge: string; readonly clientId: string }>();
  interface FakeStatus {
    readonly id: string;
    text: string;
    readonly mediaIds: ReadonlyArray<string>;
    readonly inReplyTo: string | null;
    readonly key: string | null;
    deleted: boolean;
    readonly account: string;
    readonly visibility?: string;
    spoiler?: string;
    sensitive?: boolean;
    readonly poll?: Schema.Json;
    readonly sent?: Schema.JsonObject;
  }
  const statuses: Array<FakeStatus> = [];
  const accts = new Map<string, string>([
    ["109", "synthetic"],
    ["77", "reader@elsewhere.example"],
  ]);
  const mentioned = (text: string) =>
    Array.from(accts.entries())
      .filter(([, acct]) =>
        new RegExp(`(^|\\s)@${acct.replaceAll(".", "\\.")}(\\s|$)`, "u").test(text),
      )
      .map(([id]) => id);
  const media = new Map<
    string,
    { polls: number; readonly description: string; readonly size: number }
  >();
  const token = "synthetic-mastodon-token";
  const handler: Handler = (request) => {
    if (request.path === "/.well-known/oauth-authorization-server") {
      return {
        status: 200,
        body: { scopes_supported: ["profile", "read:statuses", "write:statuses", "write:media"] },
      };
    }
    if (request.path === "/api/v1/apps" && request.method === "POST") {
      const body = request.json as { redirect_uris: string };
      const app = {
        clientId: `synthetic-client-${apps.length + 1}`,
        clientSecret: `synthetic-secret-${apps.length + 1}`,
        redirectUri: body.redirect_uris,
      };
      apps.push(app);
      return { status: 200, body: { client_id: app.clientId, client_secret: app.clientSecret } };
    }
    if (request.path === "/oauth/token" && request.method === "POST") {
      const form = new URLSearchParams(request.text);
      const code = codes.get(form.get("code") ?? "");
      const app = apps.find((each) => each.clientId === form.get("client_id"));
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (
        code === undefined ||
        app === undefined ||
        app.clientSecret !== form.get("client_secret") ||
        code.challenge !== challenge
      ) {
        return { status: 400, body: { error: "invalid_grant" } };
      }
      codes.delete(form.get("code") ?? "");
      return {
        status: 200,
        body: {
          access_token: token,
          token_type: "Bearer",
          scope: "profile read:statuses write:statuses write:media",
        },
      };
    }
    if (request.headers["authorization"] !== `Bearer ${token}`)
      return { status: 401, body: { error: "The access token is invalid" } };
    if (request.path === "/api/v1/accounts/verify_credentials") {
      return {
        status: 200,
        body: {
          id: "109",
          username: "synthetic",
          display_name: "Synthetic Toot",
          followers_count: 40,
          following_count: 5,
          statuses_count: statuses.length,
        },
      };
    }
    if (request.path === "/api/v2/media" && request.method === "POST") {
      const id = `${media.size + 1}`;
      const description = /name="description"\r\n\r\n([^\r]*)/u.exec(request.text)?.[1] ?? "";
      media.set(id, {
        polls: options.processing === true ? 1 : 0,
        description,
        size: request.bytes.byteLength,
      });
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
    const view = (status: FakeStatus) => ({
      id: status.id,
      url: `${origin}/@synthetic/${status.id}`,
      content: `<p>${status.text}</p>`,
      created_at: new Date().toISOString(),
      in_reply_to_id: status.inReplyTo,
      favourites_count: 4,
      reblogs_count: 1,
      replies_count: statuses.filter((each) => each.inReplyTo === status.id && !each.deleted)
        .length,
      account: {
        id: status.account,
        acct: accts.get(status.account) ?? "someone",
        display_name: "",
      },
      media_attachments: status.mediaIds.map((id) => ({ id })),
      visibility: status.visibility ?? "public",
      spoiler_text: status.spoiler ?? "",
      sensitive: status.sensitive ?? false,
      poll: status.poll ?? null,
      mentions: mentioned(status.text).map((id) => ({ id, acct: accts.get(id) ?? "" })),
    });
    const live = () => statuses.filter((each) => !each.deleted);
    const descendantsOf = (id: string): Array<FakeStatus> =>
      live()
        .filter((each) => each.inReplyTo === id)
        .flatMap((each) => [each, ...descendantsOf(each.id)]);
    const ancestorsOf = (status: FakeStatus): Array<FakeStatus> => {
      const parent = live().find((each) => each.id === status.inReplyTo);
      return parent === undefined ? [] : [...ancestorsOf(parent), parent];
    };
    /** Who a direct status reaches besides the account: its author and those it mentions. */
    const reachOf = (status: FakeStatus) =>
      [...new Set([status.account, ...mentioned(status.text)])]
        .filter((id) => id !== "109")
        .toSorted();
    if (request.path === "/api/v1/conversations" && request.method === "GET") {
      const direct = live().filter((each) => each.visibility === "direct");
      const keys = [...new Set(direct.map((each) => reachOf(each).join(",")))];
      const conversations = keys
        .map((key) => {
          const last = direct.filter((each) => reachOf(each).join(",") === key).at(-1);
          return {
            id: `conv-${key.replaceAll(",", "-")}`,
            accounts: key
              .split(",")
              .map((id) => ({ id, acct: accts.get(id) ?? "someone", display_name: "" })),
            last_status: last === undefined ? null : view(last),
            unread: false,
          };
        })
        .toReversed();
      return { status: 200, body: conversations };
    }
    if (request.path === "/api/v1/statuses" && request.method === "POST") {
      const key = request.headers["idempotency-key"] ?? null;
      const again = key === null ? undefined : statuses.find((each) => each.key === key);
      if (again !== undefined) return { status: 200, body: view(again) };
      const body = request.json as {
        status: string;
        media_ids?: ReadonlyArray<string>;
        in_reply_to_id?: string;
        visibility?: string;
        spoiler_text?: string;
        sensitive?: boolean;
        poll?: Schema.Json;
      } & Schema.JsonObject;
      if (
        body.in_reply_to_id !== undefined &&
        !live().some((each) => each.id === body.in_reply_to_id)
      )
        return { status: 404, body: { error: "Record not found" } };
      const status: FakeStatus = {
        id: `${1000 + statuses.length}`,
        text: body.status,
        mediaIds: body.media_ids ?? [],
        inReplyTo: body.in_reply_to_id ?? null,
        key,
        deleted: false,
        account: "109",
        ...(body.visibility === undefined ? {} : { visibility: body.visibility }),
        ...(body.spoiler_text === undefined ? {} : { spoiler: body.spoiler_text }),
        ...(body.sensitive === undefined ? {} : { sensitive: body.sensitive }),
        ...(body.poll === undefined ? {} : { poll: body.poll }),
        sent: body,
      };
      statuses.push(status);
      return { status: 200, body: view(status) };
    }
    const statusMatch = /^\/api\/v1\/statuses\/(\d+)(\/context|\/reblog)?$/u.exec(request.path);
    if (statusMatch !== null) {
      const found = statuses.find((each) => each.id === statusMatch[1] && !each.deleted);
      if (found === undefined) return { status: 404, body: { error: "Record not found" } };
      if (statusMatch[2] === "/context") {
        return {
          status: 200,
          body: {
            ancestors: ancestorsOf(found).map(view),
            descendants: descendantsOf(found.id).map(view),
          },
        };
      }
      if (request.method === "DELETE") {
        found.deleted = true;
        return { status: 200, body: view(found) };
      }
      if (request.method === "PUT") {
        // An edit replaces the status: what it leaves out is cleared.
        const body = request.json as { status: string; spoiler_text?: string; sensitive?: boolean };
        found.text = body.status;
        found.spoiler = body.spoiler_text ?? "";
        found.sensitive = body.sensitive ?? false;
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
    statuses: () =>
      statuses
        .values()
        .filter((each) => !each.deleted)
        .map((each) => ({ ...each }))
        .toArray(),
    media: () => [...media.entries()],
    /** The member approved Peal on the instance's page: the code the browser comes back with. */
    approve: (authorizeUrl: string) => {
      const url = new URL(authorizeUrl);
      const code = `synthetic-code-${codes.size + 1}`;
      codes.set(code, {
        challenge: url.searchParams.get("code_challenge") ?? "",
        clientId: url.searchParams.get("client_id") ?? "",
      });
      return { code, state: url.searchParams.get("state") ?? "" };
    },
    /** Someone else replied to a status (`visibility` public unless said); its id. */
    replyTo: (statusId: string | null, text: string, visibility = "public") => {
      const id = `${1000 + statuses.length}`;
      statuses.push({
        id,
        text,
        mediaIds: [],
        inReplyTo: statusId,
        key: null,
        deleted: false,
        account: "77",
        visibility,
      });
      return id;
    },
  };
};
