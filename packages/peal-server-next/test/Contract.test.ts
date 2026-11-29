import { describe, expect, it } from "@effect/vitest";
import * as AuditLogs from "peal-contract-next/AuditLogsGroup";
import * as ShortLinks from "peal-contract-next/ShortLinksGroup";
import { AuditLogActor, Surface } from "peal-domain-audit-logs/AuditLog";
import * as AuditLogList from "peal-domain-audit-logs/AuditLogList.query";
import { auditLogRetentionDays } from "peal-domain-audit-logs/AuditLogRetention";
import { UserId } from "peal-domain-shared/User.id";
import * as ClickRange from "peal-domain-shortlinks/Clicks/ClickRange";
import * as ShortLinkReport from "peal-domain-shortlinks/Clicks/ShortLinkReport.query";
import * as Schema from "effect/Schema";

// peal-contract-next depends on no model, so what it promises repeats what
// the models do. Each value here is declared in both: this file is where the
// two must agree, and the list of what the public API repeats of the domain.
describe("the contract keeps the models' promises", () => {
  it("the short links' limits", () => {
    expect({
      defaultShortLinkPageSize: ShortLinks.defaultShortLinkPageSize,
      maxShortLinkPageSize: ShortLinks.maxShortLinkPageSize,
      defaultClickRangeDays: ShortLinks.defaultClickRangeDays,
      maxClickRangeDays: ShortLinks.maxClickRangeDays,
    }).toStrictEqual({
      defaultShortLinkPageSize: ShortLinkReport.defaultReportPageSize,
      maxShortLinkPageSize: ShortLinkReport.maxReportPageSize,
      defaultClickRangeDays: ClickRange.defaultClickRangeDays,
      maxClickRangeDays: ClickRange.maxClickRangeDays,
    });
  });

  it("the audit logs' limits and retention", () => {
    expect({
      defaultAuditLogPageSize: AuditLogs.defaultAuditLogPageSize,
      maxAuditLogPageSize: AuditLogs.maxAuditLogPageSize,
      auditLogRetentionDays: AuditLogs.auditLogRetentionDays,
      maxActorFilterLength: AuditLogs.maxActorFilterLength,
      maxOperationFilterLength: AuditLogs.maxOperationFilterLength,
    }).toStrictEqual({
      defaultAuditLogPageSize: AuditLogList.defaultAuditLogPageSize,
      maxAuditLogPageSize: AuditLogList.maxAuditLogPageSize,
      auditLogRetentionDays,
      maxActorFilterLength: AuditLogList.maxActorFilterLength,
      maxOperationFilterLength: AuditLogList.maxOperationFilterLength,
    });
  });

  it("an audit log's surfaces", () => {
    expect(AuditLogs.AuditLogSurfaceSchema.literals).toStrictEqual(Surface.literals);
  });

  it("an audit log's actors: each the model records is one the contract answers", () => {
    const actors: ReadonlyArray<AuditLogActor> = [
      { _tag: "user", userId: UserId.make("user-synthetic-1") },
      { _tag: "user", userId: null },
      { _tag: "apiKey", apiKeyId: "key-synthetic-1" },
    ];
    for (const actor of actors) {
      const encoded = Schema.encodeSync(AuditLogActor)(actor);
      expect(Schema.decodeUnknownSync(AuditLogs.AuditLogActorSchema)(encoded)).toStrictEqual(encoded);
    }
  });
});
