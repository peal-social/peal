import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { EndpointId } from "./Endpoint/Endpoint.id.ts";
import { HeaderSetId } from "./Endpoint/Headers.ts";
import { Secret } from "./Endpoint/Secret.ts";
import { Url } from "./Endpoint/Url.ts";
import { EventId } from "./Event/Event.id.ts";

/**
 * How one attempt ended: the receiver answered with a status, and, when
 * that is not a success, the start of what it said (one cleaned line, 256
 * characters at most); or no answer came: none within the time allowed
 * (`timeout`), the connection could not be made or broke (`connection`),
 * or Peal did not send it because the address now leads to a host that is
 * not public or to Peal itself (`refused`).
 */
export const Outcome = Schema.Union([
  Schema.TaggedStruct("Answered", { status: Schema.Int, excerpt: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Unanswered", {
    reason: Schema.Literals(["timeout", "connection", "refused"]),
  }),
]);
export type Outcome = typeof Outcome.Type;

/** Whether the receiver took the event: any 2xx answer. */
export const isSuccess = (outcome: Outcome): boolean =>
  outcome._tag === "Answered" && outcome.status >= 200 && outcome.status < 300;

/** Whether the receiver asked for no more deliveries: 410 Gone, which disables the endpoint. */
export const isGone = (outcome: Outcome): boolean =>
  outcome._tag === "Answered" && outcome.status === 410;

/**
 * A secret or a header value of the endpoint no longer opens (its key left
 * the keyring, or a header was sealed for another origin): nothing can be
 * signed or sent, and the delivery fails for good.
 */
export class NotConfigured extends Domain.Rejection(
  "NotConfigured",
  {},
  { description: "The endpoint's secret or one of its header values can no longer be opened." },
) {}

/**
 * The receivers' HTTPS endpoints. The server implements `send` on the
 * public HTTP client; the rules it must keep are the old outbound guard's
 * and transport's, which this model cannot check from where it stands:
 *
 * - Before every request, the host is looked up and every address it has
 *   must be public (no loopback, private, link-local, CGNAT, documentation,
 *   benchmarking, NAT64, 6to4, Teredo, site-local or other reserved range,
 *   IPv4 inside IPv6 judged as IPv4), unless the operator allows the host by
 *   name (`PEAL_OUTBOUND_ALLOWED_HOSTS`). A refused host is `Unanswered`
 *   with `refused`, nothing sent.
 * - Never Peal's own origin (`PUBLIC_URL`), compared without a trailing dot.
 * - HTTPS on the default port only; no redirect is followed (a 3xx is an
 *   answer); the answer is read up to a megabyte; no trace context is sent,
 *   and the adapter's spans are off, since the address may hold a secret.
 * - `requestTimeout` (15 seconds) for the whole exchange.
 * - The request is `POST url` with `body` as it is, `content-type:
 *   application/json`, `user-agent: Peal-Webhooks`, the endpoint's own
 *   headers opened from `headerSetId` for the address's origin only, and
 *   under them, so none replaces one of Peal's, `webhook-id` (`eventId`),
 *   `webhook-timestamp` (the attempt's time, in seconds) and
 *   `webhook-signature`: one `v1,<base64 HMAC-SHA256>` per secret that
 *   signs at the attempt's time (`signingAt(secret, at)`: the current one,
 *   and the one before the last rotation for a day after it), keyed with the bytes after `whsec_`, over
 *   `<eventId>.<timestamp>.<body>`, separated by spaces.
 * - Of an answer it keeps the status, and of one that is not a 2xx the
 *   excerpt. Never the address, the body, the headers or the answer in a
 *   log or a span.
 */
export class Receivers extends Domain.ExternalSystem(
  "Receivers",
  {
    send: {
      args: {
        endpointId: EndpointId,
        url: Url,
        eventId: EventId,
        body: Schema.String,
        secret: Secret,
        headerSetId: Schema.NullOr(HeaderSetId),
      },
      success: { at: Schema.DateTimeUtc, durationMs: Schema.Int, outcome: Outcome },
      error: NotConfigured,
    },
  },
  {
    description: "The endpoints' receivers: one signed POST of an event's body, and how it ended.",
  },
) {}
