import * as Domain from "@alchemy.run/domain";
import { AuditLogs } from "./AuditLogs.model.ts";

/** What the server's staff reach: their own audit log, every command they sent and why. */
export class StaffApi extends Domain.Api(
  "audit-logs-staff",
  { model: AuditLogs, commands: [], views: [], streams: [], queries: ["StaffEntries"] },
  {
    description:
      "The staff's audit log: every command the server's staff sent, who sent it, why, and how it ended.",
  },
) {}
