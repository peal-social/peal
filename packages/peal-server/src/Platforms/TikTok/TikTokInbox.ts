import {
  check,
  Credentials,
  DEFAULT_API_BASE_URL,
} from "@distilled.cloud/tiktok-business/Credentials";
import { Retry } from "@distilled.cloud/tiktok-business/Retry";
import {
  type BusinessComment,
  type BusinessCommentReply,
  createBusinessComment,
  createBusinessCommentReply,
  deleteBusinessComment,
  hideBusinessComment,
  likeBusinessComment,
  listBusinessCommentReplies,
  listBusinessComments,
} from "@distilled.cloud/tiktok-business/tiktok-business";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Participant } from "peal-domain-inbox/Conversation/ConversationStore";
import type { InboundAttachment } from "peal-domain-inbox/Conversation/RichPayload";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type MessageCalls,
  type MessagesRead,
  type ReadComment,
  type ReadConversation,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs, json } from "../Exchange.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { noAnswerOf, withSdk } from "../SdkHttp.ts";
import { tiktokSettings } from "./TikTokSettings.ts";

// TikTok Business Account comments adapter over `@distilled.cloud/tiktok-business`
// (`/open_api/v1.3/business/comment/*`): reads comments and nested replies,
// posts top-level comments and replies (with lost-answer lookup so replies are
// never doubled), likes/unlikes, hides/unhides, and deletes via the typed SDK.
// Comment pinning (`/business/comment/pin/`) was deprecated by TikTok in 2023
// and is omitted from `@distilled.cloud/tiktok-business`; `pinComment` retains
// a minimal `PlatformHttp` fallback so existing callers keep working where
// supported.

export interface TikTokInboxSettings {
  /** Base URL for the TikTok Business API v1.3 (`https://business-api.tiktok.com/open_api/v1.3`). */
  readonly apiBaseUrl: string;
}

const maxPages = 20;
const pageSize = 30;
const clockSlackMillis = 60_000;

const PinEnvelope = Schema.Struct({
  code: Schema.Finite,
});
const decodePinEnvelope = bodyAs(PinEnvelope);

// TikTok Business Messaging API v1.3 (`/open_api/v1.3/business/message/*`):
// Kept as typed `PlatformHttp` calls until live TikTok Business Messaging approval
// produces verified wire responses for an upstream `@distilled.cloud/tiktok-business` PR.
const TikTokConversationItem = Schema.Struct({
  conversation_id: Schema.String,
  participant_id: Schema.optionalKey(Schema.String),
  participant_username: Schema.optionalKey(Schema.String),
  participant_display_name: Schema.optionalKey(Schema.String),
  updated_time: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
});

