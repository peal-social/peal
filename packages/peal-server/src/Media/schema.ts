import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

// The media model's index, in a Postgres schema of its own: what its
// `AssetLedger` projection writes and its `List` query reads. Never a
// file's name or description: those are personal data, kept in the model.
export const mediaSchema = pgSchema("media");

/** Each file of a workspace and where it stands. */
export const assets = mediaSchema.table(
  "assets",
  {
    assetId: text("asset_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    // A workspace's files, newest first, paged by (created_at, asset_id).
    index("assets_workspace_newest").on(table.workspaceId, table.createdAt.desc(), table.assetId.desc()),
  ],
);

/**
 * This database's claim on the bucket's media folder, in one row: its own
 * id (made once, and kept through a restore, which copies it), the epoch
 * its owned sweeps reached (each moves it on, and the folder's owner marker
 * repeats it: a marker ahead of it is a database rewound), when it first
 * wrote or found the marker, and the key the orphan sweep stopped after
 * (relative to the prefix). The bucket deletes only while the marker agrees
 * with it (`Ownership.ts`).
 */
export const folder = mediaSchema.table(
  "folder",
  {
    singleton: boolean("singleton").primaryKey().default(true),
    id: text("id").notNull(),
    epoch: bigint("epoch", { mode: "number" }).notNull().default(0),
    claimedAt: timestamp("claimed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    orphanCursor: text("orphan_cursor"),
  },
  (table) => [check("folder_singleton", sql`${table.singleton}`)],
);
