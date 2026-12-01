import * as Repo from "@distilled.cloud/bluesky/atproto-repo";
import * as Server from "@distilled.cloud/bluesky/atproto-server";
import * as Actor from "@distilled.cloud/bluesky/bsky-actor";
import * as Feed from "@distilled.cloud/bluesky/bsky-feed";
import type { BlueskyOpContext } from "@distilled.cloud/bluesky/Protocol";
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
import { unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import type { ClientLimits } from "../PlatformClient.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { facetsOf } from "./Facets.ts";
import { recordKeyOf } from "./RecordKey.ts";
import { type Failed, reveal, sessionOf, xrpc } from "./Xrpc.ts";

// Bluesky, through the account's PDS, with an app password: the member
// gives their handle and an app password made for Peal; the session's
// access token (two hours) is renewed with its refresh token, which works
// once (each renewal rotates it). Every call is the SDK's
// (`@distilled.cloud/bluesky`, through `Xrpc.ts`), made under the session
// Peal keeps sealed for the account. From the old server's publishing
// client, its gates, analytics' and the inbox's readers, on this contract.
// Not ported yet: the OAuth sign-in with DPoP (the SDK has none either),
// videos (the video service, which the SDK does not route to), the
// threadgate and postgate records, mentions.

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

const DidDocument = Schema.Struct({
  service: Schema.Array(Schema.Struct({ id: Schema.String, serviceEndpoint: Schema.String })),
});

/** A post record's fields the adapter reads: its time and its text. */
const PostValue = Schema.Struct({ createdAt: Schema.optionalKey(Schema.String), text: Schema.optionalKey(Schema.String) });

const JwtClaims = Schema.fromJsonString(Schema.Struct({ exp: Schema.Number }));

/** A JWT's expiry, read without checking it: it is the platform's to check. */
const expiryOf = (jwt: string): DateTime.Utc | null => {
  const payload = jwt.split(".")[1];
  if (payload === undefined) return null;
  return Option.getOrNull(
    Option.map(Schema.decodeUnknownOption(JwtClaims)(Buffer.from(payload, "base64url").toString("utf8")), ({ exp }) =>
      DateTime.makeUnsafe(exp * 1000),
    ),
  );
};

/** The PDS a session's DID document names, else where it signed in. */
const pdsOf = (didDoc: unknown, entryway: URL): string =>
  Option.getOrElse(
    Option.flatMap(Schema.decodeUnknownOption(DidDocument)(didDoc), (document) =>
      Option.fromNullishOr(document.service.find((service) => service.id === "#atproto_pds")?.serviceEndpoint),
    ),
    () => entryway.origin,
  );

/** A post's public address on the Bluesky app. */
const permalinkOf = (did: string, recordKey: string) => `https://bsky.app/profile/${did}/post/${recordKey}`;

/** The record key at the end of an `at://` address. */
const keyOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

/** A post record's fields, or none. */
const postValueOf = (value: unknown): typeof PostValue.Type =>
  Option.getOrElse(Schema.decodeUnknownOption(PostValue)(value), () => ({}));

type ThreadNode = Feed.GetPostThreadResponseThread;

/** A thread's node that is a post (not one gone or blocked). */
const isPost = (node: ThreadNode): node is Feed.ThreadViewPost => "post" in node;

export const blueskyAdapter = (settings: BlueskySettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;

    /** The account a grant reaches: its DID and its PDS. */
    const accountOf = (secret: Secret) =>
      secret.account === undefined || secret.account.server === null
        ? Effect.fail(new TokenRefused())
        : Effect.succeed({ did: secret.account.id, pds: secret.account.server });

    /** One SDK call under the account's session (the refresh token's, for a renewal). */
    const call = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, BlueskyOpContext>,
      options: ClientLimits & { readonly token?: "access" | "refresh" } = {},
    ) =>
      Effect.gen(function* () {
        const { pds } = yield* accountOf(secret);
        const token = options.token === "refresh" ? secret.refreshToken : secret.accessToken;
        return yield* effect.pipe(xrpc(sessionOf(pds, token ?? ""), options), Effect.provideService(PlatformHttp, http));
      });

    /**
     * A refusal, by the status and the XRPC error name, never the message:
     * a refused or expired token; a rate limit or an outage; else what was
     * sent was refused.
     */
    const refusalOf = (failed: Failed, as: "content" | "media" = "content"): CallRefusal => {
      if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
      if (failed._tag === "Unreadable") return new Unavailable({ code: "unreadableAnswer" });
      if (failed.status === 429) return new RateLimited({ code: null, retryAfterMillis: failed.retryAfterMillis });
      if (failed.status >= 500) return new Unavailable({ code: `http${failed.status}` });
      const name = failed.name;
      if (failed.status === 401 || name === "ExpiredToken" || name === "InvalidToken" || name === "AuthenticationRequired") {
        return new TokenRefused();
      }
      const code = name ?? `http${failed.status}`;
      return as === "media" ? new MediaRefused({ code }) : new ContentRefused({ code });
    };

    const readRefusal = (failed: Failed) => {
      const refusal = refusalOf(failed);
      return refusal._tag === "TokenRefused" || refusal._tag === "RateLimited" || refusal._tag === "Unavailable"
        ? refusal
        : new Unavailable({ code: failed._tag === "Answered" ? `http${failed.status}` : "unreadableAnswer" });
    };

    /** A call that changes something and failed: maybe landed when no answer came back, else refused. */
    const writeFailed = (failed: Failed) =>
      failed._tag === "NoAnswer"
        ? unknownOutcome(failed.noAnswer)
        : failed._tag === "Unreadable"
          ? Effect.succeed<Outcome>({ _tag: "Unknown", reason: "unreadableResponse" })
          : Effect.fail(refusalOf(failed));

    const lifetimeOf = (accessJwt: string, at: DateTime.Utc) => ({
      _tag: "Renewable" as const,
      expiresAt: expiryOf(accessJwt) ?? DateTime.addDuration(at, Duration.hours(2)),
      renewAt: DateTime.addDuration(at, keepAlive),
    });

    const secretOf = (issued: Server.CreateSessionResponse | Server.RefreshSessionResponse): Secret => ({
      accessToken: reveal(issued.accessJwt),
      refreshToken: reveal(issued.refreshJwt),
      account: { id: issued.did, server: pdsOf(issued.didDoc, settings.entryway) },
    });

    const signIn = ({ identifier, secret }: { readonly identifier: string; readonly secret: string }) =>
      Effect.gen(function* () {
        const handle = identifier.trim().replace(/^@/u, "");
        const session = yield* Server.createSession({ identifier: handle, password: secret }).pipe(
          xrpc(sessionOf(settings.entryway.origin, null)),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError((failed) => {
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            if (failed._tag === "Unreadable") return new SignInRefused({ reason: "failed" });
            if (failed.status === 401 || (failed.status === 400 && failed.name !== null)) {
              return new SignInRefused({ reason: "credentialsRefused" });
            }
            return failed.status === 429 || failed.status >= 500
              ? new Unavailable({ code: `http${failed.status}` })
              : new SignInRefused({ reason: "failed" });
          }),
        );
        const secretSet = secretOf(session);
        const profile = yield* call(secretSet, Actor.getProfile({ actor: session.did })).pipe(
          Effect.map(Option.some),
          Effect.orElseSucceed(() => Option.none<Actor.ProfileViewDetailed>()),
        );
        const reached: Reached = {
          platformAccountId: session.did,
          handle: `@${session.handle}`,
          displayName: Option.getOrNull(Option.flatMap(profile, (found) => Option.fromNullishOr(found.displayName))),
          avatarUrl: Option.getOrNull(Option.flatMap(profile, (found) => Option.fromNullishOr(found.avatar))),
          secret: secretSet,
          lifetime: lifetimeOf(secretSet.accessToken, yield* DateTime.now),
          scopes: [],
        };
        return reached;
      });

    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        const session = yield* call(grant.secret, Server.refreshSession({}), { token: "refresh" }).pipe(
          Effect.mapError((failed) => {
            if (failed._tag === "TokenRefused") return failed;
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            if (failed._tag === "Unreadable") return new Unavailable({ code: "unreadableAnswer" });
            // Any other refusal of a refresh token is the token's: only an outage keeps it.
            return failed.status === 429 || failed.status >= 500 ? new Unavailable({ code: `http${failed.status}` }) : new TokenRefused();
          }),
        );
        const secretSet = secretOf(session);
        const renewed: Renewed = {
          secret: {
            ...grant.secret,
            ...secretSet,
            account: grant.secret.account ?? { id: session.did, server: pdsOf(session.didDoc, settings.entryway) },
          },
          lifetime: lifetimeOf(secretSet.accessToken, yield* DateTime.now),
          scopes: [],
        };
        return renewed;
      });

    /** A record of the account's repo by its key, as stored: found, absent, or not known. */
    const getRecord = (secret: Secret, collection: string, rkey: string) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        return yield* call(secret, Repo.getRecord({ repo: did, collection, rkey })).pipe(
          Effect.map((stored) => ({ _tag: "Found" as const, stored })),
          Effect.catch((failed) => notFound(failed)),
        );
      });

    /** A lookup that failed: the record absent, the token refused, the PDS unreachable, or not known. */
    const notFound = (
      failed: Failed | TokenRefused,
    ): Effect.Effect<{ readonly _tag: "Absent" } | { readonly _tag: "Unknown" }, TokenRefused | Unavailable> => {
      if (failed._tag === "TokenRefused") return Effect.fail(failed);
      if (failed._tag === "NoAnswer") return Effect.fail(unanswered(failed.noAnswer));
      if (failed._tag === "Answered" && failed.name === "RecordNotFound") return Effect.succeed({ _tag: "Absent" });
      const refusal = failed._tag === "Answered" ? refusalOf(failed) : null;
      return refusal?._tag === "TokenRefused" ? Effect.fail(refusal) : Effect.succeed({ _tag: "Unknown" });
    };

    /** A post of the account as a reply names it: its address with the hash the PDS holds for it now. */
    const strongRefOf = (secret: Secret, uri: string) =>
      Effect.gen(function* () {
        const found = yield* getRecord(secret, postCollection, keyOf(uri));
        if (found._tag === "Absent") return yield* new ContentRefused({ code: "replyTargetGone" });
        if (found._tag === "Unknown" || found.stored.cid === undefined) return yield* new Unavailable({ code: "replyTarget" });
        return { uri: found.stored.uri, cid: found.stored.cid };
      });

    const uploadImages = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        if (publishCall.media.length > maxImages) return yield* new MediaRefused({ code: "tooManyFiles" });
        const images = [];
        for (const attached of publishCall.media) {
          const file = yield* files.deliver({ workspaceId: publishCall.workspaceId, assetId: attached.assetId });
          if (file.kind !== "image") return yield* new MediaRefused({ code: file.kind === "video" ? "videoNotSupported" : "unsupportedType" });
          if (file.byteSize > maxImageBytes) return yield* new MediaRefused({ code: "tooLarge" });
          const bytes = yield* files.bytes(file);
          const uploaded = yield* call(publishCall.grant.secret, Repo.uploadBlob({ body: bytes, contentType: file.contentType }), {
            timeout: Duration.minutes(2),
          }).pipe(Effect.mapError((failed) => (failed._tag === "TokenRefused" ? failed : refusalOf(failed, "media"))));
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
        return yield* call(secret, Repo.createRecord({ repo: did, collection, rkey, record })).pipe(
          Effect.map((created): Outcome => ({ _tag: "Live", platformPostId: created.uri, permalink: permalinkOf(did, rkey) })),
          Effect.catch((failed) => (failed._tag === "TokenRefused" ? Effect.fail(failed) : writeFailed(failed))),
        );
      });

    const publish = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const images = yield* uploadImages(publishCall);
        const reply =
          publishCall.replyTo === null
            ? undefined
            : {
                parent: yield* strongRefOf(publishCall.grant.secret, publishCall.replyTo.parent),
                root: yield* strongRefOf(publishCall.grant.secret, publishCall.replyTo.root),
              };
        const facets = facetsOf(publishCall.text);
        const languages = publishCall.options?.platform === "bluesky" ? (publishCall.options.languages ?? []) : [];
        const label = publishCall.options?.platform === "bluesky" ? publishCall.options.contentLabel : undefined;
        const record = {
          $type: postCollection,
          text: publishCall.text,
          createdAt: DateTime.formatIso(publishCall.startedAt),
          ...(facets.length > 0 ? { facets } : {}),
          ...(images.length > 0 ? { embed: { $type: "app.bsky.embed.images", images } } : {}),
          ...(reply === undefined ? {} : { reply }),
          ...(languages.length > 0 ? { langs: languages } : {}),
          ...(label !== undefined && images.length > 0
            ? { labels: { $type: "com.atproto.label.defs#selfLabels", values: [{ val: label }] } }
            : {}),
        };
        return yield* create(publishCall.grant.secret, postCollection, recordKeyOf(publishCall.startedAt, publishCall.idempotencyKey), record);
      });

    /**
     * Reads the call's record back by its key: there with the call's time
     * and text, it is live; absent, the create never landed, and sending
     * again under the same key is safe (a second create with it is
     * refused); anything else is unknown.
     */
    const resume = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const rkey = recordKeyOf(publishCall.startedAt, publishCall.idempotencyKey);
        const found = yield* getRecord(publishCall.grant.secret, postCollection, rkey);
        if (found._tag === "Absent") return yield* publish(publishCall);
        if (found._tag === "Found") {
          const value = postValueOf(found.stored.value);
          if (value.createdAt === DateTime.formatIso(publishCall.startedAt) && value.text === publishCall.text) {
            const { did } = yield* accountOf(publishCall.grant.secret);
            const outcome: Outcome = { _tag: "Live", platformPostId: found.stored.uri, permalink: permalinkOf(did, rkey) };
            return outcome;
          }
        }
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    const remove = (removeCall: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!removeCall.platformPostId.startsWith("at://")) return yield* new ContentRefused({ code: "invalidPlatformId" });
        const rkey = keyOf(removeCall.platformPostId);
        const found = yield* getRecord(removeCall.grant.secret, postCollection, rkey);
        if (found._tag === "Absent") return { alreadyGone: true };
        const { did } = yield* accountOf(removeCall.grant.secret);
        yield* call(removeCall.grant.secret, Repo.deleteRecord({ repo: did, collection: postCollection, rkey })).pipe(
          Effect.catch((failed) =>
            failed._tag === "TokenRefused"
              ? Effect.fail(failed)
              : failed._tag === "NoAnswer"
                ? Effect.die(failed.noAnswer)
                : failed._tag === "Unreadable"
                  ? Effect.void
                  : Effect.fail(refusalOf(failed)),
          ),
        );
        return { alreadyGone: false };
      });

    const replyRecord = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const subject = yield* strongRefOf(replyCall.grant.secret, replyCall.platformPostId);
        const createdAt = DateTime.formatIso(replyCall.startedAt);
        const facets = facetsOf(replyCall.text ?? "");
        return replyCall.kind === "repost"
          ? { collection: repostCollection, record: { $type: repostCollection, subject, createdAt } }
          : {
              collection: postCollection,
              record: {
                $type: postCollection,
                text: replyCall.text ?? "",
                createdAt,
                reply: { root: subject, parent: subject },
                ...(facets.length > 0 ? { facets } : {}),
              },
            };
      });

    const reply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const { collection, record } = yield* replyRecord(replyCall);
        return yield* create(replyCall.grant.secret, collection, recordKeyOf(replyCall.startedAt, replyCall.idempotencyKey), record);
      });

    const findReply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const collection = replyCall.kind === "repost" ? repostCollection : postCollection;
        const rkey = recordKeyOf(replyCall.startedAt, replyCall.idempotencyKey);
        const found = yield* getRecord(replyCall.grant.secret, collection, rkey);
        if (found._tag === "Absent") return yield* reply(replyCall);
        if (found._tag === "Found" && postValueOf(found.stored.value).createdAt === DateTime.formatIso(replyCall.startedAt)) {
          const { did } = yield* accountOf(replyCall.grant.secret);
          const outcome: Outcome = { _tag: "Live", platformPostId: found.stored.uri, permalink: permalinkOf(did, rkey) };
          return outcome;
        }
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    /** A read: no answer or an answer refused is the platform unavailable, but a refused token or a rate limit. */
    const read = <A, E extends { readonly _tag: string }>(grant: Grant, effect: Effect.Effect<A, E, BlueskyOpContext>) =>
      call(grant.secret, effect, { maxBytes: 2 * 1024 * 1024 }).pipe(
        Effect.mapError((failed) => (failed._tag === "TokenRefused" ? failed : readRefusal(failed))),
      );

    const postCounts = (grant: Grant, platformPostId: string) =>
      read(grant, Feed.getPosts({ uris: [platformPostId] })).pipe(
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
        const profile = yield* read(grant, Actor.getProfile({ actor: did }));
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
        const answer = yield* read(grant, Feed.getPostThread({ uri: platformPostId, depth: 10 })).pipe(
          Effect.map(Option.some),
          Effect.catchTag("Unavailable", (failure) => (failure.code === "http400" ? Effect.succeed(Option.none()) : Effect.fail(failure))),
        );
        if (Option.isNone(answer)) return { comments: [], complete: true } satisfies CommentsRead;
        const found: Array<PlatformComment> = [];
        const walk = (node: ThreadNode, parent: string | null) => {
          if (!isPost(node)) return;
          for (const child of node.replies ?? []) {
            if (!isPost(child)) continue;
            const { post } = child;
            const value = postValueOf(post.record);
            const createdAt = DateTime.make(value.createdAt ?? "").pipe(Option.getOrElse(() => DateTime.makeUnsafe(0)));
            found.push({
              platformCommentId: post.uri,
              inReplyTo: parent,
              text: value.text ?? "",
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
        walk(answer.value.thread, null);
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
