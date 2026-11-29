import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { member, staff, system } from "../src/Actor.ts";
import { CalendarDay, calendarDayOf, instantOf } from "../src/CalendarDay.ts";
import { CurrentActor } from "../src/CurrentActor.context.ts";
import { MissingPermission } from "../src/MissingPermission.rejection.ts";
import { memberWith, staffOnly } from "../src/Permission.ts";
import { StaffOnly } from "../src/StaffOnly.rejection.ts";
import { WorkspaceId } from "../src/Workspace.id.ts";

const ws = WorkspaceId.make("ws-1");

describe("memberWith", () => {
  it.effect("lets a member of the workspace whose role holds the permission through", () =>
    Effect.gen(function* () {
      const actor = yield* memberWith("analytics:read", ws).pipe(
        Effect.provideService(CurrentActor, member("ws-1", ["analytics:read"])),
      );
      assert.strictEqual(actor.workspaceId, ws);
    }),
  );

  it.effect("refuses a member without it, a member of another workspace, staff and the system", () =>
    Effect.gen(function* () {
      for (const actor of [member("ws-1", ["post:read"]), member("ws-2", ["analytics:read"]), staff("staff-1"), system("publishing")]) {
        const refused = yield* memberWith("analytics:read", ws).pipe(Effect.provideService(CurrentActor, actor), Effect.flip);
        assert.deepStrictEqual(refused, new MissingPermission({ permission: "analytics:read" }));
      }
    }),
  );
});

describe("staffOnly", () => {
  it.effect("lets staff through and refuses a member", () =>
    Effect.gen(function* () {
      const actor = yield* staffOnly().pipe(Effect.provideService(CurrentActor, staff("staff-1")));
      assert.deepStrictEqual(actor, staff("staff-1"));
      const refused = yield* staffOnly().pipe(
        Effect.provideService(CurrentActor, member("ws-1", ["organization:update"])),
        Effect.flip,
      );
      assert.deepStrictEqual(refused, new StaffOnly());
    }),
  );
});

describe("CalendarDay", () => {
  it("is the UTC day an instant falls in, and back to its first instant", () => {
    const day = calendarDayOf(DateTime.makeUnsafe("2026-11-20T23:59:59.999Z"));
    assert.strictEqual(day, CalendarDay.make("2026-11-20"));
    assert.strictEqual(DateTime.formatIso(instantOf(day)), "2026-11-20T00:00:00.000Z");
  });
});
