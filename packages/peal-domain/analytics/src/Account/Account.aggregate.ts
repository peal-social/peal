import * as Domain from "@alchemy.run/domain";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { nextAccountRefresh, same } from "../Schedule.ts";
import { AccountForgotten, ForgetAccount } from "./ForgetAccount.command.ts";
import { AccountHandedOver, HandOverAccount } from "./HandOverAccount.command.ts";
import { AccountRefreshed, RecordAccountRefresh } from "./RecordAccountRefresh.command.ts";
import { AccountRefreshDue, RefreshAccount } from "./RefreshAccount.command.ts";
import { AccountTracked } from "./TrackAccount.command.ts";
import { AccountUntracked, UntrackAccount } from "./UntrackAccount.command.ts";
import { AccountBroughtForward } from "./AccountBroughtForward.event.ts";
import { AccountState } from "./AccountState.ts";

/**
 * One connected account Peal tracks, keyed by the accounts model's id for
 * it: when it is refreshed next, and whether it is still in its workspace.
 * Its counters and days are facts, in the `Snapshots` store.
 */
export class Account extends Domain.Aggregate(
  "Account",
  {
    id: ChannelId,
    state: AccountState,
    initial: { _tag: "Absent" },
    events: [AccountTracked, AccountBroughtForward],
    commands: [RefreshAccount, RecordAccountRefresh, UntrackAccount, HandOverAccount, ForgetAccount],
    keyOf: (command) => command.accountId,
    decide: {
      RefreshAccount: (s, cmd) =>
        s._tag === "Tracked" && same(s.next, cmd.due)
          ? [new AccountRefreshDue({ workspaceId: s.workspaceId, platform: s.platform, due: cmd.due })]
          : [],
      RecordAccountRefresh: (s, cmd) =>
        s._tag === "Tracked" && same(s.next, cmd.due)
          ? [new AccountRefreshed({ due: cmd.due, result: cmd.result, next: nextAccountRefresh(cmd.due, cmd.result) })]
          : [],
      UntrackAccount: (s, cmd) =>
        s._tag === "Tracked" ? [new AccountUntracked({ cause: cmd.cause, claim: s.claim })] : [],
      HandOverAccount: (s, cmd) => (s._tag === "Left" ? [new AccountHandedOver({ to: cmd.to })] : []),
      ForgetAccount: (s) => (s._tag === "Left" ? [new AccountForgotten()] : []),
    },
    evolve: {
      AccountTracked: (_, e) => ({
        _tag: "Tracked" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        claim: e.claim,
        refreshedAt: null,
        next: e.next,
      }),
      AccountRefreshDue: (s) => s,
      AccountRefreshed: (s, e) =>
        s._tag === "Tracked"
          ? { ...s, next: e.next, refreshedAt: e.result === "counted" ? e.due : s.refreshedAt }
          : s,
      AccountUntracked: (s, e) =>
        s._tag === "Tracked"
          ? {
              _tag: "Left" as const,
              workspaceId: s.workspaceId,
              platform: s.platform,
              claim: s.claim,
              refreshedAt: s.refreshedAt,
              cause: e.cause,
            }
          : s,
      AccountHandedOver: (_, e) => ({ _tag: "HandedOver" as const, to: e.to }),
      AccountForgotten: () => ({ _tag: "Forgotten" as const }),
      AccountBroughtForward: (_, e) => e.state,
    },
    reply: {
      RecordAccountRefresh: (s) => ({
        refreshedAt: s._tag === "Tracked" ? s.refreshedAt : null,
        tracked: s._tag === "Tracked",
      }),
    },
    transitions: {
      /** An account that left is never tracked again under the same id: a reconnection is a new account. */
      LeftNeverComesBack: ({ before, after }) => before._tag !== "Left" || after._tag !== "Tracked",
    },
  },
  { description: "One connected account Peal tracks: when it is refreshed next, and whether it is still in its workspace." },
) {}
