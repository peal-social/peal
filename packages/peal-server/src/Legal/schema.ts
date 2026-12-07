import { index, integer, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

// What the law has Peal keep (loi n° 2004-575, art. 6, V, A; décret
// n° 2021-1362), in a Postgres schema of its own that only the legal model's
// stores read. Ids are text without foreign keys, so nothing a person's
// erasure deletes cascades into it: only the model's own terms end a row.
export const legalSchema = pgSchema("legal");

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * The connection journal: one row per request that created, changed or
 * deleted content, as the server's journal writer kept it. Never what it
 * carried. Kept a year from each (`JournalDay`'s term removes it).
 */
export const connections = legalSchema.table(
  "connections",
  {
    // The request's id: a request journaled twice is kept once.
    id: text("id").primaryKey(),
    at: instant("at").notNull(),
    address: text("address"),
    protocol: text("protocol").notNull(),
    // `Session`, `ApiKey`, `OAuth` or `PartnerKey`.
    signedInWith: text("signed_in_with").notNull(),
    keyId: text("key_id"),
    userId: text("user_id"),
    impersonatedBy: text("impersonated_by"),
    workspaceId: text("workspace_id"),
  },
  (table) => [
    // A person's own, newest first; an authority's request by person.
    index("connections_user").on(
      table.userId,
      table.at.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    // An authority's request by workspace.
    index("connections_workspace").on(table.workspaceId, table.at),
    // A day's term removes everything before it.
    index("connections_at").on(table.at),
  ],
);

/**
 * The holds by email address: the `HoldLedger` projection's plain copy of
 * each closed account's normalized address, the one plain copy of a sealed
 * value, deleted with its hold.
 */
export const holds = legalSchema.table(
  "holds",
  {
    userId: text("user_id").primaryKey(),
    email: text("email").notNull(),
    closedAt: instant("closed_at").notNull(),
  },
  (table) => [index("holds_email").on(table.email, table.closedAt)],
);

/** The record of each answer to an authority's request, as the list shows it: never what was handed over. */
export const requests = legalSchema.table(
  "requests",
  {
    requestId: text("request_id").primaryKey(),
    answeredAt: instant("answered_at").notNull(),
    staffId: text("staff_id").notNull(),
    authority: text("authority").notNull(),
    reference: text("reference").notNull(),
    legalBasis: text("legal_basis").notNull(),
    // `{ email }`, `{ userId }` or `{ workspaceId }`.
    subject: jsonb("subject").notNull(),
    covers: jsonb("covers").notNull(),
    since: instant("since"),
    until: instant("until"),
    // Null until the `AnswerCount` policy counted them.
    accounts: integer("accounts"),
    connections: integer("connections"),
  },
  (table) => [
    index("requests_newest").on(
      table.answeredAt.desc().nullsFirst(),
      table.requestId.desc().nullsFirst(),
    ),
  ],
);

/**
 * The legal model's Vault keys, one per subject (`legal-hold.<userId>.identity`
 * and `.account`), wrapped under the root key when one is set. Apart from
 * every other model's keys: a person's erasure shreds keys elsewhere and
 * never here; only the hold's own terms delete these rows. The backups of
 * this table must expire, or a restore brings a trimmed hold's identifiers
 * back.
 */
export const keys = legalSchema.table("keys", {
  subject: text("subject").primaryKey(),
  key: text("key").notNull(),
});
