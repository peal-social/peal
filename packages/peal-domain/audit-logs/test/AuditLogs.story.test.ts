import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member, staff } from "peal-domain-shared/Actor";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Layer from "effect/Layer";
import { AuditLogDay } from "../src/AuditLogDay.aggregate.ts";
import { auditLogDayId } from "../src/AuditLogDay.id.ts";
import { MemoryAuditLogIndex } from "../src/AuditLogIndex.ts";
import { AuditLogList, InvalidCursor } from "../src/AuditLogList.query.ts";
import { AuditLogs, AuditLogsHandlers } from "../src/AuditLogs.model.ts";
import { ExpireAuditLogDay } from "../src/ExpireAuditLogDay.command.ts";
import { AuditLogRecorded, RecordAuditLog } from "../src/RecordAuditLog.command.ts";

// Synthetic ids only.
const ws = WorkspaceId.make("ws-1");
const other = WorkspaceId.make("ws-2");
const owner = UserId.make("user-owner");
const day = CalendarDay.make("2026-11-20");
const book = AuditLogDay.ref(auditLogDayId(ws, day));

const story = Story.make(AuditLogs, { layer: AuditLogsHandlers.pipe(Layer.provide(MemoryAuditLogIndex)) });

const log = (operation: string, requestId: string, outcome = "succeeded") => ({
  operation,
  outcome,
  surface: "api" as const,
  actor: { _tag: "user" as const, userId: owner },
  objectIds: {},
  requestId,
});
const record = (operation: string, requestId: string, at = day, outcome = "succeeded") =>
  new RecordAuditLog({ workspaceId: ws, day: at, ...log(operation, requestId, outcome) });
const recorded = (operation: string, requestId: string, logsAfter: number, outcome = "succeeded") =>
  new AuditLogRecorded({ ...log(operation, requestId, outcome), logsAfter });

const choose = "shortlinks.ChooseShortLinkDefault";

// Each day's first audit log arms its deadline, which a story sees as
// nothing until the clock reaches it.
describe("the audit logs", () => {
  it.effect("a command is kept on its day's book, and its owner lists them newest first", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.when(record(choose, "req-1", day, "MissingPermission"), { commandId: "req-1" }),
      Story.then(book, recorded(choose, "req-1", 1, "MissingPermission")),
      Story.clock("2026-11-20T10:00:00Z"),
      Story.when(record(choose, "req-2"), { commandId: "req-2" }),
      Story.then(book, recorded(choose, "req-2", 2)),
      Story.provide(CurrentActor, member(ws, ["audit-logs:read"], owner)),
      Story.query(AuditLogList, {}, [
        { requestId: "req-2", outcome: "succeeded", surface: "api" },
        { requestId: "req-1", outcome: "MissingPermission" },
      ]),
      Story.query(AuditLogList, { operation: choose }, (page) => assert.strictEqual(page.entries.length, 2)),
      Story.query(AuditLogList, { actor: owner }, (page) => assert.strictEqual(page.entries.length, 2)),
      Story.query(AuditLogList, {}, [{ requestId: "req-2" }], { take: 1 }),
    ),
  );

  it.effect("a retried request, under the same command id, is kept once", () =>
    story(
      Story.when(record(choose, "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded(choose, "req-1", 1)),
      Story.when(record(choose, "req-1"), { commandId: "req-1" }),
      Story.then(book),
    ),
  );

  it.effect("only a member with audit-logs:read reads them, and only their own workspace's", () =>
    story(
      Story.when(record(choose, "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded(choose, "req-1", 1)),
      Story.provide(CurrentActor, member(ws, ["post:read", "organization:update"])),
      Story.query(AuditLogList, {}),
      Story.rejected(new MissingPermission({ permission: "audit-logs:read" })),
      Story.provide(CurrentActor, staff("staff-7")),
      Story.query(AuditLogList, {}),
      Story.rejected(new MissingPermission({ permission: "audit-logs:read" })),
      Story.provide(CurrentActor, member(other, ["audit-logs:read"])),
      Story.query(AuditLogList, {}, []),
      Story.query(AuditLogList, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(new InvalidCursor()),
    ),
  );
});

describe("retention", () => {
  it.effect("a day's book goes 91 days after the day, with its audit logs, and the other days stay", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.when(record(choose, "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded(choose, "req-1", 1)),
      Story.clock("2026-11-21T09:00:00Z"),
      Story.when(record(choose, "req-2", CalendarDay.make("2026-11-21")), { commandId: "req-2" }),
      Story.then(AuditLogDay.ref(auditLogDayId(ws, CalendarDay.make("2026-11-21"))), recorded(choose, "req-2", 1)),
      Story.provide(CurrentActor, member(ws, ["audit-logs:read"])),
      // A day before the deadline, nothing has happened.
      Story.clock("2027-02-18T23:59:00Z"),
      Story.then(book),
      Story.query(AuditLogList, {}, (page) => assert.strictEqual(page.entries.length, 2)),
      // At it, the deadline fires and the book is removed: its events, the
      // expiry among them, its state and its row. Nothing is left to see.
      Story.clock("2027-02-19T00:00:00Z"),
      Story.then(book),
      Story.state(book, { logs: 0, expired: false }),
      Story.query(AuditLogList, {}, [{ requestId: "req-2" }]),
    ),
  );

  it.effect("an expired book is removed whole, as soon as it expires", () =>
    story(
      Story.when(record(choose, "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded(choose, "req-1", 1)),
      Story.when(new ExpireAuditLogDay({ workspaceId: ws, day })),
      Story.then(book),
      Story.state(book, { logs: 0, expired: false }),
    ),
  );
});
