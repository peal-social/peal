import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export class NotSignedIn extends Domain.Rejection("NotSignedIn", {}, { httpApiStatus: 401 }) {}

/** Peal couldn't look the caller up, so nobody can tell yet whether they are signed in. */
export class SignInCheckUnavailable extends Domain.Rejection(
  "SignInCheckUnavailable",
  { reason: Schema.String },
  { httpApiStatus: 503 },
) {}

export class Forbidden extends Domain.Rejection(
  "Forbidden",
  { reason: Schema.String },
  { httpApiStatus: 403 },
) {}

export class HumanSessionRequired extends Domain.Rejection(
  "HumanSessionRequired",
  { action: Schema.String },
  { httpApiStatus: 403 },
) {}
