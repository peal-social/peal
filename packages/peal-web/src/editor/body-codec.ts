import type { JSONContent } from "@tiptap/core";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type Block,
  type Body,
  type Inline,
  type ListItem,
  type Mark,
  maxAltTextLength,
  maxLinkLength,
} from "peal-domain-blogs/Article/Body";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

// ---------------------------------------------------------------------------
// Plain-text <-> TipTap JSON codec (for social posts: lossless lists & breaks)
// ---------------------------------------------------------------------------

const paragraphOfLines = (lines: ReadonlyArray<string>): JSONContent => {
  const content: Array<JSONContent> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.length > 0) {
      content.push({ type: "text", text: line });
    }
    if (i < lines.length - 1) {
      content.push({ type: "hardBreak" });
    }
  }
  return content.length === 0 ? { type: "paragraph" } : { type: "paragraph", content };
};

interface ParsedListMarker {
  readonly kind: "bullet" | "ordered";
  readonly num: number;
  readonly text: string;
}

const parseListMarkerAtDepth = (line: string, depth: number): ParsedListMarker | null => {
  const indent = "  ".repeat(depth);
  if (!line.startsWith(indent)) {
    return null;
  }
  const rest = line.slice(indent.length);
  if (rest.startsWith("- ")) {
    return { kind: "bullet", num: 0, text: rest.slice(2) };
  }
  const ordered = /^([1-9]\d*)\. (.*)$/u.exec(rest);
  if (ordered !== null) {
    const num = Number(ordered[1]);
    if (Number.isSafeInteger(num)) {
      return { kind: "ordered", num, text: ordered[2] ?? "" };
    }
  }
  return null;
};

const parseListAtDepth = (
  lines: ReadonlyArray<string>,
  startIndex: number,
  depth: number,
): { readonly node: JSONContent; readonly nextIndex: number } | null => {
  const firstLine = lines[startIndex];
  if (firstLine === undefined) {
    return null;
  }
  const firstMarker = parseListMarkerAtDepth(firstLine, depth);
  if (firstMarker === null) {
    return null;
  }
  const kind = firstMarker.kind;
  const start = firstMarker.num;
  const items: Array<JSONContent> = [];
  let idx = startIndex;

  while (idx < lines.length) {
    const line = lines[idx];
    if (line === undefined) {
      break;
    }
    const marker = parseListMarkerAtDepth(line, depth);
    if (marker === null || marker.kind !== kind) {
      break;
    }
    if (kind === "ordered" && marker.num !== start + items.length) {
      break;
    }
    idx += 1;
    const itemContent: Array<JSONContent> = [paragraphOfLines([marker.text])];
    while (idx < lines.length) {
      const nextLine = lines[idx];
      if (nextLine === undefined || parseListMarkerAtDepth(nextLine, depth + 1) === null) {
        break;
      }
      const nested = parseListAtDepth(lines, idx, depth + 1);
      if (nested === null) {
        break;
      }
      itemContent.push(nested.node);
      idx = nested.nextIndex;
    }
    items.push({ type: "listItem", content: itemContent });
  }

  if (items.length === 0) {
    return null;
  }
  if (kind === "ordered" && depth === 0 && items.length === 1 && start !== 1) {
    return null;
  }
  let node: JSONContent;
  if (kind === "bullet") {
    node = { type: "bulletList", content: items };
  } else if (start === 1) {
    node = { type: "orderedList", content: items };
  } else {
    node = { type: "orderedList", attrs: { start }, content: items };
  }
  return { node, nextIndex: idx };
};

/**
 * Converts plain text into a ProseMirror JSON document without raw HTML
 * parsing, losslessly preserving blank lines, line breaks (`\n`), bullet
 * lists (`- item`), ordered lists (`1. item` / custom starts), and nested lists.
 */
