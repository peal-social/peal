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
import { AccountDirectory } from "./AccountDirectory.ts";
import { InboxSettings } from "./InboxSettings.ts";

/** The path Meta posts its events to, one per app (`:app`, which secret signed them). */
export const metaEventsPath = "/api/platform-events/meta/:app";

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
    );
  }),
);
