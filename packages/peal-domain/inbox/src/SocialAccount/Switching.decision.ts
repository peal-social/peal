import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberInPerson } from "peal-domain-shared/Permission";
import { memberActing } from "../Acting.ts";
import { manageMessages } from "../Permissions.ts";
import { messagesAllowed } from "../Platform.ts";
import { SocialAccountAdded } from "../Workspace/SocialAccountAdded.event.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AccountFacts } from "./AccountFacts.context.ts";
import { MessagesUnavailable } from "./MessagesUnavailable.rejection.ts";
import { messagesOnIn, SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountNotFound } from "./SocialAccountNotFound.rejection.ts";
import { MessagesTurnedOn, TurnOnMessages } from "./TurnOnMessages.command.ts";

/**
 * Turn a social account's messages on, as one decision with its workspace:
 * the workspace learns of the social account in the same commit, so erasing
 * the workspace reaches its conversations, and an erased workspace turns
 * nothing on. In person, by a member who may manage messages, on a
 * social account of their workspace whose sign-in grants its messages.
 */
export class Switching extends Domain.Decision(TurnOnMessages, {
  reads: { socialAccount: SocialAccount, workspace: Workspace },
  keyOf: (cmd) => ({ socialAccount: cmd.socialAccountId, workspace: cmd.workspaceId }),
  decide: Effect.fn(function* ({ socialAccount, workspace }, cmd) {
    const facts = yield* AccountFacts;
    const actor = yield* memberActing(manageMessages);
    if (
      facts._tag !== "Known" ||
      actor._tag !== "Member" ||
      actor.workspaceId !== facts.workspaceId ||
      cmd.workspaceId !== facts.workspaceId
    ) {
      return yield* SocialAccountNotFound.make({ socialAccountId: cmd.socialAccountId });
    }
    const person = yield* memberInPerson(manageMessages, facts.workspaceId);
    const account = socialAccount.state;
    if (
      workspace.state.erased ||
      account.status === "gone" ||
      (account.workspaceId !== null && account.workspaceId !== facts.workspaceId)
    ) {
      return yield* SocialAccountNotFound.make({ socialAccountId: cmd.socialAccountId });
    }
    if (!messagesAllowed(facts.platform))
      return yield* MessagesUnavailable.make({ standing: "unsupported" });
    if (facts.messaging !== "available")
      return yield* MessagesUnavailable.make({ standing: facts.messaging });

    if (messagesOnIn(account, facts.workspaceId)) return [];
    return [
      socialAccount.record(
        MessagesTurnedOn.make({
          workspaceId: facts.workspaceId,
          platform: facts.platform,
          by: person.userId,
        }),
      ),
      ...(workspace.state.socialAccounts.includes(cmd.socialAccountId)
        ? []
        : [workspace.record(SocialAccountAdded.make({ socialAccountId: cmd.socialAccountId }))]),
    ];
  }),
}) {}
