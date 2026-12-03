import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { DropLogDay } from "./DropLogDay.rewrite.ts";
import { EntryLedger, EntryLedgerLive } from "./EntryLedger.projection.ts";
import { List, ListLive } from "./List.query.ts";
import { LogDay } from "./LogDay.aggregate.ts";
import { LogDayExpiry, LogDayExpiryLive } from "./LogDayExpiry.policy.ts";
import { LogDayRemoval, LogDayRemovalLive } from "./LogDayRemoval.policy.ts";
import { BanHold } from "./Staff/BanHold.aggregate.ts";
import { BanHolding, BanHoldingLive } from "./Staff/BanHolding.policy.ts";
import { BanRelease, BanReleaseLive } from "./Staff/BanRelease.policy.ts";
import { DropStaffDay } from "./Staff/DropStaffDay.rewrite.ts";
import { StaffDay } from "./Staff/StaffDay.aggregate.ts";
import { StaffDayExpiry, StaffDayExpiryLive } from "./Staff/StaffDayExpiry.policy.ts";
import { StaffDayRemoval, StaffDayRemovalLive } from "./Staff/StaffDayRemoval.policy.ts";
import { StaffEntries, StaffEntriesLive } from "./Staff/StaffEntries.query.ts";
import { StaffLedger, StaffLedgerLive } from "./Staff/StaffLedger.projection.ts";

/**
 * Peal's audit logs: each workspace's record of the commands its members
 * sent, kept 90 days, and the staff's own, kept a year (bans five).
 */
export class AuditLogs extends Domain.Model(
  "AuditLogs",
  {
    aggregates: [LogDay, StaffDay, BanHold],
    policies: [
      LogDayExpiry,
      LogDayRemoval,
      StaffDayExpiry,
      StaffDayRemoval,
      BanHolding,
      BanRelease,
    ],
    projections: [EntryLedger, StaffLedger],
    queries: [List, StaffEntries],
    rewrites: [DropLogDay, DropStaffDay],
  },
  {
    description:
      "Each workspace's audit logs, and the staff's: who did what, through which surface, and how it ended.",
  },
) {}

/** The policies, the projections and the queries. They require the EntryIndex and the StaffIndex. */
export const AuditLogsHandlers = Layer.mergeAll(
  LogDayExpiryLive,
  LogDayRemovalLive,
  EntryLedgerLive,
  ListLive,
  StaffDayExpiryLive,
  StaffDayRemovalLive,
  BanHoldingLive,
  BanReleaseLive,
  StaffLedgerLive,
  StaffEntriesLive,
);
