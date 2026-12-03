import { describe, expect, it } from "@effect/vitest";
import { connectedTargets, everyChannel } from "#posts/channel-selection.ts";
import type { Post, SocialChannel } from "#posts/shapes.ts";
import { postFixture, targetFixture } from "./fixtures.ts";

const active: SocialChannel["status"] = "active";

const channel = (id: string, status: SocialChannel["status"] = active): SocialChannel => ({
  avatarUrl: null,
  login: null,
  displayName: null,
  handle: `@peal_${id}`,
  id,
  label: null,
  platform: "mastodon",
  status,
});

const draftFor = (...channelIds: readonly string[]): Post =>
  postFixture({
    targets: channelIds.map((channelId, index) =>
      targetFixture(`00000000-0000-7000-8000-00000000010${index}`, channelId),
    ),
  });

describe(connectedTargets, () => {
  it("keeps the post's channels, in its order", () => {
    expect(connectedTargets(draftFor("b", "a"), [channel("a"), channel("b")])).toStrictEqual([
      "b",
      "a",
    ]);
  });

  it("leaves out a channel disconnected since the draft was saved", () => {
    expect(connectedTargets(draftFor("gone", "a"), [channel("a")])).toStrictEqual(["a"]);
  });

  it("leaves out a channel taken off the post", () => {
    const post = draftFor("b", "a");
    const [first, second] = post.targets;

    expect(
      connectedTargets(
        {
          ...post,
          status: "scheduled",
          targets: [
            ...(first === undefined
              ? []
              : [{ ...first, dropped: true, status: "cancelled" as const }]),
            ...(second === undefined ? [] : [second]),
          ],
        },
        [channel("a"), channel("b")],
      ),
    ).toStrictEqual(["a"]);
  });

  it("starts a new post on no channel", () => {
    expect(connectedTargets(undefined, [channel("a")])).toStrictEqual([]);
  });
});

describe(everyChannel, () => {
  it("selects every channel the picker offers, in the list's order", () => {
    expect(everyChannel([channel("a"), channel("b"), channel("c")], ["c"])).toStrictEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("leaves out a channel that is off or must be reconnected", () => {
    expect(
      everyChannel(
        [
          channel("a"),
          channel("off", "disabled"),
          channel("b"),
          channel("stale", "reconnectNeeded"),
        ],
        [],
      ),
    ).toStrictEqual(["a", "b"]);
  });

  it("keeps such a channel when the post already goes to it", () => {
    expect(everyChannel([channel("off", "disabled"), channel("a")], ["off"])).toStrictEqual([
      "off",
      "a",
    ]);
  });
});
