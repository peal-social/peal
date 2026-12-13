import {
  createMediaRepost,
  createUserThreads,
  createUserThreadsPublish,
  deleteMedia,
  getContainer,
  getDebugToken,
  getMedia,
  getUser,
  getUserThreadsPublishingLimit,
  listUserReplies,
  listUserThreads,
} from "@distilled.cloud/meta-threads/meta-threads";
import type { MetaThreadsOpContext } from "@distilled.cloud/meta-threads/Protocol";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  ChangeCall,
  ExternalPost,
  ExternalPostsPage,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  ReadRefusal,
  RedirectSignIn,
  Renewed,
  ReplyCall,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { unanswered } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import {
  callRefusal,
  commitFailed,
  decoded,
  defaultPolling,
  type Failed,
  getQuery,
  IdText,
  instantOf,
  type Listed,
  Made,
  matching,
  type MetaApp,
  type MetaHosts,
  pause,
  type Polling,
  postForm,
  readRefusal,
  renewalRefusal,
  refusalOf,
  reveal,
  threads,
  TokenText,
} from "../Meta/Graph.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// Threads, through its own sign-in and the Threads API
// (`@distilled.cloud/meta-threads`), from Meta's Threads "Posts",
// "Troubleshooting", "Publishing Limits", "Get Access Tokens and
// Permissions" and "Long-Lived Access Tokens" pages (old server's
// `threads-client.ts` and `threads-authorizer.ts`, on this contract). The
// code buys a short-lived token (an hour), which buys a long-lived one (60
// days), renewed with itself: these three token calls are written over
// `PlatformHttp`, because Threads' `access_token` and `refresh_access_token`
// read the token from the query alone, and the SDK sends it as a bearer
// header (refused 452 and 100, seen on production on 2026-12-01).
// `debug_token`, with the app's own token, says what was granted.
// A post is a container (text, an image, a video, or a carousel whose
// items come first), processed, then published; a thread's next part
// answers the part before it (`reply_to_id`). The publish is noted first
// (`CallNotes`), and a container is published once at most: a lost answer
// reads its status, live when `PUBLISHED`, published again when only
// `FINISHED`, unknown otherwise.

/** Reading the account, publishing for it, and saying who may reply (`reply_control`). */
export const threadsScopes = [
  "threads_basic",
  "threads_content_publish",
  "threads_manage_replies",
] as const;

/** Reading the replies to the account's posts, for the inbox. */
export const threadsReadRepliesScope = "threads_read_replies";

/** Reading the insights, for analytics. */
export const threadsInsightsScope = "threads_manage_insights";

export interface ThreadsSettings {
  /** The app's Threads credentials (`THREADS_APP_ID`, `THREADS_APP_SECRET`). */
  readonly app: MetaApp;
  readonly hosts: MetaHosts;
  /** Whether the server reads Threads' replies, and its insights: their permissions are asked then. */
  readonly optionalScopes: ReadonlyArray<string>;
  readonly polling?: Polling;
}

const formats: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "video/mp4",
  "video/quicktime",
]);

const optionNames = ["option_a", "option_b", "option_c", "option_d"] as const;

const ShortLived = Schema.Struct({ access_token: TokenText, user_id: Schema.optional(IdText) });
const LongLived = Schema.Struct({
  access_token: TokenText,
  expires_in: Schema.optional(Schema.Finite),
});
const Debugged = Schema.Struct({
  data: Schema.Struct({ scopes: Schema.String.pipe(Schema.Array, Schema.optional) }),
});
const Profile = Schema.Struct({
  id: IdText,
  username: Schema.String,
  name: Schema.optional(Schema.String),
  threads_profile_picture_url: Schema.optional(Schema.String),
});
const Quota = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      quota_usage: Schema.optional(Schema.Finite),
      config: Schema.optional(Schema.Struct({ quota_total: Schema.optional(Schema.Finite) })),
    }),
  ),
});
const ContainerStatus = Schema.Struct({
  status: Schema.Literals(["ERROR", "EXPIRED", "FINISHED", "IN_PROGRESS", "PUBLISHED"]),
  error_message: Schema.optional(Schema.String),
});
const Posts = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      text: Schema.optional(Schema.String),
      timestamp: Schema.optional(Schema.String),
      permalink: Schema.optional(Schema.String),
      replied_to: Schema.optional(Schema.Struct({ id: Schema.String })),
    }),
  ),
});
const Permalink = Schema.Struct({ permalink: Schema.optional(Schema.String) });

