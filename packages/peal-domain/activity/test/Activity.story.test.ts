import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member, staff } from "peal-kernel/Actor";
import { CalendarDay } from "peal-kernel/CalendarDay";
import { CurrentActor } from "peal-kernel/CurrentActor.context";
import { MissingPermission } from "peal-kernel/MissingPermission.rejection";
import { StaffOnly } from "peal-kernel/StaffOnly.rejection";
import { UserId } from "peal-kernel/User.id";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Layer from "effect/Layer";
import { Activity, ActivityHandlers } from "../src/Activity.model.ts";
import { ClearRequestLimit, RequestLimitCleared } from "../src/Limit/ClearRequestLimit.command.ts";
import { RequestLimit } from "../src/Limit/RequestLimit.view.ts";
import { RequestLimitSet, SetRequestLimit } from "../src/Limit/SetRequestLimit.command.ts";
import { WorkspaceRequestLimit } from "../src/Limit/WorkspaceRequestLimit.aggregate.ts";
import { ActivityDay } from "../src/Log/ActivityDay.aggregate.ts";
import { activityDayId } from "../src/Log/ActivityDay.id.ts";
import { MemoryActivityIndex } from "../src/Log/ActivityIndex.ts";
import { ActivityList, InvalidCursor } from "../src/Log/ActivityList.query.ts";
import { ExpireActivityDay } from "../src/Log/ExpireActivityDay.command.ts";
import { ActivityRecorded, RecordActivity } from "../src/Log/RecordActivity.command.ts";

// Synthetic ids only.
const ws = WorkspaceId.make("ws-1");
const other = WorkspaceId.make("ws-2");
const owner = UserId.make("user-owner");
const day = CalendarDay.make("2026-11-20");
const book = ActivityDay.ref(activityDayId(ws, day));

const story = Story.make(Activity, { layer: ActivityHandlers.pipe(Layer.provide(MemoryActivityIndex)) });

const entry = (operation: string, requestId: string) => ({
  operation,
  status: 200,
  errorCode: null,
  actor: { _tag: "user" as const, userId: owner },
  via: "session" as const,
  application: null,
  impersonated: false,
  objectIds: {},
  requestId,
});
const record = (operation: string, requestId: string, at = day) =>
  new RecordActivity({ workspaceId: ws, day: at, ...entry(operation, requestId) });
const recorded = (operation: string, requestId: string, entriesAfter: number) =>
  new ActivityRecorded({ ...entry(operation, requestId), entriesAfter });

