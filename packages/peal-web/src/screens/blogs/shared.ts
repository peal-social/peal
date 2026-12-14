import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Encoding from "effect/encoding/Base64Url";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ArticleRow, Listed } from "peal-domain-blogs/Article/ArticleIndex";
import type { Block, Body, Inline } from "peal-domain-blogs/Article/Body";
import type { Content, SiteStatus } from "peal-domain-blogs/Article/Content";
import { rulesOf, SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { t, type MessageKey } from "#lib/i18n";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import type { DenialTag } from "#sync/refusals";

export const SITE_PLATFORMS: ReadonlyArray<SitePlatform> = SitePlatform.literals;

export const isSitePlatform = (platform: Platform): platform is SitePlatform =>
  platform === "wordpress" ||
  platform === "wordpressCom" ||
  platform === "devto" ||
  platform === "hashnode";

export const blogStatusOrder: ReadonlyArray<Listed> = [
  "draft",
  "scheduled",
  "publishing",
  "published",
  "failed",
  "unconfirmed",
];

export const blogStatusMeta: Readonly<
  Record<
    Listed,
    {
      readonly labelKey: MessageKey;
      readonly color: string;
      readonly badgeVariant: "neutral" | "brand" | "success" | "danger" | "warning";
    }
  >
> = {
  draft: {
    labelKey: "blogs.status.draft",
    color: "var(--peal-ink-tertiary)",
    badgeVariant: "neutral",
  },
  scheduled: {
    labelKey: "blogs.status.scheduled",
    color: "var(--peal-accent)",
    badgeVariant: "brand",
  },
  publishing: {
    labelKey: "blogs.status.publishing",
    color: "var(--peal-info)",
    badgeVariant: "brand",
  },
  published: {
    labelKey: "blogs.status.published",
    color: "var(--peal-success)",
    badgeVariant: "success",
  },
  failed: {
    labelKey: "blogs.status.failed",
    color: "var(--peal-danger)",
    badgeVariant: "danger",
  },
  unconfirmed: {
    labelKey: "blogs.status.unconfirmed",
    color: "var(--peal-warning)",
    badgeVariant: "warning",
  },
};

export const parseTermList = (raw: string): Array<string> =>
  raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

export const formatTermList = (terms: ReadonlyArray<string>): string => terms.join(", ");

const inlineToMarkdown = (nodes: ReadonlyArray<Inline> | undefined): string => {
  if (nodes === undefined) {
    return "";
  }
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") {
        return "\n";
      }
      let out = node.text;
      for (const mark of node.marks ?? []) {
        if (mark.type === "bold") {
          out = `**${out}**`;
        } else if (mark.type === "italic") {
          out = `*${out}*`;
        } else if (mark.type === "strike") {
          out = `~~${out}~~`;
        } else if (mark.type === "code") {
          out = `\`${out}\``;
        } else if (mark.type === "link") {
          out = `[${out}](${mark.attrs.href})`;
        }
      }
      return out;
    })
    .join("");
};

const blockToMarkdown = (block: Block): string =>
  Match.value(block).pipe(
    Match.withReturnType<string>(),
    Match.discriminatorsExhaustive("type")({
      paragraph: (b) => inlineToMarkdown(b.content),
      heading: (b) => `${"#".repeat(b.attrs.level)} ${inlineToMarkdown(b.content)}`,
      horizontalRule: () => "---",
      codeBlock: (b) => {
        const code = (b.content ?? []).map((n) => n.text).join("");
        return `\`\`\`\n${code}\n\`\`\``;
      },
      blockquote: (b) =>
        b.content
          .map((child) =>
            blockToMarkdown(child)
              .split("\n")
              .map((line) => `> ${line}`)
              .join("\n"),
          )
          .join("\n>\n"),
      bulletList: (b) =>
        b.content.map((item) => `- ${item.content.map(blockToMarkdown).join("\n  ")}`).join("\n"),
      orderedList: (b) =>
        b.content
          .map((item, idx) => `${idx + 1}. ${item.content.map(blockToMarkdown).join("\n   ")}`)
          .join("\n"),
      image: (b) => (b.attrs.alt.length > 0 ? `![${b.attrs.alt}]` : "[image]"),
    }),
  );

/** Converts a validated `peal-domain-blogs` `Body` JSON tree to clean editable Markdown. */
export const bodyToMarkdown = (body: Body): string =>
  body.content.map(blockToMarkdown).join("\n\n");

const paragraphBlock = (text: string): Block => ({
  type: "paragraph",
  content: text.length > 0 ? [{ type: "text", text }] : [],
});

/**
 * Parses clean Markdown (headings `##`–`####`, bullet/ordered lists, blockquotes,
 * fenced code blocks, `---` rules, and paragraphs) into a schema-valid `peal-domain-blogs` `Body`.
 */