export const plainTextToTiptapDoc = (text: string): JSONContent => {
  if (text === "") {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
  const blocks: Array<JSONContent> = text.split("\n\n").map((block) => {
    if (block === "") {
      return { type: "paragraph" };
    }
    const lines = block.split("\n");
    const parsedList = parseListAtDepth(lines, 0, 0);
    if (parsedList !== null && parsedList.nextIndex === lines.length) {
      return parsedList.node;
    }
    return paragraphOfLines(lines);
  });
  return { type: "doc", content: blocks };
};

const extractInlineText = (node: JSONContent): string => {
  if (node.type === "text") {
    return node.text ?? "";
  }
  if (node.type === "hardBreak") {
    return "\n";
  }
  const children = node.content;
  if (children === undefined || children.length === 0) {
    return "";
  }
  return children.map(extractInlineText).join("");
};

const serializeList = (list: JSONContent, depth: number): string => {
  const indent = "  ".repeat(depth);
  const items = list.content ?? [];
  if (list.type === "bulletList") {
    return items.map((item) => serializeListItem(item, `${indent}- `, depth)).join("\n");
  }
  const decodedStart = Schema.decodeUnknownOption(Schema.Finite)(list.attrs?.["start"]);
  const start = Option.isSome(decodedStart) ? Math.max(1, Math.trunc(decodedStart.value)) : 1;
  return items
    .map((item, idx) => serializeListItem(item, `${indent}${start + idx}. `, depth))
    .join("\n");
};

const serializeListItem = (item: JSONContent, prefix: string, depth: number): string => {
  const children = item.content ?? [];
  if (children.length === 0) {
    return prefix;
  }
  const lines: Array<string> = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (child === undefined) {
      continue;
    }
    if (child.type === "bulletList" || child.type === "orderedList") {
      lines.push(serializeList(child, depth + 1));
    } else {
      const text = extractInlineText(child);
      lines.push(i === 0 ? `${prefix}${text}` : text);
    }
  }
  return lines.join("\n");
};

/**
 * Serializes a TipTap ProseMirror JSON document into clean plain text suitable
 * for social publishing.
 */
export const tiptapDocToPlainText = (doc: JSONContent): string => {
  const blocks = doc.content;
  if (blocks === undefined || blocks.length === 0) {
    return "";
  }
  const parts: Array<string> = [];
  for (const block of blocks) {
    if (block.type === "bulletList" || block.type === "orderedList") {
      parts.push(serializeList(block, 0));
      continue;
    }
    parts.push(extractInlineText(block));
  }
  return parts.join("\n\n");
};

// ---------------------------------------------------------------------------
// peal-domain-blogs Article Body <-> TipTap JSON codec (strict allow-list)
// ---------------------------------------------------------------------------

