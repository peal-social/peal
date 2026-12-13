import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { memberActing } from "../Acting.ts";
import { type Standing as StandingType, Standing } from "../Comment/Facts.context.ts";
import { readInbox } from "../Permissions.ts";
import {
  automationAllowed,
  likeCommentAllowed,
  likePostAllowed,
  messagesAllowed,
  moderationAllowed,
  pinAllowed,
  Platform,
  privateRepliesAllowed,
} from "../Platform.ts";
import { AccountFacts } from "./AccountFacts.context.ts";
import { AccountLookup } from "./AccountLookup.middleware.ts";
import { SocialAccountNotFound } from "./SocialAccountNotFound.rejection.ts";

/**
 * What the inbox can do for one social account now, each `available`,
 * `reconnect` (a sign-in that grants the scope would make it so) or
 * `unsupported` (the platform does not let an app do it, or this server
 * does not): answer its comments (and a location's reviews), hide them,
 * delete them, answer a comment's author in private, read and send its
 * direct messages, and run automations on it.
 */
export const AbilitiesRow = Schema.Struct({
  socialAccountId: SocialAccountId,
  platform: Platform,
  reply: Standing,
  hide: Standing,
  delete: Standing,
  deleteOwn: Schema.optionalKey(Standing),
  likeComment: Schema.optionalKey(Standing),
  likePost: Schema.optionalKey(Standing),
  pin: Schema.optionalKey(Standing),
  privateReply: Standing,
  messages: Standing,
  automations: Standing,
});
export type AbilitiesRow = typeof AbilitiesRow.Type;

const when = (allowed: boolean, standing: StandingType): StandingType =>
  allowed ? standing : "unsupported";

/**
 * What the inbox can do for one of the caller's workspace's social
 * accounts, before a member writes anything: the same standings the
 * commands check, so a button the screen offers is one the command takes.
 */
export class Abilities extends Domain.Query(
  "Abilities",
  {
    input: { socialAccountId: SocialAccountId },
    success: AbilitiesRow,
    middleware: [Session, AccountLookup],
    rejects: [MissingPermission, SocialAccountNotFound],
  },
  {
    description:
      "Says what the inbox can do for one social account now: answer its comments, hide or delete them, answer an author in private, its direct messages and automations, each available, needing a reconnect, or unsupported. Needs inbox:read.",
  },
) {}

export const AbilitiesLive = Abilities.toLayer(
  Effect.succeed(
    Effect.fn(function* ({ socialAccountId }) {
      const facts = yield* AccountFacts;
      const actor = yield* memberActing(readInbox);
      if (actor._tag !== "Member") return yield* MissingPermission.make({ permission: readInbox });
      if (facts._tag !== "Known" || facts.workspaceId !== actor.workspaceId)
        return yield* SocialAccountNotFound.make({ socialAccountId });

      const { platform, replying, moderating, messaging } = facts;
      const liking = facts.liking ?? replying;
      return {
        socialAccountId,
        platform,
        reply: replying,
        hide: when(moderationAllowed(platform, "hide"), moderating),
        delete: when(moderationAllowed(platform, "delete", false), moderating),
        deleteOwn: when(moderationAllowed(platform, "delete", true), moderating),
        likeComment: when(likeCommentAllowed(platform), liking),
        likePost: when(likePostAllowed(platform), liking),
        pin: when(pinAllowed(platform), moderating),
        privateReply: when(privateRepliesAllowed(platform), messaging),
        messages: when(messagesAllowed(platform), messaging),
        automations: when(automationAllowed(platform), replying),
      };
    }),
  ),
);
