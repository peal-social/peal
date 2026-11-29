import * as Domain from "@alchemy.run/domain";
import { CodeTaken, IssueShortLink, LinkClaimed, ShortLinkIssued } from "./IssueShortLink.command.ts";
import { PartLinks } from "./PartLinks.aggregate.ts";
import { partLinksId } from "./PartLinks.id.ts";
import { ShortLink } from "./ShortLink.aggregate.ts";

/**
 * Issue a short link and claim it for its part together. A part that has a
 * code for the destination already records nothing; a code another link
 * holds is refused, so the caller draws again. Both instances commit, or
 * neither does.
 */
export class Issuance extends Domain.Decision(IssueShortLink, {
  reads: { link: ShortLink, part: PartLinks },
  keyOf: (cmd) => ({ link: cmd.code, part: partLinksId(cmd.targetId, cmd.part) }),
  decide: ({ link, part }, cmd) =>
    part.state.codes[cmd.destination] !== undefined
      ? []
      : link.state._tag === "Issued"
        ? new CodeTaken({ code: cmd.code })
        : [
            link.record(
              new ShortLinkIssued({
                workspaceId: cmd.workspaceId,
                channelId: cmd.channelId,
                postId: cmd.postId,
                targetId: cmd.targetId,
                part: cmd.part,
                destination: cmd.destination,
              }),
            ),
            part.record(new LinkClaimed({ destination: cmd.destination, code: cmd.code })),
          ],
  reply: ({ part }) => ({ codes: part.codes }),
  transitions: {
    /** A part's code for a destination never changes once claimed. */
    AClaimStays: ({ before, after }) =>
      Object.entries(before.part.codes).every(([destination, code]) => after.part.codes[destination] === code),
  },
}) {}