// Each day's first entry arms its deadline, which a story sees as nothing
// until the clock reaches it.
describe("the log", () => {
  it.effect("a request is kept on its day's book, and its owner lists it newest first", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.when(record("links.setDefault", "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded("links.setDefault", "req-1", 1)),
      Story.clock("2026-11-20T10:00:00Z"),
      Story.when(record("links.list", "req-2"), { commandId: "req-2" }),
      Story.then(book, recorded("links.list", "req-2", 2)),
      Story.provide(CurrentActor, member(ws, ["activity:read"], owner)),
      Story.query(ActivityList, {}, [{ operation: "links.list" }, { operation: "links.setDefault", status: 200 }]),
      Story.query(ActivityList, { operation: "links.setDefault" }, [{ requestId: "req-1" }]),
      Story.query(ActivityList, { actor: owner }, (page) => assert.strictEqual(page.entries.length, 2)),
      Story.query(ActivityList, {}, [{ operation: "links.list" }], { take: 1 }),
    ),
  );

  it.effect("a retried request, under the same command id, is kept once", () =>
    story(
      Story.when(record("links.setDefault", "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded("links.setDefault", "req-1", 1)),
      Story.when(record("links.setDefault", "req-1"), { commandId: "req-1" }),
      Story.then(book),
    ),
  );

  it.effect("only a member with activity:read reads it, and only their own workspace's", () =>
    story(
      Story.when(record("links.setDefault", "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded("links.setDefault", "req-1", 1)),
      Story.provide(CurrentActor, member(ws, ["post:read", "organization:update"])),
      Story.query(ActivityList, {}),
      Story.rejected(new MissingPermission({ permission: "activity:read" })),
      Story.provide(CurrentActor, staff("staff-7")),
      Story.query(ActivityList, {}),
      Story.rejected(new MissingPermission({ permission: "activity:read" })),
      Story.provide(CurrentActor, member(other, ["activity:read"])),
      Story.query(ActivityList, {}, []),
      Story.query(ActivityList, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(new InvalidCursor()),
    ),
  );
});

describe("retention", () => {
  it.effect("a day's book goes 91 days after the day, with its entries, and the other days stay", () =>
    story(
      Story.clock("2026-11-20T09:00:00Z"),
      Story.when(record("links.setDefault", "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded("links.setDefault", "req-1", 1)),
      Story.clock("2026-11-21T09:00:00Z"),
      Story.when(record("links.list", "req-2", CalendarDay.make("2026-11-21")), { commandId: "req-2" }),
      Story.then(
        ActivityDay.ref(activityDayId(ws, CalendarDay.make("2026-11-21"))),
        recorded("links.list", "req-2", 1),
      ),
      Story.provide(CurrentActor, member(ws, ["activity:read"])),
      // A day before the deadline, nothing has happened.
      Story.clock("2027-02-18T23:59:00Z"),
      Story.then(book),
      Story.query(ActivityList, {}, (page) => assert.strictEqual(page.entries.length, 2)),
      // At it, the deadline fires and the book is removed: its events, the
      // expiry among them, its state and its row. Nothing is left to see.
      Story.clock("2027-02-19T00:00:00Z"),
      Story.then(book),
      Story.state(book, { entries: 0, expired: false }),
      Story.query(ActivityList, {}, [{ requestId: "req-2" }]),
    ),
  );

  it.effect("an expired book is removed whole, as soon as it expires", () =>
    story(
      Story.when(record("links.setDefault", "req-1"), { commandId: "req-1" }),
      Story.then(book, recorded("links.setDefault", "req-1", 1)),
      Story.when(new ExpireActivityDay({ workspaceId: ws, day })),
      Story.then(book),
      Story.state(book, { entries: 0, expired: false }),
    ),
  );
});

describe("a workspace's own request limit", () => {
  const limit = WorkspaceRequestLimit.ref(ws);

  it.effect("staff set it, set it again to nothing new, and clear it", () =>
    story(
      Story.provide(CurrentActor, staff("staff-7")),
      Story.when(new SetRequestLimit({ workspaceId: ws, requestsPerMinute: 1200 })),
      Story.then(limit, new RequestLimitSet({ requestsPerMinute: 1200, by: "staff-7" })),
      Story.view(RequestLimit, limit, { requestsPerMinute: 1200 }),
      Story.when(new SetRequestLimit({ workspaceId: ws, requestsPerMinute: 1200 })),
      Story.then(limit),
      Story.when(new ClearRequestLimit({ workspaceId: ws })),
      Story.then(limit, new RequestLimitCleared({ by: "staff-7" })),
      Story.view(RequestLimit, limit, { requestsPerMinute: null }),
      Story.when(new ClearRequestLimit({ workspaceId: ws })),
      Story.then(limit),
    ),
  );

  it.effect("a member, even an owner, is refused", () =>
    story(
      Story.provide(CurrentActor, member(ws, ["organization:update", "activity:read"])),
      Story.when(new SetRequestLimit({ workspaceId: ws, requestsPerMinute: 1200 })),
      Story.rejected(new StaffOnly()),
    ),
  );

  it("a limit outside 1 to 10,000 is not a command", () => {
    let refused = 0;
    for (const requestsPerMinute of [0, 10_001, 1.5]) {
      try {
        new SetRequestLimit({ workspaceId: ws, requestsPerMinute });
      } catch {
        refused += 1;
      }
    }
    assert.strictEqual(refused, 3);
  });
});
