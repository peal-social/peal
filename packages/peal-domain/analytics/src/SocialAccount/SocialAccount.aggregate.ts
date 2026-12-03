import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { nextSocialAccountRefresh, same } from "../Schedule.ts";
import { SocialAccountForgotten, ForgetSocialAccount } from "./ForgetSocialAccount.command.ts";
import { SocialAccountHandedOver, HandOverSocialAccount } from "./HandOverSocialAccount.command.ts";
import {
  SocialAccountRefreshed,
  RecordSocialAccountRefresh,
} from "./RecordSocialAccountRefresh.command.ts";
import { SocialAccountRefreshDue, RefreshSocialAccount } from "./RefreshSocialAccount.command.ts";
import { SocialAccountBroughtForward } from "./SocialAccountBroughtForward.event.ts";
import { SocialAccountState } from "./SocialAccountState.ts";
import { SocialAccountTracked } from "./TrackSocialAccount.command.ts";
import { SocialAccountUntracked, UntrackSocialAccount } from "./UntrackSocialAccount.command.ts";

/**
 * One connected social account Peal tracks, keyed by the social accounts model's id for
 * it: when it is refreshed next, and whether it is still in its workspace.
 * Its counters and days are facts, in the `Snapshots` store.
 */
export class SocialAccount extends Domain.Aggregate(
  "SocialAccount",
  {
    id: SocialAccountId,
    state: SocialAccountState,
    initial: { _tag: "Absent" },
    events: [SocialAccountTracked, SocialAccountBroughtForward],
    commands: [
      RefreshSocialAccount,
      RecordSocialAccountRefresh,
      UntrackSocialAccount,
      HandOverSocialAccount,
      ForgetSocialAccount,
    ],
    keyOf: (command) => command.socialAccountId,
    decide: {
      RefreshSocialAccount: (s, cmd) =>
        s._tag === "Tracked" && same(s.next, cmd.due)
          ? [
              SocialAccountRefreshDue.make({
                workspaceId: s.workspaceId,
                platform: s.platform,
                due: cmd.due,
              }),
            ]
          : [],
      RecordSocialAccountRefresh: (s, cmd) =>
        s._tag === "Tracked" && same(s.next, cmd.due)
          ? [
              SocialAccountRefreshed.make({
                due: cmd.due,
                result: cmd.result,
                next: nextSocialAccountRefresh(cmd.due, cmd.result),
              }),
            ]
          : [],
      UntrackSocialAccount: (s, cmd) =>
        s._tag === "Tracked"
          ? [SocialAccountUntracked.make({ cause: cmd.cause, claim: s.claim })]
          : [],
      HandOverSocialAccount: (s, cmd) =>
        s._tag === "Left" ? [SocialAccountHandedOver.make({ to: cmd.to })] : [],
      ForgetSocialAccount: (s) => (s._tag === "Left" ? [SocialAccountForgotten.make()] : []),
    },
    evolve: {
      SocialAccountTracked: (_, e) => ({
        _tag: "Tracked" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        claim: e.claim,
        refreshedAt: null,
        next: e.next,
      }),
      SocialAccountRefreshDue: (s) => s,
      SocialAccountRefreshed: (s, e) =>
        s._tag === "Tracked"
          ? { ...s, next: e.next, refreshedAt: e.result === "counted" ? e.due : s.refreshedAt }
          : s,
      SocialAccountUntracked: (s, e) =>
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
      SocialAccountHandedOver: (_, e) => ({ _tag: "HandedOver" as const, to: e.to }),
      SocialAccountForgotten: () => ({ _tag: "Forgotten" as const }),
      SocialAccountBroughtForward: (_, e) => e.state,
    },
    reply: {
      RecordSocialAccountRefresh: (s) => ({
        refreshedAt: s._tag === "Tracked" ? s.refreshedAt : null,
        tracked: s._tag === "Tracked",
      }),
    },
    transitions: {
      /** A social account that left is never tracked again under the same id: a reconnection is a new social account. */
      LeftNeverComesBack: ({ before, after }) => before._tag !== "Left" || after._tag !== "Tracked",
    },
  },
  {
    description:
      "One connected social account Peal tracks: when it is refreshed next, and whether it is still in its workspace.",
  },
) {}
