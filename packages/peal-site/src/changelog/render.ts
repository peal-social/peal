// A release's notes on GitHub, in English: its highlights, the entries
// written by hand, each linking to its place on the site's Changelog page;
// then the changes from the pull requests' titles, by section, or the first
// release's summary in their place.
import { sections } from "./changes.ts";
import type { Change, Section } from "./changes.ts";
import { entryLink } from "./entry.ts";
import type { Release } from "./history.ts";

const headings: Readonly<Record<Section | "highlights", string>> = {
  features: "Features",
  fixes: "Fixes",
  highlights: "Highlights",
  performance: "Performance",
  security: "Security",
};

const breaking = "Breaking change:";

const empty =
  "Maintenance only: nothing in this release changes how Peal works.";

// Markdown would read these as markup: emphasis, links, tables, HTML.
// Code spans stay as written.
const markup = /[\\{}<>*_[\]~|]/gu;

const codeSpan = /(?<ticks>`+)[^`][\s\S]*?\k<ticks>/gu;

// A name after an @ (`@peal-social/n8n-nodes-peal`, `@someone`), which
// GitHub would read as a mention and notify: it goes in a code span, where
// GitHub mentions no one. An address's @ (`hello@peal.social`) follows a
// letter, and stays as written.
const mention = /(?<![\w@`])@[\w.-]+(?:\/[\w.-]+)?/gu;

/** Plain text as Markdown shows it, each @ name in a code span. */
const escapePlain = (text: string): string => {
  let escaped = "";
  let from = 0;

  for (const name of text.matchAll(mention)) {
    escaped += text.slice(from, name.index).replaceAll(markup, "\\$&");
    escaped += `\`${name[0]}\``;
    from = name.index + name[0].length;
  }

  return escaped + text.slice(from).replaceAll(markup, "\\$&");
};

/** Text as Markdown shows it, code spans kept. */
export const escapeMarkdown = (text: string): string => {
  let escaped = "";
  let from = 0;

  for (const span of text.matchAll(codeSpan)) {
    escaped += escapePlain(text.slice(from, span.index));
    escaped += span[0];
    from = span.index + span[0].length;
  }

  return escaped + escapePlain(text.slice(from));
};

// A plain word, hyphens allowed (`per-account`): a name such as
// `release.yml`, `peal.social` or `iOS` keeps how it is written.
const plainWord = /^[a-z]+(?:-[a-z]+)*[,:;]?(?:\s|$)/u;

/** The text with its first word capitalised, when it is a plain word. */
export const capitalised = (text: string): string =>
  plainWord.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;

const line = (change: Change, repository: string): string => {
  const text = escapeMarkdown(capitalised(change.description));
  const prefix = change.breaking ? `${breaking} ` : "";

  return `- ${prefix}${text} ([#${change.pull}](https://github.com/${repository}/pull/${change.pull}))`;
};

/** The release's sections of changes, each a heading and its list. */
const changeSections = (
  release: Release,
  repository: string
): readonly string[] =>
  sections.flatMap((section) => {
    const changes = release.changes.filter(
      (change) => change.section === section
    );

    return changes.length === 0
      ? []
      : [
          `## ${headings[section]}`,
          changes.map((change) => line(change, repository)).join("\n"),
        ];
  });

const highlightSection = (release: Release, site: string): readonly string[] =>
  release.highlights.length === 0
    ? []
    : [
        `## ${headings.highlights}`,
        ...release.highlights.map(
          ({ slug, summary, title }) =>
            `### [${escapeMarkdown(title)}](${entryLink(site, slug)})\n\n${escapeMarkdown(summary)}`
        ),
      ];

/** The notes of a GitHub release. */
export const releaseNotes = (
  release: Release,
  repository: string,
  site: string
): string => {
  const highlights = highlightSection(release, site);

  const rest =
    release.summary === undefined
      ? changeSections(release, repository)
      : [release.summary];

  const parts = [...highlights, ...rest];

  return `${(parts.length === 0 ? [empty] : parts).join("\n\n")}\n`;
};