const Note = Schema.fromJsonString(
  Schema.Struct({ step: Schema.Literal("publish"), containerId: Schema.String }),
);

const idText = (id: string | number) => String(id);

/** A long-lived token: renewed with itself a week before its sixty days run out. */
const lifetimeOf = (expiresIn: number | undefined, now: DateTime.Utc) => {
  const lasts =
    expiresIn === undefined || expiresIn <= 0 ? Duration.days(60) : Duration.seconds(expiresIn);
  const expiresAt = DateTime.addDuration(now, lasts);
  return {
    _tag: "Renewable" as const,
    expiresAt,
    renewAt: DateTime.subtractDuration(expiresAt, Duration.days(7)),
  };
};

// A container error's message is kept as a code only when it reads as one (`MEDIA_FETCH_FAILED`).
const errorCodeOf = (message: string | undefined) =>
  /^[A-Z][A-Z_]{2,63}$/u.exec(message?.trim() ?? "")?.[0] ?? "processingFailed";

const signInFailed = (failed: Failed): SignInRefused | Unavailable => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return SignInRefused.make({ reason: "failed" });
  const refusal = refusalOf(failed);
  return refusal._tag === "rateLimited" || refusal._tag === "unavailable"
    ? Unavailable.make({ code: null })
    : SignInRefused.make({ reason: "failed" });
};

/** What a log may say of a failed call: its kind, its status and Meta's codes. */
const failedFields = (failed: Failed) => ({
  "peal.platform": "threads",
  "peal.failed": failed._tag,
  ...(failed._tag === "Answered"
    ? {
        "http.status": failed.status,
        "meta.code": failed.code ?? "none",
        "meta.subcode": failed.subcode ?? "none",
      }
    : {}),
  ...(failed._tag === "NoAnswer" ? { "peal.sent": failed.noAnswer.sent } : {}),
});

