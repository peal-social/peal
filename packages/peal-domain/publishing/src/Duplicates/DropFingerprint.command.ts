import * as Domain from "@alchemy.run/domain";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";

/** The post no longer goes out on the account: it counts for no duplicate. */
export class FingerprintDropped extends Domain.Event("FingerprintDropped", { postId: PostId }) {}

/**
 * Forget a post that no longer goes out (taken back to draft, rejected,
 * cancelled). Sent by the `Release` policy; never refused, and a post the
 * account does not hold records nothing.
 */
export class DropFingerprint extends Domain.Command(
  "DropFingerprint",
  { input: { accountId: ChannelId, postId: PostId }, events: [FingerprintDropped] },
  { description: "Forgets a post that no longer goes out on the account." },
) {}
