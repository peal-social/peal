import type * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Announcements } from "peal-domain-inbox/Announcements";
import { MatchIndex, type MessageTriggerKind } from "peal-domain-inbox/Automation/MatchIndex";
import { ContactStore } from "peal-domain-inbox/Contact/ContactStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import type {
  InboundAttachment,
  MessageAttachmentType,
} from "peal-domain-inbox/Conversation/RichPayload";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { MentionId } from "peal-domain-inbox/Mention/Mention.id";
import { MentionStore } from "peal-domain-inbox/Mention/MentionStore";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import * as Hashes from "../Hashes.ts";
import { telegramWebhookSecret } from "../Platforms/Telegram/TelegramInbox.ts";
import { AccountDirectory } from "./AccountDirectory.ts";
import { attachExternalThread } from "./ExternalThreads.ts";
import { InboxSettings } from "./InboxSettings.ts";

/** The path Meta posts its events to, one per app (`:app`, which secret signed them). */
export const metaEventsPath = "/api/platform-events/meta/:app";

/** The path TikTok posts its real-time comment webhook events to. */
export const tiktokEventsPath = "/api/platform-events/tiktok";

/** The path WhatsApp Business Cloud API posts its webhook events to. */
export const whatsappEventsPath = "/api/platform-events/whatsapp";

/** The path Telegram bots post webhook updates to (`:accountId` identifies the connected Peal social account). */
export const telegramEventsPath = "/api/platform-events/telegram/:accountId";

/** Slack Events API endpoint (`POST /api/platform-events/slack`, signed via `X-Slack-Signature`). */
export const slackEventsPath = "/api/platform-events/slack";

const MetaId = Schema.Union([Schema.String, Schema.Finite]);

/**
 * What Peal reads of Meta's events: IDs and structural trigger kinds ONLY —
 * never message text, comment text, usernames, or PII.
 *
 * Supported Meta webhook surfaces:
 * - `entry[].messaging[]`: DMs (`mid`, `is_deleted`), Instagram Story replies
 *   (`message.reply_to.story`), and Instagram Story mentions
 *   (`message.attachments[].type === "story_mention"`).
 * - `entry[].changes[]`: Instagram `comments` (`value.media.id`),
 *   `live_comments` (`value.media.id`), `mentions` (`value.media_id`), and
 *   Facebook Page `feed` comments (`value.item === "comment"`, `value.post_id`).
 *
 * Every webhook triggers an authenticated Graph API read (nudging messages or
 * refreshing/attaching the comment thread) rather than trusting webhook bodies.
 */
