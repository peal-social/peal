import {
  boolean,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

// The analytics model's store, in a Postgres schema of its own: the posts
// and social accounts it tracks, what each refresh found, and the reads a
// platform bills. Ids and counts only, never what a post says. Counts are
// integers (a count is at most 2^31 − 1, the model's `maxCount`); a count
// a platform does not give is null, never zero.

export const analyticsSchema = pgSchema("analytics");

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** The metrics of one post at one moment: likes, comments and shares always; the rest where the platform gives them. */
const counts = {
  likes: integer("likes"),
  comments: integer("comments"),
  shares: integer("shares"),
  quotes: integer("quotes"),
  impressions: integer("impressions"),
  clicks: integer("clicks"),
  reach: integer("reach"),
  saves: integer("saves"),
  views: integer("views"),
};

/**
 * Each tracked post, with its latest metrics (null until a refresh counted
 * it). `held` while its post lives in the model; released when the post
 * settles, after which the row stays, reported, until the purge.
 */
export const posts = analyticsSchema.table(
  "posts",
  {
    targetId: text("target_id").primaryKey(),
    postId: text("post_id"),
    workspaceId: text("workspace_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    platform: text("platform").notNull(),
    platformPostId: text("platform_post_id").notNull(),
    permalink: text("permalink"),
    publishedAt: at("published_at").notNull(),
    source: text("source").notNull().default("peal"),
    untracked: text("untracked"),
    refreshedAt: at("refreshed_at"),
    held: boolean("held").notNull().default(true),
    ...counts,
  },
  (table) => [
    // A workspace's posts by when they went live, paged by (published_at, target_id).
    index("posts_workspace_published").on(table.workspaceId, table.publishedAt, table.targetId),
    // Incremental delta sync by (refreshed_at, target_id).
    index("posts_workspace_refreshed").on(table.workspaceId, table.refreshedAt, table.targetId),
    // A post's targets looked up by publishing post id.
    index("posts_workspace_post").on(table.workspaceId, table.postId),
    // A social account's posts: a return, a removal, best times, keyset paging.
    index("posts_social_account_published").on(
      table.socialAccountId,
      table.publishedAt,
      table.targetId,
    ),
    // A post found by its id on its platform: follow-up rules' likes.
    index("posts_platform_post").on(table.socialAccountId, table.platformPostId),
    // The purge, by platform and age, and by age across default-retention platforms.
    index("posts_platform_published").on(table.platform, table.publishedAt),
    index("posts_published_at").on(table.publishedAt),
  ],
);

/** Each refresh that counted a post: one row per post and turn, thinned to one a UTC day once the post settles. */
export const snapshots = analyticsSchema.table(
  "snapshots",
  {
    targetId: text("target_id")
      .notNull()
      .references(() => posts.targetId, { onDelete: "cascade" }),
    at: at("at").notNull(),
    ...counts,
  },
  (table) => [primaryKey({ columns: [table.targetId, table.at] })],
);

/** Each tracked social account: its workspace, its platform, its counters last read, and whether it left. */
export const socialAccounts = analyticsSchema.table(
  "social_accounts",
  {
    socialAccountId: text("social_account_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    left: boolean("left").notNull().default(false),
    refreshedAt: at("refreshed_at"),
    followers: integer("followers"),
    following: integer("following"),
    posts: integer("posts"),
    // Whether the counters were ever read: they may all be null when read.
    counted: boolean("counted").notNull().default(false),
  },
  (table) => [
    index("social_accounts_workspace").on(table.workspaceId),
    index("social_accounts_workspace_refreshed").on(
      table.workspaceId,
      table.refreshedAt,
      table.socialAccountId,
    ),
    index("social_accounts_platform").on(table.platform),
  ],
);

/** One UTC day of a social account: the counters read that day, and the views and reach its platform dated to it. */
export const days = analyticsSchema.table(
  "days",
  {
    socialAccountId: text("social_account_id")
      .notNull()
      .references(() => socialAccounts.socialAccountId, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    day: text("day").notNull(),
    followers: integer("followers"),
    following: integer("following"),
    posts: integer("posts"),
    views: integer("views"),
    reach: integer("reach"),
  },
  (table) => [
    primaryKey({ columns: [table.socialAccountId, table.day] }),
    index("days_day").on(table.day),
  ],
);

/** The workspaces erased: nothing of them is written again. */
export const erasedWorkspaces = analyticsSchema.table("erased_workspaces", {
  workspaceId: text("workspace_id").primaryKey(),
});

/**
 * The reads a platform bills (X), one row a claim: a resource of a
 * workspace on a UTC day. Held while it counts; the round names each
 * claim made again after a give-back, so billing counts each once.
 * `metered` when billing counted it; otherwise the operator's daily
 * allowance did. Purged with the analytics a month and more later.
 */
export const reads = analyticsSchema.table(
  "reads",
  {
    claim: text("claim").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    day: text("day").notNull(),
    month: text("month").notNull(),
    round: integer("round").notNull(),
    held: boolean("held").notNull(),
    metered: boolean("metered").notNull(),
  },
  (table) => [
    index("reads_workspace_day").on(table.workspaceId, table.day),
    index("reads_day").on(table.day),
  ],
);
