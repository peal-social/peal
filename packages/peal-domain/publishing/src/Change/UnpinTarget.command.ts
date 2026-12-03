import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { TargetNotFound } from "../Post/RetryTarget.command.ts";
import { Standing } from "../Post/Standing.ts";
import { ChangeRequested, NotChangeable } from "./UnpublishTarget.command.ts";

/** Unpin a published post on one social account's platform (where the platform API supports pinning). */
export class UnpinTarget extends Domain.Command(
  "UnpinTarget",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId },
    events: [ChangeRequested],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, NotChangeable],
    reply: Standing,
  },
  {
    description:
      "Unpins a published post on one social account's platform where supported. Runs through the durable change journal. Needs post:publish.",
  },
) {}
