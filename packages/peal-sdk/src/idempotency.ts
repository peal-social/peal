// The idempotency key `createPeal`'s client adds to a changing request
// sent without one.

const changing = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * The bulk import takes its key from the header before the body's
 * `importKey`: a key drawn here would hide the `importKey` a caller retries
 * under, so it gets none.
 */
const bulkImport = "/api/v1/posts/bulk-import";

/** What the interceptor reads of a call: the path template of its operation. */
export interface RequestTarget {
  readonly url: string;
}

/**
 * Adds a random `idempotency-key` to a POST, PUT, PATCH or DELETE request
 * that has none, except a bulk import. A key the caller set, in any case,
 * is kept as it is.
 */
export const addIdempotencyKey = (
  request: Request,
  target: RequestTarget
): Request => {
  if (
    changing.has(request.method) &&
    target.url !== bulkImport &&
    !request.headers.has("idempotency-key")
  ) {
    request.headers.set("idempotency-key", crypto.randomUUID());
  }

  return request;
};
