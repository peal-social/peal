// Fence-aware and inline-code-aware hygiene checker for packages/site/src/content/**/*.mdx:
//   (a) no raw unescaped lowercase <placeholder> tags in prose outside code fences/inline backticks
//       (allowing standard HTML/SVG elements and PascalCase MDX components)
//   (b) every blog post author exists in authors.json / authors/ and visual (when set) is valid
//   (c) no TBD / TODO / FIXME placeholders in published content (draft !== true)
//
// Usage: bun packages/site/scripts/check-mdx-hygiene.ts [--content-dir <dir>]
import { existsSync, statSync } from "node:fs";
import path from "node:path";

import { parseStrictFlags, readStringFlag } from "@peal/utils/cli";
import { isClosingFenceLine } from "@peal/utils/markdown";
import { Glob } from "bun";
import { Schema } from "effect";

export type MdxHygieneRule =
  | "raw-placeholder-tag"
  | "unknown-author"
  | "missing-authors"
  | "invalid-visual"
  | "unfinished-placeholder"
  | "invalid-frontmatter";

export interface MdxHygieneViolation {
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly rule: MdxHygieneRule;
}

export interface MdxHygieneOptions {
  readonly contentDir?: string;
}

export interface MdxHygieneResult {
  readonly checkedFiles: number;
  readonly knownAuthors: readonly string[];
  readonly violations: readonly MdxHygieneViolation[];
}

interface FrontmatterInspection {
  readonly isDraft: boolean;
  readonly violations: readonly MdxHygieneViolation[];
}

export const VALID_EDITORIAL_VISUALS: ReadonlySet<string> = new Set([
  "publishing",
  "ads",
  "mcp",
  "media",
  "self-host",
  "agency",
]);

export const ALLOWED_HTML_ELEMENTS: ReadonlySet<string> = new Set([
  "a",
  "abbr",
  "address",
  "article",
  "aside",
  "audio",
  "b",
  "bdi",
  "bdo",
  "blockquote",
  "br",
  "button",
  "canvas",
  "caption",
  "circle",
  "cite",
  "code",
  "col",
  "colgroup",
  "data",
  "datalist",
  "dd",
  "defs",
  "del",
  "details",
  "dfn",
  "dialog",
  "div",
  "dl",
  "dt",
  "em",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "g",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "i",
  "iframe",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "line",
  "lineargradient",
  "main",
  "map",
  "mark",
  "menu",
  "meter",
  "nav",
  "noscript",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "path",
  "picture",
  "polygon",
  "polyline",
  "pre",
  "progress",
  "q",
  "rect",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "section",
  "select",
  "slot",
  "small",
  "source",
  "span",
  "stop",
  "strong",
  "sub",
  "summary",
  "sup",
  "svg",
  "table",
  "tbody",
  "td",
  "template",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "track",
  "u",
  "ul",
  "var",
  "video",
  "wbr",
]);

const AuthorsMapSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    id: Schema.optional(Schema.String),
  })
);

const AuthorsArraySchema = Schema.Array(
  Schema.Struct({
    id: Schema.String,
  })
);

const SingleAuthorFileSchema = Schema.Struct({
  id: Schema.optional(Schema.String),
});

const decodeAuthorsMap = Schema.decodeUnknownSync(
  Schema.fromJsonString(AuthorsMapSchema)
);

const decodeAuthorsArray = Schema.decodeUnknownSync(
  Schema.fromJsonString(AuthorsArraySchema)
);

const decodeSingleAuthorJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(SingleAuthorFileSchema)
);

const FrontmatterDraftSchema = Schema.Struct({
  draft: Schema.optional(Schema.Boolean),
});

const FrontmatterAuthorsSchema = Schema.Struct({
  authors: Schema.Array(Schema.String),
});

const FrontmatterVisualSchema = Schema.Struct({
  visual: Schema.String,
});

const decodeFrontmatterDraft = Schema.decodeUnknownSync(FrontmatterDraftSchema);

const decodeFrontmatterAuthors = Schema.decodeUnknownSync(
  FrontmatterAuthorsSchema
);

const decodeFrontmatterVisual = Schema.decodeUnknownSync(
  FrontmatterVisualSchema
);

