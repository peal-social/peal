import { index, integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The accounts model's stores, in a Postgres schema of their own: the index
// its `AccountLedger` projection writes, and the sealed tokens its `Tokens`
// external system keeps. Ids are the model's branded strings, so text,
// without foreign keys: the model is the source of truth.
export const accountsSchema = pgSchema("accounts");

/** Each account a workspace holds and whether it holds its place: counted across a billing pool. */
export const accounts = accountsSchema.table(
  "accounts",
  {
    accountId: text("account_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    held: text("held").notNull(),
  },
  (table) => [index("accounts_workspace").on(table.workspaceId, table.held)],
);

/**
 * Each token set of an account, sealed (`<keyId>.<iv>.<ciphertext>`, bound
 * to the account's id): never a token in clear. The primary key is what
 * gives each set its own generation.
 */
export const tokens = accountsSchema.table(
  "tokens",
  {
    accountId: text("account_id").notNull(),
    generation: integer("generation").notNull(),
    platform: text("platform").notNull(),
    sealed: text("sealed").notNull(),
    keyId: text("key_id").notNull(),
    source: text("source").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.generation] })],
);
