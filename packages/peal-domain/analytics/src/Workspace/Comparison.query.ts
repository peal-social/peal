import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay, instantOf } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readAnalytics } from "../Permissions.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import {
  checkRange,
  InvalidRange,
  maxRangeDays,
  Range,
  type Range as RangeType,
} from "../Range.ts";
import { keptSince } from "../Retention.ts";
import { Snapshots, WorkspaceSummary } from "../Snapshots.ts";
import { SocialAccountLedger } from "../SocialAccount/SocialAccountLedger.projection.ts";

const day = 24 * 60 * 60_000;

/** The range of as many days that ends the day before `range` starts. */
export const previousRange = (range: RangeType): RangeType => {
  const from = DateTime.toEpochMillis(instantOf(range.from));
  const to = DateTime.toEpochMillis(instantOf(range.to));
  const length = to - from + day;
  return {
    from: CalendarDay.make(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(from - length))),
    to: CalendarDay.make(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(from - day))),
  };
};

/** A range's summary beside the one before it. */
export const Compared = Schema.Struct({
  current: WorkspaceSummary,
  previousRange: Range,
  previous: WorkspaceSummary,
  /**
   * Whether every platform of the workspace still keeps all of the range
   * before: where one does not, a change against it is unknown, never a
   * growth from nothing, and clients show none.
   */
  previousKept: Schema.Boolean,
});
export type Compared = typeof Compared.Type;

/** The caller's workspace over a range, beside the range of as many days before it. */
export class Comparison extends Domain.Query(
  "Comparison",
  {
    input: { from: CalendarDay, to: CalendarDay },
    success: Compared,
    waitsFor: [PostLedger, SocialAccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `The caller's workspace from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}) as \`Summary\` gives it, beside the range of as many days just before, and whether every platform of the workspace still keeps that range whole (\`previousKept\`): where one does not, show no change. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read compares their own workspace's ranges, and no other's. */
export const ComparisonLive = Comparison.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (range) {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      const now = yield* DateTime.now;
      const before = previousRange({ from: range.from, to: range.to });
      const current = yield* snapshots.summary(actor.workspaceId, {
        from: range.from,
        to: range.to,
      });
      const previous = yield* snapshots.summary(actor.workspaceId, before);

      const since = instantOf(before.from);
      const previousKept = current.socialAccounts.every((line) =>
        keptSince(line.platform, since, now),
      );
      return { current, previousRange: before, previous, previousKept };
    });
  }),
);
