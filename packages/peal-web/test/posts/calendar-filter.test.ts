import { describe, expect, it } from "@effect/vitest";

import {
  isFiltering,
  knownFilter,
  listFilterOf,
  noFilter,
  withChoice,
} from "#posts/calendar-filter.ts";

describe(listFilterOf, () => {
  it("asks for nothing while nothing is chosen", () => {
    expect(listFilterOf(noFilter)).toStrictEqual({});
  });

  it("asks the model for the chosen channels, tags and queues, any of each", () => {
    expect(
      listFilterOf({
        channelIds: ["mastodon", "bluesky"],
        queueIds: ["evergreen"],
        tagIds: ["campaign", "weekly"],
      })
    ).toStrictEqual({
      queueIds: ["evergreen"],
      socialAccountIds: ["mastodon", "bluesky"],
      tagIds: ["campaign", "weekly"],
    });
  });

  it("drops a queue the workspace no longer has before asking", () => {
    const filter = { channelIds: [], queueIds: ["evergreen"], tagIds: [] };

    expect(isFiltering(filter)).toBeTruthy();
    expect(
      listFilterOf(
        knownFilter(filter, { channelIds: [], queueIds: [], tagIds: [] })
      )
    ).toStrictEqual({});
  });
});

describe(isFiltering, () => {
  it("is true once a tag or a channel is chosen", () => {
    expect(isFiltering(noFilter)).toBeFalsy();
    expect(
      isFiltering({ channelIds: [], queueIds: [], tagIds: ["news"] })
    ).toBeTruthy();
    expect(
      isFiltering({ channelIds: ["mastodon"], queueIds: [], tagIds: [] })
    ).toBeTruthy();
  });
});

describe(withChoice, () => {
  it("adds an id once, and takes it off", () => {
    expect(withChoice(["a"], "b", true)).toStrictEqual(["a", "b"]);
    expect(withChoice(["a", "b"], "b", true)).toStrictEqual(["a", "b"]);
    expect(withChoice(["a", "b"], "a", false)).toStrictEqual(["b"]);
    expect(withChoice(["a"], "b", false)).toStrictEqual(["a"]);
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
        }
      )
    ).toStrictEqual({
      channelIds: ["mastodon"],
      queueIds: [],
      tagIds: ["news"],
    });
  });
});
