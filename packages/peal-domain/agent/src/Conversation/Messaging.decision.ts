import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { ApprovalId } from "../Approval/Approval.id.ts";
import { ApprovalExpired } from "../Approval/ApprovalExpired.event.ts";
import { pending } from "../Approval/Change.ts";
import { deskId } from "../Desk.id.ts";
import { fallbackTitle } from "../Limits.ts";
import { Catalogue } from "../Skill/Catalogue.aggregate.ts";
import { visible } from "../Skill/Reader.ts";
import { Shelf } from "../Skill/Shelf.aggregate.ts";
import type { SkillId } from "../Skill/Skill.ts";
import { SkillNotFound } from "../Skill/SkillNotFound.rejection.ts";
import { authorInPerson } from "./Author.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { ConversationNamed } from "./ConversationNamed.event.ts";
import { MessageSent, Picked, SendMessage } from "./SendMessage.command.ts";
import { summaryOf } from "./Summary.ts";

/** The first words of a message, on one line, as a title. */
export const titleOf = (text: string): string =>
  text.replace(/\s+/g, " ").trim().slice(0, fallbackTitle);

/**
 * Write a message, reading the conversation and the skills its person sees:
 * each skill picked must be one they may use now, or nothing is kept. An
 * untitled conversation takes the message's first words as its title, and
 * every change still waiting expires, in the same commit.
 */
export class Messaging extends Domain.Decision(SendMessage, {
  reads: { conversation: Conversation, shelf: Shelf, catalogue: Catalogue },
  keyOf: (cmd) => ({
    conversation: cmd.conversationId,
    shelf: deskId(cmd.workspaceId, cmd.userId),
    catalogue: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ conversation, shelf, catalogue }, cmd) {
    const { open, member } = yield* authorInPerson(conversation.state);
    if (open.workspaceId !== cmd.workspaceId || member.userId !== cmd.userId)
      return yield* PersonRequired.make();
    const usable = visible(shelf.state, catalogue.state);
    const picked: ReadonlyArray<SkillId> = cmd.skillIds;
    const skills: Array<typeof Picked.Type> = [];
    for (const skillId of new Set(picked)) {
      const skill = usable.find((one) => one.skillId === skillId);
      if (skill === undefined) return yield* SkillNotFound.make();
      skills.push({ skillId, name: skill.name });
    }

    const sent = MessageSent.make({
      messageId: cmd.messageId,
      text: cmd.text,
      skills,
      files: cmd.files,
    });
    const named =
      open.title === null
        ? [ConversationNamed.make({ title: titleOf(cmd.text), named: false })]
        : [];
    const expired = Object.entries(open.approvals)
      .filter(([, approval]) => pending(approval))
      .map(([approvalId]) =>
        ApprovalExpired.make({ approvalId: ApprovalId.make(approvalId), why: "newMessage" }),
      );
    return [sent, ...named, ...expired].map((event) => conversation.record(event));
  }),
  reply: ({ conversation }) => summaryOf(conversation),
}) {}
