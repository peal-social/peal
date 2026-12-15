import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

export class NotSignedIn extends Domain.Rejection("NotSignedIn") {}

export class Forbidden extends Domain.Rejection("Forbidden", {
  reason: Schema.String,
}) {}

export class HumanSessionRequired extends Domain.Rejection("HumanSessionRequired", {
  action: Schema.String,
}) {}
