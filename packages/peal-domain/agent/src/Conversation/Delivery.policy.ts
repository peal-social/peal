import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { deskId } from "../Desk.id.ts";
import { Sessions } from "../Sessions.external.ts";
import { Catalogue } from "../Skill/Catalogue.aggregate.ts";
import { visible } from "../Skill/Reader.ts";
import { Shelf } from "../Skill/Shelf.aggregate.ts";
import { Conversation } from "./Conversation.aggregate.ts";
import { MessageSent } from "./SendMessage.command.ts";

/**
 * Whenever the person writes, give the message to the conversation's
 * session, as data: one JSON document with their words, the instructions
 * of the skills they picked as they read now, the id and name of every
 * other skill they may use, and the files. Never in the agent's rules. The
 * message's id is the request id, so a redelivery is read once.
 */
export class Delivery extends Domain.Policy(
  "Delivery",
  { from: Conversation, on: [MessageSent] },
  {
    description:
      "Gives each message the person writes to the conversation's session, with its skills as data.",
  },
) {}

export const DeliveryLive = Delivery.toLayer(
  Effect.gen(function* () {
    const conversations = yield* Conversation;
    const shelves = yield* Shelf;
    const catalogues = yield* Catalogue;
    const sessions = yield* Sessions;

    return Effect.fn(function* ({ source, event }) {
      const conversation = yield* conversations.get(source);
      if (conversation._tag !== "Open") return;
      const { workspaceId, userId } = conversation;
      const shelf = yield* shelves.get(Shelf.ref(deskId(workspaceId, userId)));
      const catalogue = yield* catalogues.get(Catalogue.ref(workspaceId));
      const usable = visible(shelf, catalogue);
      const picked = new Set(event.skills.map((skill) => skill.skillId));
      const message = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Json))({
        text: event.text,
        skills: usable
          .filter((skill) => picked.has(skill.skillId))
          .map(({ name, instructions }) => ({ name, instructions })),
        otherSkills: usable
          .filter((skill) => !picked.has(skill.skillId))
          .map(({ skillId, name }) => ({ skillId, name })),
        files: event.files,
      }).pipe(Effect.orDie);
      yield* sessions.tell({
        conversationId: source.id,
        as: { workspaceId, userId },
        requestId: event.messageId,
        message,
      });
    });
  }),
);
