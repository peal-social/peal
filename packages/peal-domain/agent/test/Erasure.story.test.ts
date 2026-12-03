import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { system } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import {
  ConversationErased,
  EraseConversation,
} from "../src/Conversation/EraseConversation.command.ts";
import { MessageId } from "../src/Conversation/Message.id.ts";
import { MessageSent } from "../src/Conversation/SendMessage.command.ts";
import { Desks } from "../src/Desks.view.ts";
import { Sessions } from "../src/Sessions.external.ts";
import { EraseCatalogue } from "../src/Skill/EraseCatalogue.command.ts";
import { EraseShelf } from "../src/Skill/EraseShelf.command.ts";
import { ForgetAuthor } from "../src/Skill/ForgetAuthor.command.ts";
import { SkillId } from "../src/Skill/Skill.ts";
import { SkillAdded } from "../src/Skill/SkillAdded.event.ts";
import {
  alice,
  aliceDesk,
  c1,
  catalogue,
  conversation,
  shelf,
  started,
  story,
  ws,
} from "./fixtures.ts";

// What a workspace's erasure and a closing account reach in the agent
// model: the person's conversations, their own skills, and their name on
// the workspace's skills. Synthetic ids and text only.

const asServer = Story.provide(CurrentActor, system("erasure"));
const said = MessageSent.make({
  messageId: MessageId.make("message-1"),
  text: "Draft a post",
  skills: [],
  files: [],
});
const own = SkillAdded.make({
  skillId: SkillId.make("skill-own"),
  name: "Mine",
  instructions: "Write as I do.",
  authorId: alice,
});
const shared = SkillAdded.make({
  skillId: SkillId.make("skill-shared"),
  name: "Ours",
  instructions: "Write warmly.",
  authorId: alice,
});

describe("erasing the agent's part of a person or a workspace", () => {
  it.effect(
    "the desks of a workspace list each conversation with its person, and each person with skills of their own",
    () =>
      story(
        Story.given(conversation, started, said),
        Story.given(shelf, own),
        Story.view(Desks, ws, { conversations: { [c1]: alice }, shelves: { [alice]: true } }),
      ),
  );

  it.effect(
    "a conversation erased goes with its session and its messages; erased again, nothing happens",
    () =>
      story(
        Story.given(conversation, started, said),
        asServer,
        Story.when(EraseConversation.make({ conversationId: c1 }), { commandId: `erase:${c1}` }),
        Story.then(conversation, ConversationErased.make()),
        Story.call(Sessions.end, { conversationId: c1 }),
        Story.succeed(Sessions.end, {}),
        Story.state(conversation, { _tag: "Unstarted" }),
        Story.view(Desks, ws, Story.none),
        Story.when(EraseConversation.make({ conversationId: c1 }), { commandId: "erase-again" }),
        Story.then(conversation),
      ),
  );

  it.effect("a person's own skills go with their shelf", () =>
    story(
      Story.given(shelf, own),
      asServer,
      Story.when(EraseShelf.make({ deskId: aliceDesk }), { commandId: `erase:${aliceDesk}` }),
      // Recorded, then removed with the rest of the shelf by its policy, at once.
      Story.then(shelf),
      Story.state(shelf, { skills: [] }),
      Story.view(Desks, ws, Story.none),
    ),
  );

  it.effect("the workspace's skills go with the workspace", () =>
    story(
      Story.given(catalogue, shared),
      asServer,
      Story.when(EraseCatalogue.make({ workspaceId: ws }), { commandId: `erase:${ws}` }),
      // Recorded, then removed with the rest of the catalogue by its policy, at once.
      Story.then(catalogue),
      Story.state(catalogue, { skills: [] }),
    ),
  );

  it.effect(
    "a person who leaves is no longer named on the workspace's skills they wrote, which stay",
    () =>
      story(
        Story.given(catalogue, shared),
        asServer,
        Story.when(ForgetAuthor.make({ workspaceId: ws, userId: alice }), {
          commandId: `forget:${alice}`,
        }),
        // Recorded, then removed by the rewrite that forgets the author, at once.
        Story.then(catalogue),
        Story.state(catalogue, {
          skills: [
            {
              skillId: shared.skillId,
              name: shared.name,
              instructions: shared.instructions,
              authorId: null,
            },
          ],
        }),
      ),
  );
});
