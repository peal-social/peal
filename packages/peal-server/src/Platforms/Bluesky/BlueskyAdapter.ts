import * as Identity from "@distilled.cloud/bluesky/atproto-identity";
import * as Repo from "@distilled.cloud/bluesky/atproto-repo";
import * as Server from "@distilled.cloud/bluesky/atproto-server";
import * as Actor from "@distilled.cloud/bluesky/bsky-actor";
import * as Feed from "@distilled.cloud/bluesky/bsky-feed";
import * as VideoApi from "@distilled.cloud/bluesky/bsky-video";
import type { BlueskyOpContext } from "@distilled.cloud/bluesky/Protocol";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { BlueskyOptions } from "peal-domain-publishing/Rules/TargetOptions";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  AccountCounts,
  Attached,
  CallRefusal,
  CommentsRead,
  ExternalPost,
  ExternalPostsPage,
  File,
  Grant,
  Outcome,
  PlatformAdapter,
  PlatformComment,
  PostRead,
  PublishCall,
  Reached,
  ReadRefusal,
  RecentPost,
  Renewed,
  ReplyCall,
} from "../Adapter.ts";
import { unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import type { Limits } from "../SdkHttp.ts";
import { dpopHttp, keyFrom, nonceBook } from "./Dpop.ts";
import { facetsOf, mentionsOf } from "./Facets.ts";
import { type OAuthSettings, oauthClient } from "./OAuth.ts";
import { recordKeyOf } from "./RecordKey.ts";
import {
  type BlobRef,
  jobOutcome,
  type JobStatus,
  maxVideoBytes,
  serviceTokenLifetime,
  videoPoll,
  videoPolls,
} from "./Video.ts";
import { type Failed, reveal, sessionOf, xrpc } from "./Xrpc.ts";

// Bluesky, through the account's PDS. Two ways in: the AT Protocol's OAuth
// (`OAuth.ts`), whose tokens are bound to a key Peal holds for the session
// (DPoP: each call carries a proof, `Dpop.ts`), when the operator set the
// client's keys (or the loopback client in development); else an app
// password the member made for Peal. Either way the access token is
// renewed with a refresh token that works once (each renewal rotates it).
// Every call is the SDK's (`@distilled.cloud/bluesky`, through `Xrpc.ts`),
// made under the session Peal keeps sealed for the account; the video's
// (`Video.ts`) go to the video service, under a token the PDS signs for it.
// From the old server's publishing client, its gates, analytics' and the
// inbox's readers.

const postCollection = "app.bsky.feed.post";
const repostCollection = "app.bsky.feed.repost";
const threadgateCollection = "app.bsky.feed.threadgate";
const postgateCollection = "app.bsky.feed.postgate";

// From the lexicons: images of at most 2,000,000 bytes, four to a post.
const maxImageBytes = 2_000_000;
const maxImages = 4;

/** The most handles a part's text resolves to mention: one call each. */
const maxMentions = 10;

/** Keeps a refresh token in use: Peal renews the session a month after each renewal. */
const keepAlive = Duration.days(30);

/** What the adapter needs to know of where Bluesky is. */
export interface BlueskySettings {
  /** Where an app password signs in: Bluesky's entryway, which answers for the PDS the account lives on. */
  readonly entryway: URL;
  /** The OAuth client, when the operator runs one: the sign-in is then Bluesky's page, not an app password. */
  readonly oauth?: OAuthSettings;
  /** The public AppView, which an OAuth session reads posts, threads and profiles from without a token. */
  readonly appView?: URL;
  /** The service videos are uploaded to. */
  readonly videoService?: URL;
  /** How often a video's job is asked after: two seconds unless said (a test's). */
  readonly videoPoll?: Duration.Input;
}

const defaultAppView = new URL("https://public.api.bsky.app");
const defaultVideoService = new URL("https://video.bsky.app");

const DidDocument = Schema.Struct({
  service: Schema.Array(Schema.Struct({ id: Schema.String, serviceEndpoint: Schema.String })),
});

/** A post record's fields the adapter reads: its time and its text. */
const PostValue = Schema.Struct({
  createdAt: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
});

const JwtClaims = Schema.fromJsonString(Schema.Struct({ exp: Schema.Finite }));

/** A JWT's expiry, read without checking it: it is the platform's to check. */
const expiryOf = (jwt: string): DateTime.Utc | null => {
  const payload = jwt.split(".")[1];
  if (payload === undefined) return null;
  return Option.getOrNull(
    Option.map(
      Schema.decodeOption(JwtClaims)(Buffer.from(payload, "base64url").toString("utf8")),
      ({ exp }) => DateTime.makeUnsafe(exp * 1000),
    ),
  );
};

const decodePostValue = Schema.decodeUnknownOption(PostValue);

/** The PDS a session's DID document names, else where it signed in. */
const pdsOf = (
  session: Server.CreateSessionResponse | Server.RefreshSessionResponse,
  entryway: URL,
): string =>
  Option.getOrElse(
    Option.flatMap(Schema.decodeUnknownOption(DidDocument)(session.didDoc), (document) =>
      Option.fromNullishOr(
        document.service.find((service) => service.id === "#atproto_pds")?.serviceEndpoint,
      ),
    ),
    () => entryway.origin,
  );

/** A post's public address on the Bluesky app. */
export const permalinkOf = (did: string, recordKey: string) =>
  `https://bsky.app/profile/${did}/post/${recordKey}`;

/** The record key at the end of an `at://` address. */
export const keyOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

/** A post record's fields, or none. */
export const postValueOf = (
  source: Repo.GetRecordResponse | Feed.PostView,
): typeof PostValue.Type =>
  Option.getOrElse(decodePostValue("record" in source ? source.record : source.value), () => ({}));

type ThreadNode = Feed.GetPostThreadResponseThread;

/** A thread's node that is a post (not one gone or blocked). */
const isPost = (node: ThreadNode): node is Feed.ThreadViewPost => "post" in node;

/** Who may reply, by the threadgate's rules, in the lexicon's order. */
const replyRules = [
  ["replyMentioned", "app.bsky.feed.threadgate#mentionRule"],
  ["replyFollowers", "app.bsky.feed.threadgate#followerRule"],
  ["replyFollowing", "app.bsky.feed.threadgate#followingRule"],
] as const;

/**
 * The gate records the options ask for on this part, each under the post's
 * own record key, as the lexicons require: who may reply on the thread's
 * first part only (a threadgate names the thread's root), quoting on every
 * part (a postgate is each post's).
 */
export const gatesOf = (
  options: BlueskyOptions | undefined,
  first: boolean,
  uri: string,
  createdAt: string,
) => [
  ...(first && options?.replies !== undefined && options.replies !== "everyone"
    ? [
        {
          collection: threadgateCollection,
          value: {
            $type: threadgateCollection,
            post: uri,
            createdAt,
            // "If value is an empty array, no one can reply."
            allow:
              options.replies === "limited"
                ? replyRules.flatMap(([field, rule]) =>
                    options[field] === true ? [{ $type: rule }] : [],
                  )
                : [],
          },
        },
      ]
    : []),
  ...(options?.disableQuotes === true
    ? [
        {
          collection: postgateCollection,
          value: {
            $type: postgateCollection,
            post: uri,
            createdAt,
            embeddingRules: [{ $type: "app.bsky.feed.postgate#disableRule" }],
          },
        },
      ]
    : []),
];

/** Who a call is made as: the session's access token, its refresh token, or no one (a public read). */
type As = "access" | "refresh" | "none";

/**
 * Bluesky as the server speaks to it: the platform adapter, and what the
 * inbox asks of it (`BlueskyInbox.ts`), on the same calls.
 */
/** A job's status as the adapter reads it, from the service's answer. */
const statusOf = (found: VideoApi.JobStatus): JobStatus => ({
  jobId: found.jobId,
  state: found.state,
  ...(found.blob === undefined ? {} : { blob: found.blob }),
  ...(found.failureCode === undefined ? {} : { failureCode: found.failureCode }),
});

export const blueskyPlatform = (settings: BlueskySettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const nonces = nonceBook();
    const appView = settings.appView ?? defaultAppView;
    const videoService = settings.videoService ?? defaultVideoService;
    const oauth =
      settings.oauth === undefined ? undefined : oauthClient(settings.oauth, http, nonces);

    /** The account a grant reaches: its DID and its PDS. */
    const accountOf = (secret: Secret) =>
      secret.account === undefined || secret.account.server === null
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed({ did: secret.account.id, pds: secret.account.server });

    /**
     * One SDK call: under the account's session at its PDS (the refresh
     * token's, for an app password's renewal), or as no one at `service`.
     * A session bound to a key (OAuth) sends each call with a proof.
     */
    const call = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, BlueskyOpContext>,
      options: {
        readonly as?: As;
        readonly service?: string;
        readonly limits?: Partial<Limits>;
      } = {},
    ) =>
      Effect.gen(function* () {
        const { pds } = yield* accountOf(secret);
        const service = options.service ?? pds;
        const limits = options.limits ?? {};
        const as = options.as ?? "access";
        if (as === "none") {
          return yield* effect.pipe(
            xrpc(sessionOf(service, null), limits),
            Effect.provideService(PlatformHttp, http),
          );
        }
        if (secret.dpop !== undefined) {
          const key = keyFrom(secret.dpop.key);
          if (as === "refresh" || Option.isNone(key)) return yield* TokenRefused.make();
          return yield* effect.pipe(
            xrpc(sessionOf(service, secret.accessToken), limits),
            Effect.provideService(
              PlatformHttp,
              dpopHttp(http, nonces, key.value, secret.accessToken),
            ),
          );
        }
        const token = as === "refresh" ? secret.refreshToken : secret.accessToken;
        return yield* effect.pipe(
          xrpc(sessionOf(service, token ?? ""), limits),
          Effect.provideService(PlatformHttp, http),
        );
      });

    /** Where a read goes: an OAuth session reads the public AppView as no one; an app password's session its PDS. */
    const readAs = (secret: Secret) =>
      secret.dpop === undefined
        ? ({ as: "access" } as const)
        : ({ as: "none", service: appView.origin } as const);

    /**
     * A refusal, by the status and the XRPC error name, never the message:
     * a refused or expired token; a rate limit or an outage; else what was
     * sent was refused.
     */
    const refusalOf = (failed: Failed, as: "content" | "media" = "content"): CallRefusal => {
      if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
      if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
      if (failed.status === 429)
        return RateLimited.make({ code: null, retryAfterMillis: failed.retryAfterMillis });
      if (failed.status >= 500) return Unavailable.make({ code: `http${failed.status}` });
      const name = failed.name;
      if (
        failed.status === 401 ||
        name === "ExpiredToken" ||
        name === "InvalidToken" ||
        name === "AuthenticationRequired"
      ) {
        return TokenRefused.make();
      }
      const code = name ?? `http${failed.status}`;
      return as === "media" ? MediaRefused.make({ code }) : ContentRefused.make({ code });
    };

    const readRefusal = (failed: Failed) => {
      const refusal = refusalOf(failed);
      return refusal._tag === "TokenRefused" ||
        refusal._tag === "RateLimited" ||
        refusal._tag === "Unavailable"
        ? refusal
        : Unavailable.make({
            code: failed._tag === "Answered" ? `http${failed.status}` : "unreadableAnswer",
          });
    };

    /** A call that changes something and failed: maybe landed when no answer came back, else refused. */
    const writeFailed = (failed: Failed) => {
      if (failed._tag === "NoAnswer") return unknownOutcome(failed.noAnswer);
      if (failed._tag === "Unreadable") {
        return Effect.succeed<Outcome>({ _tag: "Unknown", reason: "unreadableResponse" });
      }
      return Effect.fail(refusalOf(failed));
    };

    const lifetimeOf = (expiresAt: DateTime.Utc, at: DateTime.Utc) => ({
      _tag: "Renewable" as const,
      expiresAt,
      renewAt: DateTime.addDuration(at, keepAlive),
    });

    // --- Signing in -------------------------------------------------------

    const secretOf = (
      issued: Server.CreateSessionResponse | Server.RefreshSessionResponse,
    ): Secret => ({
      accessToken: reveal(issued.accessJwt),
      refreshToken: reveal(issued.refreshJwt),
      account: { id: issued.did, server: pdsOf(issued, settings.entryway) },
    });

    /** The account's public profile, as anyone sees it: its name and picture, when the AppView answers. */
    const profileOf = (secret: Secret, did: string) =>
      call(secret, Actor.getProfile({ actor: did }), readAs(secret)).pipe(
        Effect.asSome,
        Effect.orElseSucceed(() => Option.none<Actor.ProfileViewDetailed>()),
      );

    const appPassword = ({
      identifier,
      secret,
    }: {
      readonly identifier: string;
      readonly secret: string;
    }) =>
      Effect.gen(function* () {
        const handle = identifier.trim().replace(/^@/u, "");
        const session = yield* Server.createSession({ identifier: handle, password: secret }).pipe(
          xrpc(sessionOf(settings.entryway.origin, null)),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError((failed) => {
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            if (failed._tag === "Unreadable") return SignInRefused.make({ reason: "failed" });
            if (failed.status === 401 || (failed.status === 400 && failed.name !== null)) {
              return SignInRefused.make({ reason: "credentialsRefused" });
            }
            return failed.status === 429 || failed.status >= 500
              ? Unavailable.make({ code: `http${failed.status}` })
              : SignInRefused.make({ reason: "failed" });
          }),
        );
        const secretSet = secretOf(session);
        const profile = yield* profileOf(secretSet, session.did);
        const at = yield* DateTime.now;

        const reached: Reached = {
          platformAccountId: session.did,
          handle: `@${session.handle}`,
          displayName: Option.getOrNull(
            Option.flatMap(profile, (found) => Option.fromNullishOr(found.displayName)),
          ),
          avatarUrl: Option.getOrNull(
            Option.flatMap(profile, (found) => Option.fromNullishOr(found.avatar)),
          ),
          secret: secretSet,
          lifetime: lifetimeOf(
            expiryOf(secretSet.accessToken) ?? DateTime.addDuration(at, Duration.hours(2)),
            at,
          ),
          scopes: [],
        };
        return reached;
      });

    const signIn: PlatformAdapter["signIn"] =
      oauth === undefined
        ? { _tag: "Secret", connect: appPassword }
        : {
            _tag: "Redirect",
            start: oauth.start,
            complete: (request) =>
              Effect.gen(function* () {
                const issued = yield* oauth.complete(request);
                const did = issued.secret.account?.id ?? "";
                const profile = yield* profileOf(issued.secret, did);
                const handle =
                  issued.handle ??
                  Option.getOrUndefined(Option.map(profile, (found) => found.handle)) ??
                  did;
                const now = yield* DateTime.now;
                const reached: Reached = {
                  platformAccountId: did,
                  handle: `@${handle}`,
                  displayName: Option.getOrNull(
                    Option.flatMap(profile, (found) => Option.fromNullishOr(found.displayName)),
                  ),
                  avatarUrl: Option.getOrNull(
                    Option.flatMap(profile, (found) => Option.fromNullishOr(found.avatar)),
                  ),
                  secret: issued.secret,
                  lifetime: lifetimeOf(issued.expiresAt, now),
                  scopes: issued.scopes,
                };

                return [reached];
              }),
          };

    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        if (grant.secret.dpop !== undefined) {
          if (oauth === undefined) return yield* TokenRefused.make();
          const issued = yield* oauth.renew(grant.secret);
          const now = yield* DateTime.now;
          const renewed: Renewed = {
            secret: issued.secret,
            lifetime: lifetimeOf(issued.expiresAt, now),
            scopes: issued.scopes,
          };
          return renewed;
        }
        const session = yield* call(grant.secret, Server.refreshSession({}), {
          as: "refresh",
        }).pipe(
          Effect.mapError((failed) => {
            if (failed._tag === "TokenRefused") return failed;
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
            // Any other refusal of a refresh token is the token's: only an outage keeps it.
            return failed.status === 429 || failed.status >= 500
              ? Unavailable.make({ code: `http${failed.status}` })
              : TokenRefused.make();
          }),
        );
        const secretSet = secretOf(session);
        const at = yield* DateTime.now;

        const renewed: Renewed = {
          secret: {
            ...grant.secret,
            ...secretSet,
            account: grant.secret.account ?? {
              id: session.did,
              server: pdsOf(session, settings.entryway),
            },
          },
          lifetime: lifetimeOf(
            expiryOf(secretSet.accessToken) ?? DateTime.addDuration(at, Duration.hours(2)),
            at,
          ),
          scopes: [],
        };
        return renewed;
      });

    // --- Records ----------------------------------------------------------

    /** A record of the account's repo by its key, as stored: found, absent, or not known. Public: no token. */
    const getRecord = (secret: Secret, collection: string, rkey: string) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        return yield* call(
          secret,
          Repo.getRecord({ repo: did, collection, rkey }),
          secret.dpop === undefined ? {} : { as: "none" },
        ).pipe(
          Effect.map((stored) => ({ _tag: "Found" as const, stored })),
          Effect.catch((failed) => notFound(failed)),
        );
      });

    /** A lookup that failed: the record absent, the token refused, the PDS unreachable, or not known. */
    const notFound = (
      failed: Failed | TokenRefused,
    ): Effect.Effect<
      { readonly _tag: "Absent" } | { readonly _tag: "Unknown" },
      TokenRefused | Unavailable
    > => {
      if (failed._tag === "TokenRefused") return Effect.fail(failed);
      if (failed._tag === "NoAnswer") return Effect.fail(unanswered(failed.noAnswer));
      if (failed._tag === "Answered" && failed.name === "RecordNotFound")
        return Effect.succeed({ _tag: "Absent" });
      const refusal = failed._tag === "Answered" ? refusalOf(failed) : null;
      return refusal?._tag === "TokenRefused"
        ? Effect.fail(refusal)
        : Effect.succeed({ _tag: "Unknown" });
    };

    /** A post of the account as a reply names it: its address with the hash the PDS holds for it now. */
    const strongRefOf = (secret: Secret, uri: string) =>
      Effect.gen(function* () {
        const found = yield* getRecord(secret, postCollection, keyOf(uri));
        if (found._tag === "Absent") return yield* ContentRefused.make({ code: "replyTargetGone" });
        if (found._tag === "Unknown" || found.stored.cid === undefined)
          return yield* Unavailable.make({ code: "replyTarget" });

        return { uri: found.stored.uri, cid: found.stored.cid };
      });

    /** The handles the text mentions, resolved to DIDs: one that does not resolve stays text. */
    const mentionedDids = (secret: Secret, text: string) =>
      Effect.gen(function* () {
        const dids = new Map<string, string>();
        const service = secret.dpop === undefined ? undefined : appView.origin;
        for (const handle of mentionsOf(text).slice(0, maxMentions)) {
          const resolved = yield* call(secret, Identity.resolveHandle({ handle }), {
            as: "none",
            ...(service === undefined ? {} : { service }),
          }).pipe(Effect.option);
          if (Option.isSome(resolved)) dids.set(handle, resolved.value.did);
        }

        return dids;
      });

    // --- Files ------------------------------------------------------------

    const uploadImage = (call_: PublishCall, attached: Attached, file: File) =>
      Effect.gen(function* () {
        if (file.kind !== "image") return yield* MediaRefused.make({ code: "unsupportedType" });
        if (file.byteSize > maxImageBytes) return yield* MediaRefused.make({ code: "tooLarge" });
        const bytes = yield* files.bytes(file);
        const uploaded = yield* call(
          call_.grant.secret,
          Repo.uploadBlob({ body: bytes, contentType: file.contentType }),
          {
            limits: { timeout: Duration.minutes(2) },
          },
        ).pipe(
          Effect.mapError((failed) =>
            failed._tag === "TokenRefused" ? failed : refusalOf(failed, "media"),
          ),
        );

        const { width, height } = file.metadata;
        return {
          alt: attached.altText,
          image: uploaded.blob,
          ...(width !== null && height !== null ? { aspectRatio: { width, height } } : {}),
        };
      });

    /** A token the PDS signs for the video service to store the video on the PDS in the account's name. */
    const serviceToken = (secret: Secret, pds: string) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const exp = Math.floor(
          DateTime.toEpochMillis(DateTime.addDuration(now, serviceTokenLifetime)) / 1000,
        );
        const answer = yield* call(
          secret,
          Server.getServiceAuth({
            aud: `did:web:${new URL(pds).host}`,
            lxm: "com.atproto.repo.uploadBlob",
            exp,
          }),
        ).pipe(
          Effect.mapError((failed) =>
            failed._tag === "TokenRefused" ? failed : refusalOf(failed, "media"),
          ),
        );

        return reveal(answer.token);
      });

    /** The job's status now, read from the service as no one. */
    const jobStatus = (secret: Secret, jobId: string) =>
      call(secret, VideoApi.getJobStatus({ jobId }), {
        as: "none",
        service: videoService.origin,
      }).pipe(
        Effect.mapBoth({
          onFailure: (failed) =>
            failed._tag === "TokenRefused"
              ? Unavailable.make({ code: "videoJob" })
              : readRefusal(failed),
          onSuccess: ({ jobStatus: found }) => statusOf(found),
        }),
      );

    /**
     * Sends the file to the service under the PDS's token, streamed with
     * its length: the job it started, or the one it made of this file
     * before (`AlreadyExists`), asked after at once. A 401 there is the
     * service token's, never the account's.
     */
    const sendVideo = (
      secret: Secret,
      request: { readonly did: string; readonly token: string; readonly file: File },
    ) =>
      VideoApi.uploadVideo({
        did: request.did,
        name: request.file.fileName,
        body: streamOf(files, request.file).chunks,
        contentLength: request.file.byteSize,
        contentType: "video/mp4",
      }).pipe(
        Effect.map((started): { readonly status: JobStatus } | { readonly again: string } => ({
          status: statusOf(started),
        })),
        Effect.catchTag("AlreadyExists", (processed) => Effect.succeed({ again: processed.jobId })),
        xrpc(sessionOf(videoService.origin, request.token), { timeout: Duration.minutes(10) }),
        Effect.provideService(PlatformHttp, http),
        Effect.mapError((failed) => {
          // No answer: nothing posted yet, and sending the file again is harmless.
          if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
          const refusal = refusalOf(failed, "media");
          return refusal._tag === "TokenRefused" && failed._tag === "Answered"
            ? MediaRefused.make({ code: failed.name ?? `http${failed.status}` })
            : refusal;
        }),
        Effect.flatMap((sent) =>
          "status" in sent ? Effect.succeed(sent.status) : jobStatus(secret, sent.again),
        ),
      );

    /**
     * A video: sent to the video service (MP4, 100 MB at most), then its job
     * asked after until the service stored it on the PDS. Nothing is posted
     * while it works; a job that takes longer than the polls is the service
     * being unavailable, and the next run sends it again, which the service
     * answers with the blob it made.
     */
    const uploadVideo = (call_: PublishCall, attached: Attached, file: File) =>
      Effect.gen(function* () {
        if (file.contentType !== "video/mp4")
          return yield* MediaRefused.make({ code: "unsupportedType" });
        if (file.byteSize > maxVideoBytes) return yield* MediaRefused.make({ code: "tooLarge" });
        const { did, pds } = yield* accountOf(call_.grant.secret);
        const token = yield* serviceToken(call_.grant.secret, pds);
        // One of the process's upload slots, taken before the request opens, held until the upload ends.
        let status = yield* Effect.scoped(
          files
            .hold(file)
            .pipe(Effect.andThen(sendVideo(call_.grant.secret, { did, token, file }))),
        );
        let blob: BlobRef | null = null;
        for (let poll = 0; blob === null; poll += 1) {
          const outcome = jobOutcome(status);
          if (outcome._tag === "MediaRefused") return yield* outcome;
          if (outcome._tag === "Ready") {
            blob = outcome.blob;
            break;
          }
          if (poll >= videoPolls) return yield* Unavailable.make({ code: "mediaProcessing" });
          yield* Effect.sleep(settings.videoPoll ?? videoPoll);
          status = yield* jobStatus(call_.grant.secret, status.jobId);
        }

        const { width, height } = file.metadata;
        return {
          $type: "app.bsky.embed.video",
          video: blob,
          ...(attached.altText === "" ? {} : { alt: attached.altText }),
          ...(width !== null && height !== null ? { aspectRatio: { width, height } } : {}),
        };
      });

    /** The part's embed: one video alone, or up to four images; none without files. */
    const embedOf = (call_: PublishCall) =>
      Effect.gen(function* () {
        if (call_.media.length === 0) return undefined;
        const delivered: Array<{ readonly attached: Attached; readonly file: File }> = [];
        for (const attached of call_.media) {
          delivered.push({
            attached,
            file: yield* files.deliver({
              workspaceId: call_.workspaceId,
              assetId: attached.assetId,
            }),
          });
        }
        const [first] = delivered;
        if (delivered.some(({ file }) => file.kind === "video")) {
          if (delivered.length > 1 || first === undefined)
            return yield* MediaRefused.make({ code: "videoWithOtherMedia" });
          return yield* uploadVideo(call_, first.attached, first.file);
        }
        if (delivered.length > maxImages) return yield* MediaRefused.make({ code: "tooManyFiles" });
        const images = yield* Effect.forEach(
          delivered,
          ({ attached, file }) => uploadImage(call_, attached, file),
          { concurrency: 1 },
        );

        return { $type: "app.bsky.embed.images", images };
      });

    // --- Publishing -------------------------------------------------------

    /** Creates a record under a key chosen before the call: a second create with it is refused, never doubled. */
    const create = <T extends { readonly $type: string }>(
      secret: Secret,
      collection: string,
      rkey: string,
      record: T,
    ) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        return yield* call(secret, Repo.createRecord({ repo: did, collection, rkey, record })).pipe(
          Effect.map((created): Outcome => ({
            _tag: "Live",
            platformPostId: created.uri,
            permalink: permalinkOf(did, rkey),
          })),
          (self) =>
            Effect.catchIf(
              self,
              (failed): failed is TokenRefused => failed._tag === "TokenRefused",
              (refused) => Effect.fail(refused),
              writeFailed,
            ),
        );
      });

    /**
     * The post and its gates in one `applyWrites`, all under the post's key:
     * all or nothing, so the post read back by its key has its gates. A 403
     * is the account not granting a gate's scope, which no renewed token gives.
     */
    const createGated = (
      secret: Secret,
      rkey: string,
      writes: ReadonlyArray<{ readonly collection: string; readonly value: unknown }>,
    ) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        return yield* call(
          secret,
          Repo.applyWrites({
            repo: did,
            writes: writes.map(({ collection, value }) => ({
              $type: "com.atproto.repo.applyWrites#create",
              collection,
              rkey,
              value,
            })),
          }),
        ).pipe(
          Effect.map((): Outcome => ({
            _tag: "Live",
            platformPostId: `at://${did}/${postCollection}/${rkey}`,
            permalink: permalinkOf(did, rkey),
          })),
          Effect.catch((failed) => {
            if (failed._tag === "TokenRefused") return Effect.fail(failed);
            if (failed._tag === "Answered" && failed.status === 403) {
              return Effect.fail(ContentRefused.make({ code: "optionRefused" }));
            }
            return writeFailed(failed);
          }),
        );
      });

    // The step that makes the post visible is `create` or `createGated`; uploads and reads before it may be made again.
    const publish = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const { secret } = publishCall.grant;
        const embed = yield* embedOf(publishCall);
        const reply =
          publishCall.replyTo === null
            ? undefined
            : {
                parent: yield* strongRefOf(secret, publishCall.replyTo.parent),
                root: yield* strongRefOf(secret, publishCall.replyTo.root),
              };
        const mentions = yield* mentionedDids(secret, publishCall.text);
        const facets = facetsOf(publishCall.text, mentions);
        const options =
          publishCall.options?.platform === "bluesky" ? publishCall.options : undefined;
        const languages = options?.languages ?? [];
        const label = options?.contentLabel;
        const createdAt = DateTime.formatIso(publishCall.startedAt);
        const record = {
          $type: postCollection,
          text: publishCall.text,
          createdAt,
          ...(facets.length > 0 ? { facets } : {}),
          ...(embed === undefined ? {} : { embed }),
          ...(reply === undefined ? {} : { reply }),
          ...(languages.length > 0 ? { langs: languages } : {}),
          ...(label !== undefined && embed !== undefined
            ? { labels: { $type: "com.atproto.label.defs#selfLabels", values: [{ val: label }] } }
            : {}),
        };
        const rkey = recordKeyOf(publishCall.startedAt, publishCall.idempotencyKey);
        const { did } = yield* accountOf(secret);

        const gates = gatesOf(
          options,
          publishCall.replyTo === null,
          `at://${did}/${postCollection}/${rkey}`,
          createdAt,
        );
        return gates.length === 0
          ? yield* create(secret, postCollection, rkey, record)
          : yield* createGated(secret, rkey, [
              { collection: postCollection, value: record },
              ...gates,
            ]);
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
          const value = postValueOf(found.stored);
          if (
            value.createdAt === DateTime.formatIso(publishCall.startedAt) &&
            value.text === publishCall.text
          ) {
            const { did } = yield* accountOf(publishCall.grant.secret);
            const outcome: Outcome = {
              _tag: "Live",
              platformPostId: found.stored.uri,
              permalink: permalinkOf(did, rkey),
            };
            return outcome;
          }
        }

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    const remove = (removeCall: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!removeCall.platformPostId.startsWith("at://"))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const rkey = keyOf(removeCall.platformPostId);
        const found = yield* getRecord(removeCall.grant.secret, postCollection, rkey);
        if (found._tag === "Absent") return { alreadyGone: true };
        const { did } = yield* accountOf(removeCall.grant.secret);
        yield* call(
          removeCall.grant.secret,
          Repo.deleteRecord({ repo: did, collection: postCollection, rkey }),
        ).pipe(
          Effect.catch((failed) => {
            if (failed._tag === "TokenRefused") return Effect.fail(failed);
            // A delete whose answer was lost is made again (a post gone says so): unavailable, never a defect.
            if (failed._tag === "NoAnswer") return Effect.fail(unanswered(failed.noAnswer));
            if (failed._tag === "Unreadable") return Effect.void;
            return Effect.fail(refusalOf(failed));
          }),
        );

        return { alreadyGone: false };
      });

    const profileCollection = "app.bsky.actor.profile";
    const threadgateCollection = "app.bsky.feed.threadgate";

    const ProfileRecord = Schema.JsonObject;

    const setPinnedPost = (
      changeCall: { readonly grant: Grant; readonly platformPostId: string },
      pinPost: boolean,
    ) =>
      Effect.gen(function* () {
        if (!changeCall.platformPostId.startsWith("at://"))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const { did } = yield* accountOf(changeCall.grant.secret);
        const existing = yield* getRecord(changeCall.grant.secret, profileCollection, "self");
        const baseRecord: Schema.JsonObject =
          existing._tag === "Found"
            ? Option.getOrElse(
                Schema.decodeUnknownOption(ProfileRecord)(existing.stored.value),
                () => ({}),
              )
            : {};
        const nextRecord: Record<string, Schema.Json> = {};
        for (const [key, value] of Object.entries(baseRecord)) {
          if (key !== "pinnedPost") nextRecord[key] = value;
        }
        nextRecord["$type"] = profileCollection;
        if (pinPost) {
          nextRecord["pinnedPost"] = yield* strongRefOf(
            changeCall.grant.secret,
            changeCall.platformPostId,
          );
        }
        yield* call(
          changeCall.grant.secret,
          Repo.putRecord({
            repo: did,
            collection: profileCollection,
            rkey: "self",
            record: nextRecord,
          }),
        ).pipe(
          Effect.asVoid,
          Effect.catch((failed) => {
            if (failed._tag === "TokenRefused") return Effect.fail(failed);
            if (failed._tag === "NoAnswer") return Effect.fail(unanswered(failed.noAnswer));
            if (failed._tag === "Unreadable") return Effect.void;
            return Effect.fail(refusalOf(failed));
          }),
        );
      });

    const pin = (changeCall: { readonly grant: Grant; readonly platformPostId: string }) =>
      setPinnedPost(changeCall, true);

    const unpin = (changeCall: { readonly grant: Grant; readonly platformPostId: string }) =>
      setPinnedPost(changeCall, false);

    const setCommentsEnabled = (changeCall: {
      readonly grant: Grant;
      readonly platformPostId: string;
      readonly enabled: boolean;
    }) =>
      Effect.gen(function* () {
        if (!changeCall.platformPostId.startsWith("at://"))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const { did } = yield* accountOf(changeCall.grant.secret);
        const rkey = keyOf(changeCall.platformPostId);
        const op = changeCall.enabled
          ? Repo.deleteRecord({ repo: did, collection: threadgateCollection, rkey })
          : yield* Effect.map(DateTime.now, (now) =>
              Repo.putRecord({
                repo: did,
                collection: threadgateCollection,
                rkey,
                record: {
                  $type: threadgateCollection,
                  post: changeCall.platformPostId,
                  allow: [],
                  createdAt: DateTime.formatIso(now),
                },
              }),
            );
        yield* call(changeCall.grant.secret, op).pipe(
          Effect.asVoid,
          Effect.catch((failed) => {
            if (failed._tag === "TokenRefused") return Effect.fail(failed);
            if (failed._tag === "NoAnswer") return Effect.fail(unanswered(failed.noAnswer));
            if (failed._tag === "Unreadable") return Effect.void;
            return Effect.fail(refusalOf(failed));
          }),
        );
      });

    // --- Follow-ups -------------------------------------------------------

    const replyRecord = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const subject = yield* strongRefOf(replyCall.grant.secret, replyCall.platformPostId);
        const createdAt = DateTime.formatIso(replyCall.startedAt);
        const mentions = yield* mentionedDids(replyCall.grant.secret, replyCall.text ?? "");
        const facets = facetsOf(replyCall.text ?? "", mentions);

        return replyCall.kind === "repost"
          ? {
              collection: repostCollection,
              record: { $type: repostCollection, subject, createdAt },
            }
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
        return yield* create(
          replyCall.grant.secret,
          collection,
          recordKeyOf(replyCall.startedAt, replyCall.idempotencyKey),
          record,
        );
      });

    const findReply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const collection = replyCall.kind === "repost" ? repostCollection : postCollection;
        const rkey = recordKeyOf(replyCall.startedAt, replyCall.idempotencyKey);
        const found = yield* getRecord(replyCall.grant.secret, collection, rkey);
        if (found._tag === "Absent") return yield* reply(replyCall);
        if (
          found._tag === "Found" &&
          postValueOf(found.stored).createdAt === DateTime.formatIso(replyCall.startedAt)
        ) {
          const { did } = yield* accountOf(replyCall.grant.secret);
          const outcome: Outcome = {
            _tag: "Live",
            platformPostId: found.stored.uri,
            permalink: permalinkOf(did, rkey),
          };
          return outcome;
        }

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    // --- Reading ----------------------------------------------------------

    /** A read: no answer or an answer refused is the platform unavailable, but a refused token or a rate limit. */
    const readWith = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, BlueskyOpContext>,
    ) =>
      call(secret, effect, { ...readAs(secret), limits: { maxBytes: 8 * 1024 * 1024 } }).pipe(
        Effect.mapError((failed) =>
          failed._tag === "TokenRefused" ? failed : readRefusal(failed),
        ),
      );
    const read = <A, E extends { readonly _tag: string }>(
      grant: Grant,
      effect: Effect.Effect<A, E, BlueskyOpContext>,
    ) => readWith(grant.secret, effect);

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

    const recentPosts = (grant: Grant, limit: number) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(grant.secret);
        const answer = yield* read(
          grant,
          Feed.getAuthorFeed({
            actor: did,
            limit: Math.min(Math.max(1, limit), 100),
            filter: "posts_no_replies",
          }),
        );

        return answer.feed.flatMap((entry): ReadonlyArray<RecentPost> => {
          if (entry.reason !== undefined || entry.post.author.did !== did) return [];
          const created = postValueOf(entry.post).createdAt ?? entry.post.indexedAt;
          const publishedAt = DateTime.make(created);
          if (Option.isNone(publishedAt)) return [];
          return [
            {
              platformPostId: entry.post.uri,
              permalink: permalinkOf(did, keyOf(entry.post.uri)),
              publishedAt: publishedAt.value,
              counts: {
                likes: entry.post.likeCount ?? 0,
                comments: entry.post.replyCount ?? 0,
                shares: entry.post.repostCount ?? 0,
                quotes: entry.post.quoteCount ?? null,
                impressions: null,
              },
            },
          ];
        });
      });

    /**
     * The replies under a post, every part of a thread included: the whole
     * reply tree to `threadDepth` (a post of many parts is a chain of the
     * account's own replies, and comments sit under its last). A comment
     * under a later part answers the post (`inReplyTo` null); a part of the
     * account's own is never a comment. A post the platform no longer
     * shows is `Missing`.
     */
    const thread = (secret: Secret, platformPostId: string) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        const answer = yield* readWith(
          secret,
          Feed.getPostThread({ uri: platformPostId, depth: threadDepth }),
        ).pipe(
          Effect.asSome,
          Effect.catchTag("Unavailable", (failure) =>
            failure.code === "http400" ? Effect.succeedNone : Effect.fail(failure),
          ),
        );

        if (Option.isNone(answer) || !isPost(answer.value.thread))
          return { _tag: "Missing" as const };
        const found: Array<PlatformComment> = [];
        const walk = (node: ThreadNode, parent: string | null, partOfPost: boolean) => {
          if (!isPost(node)) return;
          for (const child of node.replies ?? []) {
            if (!isPost(child)) continue;
            const { post } = child;
            const value = postValueOf(post);
            const own = post.author.did === did;
            // The account's own reply under a part of the post is the post's next part: what answers it answers the post.
            if (partOfPost && own) {
              walk(child, null, true);
              continue;
            }
            const createdAt = DateTime.make(value.createdAt ?? "").pipe(
              Option.getOrElse(() => DateTime.makeUnsafe(0)),
            );
            found.push({
              platformCommentId: post.uri,
              inReplyTo: partOfPost ? null : parent,
              text: value.text ?? "",
              authorId: post.author.did,
              authorHandle: `@${post.author.handle}`,
              authorName: post.author.displayName ?? null,
              permalink: permalinkOf(post.author.did, keyOf(post.uri)),
              createdAt,
              fromAccount: own,
            });
            walk(child, post.uri, false);
          }
        };
        walk(answer.value.thread, null, true);
        return { _tag: "Read" as const, comments: found };
      });

    const comments = (grant: Grant, platformPostId: string) =>
      Effect.map(thread(grant.secret, platformPostId), (read): CommentsRead => ({
        comments: read._tag === "Read" ? read.comments : [],
        complete: true,
      }));

    // --- Answering comments (the inbox) -----------------------------------

    /** What a reply to someone's comment names: the comment, and its thread's root, with their hashes. */
    const answerTarget = (secret: Secret, commentUri: string) =>
      Effect.gen(function* () {
        const { posts } = yield* readWith(secret, Feed.getPosts({ uris: [commentUri] }));
        const post = posts.find((each) => each.uri === commentUri);
        if (post === undefined) return yield* ContentRefused.make({ code: "commentGone" });

        const parent = { uri: post.uri, cid: post.cid };
        const root = Option.getOrElse(
          Option.map(
            Schema.decodeUnknownOption(ReplyOf)(post.record),
            (record) => record.reply.root,
          ),
          () => parent,
        );
        return { root, parent };
      });

    /** A reply to a comment, under the record key its call's key gives: never made twice. */
    const answer = (answerCall: AnswerCall) =>
      Effect.gen(function* () {
        const { secret } = answerCall;
        const reply = yield* answerTarget(secret, answerCall.commentUri);
        const mentions = yield* mentionedDids(secret, answerCall.text);
        const facets = facetsOf(answerCall.text, mentions);
        const record = {
          $type: postCollection,
          text: answerCall.text,
          createdAt: DateTime.formatIso(answerCall.startedAt),
          reply,
          ...(facets.length > 0 ? { facets } : {}),
        };
        return yield* create(
          secret,
          postCollection,
          recordKeyOf(answerCall.startedAt, answerCall.idempotencyKey),
          record,
        );
      });

    /** What became of a reply never seen to end: read back by its key; absent, sent now (a second create is refused). */
    const findAnswer = (answerCall: AnswerCall) =>
      Effect.gen(function* () {
        const rkey = recordKeyOf(answerCall.startedAt, answerCall.idempotencyKey);
        const found = yield* getRecord(answerCall.secret, postCollection, rkey);
        if (found._tag === "Absent") return yield* answer(answerCall);
        if (
          found._tag === "Found" &&
          postValueOf(found.stored).createdAt === DateTime.formatIso(answerCall.startedAt)
        ) {
          const { did } = yield* accountOf(answerCall.secret);
          const outcome: Outcome = {
            _tag: "Live",
            platformPostId: found.stored.uri,
            permalink: permalinkOf(did, rkey),
          };
          return outcome;
        }

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    /**
     * Hides a reply under one of the account's posts, or shows it again:
     * the reply's URI in `hiddenReplies` of the thread gate of the post at
     * its thread's root, whose record has the root's own key. A post without
     * a gate gets one that hides the reply and limits nothing (no `allow`
     * means anyone may reply); an existing gate keeps its rules and is
     * written only if it has not changed since it was read (`swapRecord`).
     * A state: asking twice changes nothing more.
     */
    const hideReply = (secret: Secret, commentUri: string, hiding: boolean) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        const { root } = yield* answerTarget(secret, commentUri);
        // Only the account's own thread has a gate the account writes.
        if (!root.uri.startsWith(`at://${did}/${postCollection}/`))
          return yield* ContentRefused.make({ code: "notOwnThread" });
        const rkey = keyOf(root.uri);
        const found = yield* getRecord(secret, threadgateCollection, rkey);
        if (found._tag === "Unknown") return yield* Unavailable.make({ code: "threadgate" });
        const stored = found._tag === "Found" ? found.stored : null;
        const value =
          stored === null ? Option.none() : Schema.decodeUnknownOption(GateValue)(stored.value);
        if (stored !== null && Option.isNone(value))
          return yield* Unavailable.make({ code: "unreadableAnswer" });
        const kept = Option.match(value, {
          onNone: (): ReadonlyArray<string> => [],
          onSome: (gate) => gate.hiddenReplies ?? [],
        });
        if (kept.includes(commentUri) === hiding) return;
        if (hiding && kept.length >= maxHiddenReplies)
          return yield* ContentRefused.make({ code: "tooManyHidden" });
        const hiddenReplies = hiding
          ? [...kept, commentUri]
          : kept.filter((uri) => uri !== commentUri);
        const record = Option.match(value, {
          onNone: () => ({
            $type: threadgateCollection,
            post: root.uri,
            createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
            hiddenReplies,
          }),
          onSome: (gate) => ({ ...gate, hiddenReplies }),
        });
        yield* call(
          secret,
          Repo.putRecord({
            repo: did,
            collection: threadgateCollection,
            rkey,
            record,
            ...(stored?.cid === undefined ? {} : { swapRecord: stored.cid }),
          }),
        ).pipe(
          Effect.mapError((failed) =>
            failed._tag === "TokenRefused" ? failed : refusalOf(failed),
          ),
        );
      });

    const listPosts = (
      grant: Grant,
      query: { readonly limit: number; readonly cursor: string | null },
    ): Effect.Effect<ExternalPostsPage, ReadRefusal> =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(grant.secret);
        const answer = yield* read(
          grant,
          Feed.getAuthorFeed({
            actor: did,
            limit: Math.min(Math.max(query.limit, 1), 100),
            filter: "posts_no_replies",
            ...(query.cursor === null ? {} : { cursor: query.cursor }),
          }),
        );

        const items: ReadonlyArray<ExternalPost> = answer.feed.map(({ post }) => {
          const record = postValueOf(post);
          const rkey = keyOf(post.uri);
          return {
            platformPostId: post.uri,
            permalink: permalinkOf(did, rkey),
            text: record.text ?? "",
            publishedAt: Option.getOrNull(DateTime.make(record.createdAt ?? post.indexedAt)),
            mediaType: "unknown",
            likes: post.likeCount ?? null,
            comments: post.replyCount ?? null,
            shares: post.repostCount ?? null,
          };
        });
        return {
          items,
          nextCursor: answer.cursor ?? null,
        };
      });

    const likeCollection = "app.bsky.feed.like";

    /** Deletes the account's own reply record (`com.atproto.repo.deleteRecord`). Idempotent when already gone. */
    const deleteReply = (secret: Secret, commentUri: string) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        if (!commentUri.startsWith(`at://${did}/${postCollection}/`))
          return yield* ContentRefused.make({ code: "notOwnComment" });
        const rkey = keyOf(commentUri);
        yield* call(
          secret,
          Repo.deleteRecord({ repo: did, collection: postCollection, rkey }),
        ).pipe(
          Effect.asVoid,
          Effect.catch((failed) => {
            if (failed._tag === "Answered" && failed.status === 404) return Effect.void;
            return Effect.fail(failed._tag === "TokenRefused" ? failed : refusalOf(failed));
          }),
        );
      });

    /** Likes or unlikes a Bluesky post/reply using a deterministic `app.bsky.feed.like` record key. */
    const like = (secret: Secret, targetUri: string, liking: boolean) =>
      Effect.gen(function* () {
        const { did } = yield* accountOf(secret);
        const rkey = recordKeyOf(DateTime.makeUnsafe(0), `like:${targetUri}`);
        if (!liking) {
          yield* call(
            secret,
            Repo.deleteRecord({ repo: did, collection: likeCollection, rkey }),
          ).pipe(
            Effect.asVoid,
            Effect.catch((failed) => {
              if (failed._tag === "Answered" && failed.status === 404) return Effect.void;
              return Effect.fail(failed._tag === "TokenRefused" ? failed : refusalOf(failed));
            }),
          );
          return;
        }
        const { parent } = yield* answerTarget(secret, targetUri);
        yield* call(
          secret,
          Repo.putRecord({
            repo: did,
            collection: likeCollection,
            rkey,
            record: {
              $type: likeCollection,
              subject: { uri: parent.uri, cid: parent.cid },
              createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
            },
          }),
        ).pipe(
          Effect.asVoid,
          Effect.mapError((failed) =>
            failed._tag === "TokenRefused" ? failed : refusalOf(failed),
          ),
        );
      });

    const adapter: PlatformAdapter = {
      platform: "bluesky",
      capabilities: { server: false, threads: true, maxMedia: maxImages, lookUp: true },
      signIn,
      renew,
      publish,
      resume,
      remove,
      pin,
      unpin,
      setCommentsEnabled,
      reply,
      findReply,
      postCounts,
      accountCounts,
      recentPosts,
      comments,
      listPosts,
    };
    return { adapter, inbox: { thread, answer, findAnswer, hideReply, deleteReply, like } };
  });

/** The platform adapter alone: what the platforms' registry holds. */
export const blueskyAdapter = (settings: BlueskySettings) =>
  Effect.map(blueskyPlatform(settings), ({ adapter }) => adapter);

/** A reply to someone's comment, as the inbox sends it. */
export interface AnswerCall {
  readonly secret: Secret;
  readonly commentUri: string;
  readonly text: string;
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

const StrongRef = Schema.Struct({ uri: Schema.String, cid: Schema.String });

/** A thread gate as stored: its hidden replies, the rest of its fields kept as they are. */
const GateValue = Schema.StructWithRest(
  Schema.Struct({ hiddenReplies: Schema.String.pipe(Schema.Array, Schema.optional) }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

/** What a thread gate's `hiddenReplies` holds at most (the lexicon's). */
const maxHiddenReplies = 300;

/** A reply record's thread: its root, with its hash. */
const ReplyOf = Schema.Struct({ reply: Schema.Struct({ root: StrongRef }) });

/**
 * How deep a thread is read: a post of several parts is a chain of the
 * account's own replies (25 parts at most), then replies to replies ten
 * levels down under any of them. The lexicon takes up to 1000.
 */
export const threadDepth = 35;
