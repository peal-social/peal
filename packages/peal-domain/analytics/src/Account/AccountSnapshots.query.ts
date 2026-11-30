import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAnalytics } from "../Permissions.ts";
import { checkRange, InvalidRange, maxRangeDays } from "../Range.ts";
import { AccountHistory, Snapshots } from "../Snapshots.ts";
import { AccountLedger } from "./AccountLedger.projection.ts";

/** The workspace tracks no such account, or it left. */
export class AccountNotFound extends Domain.Rejection(
  "AccountNotFound",
  { accountId: ChannelId },
  { httpApiStatus: 404, description: "The workspace tracks no such account." },
) {}

/** One account's metrics over a range of UTC days. */
export class AccountSnapshots extends Domain.Query(
  "AccountSnapshots",
  {
    input: { accountId: ChannelId, from: CalendarDay, to: CalendarDay },
    success: AccountHistory,
    waitsFor: [AccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, AccountNotFound, InvalidRange],
  },
  {
    description: `One account of the workspace: its followers, following and posts as last refreshed, and its days from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}) with the views and reach its platform counted. Null where the platform gives none. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read reads their own workspace's accounts; any other is not found. */
export const AccountSnapshotsLive = AccountSnapshots.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ accountId, from, to }) {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange({ from, to });
      if (invalid !== undefined) return yield* invalid;
      const found = yield* snapshots.account(actor.workspaceId, accountId, { from, to });
      if (Option.isNone(found)) return yield* new AccountNotFound({ accountId });
      return found.value;
    });
  }),
);
