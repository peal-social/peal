import { primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { authSchema } from "./AuthSchema.ts";

/**
 * Sealed workspace API key secrets (`<keyId>.<iv>.<ciphertext>`, bound to
 * `apiKey:<workspaceId>:<keyId>`): never a key in clear. Lets workspace
 * members with `apiKey:read` copy an active key from Quickstart without
 * minting duplicate keys; shredded on revocation or workspace erasure.
 */
export const apiKeySecrets = authSchema.table(
  "api_key_secrets",
  {
    workspaceId: text("workspace_id").notNull(),
    keyId: text("key_id").notNull(),
    sealed: text("sealed").notNull(),
    cipherKeyId: text("cipher_key_id").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.keyId] })],
);
