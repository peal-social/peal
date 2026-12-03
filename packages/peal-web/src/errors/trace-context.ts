/** Meta tag carrying the SSR trace id for browser error correlation. */
export const traceIdMeta = "peal-trace-id";

const traceIdPattern = /^[0-9a-f]{32}$/u;
const traceparentPattern = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/u;

const randomHex = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength);

  crypto.getRandomValues(bytes);

  let hex = "";

  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }

  return hex;
};

/** Generates a W3C Trace Context `traceparent` header (`00-<traceId>-<spanId>-01`). */
export const generateTraceparent = (): {
  readonly spanId: string;
  readonly traceId: string;
  readonly traceparent: string;
} => {
  const traceId = randomHex(16);
  const spanId = randomHex(8);

  return {
    spanId,
    traceId,
    traceparent: `00-${traceId}-${spanId}-01`,
  };
};

/** Extracts the 32-hex trace id from a W3C `traceparent` header, or `null` if invalid. */
export const parseTraceId = (header: string | null | undefined): string | null => {
  if (typeof header !== "string") {
    return null;
  }

  const match = traceparentPattern.exec(header.trim().toLowerCase());

  if (match === null) {
    return null;
  }

  const traceId = match[1] ?? "";

  return traceId === "00000000000000000000000000000000" ? null : traceId;
};

/** Normalizes a candidate 32-hex trace id, or returns `null`. */
export const normalizeTraceId = (candidate: string | null | undefined): string | null => {
  if (typeof candidate !== "string") {
    return null;
  }

  const trimmed = candidate.trim().toLowerCase();

  return traceIdPattern.test(trimmed) && trimmed !== "00000000000000000000000000000000"
    ? trimmed
    : null;
};

let latestTraceId: string | null = null;

/** Records the most recent trace id observed in the browser (SSR or API call). */
export const rememberTraceId = (traceId: string | null | undefined): void => {
  const valid = normalizeTraceId(traceId);

  if (valid !== null) {
    latestTraceId = valid;
  }
};

/** Returns the latest valid trace id known to the browser, checking the document meta tag as fallback. */
export const currentTraceId = (): string | null => {
  if (latestTraceId !== null) {
    return latestTraceId;
  }

  if (typeof document !== "undefined") {
    const content = document.querySelector(`meta[name="${traceIdMeta}"]`)?.getAttribute("content");
    const valid = normalizeTraceId(content);

    if (valid !== null) {
      latestTraceId = valid;

      return valid;
    }
  }

  return null;
};
