import * as Domain from "@alchemy.run/domain";
import { FollowUpId } from "./FollowUp.id.ts";
import { SocialAccountDay } from "./SocialAccountDay.aggregate.ts";

/**
 * Removes a deleted workspace's follow-up from a social account's day: the
 * account may be another workspace's too, whose follow-ups stay counted.
 */
export class ForgetFollowUpCount extends Domain.Rewrite(
  "ForgetFollowUpCount",
  {
    of: SocialAccountDay,
    input: { followUpId: FollowUpId },
    events: {
      FollowUpCounted: (event, { followUpId }) => (event.followUpId === followUpId ? null : event),
    },
  },
  {
    description:
      "Removes a deleted workspace's follow-up from a social account's day of follow-ups.",
  },
) {}
