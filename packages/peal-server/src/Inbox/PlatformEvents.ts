import { createHmac, timingSafeEqual } from "node:crypto";
import type * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AccountDirectory } from "./AccountDirectory.ts";
import { attachExternalThread } from "./ExternalThreads.ts";
import { InboxSettings } from "./InboxSettings.ts";
import { readOneThread } from "./Sweeps.ts";

/** The path Meta posts its events to, one per app (`:app`, which secret signed them). */
export const metaEventsPath = "/api/platform-events/meta/:app";

/** The path TikTok posts its real-time comment webhook events to. */
export const tiktokEventsPath = "/api/platform-events/tiktok";

/**
 * What Peal reads of Meta's events: ids alone. The account (`entry[].id`,
 * a Page's or an Instagram account's id), and each message's id and
 * whether it was taken back. Anything else Meta sends is ignored, its text
 * included: an event is a nudge, never content.
 */
const MetaEvents = Schema.Struct({
  object: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
      id: Schema.Union([Schema.String, Schema.Number]),
      // When Meta sent it: milliseconds since the epoch, or seconds when too small to be milliseconds.
      time: Schema.optionalKey(Schema.Unknown),
      messaging: Schema.Struct({
        message: Schema.optionalKey(
          Schema.Struct({ mid: Schema.String, is_deleted: Schema.optionalKey(Schema.Boolean) }),
        ),
      }).pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
});
const decodeEvents = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([MetaEvents, Schema.Array(MetaEvents)])),
);

/** Meta retries a delivery for an hour at most: an entry sent more than a day ago was kept and sent again, and causes nothing. */
const maxEventAge = 24 * 60 * 60 * 1000;

/** Whether an entry was sent more than `maxEventAge` before `now`; an unreadable time is no time. */
const isStale = (time: unknown, now: DateTime.Utc): boolean => {
  const value =
    typeof time === "number" ? time : typeof time === "string" ? Number(time) : Number.NaN;
  if (!Number.isFinite(value)) return false;
  const millis = value < 100_000_000_000 ? value * 1000 : value;
  return DateTime.toEpochMillis(now) - millis > maxEventAge;
};

/** Whether `signature` (`sha256=<hex>`) is the body's HMAC under the app's secret. */
export const signedBy = (
  secret: Redacted.Redacted<string>,
  body: string,
  signature: string | undefined,
): boolean => {
  if (signature === undefined || !signature.startsWith("sha256=")) return false;
  const expected = Buffer.from(
    createHmac("sha256", Redacted.value(secret)).update(body).digest("hex"),
  );
  const given = Buffer.from(signature.slice("sha256=".length));
  return expected.length === given.length && timingSafeEqual(expected, given);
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
): boolean => {
  if (signature === undefined) return false;
  let timestamp: string | undefined;
  let receivedSig: string | undefined;
  for (const part of signature.split(",")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("t=")) timestamp = trimmed.slice(2);
    else if (trimmed.startsWith("s=")) receivedSig = trimmed.slice(2);
  }
  if (timestamp === undefined || receivedSig === undefined) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000);
  if (Math.abs(nowSeconds - seconds) > 300) return false;
  const expected = Buffer.from(
    createHmac("sha256", Redacted.value(secret)).update(`${timestamp}.${body}`).digest("hex"),
  );
  const given = Buffer.from(receivedSig);
  return expected.length === given.length && timingSafeEqual(expected, given);
};

/**
 * What Peal reads of TikTok webhook events: IDs and event type only — never
 * comment text, handles, or PII. An event triggers an authenticated read of
 * the affected video's thread via `TikTokInbox`.
 */
const TikTokContentIds = Schema.Struct({
  video_id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  item_id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
});
const decodeTikTokContent = Schema.decodeUnknownOption(Schema.fromJsonString(TikTokContentIds));

const TikTokWebhookEvent = Schema.Struct({
  event: Schema.String,
  user_openid: Schema.optionalKey(Schema.String),
  business_id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  create_time: Schema.optionalKey(Schema.Unknown),
  video_id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  item_id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  content: Schema.optionalKey(Schema.Union([Schema.String, TikTokContentIds])),
});
const decodeTikTokEvent = Schema.decodeUnknownOption(Schema.fromJsonString(TikTokWebhookEvent));

/**
 * Ingests one signed TikTok real-time comment webhook (`comment.update`):
 * reads only account and video IDs (zero comment text or PII), resolves or
 * attaches the thread for each connected TikTok account matching that ID, and
 * refreshes its comments immediately via `readOneThread`. Returns how many
 * threads were refreshed.
 */
