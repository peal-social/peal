import * as Domain from "@alchemy.run/domain";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { InvalidRange, maxRangeDays } from "../Range.ts";
import { WorkspaceSummary } from "../Snapshots.ts";
import { SocialAccountLedger } from "../SocialAccount/SocialAccountLedger.projection.ts";
import { workspaceRangeHandler } from "./RangeQuery.ts";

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
  workspaceRangeHandler((snapshots, workspaceId, range) => snapshots.summary(workspaceId, range)),
);
