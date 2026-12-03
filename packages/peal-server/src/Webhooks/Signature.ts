// Deliveries are signed as the Standard Webhooks specification says:
// HMAC-SHA256, keyed with the bytes the secret encodes in base64 after
// `whsec_`, over `<id>.<timestamp>.<body>`. Ported from the old server.

/** The text the signature covers: the event's id, the attempt's time in seconds, and the body byte for byte. */
export const signedContent = (id: string, timestamp: number, body: string): string =>
  `${id}.${timestamp}.${body}`;

/** The headers of an attempt, with one signature per secret that signs at its time, which a receiver checks against any. */
export const signedHeaders = (
  id: string,
  timestamp: number,
  macs: ReadonlyArray<string>,
): Record<string, string> => ({
  "webhook-id": id,
  "webhook-timestamp": timestamp.toString(),
  "webhook-signature": macs.map((mac) => `v1,${mac}`).join(" "),
});

/** The most of a receiver's answer a delivery keeps. */
export const maxExcerptLength = 256;

// Control characters, the invisible ones that reorder or hide text, and
// the private use and unassigned ranges a page may render in ways nobody chose.
const unprintable = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]+/gu;

/**
 * The start of what a receiver answered a failed attempt with, for whoever
 * reads the log to tell what went wrong: one line of printable text, 256
 * characters at most, null when nothing is left. The rest is never kept.
 */
export const excerptOf = (body: string): string | null => {
  // More than is kept, so cleaning it still leaves enough; cut first, then made well formed.
  const cleaned = body
    .slice(0, maxExcerptLength * 4)
    .toWellFormed()
    .replaceAll(unprintable, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
  return cleaned === "" ? null : Array.from(cleaned).slice(0, maxExcerptLength).join("");
};
