import { describe, expect, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import {
  noPreview,
  previewAnswerOf,
  previewOf,
  previewed,
  shouldAsk,
} from "#posts/post-preview.ts";
import type { Draft } from "#posts/use-post-requests.ts";

const mastodon = SocialAccountId.make("00000000-0000-7000-8000-00000000c001");
const x = SocialAccountId.make("00000000-0000-7000-8000-00000000c002");

// A post of two parts, with its own text on Mastodon.
const draft: Draft = {
  content: {
    parts: [
      {
        delaySeconds: 0,
        media: [MediaAssetId.make("00000000-0000-7000-8000-0000000a0001")],
        overrides: [{ socialAccountId: mastodon, text: "Own text" }],
        text: "Launch day",
      },
      { delaySeconds: 60, media: [], text: "Part two" },
    ],
  },
  targets: [
    { socialAccountId: mastodon, targetId: PostTargetId.make("t1") },
    { socialAccountId: x, targetId: PostTargetId.make("t2") },
    {
      socialAccountId: SocialAccountId.make("gone"),
      targetId: PostTargetId.make("t3"),
    },
  ],
};

const platforms: ReadonlyMap<string, "mastodon" | "x"> = new Map([
  [mastodon, "mastodon"],
  [x, "x"],
]);

const platformOf = (channelId: string) => platforms.get(channelId);

describe(previewAnswerOf, () => {
  it("shows each channel the text it receives, its own or the post's, and its parts", () => {
    const { channels } = previewAnswerOf(draft, platformOf, { violations: [] });

    expect(channels.map(({ channelId }) => channelId)).toStrictEqual([
      mastodon,
      x,
    ]);
    expect(channels[0]?.text).toBe("Own text");
    expect(channels[1]?.text).toBe("Launch day");
    expect(channels[1]?.parts).toStrictEqual([
      {
        part: 1,
        text: "Part two",
        textCounts: channels[1]?.parts[0]?.textCounts ?? [],
      },
    ]);
    expect(channels[1]?.textCounts.at(0)?.maximum).toBe(280);
  });

  it("marks the channels the model's check refuses, and only those", () => {
    const { channels } = previewAnswerOf(draft, platformOf, {
      violations: [{ _tag: "empty", platform: "x", socialAccountId: x }],
    });

    expect(channels.map(({ refused }) => refused)).toStrictEqual([false, true]);
  });
});

// An answer stands for any check: the reducer never reads it.
const answer = (text: string) => ({ text });

describe(previewed, () => {
  it("keeps the last preview, dimmed, while a newer one is asked", () => {
    const shown = previewed(
      previewed(noPreview(), { _tag: "asked", key: "one", request: 1 }),
      { _tag: "answered", request: 1, value: answer("one") }
    );

    expect(
      previewed(shown, { _tag: "asked", key: "two", request: 2 })
    ).toStrictEqual({
      asked: "two",
      latest: 2,
      shown: answer("one"),
      status: "loading",
    });
  });

  it("drops an answer whose request is not the latest", () => {
    const asked = previewed(
      previewed(noPreview(), { _tag: "asked", key: "one", request: 1 }),
      { _tag: "asked", key: "two", request: 2 }
    );

    const late = previewed(asked, {
      _tag: "answered",
      request: 1,
      value: answer("stale"),
    });

    expect(late).toStrictEqual(asked);
    expect(
      previewed(late, { _tag: "answered", request: 2, value: answer("two") })
    ).toStrictEqual({
      asked: "two",
      latest: 2,
      shown: answer("two"),
      status: "shown",
    });
  });

  it("says the latest request failed, keeping the last preview", () => {
    const shown = previewed(
      previewed(noPreview(), { _tag: "asked", key: "one", request: 1 }),
      { _tag: "answered", request: 1, value: answer("one") }
    );

    const asked = previewed(shown, { _tag: "asked", key: "two", request: 2 });

    expect(
      previewed(asked, { _tag: "failed", forbidden: false, request: 2 })
    ).toStrictEqual({
      asked: "two",
      latest: 2,
      shown: answer("one"),
      status: "failed",
    });
    expect(
      previewed(asked, { _tag: "failed", forbidden: false, request: 1 })
    ).toStrictEqual(asked);
  });

  it("hides the previews from a member who may not read what they need", () => {
    const asked = previewed(noPreview(), {
      _tag: "asked",
      key: "one",
      request: 1,
    });

    expect(
      previewed(asked, { _tag: "failed", forbidden: true, request: 1 }).status
    ).toBe("forbidden");
  });
});

describe(previewOf, () => {
  const shown = previewed(
    previewed(noPreview(), { _tag: "asked", key: "one", request: 1 }),
    { _tag: "answered", request: 1, value: answer("one") }
  );

  it("dims the preview as soon as the post differs from the one asked", () => {
    expect(previewOf(shown, "two").status).toBe("loading");
  });

  it("shows it as it is while the post is the one asked, or none", () => {
    expect(previewOf(shown, "one")).toStrictEqual(shown);
    expect(previewOf(shown, undefined)).toStrictEqual(shown);
  });
});

describe(shouldAsk, () => {
  const shown = previewed(
    previewed(noPreview(), { _tag: "asked", key: "one", request: 1 }),
    { _tag: "answered", request: 1, value: answer("one") }
  );

  it("asks for a post that changed, and nothing while it is the same", () => {
    expect(shouldAsk(shown, "two")).toBeTruthy();
    expect(shouldAsk(shown, "one")).toBeFalsy();
    expect(shouldAsk(shown, undefined)).toBeFalsy();
  });

  it("asks nothing more of a member refused once, whatever changes", () => {
    const refused = previewed(
      previewed(shown, { _tag: "asked", key: "two", request: 2 }),
      { _tag: "failed", forbidden: true, request: 2 }
    );

    expect(shouldAsk(refused, "three")).toBeFalsy();
  });
});
