import { file, glob } from "astro/loaders";
import { z } from "astro/zod";
import { defineCollection } from "astro:content";

const editorialVisualSchema = z.enum([
  "publishing",
  "ads",
  "mcp",
  "media",
  "self-host",
  "agency",
]);

const docs = defineCollection({
  loader: glob({ base: "./src/content/docs", pattern: "**/*.{md,mdx}" }),
  // Order and grouping live in `src/lib/docs-nav.ts`.
  schema: z.object({
    description: z.string(),
    faq: z
      .array(
        z.object({
          answer: z.string(),
          question: z.string(),
        })
      )
      .optional(),
    seoTitle: z.string().optional(),
    // Source files whose behaviour the hand-written text describes, as repo globs. Changing
    // one of them means reviewing this page: `bun run docs:impact` enforces it. Generated
    // parts don't need an entry, because `bun run docs:check` compares them with the code.
    sources: z.array(z.string()),
    title: z.string(),
  }),
});

const changelog = defineCollection({
  loader: glob({ base: "./src/content/changelog", pattern: "**/*.{md,mdx}" }),
  schema: z.object({
    categories: z.array(z.enum(["new", "improved", "fixed", "breaking"])),
    docsHref: z.string().optional(),
    featured: z.boolean().optional(),
    lifecycle: z.enum(["ga", "preview", "breaking"]).optional(),
    minorGroups: z
      .array(
        z.object({
          items: z.array(z.string()),
          label: z.string(),
        })
      )
      .optional(),
    publishedAt: z.coerce.date(),
    releaseType: z.enum(["major", "minor", "patch"]),
    summary: z.string(),
    surfaces: z.array(z.enum(["app", "api", "sdk", "cli", "mcp", "self-host"])),
    title: z.string(),
    tryItHref: z.string().optional(),
    version: z.string(),
    visual: editorialVisualSchema.optional(),
  }),
});

const blog = defineCollection({
  loader: glob({ base: "./src/content/blog", pattern: "**/*.{md,mdx}" }),
  schema: z.object({
    authors: z.array(z.string()),
    category: z.string(),
    description: z.string(),
    draft: z.boolean().optional(),
    featured: z.boolean().optional(),
    publishedAt: z.coerce.date(),
    series: z
      .object({
        order: z.number().int().positive(),
        slug: z.string(),
        title: z.string(),
      })
      .optional(),
    tags: z.array(z.string()),
    title: z.string(),
    updatedAt: z.coerce.date().optional(),
    visual: editorialVisualSchema.optional(),
  }),
});

const authors = defineCollection({
  loader: file("src/content/authors.json"),
  schema: z.object({
    avatar: z.string().optional(),
    bio: z.string(),
    id: z.string(),
    name: z.string(),
    role: z.string(),
    type: z.enum(["Person", "Organization"]).optional(),
    url: z.string().optional(),
  }),
});

export const collections = {
  authors,
  blog,
  changelog,
  docs,
};