const MetaMessagingEvent = Schema.Struct({
  sender: Schema.optionalKey(Schema.Struct({ id: MetaId })),
  recipient: Schema.optionalKey(Schema.Struct({ id: MetaId })),
  timestamp: Schema.optionalKey(Schema.Unknown),
  message: Schema.optionalKey(
    Schema.Struct({
      mid: Schema.String,
      is_deleted: Schema.optionalKey(Schema.Boolean),
      reply_to: Schema.optionalKey(
        Schema.Struct({
          story: Schema.optionalKey(Schema.Unknown),
        }),
      ),
      attachments: Schema.Struct({
        type: Schema.optionalKey(Schema.String),
      }).pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
  delivery: Schema.optionalKey(
    Schema.Struct({
      mids: Schema.String.pipe(Schema.Array, Schema.optionalKey),
      watermark: Schema.optionalKey(Schema.Finite),
    }),
  ),
  read: Schema.optionalKey(
    Schema.Struct({
      watermark: Schema.optionalKey(Schema.Finite),
    }),
  ),
});

const MetaChangeEvent = Schema.Struct({
  field: Schema.String,
  value: Schema.optionalKey(
    Schema.Struct({
      id: Schema.optionalKey(MetaId),
      media_id: Schema.optionalKey(MetaId),
      comment_id: Schema.optionalKey(MetaId),
      post_id: Schema.optionalKey(MetaId),
      item: Schema.optionalKey(Schema.String),
      media: Schema.optionalKey(
        Schema.Struct({
          id: Schema.optionalKey(MetaId),
          media_product_type: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
});

const MetaEvents = Schema.Struct({
  object: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
      id: MetaId,
      // When Meta sent it: milliseconds since the epoch, or seconds when too small to be milliseconds.
      time: Schema.optionalKey(Schema.Json),
      messaging: MetaMessagingEvent.pipe(Schema.Array, Schema.optionalKey),
      changes: MetaChangeEvent.pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
});
const decodeEvents = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([MetaEvents, Schema.Array(MetaEvents)])),
);

/** Meta retries a delivery for an hour at most: an entry sent more than a day ago was kept and sent again, and causes nothing. */
const maxEventAge = 24 * 60 * 60 * 1000;

const parseEventTime = (time: Schema.Json | undefined): DateTime.Utc | null => {
  if (Predicate.isNumber(time) && Number.isFinite(time)) {
    return DateTime.makeUnsafe(time < 100_000_000_000 ? time * 1000 : time);
  }
  if (Predicate.isString(time) && time.trim() !== "") {
    const num = Number(time);
    if (Number.isFinite(num)) {
      return DateTime.makeUnsafe(num < 100_000_000_000 ? num * 1000 : num);
    }
    return Option.getOrNull(DateTime.make(time));
  }
  return null;
};

/** Whether an entry was sent more than `maxEventAge` before `now`; an unreadable time is no time. */
const isStale = (time: Schema.Json | undefined, now: DateTime.Utc): boolean => {
  let value = Number.NaN;
  if (Predicate.isNumber(time)) value = time;
  else if (Predicate.isString(time)) value = Number(time);
  if (!Number.isFinite(value)) return false;
  const millis = value < 100_000_000_000 ? value * 1000 : value;
  return DateTime.toEpochMillis(now) - millis > maxEventAge;
};

const encoder = new TextEncoder();

/** Whether `given` is the hex HMAC-SHA256 of `data` under `secret`, compared in constant time. */
const hexSignedWith = (
  secret: Redacted.Redacted<string>,
  data: string,
  given: string,
): Effect.Effect<boolean> =>
  Effect.map(Hashes.hmacSha256Hex(Redacted.value(secret), data), (expected) =>
    Hashes.timingSafeEqual(encoder.encode(expected), encoder.encode(given)),
  );

/** Whether `signature` (`sha256=<hex>`) is the body's HMAC under the app's secret. */
export const signedBy = (
  secret: Redacted.Redacted<string>,
  body: string,
  signature: string | undefined,
): Effect.Effect<boolean> => {
  if (signature === undefined || !signature.startsWith("sha256=")) return Effect.succeed(false);
  return hexSignedWith(secret, body, signature.slice("sha256=".length));
};

/**
 * Verifies TikTok's `TikTok-Signature` header (`t=<unix_seconds>,s=<hex>`):
 * `HMAC-SHA256(secret, "${t}.${body}") === s` using constant-time comparison,
 * rejecting timestamps older than 5 minutes to prevent replay attacks.
 */
export const signedByTikTok = (
  secret: Redacted.Redacted<string>,
  body: string,
  signature: string | undefined,
  now: DateTime.Utc,
): Effect.Effect<boolean> => {
  if (signature === undefined) return Effect.succeed(false);
  let timestamp: string | undefined;
  let receivedSig: string | undefined;
  for (const part of signature.split(",")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("t=")) timestamp = trimmed.slice(2);
    else if (trimmed.startsWith("s=")) receivedSig = trimmed.slice(2);
  }
  if (timestamp === undefined || receivedSig === undefined) return Effect.succeed(false);
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return Effect.succeed(false);
  const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000);
  if (Math.abs(nowSeconds - seconds) > 300) return Effect.succeed(false);
  return hexSignedWith(secret, `${timestamp}.${body}`, receivedSig);
};

/**
 * What Peal reads of TikTok webhook events: IDs and event type only — never
 * comment text, handles, or PII. An event triggers an authenticated read of
 * the affected video's thread via `TikTokInbox`.
 */
const TikTokContentIds = Schema.Struct({
  video_id: Schema.optionalKey(MetaId),
  item_id: Schema.optionalKey(MetaId),
  conversation_id: Schema.optionalKey(Schema.String),
  message_id: Schema.optionalKey(Schema.String),
  sender_id: Schema.optionalKey(Schema.String),
  sender_username: Schema.optionalKey(Schema.String),
  sender_display_name: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.Union([Schema.String, Schema.Struct({ body: Schema.String })])),
  image: Schema.optionalKey(
    Schema.Struct({
      media_id: Schema.optionalKey(Schema.String),
      url: Schema.optionalKey(Schema.String),
    }),
  ),
});
const decodeTikTokContent = Schema.decodeUnknownOption(Schema.fromJsonString(TikTokContentIds));

const TikTokWebhookEvent = Schema.Struct({
  event: Schema.String,
  user_openid: Schema.optionalKey(Schema.String),
  business_id: Schema.optionalKey(MetaId),
  create_time: Schema.optionalKey(Schema.Json),
  video_id: Schema.optionalKey(MetaId),
  item_id: Schema.optionalKey(MetaId),
  conversation_id: Schema.optionalKey(Schema.String),
  message_id: Schema.optionalKey(Schema.String),
  content: Schema.optionalKey(Schema.Union([Schema.String, TikTokContentIds])),
});
const decodeTikTokEvent = Schema.decodeUnknownOption(Schema.fromJsonString(TikTokWebhookEvent));

const tiktokDmEvents: ReadonlySet<string> = new Set([
  "im_receive_msg",
  "direct_message.receive",
  "message.receive",
]);

const tikTokAccountIdOf = (event: typeof TikTokWebhookEvent.Type): string | null => {
  if (event.business_id !== undefined) return String(event.business_id);
  if (event.user_openid !== undefined) return event.user_openid;
  return null;
};

const tikTokContentOf = (
  raw: (typeof TikTokWebhookEvent.Type)["content"],
): typeof TikTokContentIds.Type | null => {
  if (raw === undefined) return null;
  return Predicate.isString(raw) ? Option.getOrNull(decodeTikTokContent(raw)) : raw;
};

const tikTokTextOf = (raw: (typeof TikTokContentIds.Type)["text"]): string => {
  if (raw === undefined) return "";
  return Predicate.isString(raw) ? raw : raw.body;
};

const formatHandle = (raw: string): string => {
  if (raw === "") return "";
  return raw.startsWith("@") ? raw : `@${raw}`;
};

export const receiveTikTokDmEvents = Effect.fn("Peal.Inbox.receiveTikTokDmEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const decoded = decodeTikTokEvent(body);
  if (Option.isNone(decoded)) return 0;
  const event = decoded.value;
  if (!tiktokDmEvents.has(event.event)) return 0;
  if (isStale(event.create_time, now)) return 0;
  const accountPlatformId = tikTokAccountIdOf(event);
  if (accountPlatformId === null || accountPlatformId === "") return 0;
  const content = tikTokContentOf(event.content);
  const convKey = event.conversation_id ?? content?.conversation_id ?? null;
  const messageId = event.message_id ?? content?.message_id ?? null;
  if (convKey === null || convKey === "" || messageId === null || messageId === "") return 0;

  const senderId = content?.sender_id ?? convKey;
  const fromSelf = senderId === accountPlatformId;
  const text = tikTokTextOf(content?.text);
  const attachments: ReadonlyArray<InboundAttachment> =
    content?.image !== undefined
      ? [
          {
            index: 0,
            type: "image",
            platformAttachmentId: content.image.media_id ?? null,
            url: content.image.url ?? null,
            mimeType: null,
            filename: null,
            size: null,
          },
        ]
      : [];
  const sentAt = parseEventTime(event.create_time) ?? now;
  const directory = yield* AccountDirectory;
  const conversations = yield* ConversationStore;
  const contactsOption = yield* Effect.serviceOption(ContactStore);
  const announcementsOption = yield* Effect.serviceOption(Announcements);
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
  const accountIds = yield* directory.of("tiktok", accountPlatformId);
  let ingested = 0;
  for (const socialAccountId of accountIds) {
    const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (access === null || access._tag !== "Connected") continue;
    const conversationId = ConversationId.make(`${socialAccountId}/${convKey}`);
    const handleRaw = content?.sender_username ?? "";
    const tiktokParticipants = fromSelf
      ? []
      : [
          {
            platformId: senderId,
            handle: formatHandle(handleRaw),
            displayName: content?.sender_display_name ?? null,
          },
        ];
    yield* conversations.write({
      socialAccountId,
      at: now,
      since: DateTime.makeUnsafe(0),
      listedWhole: false,
      conversations: [
        {
          conversation: {
            conversationId,
            workspaceId: access.workspaceId,
            socialAccountId,
            platform: "tiktok",
            platformConversationId: convKey,
            participants: tiktokParticipants,
            request: false,
            revision: messageId,
          },
          complete: false,
          messages: [
            {
              platformMessageId: messageId,
              fromSocialAccount: fromSelf,
              senderId,
              text,
              sentAt,
              files: attachments.length,
              ...(attachments.length > 0 ? { attachments } : {}),
            },
          ],
          deleted: [],
        },
      ],
    });
    if (Option.isSome(contactsOption) && tiktokParticipants.length > 0) {
      yield* contactsOption.value.linkParticipants({
        workspaceId: access.workspaceId,
        socialAccountId,
        platform: "tiktok",
        participants: tiktokParticipants,
        interactedAt: sentAt,
      });
    }
    if (!fromSelf && Option.isSome(announcementsOption)) {
      yield* announcementsOption.value.announce({
        _tag: "MessageReceived",
        eventId: `tt-in:${socialAccountId}:${messageId}`,
        workspaceId: access.workspaceId,
        occurredAt: sentAt,
        socialAccountId,
        conversationId,
        messageId,
      });
    }
    ingested += 1;
  }

  return ingested;
});

/**
 * Ingests one signed TikTok real-time webhook (`comment.update` or Business DM
 * events): for DMs, ingests into `ConversationStore` and announces privacy-safe
 * `MessageReceived`; for `comment.update`, resolves or attaches the video's
 * thread and refreshes its comments immediately via `readOneThread`.
 */
export const receiveTikTokEvents = Effect.fn("Peal.Inbox.receiveTikTokEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const decoded = decodeTikTokEvent(body);
  if (Option.isNone(decoded)) return 0;
  const event = decoded.value;
  if (tiktokDmEvents.has(event.event)) {
    return yield* receiveTikTokDmEvents(body, now);
  }
  if (isStale(event.create_time, now)) return 0;
  const accountPlatformId = tikTokAccountIdOf(event);
  if (accountPlatformId === null || accountPlatformId === "") return 0;

  if (event.event !== "comment.update") return 0;

  let videoId: string | null = null;
  if (event.video_id !== undefined) videoId = String(event.video_id);
  else if (event.item_id !== undefined) videoId = String(event.item_id);
  if (videoId === null && event.content !== undefined) {
    const content = Predicate.isString(event.content)
      ? Option.getOrNull(decodeTikTokContent(event.content))
      : event.content;
    if (content?.video_id !== undefined) videoId = String(content.video_id);
    else if (content?.item_id !== undefined) videoId = String(content.item_id);
  }
  if (videoId === null || videoId === "") return 0;

  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const directory = yield* AccountDirectory;
  const threads = yield* ThreadIndex;
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
  const slot = Math.floor(DateTime.toEpochMillis(now) / 10_000) * 10_000;
  const accountIds = yield* directory.of("tiktok", accountPlatformId);
  let refreshed = 0;
  for (const socialAccountId of accountIds) {
    const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (access === null || access._tag !== "Connected") continue;
    const existing = yield* threads.page(
      access.workspaceId,
      { socialAccountId, platformPostId: videoId },
      { after: Option.none(), take: 1 },
    );
    const existingRow = existing.entries[0];
    if (existingRow !== undefined) {
      yield* inbox
        .NudgeThread(
          { threadId: existingRow.threadId },
          { commandId: `nudge-thread:${existingRow.threadId}:${slot}` },
        )
        .pipe(
          Effect.catchTag("CommandIdReused", () => Effect.void),
          Effect.orDie,
          Effect.provide(context),
        );
      refreshed++;
    } else {
      const attached = yield* attachExternalThread({
        workspaceId: access.workspaceId,
        socialAccountId,
        platformPostId: videoId,
        waitForRead: false,
      });
      if (attached !== null) refreshed++;
    }
  }

  return refreshed;
});

/** Extracts non-PII Story trigger hints (`story_reply` / `story_mention`) from Meta `messaging[]`. */
const storyHintsOf = (
  platform: "instagram" | "facebook",
  messaging: ReadonlyArray<typeof MetaMessagingEvent.Type>,
): ReadonlyArray<{ readonly platformMessageId: string; readonly kind: MessageTriggerKind }> => {
  if (platform !== "instagram") return [];
  const hints: Array<{ readonly platformMessageId: string; readonly kind: MessageTriggerKind }> =
    [];
  for (const item of messaging) {
    const msg = item.message;
    if (msg === undefined || msg.is_deleted === true) continue;
    if (msg.reply_to?.story !== undefined) {
      hints.push({ platformMessageId: msg.mid, kind: "story_reply" });
    } else if (msg.attachments?.some((att) => att.type === "story_mention")) {
      hints.push({ platformMessageId: msg.mid, kind: "story_mention" });
    }
  }
  return hints;
};

/** Extracts non-PII mention IDs (`media_id`, `comment_id`) from Meta `changes[]` (`field === "mentions"`). */
const mentionTargetsOf = (
  platform: "instagram" | "facebook",
  changes: ReadonlyArray<typeof MetaChangeEvent.Type>,
): ReadonlyArray<{
  readonly platformMentionId: string;
  readonly mediaId: string | null;
  readonly commentId: string | null;
}> => {
  if (platform !== "instagram") return [];
  const targets: Array<{
    readonly platformMentionId: string;
    readonly mediaId: string | null;
    readonly commentId: string | null;
  }> = [];
  for (const change of changes) {
    if (change.field !== "mentions" || change.value === undefined) continue;
    const mediaId = change.value.media_id !== undefined ? String(change.value.media_id) : null;
    const commentId =
      change.value.comment_id !== undefined ? String(change.value.comment_id) : null;
    const platformMentionId = commentId ?? mediaId;
    if (platformMentionId === null || platformMentionId === "") continue;
    targets.push({ platformMentionId, mediaId, commentId });
  }
  return targets;
};

/** Extracts post/live media IDs from Meta `changes[]` (`comments`, `live_comments`, `mentions`, `feed`). */
const commentThreadsOf = (
  platform: "instagram" | "facebook",
  changes: ReadonlyArray<typeof MetaChangeEvent.Type>,
): ReadonlyArray<{ readonly platformPostId: string; readonly isLive: boolean }> => {
  const seen = new Map<string, boolean>();
  for (const change of changes) {
    const value = change.value;
    if (value === undefined) continue;
    if (platform === "instagram") {
      if (change.field === "comments" || change.field === "live_comments") {
        let mediaId: string | null = null;
        if (value.media?.id !== undefined) mediaId = String(value.media.id);
        else if (value.media_id !== undefined) mediaId = String(value.media_id);
        if (mediaId !== null && mediaId !== "") {
          const isLive =
            change.field === "live_comments" || value.media?.media_product_type === "LIVE";
          seen.set(mediaId, seen.get(mediaId) === true || isLive);
        }
      } else if (change.field === "mentions" && value.media_id !== undefined) {
        const mediaId = String(value.media_id);
        if (mediaId !== "" && !seen.has(mediaId)) seen.set(mediaId, false);
      }
    } else if (change.field === "feed" && value.item === "comment" && value.post_id !== undefined) {
      const postId = String(value.post_id);
      if (postId !== "" && !seen.has(postId)) seen.set(postId, false);
    }
  }
  return [...seen.entries()].map(([platformPostId, isLive]) => ({ platformPostId, isLive }));
};

/**
 * Ingests one signed delivery of Meta's webhook events, in order, for each
 * matching connected social account (zero PII read from webhook bodies):
 *
 * 1. `messaging[]`: deletes taken-back messages at once, records any Instagram
 *    `story_reply` / `story_mention` trigger hints by `mid`, and nudges the
 *    messages sweep (`NudgeMessages`, debounced per 10s slot).
 * 2. `changes[]` (`comments`, `live_comments`, `mentions`, Facebook `feed`
 *    comments): refreshes the existing thread or attaches the external/live
 *    media thread immediately via `readOneThread` / `attachExternalThread`.
 *
 * Returns how many account actions (nudges + thread refreshes) were executed.
 */
export const receiveMetaEvents = Effect.fn("Peal.Inbox.receiveMetaEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const directory = yield* AccountDirectory;
  const store = yield* ConversationStore;
  const matchIndex = yield* MatchIndex;
  const threads = yield* ThreadIndex;
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
  const mentionStoreOption = yield* Effect.serviceOption(MentionStore);
  const announcementsOption = yield* Effect.serviceOption(Announcements);
  const decoded = decodeEvents(body);
  if (Option.isNone(decoded)) return 0;
  const batches: ReadonlyArray<typeof MetaEvents.Type> =
    "entry" in decoded.value ? [decoded.value] : decoded.value;
  const slot = Math.floor(DateTime.toEpochMillis(now) / 10_000) * 10_000;
  let handled = 0;

  for (const events of batches) {
    const platform = events.object === "instagram" ? "instagram" : "facebook";
    for (const entry of events.entry) {
      if (isStale(entry.time, now)) continue;
      const messaging = entry.messaging ?? [];
      const changes = entry.changes ?? [];
      const taken = messaging.flatMap((each) =>
        each.message?.is_deleted === true ? [each.message.mid] : [],
      );
      const storyHints = storyHintsOf(platform, messaging);
      const commentTargets = commentThreadsOf(platform, changes);
      const mentionTargets = mentionTargetsOf(platform, changes);
      const hasMentionChange = mentionTargets.length > 0;
      const shouldNudgeMessages = messaging.length > 0 || hasMentionChange || changes.length === 0;

      for (const socialAccountId of yield* directory.of(platform, String(entry.id))) {
        if (taken.length > 0) yield* store.takeBack(socialAccountId, taken);
        for (const hint of storyHints) {
          yield* matchIndex.recordMessageTrigger({
            socialAccountId,
            platformMessageId: hint.platformMessageId,
            kind: hint.kind,
            at: now,
          });
        }
        if (Option.isSome(announcementsOption) && messaging.length > 0) {
          const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (access !== null && access._tag === "Connected") {
            const announcements = announcementsOption.value;
            for (const item of messaging) {
              const senderId = item.sender === undefined ? "unknown" : String(item.sender.id);
              const conversationId = ConversationId.make(`${socialAccountId}/${senderId}`);
              if (item.delivery !== undefined) {
                const occurredAt =
                  item.delivery.watermark !== undefined
                    ? DateTime.makeUnsafe(
                        item.delivery.watermark < 100_000_000_000
                          ? item.delivery.watermark * 1000
                          : item.delivery.watermark,
                      )
                    : now;
                let mids: ReadonlyArray<string> = [];
                if (item.delivery.mids !== undefined && item.delivery.mids.length > 0) {
                  mids = item.delivery.mids;
                } else if (item.delivery.watermark !== undefined) {
                  mids = [`watermark:${item.delivery.watermark}`];
                }
                for (const mid of mids) {
                  yield* announcements.announce({
                    _tag: "MessageDelivered",
                    eventId: `meta-delivery:${socialAccountId}:${mid}`,
                    workspaceId: access.workspaceId,
                    occurredAt,
                    socialAccountId,
                    conversationId,
                    messageId: mid,
                  });
                }
              }
              if (item.read?.watermark !== undefined) {
                const watermark = item.read.watermark;
                const occurredAt = DateTime.makeUnsafe(
                  watermark < 100_000_000_000 ? watermark * 1000 : watermark,
                );
                yield* announcements.announce({
                  _tag: "MessageRead",
                  eventId: `meta-read:${socialAccountId}:${senderId}:${watermark}`,
                  workspaceId: access.workspaceId,
                  occurredAt,
                  socialAccountId,
                  conversationId,
                  messageId: `watermark:${watermark}`,
                });
              }
            }
          }
        }
        if (shouldNudgeMessages) {
          yield* inbox
            .NudgeMessages({ socialAccountId }, { commandId: `nudge:${socialAccountId}:${slot}` })
            .pipe(Effect.orDie, Effect.provide(context));
          handled++;
        }
        if (mentionTargets.length > 0) {
          const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (access !== null && access._tag === "Connected") {
            const mentionedAt = parseEventTime(entry.time) ?? now;
            const facts = mentionTargets.map((target) => ({
              mentionId: MentionId.make(`${socialAccountId}/${target.platformMentionId}`),
              workspaceId: access.workspaceId,
              socialAccountId,
              platform: "instagram" as const,
              platformMentionId: target.platformMentionId,
              kind: target.commentId !== null ? ("comment" as const) : ("media" as const),
              mediaId: target.mediaId,
              commentId: target.commentId,
              author: null,
              text: "",
              permalink: null,
              mentionedAt,
              receivedAt: now,
              repliedAt: null,
              lastReplyId: null,
            }));
            const received = Option.isSome(mentionStoreOption)
              ? (yield* mentionStoreOption.value.upsert(facts)).received
              : facts;
            if (Option.isSome(announcementsOption)) {
              for (const item of received) {
                yield* announcementsOption.value.announce({
                  _tag: "MentionReceived",
                  eventId: `meta-mention:${item.mentionId}`,
                  workspaceId: access.workspaceId,
                  occurredAt: item.mentionedAt,
                  socialAccountId,
                  platform: "instagram",
                  mentionId: item.mentionId,
                  mediaId: item.mediaId,
                  commentId: item.commentId,
                });
              }
            }
          }
        }
        if (commentTargets.length > 0) {
          const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (access === null || access._tag !== "Connected") continue;
          for (const target of commentTargets) {
            const existing = yield* threads.page(
              access.workspaceId,
              { socialAccountId, platformPostId: target.platformPostId },
              { after: Option.none(), take: 1 },
            );
            const existingRow = existing.entries[0];
            if (existingRow !== undefined) {
              yield* inbox
                .NudgeThread(
                  { threadId: existingRow.threadId },
                  { commandId: `nudge-thread:${existingRow.threadId}:${slot}` },
                )
                .pipe(
                  Effect.catchTag("CommandIdReused", () => Effect.void),
                  Effect.orDie,
                  Effect.provide(context),
                );
              handled++;
            } else {
              const attached = yield* attachExternalThread({
                workspaceId: access.workspaceId,
                socialAccountId,
                platformPostId: target.platformPostId,
                ...(target.isLive ? { isLive: true } : {}),
                waitForRead: false,
              });
              if (attached !== null) handled++;
            }
          }
        }
      }
    }
  }

  return handled;
});

const WhatsAppMediaItem = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  mime_type: Schema.optionalKey(Schema.String),
  caption: Schema.optionalKey(Schema.String),
  filename: Schema.optionalKey(Schema.String),
});

