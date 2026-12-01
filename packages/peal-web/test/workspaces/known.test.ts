import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { DateTime, Option } from "effect";

import { acceptanceOf } from "#components/accept-invitation.tsx";
import { invitationsOf } from "#components/settings/invitations.tsx";
import {
  forgetIds,
  knownIds,
  knownKey,
  rememberIds,
} from "#workspaces/known.ts";

// A `localStorage` of the test's own, as a browser keeps it.
const memoryStorage = (): Storage => {
  const items = new Map<string, string>();

  return {
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
};

describe("the workspaces a browser knows a person in", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: memoryStorage(),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("keeps the newest first, each once, per person", () => {
    rememberIds("ana", ["ws_a"]);
    rememberIds("ana", ["ws_b", "ws_a"]);
    rememberIds("ben", ["ws_c"]);

    expect(knownIds("ana")).toStrictEqual(["ws_b", "ws_a"]);
    expect(knownIds("ben")).toStrictEqual(["ws_c"]);
    expect(globalThis.localStorage.getItem(knownKey("ana"))).toBe(
      '["ws_b","ws_a"]'
    );
  });

  it("forgets what the model refused", () => {
    rememberIds("ana", ["ws_a", "ws_b"]);
    forgetIds("ana", ["ws_a"]);

    expect(knownIds("ana")).toStrictEqual(["ws_b"]);
  });

  it("reads nothing from a list it cannot read", () => {
    globalThis.localStorage.setItem(knownKey("ana"), "not json");

    expect(knownIds("ana")).toStrictEqual([]);
  });
});

describe(acceptanceOf, () => {
  it("opens the workspace joined", () => {
    expect(acceptanceOf(200, Option.some("ws_a"))).toStrictEqual({
      _tag: "Joined",
      workspaceId: "ws_a",
    });
  });

  it("tells a full plan and a member already in from an invitation that no longer works", () => {
    expect(acceptanceOf(403, Option.none())._tag).toBe("NoRoom");
    expect(acceptanceOf(409, Option.none())._tag).toBe("AlreadyMember");
    expect(acceptanceOf(404, Option.none())._tag).toBe("Invalid");
    expect(acceptanceOf(200, Option.none())._tag).toBe("Invalid");
  });
});

describe(invitationsOf, () => {
  it("lists the invitations, the soonest to expire first, leaving out an address no longer readable", () => {
    const later = DateTime.makeUnsafe("2026-12-08T10:00:00Z");
    const sooner = DateTime.makeUnsafe("2026-12-03T10:00:00Z");

    expect(
      invitationsOf([
        {
          email: "b@example.test",
          expiresAt: later,
          invitationId: "inv_later0001",
          role: "viewer",
        },
        {
          email: null,
          expiresAt: sooner,
          invitationId: "inv_ended0001",
          role: "viewer",
        },
        {
          email: "a@example.test",
          expiresAt: sooner,
          invitationId: "inv_sooner001",
          role: "editor",
        },
      ]).map(({ email, id }) => [id, email])
    ).toStrictEqual([
      ["inv_sooner001", "a@example.test"],
      ["inv_later0001", "b@example.test"],
    ]);
  });
});
