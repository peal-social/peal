import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Currency } from "../Money.ts";
import { NetworkAccountId } from "../Network.ts";
import { TimeZone } from "../TimeZone.ts";
import { AccountStatus } from "./AccountStatus.ts";
import { AdAccountId } from "./AdAccount.id.ts";
import { AccountName } from "./ConnectAdAccount.command.ts";
import { ConnectionId } from "./Connection.id.ts";

/**
 * One ad account a workspace connected, as the `AccountLedger` projection
 * keeps it: what the `Accounts` list answers, and what the server's network
 * adapter reads to find the connection an account at the network is
 * reached through. Never a token.
 */
export const AccountRow = Schema.Struct({
  adAccountId: AdAccountId,
  workspaceId: WorkspaceId,
  networkAccountId: NetworkAccountId,
  connectionId: ConnectionId,
  name: AccountName,
  currency: Currency,
  timeZone: TimeZone,
  status: AccountStatus,
  /** False once the workspace disconnected it: kept for its boosts' records, never listed. */
  connected: Schema.Boolean,
});
export type AccountRow = typeof AccountRow.Type;

/** What a newer event changes on a row it finds. */
export interface AccountChange {
  readonly name?: string;
  readonly status?: AccountStatus;
  readonly connected?: boolean;
}

/**
 * The ad accounts outside the model, one row each: the `AccountLedger`
 * projection writes it, the `Accounts` query and the server read it.
 * Postgres in the server (`ads.accounts`), memory in stories.
 */
export class AccountIndex extends Context.Service<
  AccountIndex,
  {
    /** Keeps the row as it is now: a connection again replaces what was kept. */
    readonly put: (row: AccountRow) => Effect.Effect<void>;
    /** Changes the fields named on the row, if the index has it. */
    readonly update: (adAccountId: AdAccountId, change: AccountChange) => Effect.Effect<void>;
    /** One page of a workspace's connected accounts, by id. */
    readonly page: (
      workspaceId: WorkspaceId,
      page: { readonly after: string | null; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<AccountRow>>;
    /** The connected accounts that reach one account at its network, from any workspace. */
    readonly reaching: (
      networkAccountId: NetworkAccountId,
    ) => Effect.Effect<ReadonlyArray<AccountRow>>;
    /** Every account reached through one connection, from any workspace, disconnected ones too: what its token's drop holds. */
    readonly ofConnection: (connectionId: ConnectionId) => Effect.Effect<ReadonlyArray<AccountRow>>;
    /** Every row of a workspace, disconnected ones too: what its erasure goes through. */
    readonly ofWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<AccountRow>>;
    /** Forgets every row of a workspace, once it is erased. */
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Ads/AccountIndex") {}

/** The index in one process's memory, fresh each time it is built: for stories and the local entry. */
export const MemoryAccountIndex = Layer.sync(AccountIndex, () => {
  const rows = new Map<string, AccountRow>();
  return AccountIndex.of({
    put: (row) => Effect.sync(() => void rows.set(row.adAccountId, row)),
    update: (adAccountId, change) =>
      Effect.sync(() => {
        const row = rows.get(adAccountId);
        if (row === undefined) return;
        rows.set(adAccountId, {
          ...row,
          ...(change.name === undefined ? {} : { name: change.name }),
          ...(change.status === undefined ? {} : { status: change.status }),
          ...(change.connected === undefined ? {} : { connected: change.connected }),
        });
      }),
    page: (workspaceId, page) =>
      Effect.sync(() => {
        const all = [...rows.values()]
          .filter((row) => row.workspaceId === workspaceId && row.connected)
          .filter((row) => page.after === null || row.adAccountId > page.after)
          .sort((a, b) =>
            a.adAccountId < b.adAccountId ? -1 : a.adAccountId > b.adAccountId ? 1 : 0,
          );
        const entries = all.slice(0, page.take);
        return {
          entries,
          cursor: all.length > page.take ? (entries.at(-1)?.adAccountId ?? null) : null,
        };
      }),
    reaching: (networkAccountId) =>
      Effect.sync(() =>
        [...rows.values()].filter(
          (row) => row.networkAccountId === networkAccountId && row.connected,
        ),
      ),
    ofConnection: (connectionId) =>
      Effect.sync(() => [...rows.values()].filter((row) => row.connectionId === connectionId)),
    ofWorkspace: (workspaceId) =>
      Effect.sync(() => [...rows.values()].filter((row) => row.workspaceId === workspaceId)),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.workspaceId === workspaceId) rows.delete(id);
      }),
  });
});
