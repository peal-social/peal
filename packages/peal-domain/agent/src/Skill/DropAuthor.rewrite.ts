import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { SkillAdded } from "./SkillAdded.event.ts";

/**
 * Forgets a person as the author of the workspace's skills: each skill
 * they wrote stays, with no author, and the request to forget them goes
 * too, since it names them.
 */
export class DropAuthor extends Domain.Rewrite(
  "DropAuthor",
  {
    of: Catalogue,
    input: { userId: UserId },
    events: {
      SkillAdded: (event, { userId }) =>
        event.authorId === userId
          ? SkillAdded.make({
              skillId: event.skillId,
              name: event.name,
              instructions: event.instructions,
              authorId: null,
            })
          : event,
      AuthorForgotten: (event, { userId }) => (event.userId === userId ? null : event),
    },
  },
  { description: "Forgets who wrote the workspace's skills a closing account wrote." },
) {}
