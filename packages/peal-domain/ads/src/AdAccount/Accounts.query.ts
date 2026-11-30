import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAds } from "../Permissions.ts";
import { AccountIndex, AccountRow } from "./AccountIndex.ts";
import { AccountLedger } from "./AccountLedger.projection.ts";

/** The caller's workspace's connected ad accounts, by id, a page at a time. */
export class Accounts extends Domain.Query(
  "Accounts",
  {
    input: {},
    success: AccountRow,
    paged: true,
    waitsFor: [AccountLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "Lists the caller's workspace's connected ad accounts: each one's network, name, currency, time zone and status as its network last gave them. Needs ads:read.",
  },
) {}

/** A member with ads:read reads their own workspace's accounts, and no other's. */
export const AccountsLive = Accounts.toLayer(
  Effect.gen(function* () {
    const index = yield* AccountIndex;
    return Effect.fn(function* (_, page) {
      const actor = yield* memberWith(readAds);
      return yield* index.page(actor.workspaceId, { after: page.after ?? null, take: page.take });
    });
  }),
  { take: { default: 50, max: 200 } },
);
