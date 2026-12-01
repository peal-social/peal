import { index, integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The platform adapters' own stores, in a Postgres schema of their own:
// what an adapter notes of a call in progress so another run can resume it.
// Ids and step names only, never content, a token or an address. Every
// table of `platforms` is declared on `platformsSchema` here.
export const platformsSchema = pgSchema("platforms");

/** What a multi-step publish noted under its call's idempotency key (`CallNotes`), until it expires. */
export const callNotes = platformsSchema.table(
  "call_notes",
  {
    idempotencyKey: text("idempotency_key").primaryKey(),
    note: text("note").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("call_notes_expires").on(table.expiresAt)],
);

/**
 * The units the server spent a Pacific day on a platform's quota, by
 * bucket (`QuotaLedger`: YouTube's uploads, thumbnails, comment reads),
 * across its runners. A spend adds to the day's row only while it stays
 * within the allowance.
 */
export const quotaDays = platformsSchema.table(
  "quota_days",
  {
    bucket: text("bucket").notNull(),
    day: text("day").notNull(),
    units: integer("units").notNull(),
  },
  (table) => [primaryKey({ columns: [table.bucket, table.day] })],
);
