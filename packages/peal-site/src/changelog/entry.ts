// A changelog entry: what a release brings, written by hand before it ships,
// one Markdown file per locale, src/content/changelog/<locale>/<date>-<slug>.md,
// under the same name in each. Its front matter is its title, its day, a
// one-sentence summary and, in English only, `post`: the text Peal's own
// accounts publish when the release ships, with the entry's link after it.
// The site renders the entries through Astro's content collection
// (src/content.config.ts); release.yml reads them from Git, through this
// module, for the release's highlights.
import { Option, Schema } from "effect";
import {
  measureText,
  platformRules,
} from "peal-domain-publishing/Rules/PostText";
import { parse } from "yaml";

import { isDate } from "./versions.ts";

/** The entries' folder, from the repository's root. */
export const entriesFolder = "packages/peal-site/src/content/changelog";

/** The folder of the entries in English, which name the release's highlights. */
export const englishEntriesFolder = `${entriesFolder}/en`;

const fileName =
  /^(?<date>\d{4}-\d{2}-\d{2})-(?<slug>[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/u;

export interface EntryName {
  /** The day in its name, `YYYY-MM-DD`. */
  readonly date: string;
  /** Its anchor on the page, `#<slug>`, the same in every language. */
  readonly slug: string;
}

/** The day and slug a file's name gives, or undefined for any other name. */
export const entryName = (name: string): EntryName | undefined => {
  const groups = fileName.exec(name)?.groups;
  const date = groups?.["date"];
  const slug = groups?.["slug"];

  return date === undefined || slug === undefined || !isDate(date)
    ? undefined
    : { date, slug };
};

export const EntryFrontMatterSchema = Schema.Struct({
  date: Schema.String.check(Schema.makeFilter(isDate)),
  // A picture under public/, by its path on the site: /changelog/a.png.
  image: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^\/(?!\/)\S+$/u))
  ),
  post: Schema.optionalKey(Schema.NonEmptyString),
  summary: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
});

export type EntryFrontMatter = typeof EntryFrontMatterSchema.Type;

const decodeFrontMatter = Schema.decodeUnknownOption(EntryFrontMatterSchema);

const frontMatter = /^---\r?\n(?<yaml>[\s\S]*?)\r?\n---(?:\r?\n|$)/u;

/** An entry file's front matter, or undefined when it cannot be read. */
export const entryFrontMatter = (
  text: string
): EntryFrontMatter | undefined => {
  const yaml = frontMatter.exec(text)?.groups?.["yaml"];

  if (yaml === undefined) {
    return undefined;
  }

  try {
    return Option.getOrUndefined(decodeFrontMatter(parse(yaml)));
  } catch {
    return undefined;
  }
};

/** The site's origin, where the entries are read. */
export const defaultSite = "https://peal.social";

/** An entry's place on the site's Changelog page, in English. */
export const entryLink = (site: string, slug: string): string =>
  `${site.replace(/\/+$/u, "")}/changelog#${slug}`;

/** What Peal's accounts publish for an entry: its post, then its link. */
export const socialText = (post: string, link: string): string =>
  `${post} ${link}`;

/**
 * The platforms a post of text alone may go to: those that take text
 * without media. Peal's accounts that get the entries are among them.
 */
const textRules = Object.entries(platformRules).filter(
  ([, rules]) => !rules.mediaRequired
);

/** Their names, as the contract has them. */
export const textPlatforms: readonly string[] = textRules.map(
  ([platform]) => platform
);

/**
 * The text platforms that would refuse the text as one post, each counting
 * it as it does: X a link as 23, Bluesky as written.
 */
export const refusingPlatforms = (text: string): readonly string[] =>
  textRules.flatMap(([platform, rules]) =>
    rules.textLimits.some(
      ({ maximum, unit }) => measureText(text, unit) > maximum
    )
      ? [platform]
      : []
  );
