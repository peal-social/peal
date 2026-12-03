import * as Domain from "@alchemy.run/domain";
import { AuditLogs } from "./AuditLogs.model.ts";

/**
 * What the server itself reaches, in process only: the `Audited` middleware
 * records each command through it, a member's and a staff member's. It has no middleware, so it must never be
 * served over the network.
 */
export class InternalApi extends Domain.Api(
  "audit-logs-internal",
  {
    model: AuditLogs,
    commands: ["RecordEntry", "RecordStaffEntry"],
    views: [],
    streams: [],
    queries: [],
  },
  { description: "The audit logs as the server records them, in process." },
) {}
