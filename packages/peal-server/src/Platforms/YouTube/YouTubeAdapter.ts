import { Endpoint } from "@distilled.cloud/gcp/Endpoint";
import * as ResumableUpload from "@distilled.cloud/gcp/ResumableUpload";
import type { Video, VideoSnippet, VideoStatus } from "@distilled.cloud/gcp/youtube_v3";
import {
  insertCommentThreads,
  insertPlaylistItems,
  insertPlaylists,
  insertVideos,
  listCaptions,
  listChannels,
  listCommentThreads,
  listPlaylistItems,
  listPlaylists,
  listVideoCategories,
  listVideos,
  setThumbnails,
  updateVideos,
} from "@distilled.cloud/gcp/youtube_v3";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { LiveMetadata } from "peal-domain-publishing/Change/Change";
import type { YouTubeOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { maxYouTubeThumbnailByteSize } from "peal-domain-publishing/Rules/TargetOptions";
import type { Looks } from "../../Publishing/LookupsLive.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  CallRefusal,
  ChangeCall,
  ExternalPost,
  ExternalPostsPage,
  File,
  Grant,
  Live,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  ReadRefusal,
  ReplyCall,
} from "../Adapter.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import {
  authorization,
  type GoogleClient,
  googleOAuth,
  googleScope,
  type Issued,
} from "../Google/GoogleOAuth.ts";
import {
  exhaustToday,
  QuotaLedger,
  quotaBuckets,
  spendToday,
  untilQuotaReset,
} from "../Google/Quota.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { sessionUrlOf, type UploadSession as Journaled, UploadJournal } from "./UploadJournal.ts";
import {
  dailyLimitCodes,
  isQuotaSpent,
  nowUtc,
  readRefusalOf,
  refusalOf,
} from "./YouTubeErrors.ts";
import { youtubeLookup } from "./YouTubeLookup.ts";

// A YouTube channel, from the old server's authorizer, publishing client,
// first comment and lookups (`youtube/` under channels and publishing on
// main), on this contract, the Data API through `@distilled.cloud/gcp`
// (`youtube_v3`), the resumable upload through its `ResumableUpload`, one
// request at a time, so Peal's journal says where each call stands
// (developers.google.com/youtube/v3/guides/using_resumable_upload_protocol),
// and the thumbnail through `setThumbnails` with its image.
//
// One video a post: its text is the description, the target's options its
// title, privacy (public unless chosen), made-for-kids answer, tags,
// category, language, licence, recording date, whether subscribers hear of
// it and whether it holds synthetic media. A vertical or square video of
// three minutes or less becomes a Short on YouTube's side: nothing to send.
// Playlists and categories are read for the options (`youtubeLookups`).
// YouTube neither deletes nor edits with the scopes Peal asks: no `remove`,
// no `edit`.

/** What Peal asks a Google account for, the narrowest scopes that do it, and `openid` for whose grant it is. */
export const youtubeScopes = [
  googleScope("youtube.upload"),
  googleScope("youtube.readonly"),
  "openid",
] as const;

/** The scope YouTube's comments need: the inbox's reads and replies, and a first comment. Asked as optional. */
export const youtubeCommentScope = googleScope("youtube.force-ssl");

// What each permission Peal needs is granted by: its own scope, or a broader one.
const neededScopes = [
  [googleScope("youtube.upload"), googleScope("youtube"), youtubeCommentScope],
  [googleScope("youtube.readonly"), googleScope("youtube"), youtubeCommentScope],
];

/** Whether a set may comment: it holds `youtube.force-ssl`, or the whole `youtube` scope. */
export const canComment = (secret: Secret) =>
  (secret.scopes ?? []).some(
    (scope) => scope === youtubeCommentScope || scope === googleScope("youtube"),
  );

/** The upload endpoints, on Google's API host, as YouTube's upload guide gives them: the SDK's root is otherwise `youtube.googleapis.com`. */
const uploadOrigin = "https://www.googleapis.com";
const onUploadHost = Effect.provideService(Endpoint, Option.some(new URL(uploadOrigin)));

const videoTypes: ReadonlySet<string> = new Set(["video/mp4", "video/quicktime"]);
const thumbnailTypes: ReadonlySet<string> = new Set(["image/jpeg", "image/png"]);

export interface YouTubeSettings {
  readonly client: GoogleClient;
  /** Whether the sign-in asks for the comment scope, as optional (`PEAL_INBOX_PLATFORMS` names youtube). */
  readonly comments: boolean;
  /** `YOUTUBE_DAILY_UPLOADS`: units of the Video Uploads bucket a Pacific day. */
  readonly dailyUploads: number;
  /** `YOUTUBE_DAILY_THUMBNAILS`: custom thumbnails a Pacific day. */
  readonly dailyThumbnails: number;
  /** The bytes of each part but the last, a multiple of 256 KiB: 8 MiB unless a test says. */
  readonly chunkSize?: number;
  /** How long a video's processing is waited for before it is left live: two minutes unless a test says. */
  readonly processingLimit?: Duration.Input;
  /** The first pause between two reads of the processing: five seconds unless a test says. */
  readonly firstPoll?: Duration.Input;
}

