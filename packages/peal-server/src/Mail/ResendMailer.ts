import * as Resend from "@distilled.cloud/resend";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import type * as Redacted from "effect/Redacted";
import { mailSends } from "../DomainMetrics.ts";
import { MailDeliveryFailed } from "./MailDeliveryFailed.ts";
import { Mailer } from "./Mailer.ts";

// What may pass if tried later: Resend's or the network's failures, a rate
// limit, a request with the same key still in flight, and a quota, which
// resets at midnight UTC. A refused sender, address or request will not.
const retryable: ReadonlySet<string> = new Set([
  "HttpClientError",
  "TooManyRequests",
  "InternalServerError",
  "BadGateway",
  "ServiceUnavailable",
  "GatewayTimeout",
  "IdempotentRequestInProgress",
  "DailyQuotaExceeded",
  "MonthlyQuotaExceeded",
]);

/**
 * Sends through Resend's API with `@distilled.cloud/resend` (`createEmail`),
 * with the server's own key: sending only, from its domain (the stacks'
 * `Resend.ApiKey`). The SDK retries a rate limit and Resend's own failures
 * a few times; what still fails comes back typed, and is told retryable or
 * not. The idempotency key makes a retried email go out once.
 */
export const ResendMailer = (options: {
  readonly apiKey: Redacted.Redacted<string>;
  readonly from: string;
  /** Resend's API unless another is named (a fake in tests). */
  readonly apiBaseUrl?: string;
}) =>
  Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const createEmail = yield* Resend.createEmail;

      return Mailer.of({
        send: (email) =>
          createEmail({
            from: email.from ?? options.from,
            to: [email.to],
            subject: email.subject,
            text: email.text,
            html: email.html,
            ...(email.replyTo === undefined ? {} : { reply_to: email.replyTo }),
            ...(email.headers === undefined ? {} : { headers: { ...email.headers } }),
            ...(email.idempotencyKey === undefined ? {} : { idempotencyKey: email.idempotencyKey }),
          }).pipe(
            Effect.asVoid,
            Effect.tap(() =>
              Metric.update(
                Metric.withAttributes(mailSends, { transport: "resend", outcome: "ok" }),
                1,
              ),
            ),
            Effect.mapError((cause) =>
              MailDeliveryFailed.make({ cause, retryable: retryable.has(cause._tag) }),
            ),
            Effect.tapError((failed) =>
              Metric.update(
                Metric.withAttributes(mailSends, {
                  transport: "resend",
                  outcome: failed.retryable ? "retryable_error" : "permanent_error",
                }),
                1,
              ),
            ),
            Effect.withSpan("Mailer.resend"),
          ),
      });
    }),
  ).pipe(
    Layer.provide(
      Resend.fromApiKey(
        options.apiBaseUrl === undefined
          ? { apiKey: options.apiKey }
          : { apiKey: options.apiKey, apiBaseUrl: options.apiBaseUrl },
      ),
    ),
  );