const WhatsAppWebhookPayload = Schema.Struct({
  object: Schema.optionalKey(Schema.String),
  entry: Schema.Array(
    Schema.Struct({
      id: Schema.optionalKey(Schema.String),
      changes: Schema.Array(
        Schema.Struct({
          field: Schema.optionalKey(Schema.String),
          value: Schema.Struct({
            metadata: Schema.optionalKey(
              Schema.Struct({
                phone_number_id: Schema.optionalKey(Schema.String),
              }),
            ),
            contacts: Schema.Struct({
              wa_id: Schema.String,
              profile: Schema.optionalKey(
                Schema.Struct({ name: Schema.optionalKey(Schema.String) }),
              ),
            }).pipe(Schema.Array, Schema.optionalKey),
            messages: Schema.Struct({
              id: Schema.String,
              from: Schema.String,
              timestamp: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
              type: Schema.optionalKey(Schema.String),
              text: Schema.optionalKey(Schema.Struct({ body: Schema.optionalKey(Schema.String) })),
              image: Schema.optionalKey(WhatsAppMediaItem),
              video: Schema.optionalKey(WhatsAppMediaItem),
              audio: Schema.optionalKey(WhatsAppMediaItem),
              document: Schema.optionalKey(WhatsAppMediaItem),
              interactive: Schema.optionalKey(
                Schema.Struct({
                  button_reply: Schema.optionalKey(
                    Schema.Struct({ title: Schema.optionalKey(Schema.String) }),
                  ),
                  list_reply: Schema.optionalKey(
                    Schema.Struct({ title: Schema.optionalKey(Schema.String) }),
                  ),
                }),
              ),
              button: Schema.optionalKey(
                Schema.Struct({ text: Schema.optionalKey(Schema.String) }),
              ),
            }).pipe(Schema.Array, Schema.optionalKey),
            statuses: Schema.Struct({
              id: Schema.String,
              recipient_id: Schema.optionalKey(Schema.String),
              status: Schema.String,
              timestamp: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
              errors: Schema.Struct({
                code: Schema.optionalKey(Schema.Finite),
                title: Schema.optionalKey(Schema.String),
              }).pipe(Schema.Array, Schema.optionalKey),
            }).pipe(Schema.Array, Schema.optionalKey),
          }),
        }),
      ),
    }),
  ),
});
const decodeWhatsAppWebhook = Schema.decodeUnknownOption(
  Schema.fromJsonString(WhatsAppWebhookPayload),
);

