import { sql } from "drizzle-orm";
import { boolean, date, index, integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The short links index keeps its tables in a Postgres schema of its own, as
// peal-server's shortlinks context does. The model's ids are branded strings,
// so text, without foreign keys: the model is the source of truth, and these
// rows are what the LinkLedger projection wrote from its events.
export const shortlinksSchema = pgSchema("shortlinks");

/** Each short link, keyed by its code: what the report lists. */
export const links = shortlinksSchema.table(
  "links",
  {
    code: text("code").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    channelId: text("channel_id").notNull(),
    postId: text("post_id").notNull(),
    targetId: text("target_id").notNull(),
    part: integer("part").notNull(),
    destination: text("destination").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true, mode: "date" }).notNull(),
    disabled: boolean("disabled").notNull().default(false),
  },
  (table) => [
    // A workspace's links, newest first, paged by (issued_at, code).
    index("links_workspace_newest").on(table.workspaceId, table.issuedAt.desc(), table.code.desc()),
    index("links_post_id").on(table.postId),
    index("links_channel_id").on(table.channelId),
  ],
);

/**
 * How many counted visits a link had each UTC day. The primary key is what
 * the projection's upsert relies on: a replayed day writes the same row.
 */
export const clicks = shortlinksSchema.table(
  "clicks",
  {
    code: text("code").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    clicks: integer("clicks").notNull(),
  },
  (table) => [primaryKey({ columns: [table.code, table.day] })],
);

/** The count kept for a day when a replay arrives: the higher one. */
export const higherClicks = sql`GREATEST(${clicks.clicks}, excluded.clicks)`;
