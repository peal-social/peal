import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readPosts } from "../Permissions.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Directory } from "../Rules/Directory.external.ts";
import { PlatformName } from "../Rules/PlatformName.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { carries } from "./Terms.ts";

/** What a rule does on one of its social accounts: its comment, its repost, each where the platform carries it. */
export const Carried = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: PlatformName,
  comment: Schema.Boolean,
  repost: Schema.Boolean,
});
export type Carried = typeof Carried.Type;

/**
 * Where a follow-up rule acts: each social account it reaches (its post's,
 * or the one it is for) with what it sends there, as the platform carries
 * it (`carries`): a rule whose platform carries neither does nothing there.
 * An account the workspace no longer has connected is left out.
 */
export class RuleReach extends Domain.Query(
  "RuleReach",
  {
    input: { ruleId: FollowUpRuleId },
    success: Schema.Struct({ accounts: Schema.Array(Carried) }),
    middleware: [Session],
    rejects: [MissingPermission, FollowUpRuleNotFound],
  },
  {
    description:
      "Where a follow-up rule acts: each social account it reaches, and whether its comment and its repost go out there, as each platform carries them. Needs post:read.",
  },
) {}

/** A member of the rule's workspace with post:read. */
export const RuleReachLive = RuleReach.toLayer(
  Effect.gen(function* () {
    const rules = yield* FollowUpRule;
    const posts = yield* Post;
    const directory = yield* Directory;

    return Effect.fn(function* ({ ruleId }) {
      const actor = yield* memberWith(readPosts);
      const rule = yield* rules.get(FollowUpRule.ref(ruleId));
      if (rule._tag !== "Kept" || rule.workspaceId !== actor.workspaceId)
        return yield* FollowUpRuleNotFound.make({ ruleId });
      const socialAccountIds =
        rule.scope._tag === "Account"
          ? [rule.scope.socialAccountId]
          : yield* Effect.map(posts.get(Post.ref(rule.scope.postId)), (post) =>
              post._tag === "Created" ? post.targets.map((target) => target.socialAccountId) : [],
            );
      const facts = yield* directory.lookUp({
        workspaceId: rule.workspaceId,
        socialAccountIds,
        assetIds: [],
      });

      return {
        accounts: facts.socialAccounts.map((account) => ({
          socialAccountId: account.socialAccountId,
          platform: account.platform,
          comment: rule.comment !== null && carries(account.platform, "comment"),
          repost: rule.repost && carries(account.platform, "repost"),
        })),
      };
    });
  }),
);
