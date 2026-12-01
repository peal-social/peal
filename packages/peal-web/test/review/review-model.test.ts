import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import type { Content } from "peal-domain-publishing/Post/Content";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { previewOf } from "#review/previewed.ts";
import { shownOptionsOf } from "#review/shown-options.ts";
import { shownThreadOf, stillSays } from "#review/threads.ts";

// What reviews make of what the publishing model holds: the post on each
// channel, the options written out, and the threads as the board shows
// them.

const first = SocialAccountId.make("account-1");
const second = SocialAccountId.make("account-2");
const image = MediaAssetId.make("media-1");
const own = MediaAssetId.make("media-2");

const content: Content = {
  parts: [
    {
      altTexts: [{ assetId: image, text: "A red bicycle" }],
      delaySeconds: 0,
      media: [image],
      overrides: [
        { media: [own], socialAccountId: second, text: "Its own text" },
      ],
      text: "Launch day",
    },
    { delaySeconds: 300, media: [], text: "See you there." },
  ],
  poll: { choices: ["Yes", "No"], durationMinutes: 60, multipleChoice: false },
};

describe(previewOf, () => {
  const preview = previewOf(
    content,
    [
      { socialAccountId: first },
      {
        options: { platform: "youtube", title: "A video" },
        socialAccountId: second,
      },
      { socialAccountId: "account-gone" },
    ],
    [
      { id: "account-1", name: "@studio", platform: "mastodon" },
      { id: "account-2", name: "Synthetic Videos", platform: "youtube" },
    ]
  );

  it("gives each channel the text and files it receives, its own or the post's", () => {
    const [mastodon, youtube] = preview.channels;

    expect(mastodon?.text).toBe("Launch day");
    expect(mastodon?.media).toBeUndefined();
    expect(youtube?.text).toBe("Its own text");
  });

  it("gives a channel its own files and options", () => {
    const [, youtube] = preview.channels;

    expect(youtube?.media?.map(({ mediaId }) => mediaId)).toStrictEqual([own]);
    expect(youtube?.options).toStrictEqual({
      platform: "youtube",
      title: "A video",
    });
    expect(preview.media).toStrictEqual([
      { altText: "A red bicycle", kind: null, mediaId: image, url: null },
    ]);
    expect(preview.poll).toStrictEqual(content.poll);
  });

  it("lists the parts that follow, with their wait", () => {
    expect(preview.channels[0]?.followUps).toStrictEqual([
      { delaySeconds: 300, media: [], text: "See you there." },
    ]);
  });

  it("names a channel the workspace no longer has as none", () => {
    expect(preview.channels[2]?.handle).toBeNull();
    expect(preview.channels[2]?.platform).toBeNull();
  });
});

describe(shownOptionsOf, () => {
  it("writes every option out, without the platform's name", () => {
    expect(
      shownOptionsOf({
        madeWithAi: true,
        platform: "x",
      })
    ).toStrictEqual([
      { label: null, name: "madeWithAi", value: { kind: "yes" } },
    ]);
  });
});

// No channel's text is known.
const unknown = (id: string) => new Map<string, string>().get(id);

describe(stillSays, () => {
  const anchor = {
    selection: { quote: "day", start: 7 },
    socialAccountId: first,
  };

  it("finds the words a thread quotes where they were", () => {
    expect(stillSays(anchor, () => "Launch day")).toBeTruthy();
    expect(stillSays(anchor, () => "Launch night")).toBeFalsy();
    expect(stillSays(anchor, unknown)).toBeFalsy();
    expect(stillSays({ ...anchor, selection: null }, unknown)).toBeTruthy();
  });
});

describe(shownThreadOf, () => {
  it("keeps who wrote each comment, and whether the thread is resolved", () => {
    const at = DateTime.makeUnsafe("2026-11-09T11:00:00Z");
    const member = { _tag: "Member" as const, userId: UserId.make("user-1") };

    expect(
      shownThreadOf("thread-1", {
        _tag: "Open",
        anchor: null,
        comments: [{ at, author: member, text: "Hi." }],
        postId: PostId.make("post-1"),
        resolution: { at, by: member },
        workspaceId: WorkspaceId.make("ws-1"),
      })
    ).toStrictEqual({
      anchor: null,
      comments: [
        { at, author: { _tag: "Member", userId: "user-1" }, text: "Hi." },
      ],
      id: "thread-1",
      resolved: true,
    });
  });
});
