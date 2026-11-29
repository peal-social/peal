import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { Part } from "./Part.ts";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "./ShortLink.id.ts";

/** Another link holds the code drawn: draw another and send again. */
export class CodeTaken extends Domain.Rejection(
  "CodeTaken",
  { code: ShortCode },
  { httpApiStatus: 409, description: "Another short link holds this code. Draw another." },
) {}

/** A short address was issued for one link of a post's part on one channel. */
export class ShortLinkIssued extends Domain.Event("ShortLinkIssued", {
  workspaceId: WorkspaceId,
  channelId: ChannelId,
  postId: PostId,
  targetId: PostTargetId,
  part: Part,
  destination: Schema.String,
}) {}

/** A part of a post on one channel now has a code for this destination. */
export class LinkClaimed extends Domain.Event("LinkClaimed", {
  destination: Schema.String,
  code: ShortCode,
}) {}

/**
 * Issue a short address for one destination of a post's part on one
 * channel. The caller draws `code` at random; a part that already has a
 * code for the destination keeps it, so every run of an attempt sends the
 * same text. `Issuance` decides it across the link and the part.
 */
export class IssueShortLink extends Domain.Command(
  "IssueShortLink",
  {
    input: {
      code: ShortCode,
      workspaceId: WorkspaceId,
      channelId: ChannelId,
      postId: PostId,
      targetId: PostTargetId,
      part: Part,
      destination: Schema.String,
    },
    events: [ShortLinkIssued, LinkClaimed],
    rejects: [CodeTaken],
    // Every code the part holds, by destination: the decision's reply sees
    // the states, not the command, so the caller picks its destination.
    reply: { codes: Schema.Record(Schema.String, ShortCode) },
  },
  {
    description:
      "Issues a short address for one destination of a post's part on one channel, under the code the caller drew. A part that already has a code for this destination keeps it and nothing is recorded. Answers every code the part holds, by destination.",
  },
) {}
