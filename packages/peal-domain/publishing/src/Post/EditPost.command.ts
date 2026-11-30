import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { Content } from "./Content.ts";
import { Destinations, DuplicateSocialAccount } from "./CreatePost.command.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Standing } from "./Standing.ts";
import { Destination } from "./Target.ts";

/** A member changed a draft: what it says, and the social accounts it goes to. */
export class PostEdited extends Domain.Event("PostEdited", {
  content: Content,
  targets: Schema.Array(Destination),
}) {}

/**
 * Change a draft. A post with a time is taken back to draft first
 * (`UnschedulePost`), so what an approval covered, or a deadline was armed
 * for, never changes under them.
 */
export class EditPost extends Domain.Command(
  "EditPost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, content: Content, targets: Destinations },
    events: [PostEdited],
    rejects: [MissingPermission, PostNotFound, InvalidTransition, DuplicateSocialAccount, ContentRejected],
    reply: Standing,
  },
  {
    description:
      "Replaces what a draft says and the social accounts it goes to. Only a draft changes: take a post with a time back to draft first. Needs post:update.",
  },
) {}
