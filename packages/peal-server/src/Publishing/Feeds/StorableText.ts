// Text a feed's site wrote, made storable before it is kept: well formed
// (Postgres takes no NUL, JSON no lone half of a surrogate pair), bounded,
// and free of the characters a terminal, a log viewer or a page would act
// on rather than show. Ported from the old server's
// `shared/domain/platform-text.ts`.

// C0 controls but tab and line feed, DEL, and the C1 controls.
const isControl = (code: number): boolean =>
  code <= 0x08 || (code >= 0x0b && code <= 0x1f) || (code >= 0x7f && code <= 0x9f);

// The marks that reorder, embed or isolate the text around them.
const isDirectionMark = (code: number): boolean =>
  code === 0x06_1c ||
  code === 0x20_0e ||
  code === 0x20_0f ||
  (code >= 0x20_2a && code <= 0x20_2e) ||
  (code >= 0x20_66 && code <= 0x20_69);

const without = (text: string, dropped: (code: number) => boolean): string =>
  Array.from(text, (character) => (dropped(character.codePointAt(0) ?? 0) ? "" : character)).join(
    "",
  );

const wellFormed = (text: string): string => text.toWellFormed().replaceAll(/\r\n?/gu, "\n");

// The first `maximum` code points, so no pair is cut.
const bounded = (text: string, maximum: number): string => {
  if (text.length <= maximum) return text;
  let kept = "";
  let count = 0;
  for (const character of text) {
    if (count === maximum) break;
    kept += character;
    count += 1;
  }
  return kept;
};

/**
 * A text as it can be stored and shown: well formed (a lone surrogate
 * becomes U+FFFD), line breaks as line feeds, no control character but tab
 * and line feed, `maximum` characters at most.
 */
export const storableText = (text: string, maximum: number): string =>
  bounded(without(wellFormed(text), isControl), maximum);

/**
 * Text shown on one line: as `storableText`, white space runs as one
 * space, none at the ends, and none of the marks that reorder text.
 */
export const storableLine = (text: string, maximum: number): string =>
  bounded(
    without(wellFormed(text), (code) => isControl(code) || isDirectionMark(code))
      .replaceAll(/\s+/gu, " ")
      .trim(),
    maximum,
  ).trimEnd();
