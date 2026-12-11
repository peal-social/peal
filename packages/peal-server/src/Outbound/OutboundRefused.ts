import * as Schema from "effect/Schema";

/**
 * Why Peal does not send a request to an address someone chose:
 *
 * - `notHttps`: it is not HTTPS on the default port;
 * - `notPublic`: its host is, or resolves to, an address that is not
 *   public (loopback, private, link-local, reserved and the like);
 * - `ownServer`: it is Peal's own origin (`PUBLIC_URL`);
 * - `unknownHost`: its host name does not resolve;
 * - `lookupFailed`: resolving it failed for now; trying again may work.
 *
 * It names the host only, never the whole address, whose path or query
 * may hold a secret.
 */
export class OutboundRefused extends Schema.TaggedError<
  OutboundRefused,
  { readonly brand: unique symbol }
>()("OutboundRefused", {
  host: Schema.String,
  reason: Schema.Literals(["notHttps", "notPublic", "ownServer", "unknownHost", "lookupFailed"]),
}) {
  override get message(): string {
    return `Peal does not send requests to ${this.host} (${this.reason})`;
  }
}
