import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The visitor a request comes from, as the server saw it: the SHA-256 of
 * the address it came from, salted by the server, never the address. The
 * `VisitorCheck` middleware provides it to a visitor's command, whose
 * decision counts the write against that digest's window.
 */
export class Visitor extends Domain.RequestContext<Visitor>()(
  "Peal/Publishing/Visitor",
  Schema.Struct({ addressDigest: Schema.String.check(Schema.isMinLength(1)) }),
) {}
