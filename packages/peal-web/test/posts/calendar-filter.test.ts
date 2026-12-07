import { describe, expect, it } from "@effect/vitest";
import { isFiltering, knownFilter, listFilterOf } from "#posts/calendar-filter.ts";

describe(listFilterOf, () => {
  it("drops a queue the workspace no longer has before asking", () => {
    const filter = { channelIds: [], queueIds: ["evergreen"], tagIds: [] };

    expect(isFiltering(filter)).toBeTruthy();
    expect(
      listFilterOf(knownFilter(filter, { channelIds: [], queueIds: [], tagIds: [] })),
    ).toStrictEqual({});
  });
});

describe(knownFilter, () => {
  it("drops a tag deleted, or a channel disconnected, since it was chosen", () => {
    expect(
      knownFilter(
        {
          channelIds: ["mastodon", "gone"],
          queueIds: [],
          tagIds: ["deleted", "news"],
        },
        {
          channelIds: ["mastodon", "bluesky"],
          queueIds: [],
          tagIds: ["news"],
        },
      ),
    ).toStrictEqual({
      channelIds: ["mastodon"],
      queueIds: [],
      tagIds: ["news"],
    });
  });
});
