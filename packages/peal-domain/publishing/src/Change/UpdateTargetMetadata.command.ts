import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { TargetNotFound } from "../Post/RetryTarget.command.ts";
import { Standing } from "../Post/Standing.ts";
import { LiveMetadata } from "./Change.ts";
import { ChangeRequested, NotChangeable } from "./UnpublishTarget.command.ts";

/** Update live metadata (e.g. YouTube title, description, tags, visibility, playlist; Pinterest title/description/board) on a published post. */
export class UpdateTargetMetadata extends Domain.Command(
  "UpdateTargetMetadata",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId, metadata: LiveMetadata },
    events: [ChangeRequested],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, NotChangeable],
    reply: Standing,
  },
  {
    description:
      "Updates live platform metadata on a published post (such as YouTube title, description, tags, category, visibility, playlist, or Pinterest pin title/description/board). Runs through the durable change journal. Needs post:publish.",
  },
) {}
