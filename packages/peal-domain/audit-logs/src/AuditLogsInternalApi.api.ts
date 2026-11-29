import * as Domain from "@alchemy.run/domain";
import { AuditLogs } from "./AuditLogs.model.ts";

/**
 * What the server itself reaches, in process only: the `Audited` middleware
 * records each command through it. It has no middleware, so it must never be
 * served over the network.
 */
export class AuditLogsInternalApi extends Domain.Api(
  "audit-logs-internal",
  { model: AuditLogs, commands: ["RecordAuditLog"], views: [], streams: [], queries: [] },
  { description: "The audit logs as the server records them, in process." },
) {}
