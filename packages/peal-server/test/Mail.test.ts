import { createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { AuthMail } from "../src/Auth/AuthMail.ts";
import { AuthMailLive } from "../src/Mail/AuthMailLive.ts";
import { type Email, Mailer } from "../src/Mail/Mailer.ts";
import { MailSettings } from "../src/Mail/MailSettings.ts";
import { ResendMailer } from "../src/Mail/ResendMailer.ts";
import { SmtpMailer } from "../src/Mail/SmtpMailer.ts";
import { type Answer, fakeHttp } from "./fakeHttp.ts";

const email: Email = {
  to: "someone@peal.example",
  subject: "Confirm your address",
  text: "Open the link.",
  html: "<p>Open the link.</p>",
  headers: { "List-Unsubscribe": "<https://peal.example/unsubscribe>" },
  idempotencyKey: "confirm-synthetic-1",
};

const resendAt = (url: string) =>
  ResendMailer({
    apiKey: Redacted.make("re_synthetic_server"),
    from: "Peal <noreply@peal.example>",
    apiBaseUrl: url,
  }).pipe(Layer.provide(FetchHttpClient.layer));

const sendThrough = (layer: Layer.Layer<Mailer>, message: Email) =>
  Effect.gen(function* () {
    const mailer = yield* Mailer;
    return yield* mailer.send(message);
  }).pipe(Effect.provide(layer));

describe("ResendMailer", () => {
  it.live(
    "sends one email through Resend's API with the server's key and the idempotency key",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(() => ({ status: 200, body: { id: "email-synthetic-1" } }));
        yield* sendThrough(resendAt(api.url), email);
        const [request] = api.received;
        assert.strictEqual(request?.method, "POST");
        assert.strictEqual(request?.path, "/emails");
        assert.strictEqual(request?.headers.authorization, "Bearer re_synthetic_server");
        assert.strictEqual(request?.headers["idempotency-key"], "confirm-synthetic-1");
        assert.deepStrictEqual(request?.body, {
          from: "Peal <noreply@peal.example>",
          to: ["someone@peal.example"],
          subject: "Confirm your address",
          text: "Open the link.",
          html: "<p>Open the link.</p>",
          headers: { "List-Unsubscribe": "<https://peal.example/unsubscribe>" },
        });
      }).pipe(Effect.scoped),
  );

  it.live("overrides from and passes reply_to when the email names them", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(() => ({ status: 200, body: { id: "email-synthetic-2" } }));
      yield* sendThrough(resendAt(api.url), {
        ...email,
        from: "Ada from Peal <ada@peal.example>",
        replyTo: "support@peal.example",
      });
      const [request] = api.received;
      assert.deepStrictEqual(request?.body, {
        from: "Ada from Peal <ada@peal.example>",
        reply_to: "support@peal.example",
        to: ["someone@peal.example"],
        subject: "Confirm your address",
        text: "Open the link.",
        html: "<p>Open the link.</p>",
        headers: { "List-Unsubscribe": "<https://peal.example/unsubscribe>" },
      });
    }).pipe(Effect.scoped),
  );

  const refusal = (answer: Answer) =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(() => answer);
      return yield* sendThrough(resendAt(api.url), email).pipe(Effect.flip);
    }).pipe(Effect.scoped);

  it.live("tells a refused sender from a spent quota", () =>
    Effect.gen(function* () {
      const unverified = yield* refusal({
        status: 403,
        body: {
          statusCode: 403,
          name: "validation_error",
          message: "The peal.example domain is not verified.",
        },
      });
      assert.strictEqual(unverified._tag, "MailDeliveryFailed");
      assert.isFalse(unverified.retryable);
      assert.strictEqual((unverified.cause as { _tag: string })._tag, "UnverifiedSender");

      const quota = yield* refusal({
        status: 429,
        body: {
          statusCode: 429,
          name: "daily_quota_exceeded",
          message: "You have reached your daily email sending quota.",
        },
      });
      assert.isTrue(quota.retryable);
      assert.strictEqual((quota.cause as { _tag: string })._tag, "DailyQuotaExceeded");
    }),
  );
});

