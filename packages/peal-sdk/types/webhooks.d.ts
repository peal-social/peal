import type { WebhookEvent } from "./generated/types.gen.ts";
/** A value JSON can hold. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
/**
 * The body of any delivery, whatever its type: what the Standard Webhooks
 * specification has a payload hold, with Peal's own fields beside it.
 * `verifyWebhook` returns a `WebhookEvent`, typed by its `type`; read an
 * event through this type in a `default:` branch. It fits every event,
 * including a type a newer server sends that this SDK does not list.
 *
 * - `id` is the event's id, also sent as `webhook-id`. Deliveries can
 *   arrive more than once: deduplicate by it.
 * - `type` is one of the event types an endpoint subscribes to, or
 *   `webhook.test` for the test event sent without a type. Types are added
 *   over time, so a newer server can send one this version does not list.
 * - `timestamp` is when the event happened, in ISO 8601.
 * - `version` is the version of `data`'s shape.
 * - `workspaceExternalId` is null for now.
 * - `sample` is `true` on a made-up event of a type sent by a test with
 *   that type (and its resends), and absent on every other event,
 *   `webhook.test` included. Never act on a sample.
 * - `data` holds the workspace's id and the event's own fields, listed in
 *   the docs' webhook events catalogue.
 */
export interface AnyWebhookEvent {
    readonly id: string;
    readonly type: string;
    readonly timestamp: string;
    readonly version: number;
    readonly workspaceExternalId: string | null;
    readonly sample?: true;
    readonly data: {
        readonly workspaceId: string;
        readonly [field: string]: JsonValue | undefined;
    };
}
/** The event of one type, or of a few: `WebhookEventOf<"post.published">`. */
export type WebhookEventOf<T extends WebhookEvent["type"]> = Extract<WebhookEvent, {
    type: T;
}>;
/** Headers read by name: a `Headers` of any implementation, a fetch polyfill's among them. */
export interface HeadersReadByName {
    readonly get: (name: string) => string | null;
}
/** A request's headers: a `Headers`, or a record such as Node's `IncomingHttpHeaders`. */
export type WebhookHeaders = Headers | HeadersReadByName | Readonly<Record<string, string | readonly string[] | undefined>>;
export interface VerifyWebhookOptions {
    /** The endpoint's signing secret, `whsec_` and the base64 of its key. The prefix may be left out. */
    readonly secret: string;
    /** The request's headers, where `webhook-id`, `webhook-timestamp` and `webhook-signature` are read. */
    readonly headers: WebhookHeaders;
    /** The body exactly as it was received, as text or as bytes: never JSON parsed and written again. */
    readonly body: string | Uint8Array;
    /** How far `webhook-timestamp` may be from now, before or after, in seconds (default: `300`). */
    readonly toleranceSeconds?: number;
    /** The time to check the timestamp against (default: the current time). */
    readonly now?: Date;
}
/** How far a delivery's timestamp may be from now by default, in seconds. */
export declare const defaultWebhookTolerance = 300;
/**
 * Checks that a delivery comes from Peal and returns its event. Pass the
 * body exactly as received (`await request.text()`, or the bytes a raw body
 * parser gives), since the signature covers it byte for byte.
 *
 * The delivery is accepted when `webhook-timestamp` is within
 * `toleranceSeconds` of now and one of the `v1` signatures in
 * `webhook-signature` is the HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>`
 * under the secret. After a secret is rotated, deliveries carry one
 * signature per secret still signing, so the old and the new secret both
 * verify while both sign.
 *
 * The event comes back typed by its `type`, so a `switch` on it narrows
 * `data` to that type's fields. Only the signature and the envelope (`id`,
 * `type`, `timestamp`, `version`, `workspaceExternalId`, `sample` and
 * `data.workspaceId`) are checked, never each type's fields: the type is
 * what Peal's server writes, not a check of the body. An event of a type
 * this version does not list still verifies, and reaches a `default:`
 * branch, where you read it as an `AnyWebhookEvent`.
 *
 * Uses only the Web Crypto API, so it runs on Node.js, Bun, Deno, workers
 * and browsers. Throws a `WebhookVerificationError` whose `code` says why a
 * delivery was refused.
 */
export declare const verifyWebhook: (options: VerifyWebhookOptions) => Promise<WebhookEvent>;
export interface SignWebhookOptions {
    /** The endpoint's signing secret, `whsec_` and the base64 of its key. The prefix may be left out. */
    readonly secret: string;
    /** The body to send, as text or bytes, exactly as the receiver will get it. */
    readonly body: string | Uint8Array;
    /** The delivery's id, sent as `webhook-id` (default: a random UUID). Pass the event's `id` to match a real delivery. */
    readonly id?: string;
    /** When it was signed (default: now). */
    readonly timestamp?: Date;
}
/**
 * The three headers of a signed delivery: a record, so it can be given
 * as is to `verifyWebhook`, to `new Headers(...)` or to a `Request`.
 */
export type SignedWebhookHeaders = Readonly<Record<"webhook-id" | "webhook-signature" | "webhook-timestamp", string>>;
/**
 * Signs a made-up delivery as Peal signs a real one, with one `v1`
 * signature under `secret`, and returns its three headers. Use it in the
 * tests of a webhook receiver: `verifyWebhook` accepts what it signs.
 * Throws a `WebhookVerificationError` (`invalid_secret`) for a secret that
 * is not base64, and a `RangeError` for an invalid `timestamp` or an `id`
 * that is empty or holds a space or a line break.
 */
export declare const signWebhook: (options: SignWebhookOptions) => Promise<SignedWebhookHeaders>;
