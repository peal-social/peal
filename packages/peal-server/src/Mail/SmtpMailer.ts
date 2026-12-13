import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { createTransport } from "nodemailer";
import { mailSends } from "../DomainMetrics.ts";
import { MailDeliveryFailed } from "./MailDeliveryFailed.ts";
import { Mailer } from "./Mailer.ts";

// An SMTP server replies 5xx for what will fail again (an unknown address,
// a refused sender) and 4xx for what may pass later; an error without a
// reply is the connection failing, which may pass too.
const decodeReply = Schema.decodeUnknownOption(Schema.Struct({ responseCode: Schema.Finite }));

const isRetryable = (cause: unknown) =>
  Option.match(decodeReply(cause), {
    onNone: () => true,
    onSome: ({ responseCode }) => responseCode < 500,
  });

/**
 * Sends through an SMTP server: Mailpit in development, or a self-hoster's
 * own (`smtp://user:password@host:587`, `smtps://` for TLS). The
 * connection is pooled and kept open between emails, as some servers take
 * seconds to greet a new one, and closed with the layer. SMTP has no
 * idempotency key: an email tried again after a lost reply may arrive twice.
 */
export const SmtpMailer = (options: {
  readonly url: Redacted.Redacted<string>;
  readonly from: string;
}) =>
  Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const transport = yield* Effect.acquireRelease(
        Effect.sync(() => createTransport({ pool: true, url: Redacted.value(options.url) })),
        (opened) => Effect.sync(() => opened.close()),
      );

      return Mailer.of({
        send: (email) =>
          Effect.tryPromise({
            try: () =>
              transport.sendMail({
                from: email.from ?? options.from,
                to: email.to,
                subject: email.subject,
                text: email.text,
                html: email.html,
                ...(email.replyTo === undefined ? {} : { replyTo: email.replyTo }),
                headers: { ...email.headers },
              }),
            catch: (cause) => MailDeliveryFailed.make({ cause, retryable: isRetryable(cause) }),
          }).pipe(
            Effect.asVoid,
            Effect.tap(() =>
              Metric.update(
                Metric.withAttributes(mailSends, { transport: "smtp", outcome: "ok" }),
                1,
              ),
            ),
            Effect.tapError((failed) =>
              Metric.update(
                Metric.withAttributes(mailSends, {
                  transport: "smtp",
                  outcome: failed.retryable ? "retryable_error" : "permanent_error",
                }),
                1,
              ),
            ),
            Effect.withSpan("Mailer.smtp"),
          ),
      });
    }),
  );
