interface MarkdownSegment {
  readonly kind: "code" | "prose";
  readonly text: string;
}

interface FenceInfo {
  readonly char: string;
  readonly length: number;
}

interface ParsedSlice {
  readonly end: number;
  readonly value: string;
}

const FENCE_OPEN_RE = /^[ \t]*(?<fence>`{3,}|~{3,})(?<info>.*)$/u;
const QUOTE_CHARS: ReadonlySet<string> = new Set(['"', "'", "`"]);

const ESCAPE_MAP: ReadonlyMap<string, string> = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);

const isQuoteChar = (ch: string | undefined): boolean =>
  ch !== undefined && QUOTE_CHARS.has(ch);

const matchFenceOpen = (line: string): FenceInfo | null => {
  const openMatch = FENCE_OPEN_RE.exec(line);
  const fence = openMatch?.groups?.["fence"] ?? "";
  const char = fence[0] ?? "";
  const info = openMatch?.groups?.["info"] ?? "";

  if (char.length === 0 || (char === "`" && info.includes("`"))) {
    return null;
  }

  return { char, length: fence.length };
};

const isClosingFenceLine = (trimmed: string, fence: FenceInfo): boolean =>
  trimmed.length >= fence.length &&
  trimmed === fence.char.repeat(trimmed.length);

const splitByCodeFences = (source: string): readonly MarkdownSegment[] => {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const segments: MarkdownSegment[] = [];
  let buffer: string[] = [];
  let activeFence: FenceInfo | null = null;

  const flush = (kind: "code" | "prose"): void => {
    if (buffer.length > 0) {
      segments.push({ kind, text: buffer.join("\n") });
      buffer = [];
    }
  };

  for (const line of lines) {
    if (activeFence === null) {
      const opened = matchFenceOpen(line);

      if (opened !== null) {
        flush("prose");
        activeFence = opened;
      }

      buffer.push(line);
      continue;
    }

    buffer.push(line);

    if (isClosingFenceLine(line.trim(), activeFence)) {
      flush("code");
      activeFence = null;
    }
  }

  flush(activeFence === null ? "prose" : "code");

  return segments;
};

const readStringLiteral = (
  source: string,
  startIndex: number
): ParsedSlice | null => {
  const quote = source[startIndex];

  if (!isQuoteChar(quote)) {
    return null;
  }

  let value = "";
  let index = startIndex + 1;

  while (index < source.length) {
    const ch = source[index];

    if (ch === "\\") {
      const next = source[index + 1];

      if (next === undefined) {
        return null;
      }

      value += ESCAPE_MAP.get(next) ?? next;
      index += 2;
      continue;
    }

    if (ch === quote) {
      return { end: index + 1, value };
    }

    value += ch ?? "";
    index += 1;
  }

  return null;
};

const skipIfStringLiteral = (source: string, index: number): number | null => {
  if (!isQuoteChar(source[index])) {
    return null;
  }

  return readStringLiteral(source, index)?.end ?? -1;
};

const findBalancedEnd = (
  source: string,
  openIndex: number,
  openChar: string,
  closeChar: string
): number => {
  let depth = 0;
  let index = openIndex;

  while (index < source.length) {
    const afterStr = skipIfStringLiteral(source, index);

    if (afterStr !== null) {
      if (afterStr === -1) {
        return -1;
      }

      index = afterStr;
      continue;
    }

    const ch = source[index];

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;

      if (depth === 0) {
        return index + 1;
      }
    }

    index += 1;
  }

  return -1;
};

const findJsxTagEnd = (source: string, openTagIndex: number): number => {
  let index = openTagIndex + 1;

  while (index < source.length) {
    const afterStr = skipIfStringLiteral(source, index);

    if (afterStr !== null) {
      if (afterStr === -1) {
        return -1;
      }

      index = afterStr;
      continue;
    }

    const ch = source[index];

    if (ch === "{") {
      const exprEnd = findBalancedEnd(source, index, "{", "}");

      if (exprEnd === -1) {
        return -1;
      }

      index = exprEnd;
      continue;
    }

    if (ch === ">") {
      return index + 1;
    }

    index += 1;
  }

  return -1;
};

