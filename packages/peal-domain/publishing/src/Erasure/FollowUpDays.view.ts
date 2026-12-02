import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { FollowUpArmed } from "../FollowUps/ArmFollowUp.command.ts";
import type { FollowUpDue } from "../FollowUps/CheckFollowUp.command.ts";
import { FollowUp } from "../FollowUps/FollowUp.aggregate.ts";
import { FollowUpId } from "../FollowUps/FollowUp.id.ts";
import type { FollowUpDayTurned } from "../FollowUps/StartFollowUpCall.command.ts";

export const FollowUpDaysState = Schema.Struct({
  socialAccountId: Schema.NullOr(SocialAccountId),
  days: Schema.Array(Schema.String),
});
export type FollowUpDaysState = typeof FollowUpDaysState.Type;

const added = (days: ReadonlyArray<string>, day: string): ReadonlyArray<string> => (days.includes(day) ? days : [...days, day]);

/**
 * Each follow-up's social account and every UTC day it fell due or was
 * made on: the days its call may be counted on. What a workspace's erasure
 * removes it from. Internal.
 */
export class FollowUpDays extends Domain.View(
  "FollowUpDays",
  {
    from: [FollowUp],
    key: FollowUpId,
    keyOf: {
      FollowUpArmed: ({ source }) => FollowUpId.make(source.id),
      FollowUpDue: ({ source }) => FollowUpId.make(source.id),
      FollowUpDayTurned: ({ source }) => FollowUpId.make(source.id),
    },
    state: FollowUpDaysState,
    initial: { socialAccountId: null, days: [] },
    evolve: {
      FollowUpArmed: (s, e: FollowUpArmed) => ({ ...s, socialAccountId: e.socialAccountId }),
      FollowUpDue: (s, e: FollowUpDue) => ({ ...s, days: added(s.days, e.day) }),
      FollowUpDayTurned: (s, e: FollowUpDayTurned) => ({ ...s, days: added(s.days, e.day) }),
    },
  },
  { description: "Each follow-up's social account and the UTC days its call may be counted on." },
) {}
