import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  AccountCounts,
  CallRefusal,
  CommentsRead,
  Grant,
  Outcome,
  PlatformAdapter,
  PlatformComment,
  PostRead,
  PublishCall,
  Reached,
  Renewed,
  ReplyCall,
} from "../Adapter.ts";
import { bodyAs, json, outage, readAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { PlatformHttp, type PlatformAnswer, type PlatformRequest } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { facetsOf } from "./Facets.ts";
import { recordKeyOf } from "./RecordKey.ts";

// Bluesky, through the account's PDS, with an app password: the member
// gives their handle and an app password made for Peal; the session's
// access token (two hours) is renewed with its refresh token, which works
// once (each renewal rotates it). From the old server's publishing client
// (`publishing/infrastructure/platforms/bluesky/`), its gates, analytics'
// and the inbox's readers, on this contract. Not ported yet: the OAuth
// sign-in with DPoP (`/connect/bluesky/callback` and the client documents),
// videos (the video service), the threadgate and postgate records, mentions.

const postCollection = "app.bsky.feed.post";
const repostCollection = "app.bsky.feed.repost";

// From the lexicons: images of at most 2,000,000 bytes, four to a post.
const maxImageBytes = 2_000_000;
const maxImages = 4;

/** Keeps a refresh token in use: Peal renews the session a month after each renewal. */
const keepAlive = Duration.days(30);

/** What the adapter needs to know of where Bluesky is. */
export interface BlueskySettings {
  /** Where an app password signs in: Bluesky's entryway, which answers for the PDS the account lives on. */
  readonly entryway: URL;
}

const XrpcError = Schema.Struct({ error: Schema.String });

const Session = Schema.Struct({
  accessJwt: Schema.NonEmptyString,
  refreshJwt: Schema.NonEmptyString,
  did: Schema.String.check(Schema.isStartingWith("did:")),
  handle: Schema.String,
  didDoc: Schema.optionalKey(
    Schema.Struct({
      service: Schema.optionalKey(
        Schema.Array(Schema.Struct({ id: Schema.String, type: Schema.String, serviceEndpoint: Schema.String })),
      ),
    }),
  ),
});

const Profile = Schema.Struct({
  displayName: Schema.optionalKey(Schema.String),
  avatar: Schema.optionalKey(Schema.String),
  followersCount: Schema.optionalKey(Schema.Int),
  followsCount: Schema.optionalKey(Schema.Int),
  postsCount: Schema.optionalKey(Schema.Int),
});

const Blob = Schema.Struct({
  $type: Schema.Literal("blob"),
  ref: Schema.Struct({ $link: Schema.String }),
  mimeType: Schema.String,
  size: Schema.Number,
});
const Uploaded = Schema.Struct({ blob: Blob });

const StrongRef = Schema.Struct({ uri: Schema.NonEmptyString, cid: Schema.NonEmptyString });
const Stored = Schema.Struct({
  uri: Schema.NonEmptyString,
  cid: Schema.NonEmptyString,
  value: Schema.Struct({ createdAt: Schema.String, text: Schema.optionalKey(Schema.String) }),
});

const PostView = Schema.Struct({
  uri: Schema.String,
  likeCount: Schema.optionalKey(Schema.Int),
  repostCount: Schema.optionalKey(Schema.Int),
  replyCount: Schema.optionalKey(Schema.Int),
  quoteCount: Schema.optionalKey(Schema.Int),
});
const Posts = Schema.Struct({ posts: Schema.Array(PostView) });

interface ThreadNode {
  readonly post?: {
    readonly uri: string;
    readonly author: { readonly did: string; readonly handle: string; readonly displayName?: string };
    readonly record: { readonly text?: string; readonly createdAt?: string };
  };
  readonly replies?: ReadonlyArray<ThreadNode>;
}
const Node: Schema.Codec<ThreadNode, unknown> = Schema.Struct({
  post: Schema.optionalKey(
    Schema.Struct({
      uri: Schema.String,
      author: Schema.Struct({ did: Schema.String, handle: Schema.String, displayName: Schema.optionalKey(Schema.String) }),
      record: Schema.Struct({ text: Schema.optionalKey(Schema.String), createdAt: Schema.optionalKey(Schema.String) }),
    }),
  ),
  replies: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<ThreadNode, unknown> => Node))),
});
const Thread = Schema.Struct({ thread: Node });