const skipWhitespace = (source: string, start: number): number => {
  let index = start;

  while (index < source.length && /\s/u.test(source[index] ?? "")) {
    index += 1;
  }

  return index;
};

const readStringArrayElements = (
  source: string,
  openIndex: number,
  endIndex: number
): readonly string[] => {
  const parts: string[] = [];
  let cursor = openIndex + 1;

  while (cursor < endIndex - 1) {
    cursor = skipWhitespace(source, cursor);
    const lit = readStringLiteral(source, cursor);

    if (lit === null) {
      cursor += 1;
    } else {
      parts.push(lit.value);
      cursor = lit.end;
    }
  }

  return parts;
};

const readStringArrayExpr = (
  source: string,
  startIndex: number
): ParsedSlice | null => {
  const arrayEnd = findBalancedEnd(source, startIndex, "[", "]");

  if (arrayEnd === -1) {
    return null;
  }

  const parts = readStringArrayElements(source, startIndex, arrayEnd);
  const afterArray = skipWhitespace(source, arrayEnd);

  const joinMatch = /^\.join\(\s*(?<sep>["'][^"']*["'])\s*\)/u.exec(
    source.slice(afterArray)
  );

  if (joinMatch?.groups?.["sep"] !== undefined) {
    const separator =
      readStringLiteral(joinMatch.groups["sep"], 0)?.value ?? "\n";

    return {
      end: afterArray + joinMatch[0].length,
      value: parts.join(separator),
    };
  }

  return { end: arrayEnd, value: parts.join("\n") };
};

const readJsExprValue = (
  source: string,
  startIndex: number
): ParsedSlice | null => {
  const index = skipWhitespace(source, startIndex);
  const ch = source[index];

  if (isQuoteChar(ch)) {
    return readStringLiteral(source, index);
  }

  if (ch === "[") {
    return readStringArrayExpr(source, index);
  }

  return null;
};

const readJsxAttrValue = (
  tagSource: string,
  attrName: string
): string | null => {
  const pattern = new RegExp(`\\b${attrName}\\s*=\\s*`, "gu");

  for (const match of tagSource.matchAll(pattern)) {
    const valueStart = match.index + match[0].length;
    const ch = tagSource[valueStart];

    if (isQuoteChar(ch)) {
      const lit = readStringLiteral(tagSource, valueStart);

      if (lit !== null) {
        return lit.value;
      }
    } else if (ch === "{") {
      const exprEnd = findBalancedEnd(tagSource, valueStart, "{", "}");

      if (exprEnd !== -1) {
        const inner = tagSource.slice(valueStart + 1, exprEnd - 1);
        const parsed = readJsExprValue(inner, 0);

        if (parsed !== null) {
          return parsed.value;
        }
      }
    }
  }

  return null;
};

const readJsxRawExpr = (tagSource: string, attrName: string): string | null => {
  const pattern = new RegExp(`\\b${attrName}\\s*=\\s*\\{`, "gu");
  const match = pattern.exec(tagSource);

  if (match === null) {
    return null;
  }

  const braceStart = match.index + match[0].length - 1;
  const braceEnd = findBalancedEnd(tagSource, braceStart, "{", "}");

  return braceEnd === -1 ? null : tagSource.slice(braceStart + 1, braceEnd - 1);
};

const readObjectProperty = (
  objectSource: string,
  propName: string
): string | null => {
  const pattern = new RegExp(`(?:^|[,{\\s])${propName}\\s*:\\s*`, "gu");

  for (const match of objectSource.matchAll(pattern)) {
    const parsed = readJsExprValue(objectSource, match.index + match[0].length);

    if (parsed !== null) {
      return parsed.value;
    }
  }

  return null;
};

const extractTopLevelObjects = (arraySource: string): readonly string[] => {
  const objects: string[] = [];
  let index = 0;

  while (index < arraySource.length) {
    const afterStr = skipIfStringLiteral(arraySource, index);

    if (afterStr !== null) {
      if (afterStr === -1) {
        break;
      }

      index = afterStr;
      continue;
    }

    if (arraySource[index] === "{") {
      const objEnd = findBalancedEnd(arraySource, index, "{", "}");

      if (objEnd === -1) {
        break;
      }

      objects.push(arraySource.slice(index, objEnd));
      index = objEnd;
      continue;
    }

    index += 1;
  }

  return objects;
};

