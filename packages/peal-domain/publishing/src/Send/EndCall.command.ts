import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { PostFinished } from "../Post/PostFinished.event.ts";
import { After, Outcome } from "../Post/Target.ts";
import { TargetSettled } from "../Post/TargetSettled.event.ts";

/**
 * A call ended, and how: live, with what the platform returned (its id
 * for the post, its address), unknown, or refused. `after` is what the
 * target does next, decided here so a run that comes back to it reads the
 * same.
 */
export class CallEnded extends Domain.Event("CallEnded", {
  targetId: PostTargetId,
  round: Schema.Int,
  part: Schema.Int,
  attempt: Schema.Int,
  outcome: Outcome,
  after: After,
}) {}

/**
 * Record how a call ended. Sent by the `Send` saga; it reports a fact, so
 * it is never refused, and a call already ended records nothing.
 */
export class EndCall extends Domain.Command(
  "EndCall",
  {
    input: {
      postId: PostId,
      targetId: PostTargetId,
      round: Schema.Int,
      part: Schema.Int,
      attempt: Schema.Int,
      outcome: Outcome,
    },
    events: [CallEnded, TargetSettled, PostFinished],
    reply: { after: After },
  },
  { description: "Records how a call to a platform ended, and what the target does next." },
) {}
