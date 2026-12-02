import * as Domain from "@alchemy.run/domain";
import { PostId } from "peal-domain-shared/Post.id";
import { Fingerprints } from "./Fingerprints.aggregate.ts";

/**
 * Removes what a deleted workspace's post sent from its social account's
 * fingerprints: the account may be another workspace's too, whose posts
 * keep theirs.
 */
export class ForgetFingerprints extends Domain.Rewrite(
  "ForgetFingerprints",
  {
    of: Fingerprints,
    input: { postId: PostId },
    events: {
      FingerprintKept: (event, { postId }) => (event.postId === postId ? null : event),
      FingerprintDropped: (event, { postId }) => (event.postId === postId ? null : event),
    },
  },
  { description: "Removes a deleted workspace's post from its social account's fingerprints." },
) {}
