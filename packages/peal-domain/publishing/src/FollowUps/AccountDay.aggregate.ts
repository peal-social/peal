import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { AccountDayId, FollowUpId } from "./FollowUp.id.ts";
import { FollowUpCounted } from "./StartFollowUpCall.command.ts";
import { maxPerAccountDay } from "./Terms.ts";

/**
 * One account's UTC day of follow-ups, every rule together: the id holds
 * the day, so each day starts empty and a past one never changes. Every
 * call a follow-up makes is counted here in the step that starts it.
 */
export class AccountDay extends Domain.Aggregate(
  "AccountDay",
  {
    id: AccountDayId,
    state: Schema.Struct({ counted: Schema.Array(FollowUpId) }),
    initial: { counted: [] },
    events: [FollowUpCounted],
    evolve: {
      FollowUpCounted: (s, e) => (s.counted.includes(e.followUpId) ? s : { counted: [...s.counted, e.followUpId] }),
    },
    invariants: {
      /** An account carries out 10 follow-ups a day at most. */
      TenADayAtMost: (s) => s.counted.length <= maxPerAccountDay,
    },
  },
  { description: "One account's follow-ups of one UTC day, 10 at most." },
) {}

/** Whether the day has room for the follow-up: counted already, or fewer than 10. */
export const hasRoomFor = (counted: ReadonlyArray<FollowUpId>, followUpId: FollowUpId): boolean =>
  counted.includes(followUpId) || counted.length < maxPerAccountDay;
