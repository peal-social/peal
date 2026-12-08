// `verifyWebhook`: checks a delivery's Standard Webhooks signature with the
// Web Crypto API and reads the event it carries. `signWebhook` signs a
// made-up delivery the same way, to test a receiver.
import type { WebhookEvent } from "./generated/types.gen.ts";
import { randomKey } from "./idempotency.ts";
import { WebhookVerificationError } from "./webhook-verification-error.ts";

/** A value JSON can hold. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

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
export type WebhookEventOf<T extends WebhookEvent["type"]> = Extract<
  WebhookEvent,
  { type: T }
>;

/** Headers read by name: a `Headers` of any implementation, a fetch polyfill's among them. */
export interface HeadersReadByName {
  readonly get: (name: string) => string | null;
}

/** A request's headers: a `Headers`, or a record such as Node's `IncomingHttpHeaders`. */
export type WebhookHeaders =
  | Headers
  | HeadersReadByName
  | Readonly<Record<string, string | readonly string[] | undefined>>;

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
export const defaultWebhookTolerance = 300;

const secretPrefix = "whsec_";

const encoder = new TextEncoder();

const isText = (
  value: string | readonly string[] | undefined
): value is string => typeof value === "string";

/** Whether the headers read by name, as a `Headers` of any implementation does. */
const readsByName = (headers: WebhookHeaders): headers is HeadersReadByName =>
  "get" in headers && typeof headers.get === "function";

const headerOf = (headers: WebhookHeaders, name: string): string => {
  const found = readsByName(headers)
    ? (headers.get(name) ?? undefined)
    : Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];

  const value = isText(found) ? found : found?.[0];

  if (value === undefined || value.length === 0) {
    throw new WebhookVerificationError(
      "missing_header",
      `The delivery has no ${name} header.`
    );
  }

  return value;
};

// `undefined` for text that is not base64.
const bytesOf = (base64: string): Uint8Array<ArrayBuffer> | undefined => {
  try {
    return Uint8Array.from(
      atob(base64),
      (character) => character.codePointAt(0) ?? 0
    );
  } catch {
    return undefined;
  }
};

const timestampOf = (
  headers: WebhookHeaders,
  options: VerifyWebhookOptions
): string => {
  const timestamp = headerOf(headers, "webhook-timestamp");
  const seconds = Number(timestamp);

  if (!/^\d+$/u.test(timestamp) || !Number.isSafeInteger(seconds)) {
    throw new WebhookVerificationError(
      "invalid_timestamp",
      "The delivery's webhook-timestamp is not a whole number of seconds."
    );
  }

  const now = (options.now ?? new Date()).getTime() / 1000;
  const tolerance = options.toleranceSeconds ?? defaultWebhookTolerance;

  // A value that cannot be compared would let any timestamp through.
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError(
      "toleranceSeconds must be a non-negative finite number."
    );
  }

  if (!Number.isFinite(now)) {
    throw new RangeError("now must be a valid Date.");
  }

  if (Math.abs(now - seconds) > tolerance) {
    throw new WebhookVerificationError(
      "timestamp_out_of_range",
      "The delivery's webhook-timestamp is too far from now: it may be a replay."
    );
  }

  return timestamp;
};

const keyOf = (secret: string): Uint8Array<ArrayBuffer> => {
  const key = bytesOf(
    secret.startsWith(secretPrefix) ? secret.slice(secretPrefix.length) : secret
  );

  if (key === undefined || key.length === 0) {
    throw new WebhookVerificationError(
      "invalid_secret",
      "The secret is not a Peal signing secret (whsec_ followed by base64)."
    );
  }

  return key;
};

