import { sql } from "drizzle-orm";
import { boolean, index, jsonb, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The notifications model's index, in a Postgres schema of its own: what
// its `NoticeLedger` and `ReadLedger` projections write and its `List` and
// `Unread` queries read. Ids, kinds and instants only: a notice holds no
// text a person wrote, no name and no address.
export const notificationsSchema = pgSchema("notifications");

/** Each notice still kept, as it was asked for, and whether it was dealt with. */
export const notices = notificationsSchema.table(
  "notices",
  {
    noticeId: text("notice_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** The notice's `Kind`, as the model encodes it. */
    kind: jsonb("kind").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true, mode: "date" }).notNull(),
    resolved: boolean("resolved").default(false).notNull(),
  },
  (table) => [
    // A workspace's notices, for its erasure.
    index("notices_workspace").on(table.workspaceId),
  ],
);

/**
 * Each person a notice was told to, and whether they read it. The notice's
 * time is kept here too, so a person's list pages on this table alone.
 */
export const readers = notificationsSchema.table(
  "readers",
  {
    noticeId: text("notice_id").notNull(),
    userId: text("user_id").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true, mode: "date" }).notNull(),
    read: boolean("read").default(false).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.noticeId, table.userId] }),
    // A person's notices, newest first, paged by (issued_at, notice_id).
    index("readers_user_newest").on(
      table.userId,
      table.issuedAt.desc().nullsFirst(),
      table.noticeId.desc().nullsFirst(),
    ),
    // A person's unread notices, for unread counts, unread-only paging, and readAll updates.
    index("readers_user_unread")
      .on(table.userId, table.issuedAt.desc().nullsFirst(), table.noticeId.desc().nullsFirst())
      .where(sql`${table.read} = false`),
  ],
);

/**
 * Each person's read-all watermark and whether they were forgotten, kept so
 * `NoticeLedger` and `ReadLedger` reach the same state whichever flushes first.
 */
export const inboxes = notificationsSchema.table("inboxes", {
  userId: text("user_id").primaryKey(),
  readUpTo: timestamp("read_up_to", { withTimezone: true, mode: "date" }),
  forgotten: boolean("forgotten").default(false).notNull(),
});

/**
 * Individual notices a person marked read before `NoticeLedger` inserted their
 * row in `readers`; consumed when `address` writes the reader row, or cleared
 * when the notice is removed or the person is forgotten.
 */
export const readMarks = notificationsSchema.table(
  "read_marks",
  {
    userId: text("user_id").notNull(),
    noticeId: text("notice_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.noticeId] }),
    index("read_marks_notice").on(table.noticeId),
  ],
);
