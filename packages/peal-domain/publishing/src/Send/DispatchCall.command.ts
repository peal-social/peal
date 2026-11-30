import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/**
 * A started call took its social account's turn, and its request is
 * about to leave: recorded and committed inside the turn, just before the
 * request. A call started and never dispatched sent nothing; one
 * dispatched and never ended may have gone out.
 */
export class CallDispatched extends Domain.Event("CallDispatched", {
  targetId: PostTargetId,
  round: Schema.Int,
  part: Schema.Int,
  attempt: Schema.Int,
}) {}

/**
 * Ask whether a started call's request may leave now. The gate sends it
 * once it holds the social account's turn, before it sends anything:
 * `go` only for a call started, not ended, never dispatched, on a target
 * still sending and not asked to cancel. Never refused: anything else
 * answers `go: false`, and the gate then sends nothing.
 */
export class DispatchCall extends Domain.Command(
  "DispatchCall",
  {
    input: {
      postId: PostId,
      targetId: PostTargetId,
      round: Schema.Int,
      part: Schema.Int,
      attempt: Schema.Int,
    },
    events: [CallDispatched],
    reply: { go: Schema.Boolean },
  },
  { description: "Records that a started call's request leaves now, or answers that it must not." },
) {}
