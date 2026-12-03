import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { type Actor, member, person, staff, system } from "../src/Actor.ts";
import { CalendarDay, calendarDayOf, instantOf } from "../src/CalendarDay.ts";
import { isInPerson } from "../src/Credential.ts";
import { CurrentActor } from "../src/CurrentActor.context.ts";
import { joinGrants, notHeld } from "../src/Grants.ts";
import { MissingPermission } from "../src/MissingPermission.rejection.ts";
import { NotSignedIn } from "../src/NotSignedIn.rejection.ts";
import { memberInPerson, memberWith, signedIn, staffOnly } from "../src/Permission.ts";
import { PersonRequired } from "../src/PersonRequired.rejection.ts";
import { StaffOnly } from "../src/StaffOnly.rejection.ts";
import { UserId } from "../src/User.id.ts";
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

  it.effect(
    "refuses a member without it, a member of another workspace, staff and the system",
    () =>
      Effect.gen(function* () {
        for (const actor of [
          member("ws-1", ["post:read"]),
          member("ws-2", ["analytics:read"]),
          staff("staff-1"),
          system("publishing"),
        ]) {
          const refused = yield* memberWith("analytics:read", ws).pipe(
            Effect.provideService(CurrentActor, actor),
            Effect.flip,
          );
          assert.deepStrictEqual(refused, MissingPermission.make({ permission: "analytics:read" }));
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
      assert.deepStrictEqual(refused, StaffOnly.make());
    }),
  );
});

describe("memberInPerson", () => {
  const inSession = member("ws-1", ["organization:secure"], "user-1", {
    _tag: "Session",
    secondFactor: true,
  });

  it.effect("lets the person in their own session through", () =>
    Effect.gen(function* () {
      const actor = yield* memberInPerson("organization:secure", ws).pipe(
        Effect.provideService(CurrentActor, inSession),
      );
      assert.strictEqual(actor.userId, "user-1");
    }),
  );

  it.effect(
    "refuses an API key, an application, staff acting as the person, and an actor made in process",
    () =>
      Effect.gen(function* () {
        const vias = [
          { _tag: "ApiKey", keyId: "key-1" },
          { _tag: "OAuth", clientId: "peal-cli" },
          { _tag: "Session", secondFactor: true, impersonatedBy: UserId.make("staff-1") },
          undefined,
        ] as const;
        for (const via of vias) {
          const refused = yield* memberInPerson("organization:secure", ws).pipe(
            Effect.provideService(
              CurrentActor,
              member("ws-1", ["organization:secure"], "user-1", via),
            ),
            Effect.flip,
          );
          assert.deepStrictEqual(refused, PersonRequired.make());
        }
      }),
  );

  it.effect("refuses for the missing permission first", () =>
    Effect.gen(function* () {
      const refused = yield* memberInPerson("organization:secure", ws).pipe(
        Effect.provideService(
          CurrentActor,
          member("ws-1", [], "user-1", { _tag: "Session", secondFactor: true }),
        ),
        Effect.flip,
      );
      assert.deepStrictEqual(
        refused,
        MissingPermission.make({ permission: "organization:secure" }),
      );
    }),
  );
});

describe("signedIn", () => {
  it.effect(
    "answers the person behind a member or someone signed in, and refuses staff and the system",
    () =>
      Effect.gen(function* () {
        const of = (actor: Actor) => signedIn().pipe(Effect.provideService(CurrentActor, actor));
        assert.strictEqual((yield* of(person("user-2"))).userId, "user-2");
        assert.strictEqual((yield* of(member("ws-1", [], "user-3"))).userId, "user-3");
        for (const actor of [staff("staff-1"), system("publishing")]) {
          assert.deepStrictEqual(yield* Effect.flip(of(actor)), NotSignedIn.make());
        }
      }),
  );
});

describe("Grants", () => {
  it("joins every model's grants into one table, each permission once, sorted", () => {
    const table = joinGrants(
      { owner: ["b:read", "a:read"], viewer: ["a:read"] },
      { owner: ["a:read", "c:manage"] },
    );
    assert.deepStrictEqual(table.owner, ["a:read", "b:read", "c:manage"]);
    assert.deepStrictEqual(table.viewer, ["a:read"]);
    assert.deepStrictEqual(table.admin, []);
    assert.deepStrictEqual(notHeld(["a:read", "b:read"], table.viewer), ["b:read"]);
  });

  it("is in person only in a session no staff member acts in", () => {
    assert.isTrue(isInPerson({ _tag: "Session", secondFactor: false }));
    assert.isFalse(
      isInPerson({ _tag: "Session", secondFactor: false, impersonatedBy: UserId.make("staff-1") }),
    );
    assert.isFalse(isInPerson({ _tag: "ApiKey", keyId: "key-1" }));
    assert.isFalse(isInPerson(undefined));
  });
});

describe("CalendarDay", () => {
  it("is the UTC day an instant falls in, and back to its first instant", () => {
    const day = calendarDayOf(DateTime.makeUnsafe("2026-11-20T23:59:59.999Z"));
    assert.strictEqual(day, CalendarDay.make("2026-11-20"));
    assert.strictEqual(DateTime.formatIso(instantOf(day)), "2026-11-20T00:00:00.000Z");
  });
});
