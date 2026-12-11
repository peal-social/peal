import { Effect } from "effect";

/**
 * Writes `text` to the clipboard: `true` once it is there, `false` when the
 * browser refuses (no permission, no secure context, no clipboard at all),
 * so the caller can say so instead of claiming it copied.
 */
export const writeClipboard = (text: string): Effect.Effect<boolean> =>
  Effect.promise(async () => {
    try {
      await globalThis.navigator.clipboard.writeText(text);

      return true;
    } catch {
      return false;
    }
  });

/**
 * Selects the text of the element with this `id` so the person can copy it
 * by hand: a field (`input`, `textarea`) is focused and its value selected;
 * any other element has its contents selected. Nothing happens without a
 * document (on the server) or when the element is gone.
 */
export const selectTextOf = (id: string): Effect.Effect<void> =>
  Effect.sync(() => {
    const element = globalThis.document?.getElementById(id);

    if (element === null || element === undefined) {
      return;
    }

    if ("select" in element && typeof element.select === "function") {
      element.focus();
      element.select();

      return;
    }

    globalThis.getSelection()?.selectAllChildren(element);
  });