const instantFromWhatsAppTimestamp = (
  raw: string | number | undefined,
  fallback: DateTime.Utc,
): DateTime.Utc => {
  if (raw === undefined) return fallback;
  const num = Predicate.isNumber(raw) ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return DateTime.makeUnsafe(num < 100_000_000_000 ? num * 1000 : num);
};

/**
 * Ingests one signed WhatsApp Business Cloud API webhook delivery:
 * - Writes inbound customer messages directly into `ConversationStore` (`listedWhole: false`,
 *   `complete: false`) so the 24-hour customer service window opens immediately, and announces
 *   `message.received` with IDs and timestamps ONLY (never text or attachments).
 * - Maps delivery/read/failed status callbacks to `message.delivered`, `message.read`, and
 *   `message.failed` webhooks (IDs, states, and instants only).
 */
export const receiveWhatsAppEvents = Effect.fn("Peal.Inbox.receiveWhatsAppEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const decoded = decodeWhatsAppWebhook(body);
  if (Option.isNone(decoded)) return 0;
  const directory = yield* AccountDirectory;
  const store = yield* ConversationStore;
  const announcementsOption = yield* Effect.serviceOption(Announcements);
  const socialAccountsOption = yield* Effect.serviceOption(SocialAccountsInternalApi.Client);
  let processed = 0;

  for (const entry of decoded.value.entry) {
    for (const change of entry.changes) {
      if (change.field !== undefined && change.field !== "messages") continue;
      const phoneNumberId = change.value.metadata?.phone_number_id;
      if (phoneNumberId === undefined || phoneNumberId === "") continue;
      const accountIds = yield* directory.of("whatsapp", phoneNumberId);
      const contactNames = new Map<string, string>();
      for (const contact of change.value.contacts ?? []) {
        if (contact.profile?.name !== undefined) {
          contactNames.set(contact.wa_id, contact.profile.name);
        }
      }

      for (const socialAccountId of accountIds) {
        const access = Option.isSome(socialAccountsOption)
          ? yield* socialAccountsOption.value.Access.get(socialAccountId, { atLeast: [] }).pipe(
              Effect.orElseSucceed(() => null),
            )
          : null;
        if (access === null || access._tag !== "Connected") continue;

        const inboundMessages = change.value.messages ?? [];
        if (inboundMessages.length > 0) {
          const bySender = new Map<
            string,
            Array<{
              readonly platformMessageId: string;
              readonly fromSocialAccount: boolean;
              readonly senderId: string | null;
              readonly text: string;
              readonly sentAt: DateTime.Utc;
              readonly files: number;
              readonly attachments?: ReadonlyArray<InboundAttachment>;
            }>
          >();
          for (const msg of inboundMessages) {
            const sentAt = instantFromWhatsAppTimestamp(msg.timestamp, now);
            const mediaPairs: ReadonlyArray<
              readonly [MessageAttachmentType, typeof WhatsAppMediaItem.Type | undefined]
            > = [
              ["image", msg.image],
              ["video", msg.video],
              ["audio", msg.audio],
              ["file", msg.document],
            ];
            const attachments: Array<InboundAttachment> = [];
            let caption = "";
            for (const [kind, item] of mediaPairs) {
              if (item === undefined) continue;
              if (item.caption !== undefined && caption === "") caption = item.caption;
              attachments.push({
                index: attachments.length,
                type: kind,
                platformAttachmentId: item.id ?? null,
                url: null,
                mimeType: item.mime_type ?? null,
                filename: item.filename ?? null,
                size: null,
              });
            }
            const text =
              msg.text?.body ??
              msg.interactive?.button_reply?.title ??
              msg.interactive?.list_reply?.title ??
              msg.button?.text ??
              caption;
            const list = bySender.get(msg.from) ?? [];
            list.push({
              platformMessageId: msg.id,
              fromSocialAccount: false,
              senderId: msg.from,
              text,
              sentAt,
              files: attachments.length,
              ...(attachments.length === 0 ? {} : { attachments }),
            });
            bySender.set(msg.from, list);
          }

          yield* store.write({
            socialAccountId,
            at: now,
            since: DateTime.makeUnsafe(0),
            listedWhole: false,
            conversations: [...bySender.entries()].map(([waId, msgs]) => ({
              conversation: {
                conversationId: ConversationId.make(`${socialAccountId}/${waId}`),
                workspaceId: access.workspaceId,
                socialAccountId,
                platform: "whatsapp",
                platformConversationId: waId,
                participants: [
                  {
                    platformId: waId,
                    handle: `+${waId}`,
                    displayName: contactNames.get(waId) ?? null,
                  },
                ],
                request: false,
                revision: String(DateTime.toEpochMillis(now)),
              },
              complete: false,
              messages: msgs,
              deleted: [],
            })),
          });
          const waContactsOption = yield* Effect.serviceOption(ContactStore);
          if (Option.isSome(waContactsOption)) {
            yield* waContactsOption.value.linkParticipants({
              workspaceId: access.workspaceId,
              socialAccountId,
              platform: "whatsapp",
              participants: [...bySender.keys()].map((waId) => ({
                platformId: waId,
                handle: `+${waId}`,
                displayName: contactNames.get(waId) ?? null,
              })),
              interactedAt: now,
            });
          }

          if (Option.isSome(announcementsOption)) {
            for (const msg of inboundMessages) {
              yield* announcementsOption.value.announce({
                _tag: "MessageReceived",
                eventId: `wa-in:${socialAccountId}:${msg.id}`,
                workspaceId: access.workspaceId,
                occurredAt: instantFromWhatsAppTimestamp(msg.timestamp, now),
                socialAccountId,
                conversationId: ConversationId.make(`${socialAccountId}/${msg.from}`),
                messageId: msg.id,
              });
            }
          }
          processed += inboundMessages.length;
        }

        if (Option.isSome(announcementsOption)) {
          for (const st of change.value.statuses ?? []) {
            const recipient = st.recipient_id ?? "unknown";
            const conversationId = ConversationId.make(`${socialAccountId}/${recipient}`);
            const occurredAt = instantFromWhatsAppTimestamp(st.timestamp, now);
            if (st.status === "delivered") {
              yield* announcementsOption.value.announce({
                _tag: "MessageDelivered",
                eventId: `wa-delivered:${socialAccountId}:${st.id}`,
                workspaceId: access.workspaceId,
                occurredAt,
                socialAccountId,
                conversationId,
                messageId: st.id,
              });
              processed++;
            } else if (st.status === "read") {
              yield* announcementsOption.value.announce({
                _tag: "MessageRead",
                eventId: `wa-read:${socialAccountId}:${st.id}`,
                workspaceId: access.workspaceId,
                occurredAt,
                socialAccountId,
                conversationId,
                messageId: st.id,
              });
              processed++;
            } else if (st.status === "failed") {
              const code = st.errors?.[0]?.code;
              let reason = "refused";
              if (code === 131_047) reason = "windowClosed";
              else if (code !== undefined) reason = `wa_${code}`;
              yield* announcementsOption.value.announce({
                _tag: "MessageFailed",
                eventId: `wa-failed:${socialAccountId}:${st.id}`,
                workspaceId: access.workspaceId,
                occurredAt,
                socialAccountId,
                conversationId,
                messageId: st.id,
                reason,
              });
              processed++;
            }
          }
        }
      }
    }
  }

  return processed;
});

