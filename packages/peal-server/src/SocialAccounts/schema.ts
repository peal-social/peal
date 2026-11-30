import { index, integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The social accounts model's stores, in a Postgres schema of their own: the index
// its `AccountLedger` projection writes (`social_accounts.accounts`), and the sealed tokens its `Tokens`
// external system keeps. Ids are the model's branded strings, so text,
// without foreign keys: the model is the source of truth.
export const socialAccountsSchema = pgSchema("social_accounts");

/** Each account a workspace holds and whether it holds its place: counted across a customer's workspaces. */
export const accounts = socialAccountsSchema.table(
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
 * What a sign-in keeps between its steps (a PKCE verifier, an instance's
 * app, the token sets a sign-in reached while the member picks), under a
 * digest, sealed for that key, until it expires or is taken.
 */
export const signIns = socialAccountsSchema.table(
  "sign_ins",
  {
    key: text("key").primaryKey(),
    sealed: text("sealed").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("sign_ins_expires").on(table.expiresAt)],
);

/**
 * The app Peal registered on each Mastodon instance, for each redirect
 * address, its secret sealed for `<instance>\n<redirectUri>`.
 */
export const mastodonApps = socialAccountsSchema.table(
  "mastodon_apps",
  {
    instance: text("instance").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    clientId: text("client_id").notNull(),
    sealedSecret: text("sealed_secret").notNull(),
    scopes: text("scopes").notNull(),
  },
  (table) => [primaryKey({ columns: [table.instance, table.redirectUri] })],
);

/**
 * Each token set of an account, sealed (`<keyId>.<iv>.<ciphertext>`, bound
 * to the account's id): never a token in clear. The primary key is what
 * gives each set its own generation.
 */
export const tokens = socialAccountsSchema.table(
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
