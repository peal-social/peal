import * as Schema from "effect/Schema";
import { maxHeaders } from "../Limits.ts";

// The headers a receiver asks every delivery to carry, as a gateway in
// front of it may want a token: static, sent beside Peal's own and never in
// their place. The model keeps their names only. Their values are the
// receiver's secrets: the issuer seals them in the `Vault` as a set bound
// to the endpoint and to the origin of its address, and only the adapter
// opens them, to send.

export const maxHeaderNameLength = 64;

// An HTTP field name is a token (RFC 9110, section 5.1).
const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;

/**
 * Names an endpoint may not set, compared without case: those Peal sets
 * itself (`Host`, `Content-Type`, `Content-Length`, `User-Agent`), a
 * cookie, the fields that change how the message is delivered or framed
 * (`Connection`, `Keep-Alive`, `Proxy-Connection`: RFC 9110, 7.6.1; `TE`,
 * 10.1.4; `Trailer`, 6.6.2; `Upgrade`, 7.8; `Transfer-Encoding`, RFC 9112,
 * 6.1; `Expect`, RFC 9110, 10.1.1), and `Accept-Encoding` (12.5.3), which
 * changes how the answer the log keeps is encoded.
 */
export const refusedHeaderNames: ReadonlyArray<string> = [
  "accept-encoding",
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "expect",
  "host",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
];

/**
 * Prefixes no endpoint may set: `webhook-`, which the Standard Webhooks
 * specification keeps for the id, timestamp and signature, and `content-`,
 * the fields that describe the body Peal signs (RFC 9110, sections 8 and
 * 14.4).
 */
export const refusedHeaderPrefixes: ReadonlyArray<string> = ["content-", "webhook-"];

/** Whether an endpoint may set a header of this name. */
export const isAllowedName = (name: string): boolean => {
  const lowered = name.toLowerCase();
  return (
    name.length >= 1 &&
    name.length <= maxHeaderNameLength &&
    token.test(name) &&
    !refusedHeaderPrefixes.some((prefix) => lowered.startsWith(prefix)) &&
    !refusedHeaderNames.includes(lowered)
  );
};

/** How long a header's value may be, in characters. */
export const maxHeaderValueLength = 4096;

// A field value Peal sends as given (RFC 9110, section 5.5): visible ASCII,
// spaces and tabs, none at either end. No line break, no control character,
// nothing an HTTP client would refuse or fold.
const fieldValue = /^(?:[\x21-\x7E](?:[\x20\x21-\x7E\t]*[\x21-\x7E])?)$/u;

/**
 * Whether a header's value is one Peal sends: 1 to
 * {@link maxHeaderValueLength} characters of visible ASCII, spaces and
 * tabs, with no space or tab at either end. The model never holds a value;
 * whoever seals one checks it first.
 */
export const isFieldValue = (value: string): boolean =>
  value.length <= maxHeaderValueLength && fieldValue.test(value);

/** Whether no name comes twice, compared without case. */
export const namesOnce = (names: ReadonlyArray<string>): boolean =>
  new Set(names.map((name) => name.toLowerCase())).size === names.length;

/** Whether a list of names is one an endpoint may carry. */
export const areAllowed = (names: ReadonlyArray<string>): boolean =>
  names.length <= maxHeaders && namesOnce(names) && names.every(isAllowedName);

/** A set of header values the issuer sealed in the `Vault`, by its handle. */
export const HeaderSetId = Schema.NonEmptyString.pipe(Schema.brand("HeaderSetId"));
export type HeaderSetId = typeof HeaderSetId.Type;

/** An endpoint's headers: the sealed set, the names it holds, and the origin it was sealed for. */
export const Headers = Schema.Struct({
  setId: HeaderSetId,
  names: Schema.Array(Schema.String),
  origin: Schema.String,
});
export type Headers = typeof Headers.Type;

/**
 * A header named in a change: `given` when the issuer sealed a new value
 * for it in the new set, otherwise its value is the one the endpoint has
 * under that name, whatever its case, which the issuer copied into the new
 * set (the `Vault` refuses to copy a value sealed for another origin).
 */
export const HeaderChange = Schema.Struct({ name: Schema.String, given: Schema.Boolean });

/**
 * A change's whole list of headers, and the new set that holds their
 * values (no set for none), with the origin the issuer sealed the set for,
 * which must be the one the address has once changed, and the headers kept
 * without a value whose value the issuer copied into it. A header kept but
 * not copied (the issuer no longer had its value for that origin) is not
 * in the set, so the change is refused.
 */
export const HeadersChange = Schema.Struct({
  setId: Schema.NullOr(HeaderSetId),
  origin: Schema.NullOr(Schema.String),
  headers: Schema.Array(HeaderChange),
  copied: Schema.Array(Schema.String),
});
export type HeadersChange = typeof HeadersChange.Type;
