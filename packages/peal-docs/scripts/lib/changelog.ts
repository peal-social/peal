import { defaultSourceRoot, readSourceChangelog } from "./changelog-source.ts";
import type { SourceChangelogEntry } from "./changelog-source.ts";
// Renders Blume `type: changelog` MDX pages plus `changelog/index.mdx`
// from canonical `peal-site` English changelog entries.
import type { GeneratedTextFile } from "./cli-utils.ts";

const quoteYaml = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const maxSeoTitleLength = 52;
const minSeoDescriptionLength = 110;
const maxSeoDescriptionLength = 158;

const trimAtWordBoundary = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }

  const slice = value.slice(0, maxLength - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 20 ? slice.slice(0, lastSpace) : slice;

  return `${cut.replace(/[,;:\s-]+$/u, "")}…`;
};

const seoTitleFor = (title: string): string | undefined =>
  title.length > maxSeoTitleLength
    ? trimAtWordBoundary(title, maxSeoTitleLength)
    : undefined;

const seoDescriptionFor = (summary: string): string | undefined => {
  const normalized = summary.trim();

  if (normalized.length < minSeoDescriptionLength) {
    const suffix = " Follow full Peal release notes and RSS updates.";
    const extended = `${normalized.replace(/\.+$/u, "")}.${suffix}`;

    return extended.length <= maxSeoDescriptionLength
      ? extended
      : trimAtWordBoundary(extended, maxSeoDescriptionLength);
  }

  if (normalized.length > maxSeoDescriptionLength) {
    return trimAtWordBoundary(normalized, maxSeoDescriptionLength);
  }

  return undefined;
};

const renderSeoBlock = (entry: SourceChangelogEntry): readonly string[] => {
  const seoTitle = seoTitleFor(entry.title);
  const seoDescription = seoDescriptionFor(entry.summary);

  if (seoTitle === undefined && seoDescription === undefined) {
    return [];
  }

  return [
    "seo:",
    ...(seoTitle === undefined ? [] : [`  title: ${quoteYaml(seoTitle)}`]),
    ...(seoDescription === undefined
      ? []
      : [`  description: ${quoteYaml(seoDescription)}`]),
  ];
};

const relativizeDocsLinks = (body: string): string =>
  body.replaceAll("https://docs.peal.social/", "/");

const renderEntryMdx = (entry: SourceChangelogEntry): string =>
  [
    "---",
    `title: ${quoteYaml(entry.title)}`,
    `description: ${quoteYaml(entry.summary)}`,
    "type: changelog",
    `date: ${entry.date}`,
    ...renderSeoBlock(entry),
    "changelog:",
    `  category: ${quoteYaml(entry.category)}`,
    "---",
    "",
    relativizeDocsLinks(entry.body),
    "",
  ].join("\n");

const renderIndexMdx = (): string =>
  [
    "---",
    'title: "Changelog"',
    'description: "Every PealCreative and PealAPI product, SDK, CLI, and HTTP API release, newest first, with an RSS feed for updates."',
    "mode: center",
    "---",
    "",
    "Track every PealCreative and PealAPI update, newest first. Subscribe to the [RSS feed](/changelog/rss.xml) to get releases in your reader.",
    "",
    "<Changelog />",
    "",
  ].join("\n");

export const buildChangelogFiles = (
  sourceRoot: string = defaultSourceRoot
): readonly GeneratedTextFile[] => {
  const entries = readSourceChangelog(sourceRoot);

  return [
    { content: renderIndexMdx(), relativePath: "changelog/index.mdx" },
    ...entries.map((entry) => ({
      content: renderEntryMdx(entry),
      relativePath: `changelog/${entry.slug}.mdx`,
    })),
  ];
};
