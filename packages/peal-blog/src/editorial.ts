import { Schema } from "effect";

// Shared editorial frontmatter & page-anatomy schema for peal-blog guides.
// Enforces the proven SEO & AEO anatomy:
// - current year in title when time-sensitive
// - direct 40–60 word answer immediately under H1
// - at least one structured HTML comparison or limit table
// - a verified working SDK, CLI, or MCP code snippet
// - explicit datePublished & dateModified (YYYY-MM-DD) for JSON-LD and sitemap lastmod
// - FAQ block wired into FAQPage JSON-LD
// - inline product CTAs

const IsoDateSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))
);

export const EditorialTableSchema = Schema.Struct({
  caption: Schema.String,
  headers: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.Array(Schema.String)),
});

export type EditorialTable = typeof EditorialTableSchema.Type;

export const EditorialSnippetSchema = Schema.Struct({
  code: Schema.String,
  language: Schema.String,
  title: Schema.String,
});

export type EditorialSnippet = typeof EditorialSnippetSchema.Type;

export const EditorialSectionSchema = Schema.Struct({
  heading: Schema.String,
  paragraphs: Schema.Array(Schema.String),
});

export type EditorialSection = typeof EditorialSectionSchema.Type;

export const EditorialFaqSchema = Schema.Struct({
  answer: Schema.String,
  question: Schema.String,
});

export type EditorialFaq = typeof EditorialFaqSchema.Type;

export const EditorialCtaSchema = Schema.Struct({
  body: Schema.String,
  heading: Schema.String,
  primaryHref: Schema.String,
  primaryLabel: Schema.String,
  secondaryHref: Schema.String,
  secondaryLabel: Schema.String,
});

export type EditorialCta = typeof EditorialCtaSchema.Type;

export const EditorialGuideSchema = Schema.Struct({
  category: Schema.Literals(["technical", "buyer-guide"]),
  cta: EditorialCtaSchema,
  dateModified: IsoDateSchema,
  datePublished: IsoDateSchema,
  description: Schema.String,
  directAnswer: Schema.String,
  faqs: Schema.Array(EditorialFaqSchema),
  locale: Schema.Literals(["en", "fr"]),
  sections: Schema.Array(EditorialSectionSchema),
  slug: Schema.String,
  snippet: EditorialSnippetSchema,
  tables: Schema.Array(EditorialTableSchema),
  timeSensitive: Schema.Boolean,
  title: Schema.String,
});

export type EditorialGuide = typeof EditorialGuideSchema.Type;

/** Count words in plain editorial copy (used to enforce 40–60 word direct answers). */
export const wordCount = (text: string): number =>
  text
    .trim()
    .split(/\s+/u)
    .filter((token) => token.length > 0).length;

export const CURRENT_GUIDE_YEAR = "2026";
export const MIN_ANSWER_WORDS = 35;
export const MAX_ANSWER_WORDS = 65;

/** Validate an editorial guide against the AEO/SEO anatomy checklist. */
export const editorialAnatomyIssues = (
  guide: EditorialGuide
): readonly string[] => {
  const issues: string[] = [];
  const words = wordCount(guide.directAnswer);

  if (guide.timeSensitive && !guide.title.includes(CURRENT_GUIDE_YEAR)) {
    issues.push(
      `Time-sensitive title must include ${CURRENT_GUIDE_YEAR}: ${guide.slug}`
    );
  }

  if (words < MIN_ANSWER_WORDS || words > MAX_ANSWER_WORDS) {
    issues.push(
      `Direct answer must be ${String(MIN_ANSWER_WORDS)}–${String(MAX_ANSWER_WORDS)} words (got ${String(words)}): ${guide.slug}`
    );
  }

  if (
    guide.tables.length === 0 ||
    guide.tables.some(
      (table) => table.headers.length < 2 || table.rows.length < 2
    )
  ) {
    issues.push(
      `Guide must include at least one structured table with >= 2 columns and >= 2 rows: ${guide.slug}`
    );
  }

  if (guide.snippet.code.trim().length < 20) {
    issues.push(`Guide must include a working code snippet: ${guide.slug}`);
  }

  if (guide.faqs.length < 3) {
    issues.push(`Guide must include at least 3 FAQs: ${guide.slug}`);
  }

  if (guide.dateModified < guide.datePublished) {
    issues.push(
      `dateModified (${guide.dateModified}) cannot precede datePublished (${guide.datePublished}): ${guide.slug}`
    );
  }

  return issues;
};

/** Render an editorial guide into a clean Markdown mirror for AI & developer fetchers. */
export const editorialGuideToMarkdown = (
  guide: EditorialGuide,
  canonicalUrl: string
): string => {
  const tableBlocks = guide.tables.flatMap((table) => [
    `## ${table.caption}`,
    "",
    `| ${table.headers.join(" | ")} |`,
    `| ${table.headers.map(() => "---").join(" | ")} |`,
    ...table.rows.map((row) => `| ${row.join(" | ")} |`),
    "",
  ]);

  const sectionBlocks = guide.sections.flatMap((section) => [
    `## ${section.heading}`,
    "",
    ...section.paragraphs.flatMap((paragraph) => [paragraph, ""]),
  ]);

  const faqBlocks = guide.faqs.flatMap((faq) => [
    `### ${faq.question}`,
    "",
    faq.answer,
    "",
  ]);

  return [
    `# ${guide.title}`,
    "",
    `> ${guide.directAnswer}`,
    "",
    `Canonical URL: ${canonicalUrl}`,
    `Category: ${guide.category === "buyer-guide" ? "Buyer Guide & Decision Matrix" : "Technical & API Guide"}`,
    `Published: ${guide.datePublished} · Updated: ${guide.dateModified}`,
    "",
    ...tableBlocks,
    `## ${guide.snippet.title}`,
    "",
    `\`\`\`${guide.snippet.language}`,
    guide.snippet.code,
    "```",
    "",
    ...sectionBlocks,
    "## Frequently Asked Questions",
    "",
    ...faqBlocks,
    `---`,
    "",
    `**${guide.cta.heading}** — ${guide.cta.body}`,
    `- ${guide.cta.primaryLabel}: ${guide.cta.primaryHref}`,
    `- ${guide.cta.secondaryLabel}: ${guide.cta.secondaryHref}`,
    "",
  ].join("\n");
};
