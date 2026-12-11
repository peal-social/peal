// Whole characters as a person sees them (an emoji with its modifiers, a
// letter with its accents), so no initial is half of one.
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// A word's first letter or digit: an emoji or a sign before it is skipped.
const initialOf = (word: string): string | null => {
  for (const { segment } of graphemes.segment(word)) {
    if (/^[\p{L}\p{N}]/u.test(segment)) {
      return segment.toUpperCase();
    }
  }

  return null;
};

/**
 * Up to two letters of a name, for an avatar without a picture: the first
 * letter or digit of its first two words that have one, so "🌸 Flora" is
 * "F" and "@reader@fake.invalid" is "R".
 */
export const initialsOf = (name: string): string =>
  name
    .split(/\s+/u)
    .map(initialOf)
    .filter((initial): initial is string => initial !== null)
    .slice(0, 2)
    .join("");