export const markdownToBody = (markdown: string): Body => {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const blocks: Array<Block> = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed === "") {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: Array<string> = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      const code = codeLines.join("\n");
      blocks.push({
        type: "codeBlock",
        content: code.length > 0 ? [{ type: "text", text: code }] : [],
      });
      continue;
    }

    if (trimmed === "---" || trimmed === "***") {
      blocks.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{2,4})\s+(.+)$/u.exec(trimmed);
    if (headingMatch !== null) {
      const hashes = headingMatch[1] ?? "##";
      const text = (headingMatch[2] ?? "").trim();
      let level: 2 | 3 | 4 = 2;
      if (hashes.length === 4) {
        level = 4;
      } else if (hashes.length === 3) {
        level = 3;
      }
      blocks.push({
        type: "heading",
        attrs: { level },
        content: [{ type: "text", text }],
      });
      i += 1;
      continue;
    }

    if (trimmed.startsWith("> ")) {
      const quoteLines: Array<string> = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/u, ""));
        i += 1;
      }
      blocks.push({
        type: "blockquote",
        content: [paragraphBlock(quoteLines.join(" ").trim())],
      });
      continue;
    }

    if (/^[-*]\s+/u.test(trimmed)) {
      const items: Array<{ readonly type: "listItem"; readonly content: Array<Block> }> = [];
      while (i < lines.length && /^[-*]\s+/u.test((lines[i] ?? "").trim())) {
        const text = (lines[i] ?? "").trim().replace(/^[-*]\s+/u, "");
        items.push({ type: "listItem", content: [paragraphBlock(text)] });
        i += 1;
      }
      blocks.push({ type: "bulletList", content: items });
      continue;
    }

    if (/^\d+\.\s+/u.test(trimmed)) {
      const items: Array<{ readonly type: "listItem"; readonly content: Array<Block> }> = [];
      while (i < lines.length && /^\d+\.\s+/u.test((lines[i] ?? "").trim())) {
        const text = (lines[i] ?? "").trim().replace(/^\d+\.\s+/u, "");
        items.push({ type: "listItem", content: [paragraphBlock(text)] });
        i += 1;
      }
      blocks.push({ type: "orderedList", content: items });
      continue;
    }

    const paraLines: Array<string> = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      const nextTrimmed = next.trim();
      if (
        nextTrimmed === "" ||
        nextTrimmed.startsWith("```") ||
        nextTrimmed === "---" ||
        nextTrimmed === "***" ||
        /^#{2,4}\s+/u.test(nextTrimmed) ||
        nextTrimmed.startsWith("> ") ||
        /^[-*]\s+/u.test(nextTrimmed) ||
        /^\d+\.\s+/u.test(nextTrimmed)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push(paragraphBlock(paraLines.join("\n").trim()));
  }

  return {
    type: "doc",
    content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
  };
};

export const buildArticleContent = (input: {
  readonly title: string;
  readonly excerpt: string;
  readonly body?: Body | undefined;
  readonly bodyMarkdown?: string | undefined;
  readonly tagsRaw: string;
  readonly categoriesRaw: string;
  readonly coverId?: MediaAssetId | null | undefined;
  readonly siteStatus: SiteStatus;
  readonly platform: SitePlatform;
}): Content => {
  const rules = rulesOf[input.platform];
  const trimmedExcerpt = input.excerpt.trim();
  const normalizedStatus: SiteStatus =
    input.siteStatus === "future" && !rules.takesFuture ? "publish" : input.siteStatus;
  return {
    title: input.title.trim(),
    body: input.body ?? markdownToBody(input.bodyMarkdown ?? ""),
    excerpt: trimmedExcerpt.length > 0 ? trimmedExcerpt : null,
    tags: parseTermList(input.tagsRaw),
    categories: rules.maxCategories > 0 ? parseTermList(input.categoriesRaw) : [],
    coverId: input.coverId ?? null,
    siteStatus: normalizedStatus,
  };
};

export const formatShortArticleDate = (dt: DateTime.Utc): string =>
  formatShortDate(DateTime.toEpochMillis(dt));

export const formatFullArticleDate = (dt: DateTime.Utc): string =>
  formatDateTime(DateTime.toEpochMillis(dt));

export const articleDateOf = (row: ArticleRow): DateTime.Utc => row.scheduledAt ?? row.createdAt;

export const makeArticleId = (): string =>
  `art_${Encoding.encode(SecureRandom.randomBytesUnsafe(9))}`;

const decodeBlogTimeZone = Schema.decodeUnknownOption(TimeZone);

export const localBlogTimeZone = (): TimeZone => {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const decoded = decodeBlogTimeZone(zone);
    if (Option.isSome(decoded)) {
      return decoded.value;
    }
  } catch {
    // Fall back to UTC in minimal environments.
  }
  return TimeZone.make("UTC");
};

const BlogDomainFailureSchema = Schema.Union([
  Schema.TaggedStruct("Denied", {}),
  Schema.TaggedStruct("Rejected", {
    rejection: Schema.optional(Schema.Struct({ _tag: Schema.String })),
  }),
]);
export type BlogDomainFailure = typeof BlogDomainFailureSchema.Type;
export const decodeBlogDomainFailure = Schema.decodeUnknownOption(BlogDomainFailureSchema);

export const formatBlogDomainError = (
  denial: DenialTag | null,
  failure: Option.Option<BlogDomainFailure>,
): string => {
  if (denial === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (Option.isNone(failure)) {
    return t("blogs.error.action");
  }
  return Match.valueTags(failure.value, {
    Denied: () => t("blogs.error.permission"),
    Rejected: ({ rejection }) =>
      Match.value(rejection?._tag).pipe(
        Match.when("MissingPermission", () => t("blogs.error.permission")),
        Match.when("SiteNotFound", () => t("blogs.error.siteNotFound")),
        Match.when("PlanLimitReached", () => t("blogs.error.planLimit")),
        Match.when("InvalidTransition", () => t("blogs.error.invalidTransition")),
        Match.when("ArticleRejected", () => t("blogs.error.rejected")),
        Match.when("ArticleNotFound", () => t("blogs.inspector.missing")),
        Match.orElse(() => t("blogs.error.action")),
      ),
  });
};
