import * as Schema from "effect/Schema";

// From packages/peal-server/src/shared/infrastructure/platforms/bluesky/facets.ts on main.

// Bluesky shows a link, a hashtag or a mention only where the post's record
// marks it, as a facet over its UTF-8 bytes (app.bsky.richtext.facet). A
// mention names the account's DID: the adapter resolves each handle the
// text mentions (`mentionsOf`) and passes what resolved; one that did not
// stays text.

/** A facet of a post's record, as the lexicon writes it. */
export const FacetSchema = Schema.Struct({
  features: Schema.Array(
    Schema.Union([
      Schema.Struct({
        $type: Schema.Literal("app.bsky.richtext.facet#link"),
        uri: Schema.String,
      }),
      Schema.Struct({
        $type: Schema.Literal("app.bsky.richtext.facet#tag"),
        tag: Schema.String,
      }),
      Schema.Struct({
        $type: Schema.Literal("app.bsky.richtext.facet#mention"),
        did: Schema.String,
      }),
    ]),
  ),
  index: Schema.Struct({ byteEnd: Schema.Int, byteStart: Schema.Int }),
});

export type Facet = typeof FacetSchema.Type;

const encoder = new TextEncoder();

// The UTF-8 length of the text before `index` (a UTF-16 offset).
const bytesBefore = (text: string, index: number) => encoder.encode(text.slice(0, index)).length;

const indexOf = (text: string, start: number, end: number) => ({
  byteEnd: bytesBefore(text, end),
  byteStart: bytesBefore(text, start),
});

// A URL ends at whitespace, and does not keep the punctuation after it.
const linkPattern = /\bhttps?:\/\/[^\s<>"]+/gu;

const trailingPunctuation = /[!"',.:;?\]}]+$/u;

const countOf = (text: string, character: string) => text.split(character).length - 1;

// The link without the punctuation after it. A closing parenthesis is the
// link's own when it opened one, as in Wikipedia's addresses, and the
// sentence's otherwise.
const trimmedLink = (found: string): string => {
  const trimmed = found.replace(trailingPunctuation, "");

  return trimmed.endsWith(")") && countOf(trimmed, ")") > countOf(trimmed, "(")
    ? trimmedLink(trimmed.slice(0, -1))
    : trimmed;
};

// A tag is `#` after whitespace or at the start, up to the next whitespace,
// and is not only digits.
const tagPattern = /(?<=^|\s)[#＃](?<tag>[^\s#＃]+)/gu;

const trailingTagPunctuation = /\p{P}+$/u;

// The lexicon's limit: 64 graphemes, 640 bytes.
const maxTagLength = 64;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

const graphemeCount = (text: string) => [...graphemes.segment(text)].length;

const links = (text: string): readonly Facet[] =>
  [...text.matchAll(linkPattern)].flatMap((match) => {
    const uri = trimmedLink(match[0]);
    const start = match.index;

    return URL.canParse(uri)
      ? [
          {
            features: [{ $type: "app.bsky.richtext.facet#link", uri }],
            index: indexOf(text, start, start + uri.length),
          },
        ]
      : [];
  });

const tags = (text: string): readonly Facet[] =>
  [...text.matchAll(tagPattern)].flatMap((match) => {
    const tag = (match.groups?.["tag"] ?? "").replace(trailingTagPunctuation, "");

    if (tag === "" || /^\d+$/u.test(tag) || graphemeCount(tag) > maxTagLength) {
      return [];
    }

    const start = match.index;

    return [
      {
        features: [{ $type: "app.bsky.richtext.facet#tag", tag }],
        // The facet covers the `#` too.
        index: indexOf(text, start, start + 1 + tag.length),
      },
    ];
  });

// A mention is `@` after whitespace or at the start, then a handle (a
// domain name), not followed by more of one.
const mentionPattern =
  /(?<=^|\s|\()@(?<handle>(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)\b/gu;

/** The handles a post's text mentions, lower-case, each once. */
export const mentionsOf = (text: string): readonly string[] => [
  ...new Set(
    [...text.matchAll(mentionPattern)].map((match) =>
      (match.groups?.["handle"] ?? "").toLowerCase(),
    ),
  ),
];

const mentions = (text: string, dids: ReadonlyMap<string, string>): readonly Facet[] =>
  [...text.matchAll(mentionPattern)].flatMap((match) => {
    const handle = match.groups?.["handle"] ?? "";
    const did = dids.get(handle.toLowerCase());
    if (did === undefined) return [];
    const start = match.index;
    return [
      {
        features: [{ $type: "app.bsky.richtext.facet#mention", did }],
        // The facet covers the `@` too.
        index: indexOf(text, start, start + 1 + handle.length),
      },
    ];
  });

/** The links, hashtags and mentions (those `dids` resolved) of a post's text, in order. */
export const facetsOf = (
  text: string,
  dids: ReadonlyMap<string, string> = new Map(),
): readonly Facet[] =>
  [...links(text), ...tags(text), ...mentions(text, dids)].toSorted(
    (left, right) => left.index.byteStart - right.index.byteStart,
  );
