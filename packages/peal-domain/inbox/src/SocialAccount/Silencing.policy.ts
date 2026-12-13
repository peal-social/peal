import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ConversationStore } from "../Conversation/ConversationStore.ts";
import { Gate } from "../Gate.external.ts";
import { MessagesTurnedOff } from "./MessagesTurnedOff.event.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/**
 * Whenever a social account's messages are turned off, by a member or because
 * its sign-in no longer grants them, the conversations' store forgets its
 * conversations and their messages at once, then the platform is asked to
 * stop telling the server of them (`Gate.stopMessages`, Meta's webhook
 * subscription), so none of its people's messages reach Peal any more; a
 * platform that refuses or does not answer is left as it is (the store
 * keeps nothing it sends). A message on its way is refused by the gate,
 * its messages being off, and given back. Safe to run twice.
 */
export class Silencing extends Domain.Policy(
  "Silencing",
  { from: SocialAccount, on: [MessagesTurnedOff] },
  { description: "Forgets the conversations of a social account whose messages were turned off." },
) {}

export const SilencingLive = Silencing.toLayer(
  Effect.gen(function* () {
    const store = yield* ConversationStore;
    const gate = yield* Gate;

    return Effect.fn(function* ({ source }) {
      yield* store.forgetSocialAccount(source.id);
      yield* gate.stopMessages({ socialAccountId: source.id }).pipe(Effect.ignore);
    });
  }),
);