/** Constant-time check of Telegram's `X-Telegram-Bot-Api-Secret-Token` header. */
export const signedByTelegram = (expected: string, given: string | undefined): boolean => {
  if (given === undefined || given === "") return false;
  return Hashes.timingSafeEqual(encoder.encode(expected), encoder.encode(given));
};

const TelegramUser = Schema.Struct({
  id: Schema.Finite,
  is_bot: Schema.optionalKey(Schema.Boolean),
  username: Schema.optionalKey(Schema.String),
  first_name: Schema.optionalKey(Schema.String),
  last_name: Schema.optionalKey(Schema.String),
});

const TelegramFile = Schema.Struct({
  file_id: Schema.String,
  file_size: Schema.optionalKey(Schema.Finite),
  mime_type: Schema.optionalKey(Schema.String),
  file_name: Schema.optionalKey(Schema.String),
});

const TelegramIncomingMessage = Schema.Struct({
  message_id: Schema.Finite,
  date: Schema.Finite,
  chat: Schema.Struct({
    id: Schema.Finite,
    type: Schema.optionalKey(Schema.String),
    username: Schema.optionalKey(Schema.String),
    first_name: Schema.optionalKey(Schema.String),
    title: Schema.optionalKey(Schema.String),
  }),
  from: Schema.optionalKey(TelegramUser),
  text: Schema.optionalKey(Schema.String),
  caption: Schema.optionalKey(Schema.String),
  photo: TelegramFile.pipe(Schema.Array, Schema.optionalKey),
  video: Schema.optionalKey(TelegramFile),
  audio: Schema.optionalKey(TelegramFile),
  voice: Schema.optionalKey(TelegramFile),
  document: Schema.optionalKey(TelegramFile),
});