export const receiveTikTokEvents = Effect.fn("Peal.Inbox.receiveTikTokEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const decoded = decodeTikTokEvent(body);
  if (Option.isNone(decoded)) return 0;
  const event = decoded.value;
  if (event.event !== "comment.update") return 0;
  if (isStale(event.create_time, now)) return 0;
  const accountPlatformId =
    event.business_id !== undefined
      ? String(event.business_id)
      : event.user_openid !== undefined
        ? event.user_openid
        : null;
  if (accountPlatformId === null || accountPlatformId === "") return 0;

  let videoId: string | null =
    event.video_id !== undefined
      ? String(event.video_id)
      : event.item_id !== undefined
        ? String(event.item_id)
        : null;
  if (videoId === null && event.content !== undefined) {
    const content =
      typeof event.content === "string"
        ? Option.getOrNull(decodeTikTokContent(event.content))
        : event.content;
    if (content?.video_id !== undefined) videoId = String(content.video_id);
    else if (content?.item_id !== undefined) videoId = String(content.item_id);
  }
  if (videoId === null || videoId === "") return 0;

  const directory = yield* AccountDirectory;
  const threads = yield* ThreadIndex;
  const socialAccounts = yield* SocialAccountsInternalApi.Client;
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
      yield* readOneThread(
        {
          threadId: existingRow.threadId,
          workspaceId: access.workspaceId,
          socialAccountId,
          postId: existingRow.postId,
          platform: "tiktok",
          platformPostId: existingRow.platformPostId,
          publishedAt: existingRow.publishedAt,
          nextReadAt: now,
          isAd: existingRow.isAd,
          adId: existingRow.adId,
        },
        now,
      );
      refreshed++;
    } else {
      const attached = yield* attachExternalThread({
        workspaceId: access.workspaceId,
        socialAccountId,
        platformPostId: videoId,
      });
      if (attached !== null) refreshed++;
    }
  }
  return refreshed;
});

/**
 * What one signed delivery of Meta's events does, in order, for each
 * social account of Peal's the account names (a Page may be connected in
 * several workspaces): the messages taken back are deleted from the
 * conversations' store at once, and the social account's next read of its
 * messages is brought to now (`NudgeMessages`, command id
 * `nudge:<socialAccountId>:<the instant, to ten seconds>`, so a burst of
 * events nudges once). A social account whose messages are off records
 * nothing. Answers how many social accounts it nudged.
 */
export const receiveMetaEvents = Effect.fn("Peal.Inbox.receiveMetaEvents")(function* (
  body: string,
  now: DateTime.Utc,
) {
  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const directory = yield* AccountDirectory;
  const store = yield* ConversationStore;
  const decoded = decodeEvents(body);
  if (Option.isNone(decoded)) return 0;
  const batches: ReadonlyArray<typeof MetaEvents.Type> =
    "entry" in decoded.value ? [decoded.value] : decoded.value;
  const slot = Math.floor(DateTime.toEpochMillis(now) / 10_000) * 10_000;
  let nudged = 0;
  for (const events of batches)
    for (const entry of events.entry) {
      const platform = events.object === "instagram" ? "instagram" : "facebook";
      if (isStale(entry.time, now)) continue;
      const taken = (entry.messaging ?? []).flatMap((each) =>
        each.message?.is_deleted === true ? [each.message.mid] : [],
      );
      for (const socialAccountId of yield* directory.of(platform, String(entry.id))) {
        if (taken.length > 0) yield* store.takeBack(socialAccountId, taken);
        yield* inbox
          .NudgeMessages({ socialAccountId }, { commandId: `nudge:${socialAccountId}:${slot}` })
          .pipe(Effect.orDie, Effect.provide(context));
        nudged++;
      }
    }
  return nudged;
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
          const secrets =
            app === "facebook"
              ? [meta.appSecret]
              : app === "instagram"
                ? [meta.instagramSecret ?? null, meta.appSecret].filter((each) => each !== null)
                : [];
          if (secrets.length === 0) return notFound;
          const signature = request.headers["x-hub-signature-256"];
          if (!secrets.some((secret) => signedBy(secret, body, signature)))
            return HttpServerResponse.empty({ status: 401 });
          yield* receiveMetaEvents(body, yield* DateTime.now);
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
          if (!signedByTikTok(tiktok.webhookSecret, body, signature, now))
            return HttpServerResponse.empty({ status: 401 });
          yield* receiveTikTokEvents(body, now);
          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
    );
  }),
);
