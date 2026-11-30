import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { SocialAccountReplied } from "./SocialAccountReplied.event.ts";
import { AutomationAttached } from "./AutomationAttached.event.ts";
import { SocialAccountGone, ForgetSocialAccount } from "./ForgetSocialAccount.command.ts";
import { ReleaseThread, ThreadReleased } from "./ReleaseThread.command.ts";
import { ThreadAdded } from "./ThreadAdded.event.ts";

/**
 * A connected social account as the inbox follows it (the social accounts model owns the
 * social account itself): `unknown` until its first thread, `followed`, or `gone`
 * for good once it left its workspace.
 */
export const SocialAccountState = Schema.Struct({
  status: Schema.Literals(["unknown", "followed", "gone"]),
  workspaceId: Schema.NullOr(WorkspaceId),
  platform: Schema.NullOr(Platform),
  threads: Schema.Array(ThreadId),
  /** The automations that answer every post of the social account. */
  automations: Schema.Array(AutomationId),
  /** The UTC day `repliesToday` counts, `YYYY-MM-DD`. */
  day: Schema.NullOr(Schema.String),
  repliesToday: Schema.Int,
});
export type SocialAccountState = typeof SocialAccountState.Type;

/** The most replies every automation together writes on one social account a UTC day. */
export const maxSocialAccountRepliesPerDay = 100;

/** Replies automations wrote on the social account on `day`. */
export const repliesOn = (s: SocialAccountState, day: string): number => (s.day === day ? s.repliesToday : 0);

/**
 * What the inbox follows on one connected account: its threads, the
 * automations that answer all its posts, and how many replies automations
 * wrote on it today. Its departure ends all of them.
 */
export class SocialAccount extends Domain.Aggregate(
  "SocialAccount",
  {
    id: SocialAccountId,
    state: SocialAccountState,
    initial: {
      status: "unknown",
      workspaceId: null,
      platform: null,
      threads: [],
      automations: [],
      day: null,
      repliesToday: 0,
    },
    events: [ThreadAdded, AutomationAttached, SocialAccountReplied],
    commands: [ForgetSocialAccount, ReleaseThread],
    keyOf: (command) => command.socialAccountId,
    decide: {
      ForgetSocialAccount: (s) =>
        s.status === "gone" ? [] : [new SocialAccountGone({ platform: s.platform, threads: s.threads, automations: s.automations })],
      ReleaseThread: (s, cmd) => (s.threads.includes(cmd.threadId) ? [new ThreadReleased({ threadId: cmd.threadId })] : []),
    },
    evolve: {
      ThreadAdded: (s, e) =>
        s.status === "gone"
          ? s
          : {
              ...s,
              status: "followed" as const,
              workspaceId: e.workspaceId,
              platform: e.platform,
              threads: [...s.threads, e.threadId],
            },
      AutomationAttached: (s, e) =>
        s.automations.includes(e.automationId) ? s : { ...s, automations: [...s.automations, e.automationId] },
      SocialAccountReplied: (s, e) => ({ ...s, day: e.day, repliesToday: e.repliesToday }),
      SocialAccountGone: (s) => ({ ...s, status: "gone" as const }),
      ThreadReleased: (s, e) => ({ ...s, threads: s.threads.filter((id) => id !== e.threadId) }),
    },
  },
  { description: "A connected social account as the inbox follows it: its threads, its automations, and today's automated replies." },
) {}
