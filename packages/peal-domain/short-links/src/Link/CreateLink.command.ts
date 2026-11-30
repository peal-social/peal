import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Part } from "./Part.ts";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "./Link.id.ts";

/** Another link holds the code drawn: draw another and send again. */
export class CodeTaken extends Domain.Rejection(
  "CodeTaken",
  { code: ShortCode },
  { httpApiStatus: 409, description: "Another short link holds this code. Draw another." },
) {}

/** A short address was created for one link of a post's part on one social account. */
export class LinkCreated extends Domain.Event("LinkCreated", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  postId: PostId,
  targetId: PostTargetId,
  part: Part,
  destination: Schema.String,
}) {}

/** A part of a post on one social account now has a code for this destination. */
export class LinkClaimed extends Domain.Event("LinkClaimed", {
  destination: Schema.String,
  code: ShortCode,
}) {}

/**
 * Create a short address for one destination of a post's part on one
 * social account. The caller draws `code` at random; a part that already has a
 * code for the destination keeps it, so every run of an attempt sends the
 * same text. `Creation` decides it across the link and the part.
 */
export class CreateLink extends Domain.Command(
  "CreateLink",
  {
    input: {
      code: ShortCode,
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      postId: PostId,
      targetId: PostTargetId,
      part: Part,
      destination: Schema.String,
    },
    events: [LinkCreated, LinkClaimed],
    rejects: [CodeTaken],
    // Every code the part holds, by destination: the decision's reply sees
    // the states, not the command, so the caller picks its destination.
    reply: { codes: Schema.Record(Schema.String, ShortCode) },
  },
  {
    description:
      "Creates a short address for one destination of a post's part on one social account, under the code the caller drew. A part that already has a code for this destination keeps it and nothing is recorded. Answers every code the part holds, by destination.",
  },
) {}
