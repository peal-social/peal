import type { LinkedInMention } from "peal-domain-publishing/Rules/TargetOptions";

// LinkedIn reads a post's commentary in its "little" text format, where
// some characters are markup. From the old server's `little-text.ts` and
// `linkedin-mentions.ts`.

const reserved = /[|{}@[\]()<>#\\*_~]/gu;

// A hashtag: "#" after a space, punctuation or the start, then letters,
// digits and underscores with a letter among them, as the composer counts.
const hashtags = /(?<![\p{L}\p{N}_&#])#(?<tag>[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu;

const escaped = (text: string): string =>
  text.replaceAll(reserved, (character) => `\\${character}`);

const plain = (text: string): string => {
  let written = "";
  let from = 0;
  for (const match of text.matchAll(hashtags)) {
    written += escaped(text.slice(from, match.index));
    written += `{hashtag|\\#|${escaped(match.groups?.["tag"] ?? "")}}`;
    from = match.index + match[0].length;
  }
  return written + escaped(text.slice(from));
};

const organizationUrn = /^urn:li:organization:\d+$/u;
const wordCharacter = /[\p{L}\p{N}_]/u;

const isWordAt = (text: string, index: number) => {
  const codePoint = text.codePointAt(index);
  return codePoint !== undefined && wordCharacter.test(String.fromCodePoint(codePoint));
};

const isLowSurrogate = (unit: number) => unit >= 0xdc_00 && unit <= 0xdf_ff;

const isWordBefore = (text: string, index: number) =>
  index > 0 &&
  isWordAt(
    text,
    index > 1 && isLowSurrogate(text.codePointAt(index - 1) ?? 0) ? index - 2 : index - 1,
  );

/**
 * Where `text` names the pages of `mentions`: each `@` followed by a
 * page's exact name, when the `@` follows no word (an email address) and
 * the name starts no longer word. The longer of two names that fit wins.
 */
const mentionSpans = (text: string, mentions: ReadonlyArray<LinkedInMention>) => {
  const longestFirst = mentions
    .filter(
      ({ name, urn }) =>
        organizationUrn.test(urn) &&
        name.trim() !== "" &&
        name === name.trim() &&
        !/[\n\r]/u.test(name),
    )
    .toSorted((left, right) => right.name.length - left.name.length);
  const spans: Array<{
    readonly start: number;
    readonly end: number;
    readonly mention: LinkedInMention;
  }> = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf("@", from);
    if (start === -1) break;
    const mention = isWordBefore(text, start)
      ? undefined
      : longestFirst.find(
          ({ name }) =>
            text.startsWith(name, start + 1) && !isWordAt(text, start + 1 + name.length),
        );
    if (mention === undefined) {
      from = start + 1;
    } else {
      const end = start + 1 + mention.name.length;
      spans.push({ start, end, mention });
      from = end;
    }
  }
  return spans;
};

/**
 * A post's text as LinkedIn's commentary: every reserved character
 * escaped, each hashtag as LinkedIn's hashtag template, and each page the
 * text names (`@` and its full name, for the pages in `mentions`) as a
 * mention, `@[name](urn)`. An `@` that names no page stays plain text.
 */
export const littleTextOf = (
  text: string,
  mentions: ReadonlyArray<LinkedInMention> = [],
): string => {
  let written = "";
  let from = 0;
  for (const { start, end, mention } of mentionSpans(text, mentions)) {
    written += plain(text.slice(from, start));
    written += `@[${escaped(mention.name)}](${mention.urn})`;
    from = end;
  }
  return written + plain(text.slice(from));
};