const TelegramUpdate = Schema.Struct({
  update_id: Schema.Finite,
  message: Schema.optionalKey(TelegramIncomingMessage),
  edited_message: Schema.optionalKey(TelegramIncomingMessage),
});
const decodeTelegramUpdate = Schema.decodeUnknownOption(Schema.fromJsonString(TelegramUpdate));

/**
 * Ingests one signed Telegram Bot API webhook update for `socialAccountId`:
 * writes the incoming DM into `ConversationStore` (`listedWhole: false`,
 * `complete: false`) and announces `message.received` with IDs and timestamp
 * ONLY (never message text or file URLs).
 */
export const receiveTelegramEvents = Effect.fn("Peal.Inbox.receiveTelegramEvents")(function* (
  socialAccountId: SocialAccountId,
  body: string,
  now: DateTime.Utc,
) {
  const decoded = decodeTelegramUpdate(body);
  if (Option.isNone(decoded)) return 0;
  const msg = decoded.value.message ?? decoded.value.edited_message;
  if (msg === undefined || msg.from?.is_bot === true) return 0;

  const store = yield* ConversationStore;
  const announcementsOption = yield* Effect.serviceOption(Announcements);
  const socialAccountsOption = yield* Effect.serviceOption(SocialAccountsInternalApi.Client);
  const access = Option.isSome(socialAccountsOption)
    ? yield* socialAccountsOption.value.Access.get(socialAccountId, { atLeast: [] }).pipe(
        Effect.orElseSucceed(() => null),
      )
    : null;
  if (access === null || access._tag !== "Connected" || access.platform !== "telegram") return 0;

  const attachments: Array<InboundAttachment> = [];
  const largestPhoto = msg.photo?.at(-1);
  if (largestPhoto !== undefined) {
    attachments.push({
      index: attachments.length,
      type: "image",
      platformAttachmentId: largestPhoto.file_id,
      url: null,
      mimeType: "image/jpeg",
      filename: null,
      size: largestPhoto.file_size ?? null,
    });
  }
  const mediaEntries: ReadonlyArray<
    readonly [MessageAttachmentType, typeof TelegramFile.Type | undefined]
  > = [
    ["video", msg.video],
    ["audio", msg.audio ?? msg.voice],
    ["file", msg.document],
  ];
  for (const [kind, file] of mediaEntries) {
    if (file === undefined) continue;
    attachments.push({
      index: attachments.length,
      type: kind,
      platformAttachmentId: file.file_id,
      url: null,
      mimeType: file.mime_type ?? null,
      filename: file.file_name ?? null,
      size: file.file_size ?? null,
    });
  }

  const chatId = String(msg.chat.id);
  const conversationId = ConversationId.make(`${socialAccountId}/${chatId}`);
  const sentAt = DateTime.makeUnsafe(msg.date * 1000);
  const displayName =
    [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") ||
    msg.chat.title ||
    msg.chat.first_name ||
    null;
  const username = msg.from?.username ?? msg.chat.username;

  const tgParticipant = {
    platformId: String(msg.from?.id ?? msg.chat.id),
    handle: username === undefined ? "" : `@${username}`,
    displayName,
  };
  yield* store.write({
    socialAccountId,
    at: now,
    since: DateTime.makeUnsafe(0),
    listedWhole: false,
    conversations: [
      {
        conversation: {
          conversationId,
          workspaceId: access.workspaceId,
          socialAccountId,
          platform: "telegram",
          platformConversationId: chatId,
          participants: [tgParticipant],
          request: false,
          revision: String(decoded.value.update_id),
        },
        complete: false,
        messages: [
          {
            platformMessageId: String(msg.message_id),
            fromSocialAccount: false,
            senderId: String(msg.from?.id ?? msg.chat.id),
            text: msg.text ?? msg.caption ?? "",
            sentAt,
            files: attachments.length,
            ...(attachments.length === 0 ? {} : { attachments }),
          },
        ],
        deleted: [],
      },
    ],
  });
  const tgContactsOption = yield* Effect.serviceOption(ContactStore);
  if (Option.isSome(tgContactsOption)) {
    yield* tgContactsOption.value.linkParticipants({
      workspaceId: access.workspaceId,
      socialAccountId,
      platform: "telegram",
      participants: [tgParticipant],
      interactedAt: sentAt,
    });
  }

  if (Option.isSome(announcementsOption)) {
    yield* announcementsOption.value.announce({
      _tag: "MessageReceived",
      eventId: `tg-in:${socialAccountId}:${decoded.value.update_id}`,
      workspaceId: access.workspaceId,
      occurredAt: sentAt,
      socialAccountId,
      conversationId,
      messageId: String(msg.message_id),
    });
  }

  return 1;
});

/**
 * Verifies Slack's `X-Slack-Signature` (`v0=<hex>`) against `v0:${timestamp}:${body}`
 * with constant-time comparison and a 5-minute replay window on `X-Slack-Request-Timestamp`.
 */
export const signedBySlack = (
  signingSecret: Redacted.Redacted<string>,
  timestamp: string | undefined,
  body: string,
  signature: string | undefined,
  now: DateTime.Utc,
): Effect.Effect<boolean> => {
  if (timestamp === undefined || signature === undefined || !signature.startsWith("v0=")) {
    return Effect.succeed(false);
  }
  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) return Effect.succeed(false);
  const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > 300) return Effect.succeed(false);
  return hexSignedWith(signingSecret, `v0:${timestamp}:${body}`, signature.slice("v0=".length));
};

