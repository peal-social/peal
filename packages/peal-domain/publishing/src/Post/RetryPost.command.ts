import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { TargetRetried } from "./RetryTarget.command.ts";
import { Standing } from "./Standing.ts";

/**
 * Send every retryable failed target of a post again in one step, each in a
 * new round from the part after its last live part. Unconfirmed targets are
 * never retried here: check them on the platform first, then confirm or retry
 * each individually.
 */
export class RetryPost extends Domain.Command(
  "RetryPost",
  {
    middleware: [Session, Audited],
    input: { postId: PostId },
    events: [TargetRetried],
    rejects: [MissingPermission, PostNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Retries every retryable failed target of a post in one step. Unconfirmed targets are never retried blindly: inspect them on the platform and confirm or retry each target individually. Needs post:schedule.",
  },
) {}
