import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Amount } from "../Money.ts";
import { readAds } from "../Permissions.ts";
import { Insights } from "../Reads/Insights.ts";
import { AccountIndex, AccountRow } from "./AccountIndex.ts";
import { AccountLedger } from "./AccountLedger.projection.ts";

/**
 * A connected ad account as the list answers it: its row, with what its
 * network said of its own money when it was last read (the spend cap set
 * there and what it spent against it, in minor units), and when that was;
 * all three null until the first read.
 */
export const AccountListed = Schema.Struct({
  ...AccountRow.fields,
  spendCap: Schema.NullOr(Amount),
  amountSpent: Schema.NullOr(Amount),
  readAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type AccountListed = typeof AccountListed.Type;

/** The caller's workspace's connected ad accounts, by id, a page at a time. */
export class Accounts extends Domain.Query(
  "Accounts",
  {
    input: {},
    success: AccountListed,
    paged: true,
    waitsFor: [AccountLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists the caller's workspace's connected ad accounts: each one's network, name, currency, time zone and status as its network last gave them, the spend cap set at the network and what it spent against it on the last read, and when that read was. Needs ads:read.",
  },
) {}

/** A member with ads:read reads their own workspace's accounts, and no other's. */
export const AccountsLive = Accounts.toLayer(
  Effect.gen(function* () {
    const index = yield* AccountIndex;
    const insights = yield* Insights;

    return Effect.fn(function* (_, page) {
      const actor = yield* memberWith(readAds);
      const found = yield* index.page(actor.workspaceId, {
        after: page.after ?? null,
        take: page.take,
      });
      const described = yield* insights.described(found.entries.map((row) => row.adAccountId));

      return {
        cursor: found.cursor,
        entries: found.entries.map((row) => {
          const kept = described.get(row.adAccountId);
          return {
            ...row,
            spendCap: kept?.spendCap ?? null,
            amountSpent: kept?.amountSpent ?? null,
            readAt: kept?.readAt ?? null,
          };
        }),
      };
    });
  }),
  { take: { default: 50, max: 200 } },
);
