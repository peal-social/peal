// Syncs canonical release notes from `packages/peal-site/src/content/changelog/{en,fr}`
// into Blume `type: changelog` MDX pages plus `changelog/index.mdx` and
// `fr/changelog/index.mdx` (`<Changelog />` + `/changelog/rss.xml` link).
//
// Usage:
//   bun scripts/sync-changelog.ts --dry-run
//   bun scripts/sync-changelog.ts --write [--docs-dir <path>]
//   bun scripts/sync-changelog.ts --check [--docs-dir <path>]
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { frenchTypography } from "./french-typography.ts";

export interface SourceChangelogEntry {
  readonly slug: string;
  readonly locale: "en" | "fr";
  readonly title: string;
  readonly date: string;
  readonly summary: string;
  readonly category: string;
  readonly body: string;
}

export interface RenderedChangelogFile {
  readonly relativePath: string;
  readonly content: string;
}

const packagesRoot = path.resolve(import.meta.dirname, "..", "..");

const defaultSourceRoot = path.join(
  packagesRoot,
  "peal-site",
  "src",
  "content",
  "changelog"
);

const defaultDocsRoot = path.resolve(import.meta.dirname, "..", "docs");

const unquoteYaml = (value: string): string => {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replaceAll('\\"', '"');
  }

  return trimmed;
};

const quoteYaml = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

interface ParsedFrontmatter {
  readonly fields: ReadonlyMap<string, string>;
  readonly body: string;
}

const parseFrontmatter = (source: string): ParsedFrontmatter => {
  const match = /^---\n(?<front>[\s\S]*?)\n---\n(?<body>[\s\S]*)$/u.exec(
    source.replaceAll("\r\n", "\n")
  );

  if (match === null) {
    return { body: source.trim(), fields: new Map() };
  }

  const fields = new Map<string, string>();
  const front = match.groups?.["front"] ?? "";

  for (const line of front.split("\n")) {
    const entry = /^(?<key>[a-zA-Z0-9_-]+):\s*(?<value>.*)$/u.exec(line);
    const key = entry?.groups?.["key"];
    const value = entry?.groups?.["value"];

    if (key !== undefined && value !== undefined) {
      fields.set(key, unquoteYaml(value));
    }
  }

  return { body: (match.groups?.["body"] ?? "").trim(), fields };
};

export const readSourceChangelog = (
  sourceRoot: string = defaultSourceRoot
): readonly SourceChangelogEntry[] => {
  const locales = ["en", "fr"] as const;
  const entries: SourceChangelogEntry[] = [];

  for (const locale of locales) {
    const dir = path.join(sourceRoot, locale);

    if (!existsSync(dir)) {
      continue;
    }

    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".md") || name.endsWith(".mdx"))
      .toSorted();

    for (const file of files) {
      const slug = file.replace(/\.mdx?$/u, "");
      const raw = readFileSync(path.join(dir, file), "utf-8");
      const { body, fields } = parseFrontmatter(raw);
      const title = fields.get("title") ?? slug;
      const date = fields.get("date") ?? slug.slice(0, 10);

      const summary =
        fields.get("summary") ?? fields.get("description") ?? title;

      const category =
        fields.get("category") ?? (locale === "fr" ? "Produit" : "Product");

      entries.push({ body, category, date, locale, slug, summary, title });
    }
  }

  return entries;
};

const renderEntryMdx = (entry: SourceChangelogEntry): string => {
  // Blume serves one unified changelog RSS feed at `/changelog/rss.xml`.
  const body = entry.body.replaceAll(
    "(/fr/changelog/rss.xml)",
    "(/changelog/rss.xml)"
  );

  const raw = [
    "---",
    `title: ${quoteYaml(entry.title)}`,
    `description: ${quoteYaml(entry.summary)}`,
    "type: changelog",
    `date: ${entry.date}`,
    "changelog:",
    `  category: ${quoteYaml(entry.category)}`,
    "---",
    "",
    body,
    "",
  ].join("\n");

  return entry.locale === "fr" ? frenchTypography(raw) : raw;
};

const renderIndexMdx = (locale: "en" | "fr"): string => {
  if (locale === "fr") {
    return frenchTypography(
      [
        "---",
        'title: "Journal des modifications"',
        'description: "Toutes les mises à jour produit et API de Peal, de la plus récente à la plus ancienne."',
        "mode: center",
        "---",
        "",
        "Suivez chaque mise à jour de PealCreative et PealAPI. Abonnez-vous au [flux RSS](/changelog/rss.xml) pour recevoir les nouvelles versions dès leur publication.",
        "",
        "<Changelog />",
        "",
      ].join("\n")
    );
  }

  return [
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
};

export const buildChangelogFiles = (
  sourceRoot: string = defaultSourceRoot
): readonly RenderedChangelogFile[] => {
  const entries = readSourceChangelog(sourceRoot);

  const files: RenderedChangelogFile[] = [
    { content: renderIndexMdx("en"), relativePath: "changelog/index.mdx" },
    { content: renderIndexMdx("fr"), relativePath: "fr/changelog/index.mdx" },
  ];

  for (const entry of entries) {
    const prefix = entry.locale === "en" ? "changelog" : "fr/changelog";

    files.push({
      content: renderEntryMdx(entry),
      relativePath: `${prefix}/${entry.slug}.mdx`,
    });
  }

  return files;
};

const parseFlagValue = (
  args: readonly string[],
  flag: string
): string | undefined => {
  const prefix = `${flag}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));

  if (inline !== undefined) {
    return inline.slice(prefix.length);
  }

  const index = args.indexOf(flag);

  return index === -1 ? undefined : args[index + 1];
};

const main = () => {
  const args = process.argv.slice(2);
  const modeWrite = args.includes("--write");
  const modeCheck = args.includes("--check");
  const docsDirFlag = parseFlagValue(args, "--docs-dir");
  const sourceDirFlag = parseFlagValue(args, "--source-dir");

  const docsDir =
    docsDirFlag === undefined ? defaultDocsRoot : path.resolve(docsDirFlag);

  const sourceDir =
    sourceDirFlag === undefined
      ? defaultSourceRoot
      : path.resolve(sourceDirFlag);

  const files = buildChangelogFiles(sourceDir);

  if (!modeWrite && !modeCheck) {
    for (const file of files) {
      console.log(
        `[dry-run] ${file.relativePath} (${file.content.split("\n").length} lines)`
      );
    }

    return;
  }

  const stale: string[] = [];

  for (const file of files) {
    const target = path.join(docsDir, file.relativePath);

    if (modeCheck) {
      const existing = existsSync(target)
        ? readFileSync(target, "utf-8")
        : undefined;

      if (existing !== file.content) {
        stale.push(file.relativePath);
      }

      continue;
    }

    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content, "utf-8");
    console.log(`Wrote ${target}`);
  }

  if (modeCheck && stale.length > 0) {
    console.error(
      `Changelog MDX files are out of sync with packages/peal-site/src/content/changelog:\n${stale.join("\n")}`
    );
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  main();
}
