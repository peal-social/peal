import * as Domain from "@alchemy.run/domain";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";

/** A post's retention ended: it and its snapshots go (`PostRemoval`). */
export class PostExpired extends Domain.Event("PostExpired", {}) {}

/**
 * The deadline of a post's retention, scheduled when it is tracked under
 * `expire:<targetId>`: two years after it went live, less where its
 * platform's terms say so. Records nothing for a post that is gone.
 */
export class ExpirePost extends Domain.Command(
  "ExpirePost",
  {
    input: { targetId: PostTargetId },
    events: [PostExpired],
  },
  { description: "A post's retention ended." },
) {}
