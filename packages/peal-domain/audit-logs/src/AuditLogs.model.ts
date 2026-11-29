import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { AuditLogDay } from "./AuditLogDay.aggregate.ts";
import { AuditLogExpiry, AuditLogExpiryLive } from "./AuditLogExpiry.policy.ts";
import { AuditLogLedger, AuditLogLedgerLive } from "./AuditLogLedger.projection.ts";
import { AuditLogList, AuditLogListLive } from "./AuditLogList.query.ts";
import { AuditLogRemoval, AuditLogRemovalLive } from "./AuditLogRemoval.policy.ts";
import { DropAuditLogDay } from "./DropAuditLogDay.rewrite.ts";

/** Peal's audit logs: each workspace's record of the commands its members sent, kept 90 days. */
export class AuditLogs extends Domain.Model(
  "AuditLogs",
  {
    aggregates: [AuditLogDay],
    policies: [AuditLogExpiry, AuditLogRemoval],
    projections: [AuditLogLedger],
    queries: [AuditLogList],
    rewrites: [DropAuditLogDay],
  },
  { description: "Each workspace's audit logs: who did what, through which surface, and how it ended." },
) {}

/** The policies, the projection and the query. They require the AuditLogIndex. */
export const AuditLogsHandlers = Layer.mergeAll(AuditLogExpiryLive, AuditLogRemovalLive, AuditLogLedgerLive, AuditLogListLive);
