import { boolean, index, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The blogs model's stores, in a Postgres schema of their own: the index
// its `ArticleLedger` projection writes (each article's row and the files
// it shows) and its `List` query reads, and the files each website took.
// An article's title only, never its body.
export const blogsSchema = pgSchema("blogs");

/** Each article of a workspace and where it stands. */
export const articles = blogsSchema.table(
  "articles",
  {
    articleId: text("article_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull(),
    title: text("title").notNull(),
    // The title an update asked for, until the site takes it.
    stagedTitle: text("staged_title"),
    status: text("status").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true, mode: "date" }),
    unpublished: boolean("unpublished").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    // A workspace's articles, newest first, paged by (created_at, article_id).
    index("articles_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.articleId.desc().nullsFirst(),
    ),
    index("articles_workspace_status_newest").on(
      table.workspaceId,
      table.status,
      table.createdAt.desc().nullsFirst(),
      table.articleId.desc().nullsFirst(),
    ),
    index("articles_workspace_social_account_newest").on(
      table.workspaceId,
      table.socialAccountId,
      table.createdAt.desc().nullsFirst(),
      table.articleId.desc().nullsFirst(),
    ),
  ],
);

/** The files each article shows, a superset: for the drafts a deleted file is taken off. */
export const articleFiles = blogsSchema.table(
  "article_files",
  {
    articleId: text("article_id").notNull(),
    assetId: text("asset_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.articleId, table.assetId] }),
    index("article_files_asset").on(table.assetId),
  ],
);

/** The files each website took, by social account: the site's id for each, and its address there. */
export const siteFiles = blogsSchema.table(
  "site_files",
  {
    socialAccountId: text("social_account_id").notNull(),
    assetId: text("asset_id").notNull(),
    siteMediaId: text("site_media_id").notNull(),
    url: text("url").notNull(),
  },
  (table) => [primaryKey({ columns: [table.socialAccountId, table.assetId] })],
);
