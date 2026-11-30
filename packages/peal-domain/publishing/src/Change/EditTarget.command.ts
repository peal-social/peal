import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { maxTextLength } from "../Post/Content.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { TargetNotFound } from "../Post/RetryTarget.command.ts";
import { Standing } from "../Post/Standing.ts";
import { ContentRejected } from "../Rules/ContentRejected.rejection.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { NotChangeable, ChangeRequested } from "./UnpublishTarget.command.ts";

/**
 * Replace the text of one part of a post live on one social account, nothing
 * else. The text is checked as scheduling checks that part there; once the
 * platform shows it, it is the part's own text on that social account. `Editing`
 * decides it across the post and the workspace's settings.
 */
export class EditTarget extends Domain.Command(
  "EditTarget",
  {
    middleware: [Session, Audited, LookUp],
    input: {
      postId: PostId,
      workspaceId: WorkspaceId,
      targetId: PostTargetId,
      // The part's place in the post, from 0.
      part: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      text: Schema.String.check(Schema.isMaxLength(maxTextLength)),
    },
    events: [ChangeRequested],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, NotChangeable, ContentRejected],
    reply: Standing,
  },
  {
    description:
      "Replaces the text of one part of a published post on one social account's platform, checked as scheduling checks it. Refused where the member's posts wait for an approval, while a boost shows the post or another change of it is under way. Needs post:publish.",
  },
) {}
