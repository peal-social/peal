// Pure zero-dependency Standard Webhooks HMAC-SHA256 verifier for `@peal-social/sdk`.
// Works identically in Node 18+, Bun, Deno, and Cloudflare Workers via Web Crypto API.
// Custom wrapper ergonomics for Standard Webhooks verification.

export interface StandardWebhookHeaders {
  readonly [key: string]: string | undefined;
  readonly "webhook-id"?: string | undefined;
  readonly "webhook-signature"?: string | undefined;
  readonly "webhook-timestamp"?: string | undefined;
}

export type PealWebhookDataValue =
  | string
  | number
  | boolean
  | null
  | readonly PealWebhookDataValue[]
  | { readonly [key: string]: PealWebhookDataValue };

export interface VerifiedPealWebhookEvent {
  readonly data: Readonly<Record<string, PealWebhookDataValue>>;
  readonly event_id: string;
  readonly timestamp: number;
  readonly type: string;
}

export interface VerifyWebhookOptions {
  /** Override current Unix timestamp in seconds (primarily for deterministic testing). */
  readonly nowSeconds?: number;
  /** Maximum clock skew / replay tolerance in seconds (default: 300s / 5 minutes). */
  readonly toleranceSeconds?: number;
}

export class PealWebhookVerificationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "PealWebhookVerificationError";
  }
}

const getHeader = (
  headers: StandardWebhookHeaders | Headers,
  name: "webhook-id" | "webhook-timestamp" | "webhook-signature"
): string | undefined => {
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }

  const direct = headers[name];

  if (direct !== undefined) {
    return direct;
  }

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) {
      return value;
    }
  }

  return undefined;
};

const decodeBase64Bytes = (encoded: string): Uint8Array<ArrayBuffer> | null => {
  try {
    const binary = globalThis.atob(encoded);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);

    for (let idx = 0; idx < binary.length; idx += 1) {
      bytes[idx] = binary.codePointAt(idx) ?? 0;
    }

    return bytes;
  } catch {
    return null;
  }
};

const decodeSecretBytes = (secret: string): Uint8Array<ArrayBuffer> => {
  const encoder = new TextEncoder();

  if (secret.startsWith("whsec_")) {
    const rawPart = secret.slice("whsec_".length).trim();

    if (rawPart.length === 0) {
      throw new PealWebhookVerificationError("Webhook secret is required");
    }

    const decoded = decodeBase64Bytes(rawPart);

    if (decoded !== null) {
      if (decoded.length === 0) {
        throw new PealWebhookVerificationError("Webhook secret is required");
      }

      return decoded;
    }
  }

  return encoder.encode(secret);
};

const validateTimestampWithinWindow = (
  webhookTimestamp: string,
  options: VerifyWebhookOptions
): void => {
  if (!/^\d+$/u.test(webhookTimestamp)) {
    throw new PealWebhookVerificationError("Invalid webhook-timestamp header");
  }

  const parsedTimestamp = Number(webhookTimestamp);

  if (!Number.isSafeInteger(parsedTimestamp)) {
    throw new PealWebhookVerificationError("Invalid webhook-timestamp header");
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds = options.toleranceSeconds ?? 300;

  if (!Number.isFinite(nowSeconds)) {
    throw new PealWebhookVerificationError("Invalid nowSeconds option");
  }

  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
    throw new PealWebhookVerificationError("Invalid toleranceSeconds option");
  }

  if (Math.abs(nowSeconds - parsedTimestamp) > toleranceSeconds) {
    throw new PealWebhookVerificationError(
      `Webhook timestamp outside ${String(toleranceSeconds)}s tolerance window`
    );
  }
};

/**
 * Verifies Peal Standard Webhooks HMAC-SHA256 signature headers (`webhook-id`,
 * `webhook-timestamp`, `webhook-signature` with `v1,<base64>` and rotation support)
 * using Web Crypto's constant-time `crypto.subtle.verify`.
 */
export const verifyStandardWebhookSignature = async (
  rawBody: string,
  headers: StandardWebhookHeaders | Headers,
  secret: string,
  options: VerifyWebhookOptions = {}
): Promise<boolean> => {
  if (secret.trim().length === 0) {
    throw new PealWebhookVerificationError("Webhook secret is required");
  }

  const webhookId = getHeader(headers, "webhook-id")?.trim();
  const webhookTimestamp = getHeader(headers, "webhook-timestamp")?.trim();
  const webhookSignature = getHeader(headers, "webhook-signature")?.trim();

  if (
    webhookId === undefined ||
    webhookId.length === 0 ||
    webhookTimestamp === undefined ||
    webhookTimestamp.length === 0 ||
    webhookSignature === undefined ||
    webhookSignature.length === 0
  ) {
    throw new PealWebhookVerificationError(
      "Missing Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)"
    );
  }

  validateTimestampWithinWindow(webhookTimestamp, options);

  const candidates = webhookSignature
    .split(/\s+/u)
    .map((token) => token.trim())
    .filter((token) => token.startsWith("v1,"));

  if (candidates.length === 0) {
    throw new PealWebhookVerificationError(
      "No v1 signature found in webhook-signature header"
    );
  }

  const encoder = new TextEncoder();

  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    decodeSecretBytes(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["verify"]
  );

  const signedBytes = encoder.encode(
    `${webhookId}.${webhookTimestamp}.${rawBody}`
  );

  const checks = candidates.map(async (candidate) => {
    const candidateBytes = decodeBase64Bytes(candidate.slice(3));

    if (candidateBytes === null) {
      return false;
    }

    return await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      candidateBytes,
      signedBytes
    );
  });

  const results = await Promise.all(checks);

  return results.some(Boolean);
};

const isVerifiedEvent = (value: unknown): value is VerifiedPealWebhookEvent => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  return (
    "event_id" in value &&
    typeof value.event_id === "string" &&
    value.event_id.trim().length > 0 &&
    "type" in value &&
    typeof value.type === "string" &&
    value.type.trim().length > 0 &&
    "timestamp" in value &&
    typeof value.timestamp === "number" &&
    Number.isSafeInteger(value.timestamp) &&
    "data" in value &&
    typeof value.data === "object" &&
    value.data !== null &&
    !Array.isArray(value.data)
  );
};

/**
 * Verifies the Standard Webhooks signature and parses the verified Peal event envelope.
 * Throws `PealWebhookVerificationError` on missing headers, replay expiry, or bad signature.
 */
export const constructStandardWebhookEvent = async (
  rawBody: string,
  headers: StandardWebhookHeaders | Headers,
  secret: string,
  options: VerifyWebhookOptions = {}
): Promise<VerifiedPealWebhookEvent> => {
  const valid = await verifyStandardWebhookSignature(
    rawBody,
    headers,
    secret,
    options
  );

  if (!valid) {
    throw new PealWebhookVerificationError(
      "Webhook signature verification failed"
    );
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new PealWebhookVerificationError("Webhook body is not valid JSON");
  }

  if (!isVerifiedEvent(parsed)) {
    throw new PealWebhookVerificationError(
      "Webhook payload does not match Peal Standard Webhooks envelope"
    );
  }

  return parsed;
};
