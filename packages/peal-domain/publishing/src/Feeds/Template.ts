import { maxTextLength } from "../Post/Content.ts";
import type { Entry } from "./Entry.ts";

// From packages/peal-server/src/publishing/domain/feed-template.ts on main.

/** The longest template a feed keeps, in characters. */
export const maxTemplateLength = 1000;

/** What a feed's posts say unless it is told otherwise. */
export const defaultTemplate = "{title}\n\n{link}";

/** The placeholders a template may name, each replaced by the item's. */
export const placeholders = ["title", "link", "summary"] as const;
export type Placeholder = (typeof placeholders)[number];

/** The most each placeholder may write: an item's title, link and summary are cut to these when read. */
export const longest: Readonly<Record<Placeholder, number>> = {
  link: 2048,
  summary: 280,
  title: 300,
};

// A word in braces: a placeholder, known or not. Anything else in braces is text.
const placeholderPattern = /\{([A-Za-z_]\w*)\}/gu;

// A string iterates by code point: an emoji counts once.
const codePointsIn = (text: string): number => {
  let count = 0;
  for (const _codePoint of text) count += 1;
  return count;
};

const isPlaceholder = (name: string): name is Placeholder =>
  placeholders.some((known) => known === name);

/** Why a template writes no post, as the old server said it. */
export type TemplateProblem =
  | { readonly reason: "empty" }
  | { readonly reason: "tooLong" }
  | { readonly reason: "unknownPlaceholder"; readonly placeholder: string };

/** The template as a feed keeps it: line breaks as line feeds. */
export const keptTemplate = (input: string): string => input.replaceAll(/\r\n?/gu, "\n");

/**
 * Why a template writes no post: it says nothing, is longer than
 * `maxTemplateLength`, names a placeholder it does not know, or, every
 * placeholder filled to the most an item gives, is longer than a post
 * holds. Nothing when it may be kept.
 */
export const templateProblem = (input: string): TemplateProblem | undefined => {
  const template = keptTemplate(input);
  if (template.trim().length === 0) return { reason: "empty" };
  if (codePointsIn(template) > maxTemplateLength) return { reason: "tooLong" };
  let filled = template.length;
  for (const match of template.matchAll(placeholderPattern)) {
    const name = match[1] ?? "";
    if (!isPlaceholder(name)) return { reason: "unknownPlaceholder", placeholder: name };
    filled += longest[name] - match[0].length;
  }
  return filled > maxTextLength ? { reason: "tooLong" } : undefined;
};

/**
 * What a post made from an item says: the template with each placeholder
 * replaced by what the item gives (nothing when it gives none), trailing
 * spaces dropped from each line, runs of blank lines made one and the ends
 * trimmed, so a missing part leaves no gap. Nothing when nothing is left,
 * or when it is longer than a post holds: such an item is refused alone,
 * never cut.
 */
export const writtenFrom = (template: string, entry: Entry): string | undefined => {
  const filled = template.replaceAll(placeholderPattern, (whole, name: string) =>
    isPlaceholder(name) ? (entry[name] ?? "") : whole,
  );
  if (filled.length > maxTextLength) return undefined;
  const text = filled
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
  return text.length === 0 ? undefined : text;
};