const ChannelSnippet = Schema.Struct({
  title: Schema.optional(Schema.String),
  customUrl: Schema.optional(Schema.String),
  thumbnails: Schema.optional(
    Schema.Struct({
      default: Schema.optional(Schema.Struct({ url: Schema.optional(Schema.String) })),
    }),
  ),
});

// The name people know a channel by: its handle (`@name`), else its title.
const handleOf = (id: string, snippet: typeof ChannelSnippet.Type | undefined) => {
  const custom = snippet?.customUrl?.trim() ?? "";
  if (custom !== "") return custom.startsWith("@") ? custom : `@${custom}`;
  const title = snippet?.title?.trim() ?? "";
  return title === "" ? id : title;
};

const VideoJson = Schema.Struct({
  id: Schema.NonEmptyString,
  status: Schema.optional(
    Schema.Struct({
      uploadStatus: Schema.optional(Schema.String),
      privacyStatus: Schema.optional(Schema.String),
      failureReason: Schema.optional(Schema.String),
      rejectionReason: Schema.optional(Schema.String),
    }),
  ),
});
type VideoJson = typeof VideoJson.Type;
const decodeVideo = Schema.decodeUnknownOption(VideoJson);

const watchUrl = (videoId: string) =>
  `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;

/** Where an upload stands, as YouTube answers about its session. */
type Standing =
  | { readonly _tag: "Incomplete"; readonly next: number }
  | { readonly _tag: "Made"; readonly video: VideoJson }
  | { readonly _tag: "Expired" }
  | { readonly _tag: "Refused"; readonly failed: Failed }
  | { readonly _tag: "TokenRefused" }
  | { readonly _tag: "NotKnown" };

const notKnown: Standing = { _tag: "NotKnown" };

/** What the session's answer to a part or a question says: the bytes it waits for, or the video. */
const standingOfProgress = (progress: ResumableUpload.Progress<Video>): Standing =>
  progress._tag === "Incomplete"
    ? { _tag: "Incomplete", next: progress.next }
    : Option.match(decodeVideo(progress.value), {
        onNone: () => notKnown,
        onSome: (video): Standing => ({ _tag: "Made", video }),
      });

/** What a failed answer about the session says: the token's, a refusal, or nothing of the upload itself. */
const standingOfFailed = (failed: Failed): Standing => {
  if (failed._tag !== "Answered" || failed.status >= 500) return notKnown;
  if (failed.status === 401) return { _tag: "TokenRefused" };
  // A rate limit says nothing of the upload itself.
  if (failed.status === 429 || failed.reason === "rateLimitExceeded") return notKnown;
  return { _tag: "Refused", failed };
};

const optionsOf = (call: PublishCall): YouTubeOptions | null =>
  call.options?.platform === "youtube" ? call.options : null;

/** What videos.insert is given of the options: each field only when chosen. */
export const metadataOf = (text: string, chosen: YouTubeOptions) => {
  const snippet: VideoSnippet = {
    title: chosen.title ?? "",
    description: text,
    ...(chosen.categoryId === undefined ? {} : { categoryId: chosen.categoryId }),
    ...(chosen.defaultLanguage === undefined ? {} : { defaultLanguage: chosen.defaultLanguage }),
    ...(chosen.tags === undefined || chosen.tags.length === 0 ? {} : { tags: [...chosen.tags] }),
  };
  const status: VideoStatus = {
    privacyStatus: chosen.privacy ?? "public",
    selfDeclaredMadeForKids: chosen.madeForKids ?? false,
    containsSyntheticMedia: chosen.containsSyntheticMedia ?? false,
    ...(chosen.embeddable === undefined ? {} : { embeddable: chosen.embeddable }),
    ...(chosen.license === undefined ? {} : { license: chosen.license }),
    ...(chosen.publicStatsViewable === undefined
      ? {}
      : { publicStatsViewable: chosen.publicStatsViewable }),
  };
  // The recording date is a datetime to YouTube: the day's start, in UTC.
  return chosen.recordingDate === undefined
    ? { metadata: { snippet, status }, parts: ["snippet", "status"] }
    : {
        metadata: {
          snippet,
          status,
          recordingDetails: { recordingDate: `${chosen.recordingDate}T00:00:00.000Z` },
        },
        parts: ["snippet", "status", "recordingDetails"],
      };
};

/** An upload session's address from YouTube's answer: only on Google's own hosts, which the token may go to. */
const uploadIdOf = (value: string | undefined): string | null => {
  const url = value === undefined ? null : URL.parse(value);
  const id = url?.searchParams.get("upload_id") ?? null;
  return url !== null &&
    url.protocol === "https:" &&
    url.hostname === "www.googleapis.com" &&
    url.pathname === "/upload/youtube/v3/videos"
    ? id
    : null;
};

/** The session of a journaled upload id: its address rebuilt on Google's upload host, never kept. */
const sessionOf = (uploadId: string): ResumableUpload.UploadSession => ({
  uri: sessionUrlOf(uploadId).href,
});

export const youtubeAdapter = (settings: YouTubeSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const journal = yield* UploadJournal;
    const quota = yield* QuotaLedger;
    const oauth = yield* googleOAuth(settings.client).pipe(
      Effect.provideService(PlatformHttp, http),
    );
    const chunkSize = settings.chunkSize ?? 32 * ResumableUpload.CHUNK_MULTIPLE;
    if (chunkSize <= 0 || chunkSize % ResumableUpload.CHUNK_MULTIPLE !== 0)
      return yield* Effect.die(new Error("YouTube parts are multiples of 256 KiB"));
    const processingLimit = Duration.fromInputUnsafe(
      settings.processingLimit ?? Duration.minutes(2),
    );
    const firstPoll = Duration.fromInputUnsafe(settings.firstPoll ?? Duration.seconds(5));

    /** One SDK call with `accessToken`, over this adapter's client. */
    const sdk =
      (accessToken: string) =>
      <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(google(accessToken), Effect.provideService(PlatformHttp, http));

    /** A refusal of an upload's own call, the day's quota counted spent where YouTube said so. */
    const refused = (
      failed: Failed,
      bucket: string,
      allowance: number,
    ): Effect.Effect<never, CallRefusal> =>
      Effect.gen(function* () {
        if (isQuotaSpent(failed)) yield* exhaustToday(quota, bucket, allowance);
        if (failed._tag !== "Answered")
          return yield* Unavailable.make({ code: "unreadableAnswer" });
        const now = yield* DateTime.now;
        return yield* refusalOf(failed, now);
      });

    // --- Signing in -------------------------------------------------------

    const reachedOf = (issued: Issued) =>
      listChannels({ part: ["snippet"], mine: true, maxResults: 50 }).pipe(
        sdk(issued.accessToken),
        Effect.mapBoth({
          onFailure: () => Unavailable.make({ code: "channelsUnread" }),
          onSuccess: (answer) =>
            (answer.items ?? []).flatMap((channel): ReadonlyArray<Reached> => {
              if (channel.id === undefined || channel.id === "") return [];
              const snippet = Option.getOrUndefined(
                Schema.decodeOption(ChannelSnippet)(channel.snippet ?? {}),
              );
              const title = snippet?.title?.trim() ?? "";
              const secret: Secret = {
                accessToken: issued.accessToken,
                refreshToken: issued.refreshToken,
                account: { id: channel.id, server: null },
                ...(issued.subject === null ? {} : { grant: issued.subject }),
              };
              return [
                {
                  platformAccountId: channel.id,
                  handle: handleOf(channel.id, snippet),
                  displayName: title === "" ? null : title,
                  avatarUrl: snippet?.thumbnails?.default?.url ?? null,
                  secret,
                  lifetime: issued.lifetime,
                  scopes: issued.scopes,
                },
              ];
            }),
        }),
      );

    const signIn: PlatformAdapter["signIn"] = {
      _tag: "Redirect",
      start: ({ state, redirectUri, client }) =>
        authorization({
          client: client ?? settings.client,
          redirectUri,
          state,
          scopes: settings.comments ? [...youtubeScopes, youtubeCommentScope] : youtubeScopes,
        }).pipe(Effect.map((started) => ({ ...started, server: null }))),
      complete: ({ code, redirectUri, kept, client }) =>
        Effect.gen(function* () {
          const issued = yield* oauth.exchange({
            code,
            verifier: kept,
            redirectUri,
            needed: neededScopes,
            client: client ?? null,
          });
          const reached = yield* reachedOf(issued);
          // A Google account without a channel reaches none: the member makes one on YouTube first.
          if (reached.length === 0) return yield* SignInRefused.make({ reason: "denied" });

          return reached;
        }),
    };

    const renew = (grant: Grant) =>
      oauth.refresh(grant.secret.refreshToken, grant.secret.scopes ?? [], grant.client).pipe(
        Effect.map((issued) => ({
          secret: {
            ...grant.secret,
            accessToken: issued.accessToken,
            refreshToken: issued.refreshToken,
          },
          lifetime: issued.lifetime,
          scopes: issued.scopes,
        })),
      );

    // A set whose Google identity Peal does not know is never revoked: it may be another account's grant too.
    const revoke = (grant: Grant) =>
      grant.secret.grant === undefined ? Effect.void : oauth.revoke(grant.secret);

    // --- The upload -------------------------------------------------------

    /**
     * One request to the upload session (a part, or a question), through
     * the SDK with the grant's token and an upload's time: what it answers,
     * an expired session, or how it failed. Never sent again by the SDK.
     */
    const onSession = <E extends { readonly _tag: string }, R>(
      secret: Secret,
      request: Effect.Effect<ResumableUpload.Progress<Video>, E | ResumableUpload.SessionError, R>,
    ) =>
      request.pipe(
        Effect.map(standingOfProgress),
        Effect.catchTag("UploadSessionExpired", (): Effect.Effect<Standing> =>
          Effect.succeed({ _tag: "Expired" }),
        ),
        google(secret.accessToken, { timeout: Duration.minutes(5) }),
        Effect.provideService(PlatformHttp, http),
      );

    /** Asks the session where the upload stands (a `Content-Range` of every byte, none sent), a few times before it is not known. */
    const ask = (secret: Secret, session: ResumableUpload.UploadSession, size: number) =>
      onSession(secret, ResumableUpload.status(insertVideos, session, { size })).pipe(
        Effect.catch((failed) => Effect.succeed(standingOfFailed(failed))),
        Effect.repeat({
          schedule: Schedule.spaced("200 millis"),
          times: 3,
          while: (standing: Standing) => standing._tag === "NotKnown",
        }),
      );

    /**
     * Sends the file from byte `from`, one part read, sent and dropped at a
     * time, going on from the byte the session waits for, until YouTube
     * made the video or stops: a session that took nothing new three times
     * in a row is not known.
     */
    const upload = (
      call: PublishCall,
      file: File,
      session: ResumableUpload.UploadSession,
      from: number,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          // One of the process's upload slots for the whole file, held until the upload ends.
          yield* files.hold(file);
          const size = file.byteSize;
          const secret = call.grant.secret;
          let offset = from;
          let stalls = 0;
          while (offset < size) {
            const end = Math.min(offset + chunkSize, size);
            const bytes = yield* files.slice(file, { start: offset, end });
            // The file is shorter than its delivery said.
            if (bytes.byteLength !== end - offset)
              return yield* MediaRefused.make({ code: "sizeMismatch" });
            if (end === size) yield* journal.finalPartSent(call.idempotencyKey);
            const sent = yield* onSession(
              secret,
              ResumableUpload.send(insertVideos, session, { offset, bytes, size }),
            ).pipe(
              // A part that went unanswered: the session says where it stands.
              Effect.catch((failed) =>
                failed._tag === "NoAnswer"
                  ? ask(secret, session, size)
                  : Effect.succeed(standingOfFailed(failed)),
              ),
            );
            if (sent._tag !== "Incomplete") return sent;
            stalls = sent.next > offset ? 0 : stalls + 1;
            if (stalls >= 3) return notKnown;
            offset = sent.next;
          }
          // Every byte is there and no video came back: the session says.
          return yield* ask(secret, session, size);
        }),
      );

    /** Spends a unit of the day's uploads, then has YouTube open a session, journaled before any byte goes. */
    const openSession = (call: PublishCall, chosen: YouTubeOptions, file: File) =>
      Effect.gen(function* () {
        if (!(yield* spendToday(quota, quotaBuckets.uploads, settings.dailyUploads))) {
          return yield* RateLimited.make({
            code: dailyLimitCodes.projectQuota,
            retryAfterMillis: (yield* DateTime.now).pipe(untilQuotaReset, Duration.toMillis),
          });
        }
        const { metadata, parts } = metadataOf(call.text, chosen);
        // A session opened and never used is harmless: no video exists without its bytes.
        const opened = yield* ResumableUpload.open(
          insertVideos,
          { part: parts, notifySubscribers: chosen.notifySubscribers ?? true, ...metadata },
          { contentType: file.contentType, size: file.byteSize },
        ).pipe(
          // The SDK refuses a session without an address, or one off Google's hosts, before the token goes there.
          Effect.catchTag("SdkError", () => Effect.undefined),
          onUploadHost,
          google(call.grant.secret.accessToken),
          Effect.provideService(PlatformHttp, http),
          Effect.catch((failed) =>
            failed._tag === "NoAnswer"
              ? Effect.fail(Unavailable.make({ code: failed.noAnswer.reason ?? "noAnswer" }))
              : refused(failed, quotaBuckets.uploads, settings.dailyUploads),
          ),
        );
        const uploadId = uploadIdOf(opened?.uri);
        if (uploadId === null) return yield* Unavailable.make({ code: "uploadUrlNotAllowed" });
        yield* journal.open(call.idempotencyKey, { uploadId, byteSize: file.byteSize });

        return sessionOf(uploadId);
      });

    /** The video's status now, or none when YouTube did not answer. */
    const readVideo = (secret: Secret, videoId: string) =>
      listVideos({ id: [videoId], part: ["status"] }).pipe(
        sdk(secret.accessToken),
        Effect.map((answer) => (answer.items ?? []).find((item) => item.id === videoId)),
        Effect.map((found) => Option.getOrUndefined(Schema.decodeUnknownOption(VideoJson)(found))),
        Effect.option,
        Effect.map(Option.flatMap(Option.fromUndefinedOr)),
      );

    const liveOf = (
      video: VideoJson,
      chosen: YouTubeOptions,
      privacy: string | undefined,
    ): Live => ({
      _tag: "Live",
      platformPostId: video.id,
      permalink: watchUrl(video.id),
      // YouTube made it private although asked for more: an unaudited project's uploads are private.
      ...(privacy === "private" && (chosen.privacy ?? "public") !== "private"
        ? { keptPrivate: true }
        : {}),
    });

    /**
     * Waits a little for YouTube's processing. Only its own failure or
     * rejection refuses the post; past `processingLimit`, or without an
     * answer, the video is live, as it exists.
     */
    const processed = (secret: Secret, made: VideoJson, chosen: YouTubeOptions) =>
      Effect.gen(function* () {
        let latest = made;
        let privacy = made.status?.privacyStatus;
        let waited = Duration.zero;
        let pause = firstPoll;
        for (;;) {
          const status = latest.status ?? {};
          if (status.uploadStatus === "failed")
            return yield* MediaRefused.make({ code: status.failureReason ?? "processingFailed" });
          if (status.uploadStatus === "rejected") {
            return yield* status.rejectionReason === "length"
              ? MediaRefused.make({ code: "length" })
              : ContentRefused.make({ code: status.rejectionReason ?? "rejected" });
          }
          if (status.uploadStatus === "processed" || status.uploadStatus === "deleted")
            return liveOf(latest, chosen, privacy);
          waited = Duration.sum(waited, pause);
          if (Duration.isGreaterThan(waited, processingLimit))
            return liveOf(latest, chosen, privacy);
          yield* Effect.sleep(pause);
          pause = Duration.min(Duration.times(pause, 2), Duration.seconds(30));
          const read = yield* readVideo(secret, latest.id);
          if (Option.isNone(read)) return liveOf(latest, chosen, privacy);
          privacy = read.value.status?.privacyStatus ?? privacy;
          latest = read.value;
        }
      });

    /**
     * Sets the thumbnail the options name once the video exists: a unit of
     * the day's thumbnails, then the image, journaled so a resumed call
     * neither sends nor pays for it again. Never fails the post: a channel
     * YouTube does not allow it, an image it refuses, the day's spent or
     * the file gone leave it live with `thumbnailNotSet`.
     */
    const withThumbnail = (
      call: PublishCall,
      chosen: YouTubeOptions,
      live: Live,
      session: Option.Option<Journaled>,
    ) =>
      Effect.gen(function* () {
        if (chosen.thumbnailMediaId === undefined) return live;
        if (Option.exists(session, (found) => found.thumbnailSet)) return live;
        const thumbnailMediaId = chosen.thumbnailMediaId;
        const set = yield* Effect.gen(function* () {
          const image = yield* files.deliver({
            workspaceId: call.workspaceId,
            assetId: thumbnailMediaId,
          });
          if (
            !thumbnailTypes.has(image.contentType) ||
            image.byteSize > maxYouTubeThumbnailByteSize
          )
            return false;
          if (!(yield* spendToday(quota, quotaBuckets.thumbnails, settings.dailyThumbnails)))
            return false;
          const bytes = yield* files.bytes(image);
          // The image is the whole body (`uploadType=media`): it is smaller than one part.
          return yield* setThumbnails({
            videoId: live.platformPostId,
            media: bytes,
            mediaContentType: image.contentType,
          }).pipe(
            onUploadHost,
            google(call.grant.secret.accessToken, { timeout: Duration.minutes(2) }),
            Effect.provideService(PlatformHttp, http),
            Effect.as(true),
            Effect.catch((failed) =>
              isQuotaSpent(failed)
                ? exhaustToday(quota, quotaBuckets.thumbnails, settings.dailyThumbnails).pipe(
                    Effect.as(false),
                  )
                : Effect.succeed(false),
            ),
          );
        }).pipe(Effect.orElseSucceed(() => false));
        if (!set) return { ...live, thumbnailNotSet: true };
        yield* journal.thumbnailSet(call.idempotencyKey).pipe(Effect.ignore);

        return live;
      });

    /** The call's video, once made: processed, its thumbnail set. */
    const finished = (call: PublishCall, chosen: YouTubeOptions, video: VideoJson) =>
      Effect.gen(function* () {
        // The video exists whatever the journal says: a resume would ask the session.
        yield* journal.made(call.idempotencyKey, video.id).pipe(Effect.ignore);
        const live = yield* processed(call.grant.secret, video, chosen);
        const entry = yield* journal
          .find(call.idempotencyKey)
          .pipe(Effect.orElseSucceed(Option.none));
        return yield* withThumbnail(call, chosen, live, entry);
      });

    /**
     * The upload, from where the call's journal says: the video it made;
     * else the session it opened, asked where it stands and resumed; else
     * a new session. An expired session starts again only while its last
     * part never left. The step that makes the video exist is the last
     * part: from the moment it leaves, an upload that cannot tell is
     * `Unknown`, never sent again.
     */
    const commit = (call: PublishCall, resuming: boolean) =>
      Effect.gen(function* () {
        const chosen = optionsOf(call);
        // Scheduling refuses these: a target without them never gets here.
        if (chosen === null || chosen.title === undefined || chosen.madeForKids === undefined) {
          return yield* ContentRefused.make({ code: "optionsMissing" });
        }
        const [only, ...others] = call.media;
        if (only === undefined || others.length > 0)
          return yield* MediaRefused.make({ code: "oneVideoRequired" });
        const file = yield* files.deliver({ workspaceId: call.workspaceId, assetId: only.assetId });
        if (file.kind !== "video" || !videoTypes.has(file.contentType))
          return yield* MediaRefused.make({ code: "unsupportedType" });

        // A journal that cannot be read cannot say no byte left: a resume is unknown, a first run sends nothing.
        const read = yield* journal.find(call.idempotencyKey).pipe(Effect.result);
        if (read._tag === "Failure")
          return resuming
            ? ({ _tag: "Unknown", reason: "noResponse" } as const)
            : yield* read.failure;
        const kept = read.success;
        if (Option.isSome(kept) && kept.value.videoId !== null) {
          const live = yield* processed(call.grant.secret, { id: kept.value.videoId }, chosen);
          return yield* withThumbnail(call, chosen, live, kept);
        }
        // A journal that cannot say counts the last part as gone: never sent twice.
        const finalSent = () =>
          journal.find(call.idempotencyKey).pipe(
            Effect.map(Option.exists((found) => found.finalPartSent)),
            Effect.orElseSucceed(() => true),
          );
        const settle = (standing: Standing): Effect.Effect<Outcome | "Expired", CallRefusal> =>
          Match.value(standing).pipe(
            Match.tag("Made", (s) => finished(call, chosen, s.video)),
            Match.tag("Expired", () => Effect.succeed("Expired" as const)),
            Match.tag("TokenRefused", () =>
              // A 401 proves YouTube rejected the request before accepting bytes: propagate
              // TokenRefused so the gate renews the token and resumes the journaled session.
              Effect.fail(TokenRefused.make()),
            ),
            Match.tag("Refused", (s) =>
              refused(s.failed, quotaBuckets.uploads, settings.dailyUploads),
            ),
            Match.tag("Incomplete", "NotKnown", () =>
              finalSent().pipe(
                Effect.flatMap((sent) =>
                  sent
                    ? Effect.succeed({ _tag: "Unknown", reason: "noResponse" } as const)
                    : Effect.fail(Unavailable.make({ code: "uploadInterrupted" })),
                ),
              ),
            ),
            Match.exhaustive,
          );

        const session = Option.map(
          Option.flatMap(kept, (found) => Option.fromNullOr(found.uploadId)),
          sessionOf,
        );
        let standing: Standing;
        if (Option.isSome(session)) {
          const asked = yield* ask(call.grant.secret, session.value, file.byteSize);
          standing =
            asked._tag === "Incomplete"
              ? yield* upload(call, file, session.value, asked.next)
              : asked;
        } else {
          const opened = yield* openSession(call, chosen, file);
          standing = yield* upload(call, file, opened, 0);
        }
        const settled = yield* settle(standing);
        if (settled !== "Expired") return settled;
        if (yield* finalSent()) return { _tag: "Unknown", reason: "noResponse" } as const;
        const retrySession = yield* openSession(call, chosen, file);
        const retryStanding = yield* upload(call, file, retrySession, 0);
        const again = yield* settle(retryStanding);

        return again === "Expired" ? ({ _tag: "Unknown", reason: "noResponse" } as const) : again;
      });

    // --- The first comment ------------------------------------------------

    const clockSkew = Duration.minutes(1);

    /** A first comment under the video, as the channel (`commentThreads.insert`, 50 units). */
    const comment = (call: ReplyCall) =>
      Effect.gen(function* () {
        if (call.kind !== "comment" || call.text === null)
          return yield* ContentRefused.make({ code: "repostsUnavailable" });
        if (!canComment(call.grant.secret))
          return yield* ContentRefused.make({ code: "commentScopeMissing" });
        const channelId = call.grant.secret.account?.id ?? "";
        const made = yield* insertCommentThreads({
          part: ["snippet"],
          snippet: {
            channelId,
            videoId: call.platformPostId,
            topLevelComment: { snippet: { textOriginal: call.text } },
          },
        }).pipe(sdk(call.grant.secret.accessToken), Effect.result);
        if (made._tag === "Success") {
          const id = made.success.id ?? made.success.snippet?.topLevelComment?.id;
          return id === undefined
            ? ({ _tag: "Unknown", reason: "unreadableResponse" } as const)
            : ({
                _tag: "Live",
                platformPostId: id,
                permalink: `${watchUrl(call.platformPostId)}&lc=${encodeURIComponent(id)}`,
              } as const);
        }
        const failed = made.failure;
        if (failed._tag === "NoAnswer") {
          return failed.noAnswer.sent === "unsent"
            ? yield* Unavailable.make({ code: failed.noAnswer.reason ?? "noAnswer" })
            : ({ _tag: "Unknown", reason: "noResponse" } as const);
        }
        if (failed._tag === "Unreadable")
          return { _tag: "Unknown", reason: "unreadableResponse" } as const;
        // YouTube failed on the comment itself: it may be there.
        if (failed.status >= 500) return { _tag: "Unknown", reason: "noResponse" } as const;
        const now = yield* DateTime.now;
        return yield* refusalOf(failed, now);
      });

    /**
     * What became of a first comment never seen to end: the channel's own
     * thread with its text, made since the call began, among the newest.
     * One found is it; a listing that reached before the call and shows
     * none proves nothing was made, and it is sent; anything else is unknown.
     */
    const findComment = (call: ReplyCall) =>
      Effect.gen(function* () {
        if (call.kind !== "comment" || call.text === null)
          return yield* ContentRefused.make({ code: "repostsUnavailable" });
        const listed = yield* listCommentThreads({
          part: ["snippet"],
          videoId: call.platformPostId,
          order: "time",
          maxResults: 100,
          textFormat: "plainText",
        }).pipe(sdk(call.grant.secret.accessToken), Effect.option);
        if (Option.isNone(listed)) return { _tag: "Unknown", reason: "noResponse" } as const;
        const since = DateTime.toEpochMillis(DateTime.subtractDuration(call.startedAt, clockSkew));
        const channelId = call.grant.secret.account?.id;
        const threads = listed.value.items ?? [];
        const writtenAt = (thread: (typeof threads)[number]) =>
          Date.parse(thread.snippet?.topLevelComment?.snippet?.publishedAt ?? "");
        const text = call.text.trim();
        const matching = threads.filter((thread) => {
          const said = thread.snippet?.topLevelComment?.snippet;
          return (
            said?.authorChannelId?.value === channelId &&
            (said?.textOriginal ?? said?.textDisplay ?? "").trim() === text &&
            writtenAt(thread) >= since
          );
        });
        const [found] = matching;
        if (matching.length === 1 && found?.id !== undefined) {
          return {
            _tag: "Live",
            platformPostId: found.id,
            permalink: `${watchUrl(call.platformPostId)}&lc=${encodeURIComponent(found.id)}`,
          } as const;
        }
        const oldest = threads.at(-1);
        const whole =
          listed.value.nextPageToken === undefined ||
          (oldest !== undefined && writtenAt(oldest) < since);
        if (matching.length === 0 && whole) return yield* comment(call);

        return { _tag: "Unknown", reason: "noResponse" } as const;
      });

    const metadataFailure = (failed: Failed): CallRefusal => {
      if (failed._tag === "NoAnswer") {
        return Unavailable.make({ code: failed.noAnswer.reason ?? "noAnswer" });
      }
      if (failed._tag === "Unreadable") {
        return Unavailable.make({ code: "unreadableAnswer" });
      }
      return refusalOf(failed, nowUtc());
    };

    const updateMetadata = (call: ChangeCall & { readonly metadata: LiveMetadata }) =>
      Effect.gen(function* () {
        const listed = yield* listVideos({
          id: [call.platformPostId],
          part: ["snippet", "status"],
        }).pipe(sdk(call.grant.secret.accessToken), Effect.mapError(metadataFailure));
        const existing = (listed.items ?? []).find((item) => item.id === call.platformPostId);
        if (existing === undefined) {
          return yield* ContentRefused.make({ code: "postGone" });
        }
        const meta = call.metadata;
        const needsVideoUpdate =
          meta.title !== undefined ||
          meta.description !== undefined ||
          meta.tags !== undefined ||
          meta.categoryId !== undefined ||
          meta.defaultLanguage !== undefined ||
          meta.privacy !== undefined ||
          meta.madeForKids !== undefined ||
          meta.embeddable !== undefined;
        if (needsVideoUpdate) {
          const tags = meta.tags !== undefined ? [...meta.tags] : existing.snippet?.tags;
          const defaultLanguage =
            meta.defaultLanguage !== undefined
              ? meta.defaultLanguage
              : existing.snippet?.defaultLanguage;
          const snippet: VideoSnippet = {
            title: meta.title ?? existing.snippet?.title ?? "",
            description: meta.description ?? existing.snippet?.description ?? "",
            categoryId: meta.categoryId ?? existing.snippet?.categoryId ?? "22",
            ...(tags === undefined ? {} : { tags }),
            ...(defaultLanguage === undefined ? {} : { defaultLanguage }),
          };
          const privacyStatus =
            meta.privacy !== undefined ? meta.privacy : existing.status?.privacyStatus;
          const selfDeclaredMadeForKids =
            meta.madeForKids !== undefined
              ? meta.madeForKids
              : existing.status?.selfDeclaredMadeForKids;
          const embeddable =
            meta.embeddable !== undefined ? meta.embeddable : existing.status?.embeddable;
          const status: VideoStatus = {
            ...(privacyStatus === undefined ? {} : { privacyStatus }),
            ...(selfDeclaredMadeForKids === undefined ? {} : { selfDeclaredMadeForKids }),
            ...(embeddable === undefined ? {} : { embeddable }),
          };
          yield* updateVideos({
            part: ["snippet", "status"],
            id: call.platformPostId,
            snippet,
            status,
          }).pipe(
            sdk(call.grant.secret.accessToken),
            Effect.asVoid,
            Effect.mapError(metadataFailure),
          );
        }
        if (meta.playlistId !== undefined) {
          yield* insertPlaylistItems({
            part: ["snippet"],
            snippet: {
              playlistId: meta.playlistId,
              resourceId: { kind: "youtube#video", videoId: call.platformPostId },
            },
          }).pipe(
            sdk(call.grant.secret.accessToken),
            Effect.asVoid,
            Effect.mapError(metadataFailure),
          );
        }
      });

    const listPosts = (
      grant: Grant,
      query: { readonly limit: number; readonly cursor: string | null },
    ): Effect.Effect<ExternalPostsPage, ReadRefusal> =>
      Effect.gen(function* () {
        const channels = yield* listChannels({
          mine: true,
          part: ["contentDetails"],
        }).pipe(sdk(grant.secret.accessToken));
        const uploadsId = channels.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
        if (uploadsId === undefined) return { items: [], nextCursor: null };
        const listed = yield* listPlaylistItems({
          playlistId: uploadsId,
          part: ["snippet", "contentDetails"],
          maxResults: Math.min(Math.max(query.limit, 1), 50),
          ...(query.cursor === null ? {} : { pageToken: query.cursor }),
        }).pipe(sdk(grant.secret.accessToken));

        const items: ReadonlyArray<ExternalPost> = (listed.items ?? []).flatMap((item) => {
          const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
          if (videoId === undefined) return [];
          const published = item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt;
          return [
            {
              platformPostId: videoId,
              permalink: watchUrl(videoId),
              text: item.snippet?.title ?? "",
              publishedAt:
                published === undefined ? null : Option.getOrNull(DateTime.make(published)),
              mediaType: "video" as const,
              likes: null,
              comments: null,
              shares: null,
            },
          ];
        });
        return {
          items,
          nextCursor: listed.nextPageToken ?? null,
        };
      }).pipe(Effect.mapError((failed) => readRefusalOf(failed, nowUtc())));

    const adapter: PlatformAdapter & Looks = {
      platform: "youtube",
      // The composer's lookups: playlists, captions and video categories (`YouTubeLookup.ts`, over `youtubeLookups` below).
      lookup: yield* youtubeLookup,
      createPlaylist: (grant, input) =>
        youtubeLookups.createPlaylist(grant, input).pipe(Effect.provideService(PlatformHttp, http)),
      capabilities: { server: false, threads: false, maxMedia: 1, lookUp: true },
      signIn,
      renew,
      revoke,
      publish: (call) => commit(call, false),
      // The journal says what the call did: the video it made, the session to ask, or nothing sent yet.
      resume: (call) => commit(call, true),
      updateMetadata,
      reply: comment,
      findReply: findComment,
      listPosts,
    };

    return adapter;
  });

/**
 * YouTube's lookups for a post's options, with the channel's token, one
 * quota unit each: its playlists (`playlists.list`, `mine`, a page of
 * `limit` up to 50), and the categories a video can be filed under in a
 * region (`videoCategories.list`, only `assignable` ones, which
 * videos.insert takes), titles in the language asked.
 */
export const youtubeLookups = {
  playlists: (grant: Grant, query: { readonly limit: number; readonly cursor: string | null }) =>
    listPlaylists({
      part: ["snippet", "status"],
      mine: true,
      maxResults: Math.min(Math.max(query.limit, 1), 50),
      ...(query.cursor === null ? {} : { pageToken: query.cursor }),
    }).pipe(
      google(grant.secret.accessToken),
      Effect.mapBoth({
        onFailure: (failed) => readRefusalOf(failed, nowUtc()),
        onSuccess: (answer) => ({
          items: answer.items.flatMap((playlist) =>
            playlist.id === undefined
              ? []
              : [
                  {
                    id: playlist.id,
                    title: playlist.snippet?.title ?? "",
                    privacy: playlist.status?.privacyStatus ?? null,
                  },
                ],
          ),
          nextCursor: answer.nextPageToken ?? null,
        }),
      }),
    ),
  videoCategories: (
    grant: Grant,
    query: { readonly region: string; readonly language: string | null },
  ) =>
    listVideoCategories({
      part: ["snippet"],
      regionCode: query.region,
      ...(query.language === null ? {} : { hl: query.language }),
    }).pipe(
      google(grant.secret.accessToken),
      Effect.mapBoth({
        onFailure: (failed) => readRefusalOf(failed, nowUtc()),
        onSuccess: (answer) =>
          (answer.items ?? []).flatMap((category) =>
            category.id === undefined || category.snippet?.assignable !== true
              ? []
              : [{ id: category.id, title: category.snippet.title ?? "" }],
          ),
      }),
    ),
  captions: (grant: Grant, videoId: string) =>
    listCaptions({
      part: ["snippet"],
      videoId,
    }).pipe(
      google(grant.secret.accessToken),
      Effect.mapBoth({
        onFailure: (failed) => readRefusalOf(failed, nowUtc()),
        onSuccess: (answer) =>
          (answer.items ?? []).flatMap((caption) =>
            caption.id === undefined
              ? []
              : [
                  {
                    id: caption.id,
                    language: caption.snippet?.language ?? "",
                    name: caption.snippet?.name ?? "",
                    trackKind: caption.snippet?.trackKind ?? null,
                    status: caption.snippet?.status ?? null,
                  },
                ],
          ),
      }),
    ),
  createPlaylist: (
    grant: Grant,
    input: {
      readonly title: string;
      readonly description: string | null;
      readonly privacy: "public" | "unlisted" | "private";
    },
  ) =>
    insertPlaylists({
      part: ["snippet", "status"],
      snippet: {
        title: input.title,
        ...(input.description === null ? {} : { description: input.description }),
      },
      status: { privacyStatus: input.privacy },
    }).pipe(
      google(grant.secret.accessToken),
      Effect.mapError((failed) => readRefusalOf(failed, nowUtc())),
      Effect.flatMap((playlist) =>
        playlist.id === undefined
          ? Effect.fail(Unavailable.make({ code: "unreadableAnswer" }))
          : Effect.succeed({
              id: playlist.id,
              title: playlist.snippet?.title ?? input.title,
              privacy: playlist.status?.privacyStatus ?? input.privacy,
            }),
      ),
    ),
};
