import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { ChangeId } from "./Change.ts";

/**
 * A call changing one part on the platform is about to be made: recorded
 * and committed before it leaves, so a run that finds it without an end
 * knows it may have gone through, and calls again only as a resumption.
 */
export class ChangeCallStarted extends Domain.Event("ChangeCallStarted", {
  targetId: PostTargetId,
  changeId: ChangeId,
  part: Schema.Int,
  attempt: Schema.Int,
}) {}

/**
 * Ask to make one call of a change. Sent by the `ChangeTarget` saga just
 * before it calls the platform. Never refused: a change no longer pending
 * answers `Stop`.
 */
export class StartChangeCall extends Domain.Command(
  "StartChangeCall",
  {
    input: {
      postId: PostId,
      targetId: PostTargetId,
      changeId: ChangeId,
      part: Schema.Int,
      attempt: Schema.Int,
    },
    events: [ChangeCallStarted],
    reply: {
      call: Schema.Union([
        Schema.TaggedStruct("Go", { platformPostId: Schema.String }),
        Schema.TaggedStruct("Stop", {}),
      ]),
    },
  },
  {
    description:
      "Records that a call changing a live part is about to be made, or answers that none must be.",
  },
) {}
