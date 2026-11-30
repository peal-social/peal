import * as Schema from "effect/Schema";

// The contract's errors, copied from packages/peal-contract/src
// (error-envelope.ts, forbidden.ts, invalid-date-range.ts,
// short-link-not-found.ts) and the workspace header (workspace-header.ts).

export const errorEnvelope = {
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  requestId: Schema.optionalKey(Schema.String),
};

/** The credentials are valid, but do not allow this. */
export class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Forbidden",
  {
    ...errorEnvelope,
    // The contract types it with its PermissionSchema literals.
    permission: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.Literals(["missingPermission", "wrongWorkspace"])),
  },
  { httpApiStatus: 403 },
) {}

/** No credentials, or none the server accepts (the contract's Authentication middleware). */
export class Unauthenticated extends Schema.TaggedError<Unauthenticated>()(
  "Unauthenticated",
  { ...errorEnvelope },
  { httpApiStatus: 401 },
) {}

export class InvalidDateRange extends Schema.TaggedError<InvalidDateRange>()(
  "InvalidDateRange",
  { ...errorEnvelope },
  { httpApiStatus: 400 },
) {}

export class ShortLinkNotFound extends Schema.TaggedError<ShortLinkNotFound>()(
  "ShortLinkNotFound",
  { ...errorEnvelope },
  { httpApiStatus: 404, description: "The workspace has no short link with this code." },
) {}

/** The workspace a request acts in, by id: optional, as a credential bound to one acts in its own. */
export const workspaceHeaders = { "peal-workspace": Schema.optionalKey(Schema.String) };
