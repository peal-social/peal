import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import type { ChannelSet } from "#channel-sets/selection.ts";
import {
  appliedSet,
  channelSetDetailsOf,
  connectedChannels,
  editableChannelIds,
  missingChannels,
  withChannel,
} from "#channel-sets/selection.ts";
import type { Platform, SocialChannel } from "#posts/shapes.ts";
import { initialValues } from "#posts/target-options.ts";

const channel = (
  id: string,
  platform: Platform = "mastodon"
): SocialChannel => ({
  avatarUrl: null,
  displayName: null,
  handle: `@peal_${id}`,
  id,
  label: null,
  login: null,
  platform,
  status: "active",
});

const set = (fields: Partial<ChannelSet>): ChannelSet => ({
  channelIds: [],
  id: "s1",
  name: "Launch",
  options: [],
  ...fields,
});

const channels = [channel("a"), channel("b"), channel("y", "youtube")];

describe(connectedChannels, () => {
  it("keeps the set's channels that are connected, in the workspace's order", () => {
    const kept = set({
      channelIds: ["b", "gone", "a"],
    });

    expect(connectedChannels(kept, channels).map(({ id }) => id)).toStrictEqual(
      ["a", "b"]
    );
    expect(missingChannels(kept, channels)).toStrictEqual(["gone"]);
    expect(editableChannelIds(kept, channels)).toStrictEqual(["a", "b"]);
  });
});

describe(appliedSet, () => {
  it("selects the connected channels and counts those left out", () => {
    expect(
      appliedSet(
        set({
          channelIds: ["a", "gone", "other"],
        }),
        channels
      )
    ).toStrictEqual({ channelIds: ["a"], dropped: 2, values: {} });
  });

  it("fills the options the set keeps, as the options fields hold them", () => {
    const applied = appliedSet(
      set({
        channelIds: ["a", "y"],
        options: [
          {
            channelId: "y",
            options: { platform: "youtube", title: "A synthetic title" },
          },
        ],
      }),
      channels
    );

    expect(applied.channelIds).toStrictEqual(["a", "y"]);
    expect(applied.dropped).toBe(0);
    expect(Object.keys(applied.values)).toStrictEqual(["y"]);
    expect(applied.values["y"]).toStrictEqual({
      ...initialValues("youtube"),
      title: "A synthetic title",
    });
  });

  it("fills nothing for a channel whose options the set does not keep", () => {
    expect(
      appliedSet(set({ channelIds: ["y"] }), channels).values
    ).toStrictEqual({});
  });
});

describe(channelSetDetailsOf, () => {
  it("saves a name, the channels, and the options of those channels only", () => {
    const options = [
      { channelId: "y", options: { platform: "youtube" } },
      { channelId: "unticked", options: { platform: "youtube" } },
    ] as const;

    expect(channelSetDetailsOf(" Launch ", ["a", "y"], options)).toStrictEqual(
      Option.some({
        channelIds: ["a", "y"],
        name: "Launch",
        options: [{ channelId: "y", options: { platform: "youtube" } }],
      })
    );
  });

  it.each([
    ["no name", "  ", ["a"]],
    ["no channel", "Launch", []],
    ["a name too long", "x".repeat(61), ["a"]],
  ])("saves nothing with %s", (_, name, channelIds) => {
    expect(channelSetDetailsOf(name, channelIds, [])).toStrictEqual(
      Option.none()
    );
  });
});

describe(withChannel, () => {
  it("ticks and unticks a channel, in the workspace's order", () => {
    expect(withChannel(["b"], channels, "a", true)).toStrictEqual(["a", "b"]);
    expect(withChannel(["a", "b"], channels, "a", false)).toStrictEqual(["b"]);
  });
});
