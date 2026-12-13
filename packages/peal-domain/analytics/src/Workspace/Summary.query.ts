import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAnalytics } from "../Permissions.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { checkRange, InvalidRange, maxRangeDays } from "../Range.ts";
import { Snapshots, WorkspaceSummary } from "../Snapshots.ts";
import { SocialAccountLedger } from "../SocialAccount/SocialAccountLedger.projection.ts";

/** The caller's workspace over a range of days: each social account still in it, and the whole. */
export class Summary extends Domain.Query(
  "Summary",
  {
    input: { from: CalendarDay, to: CalendarDay },
    success: WorkspaceSummary,
    waitsFor: [PostLedger, SocialAccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `The caller's workspace from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}): for each social account still connected, its followers and the posts published in the range with the sum of their latest metrics, then the same for the whole workspace. A sum no post gives is null, never zero. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read reads their own workspace's summary, and no other's. */
export const SummaryLive = Summary.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (range) {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      return yield* snapshots.summary(actor.workspaceId, { from: range.from, to: range.to });
    });
  }),
);
