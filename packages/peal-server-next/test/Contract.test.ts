import { describe, expect, it } from "@effect/vitest";
import * as AuditLogs from "peal-contract-next/AuditLogsGroup";
import * as ShortLinks from "peal-contract-next/ShortLinksGroup";
import { EntryActor, Surface } from "peal-domain-audit-logs/Entry";
import * as AuditLogList from "peal-domain-audit-logs/List.query";
import { retentionDays } from "peal-domain-audit-logs/Retention";
import { UserId } from "peal-domain-shared/User.id";
import * as ClickRange from "peal-domain-short-links/Clicks/ClickRange";
import * as ShortLinkList from "peal-domain-short-links/Clicks/List.query";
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
      defaultShortLinkPageSize: ShortLinkList.defaultPageSize,
      maxShortLinkPageSize: ShortLinkList.maxPageSize,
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
      maxActionFilterLength: AuditLogs.maxActionFilterLength,
    }).toStrictEqual({
      defaultAuditLogPageSize: AuditLogList.defaultPageSize,
      maxAuditLogPageSize: AuditLogList.maxPageSize,
      auditLogRetentionDays: retentionDays,
      maxActorFilterLength: AuditLogList.maxActorFilterLength,
      maxActionFilterLength: AuditLogList.maxActionFilterLength,
    });
  });

  it("an audit log's surfaces", () => {
    expect(AuditLogs.AuditLogSurfaceSchema.literals).toStrictEqual(Surface.literals);
  });

  it("an audit log's actors: each the model records is one the contract answers", () => {
    const actors: ReadonlyArray<EntryActor> = [
      { type: "user", id: UserId.make("user-synthetic-1") },
      { type: "apiKey", id: "key-synthetic-1" },
    ];
    for (const actor of actors) {
      const encoded = Schema.encodeSync(EntryActor)(actor);
      expect(Schema.decodeUnknownSync(AuditLogs.AuditLogActorSchema)(encoded)).toStrictEqual(encoded);
    }
  });
});
