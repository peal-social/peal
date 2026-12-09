// The error `uploadMedia` throws.
import type { Media } from "./generated/types.gen.ts";

export type UploadMediaErrorCode =
  | "api_error"
  | "transfer_failed"
  | "media_rejected"
  | "probe_failed"
  | "timeout";

export interface UploadMediaErrorDetails {
  readonly code: UploadMediaErrorCode;
  /** Undefined when `media.create` itself failed. */
  readonly mediaId?: string;
  /** The API error's `code`, for `api_error` and for `media_rejected` from `media.complete`. */
  readonly apiCode?: string;
  /** The HTTP status of the API's or the bucket's answer; null when no answer came. */
  readonly httpStatus?: number | null;
  readonly requestId?: string;
  /** The part that failed, for `transfer_failed`; null for a single request. */
  readonly partNumber?: number | null;
  /** The media's last status, for `timeout`. */
  readonly status?: string;
  readonly rejection?: Media["rejection"];
  readonly probeFailure?: string | null;
  readonly cause?: unknown;
}

/**
 * Error thrown by `uploadMedia`. `code` says what failed: `api_error` (a
 * call to the API was refused or failed), `transfer_failed` (a request to
 * the bucket failed after its attempts), `media_rejected`, `probe_failed`
 * or `timeout` (the file did not become ready). `mediaId` is set once the
 * media was created.
 */
export class UploadMediaError extends Error {
  readonly code: UploadMediaErrorCode;
  readonly mediaId?: string;
  readonly apiCode?: string;
  readonly httpStatus?: number | null;
  readonly requestId?: string;
  readonly partNumber?: number | null;
  readonly status?: string;
  readonly rejection?: Media["rejection"];
  readonly probeFailure?: string | null;

  constructor(message: string, details: UploadMediaErrorDetails) {
    super(
      message,
      details.cause === undefined ? undefined : { cause: details.cause }
    );
    this.name = "UploadMediaError";
    this.code = details.code;
    this.mediaId = details.mediaId;
    this.apiCode = details.apiCode;
    this.httpStatus = details.httpStatus;
    this.requestId = details.requestId;
    this.partNumber = details.partNumber;
    this.status = details.status;
    this.rejection = details.rejection;
    this.probeFailure = details.probeFailure;
  }
}
