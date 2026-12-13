import {
  createPageFeed,
  createPagePhotos,
  createPagePhotoStories,
  createPageVideoReels,
  createPageVideos,
  createPageVideoStories,
  createPostComments,
  deletePagePost,
  listPagePublishedPosts,
  listPageStories,
  listPostComments,
  updatePagePost,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  CallRefusal,
  ChangeCall,
  ExternalPost,
  ExternalPostsPage,
  File,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  ReadRefusal,
  ReplyCall,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { facebookLogin, type Page, pictureOf } from "../Meta/FacebookLogin.ts";
import {
  addProof,
  type As,
  callRefusal,
  commitFailed,
  decoded,
  defaultPolling,
  exchange,
  type Failed,
  graph,
  graphVersion,
  IdText,
  instantOf,
  type Listed,
  Made,
  matching,
  type MetaApp,
  type MetaHosts,
  pause,
  type Polling,
  readRefusal,
  refusalOf,
  Succeeded,
  versioned,
} from "../Meta/Graph.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// Facebook Pages, through Facebook Login on Meta's main app, from the Pages
// API's "Posts" page, the Page Feed, Photos and Videos references, the
// "Reels Publishing API" and the "Page Stories API" (old server's
// `publishing/infrastructure/platforms/meta/facebook-*.ts`, on this
// contract). A feed post is text on `/feed`, one photo on `/photos`, a
// video on `/videos` (Facebook fetches it from its signed address), or
// several photos uploaded unpublished then attached to one `/feed` post. A
// reel or a video story is started, uploaded to Meta's upload host (which
// fetches the file), and finished; a photo story attaches an unpublished
// photo. Facebook keeps no idempotency key: before the request that makes
// a post visible, the adapter notes it (`CallNotes`), so `resume` knows
// whether that request may have gone. Without the note it never left, and
// the post is made anew; with it, a feed post is looked for among the
// Page's posts since the call began, by its text, a reel or a story by
// what the note names, and `Unknown` when nothing tells.

/** The permissions posting on a Page needs. */
export const facebookScopes = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
] as const;

/** Reading a Page's comments, and answering and hiding them. */
export const facebookCommentScopes = [
  "pages_read_user_content",
  "pages_manage_engagement",
] as const;

/** Reading and answering the Page's messages, and following their events. */
export const facebookMessageScopes = ["pages_messaging", "pages_manage_metadata"] as const;

/** What the adapter needs to know of the server it runs in. */
export interface FacebookSettings {
  readonly app: MetaApp;
  readonly hosts: MetaHosts;
  /** The inbox's permissions, asked as optional where the server reads the Page's comments or messages. */
  readonly optionalScopes: ReadonlyArray<string>;
  /** The webhook fields a Page is subscribed to at connect: Messenger's where the server reads its messages. */
  readonly subscribedFields?: ReadonlyArray<string>;
  /** How long a video's upload and publishing are waited for, inside one call. */
  readonly polling?: Polling;
}

// Facebook takes these images (JPEG, BMP, PNG, GIF, TIFF on the Photos
// reference) and videos; the platform rules refuse others before.
const formats: ReadonlySet<string> = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
  "video/mp4",
  "video/quicktime",
]);

/** A Page's post's address, from its id. */
const permalinkOf = (postId: string) => `https://www.facebook.com/${encodeURIComponent(postId)}`;

const Photo = Schema.Struct({ id: IdText, post_id: Schema.optional(IdText) });
const Started = Schema.Struct({ video_id: IdText });
const Finished = Schema.Struct({ success: Schema.Boolean, post_id: Schema.optional(IdText) });
const Published = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      message: Schema.optional(Schema.String),
      created_time: Schema.optional(Schema.String),
      permalink_url: Schema.optional(Schema.String),
    }),
  ),
});
const Comments = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      message: Schema.optional(Schema.String),
      created_time: Schema.optional(Schema.String),
      from: Schema.optional(Schema.Struct({ id: Schema.String })),
    }),
  ),
});
const Stories = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({ post_id: Schema.optional(IdText), media_id: Schema.optional(IdText) }),
  ),
});
const Phase = Schema.Struct({ status: Schema.optional(Schema.String) });
const VideoStatus = Schema.Struct({
  status: Schema.optional(
    Schema.Struct({
      video_status: Schema.optional(Schema.String),
      uploading_phase: Schema.optional(Phase),
      processing_phase: Schema.optional(
        Schema.Struct({
          status: Schema.optional(Schema.String),
          error: Schema.optional(Schema.Unknown),
        }),
      ),
      publishing_phase: Schema.optional(Phase),
    }),
  ),
});
type VideoStatus = typeof VideoStatus.Type;

