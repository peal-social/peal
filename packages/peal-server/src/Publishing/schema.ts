import { boolean, index, integer, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

// The publishing model's stores, in a Postgres schema of their own: the
// index its `PostLedger` projection writes and its `List` query reads, and
// the claims posts hold on their months. Never a post's text.
export const publishingSchema = pgSchema("publishing");

/** Each post of a workspace and where it stands. */
export const posts = publishingSchema.table(
  "posts",
  {
    postId: text("post_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    status: text("status").notNull(),
    result: text("result"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    // A workspace's posts, newest first, paged by (created_at, post_id).
    index("posts_workspace_newest").on(table.workspaceId, table.createdAt.desc(), table.postId.desc()),
  ],
);

/** Each post's claim on a month (`<postId>@<YYYY-MM>`), its round, and whether it is held. */
export const claims = publishingSchema.table("claims", {
  claimId: text("claim_id").primaryKey(),
  round: integer("round").notNull(),
  held: boolean("held").notNull(),
});
