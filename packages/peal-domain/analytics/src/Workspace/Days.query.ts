import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAnalytics } from "../Permissions.ts";
import { checkRange, InvalidRange, maxRangeDays } from "../Range.ts";
import { Snapshots, SocialAccountDayRow } from "../Snapshots.ts";
import { SocialAccountLedger } from "../SocialAccount/SocialAccountLedger.projection.ts";

/** Every day of a workspace's social accounts over a range: what an export of accounts writes a line each. */
export class Days extends Domain.Query(
  "Days",
  {
    input: { from: CalendarDay, to: CalendarDay },
    success: Schema.Struct({ days: Schema.Array(SocialAccountDayRow) }),
    waitsFor: [SocialAccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `Each day from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}) of every social account still connected to the caller's workspace, by account then day: its followers, following and posts as read that day, and the views and reach its platform counted for it. Null where nothing told it. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read reads their own workspace's days, and no other's. */
export const DaysLive = Days.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (range) {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;

      return { days: yield* snapshots.days(actor.workspaceId, { from: range.from, to: range.to }) };
    });
  }),
);
