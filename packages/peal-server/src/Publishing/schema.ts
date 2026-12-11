import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

// The publishing model's stores, in a Postgres schema of their own: the
// index its `PostLedger` projection writes and its `List` query reads, and
// the claims posts hold on their months. Of a post's text, only its first
// line, bounded (`firstLineOf`): every erasure of a post deletes its row.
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
    // Its targets (`{ targetId, socialAccountId }`), to take one off by its id.
    targets: jsonb("targets").notNull().default([]),
    // The social accounts it goes to, and its tags: a list's filter matches any of them.
    socialAccountIds: text("social_account_ids").array().notNull().default([]),
    tagIds: text("tag_ids").array().notNull().default([]),
    // The queue whose slot gave it its time; null for a time given by hand.
    queueId: text("queue_id"),
    // The first line of its first part, at most 120 UTF-16 units; null when it has no text.
    firstLine: text("first_line"),
    // Whether `first_line` is known: false for a row written before the index kept first lines,
    // until the `postFirstLines` job fills it.
    firstLineKnown: boolean("first_line_known").notNull().default(false),
  },
  (table) => [
    // A workspace's posts, newest first, paged by (created_at, post_id).
    index("posts_workspace_newest").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.postId.desc().nullsFirst(),
    ),
    // A workspace's posts filtered by status (scheduled, pendingApproval, draft, etc.), newest first.
    index("posts_workspace_status_newest").on(
      table.workspaceId,
      table.status,
      table.createdAt.desc().nullsFirst(),
      table.postId.desc().nullsFirst(),
    ),
    // A workspace's posts filtered by queue, newest first.
    index("posts_workspace_queue_newest")
      .on(
        table.workspaceId,
        table.queueId,
        table.createdAt.desc().nullsFirst(),
        table.postId.desc().nullsFirst(),
      )
      .where(sql`${table.queueId} is not null`),
    // A workspace's posts by their time, paged by (scheduled_at, post_id): the calendar's range.
    index("posts_workspace_time").on(table.workspaceId, table.scheduledAt, table.postId),
    // The posts due across every workspace, by their time (`waiting`: the staff's health read): scheduled ones only.
    index("posts_due")
      .on(table.scheduledAt, table.postId)
      .where(sql`${table.status} = 'scheduled'`),
    // The filters on lists of ids.
    index("posts_social_accounts").using("gin", table.socialAccountIds),
    index("posts_tags").using("gin", table.tagIds),
    // The rows whose first line is still to be filled, by id: empty once the job is done.
    index("posts_first_line_unknown")
      .on(table.postId)
      .where(sql`${table.firstLineKnown} = false`),
  ],
);

/** Each post's claim on a month (`<postId>@<YYYY-MM>`), its round, and whether it is held. */
export const claims = publishingSchema.table("claims", {
  claimId: text("claim_id").primaryKey(),
  round: integer("round").notNull(),
  held: boolean("held").notNull(),
});
