import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { LogDay } from "./LogDay.aggregate.ts";
import { LogDayExpiry, LogDayExpiryLive } from "./LogDayExpiry.policy.ts";
import { EntryLedger, EntryLedgerLive } from "./EntryLedger.projection.ts";
import { List, ListLive } from "./List.query.ts";
import { LogDayRemoval, LogDayRemovalLive } from "./LogDayRemoval.policy.ts";
import { DropLogDay } from "./DropLogDay.rewrite.ts";

/** Peal's audit logs: each workspace's record of the commands its members sent, kept 90 days. */
export class AuditLogs extends Domain.Model(
  "AuditLogs",
  {
    aggregates: [LogDay],
    policies: [LogDayExpiry, LogDayRemoval],
    projections: [EntryLedger],
    queries: [List],
    rewrites: [DropLogDay],
  },
  { description: "Each workspace's audit logs: who did what, through which surface, and how it ended." },
) {}

/** The policies, the projection and the query. They require the EntryIndex. */
export const AuditLogsHandlers = Layer.mergeAll(LogDayExpiryLive, LogDayRemovalLive, EntryLedgerLive, ListLive);