/** A JWT's expiry, read without checking it: it is the platform's to check. */
const expiryOf = (jwt: string): DateTime.Utc | null => {
  const payload = jwt.split(".")[1];
  if (payload === undefined) return null;
  try {
    const exp = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { readonly exp?: unknown }).exp;
    return typeof exp === "number" ? DateTime.makeUnsafe(exp * 1000) : null;
  } catch {
    return null;
  }
};

/** The PDS a session's DID document names, else where it signed in. */
const pdsOf = (session: typeof Session.Type, entryway: URL): string =>
  session.didDoc?.service?.find((service) => service.id === "#atproto_pds")?.serviceEndpoint ?? entryway.origin;

/** A post's public address on the Bluesky app. */
const permalinkOf = (did: string, recordKey: string) => `https://bsky.app/profile/${did}/post/${recordKey}`;

/** The record key at the end of an `at://` address. */
const keyOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

export const blueskyAdapter = (settings: BlueskySettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const now = () => Date.now();

    /** The account a grant reaches: its DID and its PDS. */
    const accountOf = (secret: Secret) =>
      secret.account === undefined || secret.account.server === null
        ? Effect.fail(new TokenRefused())
        : Effect.succeed({ did: secret.account.id, pds: secret.account.server });

    const xrpc = (secret: Secret, request: Omit<PlatformRequest, "url" | "headers"> & {
      readonly method: PlatformRequest["method"];
      readonly path: string;
      readonly query?: Readonly<Record<string, string>>;
      readonly headers?: Readonly<Record<string, string>>;
      readonly token?: "access" | "refresh";
    }) =>
      Effect.gen(function* () {
        const { pds } = yield* accountOf(secret);
        const url = new URL(`/xrpc/${request.path}`, pds);
        for (const [name, value] of Object.entries(request.query ?? {})) url.searchParams.set(name, value);
        const token = request.token === "refresh" ? secret.refreshToken : secret.accessToken;
        return yield* http.send({
          url,
          method: request.method,
          headers: { ...request.headers, authorization: `Bearer ${token ?? ""}` },
          body: request.body,
          ...(request.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
          ...(request.timeout === undefined ? {} : { timeout: request.timeout }),
        });
      });

    /**
     * A refusal, by the status and the XRPC error name, never the message:
     * a refused or expired token; a rate limit or an outage; else what was
     * sent was refused.
     */
    const refusalOf = (answer: PlatformAnswer, as: "content" | "media" = "content"): CallRefusal => {
      const down = outage(answer, now());
      if (down !== null) return down;
      const name = Option.getOrNull(Option.map(bodyAs(XrpcError)(answer), ({ error }) => error));
      if (answer.status === 401 || name === "ExpiredToken" || name === "InvalidToken" || name === "AuthenticationRequired") {
        return new TokenRefused();
      }
      const code = name ?? `http${answer.status}`;
      return as === "media" ? new MediaRefused({ code }) : new ContentRefused({ code });
    };

    const readRefusal = (answer: PlatformAnswer) => {
      const refusal = refusalOf(answer);
      return refusal._tag === "TokenRefused" || refusal._tag === "RateLimited" ? refusal : new Unavailable({ code: `http${answer.status}` });
    };

    /** A sign-in the platform did not take: down (an outage, a rate limit) or failed. */
    const downOr = (answer: PlatformAnswer) =>
      outage(answer, now()) === null ? new SignInRefused({ reason: "failed" }) : new Unavailable({ code: `http${answer.status}` });

    const lifetimeOf = (accessJwt: string, at: DateTime.Utc) => ({
      _tag: "Renewable" as const,
      expiresAt: expiryOf(accessJwt) ?? DateTime.addDuration(at, Duration.hours(2)),
      renewAt: DateTime.addDuration(at, keepAlive),
    });

    const secretOf = (session: typeof Session.Type): Secret => ({
      accessToken: session.accessJwt,
      refreshToken: session.refreshJwt,
      account: { id: session.did, server: pdsOf(session, settings.entryway) },
    });

    const signIn = ({ identifier, secret }: { readonly identifier: string; readonly secret: string }) =>
      Effect.gen(function* () {
        const handle = identifier.trim().replace(/^@/u, "");
        const answer = yield* http
          .send({
            url: new URL("/xrpc/com.atproto.server.createSession", settings.entryway),
            method: "POST",
            ...json({ identifier: handle, password: secret }),
          })
          .pipe(Effect.mapError(unanswered));
        if (answer.status === 401 || (answer.status === 400 && bodyAs(XrpcError)(answer).pipe(Option.isSome))) {
          return yield* new SignInRefused({ reason: "credentialsRefused" });
        }
        if (answer.status !== 200) return yield* downOr(answer);
        const session = yield* readAs(Session)(answer).pipe(Effect.mapError(() => new SignInRefused({ reason: "failed" })));
        const secretSet = secretOf(session);
        const profile = yield* xrpc(secretSet, {
          method: "GET",
          path: "app.bsky.actor.getProfile",
          query: { actor: session.did },
          body: null,
        }).pipe(
          Effect.map((found) => (found.status === 200 ? Option.getOrUndefined(bodyAs(Profile)(found)) : undefined)),
          Effect.orElseSucceed(() => undefined),
        );
        const reached: Reached = {
          platformAccountId: session.did,
          handle: `@${session.handle}`,
          displayName: profile?.displayName ?? null,
          avatarUrl: profile?.avatar ?? null,
          secret: secretSet,
          lifetime: lifetimeOf(session.accessJwt, yield* DateTime.now),
          scopes: [],
        };
        return reached;
      });

    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        const answer = yield* xrpc(grant.secret, {
          method: "POST",
          path: "com.atproto.server.refreshSession",
          body: null,
          token: "refresh",
        }).pipe(Effect.mapError((failure) => (failure._tag === "TokenRefused" ? failure : unanswered(failure))));
        if (answer.status !== 200) {
          const refusal = refusalOf(answer);
          // Any other refusal of a refresh token is the token's: only an outage keeps it.
          return yield* refusal._tag === "RateLimited" || refusal._tag === "Unavailable"
            ? new Unavailable({ code: refusal._tag === "Unavailable" ? refusal.code : "http429" })
            : new TokenRefused();
        }
        const session = yield* readAs(Session)(answer);
        const renewed: Renewed = {
          secret: { ...grant.secret, ...secretOf(session), account: grant.secret.account ?? { id: session.did, server: null } },
          lifetime: lifetimeOf(session.accessJwt, yield* DateTime.now),
          scopes: [],
        };
        return renewed;
      });

    /** A record of the account's repo by its key, as stored: found, absent, or not known. */
    const getRecord = (secret: Secret, collection: string, rkey: string) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        const answer = yield* xrpc(secret, {
          method: "GET",
          path: "com.atproto.repo.getRecord",
          query: { repo: did, collection, rkey },
          body: null,
        }).pipe(Effect.mapError((failure) => (failure._tag === "TokenRefused" ? failure : unanswered(failure))));
        if (answer.status === 200) {
          return Option.match(bodyAs(Stored)(answer), {
            onNone: () => ({ _tag: "Unknown" as const }),
            onSome: (stored) => ({ _tag: "Found" as const, stored }),
          });
        }
        const name = Option.getOrNull(Option.map(bodyAs(XrpcError)(answer), ({ error }) => error));
        if (answer.status === 400 && name === "RecordNotFound") return { _tag: "Absent" as const };
        const refusal = refusalOf(answer);
        return refusal._tag === "TokenRefused" ? yield* refusal : { _tag: "Unknown" as const };
      });

    /** A post of the account as a reply names it: its address with the hash the PDS holds for it now. */
    const strongRefOf = (secret: Secret, uri: string) =>
      Effect.gen(function* () {
        const found = yield* getRecord(secret, postCollection, keyOf(uri));
        if (found._tag === "Absent") return yield* new ContentRefused({ code: "replyTargetGone" });
        if (found._tag === "Unknown") return yield* new Unavailable({ code: "replyTarget" });
        return { uri: found.stored.uri, cid: found.stored.cid };
      });

    const uploadImages = (call: PublishCall) =>
      Effect.gen(function* () {
        if (call.media.length > maxImages) return yield* new MediaRefused({ code: "tooManyFiles" });
        const images = [];
        for (const attached of call.media) {
          const file = yield* files.deliver({ workspaceId: call.workspaceId, assetId: attached.assetId });
          if (file.kind !== "image") return yield* new MediaRefused({ code: file.kind === "video" ? "videoNotSupported" : "unsupportedType" });
          if (file.byteSize > maxImageBytes) return yield* new MediaRefused({ code: "tooLarge" });
          const bytes = yield* files.bytes(file);
          const answer = yield* xrpc(call.grant.secret, {
            method: "POST",
            path: "com.atproto.repo.uploadBlob",
            headers: { "content-type": file.contentType },
            body: bytes,
            timeout: Duration.minutes(2),
          }).pipe(Effect.mapError((failure) => (failure._tag === "TokenRefused" ? failure : unanswered(failure))));
          if (answer.status !== 200) return yield* refusalOf(answer, "media");
          const uploaded = yield* readAs(Uploaded)(answer);
          const { width, height } = file.metadata;
          images.push({
            alt: attached.altText,
            image: uploaded.blob,
            ...(width !== null && height !== null ? { aspectRatio: { width, height } } : {}),
          });
        }
        return images;
      });

    /** Creates a record under a key chosen before the call: a second create with it is refused, never doubled. */
    const create = (secret: Secret, collection: string, rkey: string, record: unknown) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        const answer = yield* xrpc(secret, {
          method: "POST",
          path: "com.atproto.repo.createRecord",
          ...json({ repo: did, collection, rkey, record }),
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer) return yield* unknownOutcome(answer);
        if (answer.status !== 200) return yield* refusalOf(answer);
        const created = bodyAs(StrongRef)(answer);
        const outcome: Outcome = Option.isSome(created)
          ? { _tag: "Live", platformPostId: created.value.uri, permalink: permalinkOf(did, rkey) }
          : { _tag: "Unknown", reason: "unreadableResponse" };
        return outcome;
      });

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const images = yield* uploadImages(call);
        const reply =
          call.replyTo === null
            ? undefined
            : {
                parent: yield* strongRefOf(call.grant.secret, call.replyTo.parent),
                root: yield* strongRefOf(call.grant.secret, call.replyTo.root),
              };
        const facets = facetsOf(call.text);
        const languages = call.options?.platform === "bluesky" ? (call.options.languages ?? []) : [];
        const label = call.options?.platform === "bluesky" ? call.options.contentLabel : undefined;
        const record = {
          $type: postCollection,
          text: call.text,
          createdAt: DateTime.formatIso(call.startedAt),
          ...(facets.length > 0 ? { facets } : {}),
          ...(images.length > 0 ? { embed: { $type: "app.bsky.embed.images", images } } : {}),
          ...(reply === undefined ? {} : { reply }),
          ...(languages.length > 0 ? { langs: languages } : {}),
          ...(label !== undefined && images.length > 0
            ? { labels: { $type: "com.atproto.label.defs#selfLabels", values: [{ val: label }] } }
            : {}),
        };
        return yield* create(call.grant.secret, postCollection, recordKeyOf(call.startedAt, call.idempotencyKey), record);
      });

    /**
     * Reads the call's record back by its key: there with the call's time
     * and text, it is live; absent, the create never landed, and sending
     * again under the same key is safe (a second create with it is
     * refused); anything else is unknown.
     */
    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        const rkey = recordKeyOf(call.startedAt, call.idempotencyKey);
        const found = yield* getRecord(call.grant.secret, postCollection, rkey);
        if (found._tag === "Absent") return yield* publish(call);
        if (found._tag === "Found" && found.stored.value.createdAt === DateTime.formatIso(call.startedAt) && found.stored.value.text === call.text) {
          const { did } = yield* accountOf(call.grant.secret);
          const outcome: Outcome = { _tag: "Live", platformPostId: found.stored.uri, permalink: permalinkOf(did, rkey) };
          return outcome;
        }
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    const remove = (call: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!call.platformPostId.startsWith("at://")) return yield* new ContentRefused({ code: "invalidPlatformId" });
        const rkey = keyOf(call.platformPostId);
        const found = yield* getRecord(call.grant.secret, postCollection, rkey);
        if (found._tag === "Absent") return { alreadyGone: true };
        const { did } = yield* accountOf(call.grant.secret);
        const answer = yield* xrpc(call.grant.secret, {
          method: "POST",
          path: "com.atproto.repo.deleteRecord",
          ...json({ repo: did, collection: postCollection, rkey }),
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.die(noAnswer)));
        if (answer.status !== 200) return yield* refusalOf(answer);
        return { alreadyGone: false };
      });

    const replyRecord = (call: ReplyCall) =>
      Effect.gen(function* () {
        const subject = yield* strongRefOf(call.grant.secret, call.platformPostId);
        const createdAt = DateTime.formatIso(call.startedAt);
        return call.kind === "repost"
          ? { collection: repostCollection, record: { $type: repostCollection, subject, createdAt } }
          : {
              collection: postCollection,
              record: {
                $type: postCollection,
                text: call.text ?? "",
                createdAt,
                reply: { root: subject, parent: subject },
                ...(facetsOf(call.text ?? "").length > 0 ? { facets: facetsOf(call.text ?? "") } : {}),
              },
            };
      });

    const reply = (call: ReplyCall) =>
      Effect.gen(function* () {
        const { collection, record } = yield* replyRecord(call);
        return yield* create(call.grant.secret, collection, recordKeyOf(call.startedAt, call.idempotencyKey), record);
      });

    const findReply = (call: ReplyCall) =>
      Effect.gen(function* () {
        const collection = call.kind === "repost" ? repostCollection : postCollection;
        const rkey = recordKeyOf(call.startedAt, call.idempotencyKey);
        const found = yield* getRecord(call.grant.secret, collection, rkey);
        if (found._tag === "Absent") return yield* reply(call);
        if (found._tag === "Found" && found.stored.value.createdAt === DateTime.formatIso(call.startedAt)) {
          const { did } = yield* accountOf(call.grant.secret);
          const outcome: Outcome = { _tag: "Live", platformPostId: found.stored.uri, permalink: permalinkOf(did, rkey) };
          return outcome;
        }
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    const read = (grant: Grant, path: string, query: Readonly<Record<string, string>>) =>
      xrpc(grant.secret, { method: "GET", path, query, body: null, maxBytes: 2 * 1024 * 1024 }).pipe(
        Effect.mapError((failure) => (failure._tag === "TokenRefused" ? failure : unanswered(failure))),
        Effect.flatMap((answer) => (answer.status === 200 ? Effect.succeed(answer) : Effect.fail(readRefusal(answer)))),
      );

    const postCounts = (grant: Grant, platformPostId: string) =>
      read(grant, "app.bsky.feed.getPosts", { uris: platformPostId }).pipe(
        Effect.flatMap(readAs(Posts)),
        Effect.map(({ posts }): PostRead => {
          const post = posts.find((each) => each.uri === platformPostId);
          return post === undefined
            ? { _tag: "Missing" }
            : {
                _tag: "Counted",
                counts: {
                  likes: post.likeCount ?? 0,
                  comments: post.replyCount ?? 0,
                  shares: post.repostCount ?? 0,
                  quotes: post.quoteCount ?? null,
                  impressions: null,
                },
              };
        }),
      );

    const accountCounts = (grant: Grant) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(grant.secret);
        const profile = yield* read(grant, "app.bsky.actor.getProfile", { actor: did }).pipe(Effect.flatMap(readAs(Profile)));
        const counts: AccountCounts = {
          followers: profile.followersCount ?? null,
          following: profile.followsCount ?? null,
          posts: profile.postsCount ?? null,
        };
        return counts;
      });

    const comments = (grant: Grant, platformPostId: string) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(grant.secret);
        const answer = yield* read(grant, "app.bsky.feed.getPostThread", { uri: platformPostId, depth: "10" }).pipe(
          Effect.catchTag("Unavailable", (failure) => (failure.code === "http400" ? Effect.succeed(null) : Effect.fail(failure))),
        );
        if (answer === null) return { comments: [], complete: true } satisfies CommentsRead;
        const { thread } = yield* readAs(Thread)(answer);
        const found: Array<PlatformComment> = [];
        const walk = (node: ThreadNode, parent: string | null) => {
          for (const child of node.replies ?? []) {
            const post = child.post;
            if (post === undefined) continue;
            const createdAt = DateTime.make(post.record.createdAt ?? "").pipe(Option.getOrElse(() => DateTime.makeUnsafe(0)));
            found.push({
              platformCommentId: post.uri,
              inReplyTo: parent,
              text: post.record.text ?? "",
              authorId: post.author.did,
              authorHandle: `@${post.author.handle}`,
              authorName: post.author.displayName ?? null,
              permalink: permalinkOf(post.author.did, keyOf(post.uri)),
              createdAt,
              fromAccount: post.author.did === did,
            });
            walk(child, post.uri);
          }
        };
        walk(thread, null);
        const answered: CommentsRead = { comments: found, complete: true };
        return answered;
      });

    const adapter: PlatformAdapter = {
      platform: "bluesky",
      capabilities: { server: false, threads: true, maxMedia: maxImages, lookUp: true },
      signIn: { _tag: "Secret", connect: signIn },
      renew,
      publish,
      resume,
      remove,
      reply,
      findReply,
      postCounts,
      accountCounts,
      comments,
    };
    return adapter;
  });
