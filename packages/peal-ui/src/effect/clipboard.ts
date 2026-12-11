import { Effect, Schema } from "effect";

/** The browser refused to write to the clipboard, or has none. */
export class ClipboardWriteFailed extends Schema.TaggedError<
  ClipboardWriteFailed,
  { readonly brand: unique symbol }
>()("ClipboardWriteFailed", {}) {}

/**
 * Writes `text` to the clipboard. The write starts as the Effect starts, so a
 * Command body that begins with it still holds the click's user activation.
 */
export const copyText = (text: string): Effect.Effect<void, ClipboardWriteFailed> =>
  Effect.tryPromise({
    try: () => globalThis.navigator.clipboard.writeText(text),
    catch: () => new ClipboardWriteFailed(),
  });
