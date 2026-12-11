import { describe, expect, it } from "@effect/vitest";
import type { Channel } from "#channels/accounts.ts";
import {
  channelFilterOf,
  channelMatches,
  channelQueryOf,
  noChannelFilter,
  orderedChannels,
} from "#channels/channel-filter.ts";
import { featuresOf } from "#channels/platform-features.ts";

const channel: Channel = {
  avatarUrl: null,
  login: null,
  displayName: null,
  handle: "@synthetic@social.example",
  id: "00000000-0000-7000-8000-000000000001",
  label: null,
  platform: "mastodon",
  status: "active",
};

const site: Channel = {
  ...channel,
  handle: "blog.example",
  id: "00000000-0000-7000-8000-000000000002",
  platform: "wordpress",
};

const facebook: Channel = {
  ...channel,
  handle: "Synthetic Page",
  id: "00000000-0000-7000-8000-000000000003",
  platform: "facebook",
  status: "reconnectNeeded",
};

const telegram: Channel = {
  ...channel,
  handle: "Synthetic chat",
  id: "00000000-0000-7000-8000-000000000004",
  platform: "telegram",
  status: "disabled",
};

const all = [channel, site, facebook, telegram];

const shown = (query: string) =>
  all.flatMap((each) =>
    channelMatches(each, channelFilterOf(new URLSearchParams(query))) ? [each.platform] : [],
  );

describe(channelFilterOf, () => {
  it("reads the address, and leaves out what it does not know", () => {
    expect(
      channelFilterOf(
        new URLSearchParams("view=off&platform=x,nowhere,mastodon&type=chat&feature=ads,magic"),
      ),
    ).toStrictEqual({
      categories: ["chat"],
      direction: "asc",
      features: ["ads"],
      order: "added",
      // In the contract's order of platforms.
      platforms: ["x", "mastodon"],
      view: "off",
    });
    expect(channelFilterOf(new URLSearchParams("view=everything"))).toStrictEqual(noChannelFilter);
  });

  it("writes it back with its defaults left out", () => {
    expect(channelQueryOf(noChannelFilter)).toBe("");
    expect(
      channelQueryOf({
        ...noChannelFilter,
        features: ["analytics", "comments"],
        view: "attention",
      }),
    ).toBe("view=attention&feature=analytics,comments");
  });
});

describe(channelMatches, () => {
  it("shows a view's channels: those to reconnect, those turned off", () => {
    expect(shown("")).toStrictEqual(["mastodon", "wordpress", "facebook", "telegram"]);
    expect(shown("view=attention")).toStrictEqual(["facebook"]);
    expect(shown("view=off")).toStrictEqual(["telegram"]);
  });

  it("keeps any of a property's values, and every property chosen", () => {
    expect(shown("platform=mastodon,telegram")).toStrictEqual(["mastodon", "telegram"]);
    expect(shown("type=website")).toStrictEqual(["wordpress"]);
    expect(shown("feature=ads,articles")).toStrictEqual(["wordpress", "facebook"]);
    expect(shown("feature=comments&type=social&view=attention")).toStrictEqual(["facebook"]);
  });
});

describe(orderedChannels, () => {
  const words = {
    locale: "en",
    nameOf: ({ handle }: Channel) => handle,
    platformNameOf: (platform: string) => platform,
  };

  const order = (query: string) =>
    orderedChannels(all, channelFilterOf(new URLSearchParams(query)), words).map(
      ({ platform }) => platform,
    );

  it("keeps the order they were connected in, unless asked another", () => {
    expect(order("")).toStrictEqual(["mastodon", "wordpress", "facebook", "telegram"]);
    expect(order("direction=desc")).toStrictEqual([
      "telegram",
      "facebook",
      "wordpress",
      "mastodon",
    ]);
  });

  it("keeps channels let in at the same moment in one order, however the list came", () => {
    const at = 1_765_000_000_000;
    const one = { ...channel, connectedAt: at };
    const two = { ...site, connectedAt: at };
    const three = { ...telegram, connectedAt: at };
    const ids = (list: readonly Channel[]) =>
      orderedChannels(list, channelFilterOf(new URLSearchParams("")), words).map(({ id }) => id);

    expect(ids([two, three, one])).toStrictEqual([one.id, two.id, three.id]);
    expect(ids([three, one, two])).toStrictEqual([one.id, two.id, three.id]);
  });

  it("orders by name, by platform, or those that need a hand first", () => {
    expect(order("order=name")).toStrictEqual(["mastodon", "wordpress", "telegram", "facebook"]);
    expect(order("order=platform")).toStrictEqual([
      "facebook",
      "mastodon",
      "telegram",
      "wordpress",
    ]);
    expect(order("order=status")).toStrictEqual(["facebook", "telegram", "mastodon", "wordpress"]);
  });
});

describe(featuresOf, () => {
  it("counts analytics only where this server reads them", () => {
    expect(featuresOf("x", new Set(["mastodon"]))).not.toContain("analytics");
    expect(featuresOf("x", new Set(["x"]))).toContain("analytics");
  });
});