const safeLinkRe = /^(?:https?:\/\/[^\s/?#]+[^\s]*|mailto:[^\s]+)$/iu;

const sanitizeText = (raw: string): string => raw.replaceAll("\u0000", "").toWellFormed();

const isSafeHref = (href: string): boolean =>
  href.length > 0 && href.length <= maxLinkLength && safeLinkRe.test(href);

const hasSchemeRe = /^[a-z][a-z0-9+.-]*:/iu;

export const normalizeLinkHref = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  const candidate = hasSchemeRe.test(trimmed) ? trimmed : `https://${trimmed}`;
  return isSafeHref(candidate) ? candidate : null;
};

const decodeString = Schema.decodeUnknownOption(Schema.String);
const decodeInt = Schema.decodeUnknownOption(Schema.Int);

const sanitizeMarks = (marks: JSONContent["marks"]): Array<Mark> | undefined => {
  if (marks === undefined || marks.length === 0) {
    return undefined;
  }
  const out: Array<Mark> = [];
  for (const mark of marks) {
    if (
      mark.type === "bold" ||
      mark.type === "italic" ||
      mark.type === "strike" ||
      mark.type === "code"
    ) {
      out.push({ type: mark.type });
    } else if (mark.type === "link") {
      const hrefOpt = decodeString(mark.attrs?.["href"]);
      if (Option.isSome(hrefOpt) && isSafeHref(hrefOpt.value)) {
        out.push({ type: "link", attrs: { href: hrefOpt.value } });
      }
    }
  }
  return out.length > 0 ? out : undefined;
};

const sanitizeInlines = (
  nodes: ReadonlyArray<JSONContent> | undefined,
): Array<Inline> | undefined => {
  if (nodes === undefined || nodes.length === 0) {
    return undefined;
  }
  const out: Array<Inline> = [];
  for (const node of nodes) {
    if (node.type === "hardBreak") {
      out.push({ type: "hardBreak" });
    } else if (node.type === "text" && node.text !== undefined) {
      const text = sanitizeText(node.text);
      if (text.length === 0) {
        continue;
      }
      const marks = sanitizeMarks(node.marks);
      out.push(marks === undefined ? { type: "text", text } : { type: "text", text, marks });
    }
  }
  return out.length > 0 ? out : undefined;
};

const decodeMediaAssetId = Schema.decodeUnknownOption(MediaAssetId);

const sanitizeBlock = (node: JSONContent, depth: number): Block | null => {
  if (depth > 7) {
    const fallbackText = sanitizeText(extractInlineText(node));
    return fallbackText.length > 0
      ? { type: "paragraph", content: [{ type: "text", text: fallbackText }] }
      : null;
  }

  if (node.type === "paragraph") {
    const content = sanitizeInlines(node.content);
    return content === undefined ? { type: "paragraph" } : { type: "paragraph", content };
  }

  if (node.type === "heading") {
    const rawLevel = node.attrs?.["level"];
    let clamped: 2 | 3 | 4 = 2;
    if (rawLevel === 4) {
      clamped = 4;
    } else if (rawLevel === 3) {
      clamped = 3;
    }
    const content = sanitizeInlines(node.content);
    return content === undefined
      ? { type: "heading", attrs: { level: clamped } }
      : { type: "heading", attrs: { level: clamped }, content };
  }

  if (node.type === "horizontalRule") {
    return { type: "horizontalRule" };
  }

  if (node.type === "codeBlock") {
    const text = sanitizeText(extractInlineText(node));
    return text.length > 0
      ? { type: "codeBlock", content: [{ type: "text", text }] }
      : { type: "codeBlock" };
  }

  if (node.type === "blockquote") {
    const children = sanitizeBlocks(node.content, depth + 1);
    return {
      type: "blockquote",
      content: children.length > 0 ? children : [{ type: "paragraph" }],
    };
  }

  if (node.type === "bulletList") {
    const items = sanitizeListItems(node.content, depth + 1);
    return items.length > 0 ? { type: "bulletList", content: items } : null;
  }

  if (node.type === "orderedList") {
    const items = sanitizeListItems(node.content, depth + 1);
    if (items.length === 0) {
      return null;
    }
    const rawStart = decodeInt(node.attrs?.["start"]);
    const start =
      Option.isSome(rawStart) &&
      rawStart.value >= 0 &&
      rawStart.value <= 1_000_000 &&
      rawStart.value !== 1
        ? rawStart.value
        : undefined;
    return start === undefined
      ? { type: "orderedList", content: items }
      : { type: "orderedList", attrs: { start }, content: items };
  }

  if (node.type === "image") {
    const assetId = decodeMediaAssetId(node.attrs?.["assetId"]);
    if (Option.isNone(assetId)) {
      return null;
    }
    const altRaw = Option.getOrElse(decodeString(node.attrs?.["alt"]), () => "");
    return {
      type: "image",
      attrs: {
        assetId: assetId.value,
        alt: sanitizeText(altRaw).slice(0, maxAltTextLength),
      },
    };
  }

  const fallbackText = sanitizeText(extractInlineText(node));
  return fallbackText.length > 0
    ? { type: "paragraph", content: [{ type: "text", text: fallbackText }] }
    : null;
};

const sanitizeListItems = (
  nodes: ReadonlyArray<JSONContent> | undefined,
  depth: number,
): Array<ListItem> => {
  if (nodes === undefined) {
    return [];
  }
  const items: Array<ListItem> = [];
  for (const item of nodes) {
    if (item.type !== "listItem") {
      continue;
    }
    const blocks = sanitizeBlocks(item.content, depth + 1);
    items.push({
      type: "listItem",
      content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
    });
  }
  return items;
};

const sanitizeBlocks = (
  nodes: ReadonlyArray<JSONContent> | undefined,
  depth: number,
): Array<Block> => {
  if (nodes === undefined) {
    return [];
  }
  const out: Array<Block> = [];
  for (const node of nodes) {
    const block = sanitizeBlock(node, depth);
    if (block !== null) {
      out.push(block);
    }
  }
  return out;
};

export const EMPTY_ARTICLE_BODY: Body = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

/**
 * Sanitizes any TipTap ProseMirror JSON document into a strictly allow-listed
 * `peal-domain-blogs/Article/Body`.
 */
export const tiptapDocToArticleBody = (doc: JSONContent): Body => {
  const blocks = sanitizeBlocks(doc.content, 1);
  return {
    type: "doc",
    content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
  };
};

const inlineToJson = (node: Inline): JSONContent => {
  if (node.type === "hardBreak") {
    return { type: "hardBreak" };
  }
  return node.marks === undefined
    ? { type: "text", text: node.text }
    : {
        type: "text",
        text: node.text,
        marks: node.marks.map((m) =>
          m.type === "link" ? { type: "link", attrs: { href: m.attrs.href } } : { type: m.type },
        ),
      };
};

const blockToJson = (block: Block): JSONContent =>
  Match.value(block).pipe(
    Match.withReturnType<JSONContent>(),
    Match.discriminatorsExhaustive("type")({
      paragraph: (b) =>
        b.content === undefined
          ? { type: "paragraph" }
          : { type: "paragraph", content: b.content.map(inlineToJson) },
      heading: (b) =>
        b.content === undefined
          ? { type: "heading", attrs: { level: b.attrs.level } }
          : {
              type: "heading",
              attrs: { level: b.attrs.level },
              content: b.content.map(inlineToJson),
            },
      horizontalRule: () => ({ type: "horizontalRule" }),
      codeBlock: (b) =>
        b.content === undefined
          ? { type: "codeBlock" }
          : {
              type: "codeBlock",
              content: b.content.map((c) => ({ type: "text", text: c.text })),
            },
      blockquote: (b) => ({ type: "blockquote", content: b.content.map(blockToJson) }),
      bulletList: (b) => ({
        type: "bulletList",
        content: b.content.map((item) => ({
          type: "listItem",
          content: item.content.map(blockToJson),
        })),
      }),
      orderedList: (b) =>
        b.attrs === undefined
          ? {
              type: "orderedList",
              content: b.content.map((item) => ({
                type: "listItem",
                content: item.content.map(blockToJson),
              })),
            }
          : {
              type: "orderedList",
              attrs: { ...b.attrs },
              content: b.content.map((item) => ({
                type: "listItem",
                content: item.content.map(blockToJson),
              })),
            },
      image: (b) => ({
        type: "image",
        attrs: { assetId: b.attrs.assetId, alt: b.attrs.alt },
      }),
    }),
  );

/**
 * Converts a `peal-domain-blogs/Article/Body` to a TipTap `JSONContent` document.
 */
export const articleBodyToTiptapDoc = (body: Body): JSONContent => ({
  type: "doc",
  content: body.content.length > 0 ? body.content.map(blockToJson) : [{ type: "paragraph" }],
});

export const encodeArticleBodyJson = (body: Body): string => JSON.stringify(body);

const JsonDocSchema = Schema.Struct({
  type: Schema.Literal("doc"),
  content: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});
const decodeJsonDoc = Schema.decodeUnknownOption(JsonDocSchema);

/**
 * Parses a JSON-serialized `Body` (or falls back cleanly to plain-text paragraphs
 * when edited via a headless fallback `<textarea>`).
 */
export const decodeArticleBodyJson = (raw: string): Body => {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return EMPTY_ARTICLE_BODY;
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Option.isSome(decodeJsonDoc(parsed))) {
        return tiptapDocToArticleBody(parsed as JSONContent);
      }
    } catch {
      // Fall through to plain-text conversion.
    }
  }
  return tiptapDocToArticleBody(plainTextToTiptapDoc(raw));
};

