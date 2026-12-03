import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

/**
 * The analytics model, as follow-ups need it: how many likes a post had on
 * its social account, as analytics last counted them. Never a platform call: a
 * rule never makes a read happen, a paid one least of all. `NotCounted`
 * when analytics has no count for it (yet). The server implements it with
 * analytics' internal Api. It only reads, so it is safe to ask twice.
 */
export class Likes extends Domain.ExternalSystem(
  "Likes",
  {
    count: {
      args: { socialAccountId: SocialAccountId, platformPostId: Schema.String },
      success: Schema.Union([
        Schema.TaggedStruct("Counted", {
          likes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        }),
        Schema.TaggedStruct("NotCounted", {}),
      ]),
    },
  },
  {
    description: "How many likes a post had on its social account, as analytics last counted them.",
  },
) {}