const TikTokConversationListEnvelope = Schema.Struct({
  code: Schema.Finite,
  data: Schema.optionalKey(
    Schema.Struct({
      conversations: TikTokConversationItem.pipe(Schema.Array, Schema.optionalKey),
      cursor: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
      has_more: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
const decodeTikTokConversationList = bodyAs(TikTokConversationListEnvelope);

const TikTokDmItem = Schema.Struct({
  message_id: Schema.String,
  conversation_id: Schema.optionalKey(Schema.String),
  sender_id: Schema.optionalKey(Schema.String),
  sender_type: Schema.optionalKey(Schema.String),
  message_type: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.Struct({ body: Schema.String })),
  image: Schema.optionalKey(
    Schema.Struct({
      media_id: Schema.optionalKey(Schema.String),
      url: Schema.optionalKey(Schema.String),
    }),
  ),
  create_time: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
});

const TikTokDmListEnvelope = Schema.Struct({
  code: Schema.Finite,
  data: Schema.optionalKey(
    Schema.Struct({
      messages: TikTokDmItem.pipe(Schema.Array, Schema.optionalKey),
      cursor: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
      has_more: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
const decodeTikTokDmList = bodyAs(TikTokDmListEnvelope);

const TikTokDmSendEnvelope = Schema.Struct({
  code: Schema.Finite,
  data: Schema.optionalKey(
    Schema.Struct({
      message_id: Schema.optionalKey(Schema.String),
    }),
  ),
});
const decodeTikTokDmSend = bodyAs(TikTokDmSendEnvelope);

const TikTokDmMediaUploadEnvelope = Schema.Struct({
  code: Schema.Finite,
  data: Schema.optionalKey(
    Schema.Struct({
      media_id: Schema.optionalKey(Schema.String),
    }),
  ),
});
const decodeTikTokDmMediaUpload = bodyAs(TikTokDmMediaUploadEnvelope);

const dmWindowClosedCodes: ReadonlySet<number> = new Set([40301, 40302, 40303, 40304]);
const dmUngrantedCodes: ReadonlySet<number> = new Set([40103, 40300, 40002]);

const classifyEnvelopeStatus = (
  answer: PlatformAnswer,
  code: number | undefined,
): SdkFailure | null => {
  if (answer.status === 401 || (code !== undefined && authCodes.has(code))) {
    return { _tag: "Unauthorized" };
  }
  if (answer.status === 403 || (code !== undefined && dmUngrantedCodes.has(code))) {
    return { _tag: "Forbidden" };
  }
  if (answer.status === 429 || (code !== undefined && rateLimitCodes.has(code))) {
    return { _tag: "TooManyRequests" };
  }
  if (answer.status === 404) return { _tag: "NotFound" };
  if (answer.status >= 500 || (code !== undefined && serverErrorCodes.has(code))) {
    return { _tag: "ServerError" };
  }
  if (code === undefined) return { _tag: "Unreadable" };
  if (okCodes.has(code)) return null;
  return { _tag: "BusinessError", code };
};

const parseInstant = (raw: string | number | undefined): DateTime.Utc | null => {
  if (raw === undefined) return null;
  if (Predicate.isNumber(raw)) {
    if (!Number.isFinite(raw)) return null;
    const ms = raw < 100_000_000_000 ? raw * 1000 : raw;
    return DateTime.makeUnsafe(ms);
  }
  const asNum = Number(raw);
  if (raw.trim() !== "" && Number.isFinite(asNum)) {
    const ms = asNum < 100_000_000_000 ? asNum * 1000 : asNum;
    return DateTime.makeUnsafe(ms);
  }
  return Option.getOrNull(DateTime.make(raw));
};

type SdkFailure =
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  | { readonly _tag: "Unauthorized" }
  | { readonly _tag: "TooManyRequests" }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "Forbidden" }
  | { readonly _tag: "ServerError" }
  | { readonly _tag: "BusinessError"; readonly code: number }
  | { readonly _tag: "Unreadable" };

const okCodes: ReadonlySet<number> = new Set([0, 20001]);
const authCodes: ReadonlySet<number> = new Set([40102, 40104, 40105]);
const rateLimitCodes: ReadonlySet<number> = new Set([40016, 40100, 40132, 40133]);
const serverErrorCodes: ReadonlySet<number> = new Set([50000, 50002, 51305, 60001]);

const isGoneCode = (code: number): boolean => code === 40400 || code === 40404 || code === 40007;

/** Classifies a `@distilled.cloud/tiktok-business` error without retaining raw messages. */
const classifyError = (cause: unknown): SdkFailure => {
  const noAnswer = noAnswerOf(cause);
  if (noAnswer !== undefined) return { _tag: "NoAnswer", noAnswer };
  if (!Predicate.isObjectOrArray(cause) || !Predicate.hasProperty(cause, "_tag")) {
    return { _tag: "Unreadable" };
  }
  const tag = String(cause._tag);
  return Match.value(tag).pipe(
    Match.withReturnType<SdkFailure>(),
    Match.when("Unauthorized", () => ({ _tag: "Unauthorized" })),
    Match.when("TooManyRequests", () => ({ _tag: "TooManyRequests" })),
    Match.when("NotFound", () => ({ _tag: "NotFound" })),
    Match.when("Forbidden", () => ({ _tag: "Forbidden" })),
    Match.whenOr(
      "InternalServerError",
      "BadGateway",
      "ServiceUnavailable",
      "GatewayTimeout",
      () => ({
        _tag: "ServerError",
      }),
    ),
    Match.whenOr("TiktokBusinessParseError", "AnswerParseError", () => ({ _tag: "Unreadable" })),
    Match.when("TiktokBusinessError", () => {
      const code =
        Predicate.hasProperty(cause, "code") && Predicate.isNumber(cause.code) ? cause.code : 0;
      return { _tag: "BusinessError", code };
    }),
    Match.orElse(() => ({ _tag: "BusinessError", code: 0 })),
  );
};

/** Parses the JSON envelope of the legacy `/business/comment/pin/` fallback without retaining raw messages. */
const unwrapPinAnswer = (answer: PlatformAnswer): Effect.Effect<void, SdkFailure> => {
  if (answer.status === 401) return Effect.fail({ _tag: "Unauthorized" });
  if (answer.status === 403) return Effect.fail({ _tag: "Forbidden" });
  if (answer.status === 404) return Effect.fail({ _tag: "NotFound" });
  if (answer.status === 429) return Effect.fail({ _tag: "TooManyRequests" });
  if (answer.status >= 500) return Effect.fail({ _tag: "ServerError" });

  const envelope = decodePinEnvelope(answer);
  if (Option.isNone(envelope)) {
    return answer.status >= 200 && answer.status < 300
      ? Effect.fail({ _tag: "Unreadable" })
      : Effect.fail({ _tag: "BusinessError", code: 0 });
  }
  const { code } = envelope.value;
  if (okCodes.has(code)) return Effect.void;
  if (authCodes.has(code)) return Effect.fail({ _tag: "Unauthorized" });
  if (rateLimitCodes.has(code)) return Effect.fail({ _tag: "TooManyRequests" });
  if (serverErrorCodes.has(code)) return Effect.fail({ _tag: "ServerError" });
  return Effect.fail({ _tag: "BusinessError", code });
};

const refusedOf = (failed: SdkFailure, goneOnNotFound = false): InboxRefused =>
  Match.value(failed).pipe(
    Match.withReturnType<InboxRefused>(),
    Match.tag("ServerError", "NoAnswer", "Unreadable", () =>
      InboxRefused.make({ reason: "platformUnavailable" }),
    ),
    Match.tagsExhaustive({
      Unauthorized: () => InboxRefused.make({ reason: "reconnectNeeded" }),
      TooManyRequests: () => InboxRefused.make({ reason: "rateLimited" }),
      NotFound: () => InboxRefused.make({ reason: goneOnNotFound ? "commentGone" : "refused" }),
      BusinessError: (err) =>
        InboxRefused.make({
          reason: isGoneCode(err.code) && goneOnNotFound ? "commentGone" : "refused",
        }),
      Forbidden: () => InboxRefused.make({ reason: "refused" }),
    }),
  );

const sendFailed = (failed: SdkFailure): Effect.Effect<Sending, InboxRefused> => {
  if (failed._tag === "NoAnswer") {
    return failed.noAnswer.sent === "unsent"
      ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
      : Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  if (failed._tag === "ServerError" || failed._tag === "Unreadable") {
    return Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  return Effect.fail(refusedOf(failed, true));
};

const readFailed = (failed: SdkFailure): Effect.Effect<CommentsRead, InboxRefused> => {
  if (failed._tag === "Unauthorized") {
    return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
  }
  if (failed._tag === "NotFound" || (failed._tag === "BusinessError" && isGoneCode(failed.code))) {
    return Effect.succeed({ _tag: "Missing" });
  }
  return Effect.succeed({ _tag: "PutOff", until: null });
};

const formatHandle = (raw: string | undefined): string => {
  if (raw === undefined || raw === "") return "";
  return raw.startsWith("@") ? raw : `@${raw}`;
};

const mapComment = (
  businessId: string,
  videoId: string,
  raw: BusinessComment | BusinessCommentReply,
  fallbackParentId: string | null,
): ReadComment | null => {
  if (raw.comment_id === undefined) return null;
  const writtenAt = parseInstant(raw.create_time);
  if (writtenAt === null) return null;
  const commentId = String(raw.comment_id);
  const parentStr =
    raw.parent_comment_id !== undefined && raw.parent_comment_id !== null
      ? String(raw.parent_comment_id)
      : null;
  const rawParent =
    parentStr !== null &&
    parentStr !== "" &&
    parentStr !== "0" &&
    parentStr !== videoId &&
    parentStr !== commentId
      ? parentStr
      : fallbackParentId;
  const userId =
    raw.user_id !== undefined && raw.user_id !== ""
      ? String(raw.user_id)
      : (raw.unique_identifier ?? "");
  const handle = formatHandle(raw.username);
  const fromSocialAccount =
    raw.owner === true || (businessId !== "" && userId !== "" && userId === businessId);
  return {
    platformCommentId: commentId,
    parentId: rawParent,
    author:
      userId === "" && handle === "" && raw.display_name === undefined
        ? null
        : {
            platformId: userId,
            handle,
            displayName: raw.display_name ?? null,
          },
    fromSocialAccount,
    text: raw.text ?? "",
    permalink: null,
    writtenAt,
  };
};

const matchSent = (
  items: ReadonlyArray<ReadComment>,
  text: string,
  startedAt: DateTime.Utc,
): Sending => {
  const earliest = DateTime.toEpochMillis(startedAt) - clockSlackMillis;
  const hits = items.filter(
    (item) =>
      item.fromSocialAccount &&
      item.text.trim() === text.trim() &&
      DateTime.toEpochMillis(item.writtenAt) >= earliest,
  );
  if (hits.length === 1 && hits[0] !== undefined) {
    return { _tag: "Sent", platformReplyId: hits[0].platformCommentId, permalink: null };
  }
  return { _tag: "Unconfirmed", reason: "noResponse" };
};

/**
 * TikTok Business Account comments adapter over `@distilled.cloud/tiktok-business`.
 * Supports reading comments & nested replies, top-level comments & replies,
 * liking/unliking comments, hiding/unhiding, deleting, and a legacy pin fallback.
 */
export const tiktokInbox = (settings: TikTokInboxSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const baseUrl = settings.apiBaseUrl.replace(/\/+$/u, "");

    const businessIdOf = (secret: Secret) => secret.account?.id ?? "";

    const run = <A, E, R>(secret: Secret, call: Effect.Effect<A, E, R>) =>
      check({
        accessToken: Redacted.make(secret.accessToken),
        apiBaseUrl: baseUrl,
      }).pipe(
        Effect.mapError((): SdkFailure => ({ _tag: "Unreadable" })),
        Effect.flatMap((checked) =>
          call.pipe(
            withSdk({ credentials: Credentials, retry: Retry }, checked),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError(classifyError),
          ),
        ),
      );

    const fetchReplies = Effect.fn(function* (
      secret: Secret,
      businessId: string,
      videoId: string,
      parentCommentId: string,
    ) {
      const collected: Array<ReadComment> = [];
      let cursor: number | undefined;
      for (let page = 0; page < maxPages; page += 1) {
        const res = yield* run(
          secret,
          listBusinessCommentReplies({
            business_id: businessId,
            video_id: videoId,
            comment_id: parentCommentId,
            status: "ALL",
            max_count: pageSize,
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        const data = res.data;
        if (data === undefined || data === null) return { replies: collected, complete: false };
        for (const raw of data.comments ?? []) {
          const mapped = mapComment(businessId, videoId, raw, parentCommentId);
          if (mapped !== null) collected.push(mapped);
        }
        if (data.has_more !== true || data.cursor === undefined) {
          return { replies: collected, complete: true };
        }
        cursor = data.cursor;
      }

      return { replies: collected, complete: false };
    });

    const readComments = ({
      secret,
      platformPostId,
    }: {
      readonly secret: Secret;
      readonly platformPostId: string;
    }): Effect.Effect<CommentsRead, InboxRefused> => {
      const businessId = businessIdOf(secret);
      if (businessId === "") return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      return Effect.gen(function* () {
        const collected: Array<ReadComment> = [];
        const seenIds = new Set<string>();
        const pushUnique = (item: ReadComment) => {
          if (seenIds.has(item.platformCommentId)) return;
          seenIds.add(item.platformCommentId);
          collected.push(item);
        };
        let cursor: number | undefined;
        let complete = true;
        for (let page = 0; page < maxPages; page += 1) {
          const res = yield* run(
            secret,
            listBusinessComments({
              business_id: businessId,
              video_id: platformPostId,
              include_replies: true,
              status: "ALL",
              max_count: pageSize,
              ...(cursor === undefined ? {} : { cursor }),
            }),
          );
          const data = res.data;
          if (data === undefined || data === null) {
            complete = false;
            break;
          }
          for (const raw of data.comments ?? []) {
            if (raw.comment_id === undefined) continue;
            const topId = String(raw.comment_id);
            const top = mapComment(businessId, platformPostId, raw, null);
            if (top !== null) pushUnique(top);
            const inlineReplies = raw.reply_list ?? [];
            for (const rawReply of inlineReplies) {
              const mapped = mapComment(businessId, platformPostId, rawReply, topId);
              if (mapped !== null) pushUnique(mapped);
            }
            if ((raw.replies ?? 0) > inlineReplies.length) {
              const extra = yield* fetchReplies(secret, businessId, platformPostId, topId);
              for (const reply of extra.replies) pushUnique(reply);
              if (!extra.complete) complete = false;
            }
          }
          if (data.has_more !== true || data.cursor === undefined) {
            break;
          }
          cursor = data.cursor;
          if (page === maxPages - 1) complete = false;
        }

        return {
          _tag: "Read",
          complete,
          comments: collected,
          refreshBy: null,
        } satisfies CommentsRead;
      }).pipe(Effect.catch(readFailed));
    };

    const reply = ({
      secret,
      platformCommentId,
      platformPostId,
      text,
    }: {
      readonly secret: Secret;
      readonly platformCommentId: string;
      readonly platformPostId?: string;
      readonly text: string;
    }): Effect.Effect<Sending, InboxRefused> => {
      const businessId = businessIdOf(secret);
      if (businessId === "") return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      if (platformPostId === undefined || platformPostId === "") {
        return Effect.fail(InboxRefused.make({ reason: "commentGone" }));
      }
      return run(
        secret,
        createBusinessCommentReply({
          business_id: businessId,
          video_id: platformPostId,
          comment_id: platformCommentId,
          text,
        }),
      ).pipe(
        Effect.map((res): Sending => {
          const id = res.data?.comment_id;
          return id !== undefined && id !== ""
            ? { _tag: "Sent", platformReplyId: id, permalink: null }
            : { _tag: "Unconfirmed", reason: "noResponse" };
        }),
        Effect.catch(sendFailed),
      );
    };

    const findReply = ({
      secret,
      platformCommentId,
      platformPostId,
      text,
      startedAt,
    }: {
      readonly secret: Secret;
      readonly platformCommentId: string;
      readonly platformPostId?: string;
      readonly text: string;
      readonly startedAt: DateTime.Utc;
    }): Effect.Effect<Sending, InboxRefused> => {
      const businessId = businessIdOf(secret);
      if (businessId === "" || platformPostId === undefined || platformPostId === "") {
        return Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      }
      return fetchReplies(secret, businessId, platformPostId, platformCommentId).pipe(
        Effect.map(({ replies }) => matchSent(replies, text, startedAt)),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "noResponse" })),
      );
    };

    const comment = ({
      secret,
      platformPostId,
      text,
    }: {
      readonly secret: Secret;
      readonly platformPostId: string;
      readonly text: string;
    }): Effect.Effect<Sending, InboxRefused> => {
      const businessId = businessIdOf(secret);
      if (businessId === "") return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      return run(
        secret,
        createBusinessComment({
          business_id: businessId,
          video_id: platformPostId,
          text,
        }),
      ).pipe(
        Effect.map((res): Sending => {
          const id = res.data?.comment_id;
          return id !== undefined && id !== ""
            ? { _tag: "Sent", platformReplyId: id, permalink: null }
            : { _tag: "Unconfirmed", reason: "noResponse" };
        }),
        Effect.catch(sendFailed),
      );
    };

    const findComment = ({
      secret,
      platformPostId,
      text,
      startedAt,
    }: {
      readonly secret: Secret;
      readonly platformPostId: string;
      readonly text: string;
      readonly startedAt: DateTime.Utc;
    }): Effect.Effect<Sending, InboxRefused> =>
      readComments({ secret, platformPostId }).pipe(
        Effect.map((read): Sending =>
          read._tag === "Read"
            ? matchSent(
                read.comments.filter((item) => item.parentId === null),
                text,
                startedAt,
              )
            : { _tag: "Unconfirmed", reason: "noResponse" },
        ),
        Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "noResponse" })),
      );

    const dmSendFailed = (failed: SdkFailure): Effect.Effect<Sending, InboxRefused> => {
      if (failed._tag === "NoAnswer") {
        return failed.noAnswer.sent === "unsent"
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      }
      if (failed._tag === "ServerError" || failed._tag === "Unreadable") {
        return Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
      }
      if (failed._tag === "Unauthorized") {
        return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
      }
      if (failed._tag === "TooManyRequests") {
        return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
      }
      if (failed._tag === "NotFound") {
        return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
      }
      if (failed._tag === "BusinessError") {
        if (dmWindowClosedCodes.has(failed.code)) {
          return Effect.fail(InboxRefused.make({ reason: "windowClosed" }));
        }
        if (isGoneCode(failed.code)) {
          return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
        }
      }
      return Effect.fail(InboxRefused.make({ reason: "refused" }));
    };

    const tiktokGet = (
      secret: Secret,
      path: string,
      query: Readonly<Record<string, string>>,
    ): Effect.Effect<PlatformAnswer, SdkFailure> => {
      const url = new URL(`${baseUrl}${path}`);
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
      return http
        .send({
          url,
          method: "GET",
          headers: { "access-token": secret.accessToken },
          body: null,
        })
        .pipe(Effect.mapError((noAnswer): SdkFailure => ({ _tag: "NoAnswer", noAnswer })));
    };

    const tiktokPost = <T>(
      secret: Secret,
      path: string,
      payload: T,
    ): Effect.Effect<PlatformAnswer, SdkFailure> => {
      const sent = json(payload);
      return http
        .send({
          url: new URL(`${baseUrl}${path}`),
          method: "POST",
          headers: { ...sent.headers, "access-token": secret.accessToken },
          body: sent.body,
        })
        .pipe(Effect.mapError((noAnswer): SdkFailure => ({ _tag: "NoAnswer", noAnswer })));
    };

    const messages: MessageCalls = {
      read: ({ secret }) =>
        Effect.gen(function* () {
          const businessId = businessIdOf(secret);
          if (businessId === "") {
            return yield* InboxRefused.make({ reason: "reconnectNeeded" });
          }
          const convAnswer = yield* tiktokGet(secret, "/business/message/conversation/list/", {
            business_id: businessId,
            limit: "50",
          }).pipe(Effect.result);
          if (convAnswer._tag === "Failure") {
            return { _tag: "PutOff", until: null } satisfies MessagesRead;
          }
          const decodedConvs = decodeTikTokConversationList(convAnswer.success);
          const convFailure = classifyEnvelopeStatus(
            convAnswer.success,
            Option.isSome(decodedConvs) ? decodedConvs.value.code : undefined,
          );
          if (convFailure !== null) {
            if (convFailure._tag === "Unauthorized") {
              return yield* InboxRefused.make({ reason: "reconnectNeeded" });
            }
            if (convFailure._tag === "Forbidden") {
              return { _tag: "Ungranted" } satisfies MessagesRead;
            }
            return { _tag: "PutOff", until: null } satisfies MessagesRead;
          }
          const convList = Option.isSome(decodedConvs)
            ? (decodedConvs.value.data?.conversations ?? [])
            : [];
          const conversations: Array<ReadConversation> = [];
          for (const conv of convList) {
            const msgAnswer = yield* tiktokGet(secret, "/business/message/list/", {
              business_id: businessId,
              conversation_id: conv.conversation_id,
              limit: "50",
            }).pipe(Effect.result);
            if (msgAnswer._tag === "Failure") continue;
            const decodedMsgs = decodeTikTokDmList(msgAnswer.success);
            const msgFailure = classifyEnvelopeStatus(
              msgAnswer.success,
              Option.isSome(decodedMsgs) ? decodedMsgs.value.code : undefined,
            );
            if (msgFailure !== null || Option.isNone(decodedMsgs)) continue;
            const items: Array<ReadConversation["messages"][number]> = [];
            for (const m of decodedMsgs.value.data?.messages ?? []) {
              const sentAt = parseInstant(m.create_time);
              if (sentAt === null) continue;
              const fromSocialAccount =
                m.sender_type === "BUSINESS" ||
                (m.sender_id !== undefined && m.sender_id === businessId);
              const attachments: Array<InboundAttachment> =
                m.image !== undefined
                  ? [
                      {
                        index: 0,
                        type: "image",
                        platformAttachmentId: m.image.media_id ?? null,
                        url: m.image.url ?? null,
                        mimeType: null,
                        filename: null,
                        size: null,
                      },
                    ]
                  : [];
              items.push({
                platformMessageId: m.message_id,
                fromSocialAccount,
                senderId: m.sender_id ?? null,
                text: m.text?.body ?? "",
                sentAt,
                files: attachments.length,
                ...(attachments.length > 0 ? { attachments } : {}),
              });
            }
            const participantId = conv.participant_id ?? conv.conversation_id;
            const participants: Array<Participant> = [
              {
                platformId: participantId,
                handle: formatHandle(conv.participant_username),
                displayName: conv.participant_display_name ?? null,
              },
            ];
            conversations.push({
              platformConversationId: conv.conversation_id,
              participants,
              request: false,
              revision:
                conv.updated_time !== undefined
                  ? String(conv.updated_time)
                  : (items[0]?.platformMessageId ?? null),
              complete: false,
              messages: items,
              deleted: [],
            });
          }

          return {
            _tag: "Read",
            listedWhole: Option.isSome(decodedConvs) && decodedConvs.value.data?.has_more !== true,
            conversations,
          } satisfies MessagesRead;
        }),
      send: ({ secret, platformConversationId, text, attachments }) =>
        Effect.gen(function* () {
          const businessId = businessIdOf(secret);
          if (businessId === "") {
            return yield* InboxRefused.make({ reason: "reconnectNeeded" });
          }
          const first = attachments?.[0];
          if (first !== undefined && first.type !== "image") {
            return yield* InboxRefused.make({ reason: "refused" });
          }
          let imageMediaId: string | undefined;
          if (first !== undefined) {
            const uploadAnswer = yield* tiktokPost(secret, "/business/message/media/upload/", {
              business_id: businessId,
              media_type: "IMAGE",
              media_url: first.url,
            }).pipe(Effect.mapError((failed) => refusedOf(failed, false)));
            const decodedUpload = decodeTikTokDmMediaUpload(uploadAnswer);
            const uploadFailure = classifyEnvelopeStatus(
              uploadAnswer,
              Option.isSome(decodedUpload) ? decodedUpload.value.code : undefined,
            );
            if (uploadFailure !== null) {
              return yield* dmSendFailed(uploadFailure);
            }
            imageMediaId = Option.isSome(decodedUpload)
              ? decodedUpload.value.data?.media_id
              : undefined;
            if (imageMediaId === undefined || imageMediaId === "") {
              return yield* InboxRefused.make({ reason: "platformUnavailable" });
            }
          }
          const payload =
            imageMediaId !== undefined
              ? {
                  business_id: businessId,
                  conversation_id: platformConversationId,
                  message_type: "IMAGE",
                  image: { media_id: imageMediaId },
                }
              : {
                  business_id: businessId,
                  conversation_id: platformConversationId,
                  message_type: "TEXT",
                  text: { body: text },
                };
          return yield* tiktokPost(secret, "/business/message/send/", payload).pipe(
            Effect.flatMap((answer): Effect.Effect<Sending, SdkFailure> => {
              const decoded = decodeTikTokDmSend(answer);
              const failure = classifyEnvelopeStatus(
                answer,
                Option.isSome(decoded) ? decoded.value.code : undefined,
              );
              if (failure !== null) return Effect.fail(failure);
              const messageId = Option.isSome(decoded) ? decoded.value.data?.message_id : undefined;
              return Effect.succeed<Sending>(
                messageId === undefined || messageId === ""
                  ? { _tag: "Unconfirmed", reason: "noResponse" }
                  : { _tag: "Sent", platformReplyId: messageId, permalink: null },
              );
            }),
            Effect.catch(dmSendFailed),
          );
        }),
      find: ({ secret, platformConversationId, text, startedAt }) =>
        Effect.gen(function* () {
          const unconfirmed: Sending = { _tag: "Unconfirmed", reason: "noResponse" };
          const businessId = businessIdOf(secret);
          if (businessId === "") return unconfirmed;
          const answer = yield* tiktokGet(secret, "/business/message/list/", {
            business_id: businessId,
            conversation_id: platformConversationId,
            limit: "20",
          }).pipe(Effect.result);
          if (answer._tag === "Failure") return unconfirmed;
          const decoded = decodeTikTokDmList(answer.success);
          const failure = classifyEnvelopeStatus(
            answer.success,
            Option.isSome(decoded) ? decoded.value.code : undefined,
          );
          if (failure !== null) {
            if (failure._tag === "Unauthorized") {
              return yield* InboxRefused.make({ reason: "reconnectNeeded" });
            }
            return unconfirmed;
          }

          if (Option.isNone(decoded)) return unconfirmed;
          const sinceMs = DateTime.toEpochMillis(startedAt) - clockSlackMillis;
          const normalized = text.trim();
          const matches = (decoded.value.data?.messages ?? []).filter((m) => {
            const fromSelf =
              m.sender_type === "BUSINESS" ||
              (m.sender_id !== undefined && m.sender_id === businessId);
            if (!fromSelf) return false;
            const sentAt = parseInstant(m.create_time);
            if (sentAt === null || DateTime.toEpochMillis(sentAt) < sinceMs) return false;
            return (m.text?.body ?? "").trim() === normalized;
          });
          const [only, ...others] = matches;
          if (only === undefined || others.length > 0) return unconfirmed;
          return {
            _tag: "Sent",
            platformReplyId: only.message_id,
            permalink: null,
          } satisfies Sending;
        }),
    };

    const adapter = {
      comments: {
        read: readComments,
        reply,
        findReply,
        comment,
        findComment,
      },
      messages,
      moderate: ({ secret, platformCommentId, platformPostId, action }) => {
        const businessId = businessIdOf(secret);
        if (businessId === "") return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
        if (action === "delete") {
          return run(
            secret,
            deleteBusinessComment({
              business_id: businessId,
              comment_id: platformCommentId,
            }),
          ).pipe(
            Effect.asVoid,
            Effect.catch((failed) =>
              failed._tag === "NotFound" ||
              (failed._tag === "BusinessError" && isGoneCode(failed.code))
                ? Effect.void
                : Effect.fail(refusedOf(failed, false)),
            ),
          );
        }
        if (action === "hide" || action === "unhide") {
          if (platformPostId === undefined || platformPostId === "") {
            return Effect.fail(InboxRefused.make({ reason: "commentGone" }));
          }
          return run(
            secret,
            hideBusinessComment({
              business_id: businessId,
              video_id: platformPostId,
              comment_id: platformCommentId,
              action: action === "hide" ? "HIDE" : "UNHIDE",
            }),
          ).pipe(
            Effect.asVoid,
            Effect.mapError((failed) => refusedOf(failed, true)),
          );
        }
        return Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }));
      },
      likeComment: ({ secret, platformCommentId, action }) => {
        const businessId = businessIdOf(secret);
        if (businessId === "") return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
        return run(
          secret,
          likeBusinessComment({
            business_id: businessId,
            comment_id: platformCommentId,
            action: action === "like" ? "LIKE" : "UNLIKE",
          }),
        ).pipe(
          Effect.asVoid,
          Effect.catch((failed) =>
            action === "unlike" &&
            (failed._tag === "NotFound" ||
              (failed._tag === "BusinessError" && isGoneCode(failed.code)))
              ? Effect.void
              : Effect.fail(refusedOf(failed, true)),
          ),
        );
      },
      // Legacy fallback: TikTok deprecated `/business/comment/pin/` in 2023 and
      // `@distilled.cloud/tiktok-business` (#2207) intentionally omits it.
      pinComment: ({ secret, platformCommentId, platformPostId, action }) => {
        const businessId = businessIdOf(secret);
        if (businessId === "") return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
        if (platformPostId === undefined || platformPostId === "") {
          return Effect.fail(InboxRefused.make({ reason: "commentGone" }));
        }
        const sent = json({
          business_id: businessId,
          video_id: platformPostId,
          comment_id: platformCommentId,
          action: action === "pin" ? "PIN" : "UNPIN",
        });
        return http
          .send({
            url: new URL(`${baseUrl}/business/comment/pin/`),
            method: "POST",
            headers: {
              ...sent.headers,
              "access-token": secret.accessToken,
            },
            body: sent.body,
          })
          .pipe(
            Effect.mapError((noAnswer): SdkFailure => ({ _tag: "NoAnswer", noAnswer })),
            Effect.flatMap(unwrapPinAnswer),
            Effect.mapError((failed) => refusedOf(failed, true)),
          );
      },
    } satisfies InboxAdapter;

    return adapter;
  });

/** Reads `TIKTOK_BUSINESS_API_BASE_URL` (default `https://business-api.tiktok.com/open_api/v1.3`) when TikTok is configured. */
export const tiktokInboxSettings: Effect.Effect<TikTokInboxSettings | null, Config.ConfigError> =
  Effect.gen(function* () {
    const base = yield* tiktokSettings;
    if (base === null) return null;
    const configuredBaseUrl = yield* Config.option(Config.String("TIKTOK_BUSINESS_API_BASE_URL"));
    const raw = Option.filter(configuredBaseUrl, (value) => value.trim() !== "");
    const apiBaseUrl = Option.getOrElse(raw, () => DEFAULT_API_BASE_URL).trim();
    const parsed = URL.parse(apiBaseUrl);
    if (parsed === null || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
      return yield* Effect.die(new Error("TIKTOK_BUSINESS_API_BASE_URL is not an http(s) URL"));
    }

    return { apiBaseUrl };
  });

/** The inbox registry's entry: TikTok Business's adapter where the operator registered a TikTok app. */
export const tiktokInboxEntry = Effect.gen(function* () {
  const settings = yield* tiktokInboxSettings;

  return settings === null ? {} : { tiktok: yield* tiktokInbox(settings) };
}).pipe(Effect.orDie);