export const threadsAdapter = (settings: ThreadsSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const polling = settings.polling ?? defaultPolling;
    const { app, hosts } = settings;

    const call = <A, E extends { readonly _tag: string }>(
      token: string,
      effect: Effect.Effect<A, E, MetaThreadsOpContext>,
      timeout?: Duration.Input,
    ) =>
      effect.pipe(
        threads(token, hosts.threadsGraph, timeout === undefined ? {} : { timeout }),
        Effect.provideService(PlatformHttp, http),
      );
    const accountOf = (secret: Secret) =>
      secret.account === undefined
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(secret.account.id);

    // --- Signing in --------------------------------------------------------

    const asked = [...new Set([...threadsScopes, ...settings.optionalScopes])];

    const signIn: RedirectSignIn = {
      _tag: "Redirect",
      start: ({ state, redirectUri }) =>
        Effect.sync(() => {
          const url = new URL("/oauth/authorize", hosts.threadsAuthorize);
          url.search = new URLSearchParams({
            client_id: app.appId,
            redirect_uri: redirectUri,
            response_type: "code",
            scope: asked.join(","),
            state,
          }).toString();
          return { url: url.href, kept: "", server: null };
        }),
      complete: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const shortLived = yield* postForm(
            new URL("/oauth/access_token", hosts.threadsGraph),
            {
              client_id: app.appId,
              client_secret: Redacted.value(app.appSecret),
              code,
              grant_type: "authorization_code",
              redirect_uri: redirectUri,
            },
            ShortLived,
          );
          const long = yield* getQuery(
            new URL("/access_token", hosts.threadsGraph),
            {
              grant_type: "th_exchange_token",
              client_secret: Redacted.value(app.appSecret),
              access_token: reveal(shortLived.access_token),
            },
            LongLived,
          );
          const token = reveal(long.access_token);
          // What the user granted, read with the app's own token; one Threads will not describe keeps what was asked.
          const granted = yield* call(
            `TH|${app.appId}|${Redacted.value(app.appSecret)}`,
            getDebugToken({ input_token: token }),
          ).pipe(
            Effect.flatMap(decoded(Debugged)),
            Effect.map(({ data }) => data.scopes ?? asked),
            Effect.orElseSucceed(() => asked),
          );
          if (!threadsScopes.slice(0, 2).every((scope) => granted.includes(scope)))
            return yield* SignInRefused.make({ reason: "denied" });
          const profile = yield* call(
            token,
            getUser({
              threads_user_id: "me",
              fields: ["id", "username", "name", "threads_profile_picture_url"],
            }),
          ).pipe(Effect.flatMap(decoded(Profile)));
          const now = yield* DateTime.now;
          const reached: Reached = {
            platformAccountId: idText(profile.id),
            handle: `@${profile.username}`,
            displayName:
              profile.name === undefined || profile.name.trim() === "" ? null : profile.name,
            avatarUrl: profile.threads_profile_picture_url ?? null,
            // `grant`: the app-scoped user Meta's deauthorize and data deletion callbacks name, kept sealed with the set.
            secret: {
              accessToken: token,
              refreshToken: null,
              account: { id: idText(profile.id), server: null },
              grant: idText(profile.id),
            },
            lifetime: lifetimeOf(long.expires_in, now),
            scopes: [...granted],
          };

          return [reached];
        }).pipe(
          (self) =>
            Effect.catchIf(
              self,
              (failure): failure is SignInRefused => failure._tag === "SignInRefused",
              (refused) => Effect.fail(refused),
              // Why, as Meta's status and codes (never its message): a refusal says no more to the member.
              (failure) =>
                Effect.logWarning("Threads refused the sign-in").pipe(
                  Effect.annotateLogs(failedFields(failure)),
                  Effect.andThen(Effect.fail(signInFailed(failure))),
                ),
            ),
          Effect.provideService(PlatformHttp, http),
        ),
    };

    /** The long-lived token renews itself; refused, it can no longer be, and the member connects again. */
    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        const renewed = yield* getQuery(
          new URL("/refresh_access_token", hosts.threadsGraph),
          { grant_type: "th_refresh_token", access_token: grant.secret.accessToken },
          LongLived,
        ).pipe(Effect.mapError(renewalRefusal), Effect.provideService(PlatformHttp, http));
        const now = yield* DateTime.now;
        const answer: Renewed = {
          secret: { ...grant.secret, accessToken: reveal(renewed.access_token) },
          lifetime: lifetimeOf(renewed.expires_in, now),
          scopes: grant.secret.scopes ?? [],
        };

        return answer;
      });

    // --- Publishing --------------------------------------------------------

    const optionsOf = (publishCall: PublishCall) =>
      publishCall.options?.platform === "threads" ? publishCall.options : undefined;

    /** What the container that publishes takes of the options; any `reply_control` needs `threads_manage_replies`. */
    const optionParams = (publishCall: PublishCall) => {
      const options = optionsOf(publishCall);
      return {
        ...(options?.replyControl !== undefined && options.replyControl !== "everyone"
          ? { reply_control: options.replyControl }
          : {}),
        ...(options?.topicTag === undefined ? {} : { topic_tag: options.topicTag }),
        ...(options?.linkAttachment !== undefined && publishCall.media.length === 0
          ? { link_attachment: options.linkAttachment }
          : {}),
      };
    };

    /** A text post's poll: its choices as `option_a` to `option_d`; Threads takes no duration. */
    const pollParams = (publishCall: PublishCall) =>
      publishCall.poll === null
        ? {}
        : {
            poll_attachment: Object.fromEntries(
              publishCall.poll.choices.flatMap((choice, index) => {
                const name = optionNames[index];
                return name === undefined ? [] : [[name, choice]];
              }),
            ),
          };

    const quotaCheck = (secret: Secret, accountId: string) =>
      call(
        secret.accessToken,
        getUserThreadsPublishingLimit({
          threads_user_id: accountId,
          fields: ["quota_usage", "config"],
        }),
      ).pipe(
        Effect.flatMap(decoded(Quota)),
        Effect.matchEffect({
          onFailure: (failed) => {
            const refusal = readRefusal(failed);
            return refusal._tag === "TokenRefused" ? Effect.fail(refusal) : Effect.void;
          },
          onSuccess: ({ data }) => {
            const usage = data[0];
            const total = usage?.config?.quota_total;
            return usage?.quota_usage !== undefined &&
              total !== undefined &&
              usage.quota_usage >= total
              ? Effect.fail(RateLimited.make({ code: "publishingLimit", retryAfterMillis: null }))
              : Effect.void;
          },
        }),
      );

    const container = (
      secret: Secret,
      accountId: string,
      params: Omit<Parameters<typeof createUserThreads>[0], "threads_user_id">,
    ) =>
      call(
        secret.accessToken,
        createUserThreads({ threads_user_id: accountId, ...params }),
        Duration.minutes(2),
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.mapBoth({
          onFailure: (failed) => callRefusal(failed, "media"),
          onSuccess: ({ id }) => idText(id),
        }),
      );

    const statusOf = (secret: Secret, containerId: string) =>
      call(
        secret.accessToken,
        getContainer({ threads_container_id: containerId, fields: ["status", "error_message"] }),
      ).pipe(Effect.flatMap(decoded(ContainerStatus)));

    const processed = (secret: Secret, containerIds: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        for (let round = 0; round < polling.times; round += 1) {
          const statuses = yield* Effect.forEach(
            containerIds,
            (id) => statusOf(secret, id).pipe(Effect.mapError(readRefusal)),
            { concurrency: 1 },
          );
          const failed = statuses.find((each) => each.status === "ERROR");
          if (failed !== undefined)
            return yield* MediaRefused.make({ code: errorCodeOf(failed.error_message) });
          if (statuses.some((each) => each.status === "EXPIRED"))
            return yield* Unavailable.make({ code: "containerExpired" });
          if (statuses.every((each) => each.status === "FINISHED" || each.status === "PUBLISHED"))
            return;
          yield* pause(polling);
        }
        return yield* Unavailable.make({ code: "processingTimeout" });
      });

    const fileOf = (publishCall: PublishCall, assetId: PublishCall["media"][number]["assetId"]) =>
      Effect.gen(function* () {
        const file = yield* files.deliver({ workspaceId: publishCall.workspaceId, assetId });
        if (!formats.has(file.contentType))
          return yield* MediaRefused.make({ code: "unsupportedType" });

        return file;
      });

    const prepared = (publishCall: PublishCall, accountId: string) =>
      Effect.gen(function* () {
        const secret = publishCall.grant.secret;
        const replyTo =
          publishCall.replyTo === null ? {} : { reply_to_id: publishCall.replyTo.parent };
        const text = publishCall.text.trim() === "" ? {} : { text: publishCall.text };
        const [first, ...others] = publishCall.media;
        if (first === undefined) {
          const id = yield* container(secret, accountId, {
            media_type: "TEXT",
            ...text,
            ...pollParams(publishCall),
            ...optionParams(publishCall),
            ...replyTo,
          });
          yield* processed(secret, [id]);
          return id;
        }
        const itemParams = (
          file: { readonly kind: string; readonly download: { readonly url: string } },
          altText: string,
        ) => ({
          ...(file.kind === "image"
            ? { media_type: "IMAGE", image_url: file.download.url }
            : { media_type: "VIDEO", video_url: file.download.url }),
          ...(altText.trim() === "" ? {} : { alt_text: altText }),
        });
        if (others.length === 0) {
          const file = yield* fileOf(publishCall, first.assetId);
          const id = yield* container(secret, accountId, {
            ...itemParams(file, first.altText),
            ...text,
            ...optionParams(publishCall),
            ...replyTo,
          });
          yield* processed(secret, [id]);
          return id;
        }
        const items: Array<string> = [];
        for (const attached of publishCall.media) {
          const file = yield* fileOf(publishCall, attached.assetId);
          const itemId = yield* container(secret, accountId, {
            ...itemParams(file, attached.altText),
            is_carousel_item: true,
          });
          items.push(itemId);
        }
        yield* processed(secret, items);
        const id = yield* container(secret, accountId, {
          media_type: "CAROUSEL",
          children: items,
          ...text,
          ...optionParams(publishCall),
          ...replyTo,
        });
        yield* processed(secret, [id]);

        return id;
      });

    /**
     * The account's latest posts by their text; for a reply (a thread's
     * later part, a reply under a post), its latest replies to `parent`
     * alone, so the same words answering another post are never taken.
     */
    const lookUp = (
      secret: Secret,
      accountId: string,
      text: string,
      startedAt: DateTime.Utc,
      parent: string | null,
    ) =>
      (parent !== null
        ? call(
            secret.accessToken,
            listUserReplies({
              threads_user_id: accountId,
              fields: ["id", "text", "timestamp", "permalink", "replied_to"],
              limit: 25,
            }),
          )
        : call(
            secret.accessToken,
            listUserThreads({
              threads_user_id: accountId,
              fields: ["id", "text", "timestamp", "permalink"],
              limit: 25,
            }),
          )
      ).pipe(
        Effect.flatMap(decoded(Posts)),
        Effect.map(({ data }) =>
          matching(
            text,
            DateTime.toEpochMillis(startedAt),
            data
              .filter((each) => parent === null || each.replied_to?.id === parent)
              .map((each): Listed => ({
                id: each.id,
                text: each.text ?? "",
                at: instantOf(each.timestamp),
                permalink: each.permalink ?? null,
              })),
          ),
        ),
        Effect.orElseSucceed(() => null),
      );

    const live = (secret: Secret, mediaId: string) =>
      call(secret.accessToken, getMedia({ threads_media_id: mediaId, fields: ["permalink"] })).pipe(
        Effect.flatMap(decoded(Permalink)),
        Effect.map(({ permalink }): Outcome => ({
          _tag: "Live",
          platformPostId: mediaId,
          permalink: permalink ?? null,
        })),
        Effect.orElseSucceed((): Outcome => ({
          _tag: "Live",
          platformPostId: mediaId,
          permalink: null,
        })),
      );

    const publishContainer = (secret: Secret, accountId: string, containerId: string) =>
      call(
        secret.accessToken,
        createUserThreadsPublish({ threads_user_id: accountId, creation_id: containerId }),
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.matchEffect({
          onFailure: commitFailed,
          onSuccess: ({ id }) => live(secret, idText(id)),
        }),
      );

    /** What a container whose publish may have gone says (see `InstagramAdapter.ts`'s `settle`). */
    const settle = (
      secret: Secret,
      accountId: string,
      containerId: string,
      found: () => Effect.Effect<Listed | null>,
    ) =>
      Effect.gen(function* () {
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        const status = yield* statusOf(secret, containerId).pipe(Effect.option);
        if (status._tag === "None") return unknown;
        if (status.value.status === "PUBLISHED") {
          // Published, but only a post the lookup found is named: a container's id is no post's.
          const listed = yield* found();
          return listed === null
            ? unknown
            : ({
                _tag: "Live",
                platformPostId: listed.id,
                permalink: listed.permalink,
              } satisfies Outcome);
        }
        if (status.value.status === "FINISHED")
          return yield* publishContainer(secret, accountId, containerId);

        return unknown;
      });

    const publishOnce = (
      secret: Secret,
      accountId: string,
      key: string,
      containerId: string,
      found: () => Effect.Effect<Listed | null>,
    ) =>
      Effect.gen(function* () {
        const encodedNote = yield* Schema.encodeEffect(Note)({
          step: "publish",
          containerId,
        }).pipe(Effect.orDie);
        yield* notes.note(key, encodedNote);
        const outcome = yield* publishContainer(secret, accountId, containerId);

        return outcome._tag === "Unknown" && outcome.reason === "noResponse"
          ? yield* settle(secret, accountId, containerId, found)
          : outcome;
      });

    const publish = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const secret = publishCall.grant.secret;
        const accountId = yield* accountOf(secret);
        yield* quotaCheck(secret, accountId);
        const containerId = yield* prepared(publishCall, accountId);
        return yield* publishOnce(secret, accountId, publishCall.idempotencyKey, containerId, () =>
          lookUp(
            secret,
            accountId,
            publishCall.text,
            publishCall.startedAt,
            publishCall.replyTo?.parent ?? null,
          ),
        );
      });

    const resume = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const secret = publishCall.grant.secret;
        const accountId = yield* accountOf(secret);
        const kept = yield* notes.read(publishCall.idempotencyKey);
        if (Option.isNone(kept)) return yield* publish(publishCall);
        const note = Schema.decodeOption(Note)(kept.value);
        if (Option.isNone(note)) return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        return yield* settle(secret, accountId, note.value.containerId, () =>
          lookUp(
            secret,
            accountId,
            publishCall.text,
            publishCall.startedAt,
            publishCall.replyTo?.parent ?? null,
          ),
        );
      });

    const remove = (changeCall: ChangeCall) =>
      call(
        changeCall.grant.secret.accessToken,
        deleteMedia({ threads_media_id: changeCall.platformPostId }),
      ).pipe(
        Effect.as({ alreadyGone: false }),
        Effect.catch((failed) =>
          failed._tag === "Answered" && refusalOf(failed)._tag === "gone"
            ? Effect.succeed({ alreadyGone: true })
            : // A delete whose answer was lost is made again (a post gone says so): unavailable, never a defect.
              Effect.fail(callRefusal(failed)),
        ),
      );

    /** The account's reply under its own post (a container answering it), or its repost. */
    const reply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const secret = replyCall.grant.secret;
        const accountId = yield* accountOf(secret);
        if (replyCall.kind === "repost") {
          yield* notes.note(replyCall.idempotencyKey, "repost");
          return yield* call(
            secret.accessToken,
            createMediaRepost({ threads_media_id: replyCall.platformPostId }),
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
        }
        const text = replyCall.text ?? "";
        const containerId = yield* container(secret, accountId, {
          media_type: "TEXT",
          text,
          reply_to_id: replyCall.platformPostId,
        });
        yield* processed(secret, [containerId]);
        return yield* publishOnce(secret, accountId, replyCall.idempotencyKey, containerId, () =>
          lookUp(secret, accountId, text, replyCall.startedAt, replyCall.platformPostId),
        );
      });

    /** What became of a reply never seen to end: its container's status, else its text among the account's replies. */
    const findReply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        const secret = replyCall.grant.secret;
        const accountId = yield* accountOf(secret);
        const kept = yield* notes.read(replyCall.idempotencyKey);
        if (Option.isNone(kept)) return yield* reply(replyCall);
        const note = Schema.decodeOption(Note)(kept.value);
        if (replyCall.kind === "repost" || Option.isNone(note))
          return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        return yield* settle(secret, accountId, note.value.containerId, () =>
          lookUp(
            secret,
            accountId,
            replyCall.text ?? "",
            replyCall.startedAt,
            replyCall.platformPostId,
          ),
        );
      });

    const ExternalThreadsPage = Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          text: Schema.optional(Schema.String),
          timestamp: Schema.optional(Schema.String),
          permalink: Schema.optional(Schema.String),
          media_type: Schema.optional(Schema.String),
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
        const accountId = yield* accountOf(grant.secret);
        const listed = yield* call(
          grant.secret.accessToken,
          listUserThreads({
            threads_user_id: accountId,
            fields: ["id", "text", "timestamp", "permalink", "media_type"],
            limit: Math.min(Math.max(query.limit, 1), 100),
            ...(query.cursor === null ? {} : { after: query.cursor }),
          }),
        ).pipe(Effect.flatMap(decoded(ExternalThreadsPage)), Effect.mapError(readRefusal));

        const mediaTypeOf = (raw: string | undefined): ExternalPost["mediaType"] => {
          if (raw === "CAROUSEL_ALBUM") return "carousel";
          if (raw === "VIDEO") return "video";
          if (raw === "IMAGE") return "image";
          if (raw === "TEXT_POST") return "text";
          return "unknown";
        };
        const items: ReadonlyArray<ExternalPost> = listed.data.map((thread) => ({
          platformPostId: thread.id,
          permalink: thread.permalink ?? null,
          text: thread.text ?? "",
          publishedAt:
            thread.timestamp === undefined
              ? null
              : Option.getOrNull(DateTime.make(thread.timestamp)),
          mediaType: mediaTypeOf(thread.media_type),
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
      platform: "threads",
      capabilities: { server: false, threads: true, maxMedia: 20, lookUp: true },
      signIn,
      renew,
      publish: (publishCall) =>
        publish(publishCall).pipe(Effect.provideService(PlatformHttp, http)),
      resume: (publishCall) => resume(publishCall).pipe(Effect.provideService(PlatformHttp, http)),
      remove,
      reply,
      findReply,
      listPosts,
    };
    return adapter;
  });
