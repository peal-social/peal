import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { ConversationNamed } from "../src/Conversation/ConversationNamed.event.ts";
import { ConversationNotFound } from "../src/Conversation/ConversationNotFound.rejection.ts";
import {
  ConversationDeleted,
  DeleteConversation,
} from "../src/Conversation/DeleteConversation.command.ts";
import { ConversationExpired } from "../src/Conversation/ExpireConversation.command.ts";
import { History } from "../src/Conversation/History.view.ts";
import { MessageId } from "../src/Conversation/Message.id.ts";
import { RenameConversation } from "../src/Conversation/RenameConversation.command.ts";
import { MessageSent, SendMessage } from "../src/Conversation/SendMessage.command.ts";
import {
  ConversationStarred,
  StarConversation,
} from "../src/Conversation/StarConversation.command.ts";
import { StartConversation } from "../src/Conversation/StartConversation.command.ts";
import { Sessions } from "../src/Sessions.external.ts";
import { SkillId } from "../src/Skill/Skill.ts";
import { SkillAdded } from "../src/Skill/SkillAdded.event.ts";
import { SkillNotFound } from "../src/Skill/SkillNotFound.rejection.ts";
import {
  alice,
  aliceAgent,
  aliceAs,
  aliceDesk,
  as,
  asBob,
  asKey,
  c1,
  catalogue,
  conversation,
  morning,
  shelf,
  started,
  story,
  ws,
} from "./fixtures.ts";

const m1 = MessageId.make("message-1");
const tone = SkillId.make("skill-tone");
const send = (
  text = "Draft a post about our new opening hours",
  skillIds: ReadonlyArray<SkillId> = [],
) =>
  SendMessage.make({
    conversationId: c1,
    workspaceId: ws,
    userId: alice,
    messageId: m1,
    text,
    skillIds,
    files: [],
  });
const sent = (
  text = "Draft a post about our new opening hours",
  skills: ReadonlyArray<{ skillId: SkillId; name: string }> = [],
) => MessageSent.make({ messageId: m1, text, skills, files: [] });

describe("a conversation with the agent", () => {
  it.effect(
    "starts empty, takes its first words as its title, and gives each message to its session as data",
    () =>
      story(
        Story.clock(morning),
        as(),
        Story.when(StartConversation.make({ conversationId: c1, workspaceId: ws })),
        Story.then(conversation, started),
        Story.replied({ title: null, starred: false, messages: 0 } as const),
        Story.when(send()),
        Story.then(
          conversation,
          sent(),
          ConversationNamed.make({
            title: "Draft a post about our new opening hours",
            named: false,
          }),
        ),
        Story.replied({
          title: "Draft a post about our new opening hours",
          starred: false,
          messages: 1,
        } as const),
        Story.call(Sessions.tell, {
          conversationId: c1,
          as: aliceAs,
          requestId: "message-1",
          message: JSON.stringify({
            text: "Draft a post about our new opening hours",
            skills: [],
            otherSkills: [],
            files: [],
          }),
        }),
        Story.succeed(Sessions.tell, {}),
        Story.view(History, aliceDesk, {
          listed: [
            {
              conversationId: c1,
              title: "Draft a post about our new opening hours",
              starred: false,
              lastMessageAt: DateTime.makeUnsafe(morning),
            },
          ],
        }),
      ),
  );

  it.effect("gives the picked skills' instructions beside the message, and names the others", () =>
    story(
      Story.clock(morning),
      Story.given(conversation, started),
      Story.given(
        shelf,
        SkillAdded.make({
          skillId: tone,
          name: "Our tone",
          instructions: "Write warmly.",
          authorId: alice,
        }),
      ),
      Story.given(
        catalogue,
        SkillAdded.make({
          skillId: SkillId.make("skill-legal"),
          name: "Legal",
          instructions: "No promises.",
          authorId: null,
        }),
      ),
      as(),
      Story.when(send("Write it", [tone])),
      Story.then(
        conversation,
        sent("Write it", [{ skillId: tone, name: "Our tone" }]),
        ConversationNamed.make({ title: "Write it", named: false }),
      ),
      Story.replied({ title: "Write it", starred: false, messages: 1 } as const),
      Story.call(Sessions.tell, {
        conversationId: c1,
        as: aliceAs,
        requestId: "message-1",
        message: JSON.stringify({
          text: "Write it",
          skills: [{ name: "Our tone", instructions: "Write warmly." }],
          otherSkills: [{ skillId: "skill-legal", name: "Legal" }],
          files: [],
        }),
      }),
      Story.succeed(Sessions.tell, {}),
    ),
  );

  it.effect("a skill the person may not use keeps nothing of the message", () =>
    story(
      Story.given(conversation, started),
      as(),
      Story.when(send("Write it", [tone])),
      Story.rejected(SkillNotFound.make()),
      Story.then(conversation),
    ),
  );

  it.effect(
    "is its person's alone: another reads none, and a key or an application may not write in it",
    () =>
      story(
        Story.given(conversation, started),
        asBob,
        Story.when(send()),
        Story.rejected(ConversationNotFound.make()),
        asKey,
        Story.when(StartConversation.make({ conversationId: c1, workspaceId: ws })),
        Story.rejected(PersonRequired.make()),
        as(aliceAgent),
        Story.when(send()),
        Story.rejected(PersonRequired.make()),
        Story.when(StarConversation.make({ conversationId: c1, starred: true })),
        Story.rejected(PersonRequired.make()),
      ),
  );

  it.effect("its agent may name it, and the person stars it", () =>
    story(
      Story.given(
        conversation,
        started,
        sent(),
        ConversationNamed.make({ title: "Draft a post", named: false }),
      ),
      as(aliceAgent),
      Story.when(RenameConversation.make({ conversationId: c1, title: "Opening hours post" })),
      Story.then(
        conversation,
        ConversationNamed.make({ title: "Opening hours post", named: true }),
      ),
      Story.replied({ title: "Opening hours post", starred: false, messages: 1 } as const),
      as(),
      Story.when(StarConversation.make({ conversationId: c1, starred: true })),
      Story.then(conversation, ConversationStarred.make({ starred: true })),
      Story.replied({ title: "Opening hours post", starred: true, messages: 1 } as const),
    ),
  );
});

