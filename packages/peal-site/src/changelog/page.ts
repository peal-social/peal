// What the Changelog page (/changelog) and its RSS feed show: a language's
// entries, newest first, each with its anchor, its day and, once a release
// shipped it, a link to that release on GitHub.
import type { Locale } from "../i18n/locales.ts";
import { entryName } from "./entry.ts";
import type { Shipped } from "./file.ts";

/** An entry of the content collection, as Astro gives it. */
export interface CollectionEntry {
  /** `<locale>/<YYYY-MM-DD>-<slug>`. */
  readonly id: string;
  readonly data: {
    readonly date: Date;
    readonly image?: string | undefined;
    readonly summary: string;
    readonly title: string;
  };
}

export interface PageEntry<Entry extends CollectionEntry = CollectionEntry> {
  /** The collection's own entry, to render its body. */
  readonly entry: Entry;
  /** Its anchor, `#<slug>`, the same in every language. */
  readonly slug: string;
  /** Its day, as the language writes it. */
  readonly day: string;
  /** Its day, `YYYY-MM-DD`, for `<time>`. */
  readonly date: string;
  /** The release that shipped it, when one did. */
  readonly release: { readonly href: string; readonly tag: string } | undefined;
}

const dayFormat = (locale: Locale) =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  });

/**
 * The release that shipped each entry, by slug: the oldest that did, since
 * releases come newest first and a Map keeps the last value set.
 */
const releasesBySlug = (shipped: Shipped) =>
  new Map(
    shipped.releases.flatMap(({ highlights, tag }) =>
      highlights.map((slug) => [slug, tag] as const)
    )
  );

/** A language's entries, newest first. */
export const pageEntries = <Entry extends CollectionEntry>(
  entries: readonly Entry[],
  locale: Locale,
  shipped: Shipped
): readonly PageEntry<Entry>[] => {
  const releases = releasesBySlug(shipped);
  const format = dayFormat(locale);

  return entries
    .filter(({ id }) => id.startsWith(`${locale}/`))
    .toSorted((left, right) => right.id.localeCompare(left.id))
    .flatMap((entry) => {
      const name = entryName(`${entry.id.slice(locale.length + 1)}.md`);

      if (name === undefined) {
        return [];
      }

      const tag = releases.get(name.slug);

      const item: PageEntry<Entry> = {
        date: name.date,
        day: format.format(entry.data.date),
        entry,
        release:
          tag === undefined
            ? undefined
            : {
                href: `https://github.com/${shipped.repository}/releases/tag/${tag}`,
                tag,
              },
        slug: name.slug,
      };

      return [item];
    });
};

/** Every release, on GitHub. */
export const releasesHref = (shipped: Shipped): string =>
  `https://github.com/${shipped.repository}/releases`;

/** The line that names the release an entry shipped in. */
export const shippedIn = (template: string, tag: string): string =>
  template.replace("{tag}", tag);

/** An entry as the RSS feed gives it. */
export interface FeedItem {
  readonly content?: string | undefined;
  readonly description: string;
  readonly link: string;
  readonly pubDate: Date;
  readonly title: string;
}

/**
 * The RSS feed's items: each entry, its link to its anchor on the page
 * (`page`, the page's path in the feed's language) and its body in HTML.
 */
export const feedItems = <Entry extends CollectionEntry>(
  entries: readonly PageEntry<Entry>[],
  page: string,
  html: (entry: Entry) => string | undefined
): FeedItem[] =>
  entries.map(({ entry, slug }) => ({
    content: html(entry),
    description: entry.data.summary,
    link: `${page}#${slug}`,
    pubDate: entry.data.date,
    title: entry.data.title,
  }));

/**
 * The origin the feed's links are absolute on: the site's (SITE_URL), or,
 * without one, the development server's, as RSS needs absolute links.
 */
export const feedSite = (site: URL | undefined): URL =>
  site ?? new URL("http://localhost:4321");