const FRONTMATTER_RE = /^---\n(?<yaml>[\s\S]*?)\n---(?:\n|$)/u;
const FENCE_OPEN_RE = /^[ \t]*(?<fence>`{3,}|~{3,})(?<info>.*)$/u;
const MDX_COMMENT_RE = /\{\/\*[\s\S]*?\*\/\}/gu;
const ESM_LINE_RE = /^(?:import|export)\s/u;
const LOWERCASE_TAG_RE = /<(?<tag>[a-z][a-z0-9_-]*)(?=[\s/>])/gu;
const PLACEHOLDER_WORD_RE = /\b(?<token>TBD|TODO|FIXME)\b/iu;

const maskPreservingNewlines = (segment: string): string =>
  segment.replaceAll(/[^\n]/gu, " ");

/**
 * Masks inline CommonMark backtick code spans on a single line (supporting
 * single-backtick and multi-backtick spans such as `` `<tag>` ``).
 */
export const maskInlineCodeSpans = (line: string): string => {
  let output = "";
  let index = 0;

  while (index < line.length) {
    if (line[index] !== "`") {
      output += line[index] ?? "";
      index += 1;
      continue;
    }

    let ticks = 0;

    while (index + ticks < line.length && line[index + ticks] === "`") {
      ticks += 1;
    }

    const delimiter = "`".repeat(ticks);
    let searchFrom = index + ticks;
    let closingIndex = -1;

    while (searchFrom < line.length) {
      const candidate = line.indexOf(delimiter, searchFrom);

      if (candidate === -1) {
        break;
      }

      const prevIsTick = candidate > 0 && line[candidate - 1] === "`";

      const nextIsTick =
        candidate + ticks < line.length && line[candidate + ticks] === "`";

      if (!prevIsTick && !nextIsTick) {
        closingIndex = candidate;
        break;
      }

      searchFrom = candidate + 1;
    }

    if (closingIndex === -1) {
      output += delimiter;
      index += ticks;
    } else {
      const spanEnd = closingIndex + ticks;
      output += " ".repeat(spanEnd - index);
      index = spanEnd;
    }
  }

  return output;
};

const JSX_TEMPLATE_LITERAL_PREFIX_RE =
  /(?:code|snippet|example)\s*[:=]\s*\{?\s*`/gu;

const findClosingBacktick = (source: string, start: number): number => {
  let scan = start;

  while (scan < source.length) {
    const ch = source[scan];

    if (ch === "\\" && scan + 1 < source.length) {
      scan += 2;
      continue;
    }

    if (ch === "`") {
      return scan;
    }

    scan += 1;
  }

  return -1;
};

/**
 * Masks JS template literals inside JSX expression props (e.g. `code={`...`}`)
 * while preserving line count so prose outside code props is still scanned.
 * Uses a linear scan after matching the prop prefix to avoid regex backtracking.
 */
const maskJsxTemplateLiterals = (source: string): string => {
  let output = "";
  let cursor = 0;

  while (cursor < source.length) {
    JSX_TEMPLATE_LITERAL_PREFIX_RE.lastIndex = cursor;
    const match = JSX_TEMPLATE_LITERAL_PREFIX_RE.exec(source);

    if (match === null) {
      output += source.slice(cursor);
      break;
    }

    const openBacktickIndex = match.index + match[0].length - 1;

    const closeBacktickIndex = findClosingBacktick(
      source,
      openBacktickIndex + 1
    );

    if (closeBacktickIndex === -1) {
      output += source.slice(cursor);
      break;
    }

    output += source.slice(cursor, openBacktickIndex);
    output += maskPreservingNewlines(
      source.slice(openBacktickIndex, closeBacktickIndex + 1)
    );
    cursor = closeBacktickIndex + 1;
  }

  return output;
};

/**
 * Returns body lines with fenced code blocks, MDX `{/* ... *\/}` comments,
 * JSX code-prop template literals, and inline code spans masked to spaces
 * while keeping exact 1-based line alignment.
 */
export const extractProseLines = (
  body: string,
  bodyStartLine: number
): readonly { readonly line: number; readonly text: string }[] => {
  const withoutCommentsAndCodeProps = maskJsxTemplateLiterals(
    body.replaceAll(MDX_COMMENT_RE, maskPreservingNewlines)
  );

  const rawLines = withoutCommentsAndCodeProps.split("\n");
  const proseLines: { readonly line: number; readonly text: string }[] = [];

  let activeFenceChar: string | null = null;
  let activeFenceLength = 0;

  for (let index = 0; index < rawLines.length; index += 1) {
    const rawLine = rawLines[index] ?? "";
    const lineNumber = bodyStartLine + index;

    if (activeFenceChar === null) {
      const openMatch = FENCE_OPEN_RE.exec(rawLine);

      if (openMatch !== null) {
        const fence = openMatch.groups?.["fence"] ?? "";
        const fenceChar = fence[0] ?? "";
        const info = openMatch.groups?.["info"] ?? "";

        if (!(fenceChar === "`" && info.includes("`"))) {
          activeFenceChar = fenceChar;
          activeFenceLength = fence.length;
          continue;
        }
      }

      if (ESM_LINE_RE.test(rawLine.trim())) {
        continue;
      }

      proseLines.push({
        line: lineNumber,
        text: maskInlineCodeSpans(rawLine),
      });
      continue;
    }

    const trimmed = rawLine.trim();

    if (isClosingFenceLine(trimmed, activeFenceChar, activeFenceLength)) {
      activeFenceChar = null;
      activeFenceLength = 0;
    }
  }

  return proseLines;
};

