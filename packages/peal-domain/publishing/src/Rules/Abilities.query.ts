import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readPosts } from "../Permissions.ts";
import { followUpsThrough } from "./Check.ts";
import { Directory } from "./Directory.external.ts";
import { PlatformName } from "./PlatformName.ts";
import { Reach } from "./Reach.external.ts";

/** What Peal can do with a post on one of the workspace's social accounts. */
export const Ability = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: PlatformName,
  /** The most parts after the first a post sends there (a thread, comments): 0 for none. */
  parts: Schema.Int,
  /** Whether the parts after the first are comments under the post rather than a thread. */
  comments: Schema.Boolean,
  /** Whether a live post's text can be replaced there from Peal. */
  edit: Schema.Boolean,
  /** Whether a live post can be deleted there from Peal. */
  remove: Schema.Boolean,
});
export type Ability = typeof Ability.Type;

/** The most social accounts one read asks about: a post's. */
export const maxAbilityAccounts = 50;

/**
 * What Peal can do with a post on each of these social accounts: how many
 * parts follow the first (the platform's rules, by the way the account came
 * in: a LinkedIn profile takes none, and what this server sends), and
 * whether a live post's text can be replaced or the post deleted there. An
 * account the workspace has not connected, or that takes no posts, is left
 * out. What the composer offers before a post, and the post's page offers
 * once it is live.
 */
export class Abilities extends Domain.Query(
  "Abilities",
  {
    input: {
      socialAccountIds: Schema.Array(SocialAccountId).check(Schema.isMaxLength(maxAbilityAccounts)),
    },
    success: Schema.Struct({ accounts: Schema.Array(Ability) }),
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "What Peal can do with a post on each of these social accounts: how many parts follow the first and whether they are comments, and whether a live post can be edited or deleted there. Accounts not connected to the workspace are left out. Needs post:read.",
  },
) {}

/** A member who may read posts, about the social accounts of their workspace. */
export const AbilitiesLive = Abilities.toLayer(
  Effect.gen(function* () {
    const directory = yield* Directory;
    const reach = yield* Reach;

    return Effect.fn(function* ({ socialAccountIds }) {
      const actor = yield* memberWith(readPosts);
      const facts = yield* directory.lookUp({
        workspaceId: actor.workspaceId,
        socialAccountIds,
        assetIds: [],
      });
      const accounts = yield* Effect.forEach(
        facts.socialAccounts,
        (account) =>
          Effect.map(reach.of({ platform: account.platform }), (powers): Ability => {
            const followUps = followUpsThrough(account.platform, account.login, undefined);
            return {
              socialAccountId: account.socialAccountId,
              platform: account.platform,
              parts: followUps === undefined || !powers.parts ? 0 : followUps.maximum,
              comments: followUps?.kind === "comment",
              edit: powers.edit,
              remove: powers.remove,
            };
          }),
        { concurrency: 1 },
      );

      return { accounts };
    });
  }),
);
