import * as Domain from "@alchemy.run/domain";
import { CodeTaken, CreateLink, LinkClaimed, LinkCreated } from "./CreateLink.command.ts";
import { Link } from "./Link.aggregate.ts";
import { PartLinks } from "./PartLinks.aggregate.ts";
import { partLinksId } from "./PartLinks.id.ts";

/**
 * Create a short link and claim it for its part together. A part that has a
 * code for the destination already records nothing; a code another link
 * holds is refused, so the caller draws again. Both instances commit, or
 * neither does.
 */
export class Creation extends Domain.Decision(CreateLink, {
  reads: { link: Link, part: PartLinks },
  keyOf: (cmd) => ({ link: cmd.code, part: partLinksId(cmd.targetId, cmd.part) }),
  decide: ({ link, part }, cmd) =>
    part.state.codes[cmd.destination] !== undefined
      ? []
      : link.state._tag === "Created"
        ? CodeTaken.make({ code: cmd.code })
        : [
            link.record(
              LinkCreated.make({
                workspaceId: cmd.workspaceId,
                socialAccountId: cmd.socialAccountId,
                postId: cmd.postId,
                targetId: cmd.targetId,
                part: cmd.part,
                destination: cmd.destination,
              }),
            ),
            part.record(LinkClaimed.make({ destination: cmd.destination, code: cmd.code })),
          ],
  reply: ({ part }) => ({ codes: part.codes }),
  transitions: {
    /** A part's code for a destination never changes once claimed. */
    AClaimStays: ({ before, after }) =>
      Object.entries(before.part.codes).every(
        ([destination, code]) => after.part.codes[destination] === code,
      ),
  },
}) {}