const SlackEventFile = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  mimetype: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(Schema.Finite),
});

const SlackEventEnvelope = Schema.Struct({
  type: Schema.String,
  challenge: Schema.optionalKey(Schema.String),
  team_id: Schema.optionalKey(Schema.String),
  event_id: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(
    Schema.Struct({
      type: Schema.String,
      channel: Schema.optionalKey(Schema.String),
      channel_type: Schema.optionalKey(Schema.String),
      user: Schema.optionalKey(Schema.String),
      bot_id: Schema.optionalKey(Schema.String),
      subtype: Schema.optionalKey(Schema.String),
      text: Schema.optionalKey(Schema.String),
      ts: Schema.optionalKey(Schema.String),
      thread_ts: Schema.optionalKey(Schema.String),
      files: SlackEventFile.pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
});
const decodeSlackEvent = Schema.decodeUnknownOption(Schema.fromJsonString(SlackEventEnvelope));

const slackAttachmentType = (mime: string | undefined): InboundAttachment["type"] => {
  if (mime === undefined) return "file";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
};

/**
 * Ingests one verified Slack Events API callback (`message` in IM/MPIM or
 * `app_mention` in channels): ignores bot self-messages, writes into
 * `ConversationStore` (threading `app_mention` under `<channel>:<thread_ts ?? ts>`),
 * and emits privacy-safe `MessageReceived` (IDs and instant only).
 */
export const receiveSlackEvents = Effect.fn("Peal.Inbox.receiveSlackEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const decoded = decodeSlackEvent(body);
  if (Option.isNone(decoded)) return 0;
  const envelope = decoded.value;
  if (envelope.type !== "event_callback") return 0;
  const ev = envelope.event;
  if (ev === undefined || ev.channel === undefined || ev.ts === undefined) return 0;
  // Ignore bot's own messages to prevent self-reply loops.
  if (ev.bot_id !== undefined || ev.subtype === "bot_message") return 0;
  const isIm = ev.type === "message" && (ev.channel_type === "im" || ev.channel_type === "mpim");
  const isMention = ev.type === "app_mention";
  if (!isIm && !isMention) return 0;
  const teamId = envelope.team_id ?? "";
  if (teamId === "") return 0;

  let platformConversationId = ev.channel;
  if (isMention) platformConversationId = `${ev.channel}:${ev.thread_ts ?? ev.ts}`;
  else if (ev.thread_ts !== undefined) platformConversationId = `${ev.channel}:${ev.thread_ts}`;

  const tsSeconds = Number(ev.ts);
  const sentAt =
    Number.isFinite(tsSeconds) && tsSeconds > 0
      ? DateTime.makeUnsafe(Math.round(tsSeconds * 1000))
      : now;

  const attachments: ReadonlyArray<InboundAttachment> = (ev.files ?? []).map((f, index) => ({
    index,
    type: slackAttachmentType(f.mimetype),
    platformAttachmentId: f.id ?? null,
    url: null,
    mimeType: f.mimetype ?? null,
    filename: f.name ?? null,
    size: f.size ?? null,
  }));

  const directory = yield* AccountDirectory;
  const conversations = yield* ConversationStore;
  const announcementsOption = yield* Effect.serviceOption(Announcements);
  const socialAccounts = yield* SocialAccountsInternalApi.Client;

  const matched = new Set<SocialAccountId>([
    ...(yield* directory.of("slack", `${teamId}/${ev.channel}`)),
    ...(yield* directory.of("slack", teamId)),
  ]);
  let ingested = 0;
  for (const socialAccountId of matched) {
    const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (access === null || access._tag !== "Connected") continue;
    const conversationId = ConversationId.make(`${socialAccountId}/${platformConversationId}`);
    const slackParticipants =
      ev.user === undefined ? [] : [{ platformId: ev.user, handle: "", displayName: null }];
    yield* conversations.write({
      socialAccountId,
      at: now,
      since: DateTime.makeUnsafe(0),
      listedWhole: false,
      conversations: [
        {
          conversation: {
            conversationId,
            workspaceId: access.workspaceId,
            socialAccountId,
            platform: "slack",
            platformConversationId,
            participants: slackParticipants,
            request: false,
            revision: ev.ts,
          },
          complete: false,
          messages: [
            {
              platformMessageId: ev.ts,
              fromSocialAccount: false,
              senderId: ev.user ?? null,
              text: ev.text ?? "",
              sentAt,
              files: attachments.length,
              ...(attachments.length > 0 ? { attachments } : {}),
            },
          ],
          deleted: [],
        },
      ],
    });
    const slackContactsOption = yield* Effect.serviceOption(ContactStore);
    if (Option.isSome(slackContactsOption) && slackParticipants.length > 0) {
      yield* slackContactsOption.value.linkParticipants({
        workspaceId: access.workspaceId,
        socialAccountId,
        platform: "slack",
        participants: slackParticipants,
        interactedAt: sentAt,
      });
    }
    if (Option.isSome(announcementsOption)) {
      yield* announcementsOption.value.announce({
        _tag: "MessageReceived",
        eventId: `slack-in:${socialAccountId}:${envelope.event_id ?? ev.ts}`,
        workspaceId: access.workspaceId,
        occurredAt: sentAt,
        socialAccountId,
        conversationId,
        messageId: ev.ts,
      });
    }
    ingested += 1;
  }

  return ingested;
});

const notFound = HttpServerResponse.empty({ status: 404 });

/**
 * Meta's events route, outside every Api: `GET` answers Meta's
 * subscription check with its challenge when the verify token matches;
 * `POST` checks the body's signature (`X-Hub-Signature-256`) and hands the
 * ids to {@link receiveMetaEvents}. No permission is checked: the signature
 * is the authority. Both answer 404 where Meta's settings are unset.
 */
export const PlatformEventRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* InboxSettings;

    const meta = settings.meta;
    const tiktok = settings.tiktok ?? null;
    const whatsapp = settings.whatsapp ?? null;
    const slack = settings.slack ?? null;
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        metaEventsPath,
        Effect.gen(function* () {
          if (meta === null) return notFound;
          const request = yield* HttpServerRequest;

          const query = new URL(request.url, "http://localhost").searchParams;
          return query.get("hub.mode") === "subscribe" &&
            query.get("hub.verify_token") === Redacted.value(meta.verifyToken)
            ? HttpServerResponse.text(query.get("hub.challenge") ?? "")
            : HttpServerResponse.empty({ status: 403 });
        }),
      ),
      HttpRouter.add(
        "POST",
        metaEventsPath,
        Effect.gen(function* () {
          if (meta === null) return notFound;
          const request = yield* HttpServerRequest;
          const body = yield* Effect.orDie(request.text);
          // Each app's events are signed with its secret: the main app's (`facebook`), and Instagram Login's
          // (`instagram`) with the Instagram app's or the main app's, as Meta's pages do not say which.
          const app = new URL(request.url, "http://localhost").pathname.split("/").at(-1);
          let secrets: ReadonlyArray<Redacted.Redacted<string>> = [];
          if (app === "facebook") {
            secrets = [meta.appSecret];
          } else if (app === "instagram") {
            secrets = [meta.instagramSecret ?? null, meta.appSecret].filter(
              (each) => each !== null,
            );
          }
          if (secrets.length === 0) return notFound;
          const signature = request.headers["x-hub-signature-256"];
          const signed = yield* Effect.forEach(
            secrets,
            (secret) => signedBy(secret, body, signature),
            {
              concurrency: 1,
            },
          );
          if (!signed.includes(true)) return HttpServerResponse.empty({ status: 401 });
          const now = yield* DateTime.now;
          yield* receiveMetaEvents(body, now);

          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
      HttpRouter.add(
        "POST",
        tiktokEventsPath,
        Effect.gen(function* () {
          if (tiktok === null) return notFound;
          const request = yield* HttpServerRequest;
          const body = yield* Effect.orDie(request.text);
          const now = yield* DateTime.now;
          const signature = request.headers["tiktok-signature"];
          if (!(yield* signedByTikTok(tiktok.webhookSecret, body, signature, now)))
            return HttpServerResponse.empty({ status: 401 });
          yield* receiveTikTokEvents(body, now);

          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
      HttpRouter.add(
        "GET",
        whatsappEventsPath,
        Effect.gen(function* () {
          if (whatsapp === null) return notFound;
          const request = yield* HttpServerRequest;

          const query = new URL(request.url, "http://localhost").searchParams;
          return query.get("hub.mode") === "subscribe" &&
            query.get("hub.verify_token") === Redacted.value(whatsapp.verifyToken)
            ? HttpServerResponse.text(query.get("hub.challenge") ?? "")
            : HttpServerResponse.empty({ status: 403 });
        }),
      ),
      HttpRouter.add(
        "POST",
        whatsappEventsPath,
        Effect.gen(function* () {
          if (whatsapp === null) return notFound;
          const request = yield* HttpServerRequest;
          const body = yield* Effect.orDie(request.text);
          const signature = request.headers["x-hub-signature-256"];
          if (!(yield* signedBy(whatsapp.appSecret, body, signature))) {
            return HttpServerResponse.empty({ status: 401 });
          }
          const now = yield* DateTime.now;
          yield* receiveWhatsAppEvents(body, now);

          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
      HttpRouter.add(
        "POST",
        telegramEventsPath,
        Effect.gen(function* () {
          if (!settings.messages.has("telegram")) return notFound;
          const request = yield* HttpServerRequest;
          const accountId = new URL(request.url, "http://localhost").pathname.split("/").at(-1);
          if (accountId === undefined || accountId === "") return notFound;
          const expected = yield* telegramWebhookSecret(settings.digestKey, accountId);
          const token = request.headers["x-telegram-bot-api-secret-token"];
          if (!signedByTelegram(expected, token)) {
            return HttpServerResponse.empty({ status: 401 });
          }
          const body = yield* Effect.orDie(request.text);
          const now = yield* DateTime.now;
          yield* receiveTelegramEvents(SocialAccountId.make(accountId), body, now);

          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
      HttpRouter.add(
        "POST",
        slackEventsPath,
        Effect.gen(function* () {
          if (slack === null) return notFound;
          const request = yield* HttpServerRequest;
          const body = yield* Effect.orDie(request.text);
          const now = yield* DateTime.now;
          const timestamp = request.headers["x-slack-request-timestamp"];
          const signature = request.headers["x-slack-signature"];
          if (!(yield* signedBySlack(slack.signingSecret, timestamp, body, signature, now))) {
            return HttpServerResponse.empty({ status: 401 });
          }
          const decoded = decodeSlackEvent(body);
          if (
            Option.isSome(decoded) &&
            decoded.value.type === "url_verification" &&
            decoded.value.challenge !== undefined
          ) {
            return HttpServerResponse.jsonUnsafe({ challenge: decoded.value.challenge });
          }
          yield* receiveSlackEvents(body, now);

          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
    );
  }),
);