export const articleBodyPlainText = (body: Body): string =>
  tiptapDocToPlainText(articleBodyToTiptapDoc(body));

export const articleBodyWordCount = (body: Body): number => {
  const text = articleBodyPlainText(body).trim();
  if (text === "") {
    return 0;
  }
  return text.split(/\s+/u).length;
};

// ---------------------------------------------------------------------------
// Markdown (.md / .txt) -> TipTap JSON / peal-domain-blogs Body parser
// ---------------------------------------------------------------------------

const markdownFileExtensionRe = /\.(?:md|markdown|mdx|txt)$/iu;

export const isMarkdownFile = (fileName: string, contentType: string): boolean => {
  const normalizedType = (contentType.split(";").at(0) ?? "").trim().toLowerCase();
  return (
    normalizedType === "text/markdown" ||
    normalizedType === "text/x-markdown" ||
    normalizedType === "text/plain" ||
    markdownFileExtensionRe.test(fileName.trim())
  );
};

export const formatAttachmentBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
};

interface FrontmatterStripResult {
  readonly title: string | null;
  readonly body: string;
}

const stripFrontmatter = (raw: string): FrontmatterStripResult => {
  const normalized = raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (!normalized.startsWith("---\n")) {
    return { title: null, body: normalized };
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  const eofEnd = endIdx === -1 && normalized.endsWith("\n---") ? normalized.length - 4 : endIdx;
  if (eofEnd === -1) {
    return { title: null, body: normalized };
  }
  const header = normalized.slice(4, eofEnd);
  const rest = normalized.slice(eofEnd + (endIdx === -1 ? 4 : 5));
  const titleMatch = /^title\s*:\s*(.+)$/mu.exec(header);
  const rawTitle = titleMatch?.[1]?.trim() ?? "";
  const title = rawTitle.replace(/^["']|["']$/gu, "").trim();
  return { title: title !== "" ? title : null, body: rest };
};

const parseInlineMarkdown = (
  source: string,
  inheritedMarks: ReadonlyArray<NonNullable<JSONContent["marks"]>[number]> = [],
): Array<JSONContent> => {
  const out: Array<JSONContent> = [];
  const pushText = (
    text: string,
    extraMarks: ReadonlyArray<NonNullable<JSONContent["marks"]>[number]> = [],
  ) => {
    if (text.length === 0) {
      return;
    }
    const combined = [...inheritedMarks, ...extraMarks];
    out.push(
      combined.length > 0 ? { type: "text", text, marks: combined } : { type: "text", text },
    );
  };

  let cursor = 0;
  let plainStart = 0;
  const flushPlain = (end: number) => {
    if (end > plainStart) {
      pushText(source.slice(plainStart, end));
    }
  };

  while (cursor < source.length) {
    const rest = source.slice(cursor);

    // Inline code: `code`
    if (rest.startsWith("`")) {
      const close = rest.indexOf("`", 1);
      if (close > 1) {
        flushPlain(cursor);
        pushText(rest.slice(1, close), [{ type: "code" }]);
        cursor += close + 1;
        plainStart = cursor;
        continue;
      }
    }

    // Markdown image: ![alt](url) -> graceful safe link (Body image blocks require workspace MediaAssetId)
    const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/u.exec(rest);
    if (imgMatch !== null) {
      flushPlain(cursor);
      const alt = (imgMatch[1] ?? "").trim();
      const href = normalizeLinkHref(imgMatch[2] ?? "");
      const label = alt !== "" ? alt : (href ?? "Image");
      if (href !== null) {
        pushText(label, [{ type: "link", attrs: { href } }]);
      } else {
        pushText(label);
      }
      cursor += imgMatch[0].length;
      plainStart = cursor;
      continue;
    }

    // Markdown link: [label](url)
    const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/u.exec(rest);
    if (linkMatch !== null) {
      const href = normalizeLinkHref(linkMatch[2] ?? "");
      flushPlain(cursor);
      const innerLabel = linkMatch[1] ?? "";
      if (href !== null) {
        out.push(
          ...parseInlineMarkdown(innerLabel, [
            ...inheritedMarks,
            { type: "link", attrs: { href } },
          ]),
        );
      } else {
        out.push(...parseInlineMarkdown(innerLabel, inheritedMarks));
      }
      cursor += linkMatch[0].length;
      plainStart = cursor;
      continue;
    }

    // Bold + italic: ***text*** or ___text___
    const boldItalic = /^(?:\*\*\*([^\n*]+?)\*\*\*|___([^\n_]+?)___)/u.exec(rest);
    if (boldItalic !== null) {
      flushPlain(cursor);
      const inner = boldItalic[1] ?? boldItalic[2] ?? "";
      out.push(
        ...parseInlineMarkdown(inner, [...inheritedMarks, { type: "bold" }, { type: "italic" }]),
      );
      cursor += boldItalic[0].length;
      plainStart = cursor;
      continue;
    }

    // Bold: **text** or __text__
    const bold = /^(?:\*\*([^\n]+?)\*\*|__([^\n]+?)__)/u.exec(rest);
    if (bold !== null) {
      flushPlain(cursor);
      const inner = bold[1] ?? bold[2] ?? "";
      out.push(...parseInlineMarkdown(inner, [...inheritedMarks, { type: "bold" }]));
      cursor += bold[0].length;
      plainStart = cursor;
      continue;
    }

    // Strikethrough: ~~text~~
    const strike = /^~~([^\n]+?)~~/u.exec(rest);
    if (strike !== null) {
      flushPlain(cursor);
      out.push(...parseInlineMarkdown(strike[1] ?? "", [...inheritedMarks, { type: "strike" }]));
      cursor += strike[0].length;
      plainStart = cursor;
      continue;
    }

    // Italic: *text* or _text_ (avoid splitting snake_case words)
    const prevChar = cursor > 0 ? (source[cursor - 1] ?? "") : "";
    const italicStar = /^\*([^\s*][^\n*]*?)\*/u.exec(rest);
    if (italicStar !== null) {
      flushPlain(cursor);
      out.push(
        ...parseInlineMarkdown(italicStar[1] ?? "", [...inheritedMarks, { type: "italic" }]),
      );
      cursor += italicStar[0].length;
      plainStart = cursor;
      continue;
    }
    if (!/\w/u.test(prevChar)) {
      const italicUnder = /^_([^\s_][^\n_]*?)_(?!\w)/u.exec(rest);
      if (italicUnder !== null) {
        flushPlain(cursor);
        out.push(
          ...parseInlineMarkdown(italicUnder[1] ?? "", [...inheritedMarks, { type: "italic" }]),
        );
        cursor += italicUnder[0].length;
        plainStart = cursor;
        continue;
      }
    }

    cursor += 1;
  }

  flushPlain(source.length);
  return out;
};

const markdownParagraphOfLines = (lines: ReadonlyArray<string>): JSONContent => {
  const content: Array<JSONContent> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.length > 0) {
      content.push(...parseInlineMarkdown(line));
    }
    if (i < lines.length - 1) {
      content.push({ type: "hardBreak" });
    }
  }
  return content.length === 0 ? { type: "paragraph" } : { type: "paragraph", content };
};

const parseMarkdownListMarker = (
  line: string,
): {
  readonly indent: number;
  readonly kind: "bullet" | "ordered";
  readonly start: number;
  readonly text: string;
} | null => {
  const indentMatch = /^([ \t]*)/u.exec(line);
  const rawIndent = indentMatch?.[1] ?? "";
  const indent = rawIndent.replaceAll("\t", "  ").length;
  const rest = line.slice(rawIndent.length);
  const bullet = /^[-*+]\s+(.*)$/u.exec(rest);
  if (bullet !== null) {
    return { indent, kind: "bullet", start: 1, text: bullet[1] ?? "" };
  }
  const ordered = /^(\d{1,6})\.\s+(.*)$/u.exec(rest);
  if (ordered !== null) {
    const num = Number(ordered[1]);
    if (Number.isSafeInteger(num)) {
      return { indent, kind: "ordered", start: num, text: ordered[2] ?? "" };
    }
  }
  return null;
};

interface MarkdownBlocksResult {
  readonly blocks: Array<JSONContent>;
  readonly h1Title: string | null;
}

const parseMarkdownBlocks = (
  lines: ReadonlyArray<string>,
  startIndex: number,
  extractLeadingH1: boolean,
): MarkdownBlocksResult => {
  const blocks: Array<JSONContent> = [];
  let h1Title: string | null = null;
  let i = startIndex;

  const isBlockBoundary = (line: string): boolean => {
    const trimmed = line.trim();
    return (
      trimmed === "" ||
      /^(?:```|~~~)/u.test(trimmed) ||
      /^#{1,6}\s+/u.test(trimmed) ||
      /^(?:---+|\*\*\*+|___+)$/u.test(trimmed) ||
      /^>\s?/u.test(trimmed) ||
      parseMarkdownListMarker(line) !== null
    );
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed === "") {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = /^(```+|~~~+)/u.exec(trimmed);
    if (fence !== null) {
      const marker = fence[1] ?? "```";
      const codeLines: Array<string> = [];
      i += 1;
      while (i < lines.length) {
        const candidate = lines[i] ?? "";
        if (candidate.trim().startsWith(marker)) {
          i += 1;
          break;
        }
        codeLines.push(candidate);
        i += 1;
      }
      const codeText = codeLines.join("\n");
      blocks.push(
        codeText.length > 0
          ? { type: "codeBlock", content: [{ type: "text", text: codeText }] }
          : { type: "codeBlock" },
      );
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/u.test(trimmed)) {
      blocks.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    // ATX Heading (# to ######)
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/u.exec(trimmed);
    if (heading !== null) {
      const depth = heading[1]?.length ?? 2;
      const headingText = heading[2] ?? "";
      if (depth === 1 && extractLeadingH1 && h1Title === null && blocks.length === 0) {
        h1Title = headingText.trim();
        i += 1;
        continue;
      }
      let clamped: 2 | 3 | 4 = 2;
      if (depth >= 4) {
        clamped = 4;
      } else if (depth === 3) {
        clamped = 3;
      }
      const content = parseInlineMarkdown(headingText);
      blocks.push(
        content.length > 0
          ? { type: "heading", attrs: { level: clamped }, content }
          : { type: "heading", attrs: { level: clamped } },
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/u.test(trimmed)) {
      const quoteLines: Array<string> = [];
      while (i < lines.length) {
        const qLine = lines[i] ?? "";
        const qTrimmed = qLine.trim();
        if (!/^>\s?/u.test(qTrimmed)) {
          break;
        }
        quoteLines.push(qTrimmed.replace(/^>\s?/u, ""));
        i += 1;
      }
      const inner = parseMarkdownBlocks(quoteLines, 0, false).blocks;
      blocks.push({
        type: "blockquote",
        content: inner.length > 0 ? inner : [{ type: "paragraph" }],
      });
      continue;
    }

    // Bullet / ordered list
    const listMarker = parseMarkdownListMarker(line);
    if (listMarker !== null) {
      const kind = listMarker.kind;
      const baseIndent = listMarker.indent;
      const startNum = listMarker.start;
      const items: Array<JSONContent> = [];
      while (i < lines.length) {
        const current = lines[i] ?? "";
        const marker = parseMarkdownListMarker(current);
        if (marker === null || marker.kind !== kind || marker.indent < baseIndent) {
          break;
        }
        if (marker.indent > baseIndent && items.length > 0) {
          const nestedLines: Array<string> = [];
          while (i < lines.length) {
            const sub = lines[i] ?? "";
            const subMarker = parseMarkdownListMarker(sub);
            if (subMarker === null || subMarker.indent <= baseIndent) {
              break;
            }
            nestedLines.push(sub.slice(Math.min(sub.length, baseIndent + 2)));
            i += 1;
          }
          const nested = parseMarkdownBlocks(nestedLines, 0, false).blocks;
          const prevItem = items[items.length - 1];
          if (prevItem !== undefined && nested.length > 0) {
            prevItem.content = [...(prevItem.content ?? []), ...nested];
          }
          continue;
        }
        const itemContent = parseInlineMarkdown(marker.text);
        items.push({
          type: "listItem",
          content: [
            itemContent.length > 0
              ? { type: "paragraph", content: itemContent }
              : { type: "paragraph" },
          ],
        });
        i += 1;
      }
      if (kind === "bullet") {
        blocks.push({ type: "bulletList", content: items });
      } else if (startNum === 1) {
        blocks.push({ type: "orderedList", content: items });
      } else {
        blocks.push({ type: "orderedList", attrs: { start: startNum }, content: items });
      }
      continue;
    }

    // Paragraph (coalesce consecutive non-boundary lines)
    const paraLines: Array<string> = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      if (isBlockBoundary(next)) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push(markdownParagraphOfLines(paraLines));
  }

  return { blocks, h1Title };
};

export interface ParsedMarkdownDocument {
  readonly title: string | null;
  readonly body: Body;
  readonly tiptapDoc: JSONContent;
}

/**
 * Parses a Markdown (`.md` / `.txt`) document into a strictly allow-listed
 * `peal-domain-blogs/Article/Body` and TipTap JSON document. When
 * `extractTitle` is true (used for "Replace document with file contents"),
 * frontmatter `title:` or a leading `# Heading` is extracted as the article
 * title instead of duplicating it inside the body.
 */
export const parseMarkdownDocument = (
  markdown: string,
  options: { readonly extractTitle?: boolean | undefined } = {},
): ParsedMarkdownDocument => {
  const { title: fmTitle, body: withoutFm } = stripFrontmatter(markdown);
  const lines = withoutFm.split("\n");
  const extractH1 = options.extractTitle === true && fmTitle === null;
  const { blocks, h1Title } = parseMarkdownBlocks(lines, 0, extractH1);
  const rawDoc: JSONContent = {
    type: "doc",
    content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
  };
  const body = tiptapDocToArticleBody(rawDoc);
  return {
    title: options.extractTitle === true ? (fmTitle ?? h1Title) : null,
    body,
    tiptapDoc: articleBodyToTiptapDoc(body),
  };
};