/** A minimal SMTP server: greets, takes one message per transaction, and keeps what it was given. */
const fakeSmtp = Effect.acquireRelease(
  Effect.promise(async () => {
    const messages: string[] = [];
    const server = createServer((socket: Socket) => {
      let data = false;
      let buffer = "";
      socket.write("220 fake.smtp ESMTP\r\n");
      socket.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        let end = buffer.indexOf("\r\n");
        while (end !== -1) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (data) {
            if (line === ".") {
              data = false;
              socket.write("250 queued\r\n");
            } else {
              messages.push(line);
            }
          } else if (/^(EHLO|HELO)/iu.test(line)) {
            socket.write("250 fake.smtp\r\n");
          } else if (/^DATA/iu.test(line)) {
            data = true;
            socket.write("354 go ahead\r\n");
          } else if (/^QUIT/iu.test(line)) {
            socket.end("221 bye\r\n");
          } else if (/^RCPT TO:<refused@/iu.test(line)) {
            socket.write("550 no such user\r\n");
          } else {
            socket.write("250 ok\r\n");
          }
          end = buffer.indexOf("\r\n");
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { server, messages, port: (server.address() as AddressInfo).port };
  }),
  ({ server }) => Effect.sync(() => server.close()),
);

describe("SmtpMailer", () => {
  it.live("sends through an SMTP server, and tells a refused address as not to be retried", () =>
    Effect.gen(function* () {
      const smtp = yield* fakeSmtp;
      const layer = SmtpMailer({
        url: Redacted.make(`smtp://127.0.0.1:${smtp.port}?ignoreTLS=true`),
        from: "Peal <noreply@peal.example>",
      });
      yield* sendThrough(layer, email);
      const message = smtp.messages.join("\n");
      assert.include(message, "Subject: Confirm your address");
      assert.include(message, "To: someone@peal.example");
      assert.include(message, "List-Unsubscribe: <https://peal.example/unsubscribe>");

      yield* sendThrough(layer, {
        ...email,
        from: "Ada from Peal <ada@peal.example>",
        replyTo: "support@peal.example",
      });
      const overrideMessage = smtp.messages.join("\n");
      assert.include(overrideMessage, "From: Ada from Peal <ada@peal.example>");
      assert.include(overrideMessage, "Reply-To: support@peal.example");

      const refused = yield* sendThrough(layer, { ...email, to: "refused@peal.example" }).pipe(
        Effect.flip,
      );
      assert.isFalse(refused.retryable);
    }).pipe(Effect.scoped),
  );
});

describe("MailSettings", () => {
  const read = (env: Record<string, string>) =>
    MailSettings.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

  it.effect("sends through Mailpit outside production, and through Resend when a key is set", () =>
    Effect.gen(function* () {
      const development = yield* read({});
      assert.strictEqual(development.transport._tag, "Smtp");
      assert.strictEqual(development.from, "Peal <noreply@peal.localhost>");

      const resend = yield* read({
        RESEND_API_KEY: "re_synthetic_server",
        MAIL_FROM: "Peal <notifications@peal.example>",
      });
      assert.strictEqual(resend.transport._tag, "Resend");
    }),
  );

  it.effect("refuses to start in production without a sender or a transport", () =>
    Effect.gen(function* () {
      const failure = yield* read({
        NODE_ENV: "production",
        RESEND_API_KEY: "re_synthetic_server",
      }).pipe(Effect.flip);
      assert.include(String(failure), "MAIL_FROM");
      const noTransport = yield* read({
        NODE_ENV: "production",
        MAIL_FROM: "Peal <n@peal.example>",
      }).pipe(Effect.flip);
      assert.include(String(noTransport), "SMTP_URL");
    }),
  );
});

describe("AuthMailLive", () => {
  it.effect("writes sign-in's message in the reader's language and sends it", () =>
    Effect.gen(function* () {
      const sent: Email[] = [];
      const recording = Layer.succeed(
        Mailer,
        Mailer.of({ send: (message) => Effect.sync(() => void sent.push(message)) }),
      );
      yield* Effect.gen(function* () {
        const mail = yield* AuthMail;
        yield* mail.send({
          _tag: "ConfirmEmail",
          to: "someone@peal.example",
          locale: "fr",
          url: "https://app.peal.example/confirm?token=synthetic",
        });
      }).pipe(
        Effect.provide(
          AuthMailLive.pipe(
            Layer.provide(recording),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ PUBLIC_URL: "https://app.peal.example" }),
              ),
            ),
          ),
        ),
      );
      const [message] = sent;
      assert.strictEqual(message?.to, "someone@peal.example");
      assert.isAbove(message?.subject.length ?? 0, 0);
      assert.include(message?.html, "https://app.peal.example/confirm?token=synthetic");
      assert.include(message?.html, "https://app.peal.example/api/email-assets/");
      assert.include(message?.text, "https://app.peal.example/confirm?token=synthetic");
    }),
  );
});