const idText = (id: string | number) => String(id);

// A phase done, in either spelling Meta's pages use.
const isDone = (status: string | undefined) => status === "complete" || status === "completed";

const processingFailed = (found: VideoStatus) => {
  const status = found.status;
  const processing = status?.processing_phase;
  return (
    status?.video_status === "error" ||
    processing?.status === "error" ||
    (processing?.error !== undefined && processing.error !== null)
  );
};

/** What a call notes before its visible request: the format, and the video or photo that request publishes. */
const Note = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ step: Schema.Literal("feed") }),
    Schema.Struct({
      step: Schema.Literal("finish"),
      videoId: Schema.String,
      format: Schema.Literals(["reel", "story"]),
    }),
    Schema.Struct({ step: Schema.Literal("photoStory"), photoId: Schema.String }),
  ]),
);
type Note = typeof Note.Type;

export const facebookAdapter = (settings: FacebookSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const polling = settings.polling ?? defaultPolling;
    const { app, hosts } = settings;

    const asPage = (secret: Secret): As => ({
      token: secret.accessToken,
      origin: hosts.facebookGraph,
      proofOf: app,
    });
    const pageOf = (secret: Secret) =>
      secret.account === undefined
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(secret.account.id);

    /** One SDK call as the Page. */
    const call = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, MetaBusinessOpContext>,
      timeout?: Duration.Input,
    ) =>
      effect.pipe(
        graph(asPage(secret), timeout === undefined ? {} : { timeout }),
        Effect.provideService(PlatformHttp, http),
      );

    const noted = (key: string, note: Note) =>
      Schema.encodeEffect(Note)(note).pipe(
        Effect.orDie,
        Effect.flatMap((text) => notes.note(key, text)),
      );

    const fileOf = (publishCall: PublishCall, index: number) =>
      Effect.gen(function* () {
        const attached = publishCall.media[index];
        if (attached === undefined) return yield* MediaRefused.make({ code: "mediaUnavailable" });
        const file = yield* files.deliver({
          workspaceId: publishCall.workspaceId,
          assetId: attached.assetId,
        });
        if (!formats.has(file.contentType))
          return yield* MediaRefused.make({ code: "unsupportedType" });

        return { file, altText: attached.altText };
      });

    const optionsOf = (publishCall: PublishCall) =>
      publishCall.options?.platform === "facebook" ? publishCall.options : undefined;

    const liveAs = (postId: string): Outcome => ({
      _tag: "Live",
      platformPostId: postId,
      permalink: permalinkOf(postId),
    });

    /** A photo uploaded unpublished: shown nowhere, deleted by Facebook after a day unless a post attaches it. */
    const unpublishedPhoto = (secret: Secret, pageId: string, file: File, altText: string) =>
      call(
        secret,
        createPagePhotos({
          page_id: pageId,
          url: file.download.url,
          published: false,
          ...(altText.trim() === "" ? {} : { alt_text_custom: altText }),
        }),
        Duration.minutes(2),
      ).pipe(
        Effect.flatMap(decoded(Photo)),
        Effect.mapBoth({
          onFailure: (failed) => callRefusal(failed, "media"),
          onSuccess: ({ id }) => idText(id),
        }),
      );

    /** The request that makes a post visible, noted first: lost, it may be live. */
    const commit = <A>(
      key: string,
      note: Note,
      request: Effect.Effect<A, Failed>,
      liveOf: (answer: A) => Effect.Effect<Outcome, CallRefusal>,
    ) =>
      Effect.gen(function* () {
        yield* noted(key, note);
        return yield* request.pipe(
          Effect.matchEffect({ onFailure: commitFailed, onSuccess: liveOf }),
        );
      });

    const feed = (publishCall: PublishCall, pageId: string) =>
      Effect.gen(function* () {
        const { grant, text, media, idempotencyKey } = publishCall;
        const secret = grant.secret;
        const message = text.trim() === "" ? {} : { message: text };
        if (media.length === 0) {
          return yield* commit(
            idempotencyKey,
            { step: "feed" },
            call(secret, createPageFeed({ page_id: pageId, ...message })).pipe(
              Effect.flatMap(decoded(Made)),
            ),
            ({ id }) => Effect.succeed(liveAs(idText(id))),
          );
        }
        if (media.length === 1) {
          const { file, altText } = yield* fileOf(publishCall, 0);
          if (file.kind === "video") {
            const title = optionsOf(publishCall)?.videoTitle;
            return yield* commit(
              idempotencyKey,
              { step: "feed" },
              call(
                secret,
                createPageVideos({
                  page_id: pageId,
                  file_url: file.download.url,
                  ...(text.trim() === "" ? {} : { description: text }),
                  ...(title === undefined ? {} : { title }),
                }),
                Duration.minutes(5),
              ).pipe(Effect.flatMap(decoded(Made))),
              ({ id }) => Effect.succeed(liveAs(idText(id))),
            );
          }
          return yield* commit(
            idempotencyKey,
            { step: "feed" },
            call(
              secret,
              createPagePhotos({
                page_id: pageId,
                url: file.download.url,
                ...(altText.trim() === "" ? {} : { alt_text_custom: altText }),
                ...(text.trim() === "" ? {} : { caption: text }),
              }),
              Duration.minutes(2),
            ).pipe(Effect.flatMap(decoded(Photo))),
            ({ id, post_id }) => Effect.succeed(liveAs(idText(post_id ?? id))),
          );
        }
        // Several photos: each uploaded unpublished (made again harmlessly), then one post attaches them.
        const photos: Array<string> = [];
        for (let index = 0; index < media.length; index += 1) {
          const { file, altText } = yield* fileOf(publishCall, index);
          if (file.kind === "video") return yield* ContentRefused.make({ code: "mixedMedia" });
          const photoId = yield* unpublishedPhoto(secret, pageId, file, altText);
          photos.push(photoId);
        }
        return yield* commit(
          idempotencyKey,
          { step: "feed" },
          call(
            secret,
            createPageFeed({
              page_id: pageId,
              ...message,
              attached_media: photos.map((photo) => ({ media_fbid: photo })),
            }),
          ).pipe(Effect.flatMap(decoded(Made))),
          ({ id }) => Effect.succeed(liveAs(idText(id))),
        );
      });

    /** A video's status, by its id: not in `meta-business`, read over `PlatformHttp` with the Page's token and proof. */
    const videoStatus = (secret: Secret, videoId: string) => {
      const url = versioned(hosts.facebookGraph, graphVersion, `/${encodeURIComponent(videoId)}`);
      url.searchParams.set("fields", "status");
      return addProof(url, secret.accessToken, app).pipe(
        Effect.andThen(
          exchange(
            { url, method: "GET", headers: { authorization: `Bearer ${secret.accessToken}` } },
            VideoStatus,
          ),
        ),
        Effect.provideService(PlatformHttp, http),
      );
    };

    /** Uploads a reel's or a video story's file: Meta's upload host fetches it from its signed address. */
    const upload = (secret: Secret, videoId: string, file: File) =>
      exchange(
        {
          url: new URL(
            `/video-upload/${graphVersion}/${encodeURIComponent(videoId)}`,
            hosts.facebookUpload,
          ),
          method: "POST",
          headers: { authorization: `OAuth ${secret.accessToken}`, file_url: file.download.url },
        },
        Succeeded,
        Duration.minutes(2),
      ).pipe(
        Effect.provideService(PlatformHttp, http),
        Effect.mapError((failed) => callRefusal(failed, "media")),
      );

    /** Waits until the upload is fetched: refused, expired (a later call starts again), or done. */
    const uploaded = (secret: Secret, videoId: string) =>
      Effect.gen(function* () {
        for (let round = 0; round < polling.times; round += 1) {
          const found = yield* videoStatus(secret, videoId).pipe(Effect.mapError(readRefusal));
          const status = found.status;
          if (status?.video_status === "upload_failed")
            return yield* MediaRefused.make({ code: "uploadFailed" });
          if (processingFailed(found))
            return yield* MediaRefused.make({ code: "processingFailed" });
          if (status?.video_status === "expired")
            return yield* Unavailable.make({ code: "uploadExpired" });
          const phase = status?.uploading_phase?.status;
          if (
            phase === undefined
              ? status?.video_status === "upload_complete" || status?.video_status === "ready"
              : isDone(phase)
          )
            return;
          yield* pause(polling);
        }
        // Nothing visible was sent: a later call starts again.
        return yield* Unavailable.make({ code: "uploadTimeout" });
      });

    /** After a finish Meta took: live once its publishing is done, refused when processing failed, else not known yet. */
    const publishedVideo = (
      secret: Secret,
      videoId: string,
      postId: string,
      format: "reel" | "story",
    ) =>
      Effect.gen(function* () {
        for (let round = 0; round < polling.times; round += 1) {
          const found = yield* videoStatus(secret, videoId).pipe(Effect.option);
          if (found._tag === "Some") {
            if (processingFailed(found.value))
              return yield* MediaRefused.make({ code: "processingFailed" });
            if (isDone(found.value.status?.publishing_phase?.status)) {
              const outcome: Outcome = {
                _tag: "Live",
                platformPostId: postId,
                permalink:
                  format === "reel"
                    ? `https://www.facebook.com/reel/${encodeURIComponent(videoId)}`
                    : null,
              };
              return outcome;
            }
          }
          yield* pause(polling);
        }

        const still: Outcome = { _tag: "Unknown", reason: "stillProcessing" };
        return still;
      });

    const videoFormat = (
      publishCall: PublishCall,
      pageId: string,
      format: "reel" | "story",
      file: File,
    ) =>
      Effect.gen(function* () {
        const secret = publishCall.grant.secret;
        const start = format === "reel" ? createPageVideoReels : createPageVideoStories;
        const started = yield* call(secret, start({ page_id: pageId, upload_phase: "start" })).pipe(
          Effect.flatMap(decoded(Started)),
          Effect.mapError((failed) => callRefusal(failed, "media")),
        );
        const videoId = idText(started.video_id);
        yield* upload(secret, videoId, file);
        yield* uploaded(secret, videoId);
        const title = optionsOf(publishCall)?.videoTitle;
        return yield* commit(
          publishCall.idempotencyKey,
          { step: "finish", videoId, format },
          call(
            secret,
            start({
              page_id: pageId,
              upload_phase: "finish",
              video_id: videoId,
              ...(format === "reel"
                ? {
                    video_state: "PUBLISHED",
                    ...(publishCall.text.trim() === "" ? {} : { description: publishCall.text }),
                    ...(title === undefined ? {} : { title }),
                  }
                : {}),
            }),
          ).pipe(Effect.flatMap(decoded(Finished))),
          (finished) =>
            finished.success
              ? publishedVideo(secret, videoId, idText(finished.post_id ?? videoId), format)
              : Effect.fail(ContentRefused.make({ code: "finishRefused" })),
        );
      });

    const reelOrStory = (publishCall: PublishCall, pageId: string, format: "reel" | "story") =>
      Effect.gen(function* () {
        if (publishCall.media.length !== 1)
          return yield* ContentRefused.make({ code: "oneFileRequired" });
        const { file } = yield* fileOf(publishCall, 0);
        if (format === "reel" && file.kind !== "video")
          return yield* MediaRefused.make({ code: "videoRequired" });
        if (file.kind === "video") return yield* videoFormat(publishCall, pageId, format, file);
        // A photo story: "A photo or video uploaded for a story can not have been used in a previously published post".
        const photoId = yield* unpublishedPhoto(publishCall.grant.secret, pageId, file, "");
        return yield* commit(
          publishCall.idempotencyKey,
          { step: "photoStory", photoId },
          call(
            publishCall.grant.secret,
            createPagePhotoStories({ page_id: pageId, photo_id: photoId }),
          ).pipe(Effect.flatMap(decoded(Finished))),
          (finished) =>
            finished.success && finished.post_id !== undefined
              ? Effect.succeed<Outcome>({
                  _tag: "Live",
                  platformPostId: idText(finished.post_id),
                  permalink: null,
                })
              : Effect.succeed<Outcome>({ _tag: "Unknown", reason: "unreadableResponse" }),
        );
      });

    const publish = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const pageId = yield* pageOf(publishCall.grant.secret);

        const format = optionsOf(publishCall)?.format ?? "feed";
        return format === "feed"
          ? yield* feed(publishCall, pageId)
          : yield* reelOrStory(publishCall, pageId, format);
      });

    /** The Page's posts since the call began, by its text: Facebook keeps no key that would tell. */
    const lookUpFeed = (publishCall: PublishCall, pageId: string) =>
      call(
        publishCall.grant.secret,
        listPagePublishedPosts({
          page_id: pageId,
          fields: ["id", "message", "created_time", "permalink_url"],
          limit: 25,
        }),
      ).pipe(
        Effect.flatMap(decoded(Published)),
        Effect.map(({ data }): Outcome => {
          const listed: Array<Listed> = data.map((each) => ({
            id: each.id,
            text: each.message ?? "",
            at: instantOf(each.created_time),
            permalink: each.permalink_url ?? permalinkOf(each.id),
          }));
          const found = matching(
            publishCall.text,
            DateTime.toEpochMillis(publishCall.startedAt),
            listed,
          );
          return found === null
            ? { _tag: "Unknown", reason: "noResponse" }
            : { _tag: "Live", platformPostId: found.id, permalink: found.permalink };
        }),
        Effect.orElseSucceed((): Outcome => ({ _tag: "Unknown", reason: "noResponse" })),
      );

    /**
     * What became of a call never seen to end, by its note: none, and the
     * visible request never left, so the post is made anew; a feed post
     * looked for by its text; a reel or a video story by its video's
     * publishing; a photo story among the Page's stories by its photo.
     */
    const resume = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const pageId = yield* pageOf(publishCall.grant.secret);
        const kept = yield* notes.read(publishCall.idempotencyKey);
        if (kept._tag === "None") return yield* publish(publishCall);
        const note = Schema.decodeOption(Note)(kept.value);
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        if (note._tag === "None") return unknown;
        const step = note.value;
        if (step.step === "feed") return yield* lookUpFeed(publishCall, pageId);
        if (step.step === "finish") {
          const found = yield* videoStatus(publishCall.grant.secret, step.videoId).pipe(
            Effect.option,
          );
          if (found._tag === "Some" && isDone(found.value.status?.publishing_phase?.status)) {
            const outcome: Outcome = {
              _tag: "Live",
              platformPostId: step.videoId,
              permalink:
                step.format === "reel"
                  ? `https://www.facebook.com/reel/${encodeURIComponent(step.videoId)}`
                  : null,
            };
            return outcome;
          }
          return unknown;
        }
        const stories = yield* call(
          publishCall.grant.secret,
          listPageStories({ page_id: pageId, fields: ["post_id", "media_id"] }),
        ).pipe(Effect.flatMap(decoded(Stories)), Effect.option);

        if (stories._tag === "None") return unknown;
        const story = stories.value.data.find(
          (each) => each.media_id !== undefined && idText(each.media_id) === step.photoId,
        );
        return story?.post_id === undefined
          ? unknown
          : ({
              _tag: "Live",
              platformPostId: idText(story.post_id),
              permalink: null,
            } satisfies Outcome);
      });

    /** A change call's failure: lost, it is the caller's to try again; gone, done. */
    const changeFailed = (failed: Failed) =>
      failed._tag === "NoAnswer" && failed.noAnswer.sent === "lost"
        ? Effect.die(failed.noAnswer)
        : Effect.fail(callRefusal(failed));

    const remove = (changeCall: ChangeCall) =>
      call(
        changeCall.grant.secret,
        deletePagePost({ page_post_id: changeCall.platformPostId }),
      ).pipe(
        Effect.as({ alreadyGone: false }),
        Effect.catch((failed) =>
          failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
            ? Effect.succeed({ alreadyGone: true })
            : changeFailed(failed),
        ),
      );

    const edit = (changeCall: ChangeCall & { readonly text: string }) =>
      call(
        changeCall.grant.secret,
        updatePagePost({ page_post_id: changeCall.platformPostId, message: changeCall.text }),
      ).pipe(Effect.asVoid, Effect.catch(changeFailed));

    const reply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        if (replyCall.kind === "repost")
          return yield* ContentRefused.make({ code: "repostNotSupported" });
        yield* noted(replyCall.idempotencyKey, { step: "feed" });
        return yield* call(
          replyCall.grant.secret,
          createPostComments({ post_id: replyCall.platformPostId, message: replyCall.text ?? "" }),
        ).pipe(
          Effect.flatMap(decoded(Made)),
          Effect.matchEffect({
            onFailure: commitFailed,
            onSuccess: ({ id }) =>
              Effect.succeed<Outcome>({
                _tag: "Live",
                platformPostId: idText(id),
                permalink: null,
              }),
          }),
        );
      });

    /** The Page's own comment under its post, since the call began, by its text: never sent blindly. */
    const findReply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        if (replyCall.kind === "repost")
          return yield* ContentRefused.make({ code: "repostNotSupported" });
        const kept = yield* notes.read(replyCall.idempotencyKey);
        if (kept._tag === "None") return yield* reply(replyCall);
        const pageId = yield* pageOf(replyCall.grant.secret);
        return yield* call(
          replyCall.grant.secret,
          listPostComments({
            post_id: replyCall.platformPostId,
            fields: ["id", "message", "created_time", "from"],
            filter: "toplevel",
            order: "reverse_chronological",
            limit: 50,
          }),
        ).pipe(
          Effect.flatMap(decoded(Comments)),
          Effect.map(({ data }): Outcome => {
            const own = data
              .filter((each) => each.from?.id === pageId)
              .map((each): Listed => ({
                id: each.id,
                text: each.message ?? "",
                at: instantOf(each.created_time),
                permalink: null,
              }));
            const found = matching(
              replyCall.text ?? "",
              DateTime.toEpochMillis(replyCall.startedAt),
              own,
            );
            return found === null
              ? { _tag: "Unknown", reason: "noResponse" }
              : { _tag: "Live", platformPostId: found.id, permalink: null };
          }),
          Effect.orElseSucceed((): Outcome => ({ _tag: "Unknown", reason: "noResponse" })),
        );
      });

    const signIn = facebookLogin(http, app, hosts, {
      scopes: facebookScopes,
      optionalScopes: settings.optionalScopes,
      server: null,
      ...(settings.subscribedFields === undefined
        ? {}
        : { subscribedFields: settings.subscribedFields }),
      accountsOf: (page: Page) =>
        // Posting needs CREATE_CONTENT; a Page listed without tasks is taken as it comes.
        page.tasks === undefined || page.tasks.includes("CREATE_CONTENT")
          ? [
              {
                platformAccountId: page.id,
                handle:
                  page.username === undefined || page.username.trim() === ""
                    ? page.name
                    : `@${page.username}`,
                displayName: page.name,
                avatarUrl: pictureOf(page),
              },
            ]
          : [],
    });

    const ExternalPagePosts = Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          message: Schema.optional(Schema.String),
          created_time: Schema.optional(Schema.String),
          permalink_url: Schema.optional(Schema.String),
        }),
      ),
      paging: Schema.optional(
        Schema.Struct({
          cursors: Schema.optional(Schema.Struct({ after: Schema.optional(Schema.String) })),
          next: Schema.optional(Schema.String),
        }),
      ),
    });

    const listPosts = (
      grant: Grant,
      query: { readonly limit: number; readonly cursor: string | null },
    ): Effect.Effect<ExternalPostsPage, ReadRefusal> =>
      Effect.gen(function* () {
        const pageId = yield* pageOf(grant.secret);
        const listed = yield* call(
          grant.secret,
          listPagePublishedPosts({
            page_id: pageId,
            fields: ["id", "message", "created_time", "permalink_url"],
            limit: Math.min(Math.max(query.limit, 1), 100),
            ...(query.cursor === null ? {} : { after: query.cursor }),
          }),
        ).pipe(Effect.flatMap(decoded(ExternalPagePosts)), Effect.mapError(readRefusal));

        const items: ReadonlyArray<ExternalPost> = listed.data.map((post) => ({
          platformPostId: post.id,
          permalink: post.permalink_url ?? permalinkOf(post.id),
          text: post.message ?? "",
          publishedAt:
            post.created_time === undefined
              ? null
              : Option.getOrNull(DateTime.make(post.created_time)),
          mediaType: "unknown",
          likes: null,
          comments: null,
          shares: null,
        }));
        return {
          items,
          nextCursor:
            listed.paging?.next === undefined ? null : (listed.paging.cursors?.after ?? null),
        };
      });

    const adapter: PlatformAdapter = {
      platform: "facebook",
      capabilities: { server: false, threads: false, maxMedia: 10, lookUp: true },
      signIn,
      publish: (publishCall) =>
        publish(publishCall).pipe(Effect.provideService(PlatformHttp, http)),
      resume: (publishCall) => resume(publishCall).pipe(Effect.provideService(PlatformHttp, http)),
      remove,
      edit,
      reply,
      findReply,
      listPosts,
    };
    return adapter;
  });

/** What every Facebook call for a grant needs, for the inbox and analytics: the Page's id and its call. */
export const pageIdOf = (grant: Grant) => grant.secret.account?.id ?? null;
