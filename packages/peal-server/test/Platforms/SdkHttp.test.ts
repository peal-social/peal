import {
  Credentials as TelegramCredentials,
  check as checkTelegram,
} from "@distilled.cloud/telegram/Credentials";
import { Retry as TelegramRetry } from "@distilled.cloud/telegram/Retry";
import { sendDocument } from "@distilled.cloud/telegram/telegram";
import { Credentials as XCredentials } from "@distilled.cloud/x/Credentials";
import { Retry as XRetry } from "@distilled.cloud/x/Retry";
import { createPosts } from "@distilled.cloud/x/x";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { sdkFailureOf } from "../../src/Platforms/SdkFailure.ts";
import { noAnswerOf, withSdk } from "../../src/Platforms/SdkHttp.ts";
import { fakeHttp, type Handler, type Incoming } from "./fakeServers.ts";

// The SDKs over the guarded client, against fakes behind `PlatformHttp`: a
// JSON call carries the grant's bearer token, a multipart body keeps its
// boundary, a lost answer is seen once by the platform and surfaces as
// `lost`, an origin never reached as `unsent`, a 429 is never sent again,
// a redirect is never followed (a 308 that names no address is a resumable
// upload's "resume incomplete", which the SDK reads), and no trace header
// leaves. Synthetic tokens only.

const xOrigin = "https://api.x.test";
const telegramOrigin = "https://api.telegram.test";

/** A platform that keeps what it was sent and answers `reply`. */
const recording = (reply: Handler) => {
  const seen: Array<Incoming> = [];
  const handler: Handler = (request) => {
    seen.push(request);
    return reply(request);
  };
  return { seen, handler };
};

const posted = recording(() => ({
  status: 200,
  body: { data: { id: "1001", text: "synthetic post" } },
}));

const onX = withSdk(
  { credentials: XCredentials, retry: XRetry },
  { bearerToken: Redacted.make("synthetic-x-token"), baseUrl: xOrigin },
);

describe("SdkHttp", () => {
  it.effect(
    "a JSON call reaches the platform with the grant's bearer token, and no trace header",
    () =>
      Effect.gen(function* () {
        const x = recording(() => ({
          status: 200,
          body: { data: { id: "1001", text: "synthetic post" } },
        }));
        const http = fakeHttp({ [xOrigin]: x.handler });
        const answer = yield* createPosts({ text: "synthetic post" }).pipe(
          onX,
          // A span in force around the call: none of it may reach the platform.
          Effect.withSpan("synthetic-caller"),
          Effect.provide(http.layer),
        );
        assert.strictEqual(answer.data?.id, "1001");
        assert.strictEqual(x.seen.length, 1);
        const [request] = x.seen;
        assert.strictEqual(request?.method, "POST");
        assert.strictEqual(request?.path, "/2/tweets");
        assert.strictEqual(request?.headers["authorization"], "Bearer synthetic-x-token");
        assert.deepStrictEqual(request?.json, { text: "synthetic post" });
        const traced = Object.keys(request?.headers ?? {}).filter(
          (name) =>
            name === "traceparent" ||
            name === "tracestate" ||
            name === "b3" ||
            name.startsWith("x-b3-"),
        );
        assert.deepStrictEqual(traced, []);
      }),
  );

  it.effect("a multipart body arrives whole, with its boundary in the content type", () =>
    Effect.gen(function* () {
      const telegram = recording(() => ({
        status: 200,
        body: {
          ok: true,
          result: { message_id: 7, date: 1_764_547_200, chat: { id: -100, type: "channel" } },
        },
      }));
      const http = fakeHttp({ [telegramOrigin]: telegram.handler });
      const credentials = yield* checkTelegram({
        token: Redacted.make("123:synthetic-bot-token"),
        apiBaseUrl: telegramOrigin,
      });
      const document = new TextEncoder().encode("synthetic file body");
      const message = yield* sendDocument({ chat_id: -100, document }).pipe(
        withSdk({ credentials: TelegramCredentials, retry: TelegramRetry }, credentials),
        Effect.provide(http.layer),
      );
      assert.strictEqual(message.message_id, 7);
      const [request] = telegram.seen;
      assert.strictEqual(request?.path, "/bot123:synthetic-bot-token/sendDocument");
      const contentType = request?.headers["content-type"] ?? "";
      const boundary = /^multipart\/form-data; boundary=(.+)$/u.exec(contentType)?.[1];
      assert.isDefined(boundary);
      assert.include(request?.text, `--${boundary}`);
      assert.include(request?.text, "synthetic file body");
      assert.include(request?.text, 'name="chat_id"');
    }),
  );

  it.effect(
    "an answer lost after the platform acted is seen once there, and surfaces as lost",
    () =>
      Effect.gen(function* () {
        const x = recording(posted.handler);
        const http = fakeHttp({ [xOrigin]: x.handler });
        yield* http.next(xOrigin, () => true, "loseAnswer");
        const failure = yield* createPosts({ text: "synthetic post" }).pipe(
          onX,
          Effect.flip,
          Effect.provide(http.layer),
        );
        assert.strictEqual(x.seen.length, 1);
        assert.strictEqual(noAnswerOf(failure)?.sent, "lost");
      }),
  );

  it.effect("an origin never reached surfaces as unsent", () =>
    Effect.gen(function* () {
      const http = fakeHttp({});
      const failure = yield* createPosts({ text: "synthetic post" }).pipe(
        onX,
        Effect.flip,
        Effect.provide(http.layer),
      );
      assert.strictEqual(noAnswerOf(failure)?.sent, "unsent");
    }),
  );

  it.effect("a 429 is answered as the platform's, and never sent again", () =>
    Effect.gen(function* () {
      const x = recording(() => ({
        status: 429,
        body: { title: "Too Many Requests", type: "about:blank", status: 429 },
      }));
      const http = fakeHttp({ [xOrigin]: x.handler });
      const failure = yield* createPosts({ text: "synthetic post" }).pipe(
        onX,
        Effect.flip,
        Effect.provide(http.layer),
      );
      assert.strictEqual(failure._tag, "TooManyRequests");
      assert.strictEqual(x.seen.length, 1);
      assert.isUndefined(noAnswerOf(failure));
    }),
  );

  for (const status of [302, 307, 308]) {
    it.effect(
      `a ${status} is never followed: the call fails, and nothing reaches the address it names`,
      () =>
        Effect.gen(function* () {
          const elsewhere = recording(() => ({
            status: 200,
            body: { data: { id: "9009", text: "synthetic post" } },
          }));
          const x = recording(() => ({
            status,
            headers: { location: "https://elsewhere.test/2/tweets" },
          }));
          const http = fakeHttp({
            [xOrigin]: x.handler,
            "https://elsewhere.test": elsewhere.handler,
          });
          const failed = yield* createPosts({ text: "synthetic post" }).pipe(
            onX,
            Effect.result,
            Effect.provide(http.layer),
          );
          const failure = failed._tag === "Failure" ? sdkFailureOf(failed.failure) : null;
          assert.deepStrictEqual(failure?._tag === "Answered" ? failure.status : null, status);
          assert.strictEqual(x.seen.length, 1);
          assert.strictEqual(elsewhere.seen.length, 0);
        }),
    );
  }
});
