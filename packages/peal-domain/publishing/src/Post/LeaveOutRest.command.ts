import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { TargetNotFound } from "./RetryTarget.command.ts";
import { Standing } from "./Standing.ts";
import { TargetSettled } from "./TargetSettled.event.ts";

/**
 * Give up the parts that did not go out after a target's first (a first
 * comment refused for good, the rest of a thread): a failed or unconfirmed
 * target whose first part is live settles published as the parts that
 * are, noted `partsLeftOut`, and the post's result is revised.
 */
export class LeaveOutRest extends Domain.Command(
  "LeaveOutRest",
  {
    middleware: [Session, Audited],
    input: { postId: PostId, targetId: PostTargetId },
    events: [TargetSettled, PostFinished],
    rejects: [MissingPermission, PostNotFound, TargetNotFound, InvalidTransition],
    reply: Standing,
  },
  {
    description:
      "Gives up the parts after the first that did not go out on one account: the target counts as published, as the parts that are live, noted partsLeftOut. Only for a failed or unconfirmed target whose first part is live. Needs post:schedule.",
  },
) {}
