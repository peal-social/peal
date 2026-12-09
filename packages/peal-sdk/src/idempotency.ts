// The idempotency key `createPeal`'s client adds to a POST, a PUT or a
// PATCH sent without one. A DELETE needs none to be sent again.

/**
 * A bulk import gets no key: its body's `importKey` stays the only key the
 * import is known by, and the server keeps no idempotency record for it.
 */
const bulkImport = "/api/v1/posts/bulk-import";

/** What the interceptor reads of a call: the path template of its operation. */
export interface RequestTarget {
  readonly url: string;
}

const hex = (byte: number) => byte.toString(16).padStart(2, "0");

/** A random version 4 UUID built from `crypto.getRandomValues`. */
const builtKey = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // The version (4) and the variant (10xx), as RFC 9562 sets them.
  bytes[6] = 0x40 + ((bytes[6] ?? 0) % 0x10);
  bytes[8] = 0x80 + ((bytes[8] ?? 0) % 0x40);
  const text = [...bytes].map(hex).join("");

  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
};

/**
 * A random version 4 UUID: `crypto.randomUUID` where the runtime has it
 * (a secure context, Node.js 19 and later), else one built from
 * `crypto.getRandomValues`, else `undefined` where there is no `crypto`.
 */
export const randomKey = (): string | undefined => {
  try {
    return crypto.randomUUID();
  } catch {
    try {
      return builtKey();
    } catch {
      return undefined;
    }
  }
};

/** The methods that get a key when they are sent without one. */
const keyedMethods = new Set(["POST", "PUT", "PATCH"]);

/**
 * Whether the request carries a key the server takes: an empty or blank
 * header counts as none (`Headers` trims a value, so blank is empty).
 */
export const hasIdempotencyKey = (request: Request): boolean =>
  (request.headers.get("idempotency-key") ?? "").trim() !== "";

/**
 * Adds a random `idempotency-key` to a POST, PUT or PATCH that has none,
 * or an empty one, except a bulk import. A key the caller set is kept as
 * it is, however its header's name is spelt. Where the runtime cannot draw
 * a random key, the request goes out as it came.
 */
export const addIdempotencyKey = (
  request: Request,
  target: RequestTarget
): Request => {
  if (
    keyedMethods.has(request.method) &&
    target.url !== bulkImport &&
    !hasIdempotencyKey(request)
  ) {
    const key = randomKey();

    if (key !== undefined) {
      request.headers.set("idempotency-key", key);
    }
  }

  return request;
};
