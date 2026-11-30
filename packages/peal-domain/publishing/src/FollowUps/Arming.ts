import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { PostId } from "peal-domain-shared/Post.id";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Directory } from "../Rules/Directory.external.ts";
import { ArmFollowUp } from "./ArmFollowUp.command.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { followUpIdOf } from "./FollowUp.id.ts";
import type { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { type Kept, kindsOf } from "./RuleState.ts";
import { carries, putOffFirst, window } from "./Terms.ts";

/** A target that went live, as a rule arms follow-ups on it. */
export interface LiveTarget {
  readonly workspaceId: WorkspaceId;
  readonly postId: PostId;
  readonly targetId: PostTargetId;
  readonly socialAccountId: SocialAccountId;
  readonly platformPostId: string;
  readonly liveAt: DateTime.Utc;
}

/**
 * When a follow-up first falls due: `minutes` after the post went live for
 * a delay, or ten minutes after for a threshold, which it then reads
 * again on a backoff until its window ends.
 */
export const firstDueOf = (rule: Kept, liveAt: DateTime.Utc): DateTime.Utc =>
  rule.trigger._tag === "Delay"
    ? DateTime.add(liveAt, { minutes: rule.trigger.minutes })
    : DateTime.addDuration(liveAt, putOffFirst);

/**
 * Arm the rule's follow-ups on a target that went live, one per kind the
 * rule asks for and the social account's platform carries, each keyed by target
 * and kind. A social account the workspace no longer has, or a target whose
 * window passed, gets none. Built once, with the services it reads.
 */
export const Armer = Effect.gen(function* () {
  const directory = yield* Directory;
  const followUps = yield* FollowUp;
  return Effect.fn(function* (ruleId: FollowUpRuleId, rule: Kept, target: LiveTarget, now: DateTime.Utc) {
  const until = DateTime.addDuration(target.liveAt, window);
  if (DateTime.isGreaterThan(now, until)) return;
  const facts = yield* directory.lookUp({ workspaceId: target.workspaceId, socialAccountIds: [target.socialAccountId], assetIds: [] });
  const socialAccount = facts.socialAccounts.find((each) => each.socialAccountId === target.socialAccountId);
  if (socialAccount === undefined) return;
  for (const kind of kindsOf(rule)) {
    if (!carries(socialAccount.platform, kind)) continue;
    yield* followUps.send(
      new ArmFollowUp({
        followUpId: followUpIdOf(target.targetId, kind),
        workspaceId: target.workspaceId,
        ruleId,
        postId: target.postId,
        targetId: target.targetId,
        socialAccountId: target.socialAccountId,
        platformPostId: target.platformPostId,
        kind,
        liveAt: target.liveAt,
        until,
        dueAt: firstDueOf(rule, target.liveAt),
      }),
    );
  }
  });
});
