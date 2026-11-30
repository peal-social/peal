import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";
import { FingerprintKept } from "./FingerprintKept.event.ts";

/**
 * Remember that a post goes out on the account with this digest at `at`.
 * Sent by the `Release` policy for a post scheduled or moved; never
 * refused. Keeping what is kept already records nothing.
 */
export class KeepFingerprint extends Domain.Command(
  "KeepFingerprint",
  {
    input: { accountId: ChannelId, postId: PostId, digest: Schema.String, at: Schema.DateTimeUtc },
    events: [FingerprintKept],
  },
  { description: "Remembers what a post sends to an account and when, for the duplicate refusal." },
) {}
