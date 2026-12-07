import { defaultSourceRoot, readSourceChangelog } from "./changelog-source.ts";
import type { SourceChangelogEntry } from "./changelog-source.ts";
// Renders Blume `type: changelog` MDX pages plus `changelog/index.mdx`
// from canonical `peal-site` English changelog entries.
import type { GeneratedTextFile } from "./cli-utils.ts";

const quoteYaml = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const renderEntryMdx = (entry: SourceChangelogEntry): string =>
  [
    "---",
    `title: ${quoteYaml(entry.title)}`,
    `description: ${quoteYaml(entry.summary)}`,
    "type: changelog",
    `date: ${entry.date}`,
    "changelog:",
    `  category: ${quoteYaml(entry.category)}`,
    "---",
    "",
    entry.body,
    "",
  ].join("\n");

const renderIndexMdx = (): string =>
  [
    "---",
    'title: "Changelog"',
    'description: "Every PealCreative and PealAPI product and API release, newest first."',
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
