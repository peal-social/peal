import { describe, expect, it } from "@effect/vitest";
import { shortPostCode } from "#posts/post-code.ts";
import {
  postChannelsTitleOf,
  postMatchesSearch,
  postPrimaryTitleOf,
  showsPostsImportHeaderAction,
} from "#posts/post-display.ts";
import type { PostChannelSummary } from "#posts/post-display.ts";

const accounts = new Map<string, PostChannelSummary>([
  [
    "acc-bsky",
    {
      displayName: "Northwind Bakery",
      handle: "@northwind.bsky.social",
      label: null,
      platform: "bluesky",
    },
  ],
  [
    "acc-masto",
    {
      displayName: null,
      handle: "@bakery@social.example",
      label: "Main Mastodon",
      platform: "mastodon",
    },
  ],
  [
    "acc-handle",
    {
      displayName: null,
      handle: "@handle.example",
      label: null,
      platform: "x",
    },
  ],
]);

describe(postPrimaryTitleOf, () => {
  it("uses firstLine as the primary title when present and non-empty", () => {
    expect(
      postPrimaryTitleOf(
        {
          firstLine: "Fresh sourdough from 7am every Saturday",
          postId: "00000000-0000-7000-8000-00000000a1b2",
          socialAccountIds: ["acc-bsky"],
        },
        accounts,
        "Post",
      ),
    ).toBe("Fresh sourdough from 7am every Saturday");
    expect(
      postPrimaryTitleOf(
        {
          firstLine: "  Fresh   sourdough\n\tfrom 7am  ",
          postId: "00000000-0000-7000-8000-00000000a1b2",
          socialAccountIds: ["acc-bsky"],
        },
        accounts,
        "Post",
      ),
    ).toBe("Fresh sourdough from 7am");
  });

  it("falls back to channel handles when firstLine is null or blank", () => {
    expect(
      postPrimaryTitleOf(
        {
          firstLine: null,
          postId: "00000000-0000-7000-8000-00000000a1b2",
          socialAccountIds: ["acc-bsky", "acc-masto"],
        },
        accounts,
        "Post",
      ),
    ).toBe("Northwind Bakery · Main Mastodon");

    expect(
      postPrimaryTitleOf(
        {
          firstLine: "   ",
          postId: "00000000-0000-7000-8000-00000000a1b2",
          socialAccountIds: ["acc-handle"],
        },
        accounts,
        "Post",
      ),
    ).toBe("@handle.example");
  });

  it("falls back to localized post prefix and short suffix when no channels resolve", () => {
    expect(
      postPrimaryTitleOf(
        {
          firstLine: null,
          postId: "00000000-0000-7000-8000-00000000a1b2",
          socialAccountIds: [],
        },
        accounts,
        "Post",
      ),
    ).toBe("Post 00a1b2");
  });
});

describe(postMatchesSearch, () => {
  const post = {
    firstLine: "Fresh sourdough from 7am",
    postId: "00000000-0000-7000-8000-00000000a1b2",
    socialAccountIds: ["acc-bsky", "acc-masto"],
    status: "scheduled",
  };
  const channels = postChannelsTitleOf(post, accounts, "Post");

  it("matches by both firstLine text and channel handles/labels", () => {
    expect(postMatchesSearch(post, "sourdough", channels)).toBe(true);
    expect(postMatchesSearch(post, "northwind", channels)).toBe(true);
    expect(postMatchesSearch(post, "main mastodon", channels)).toBe(true);
    expect(postMatchesSearch(post, shortPostCode(post.postId).toLowerCase(), channels)).toBe(true);
    expect(postMatchesSearch(post, "scheduled", channels)).toBe(true);
    expect(postMatchesSearch(post, "unrelated query", channels)).toBe(false);
  });
});

describe(showsPostsImportHeaderAction, () => {
  it("shows Import from a file on Posts list and Drafts, never on Calendar or Approvals", () => {
    expect(showsPostsImportHeaderAction({ _tag: "WorkspacePosts", search: {} })).toBe(true);
    expect(
      showsPostsImportHeaderAction({ _tag: "WorkspacePosts", search: { tab: "scheduled" } }),
    ).toBe(true);
    expect(
      showsPostsImportHeaderAction({ _tag: "WorkspacePosts", search: { status: "draft" } }),
    ).toBe(true);
    expect(showsPostsImportHeaderAction({ _tag: "WorkspaceDrafts" })).toBe(true);
    expect(
      showsPostsImportHeaderAction({ _tag: "WorkspacePosts", search: { layout: "calendar" } }),
    ).toBe(false);
    expect(
      showsPostsImportHeaderAction({ _tag: "WorkspacePosts", search: { tab: "approvals" } }),
    ).toBe(false);
    expect(
      showsPostsImportHeaderAction({
        _tag: "WorkspacePosts",
        search: { status: "awaitingApproval" },
      }),
    ).toBe(false);
    expect(
      showsPostsImportHeaderAction({
        _tag: "WorkspacePosts",
        search: { status: "pendingApproval" },
      }),
    ).toBe(false);
    expect(showsPostsImportHeaderAction({ _tag: "WorkspaceCalendar" })).toBe(false);
    expect(showsPostsImportHeaderAction({ _tag: "WorkspaceApprovals" })).toBe(false);
  });
});
