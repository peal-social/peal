// The error `verifyWebhook` throws.

/**
 * Why a delivery was refused: a Peal header is missing
 * (`missing_header`), `webhook-timestamp` is not a whole number of seconds
 * (`invalid_timestamp`) or is too far from now (`timestamp_out_of_range`),
 * the secret is not base64 (`invalid_secret`), no signature matches
 * (`invalid_signature`), or the signed body is not an event
 * (`invalid_payload`).
 */
export type WebhookVerificationErrorCode =
  | "missing_header"
  | "invalid_timestamp"
  | "timestamp_out_of_range"
  | "invalid_secret"
  | "invalid_signature"
  | "invalid_payload";

/** Error thrown by `verifyWebhook` when a delivery cannot be trusted or read. */
export class WebhookVerificationError extends Error {
  readonly code: WebhookVerificationErrorCode;

  constructor(code: WebhookVerificationErrorCode, message: string) {
    super(message);
    this.name = "WebhookVerificationError";
    this.code = code;
  }
}
