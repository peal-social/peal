import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { createPosts } from "../Permissions.ts";
import { Directory } from "../Rules/Directory.external.ts";
import { UnknownSocialAccounts } from "../Rules/UnknownSocialAccounts.rejection.ts";
import { Answer, Ask, platformOfAsk } from "./Ask.ts";
import { LookupFailed, Lookups } from "./Lookups.external.ts";

/**
 * Ask one of the workspace's social accounts' platform what the composer
 * needs before a post: a Pinterest account's boards or a board's sections,
 * a YouTube channel's playlists or its video categories, a LinkedIn page
 * by its address, a TikTok creator's posting settings, what the account
 * restricts. Fresh
 * from the platform each time, through the account's gate; nothing is
 * kept. An account the workspace has not connected, or that takes no
 * posts, is unknown; an ask of another platform is `notSupported`.
 */
export class Lookup extends Domain.Query(
  "Lookup",
  {
    input: { socialAccountId: SocialAccountId, ask: Ask },
    success: Answer,
    middleware: [Session],
    rejects: [MissingPermission, UnknownSocialAccounts, LookupFailed],
  },
  {
    description:
      "Asks a connected social account's platform what a post's options refer to: a Pinterest account's boards or a board's sections, a YouTube channel's playlists or the categories a video can be filed under, a LinkedIn page a page's post names, a TikTok creator's posting settings, or what the account restricts. Fresh from the platform, nothing kept. Needs post:create.",
  },
) {}

/** A member who may write posts, about a social account of their workspace that takes posts. */
export const LookupLive = Lookup.toLayer(
  Effect.gen(function* () {
    const directory = yield* Directory;
    const lookups = yield* Lookups;

    return Effect.fn(function* ({ socialAccountId, ask }) {
      const actor = yield* memberWith(createPosts);
      const facts = yield* directory.lookUp({
        workspaceId: actor.workspaceId,
        socialAccountIds: [socialAccountId],
        assetIds: [],
      });
      const account = facts.socialAccounts.find((each) => each.socialAccountId === socialAccountId);
      if (account === undefined)
        return yield* UnknownSocialAccounts.make({ socialAccountIds: [socialAccountId] });
      const platform = platformOfAsk(ask);
      if (platform !== null && platform !== account.platform)
        return yield* LookupFailed.make({ reason: "notSupported" });
      return yield* lookups.look({
        workspaceId: actor.workspaceId,
        socialAccountId,
        platform: account.platform,
        ask,
      });
    });
  }),
);
