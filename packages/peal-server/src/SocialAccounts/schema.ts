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
    platformAccountId: text("platform_account_id"),
  },
  (table) => [
    index("accounts_workspace").on(table.workspaceId, table.held),
    index("accounts_platform_account").on(table.platform, table.platformAccountId),
  ],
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
 * The data deletion requests a platform made for one of its users, for
 * their status page: the confirmation code, the app, how many accounts
 * went, and when. Nobody's id: the code is all a status names.
 */
export const dataDeletions = socialAccountsSchema.table("data_deletions", {
  code: text("code").primaryKey(),
  app: text("app").notNull(),
  accountsRemoved: integer("accounts_removed").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }).notNull(),
});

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
  (table) => [
    primaryKey({ columns: [table.accountId, table.generation] }),
    index("tokens_platform_account_gen").on(
      table.platform,
      table.accountId,
      table.generation.desc().nullsFirst(),
    ),
  ],
);

/**
 * Bring-your-own OAuth app credentials registered by a workspace for multi-tenant
 * programmatic connections, its client secret sealed (`<keyId>.<iv>.<ciphertext>`,
 * bound to `oauth-app:<workspaceId>:<id>`): never a secret in clear.
 */
export const oauthApps = socialAccountsSchema.table(
  "oauth_apps",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    platform: text("platform").notNull(),
    name: text("name").notNull(),
    clientId: text("client_id").notNull(),
    sealedClientSecret: text("sealed_client_secret").notNull(),
    redirectUri: text("redirect_uri"),
    scopes: text("scopes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("oauth_apps_workspace").on(table.workspaceId, table.platform)],
);
