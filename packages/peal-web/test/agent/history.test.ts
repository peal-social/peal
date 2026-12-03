import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { ageOf, dayGroupsOf } from "#agent/history.ts";
import type { ListedChat } from "#agent/history.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const chat = (conversationId: string, lastMessageAt: string): ListedChat => ({
  conversationId,
  lastMessageAt: at(lastMessageAt),
  starred: false,
  title: null,
});

describe(ageOf, () => {
  const now = at("2026-11-22T12:00:00Z");

  it("says just now under a minute, then the largest whole unit", () => {
    expect(
      [
        "2026-11-22T11:59:30Z",
        "2026-11-22T11:45:00Z",
        "2026-11-22T10:00:00Z",
        "2026-11-19T12:00:00Z",
        "2026-11-01T12:00:00Z",
      ].map((then) => ageOf(at(then), now)),
    ).toStrictEqual([
      { unit: "now" },
      { unit: "minute", value: -15 },
      { unit: "hour", value: -2 },
      { unit: "day", value: -3 },
      { unit: "week", value: -3 },
    ]);
  });
});

describe(dayGroupsOf, () => {
  it("groups chats by the reader's day, the latest first", () => {
    // 23:30 UTC is already the next day in Paris.
    const groups = dayGroupsOf(
      [
        chat("old", "2026-11-18T10:00:00Z"),
        chat("late", "2026-11-21T23:30:00Z"),
        chat("morning", "2026-11-22T08:00:00Z"),
        chat("yesterday", "2026-11-21T09:00:00Z"),
      ],
      at("2026-11-22T12:00:00Z"),
      "Europe/Paris",
    );

    expect(
      groups.map(({ chats, day }) => [
        DateTime.isDateTime(day) ? DateTime.formatIso(day) : day,
        chats.map(({ conversationId }) => conversationId),
      ]),
    ).toStrictEqual([
      ["today", ["morning", "late"]],
      ["yesterday", ["yesterday"]],
      ["2026-11-18T10:00:00.000Z", ["old"]],
    ]);
  });
});
