import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { CommentId } from "../Comment/Comment.id.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * A thread's 30 days after its reading ended passed: it goes, with its
 * comments and their replies (`Removal` has them deleted). Lists what to
 * delete, ids only.
 */
export class ThreadRemoved extends Domain.Event("ThreadRemoved", {
  socialAccountId: SocialAccountId,
  comments: Schema.Array(CommentId),
}) {}

/**
 * A thread's retention is due. Scheduled by `Deadlines` 30 days after the
 * thread ended. Never refused; a thread still read records nothing.
 */
export class RemoveThread extends Domain.Command(
  "RemoveThread",
  { input: { threadId: ThreadId }, events: [ThreadRemoved] },
  {
    description:
      "Removes a thread, its comments and their replies 30 days after its reading ended.",
  },
) {}