export const loadKnownAuthors = async (
  contentDir: string
): Promise<ReadonlySet<string>> => {
  const authors = new Set<string>();
  const authorsJsonPath = path.join(contentDir, "authors.json");

  if (existsSync(authorsJsonPath)) {
    const rawAuthorsJson = await Bun.file(authorsJsonPath).text();

    try {
      const arrayEntries = decodeAuthorsArray(rawAuthorsJson);

      for (const item of arrayEntries) {
        authors.add(item.id);
      }
    } catch {
      const mapEntries = decodeAuthorsMap(rawAuthorsJson);

      for (const [key, entry] of Object.entries(mapEntries)) {
        authors.add(key);

        if (entry.id !== undefined) {
          authors.add(entry.id);
        }
      }
    }
  }

  const authorsDirPath = path.join(contentDir, "authors");

  if (existsSync(authorsDirPath) && statSync(authorsDirPath).isDirectory()) {
    const authorFiles = await Array.fromAsync(
      new Glob("**/*.{json,md,mdx,yaml,yml}").scan({
        cwd: authorsDirPath,
        onlyFiles: true,
      })
    );

    await Promise.all(
      authorFiles.map(async (relPath) => {
        const stem = path.basename(relPath, path.extname(relPath));

        authors.add(stem);

        if (relPath.endsWith(".json")) {
          try {
            const parsed = decodeSingleAuthorJson(
              await Bun.file(path.join(authorsDirPath, relPath)).text()
            );

            if (parsed.id !== undefined) {
              authors.add(parsed.id);
            }
          } catch {
            // Keep filename stem as author ID if custom JSON shape is used.
          }
        }
      })
    );
  }

  return authors;
};

const hasYamlTopLevelKey = (rawYaml: string, key: string): boolean =>
  new RegExp(`^${key}\\s*:`, "mu").test(rawYaml);

const inspectFrontmatter = (params: {
  readonly file: string;
  readonly isBlogPost: boolean;
  readonly knownAuthors: ReadonlySet<string>;
  readonly rawYaml: string;
}): FrontmatterInspection => {
  const { file, isBlogPost, knownAuthors, rawYaml } = params;
  const violations: MdxHygieneViolation[] = [];

  let parsed: unknown;

  try {
    parsed = Bun.YAML.parse(rawYaml);
  } catch (error: unknown) {
    violations.push({
      file,
      line: 1,
      message: `Invalid YAML frontmatter: ${error instanceof Error ? error.message : String(error)}`,
      rule: "invalid-frontmatter",
    });

    return { isDraft: false, violations };
  }

  let isDraft = false;

  if (hasYamlTopLevelKey(rawYaml, "draft")) {
    try {
      isDraft = decodeFrontmatterDraft(parsed).draft === true;
    } catch {
      violations.push({
        file,
        line: 1,
        message: "Frontmatter field `draft` must be a boolean.",
        rule: "invalid-frontmatter",
      });
    }
  }

  if (isBlogPost) {
    if (hasYamlTopLevelKey(rawYaml, "authors")) {
      try {
        const { authors } = decodeFrontmatterAuthors(parsed);

        if (authors.length === 0) {
          violations.push({
            file,
            line: 1,
            message: "Blog post `authors` list must not be empty.",
            rule: "missing-authors",
          });
        }

        for (const author of authors) {
          if (!knownAuthors.has(author)) {
            violations.push({
              file,
              line: 1,
              message: `Unknown blog author \`${author}\` (known authors: ${[...knownAuthors].toSorted().join(", ") || "none"}).`,
              rule: "unknown-author",
            });
          }
        }
      } catch {
        violations.push({
          file,
          line: 1,
          message: "Blog post `authors` must be an array of strings.",
          rule: "missing-authors",
        });
      }
    } else {
      violations.push({
        file,
        line: 1,
        message: "Blog post frontmatter is missing `authors`.",
        rule: "missing-authors",
      });
    }
  }

  if (hasYamlTopLevelKey(rawYaml, "visual")) {
    try {
      const { visual } = decodeFrontmatterVisual(parsed);

      if (!VALID_EDITORIAL_VISUALS.has(visual)) {
        violations.push({
          file,
          line: 1,
          message: `Invalid editorial visual \`${visual}\` (allowed: ${[...VALID_EDITORIAL_VISUALS].toSorted().join(", ")}).`,
          rule: "invalid-visual",
        });
      }
    } catch {
      violations.push({
        file,
        line: 1,
        message:
          "Frontmatter `visual` must be a valid editorial visual string.",
        rule: "invalid-visual",
      });
    }
  }

  return { isDraft, violations };
};