describe("keeping a conversation", () => {
  it.effect("one nobody wrote in goes a day after it started, with its session", () =>
    story(
      Story.clock(morning),
      as(),
      Story.when(StartConversation.make({ conversationId: c1, workspaceId: ws })),
      Story.then(conversation, started),
      Story.replied({ title: null, starred: false, messages: 0 } as const),
      Story.clock("2026-12-01T08:59:00Z"),
      Story.then(conversation),
      Story.clock("2026-12-01T09:00:00Z"),
      Story.then(conversation, ConversationExpired.make()),
      Story.call(Sessions.end, { conversationId: c1 }),
      Story.succeed(Sessions.end, {}),
    ),
  );

  it.effect("one written in is kept 90 days after its last message", () =>
    story(
      Story.clock(morning),
      as(),
      Story.when(StartConversation.make({ conversationId: c1, workspaceId: ws })),
      Story.then(conversation, started),
      Story.replied({ title: null, starred: false, messages: 0 } as const),
      Story.clock("2026-11-30T10:00:00Z"),
      Story.when(send("Hello")),
      Story.then(
        conversation,
        sent("Hello"),
        ConversationNamed.make({ title: "Hello", named: false }),
      ),
      Story.replied({ title: "Hello", starred: false, messages: 1 } as const),
      Story.call(Sessions.tell, {
        conversationId: c1,
        as: aliceAs,
        requestId: "message-1",
        message: JSON.stringify({ text: "Hello", skills: [], otherSkills: [], files: [] }),
      }),
      Story.succeed(Sessions.tell, {}),
      Story.clock("2026-12-01T09:00:00Z"),
      Story.then(conversation),
      Story.clock("2027-02-28T10:00:00Z"),
      Story.then(conversation, ConversationExpired.make()),
      Story.call(Sessions.end, { conversationId: c1 }),
      Story.succeed(Sessions.end, {}),
    ),
  );

  it.effect("its person deletes it at once, with its session", () =>
    story(
      Story.given(conversation, started, sent()),
      as(),
      Story.when(DeleteConversation.make({ conversationId: c1 })),
      Story.then(conversation, ConversationDeleted.make()),
      Story.replied({ title: null, starred: false, messages: 0 } as const),
      Story.call(Sessions.end, { conversationId: c1 }),
      Story.succeed(Sessions.end, {}),
      // The rewrite removed the conversation's events, and what the views built from them.
      Story.state(conversation, { _tag: "Unstarted" }),
    ),
  );
});
