import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readAnalytics } from "../Permissions.ts";
import { checkRange, InvalidRange, maxRangeDays } from "../Range.ts";
import { SocialAccountHistory, Snapshots } from "../Snapshots.ts";
import { SocialAccountLedger } from "./SocialAccountLedger.projection.ts";

/** The workspace tracks no such social account, or it left. */
export class SocialAccountNotFound extends Domain.Rejection(
  "SocialAccountNotFound",
  { socialAccountId: SocialAccountId },
  { httpApiStatus: 404, description: "The workspace tracks no such social account." },
) {}

/** One social account's metrics over a range of UTC days. */
export class SocialAccountSnapshots extends Domain.Query(
  "SocialAccountSnapshots",
  {
    input: { socialAccountId: SocialAccountId, from: CalendarDay, to: CalendarDay },
    success: SocialAccountHistory,
    waitsFor: [SocialAccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, SocialAccountNotFound, InvalidRange],
  },
  {
    description: `One social account of the workspace: its followers, following and posts as last refreshed, and its days from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}) with the views and reach its platform counted. Null where the platform gives none. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read reads their own workspace's social accounts; any other is not found. */
export const SocialAccountSnapshotsLive = SocialAccountSnapshots.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ socialAccountId, from, to }) {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange({ from, to });
      if (invalid !== undefined) return yield* invalid;
      const found = yield* snapshots.socialAccount(actor.workspaceId, socialAccountId, {
        from,
        to,
      });
      if (Option.isNone(found)) return yield* SocialAccountNotFound.make({ socialAccountId });

      return found.value;
    });
  }),
);
