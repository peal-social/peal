import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { TargetNotFound } from "../Post/RetryTarget.command.ts";
import { Standing } from "../Post/Standing.ts";
import { ChangeRequested, NotChangeable } from "./UnpublishTarget.command.ts";

/** Enable or disable comments on a published post on one social account's platform (where supported). */
export class SetCommentsEnabled extends Domain.Command(
  "SetCommentsEnabled",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId, enabled: Schema.Boolean },
    events: [ChangeRequested],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, NotChangeable],
    reply: Standing,
  },
  {
    description:
      "Toggles comments on or off for a published post on one social account's platform where supported. Runs through the durable change journal. Needs post:publish.",
  },
) {}
