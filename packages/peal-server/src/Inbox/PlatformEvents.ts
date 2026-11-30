import type * as Domain from "@alchemy.run/domain";
import { createHmac, timingSafeEqual } from "node:crypto";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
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
      id: Schema.String,
      messaging: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            message: Schema.optionalKey(
              Schema.Struct({ mid: Schema.String, is_deleted: Schema.optionalKey(Schema.Boolean) }),
            ),
          }),
        ),
      ),
    }),
  ),
});
const decodeEvents = Schema.decodeUnknownOption(Schema.fromJsonString(MetaEvents));

/** Whether `signature` (`sha256=<hex>`) is the body's HMAC under the app's secret. */
export const signedBy = (secret: Redacted.Redacted<string>, body: string, signature: string | undefined): boolean => {
  if (signature === undefined || !signature.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", Redacted.value(secret)).update(body).digest("hex"));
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
export const receiveMetaEvents = Effect.fn("Peal.Inbox.receiveMetaEvents")(function* (body: string, now: DateTime.Utc) {
  const inbox = yield* InboxInternalApi.Client;
  const context = yield* Effect.context<Domain.Api.ClientKey<"inbox-internal">>();
  const directory = yield* AccountDirectory;
  const store = yield* ConversationStore;
  const events = decodeEvents(body);
  if (Option.isNone(events)) return 0;
  const platform = events.value.object === "instagram" ? "instagram" : "facebook";
  const slot = Math.floor(DateTime.toEpochMillis(now) / 10_000) * 10_000;
  let nudged = 0;
  for (const entry of events.value.entry) {
    const taken = (entry.messaging ?? []).flatMap((each) => (each.message?.is_deleted === true ? [each.message.mid] : []));
    for (const socialAccountId of yield* directory.of(platform, entry.id)) {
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
          return query.get("hub.mode") === "subscribe" && query.get("hub.verify_token") === Redacted.value(meta.verifyToken)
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
          if (!signedBy(meta.appSecret, body, request.headers["x-hub-signature-256"])) return HttpServerResponse.empty({ status: 401 });
          yield* receiveMetaEvents(body, yield* DateTime.now);
          return HttpServerResponse.empty({ status: 200 });
        }),
      ),
    );
  }),
);