const hmacKey = async (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  await crypto.subtle.importKey(
    "raw",
    raw,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );

const macOf = async (
  key: CryptoKey,
  data: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.sign("HMAC", key, data));

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length &&
  left.every((byte, index) => byte === right[index]);

// The bytes signed: `<id>.<timestamp>.` and the body byte for byte.
const signedBytes = (
  id: string,
  timestamp: string,
  body: string | Uint8Array
): Uint8Array<ArrayBuffer> => {
  const prefix = encoder.encode(`${id}.${timestamp}.`);
  const rest = body instanceof Uint8Array ? body : encoder.encode(body);
  const signed = new Uint8Array(prefix.length + rest.length);
  signed.set(prefix);
  signed.set(rest, prefix.length);

  return signed;
};

/**
 * Whether one of the `v1,<base64>` entries is the expected MAC. Each side is
 * MACed again under a key drawn for this call and those are compared, so the
 * time a comparison takes depends on values nobody can predict, never on how
 * much of a forged signature matches. This holds on every runtime, whatever
 * its own comparisons do. Other versions are ignored, and an entry that is
 * not base64 matches nothing.
 */
const anyMatches = async (
  expected: Uint8Array<ArrayBuffer>,
  header: string
): Promise<boolean> => {
  const blind = await crypto.subtle.generateKey(
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );

  const target = await macOf(blind, expected);

  const given = header
    .split(" ")
    .filter((entry) => entry.startsWith("v1,"))
    .flatMap((entry) => {
      const mac = bytesOf(entry.slice("v1,".length));

      return mac === undefined ? [] : [mac];
    });

  const blinded = await Promise.all(
    given.map(async (mac) => await macOf(blind, mac))
  );

  return blinded.some((mac) => sameBytes(mac, target));
};

const isRecord = (
  value: unknown
): value is Readonly<Record<string, JsonValue>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The guard checks the envelope only, never each type's fields: the server
// writes every body through the schema `WebhookEvent` is generated from, and
// an event of a type this version does not list still passes.
const isWebhookEvent = (value: unknown): value is WebhookEvent =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.type === "string" &&
  typeof value.timestamp === "string" &&
  typeof value.version === "number" &&
  (value.workspaceExternalId === null ||
    typeof value.workspaceExternalId === "string") &&
  (value.sample === undefined || value.sample === true) &&
  isRecord(value.data) &&
  typeof value.data.workspaceId === "string";

const eventOf = (body: string | Uint8Array): WebhookEvent => {
  try {
    const text =
      body instanceof Uint8Array
        ? new TextDecoder("utf-8", { fatal: true }).decode(body)
        : body;

    const parsed: unknown = JSON.parse(text);

    if (isWebhookEvent(parsed)) {
      return parsed;
    }
  } catch {
    // Not UTF-8 or not JSON: refused below like any other body.
  }

  throw new WebhookVerificationError(
    "invalid_payload",
    "The delivery's body is not a Peal event."
  );
};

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
export const verifyWebhook = async (
  options: VerifyWebhookOptions
): Promise<WebhookEvent> => {
  const id = headerOf(options.headers, "webhook-id");
  const signatures = headerOf(options.headers, "webhook-signature");
  const timestamp = timestampOf(options.headers, options);
  const key = await hmacKey(keyOf(options.secret));
  const expected = await macOf(key, signedBytes(id, timestamp, options.body));

  if (!(await anyMatches(expected, signatures))) {
    throw new WebhookVerificationError(
      "invalid_signature",
      "No signature of the delivery matches the secret."
    );
  }

  return eventOf(options.body);
};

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
export type SignedWebhookHeaders = Readonly<
  Record<"webhook-id" | "webhook-signature" | "webhook-timestamp", string>
>;

const base64Of = (bytes: Uint8Array): string =>
  btoa(String.fromCodePoint(...bytes));

/** The delivery id to sign: the one given, else a random UUID. */
const deliveryIdOf = (id: string | undefined): string => {
  const chosen = id ?? randomKey();

  if (chosen === undefined) {
    throw new Error("signWebhook needs the Web Crypto API to draw an id.");
  }

  if (chosen.length === 0 || /\s/u.test(chosen)) {
    throw new RangeError("id must be text with no space or line break.");
  }

  return chosen;
};

/** Whole seconds since 1970, as `webhook-timestamp` holds them. */
const secondsOf = (timestamp: Date): string => {
  const ms = timestamp.getTime();

  if (!Number.isFinite(ms)) {
    throw new RangeError("timestamp must be a valid Date.");
  }

  return String(Math.floor(ms / 1000));
};

/**
 * Signs a made-up delivery as Peal signs a real one, with one `v1`
 * signature under `secret`, and returns its three headers. Use it in the
 * tests of a webhook receiver: `verifyWebhook` accepts what it signs.
 * Throws a `WebhookVerificationError` (`invalid_secret`) for a secret that
 * is not base64, and a `RangeError` for an invalid `timestamp` or an `id`
 * that is empty or holds a space or a line break.
 */
export const signWebhook = async (
  options: SignWebhookOptions
): Promise<SignedWebhookHeaders> => {
  const id = deliveryIdOf(options.id);
  const timestamp = secondsOf(options.timestamp ?? new Date());
  const key = await hmacKey(keyOf(options.secret));
  const mac = await macOf(key, signedBytes(id, timestamp, options.body));

  return {
    "webhook-id": id,
    "webhook-signature": `v1,${base64Of(mac)}`,
    "webhook-timestamp": timestamp,
  };
};
