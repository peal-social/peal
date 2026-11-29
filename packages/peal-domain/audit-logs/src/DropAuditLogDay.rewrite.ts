import * as Domain from "@alchemy.run/domain";
import { AuditLogDay } from "./AuditLogDay.aggregate.ts";

/** Removes a day's book whose retention has ended, and everything built from it. */
export class DropAuditLogDay extends Domain.Rewrite(
  "DropAuditLogDay",
  { of: AuditLogDay, delete: true },
  { description: "Removes a day's audit log book once its retention has ended." },
) {}
