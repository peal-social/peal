import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import { signingAt } from "peal-domain-webhooks/Endpoint/Secret";
import { originOf } from "peal-domain-webhooks/Endpoint/Url";
import { requestTimeout } from "peal-domain-webhooks/Limits";
import { type Outcome, Receivers } from "peal-domain-webhooks/Receivers.external";
import { webhookDeliveries, webhookDeliveryDuration } from "../DomainMetrics.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { excerptOf, signedContent, signedHeaders } from "./Signature.ts";
import { WebhookVault } from "./WebhookVault.ts";

/** The most of a receiver's answer read: a megabyte. */
export const maxAnswerBytes = 1_048_576;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: false });

/**
 * The model's `Receivers` on the guarded public HTTP client: one signed
 * POST of the body as it is. The endpoint's own headers go first, opened
 * for the address's origin only, and Peal's after them, so none replaces
 * one of Peal's. Before the request the address is resolved and checked
 * and the request goes to the address checked (`PublicHttp`); no redirect
 * is followed; the answer is read up to a megabyte; `requestTimeout` (15
 * seconds) covers the whole exchange; no trace context is sent and the
 * spans are off. Nothing of the address, the body, the headers or the
 * answer is logged: of an answer it keeps the status, and of one that is
 * not a 2xx a cleaned excerpt.
 */
export const ReceiversLive = Receivers.toLayer(
  Effect.gen(function* () {
    const http = yield* PublicHttp;
    const vault = yield* WebhookVault;

    return {
      send: ({ endpointId, url, eventId, body, secret, headerSetId }) =>
        Effect.gen(function* () {
          const at = yield* DateTime.now;
          const timestamp = Math.floor(DateTime.toEpochMillis(at) / 1000);
          const macs = yield* vault.macs(
            endpointId,
            signingAt(secret, at),
            signedContent(eventId, timestamp, body),
          );
          const own =
            headerSetId === null
              ? []
              : yield* vault.openHeaders(endpointId, headerSetId, originOf(url));
          const started = yield* Clock.currentTimeMillis;
          const outcome = yield* http
            .send({
              url: new URL(url),
              method: "POST",
              headers: {
                ...Object.fromEntries(own.map(({ name, value }) => [name.toLowerCase(), value])),
                "content-type": "application/json",
                "user-agent": "Peal-Webhooks",
                ...signedHeaders(eventId, timestamp, macs),
              },
              body: encoder.encode(body),
              maxBytes: maxAnswerBytes,
              timeout: requestTimeout,
            })
            .pipe(
              Effect.map((answer): Outcome => ({
                _tag: "Answered",
                status: answer.status,
                excerpt:
                  answer.status >= 200 && answer.status < 300
                    ? null
                    : excerptOf(decoder.decode(answer.body)),
              })),
              Effect.catchTags({
                OutboundRefused: (refused) =>
                  Effect.succeed<Outcome>({
                    _tag: "Unanswered",
                    // A lookup failing for now is not a refusal: the next attempt looks again.
                    reason: refused.reason === "lookupFailed" ? "connection" : "refused",
                  }),
                TransportFailed: () =>
                  Effect.succeed<Outcome>({ _tag: "Unanswered", reason: "connection" }),
                OutboundTimedOut: () =>
                  Effect.succeed<Outcome>({ _tag: "Unanswered", reason: "timeout" }),
              }),
            );
          const ended = yield* Clock.currentTimeMillis;
          const durationMs = Math.max(0, Math.round(ended - started));
          let metricOutcome: string;
          if (outcome._tag === "Answered") {
            metricOutcome = outcome.status >= 200 && outcome.status < 300 ? "ok" : "failed";
          } else {
            metricOutcome = outcome.reason;
          }
          yield* Effect.all(
            [
              Metric.update(
                Metric.withAttributes(webhookDeliveries, { outcome: metricOutcome }),
                1,
              ),
              Metric.update(webhookDeliveryDuration, durationMs / 1000),
            ],
            { concurrency: 1, discard: true },
          );

          return { at, durationMs, outcome };
        }).pipe(Effect.withTracerEnabled(false)),
    };
  }),
);