export const checkMdxSource = (params: {
  readonly file: string;
  readonly isBlogPost: boolean;
  readonly knownAuthors: ReadonlySet<string>;
  readonly source: string;
}): readonly MdxHygieneViolation[] => {
  const { file, isBlogPost, knownAuthors, source } = params;
  const normalized = source.replaceAll("\r\n", "\n");
  const violations: MdxHygieneViolation[] = [];

  const fmMatch = FRONTMATTER_RE.exec(normalized);
  let body = normalized;
  let bodyStartLine = 1;
  let isDraft = false;

  if (fmMatch?.groups?.["yaml"] !== undefined) {
    const rawYaml = fmMatch.groups["yaml"];

    const { isDraft: frontmatterDraft, violations: frontmatterViolations } =
      inspectFrontmatter({
        file,
        isBlogPost,
        knownAuthors,
        rawYaml,
      });

    isDraft = frontmatterDraft;
    violations.push(...frontmatterViolations);

    if (!isDraft) {
      const yamlLines = rawYaml.split("\n");

      for (let index = 0; index < yamlLines.length; index += 1) {
        const match = PLACEHOLDER_WORD_RE.exec(yamlLines[index] ?? "");

        if (match?.groups?.["token"] !== undefined) {
          violations.push({
            file,
            line: index + 2,
            message: `Unfinished placeholder \`${match.groups["token"]}\` in published frontmatter.`,
            rule: "unfinished-placeholder",
          });
        }
      }
    }

    body = normalized.slice(fmMatch[0].length);
    bodyStartLine = fmMatch[0].split("\n").length;
  }

  const proseLines = extractProseLines(body, bodyStartLine);

  for (const proseLine of proseLines) {
    for (const tagMatch of proseLine.text.matchAll(LOWERCASE_TAG_RE)) {
      const tagName = tagMatch.groups?.["tag"];

      if (tagName !== undefined && !ALLOWED_HTML_ELEMENTS.has(tagName)) {
        violations.push({
          file,
          line: proseLine.line,
          message: `Raw unescaped lowercase placeholder tag \`<${tagName}>\` in prose; wrap it in inline backticks or escape angle brackets.`,
          rule: "raw-placeholder-tag",
        });
      }
    }

    if (!isDraft) {
      const placeholderMatch = PLACEHOLDER_WORD_RE.exec(proseLine.text);

      if (placeholderMatch?.groups?.["token"] !== undefined) {
        violations.push({
          file,
          line: proseLine.line,
          message: `Unfinished placeholder \`${placeholderMatch.groups["token"]}\` in published MDX content.`,
          rule: "unfinished-placeholder",
        });
      }
    }
  }

  return violations;
};

export const checkMdxHygiene = async (
  options: MdxHygieneOptions = {}
): Promise<MdxHygieneResult> => {
  const siteDir = path.join(import.meta.dirname, "..");

  const contentDir = options.contentDir ?? path.join(siteDir, "src", "content");

  const knownAuthors = await loadKnownAuthors(contentDir);

  const scannedMdx = await Array.fromAsync(
    new Glob("**/*.mdx").scan({ cwd: contentDir, onlyFiles: true })
  );

  const mdxFiles = scannedMdx
    .map((relPath) => relPath.replaceAll("\\", "/"))
    .toSorted();

  const violationGroups = await Promise.all(
    mdxFiles.map(async (relPath) => {
      const source = await Bun.file(path.join(contentDir, relPath)).text();

      return checkMdxSource({
        file: relPath,
        isBlogPost: relPath.startsWith("blog/"),
        knownAuthors,
        source,
      });
    })
  );

  return {
    checkedFiles: mdxFiles.length,
    knownAuthors: [...knownAuthors].toSorted(),
    violations: violationGroups.flat(),
  };
};

const parseCliArgs = (argv: readonly string[]): MdxHygieneOptions => {
  const flags = parseStrictFlags(argv, {
    "content-dir": { type: "string" },
  });

  const contentDir = readStringFlag(flags, "content-dir");

  return contentDir === undefined ? {} : { contentDir };
};

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2));
  const result = await checkMdxHygiene(options);

  if (result.violations.length > 0) {
    for (const violation of result.violations) {
      process.stderr.write(
        `[mdx-hygiene] ${violation.rule} | ${violation.file}:${String(violation.line)}: ${violation.message}\n`
      );
    }

    process.stderr.write(
      `[mdx-hygiene] FAILED: ${String(result.violations.length)} violation(s) across ${String(result.checkedFiles)} MDX file(s).\n`
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `[mdx-hygiene] OK: ${String(result.checkedFiles)} MDX file(s) verified (${String(result.knownAuthors.length)} known author(s)).\n`
    );
  }
}
