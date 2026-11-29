import * as Domain from "@alchemy.run/domain";
import { AuditLogs } from "./AuditLogs.model.ts";

/** What a workspace's owners reach: its audit logs. */
export class AuditLogsApi extends Domain.Api(
  "audit-logs",
  { model: AuditLogs, commands: [], views: [], streams: [], queries: ["AuditLogList"] },
  {
    description:
      "A workspace's audit logs: every command its members sent, who sent it, through which surface and how it ended, kept 90 days.",
  },
) {}
