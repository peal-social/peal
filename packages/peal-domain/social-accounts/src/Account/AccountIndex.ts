import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";

/** Where an account stands, as the index keeps it: waiting for its place, or connected. */
export const Held = Schema.Literals(["pending", "connected"]);
export type Held = typeof Held.Type;

/** One account as the index keeps it: never its profile, never its token. */
export const AccountRow = Schema.Struct({
  accountId: SocialAccountId,
  workspaceId: WorkspaceId,
  platform: Platform,
  held: Held,
  /** The account's own id at its platform (a Facebook Page's, an Instagram account's); absent keeps the one the index has. */
  platformAccountId: Schema.optionalKey(Schema.String),
});
export type AccountRow = typeof AccountRow.Type;

/**
 * The accounts of every workspace, outside the model: the `AccountLedger`
 * projection writes it, and the server reads it to count the accounts a
 * billing pool holds across its workspaces, which no one workspace's
 * `Roster` can tell. Production backs it with Postgres; stories and tests
 * with memory.
 */
export class AccountIndex extends Context.Service<
  AccountIndex,
  {
    /** Keeps the row, replacing the account's earlier one. */
    readonly put: (row: AccountRow) => Effect.Effect<void>;
    /** Forgets an account that left. */
    readonly remove: (accountId: SocialAccountId) => Effect.Effect<void>;
    /** How many accounts the workspaces hold connected, leaving one out (the one asking for its place). */
    readonly connected: (
      workspaces: ReadonlyArray<WorkspaceId>,
      except: SocialAccountId | null,
    ) => Effect.Effect<number>;
    /**
     * The connected accounts, in every workspace, that one account at its
     * platform is (a Page connected in several workspaces): what a
     * platform's events, which name the account by its own id, reach.
     */
    readonly holding: (
      platform: Platform,
      platformAccountId: string,
    ) => Effect.Effect<ReadonlyArray<SocialAccountId>>;
  }
>()("Peal/SocialAccounts/AccountIndex") {}

/** An index in memory, for stories and tests. */
export const memoryAccountIndex = () => {
  const rows = new Map<string, AccountRow>();
  return Layer.succeed(AccountIndex, {
    put: (row) =>
      Effect.sync(() => {
        const kept = rows.get(row.accountId)?.platformAccountId;
        rows.set(
          row.accountId,
          row.platformAccountId === undefined && kept !== undefined
            ? { ...row, platformAccountId: kept }
            : row,
        );
      }),
    remove: (accountId) => Effect.sync(() => void rows.delete(accountId)),
    connected: (workspaces, except) =>
      Effect.sync(
        () =>
          [...rows.values()].filter(
            (row) =>
              row.held === "connected" &&
              row.accountId !== except &&
              workspaces.includes(row.workspaceId),
          ).length,
      ),
    holding: (platform, platformAccountId) =>
      Effect.sync(() =>
        rows
          .values()
          .filter(
            (row) =>
              row.held === "connected" &&
              row.platform === platform &&
              row.platformAccountId === platformAccountId,
          )
          .map((row) => row.accountId)
          .toArray(),
      ),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryAccountIndex = Layer.suspend(memoryAccountIndex);
