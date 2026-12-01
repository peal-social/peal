import { describe, expect, it } from "@effect/vitest";
import type { Content } from "peal-domain-publishing/Post/Content";

import { visitedPreviewOf } from "#review/previewed.ts";

// Synthetic ids and names only.

const content: Content = {
  parts: [
    { delaySeconds: 0, media: [], text: "Hello from a synthetic workspace" },
  ],
};

describe("the channels a review link's visitor reads", () => {
  it("names each channel as it shows, on its platform, with its options; by its place when no name is known", () => {
    const preview = visitedPreviewOf(
      content,
      [
        {
          name: "Synthetic Mastodon",
          options: { platform: "mastodon", sensitive: true },
          platform: "mastodon",
          socialAccountId: "a-1",
        },
        { name: null, options: null, platform: null, socialAccountId: "a-2" },
      ],
      (position) => `Channel ${String(position)}`
    );

    expect(
      preview.channels.map((channel) => [
        channel.handle,
        channel.platform,
        channel.options === null,
      ])
    ).toStrictEqual([
      ["Synthetic Mastodon", "mastodon", false],
      ["Channel 2", null, true],
    ]);
  });
});
