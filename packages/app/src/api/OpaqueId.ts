import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/**
 * An ID made in the browser, sorted by time. The random part keeps two people who save in the same
 * millisecond apart: IDs are shared by every workspace, and the second save would fail.
 */
export const nextOpaqueId = (prefix: string): string => {
  const nowMs = Effect.runSync(Clock.currentTimeMillis);
  const random = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return `${prefix}_${String(nowMs)}_${random}`;
};
