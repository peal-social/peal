import { sql } from "drizzle-orm";
import { index, text, timestamp } from "drizzle-orm/pg-core";
import { authSchema } from "./AuthSchema.ts";

/**
 * Better Auth's secondary storage, on Postgres: sessions, the routes' rate
 * limit counters, and the short-lived values its plugins keep there. One
 * key, its value and when it stops counting; a read ignores what has
 * expired, and each write sweeps the key's own expired row.
 */
export const storage = authSchema.table(
  "storage",
  {
    key: text("key").primaryKey(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("storage_expires_at")
      .on(table.expiresAt)
      .where(sql`${table.expiresAt} is not null`),
  ],
);
