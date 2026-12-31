import * as Schema from "effect/Schema";

/** Canonical machine-readable API error codes across REST, SDK, MCP, and CLI. */
export const ApiErrorCode = Schema.Literals([
  "INVALID_REQUEST",
  "AMBIGUOUS_PROFILE",
  "UNAUTHORIZED",
  "FORBIDDEN_SCOPE",
  "HUMAN_SESSION_REQUIRED",
  "STEP_UP_AUTH_REQUIRED",
  "FEATURE_DISABLED",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_KEY_CONFLICT",
  "IDEMPOTENCY_KEY_REQUIRED",
  "DRIFT_DETECTED",
  "IDOR_ACCOUNT_MISMATCH",
  "TARGET_ALREADY_PUBLISHED",
  "PREFLIGHT_VALIDATION_FAILED",
  "SPEND_CEILING_EXCEEDED",
  "BUDGET_DELTA_EXCEEDED",
  "RATE_LIMITED",
  "AD_ACCOUNT_WRITE_CAP",
  "MEDIA_TRANSFER_INTERRUPTED",
  "INTERNAL_ERROR",
  "UPSTREAM_ERROR",
  "UPSTREAM_UNAVAILABLE",
]).annotate({
  description: "Canonical machine-readable Peal API error code.",
  identifier: "ApiErrorCode",
});
export type ApiErrorCode = typeof ApiErrorCode.Type;

/** Structured validation or upstream error detail item. */
export const ApiErrorDetail = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  field: Schema.optionalKey(Schema.String),
  message: Schema.String,
}).annotate({
  description: "Field-level or target-level error detail item.",
  identifier: "ApiErrorDetail",
});
export type ApiErrorDetail = typeof ApiErrorDetail.Type;

/** Structured schema validation failure with request location, field path, and accepted literals. */
export const ApiFieldIssue = Schema.Struct({
  accepted: Schema.optionalKey(
    Schema.Array(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
  ),
  code: Schema.optionalKey(Schema.String),
  field: Schema.String,
  location: Schema.Literals(["params", "headers", "query", "payload", "body"]),
  message: Schema.String,
}).annotate({
  description: "Field-level request schema validation issue with optional accepted literal hints.",
  identifier: "ApiFieldIssue",
});
export type ApiFieldIssue = typeof ApiFieldIssue.Type;

/** Shared error object body inside `ApiErrorEnvelope` and REST error responses. */
export const ApiErrorBody = Schema.Struct({
  code: ApiErrorCode,
  details: Schema.optionalKey(Schema.Array(ApiErrorDetail)),
  fieldIssues: Schema.optionalKey(Schema.Array(ApiFieldIssue)),
  hint: Schema.optionalKey(Schema.String),
  message: Schema.NonEmptyString,
  requestId: Schema.optionalKey(Schema.String),
  retryAfterSeconds: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  retryable: Schema.Boolean,
  transient: Schema.optionalKey(Schema.Boolean),
});
export type ApiErrorBody = typeof ApiErrorBody.Type;

/** Canonical error envelope returned by all `/v1/*` REST endpoints. */
export const ApiErrorEnvelope = Schema.Struct({
  error: ApiErrorBody,
}).annotate({
  description: "Canonical structured Peal API error response envelope.",
  identifier: "ApiErrorEnvelope",
});
export type ApiErrorEnvelope = typeof ApiErrorEnvelope.Type;
