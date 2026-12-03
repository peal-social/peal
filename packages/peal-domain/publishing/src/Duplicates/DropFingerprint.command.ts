import * as Domain from "@alchemy.run/domain";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/** The post no longer goes out on the account: it counts for no duplicate. */
export class FingerprintDropped extends Domain.Event("FingerprintDropped", { postId: PostId }) {}

/**
 * Forget a post that no longer goes out (taken back to draft, rejected,
 * cancelled). Sent by the `Release` policy; never refused, and a post the
 * social account does not hold records nothing.
 */
export class DropFingerprint extends Domain.Command(
  "DropFingerprint",
  { input: { socialAccountId: SocialAccountId, postId: PostId }, events: [FingerprintDropped] },
  { description: "Forgets a post that no longer goes out on the social account." },
) {}
