import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { defineCollection } from "astro:content";

// Legal documents, one Markdown file per locale and document:
// legal/<locale>/<document>.md, so an entry's id is "<locale>/<document>".
const legal = defineCollection({
  loader: glob({ base: "./src/content/legal", pattern: "**/*.md" }),
  schema: z.object({
    description: z.string(),
    // A draft shows a banner saying it is pending legal review and is kept
    // out of search engines. Set it to false once the text is approved.
    draft: z.boolean(),
    // The date the document took effect, and the date of its last change
    // once it has one, shown under its title.
    effective: z.coerce.date().optional(),
    title: z.string(),
    updated: z.coerce.date().optional(),
  }),
});

// Changelog entries, one Markdown file per locale and entry, under the same
// name in each: changelog/<locale>/<YYYY-MM-DD>-<slug>.md, so an entry's id
// is "<locale>/<YYYY-MM-DD>-<slug>". src/changelog/entry.ts reads the same
// front matter for release.yml, and test/changelog-entries.test.ts checks
// every file against it.
const changelog = defineCollection({
  loader: glob({ base: "./src/content/changelog", pattern: "*/*.md" }),
  schema: z.object({
    date: z.coerce.date(),
    // A picture under public/, shown under the entry's title.
    image: z
      .string()
      .regex(/^\/(?!\/)\S+$/u)
      .optional(),
    // The text Peal's accounts publish when the release ships, with the
    // entry's link after it: in the English file only.
    post: z.string().optional(),
    summary: z.string(),
    title: z.string(),
  }),
});

export const collections = { changelog, legal };
