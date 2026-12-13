import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Automation } from "../Automation/Automation.aggregate.ts";
import { EndAutomation } from "../Automation/EndAutomation.command.ts";
import { Ending } from "../Automation/Ending.decision.ts";
import { BroadcastStore } from "../Broadcast/BroadcastStore.ts";
import { CommentStore } from "../Comment/CommentStore.ts";
import { ContactStore } from "../Contact/ContactStore.ts";
import { ConversationStore } from "../Conversation/ConversationStore.ts";
import { MentionStore } from "../Mention/MentionStore.ts";
import { boundsKeeping } from "../Platform.ts";
import { ReviewStore } from "../Review/ReviewStore.ts";
import { EndThread } from "../Thread/EndThread.command.ts";
import { Thread } from "../Thread/Thread.aggregate.ts";
import { SocialAccountGone } from "./ForgetSocialAccount.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/**
 * Whenever a social account leaves, end what the inbox did on it: each thread
 * ends `disconnected` (read no more; kept its 30 days, then removed), each
 * automation that answers every post of it ends `socialAccountGone`, and, on a
 * platform that bounds keeping, the store forgets at once what its
 * comments say. Replies on their way are refused by the gate, the social account
 * being gone. Every step is safe to run twice.
 */
export class Departure extends Domain.Policy(
  "Departure",
  { from: SocialAccount, on: [SocialAccountGone] },
  {
    description:
      "Ends the threads and automations of a social account that left, and forgets what its platform bounds.",
  },
) {}

export const DepartureLive = Departure.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const automations = yield* Automation;
    const ending = yield* Ending;
    const store = yield* CommentStore;
    const reviewStore = yield* ReviewStore;
    const mentionStore = yield* MentionStore;
    const contactStore = yield* ContactStore;
    const broadcastStore = yield* BroadcastStore;
    const conversationStore = yield* ConversationStore;

    return Effect.fn(function* ({ source, event }) {
      for (const threadId of event.threads) {
        yield* threads.send(EndThread.make({ threadId, reason: "disconnected" }));
      }
      for (const automationId of event.automations) {
        const automation = yield* automations.get(automationId);
        if (automation._tag !== "Live") continue;
        yield* ending.send(
          EndAutomation.make({
            automationId,
            workspaceId: automation.workspaceId,
            reason: "socialAccountGone",
          }),
          { commandId: `social-account-gone:${automationId}` },
        );
      }
      if (event.platform !== null)
        yield* store.forgetSocialAccount(source.id, boundsKeeping(event.platform));
      // A location's reviews go at once, whichever platform the inbox knew it by.
      yield* reviewStore.forgetSocialAccount(source.id);
      // Its mentions go at once too.
      yield* mentionStore.forgetSocialAccount(source.id);
      // Its linked contact channel references go at once too.
      yield* contactStore.forgetSocialAccount(source.id);
      // Its broadcasts go at once too.
      yield* broadcastStore.forgetSocialAccount(source.id);
      // Its conversations and their messages go at once too, whatever the platform.
      yield* conversationStore.forgetSocialAccount(source.id);
    });
  }),
);
