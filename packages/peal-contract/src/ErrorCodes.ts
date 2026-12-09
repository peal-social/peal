/**
 * An error's `code`: its tag in snake case (`PostNotFound` is
 * `post_not_found`). A tag never changes once published, so neither does
 * its code.
 */
export const errorCodeOf = (tag: string): string =>
  tag
    .replaceAll("OAuth", "Oauth")
    .replaceAll(/(?<lower>[a-z\d])(?<upper>[A-Z])/gu, "$<lower>_$<upper>")
    .replaceAll(/(?<acronym>[A-Z]+)(?<word>[A-Z][a-z])/gu, "$<acronym>_$<word>")
    .toLowerCase();

/**
 * The errors any route can answer, whatever its endpoint declares: the
 * server writes them itself, in the same envelope. The first of a status
 * is what an answer of that status without a body becomes; a status
 * without an entry is answered as `http_<status>`.
 */
export const generalErrors = [
  {
    message:
      "The request could not be read as sent, because of a path spelled in a way Peal refuses (an encoded slash, a semicolon, a dot segment) or a body that could not be read whole. Nothing was done.",
    status: 400,
    tag: "BadRequest",
  },
  {
    message: "Nothing answers at this address: check the path and the method.",
    status: 404,
    tag: "NotFound",
  },
  { message: "This address does not take this method.", status: 405, tag: "MethodNotAllowed" },
  {
    message: "The request's body is larger than this endpoint takes.",
    status: 413,
    tag: "PayloadTooLarge",
  },
  {
    message:
      "The server failed to answer, and the failure was recorded. Quote `requestId` when reporting it. A request that changes something may or may not have been applied: read before sending it again. Unless the operation's description asks you to read first, you can instead send it again under the same idempotency key.",
    status: 500,
    tag: "InternalError",
  },
  {
    message:
      "The server cannot answer for now. Try again shortly, under the same idempotency key where you sent one.",
    status: 503,
    tag: "ServiceUnavailable",
  },
] as const satisfies ReadonlyArray<{
  readonly message: string;
  readonly status: number;
  readonly tag: string;
}>;
