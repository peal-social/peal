import { bigint, index, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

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