const HTML_ENTITIES: ReadonlyMap<string, string> = new Map([
  ["&#39;", "'"],
  ["&amp;", "&"],
  ["&apos;", "'"],
  ["&gt;", ">"],
  ["&lt;", "<"],
  ["&mdash;", "—"],
  ["&quot;", '"'],
  ["&rarr;", "→"],
]);

const HTML_ENTITY_RE = /&(?:amp|apos|#39|gt|lt|mdash|quot|rarr);/gu;

const htmlToInlineMarkdown = (input: string): string =>
  input
    .replaceAll(/\{\s*["']\s*["']\s*\}/gu, " ")
    .replaceAll(
      /<code>(?<inner>[\s\S]*?)<\/code>/gu,
      (_, inner: string) => `\`${inner.replaceAll(/\s+/gu, " ").trim()}\``
    )
    .replaceAll(
      /<strong>(?<inner>[\s\S]*?)<\/strong>/gu,
      (_, inner: string) => `**${inner.replaceAll(/\s+/gu, " ").trim()}**`
    )
    .replaceAll(
      /<em>(?<inner>[\s\S]*?)<\/em>/gu,
      (_, inner: string) => `*${inner.replaceAll(/\s+/gu, " ").trim()}*`
    )
    .replaceAll(
      /<a\b[^>]*href=["'](?<href>[^"']+)["'][^>]*>(?<label>[\s\S]*?)<\/a>/gu,
      (_, href: string, label: string) =>
        `[${label.replaceAll(/\s+/gu, " ").trim()}](${href})`
    )
    .replaceAll(/<\/?(?:div|p|ul|ol|span)\b[^>]*>/gu, " ")
    .replaceAll(HTML_ENTITY_RE, (entity) => HTML_ENTITIES.get(entity) ?? entity)
    .replaceAll(/\s+/gu, " ")
    .trim();

const extractListItems = (html: string): readonly string[] => {
  const items: string[] = [];

  for (const match of html.matchAll(/<li\b[^>]*>(?<body>[\s\S]*?)<\/li>/gu)) {
    const cleaned = htmlToInlineMarkdown(match.groups?.["body"] ?? "");

    if (cleaned.length > 0) {
      items.push(cleaned);
    }
  }

  return items;
};

const renderCodeBlockMarkdown = (tagSource: string): string => {
  const lang = readJsxAttrValue(tagSource, "lang") ?? "";
  const code = readJsxAttrValue(tagSource, "code") ?? "";

  return code.trim().length === 0
    ? ""
    : `\`\`\`${lang}\n${code.trimEnd()}\n\`\`\``;
};

const renderCodeTabsMarkdown = (tagSource: string): string => {
  const tabsExpr = readJsxRawExpr(tagSource, "tabs");

  if (tabsExpr === null) {
    return "";
  }

  const blocks: string[] = [];

  for (const obj of extractTopLevelObjects(tabsExpr)) {
    const label = readObjectProperty(obj, "label") ?? "Snippet";
    const lang = readObjectProperty(obj, "lang") ?? "";
    const code = readObjectProperty(obj, "code") ?? "";

    if (code.trim().length > 0) {
      blocks.push(`#### ${label}\n\n\`\`\`${lang}\n${code.trimEnd()}\n\`\`\``);
    }
  }

  return blocks.join("\n\n");
};

const renderCtaBandMarkdown = (tagSource: string): string => {
  const title = readJsxAttrValue(tagSource, "title");
  const subtitle = readJsxAttrValue(tagSource, "subtitle");
  const links: string[] = [];

  for (const attr of ["primaryCta", "secondaryCta"]) {
    const expr = readJsxRawExpr(tagSource, attr);

    if (expr === null) {
      continue;
    }

    const href = readObjectProperty(expr, "href");
    const label = readObjectProperty(expr, "label");

    if (href !== null && label !== null) {
      links.push(`[${label}](${href})`);
    }
  }

  const lines: string[] = [];

  if (title !== null) {
    lines.push(`**${title}**`);
  }

  if (subtitle !== null) {
    lines.push(subtitle);
  }

  if (links.length > 0) {
    lines.push(links.join(" · "));
  }

  return lines.join("\n\n");
};

const renderCalloutMarkdown = (
  tagSource: string,
  innerBody: string
): string => {
  const title = readJsxAttrValue(tagSource, "title");
  const cleaned = htmlToInlineMarkdown(innerBody);

  if (title !== null && title.length > 0) {
    return `> **${title}:** ${cleaned}`;
  }

  const tone = readJsxAttrValue(tagSource, "tone") ?? "note";

  return `> **${tone.slice(0, 1).toUpperCase()}${tone.slice(1)}:** ${cleaned}`;
};

const CARD_RE = /<Card(?=\s)[^>]*>(?<body>[\s\S]*?)<\/Card>/gu;

const renderCardsMarkdown = (innerBody: string): string =>
  [...innerBody.matchAll(CARD_RE)]
    .map((match) => {
      const title = readJsxAttrValue(match[0], "title") ?? "";
      const href = readJsxAttrValue(match[0], "href") ?? "";
      const body = htmlToInlineMarkdown(match.groups?.["body"] ?? "");

      return `- [${title}](${href}): ${body}`;
    })
    .join("\n");

const extractSlotItems = (
  innerBody: string,
  slot: string
): readonly string[] => {
  const match = new RegExp(
    `<(?:div|ul)\\b[^>]*slot=["']${slot}["'][^>]*>(?<content>[\\s\\S]*?)<\\/(?:div|ul)>`,
    "u"
  ).exec(innerBody);

  return extractListItems(match?.groups?.["content"] ?? "");
};

const renderBeforeAfterMarkdown = (
  tagSource: string,
  innerBody: string
): string => {
  const pairs: readonly (readonly [string, readonly string[]])[] = [
    [
      readJsxAttrValue(tagSource, "beforeLabel") ?? "Before",
      extractSlotItems(innerBody, "before"),
    ],
    [
      readJsxAttrValue(tagSource, "afterLabel") ?? "After",
      extractSlotItems(innerBody, "after"),
    ],
  ];

  return pairs
    .flatMap(([label, items]) =>
      items.length > 0
        ? [`**${label}:**\n${items.map((item) => `- ${item}`).join("\n")}`]
        : []
    )
    .join("\n\n");
};

const renderStepsMarkdown = (innerBody: string): string =>
  extractListItems(innerBody)
    .map((item, index) => `${String(index + 1)}. ${item}`)
    .join("\n");

const renderScreenshotMarkdown = (tagSource: string): string => {
  const name = readJsxAttrValue(tagSource, "name") ?? "";
  const alt = readJsxAttrValue(tagSource, "alt") ?? "";

  return `![${alt}](/docs/screenshots/${name}-light.webp)`;
};

const SELF_CLOSING_RENDERERS: ReadonlyMap<string, (openTag: string) => string> =
  new Map([
    ["CodeBlock", renderCodeBlockMarkdown],
    ["CodeTabs", renderCodeTabsMarkdown],
    ["CtaBand", renderCtaBandMarkdown],
    ["Screenshot", renderScreenshotMarkdown],
  ]);

const PAIRED_RENDERERS: ReadonlyMap<
  string,
  (openTag: string, innerBody: string) => string
> = new Map([
  ["BeforeAfter", renderBeforeAfterMarkdown],
  ["Callout", renderCalloutMarkdown],
  ["Cards", (_openTag, innerBody) => renderCardsMarkdown(innerBody)],
  ["Steps", (_openTag, innerBody) => renderStepsMarkdown(innerBody)],
]);

const JSX_COMPONENT_RE =
  /<(?<name>CodeTabs|CodeBlock|CtaBand|Callout|Cards|BeforeAfter|Screenshot|Steps)(?=[\s/>])/u;

const consumeJsxComponent = (
  prose: string,
  start: number,
  tagName: string
): { readonly nextCursor: number; readonly rendered: string } | null => {
  const tagEnd = findJsxTagEnd(prose, start);

  if (tagEnd === -1) {
    return null;
  }

  const openTag = prose.slice(start, tagEnd);

  if (openTag.endsWith("/>")) {
    const renderer = SELF_CLOSING_RENDERERS.get(tagName);

    return { nextCursor: tagEnd, rendered: renderer?.(openTag) ?? "" };
  }

  const closeMarker = `</${tagName}>`;
  const closeIndex = prose.indexOf(closeMarker, tagEnd);

  if (closeIndex === -1) {
    return null;
  }

  const renderer = PAIRED_RENDERERS.get(tagName);

  return {
    nextCursor: closeIndex + closeMarker.length,
    rendered: renderer?.(openTag, prose.slice(tagEnd, closeIndex)) ?? "",
  };
};

const replaceJsxComponents = (prose: string): string => {
  let output = "";
  let cursor = 0;

  while (cursor < prose.length) {
    const match = JSX_COMPONENT_RE.exec(prose.slice(cursor));

    if (match === null) {
      return output + prose.slice(cursor);
    }

    const start = cursor + match.index;

    const consumed = consumeJsxComponent(
      prose,
      start,
      match.groups?.["name"] ?? ""
    );

    if (consumed === null) {
      return output + prose.slice(cursor);
    }

    output += prose.slice(cursor, start) + consumed.rendered;
    cursor = consumed.nextCursor;
  }

  return output;
};

const stripMdxProseScaffolding = (prose: string): string =>
  replaceJsxComponents(
    prose
      .replaceAll(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gmu, "")
      .replaceAll(/\{\/\*[\s\S]*?\*\/\}/gu, "")
      // Wrappers whose Markdown children already read well on their own.
      .replaceAll(/^[ \t]*<\/?(?:CodeGroup|StepList)>[ \t]*$/gmu, "")
  ).replaceAll(/\n{3,}/gu, "\n\n");

/**
 * Converts MDX content into clean plain Markdown for `.md` endpoints and
 * `llms-full.txt`:
 * - Preserves everything inside fenced code blocks verbatim (including SDK imports).
 * - Strips top-level MDX ESM imports and comments outside fences.
 * - Renders MDX UI components (`CodeTabs`, `CodeBlock`, `Callout`, `BeforeAfter`,
 *   `Steps`, `CtaBand`, `Cards`) as standard Markdown.
 */
export const cleanRawMarkdown = (body: string): string => {
  const parts: string[] = [];

  for (const segment of splitByCodeFences(body)) {
    if (segment.kind === "code") {
      parts.push(segment.text);
      continue;
    }

    const cleaned = stripMdxProseScaffolding(segment.text).replaceAll(
      /^\n+|\n+$/gu,
      ""
    );

    if (cleaned.length > 0) {
      parts.push(cleaned);
    }
  }

  return parts.join("\n\n").trim();
};

const MARKDOWN_MIRROR_ROUTE_RE =
  /^\/(?:docs(?:\/.*)?|pricing|enterprise|blog\/[^/]+|changelog\/[^/]+)$/u;

const absoluteDocsUrl = (origin: string, href: string): string => {
  const hashIndex = href.indexOf("#");
  const withoutHash = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? "" : href.slice(hashIndex);
  const queryIndex = withoutHash.indexOf("?");

  const rawPathname =
    queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);

  const query = queryIndex === -1 ? "" : withoutHash.slice(queryIndex);

  const pathname =
    rawPathname.length > 1 ? rawPathname.replace(/\/+$/u, "") : rawPathname;

  const hasExtension = /\.[a-z0-9]+$/iu.test(pathname);

  const suffix =
    !hasExtension && MARKDOWN_MIRROR_ROUTE_RE.test(pathname) ? ".md" : "";

  return `${origin}${pathname}${suffix}${query}${fragment}`;
};

/**
 * Points site-relative links at absolute URLs, and routes with `.md` mirrors at their `.md`
 * version, so an agent that fetched one page can follow its links without parsing HTML. Code is
 * left alone.
 */
export const absolutizeDocsLinks = (markdown: string, origin: string): string =>
  splitByCodeFences(markdown)
    .map((segment) =>
      segment.kind === "code"
        ? segment.text
        : segment.text.replaceAll(
            /\]\((?<href>\/[^)\s]*)\)/gu,
            (_match, href: string) => `](${absoluteDocsUrl(origin, href)})`
          )
    )
    .join("\n");
