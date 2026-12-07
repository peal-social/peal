// Reads canonical English changelog source entries from
// `packages/peal-site/src/content/changelog/en`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { docsPkgRoot, packagesRoot, unquoteYaml } from "./cli-utils.ts";

export interface SourceChangelogEntry {
  readonly slug: string;
  readonly locale: "en";
  readonly title: string;
  readonly date: string;
  readonly summary: string;
  readonly category: string;
  readonly body: string;
}

export const defaultSourceRoot = path.join(
  packagesRoot,
  "peal-site",
  "src",
  "content",
  "changelog"
);

export const defaultDocsRoot = path.join(docsPkgRoot, "docs");

interface ParsedFrontmatter {
  readonly fields: ReadonlyMap<string, string>;
  readonly body: string;
}

const parseFrontmatterFields = (front: string): ReadonlyMap<string, string> => {
  const fields = new Map<string, string>();

  for (const line of front.split("\n")) {
    const entry = /^(?<key>[a-zA-Z0-9_-]+):\s*(?<value>.*)$/u.exec(line);
    const groups = entry?.groups;

    if (groups !== undefined) {
      const { key } = groups;
      const { value } = groups;

      if (key !== undefined && value !== undefined) {
        fields.set(key, unquoteYaml(value));
      }
    }
  }

  return fields;
};

const parseFrontmatter = (source: string): ParsedFrontmatter => {
  const match = /^---\n(?<front>[\s\S]*?)\n---\n(?<body>[\s\S]*)$/u.exec(
    source.replaceAll("\r\n", "\n")
  );

  const groups = match?.groups;

  if (groups === undefined) {
    return { body: source.trim(), fields: new Map() };
  }

  return {
    body: (groups["body"] ?? "").trim(),
    fields: parseFrontmatterFields(groups["front"] ?? ""),
  };
};

const readChangelogEntry = (
  dir: string,
  file: string
): SourceChangelogEntry => {
  const slug = file.replace(/\.mdx?$/u, "");
  const raw = readFileSync(path.join(dir, file), "utf-8");
  const { body, fields } = parseFrontmatter(raw);
  const title = fields.get("title") ?? slug;
  const date = fields.get("date") ?? slug.slice(0, 10);
  const summary = fields.get("summary") ?? fields.get("description") ?? title;
  const category = fields.get("category") ?? "Product";

  return { body, category, date, locale: "en", slug, summary, title };
};

export const readSourceChangelog = (
  sourceRoot: string = defaultSourceRoot
): readonly SourceChangelogEntry[] => {
  const dir = path.join(sourceRoot, "en");

  if (!existsSync(dir)) {
    return [];
  }

  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".md") || name.endsWith(".mdx"))
    .toSorted();

  return files.map((file) => readChangelogEntry(dir, file));
};
