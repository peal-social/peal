import { integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The assistant's store, in a Postgres schema of its own: the sealed keys
// of the providers each workspace connected, which its `Keys` external
// system discards. Ids are the model's branded strings, so text, without
// foreign keys: the model is the source of truth.
export const assistantSchema = pgSchema("assistant");

/**
 * Each key a workspace gave for a provider, sealed (`<keyId>.<iv>.<ciphertext>`,
 * bound to the workspace, the provider and the whole address): never a
 * key in clear. The primary key is what gives each key its own generation.
 */
export const keys = assistantSchema.table(
  "keys",
  {
    workspaceId: text("workspace_id").notNull(),
    provider: text("provider").notNull(),
    generation: integer("generation").notNull(),
    sealed: text("sealed").notNull(),
    keyId: text("key_id").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.provider, table.generation] })],
);
