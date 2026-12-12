import { channelTitle } from "#channels/channel-name.ts";
import { shortPostCode } from "#posts/post-code.ts";

export interface PostChannelSummary {
  readonly displayName: string | null;
  readonly handle: string;
  readonly label: string | null;
  readonly platform: string;
}

export interface PostTitleInput {
  readonly firstLine?: string | null;
  readonly postId: string;
  readonly socialAccountIds: readonly string[];
}

/**
 * Joined channel labels for a post (e.g. `@northwind · @bakery`), falling back
 * to a short localized label when no account in `accountsById` matches.
 */
export const postChannelsTitleOf = (
  post: { readonly postId: string; readonly socialAccountIds: readonly string[] },
  accountsById: ReadonlyMap<string, PostChannelSummary>,
  fallbackWord: string,
): string => {
  const names = post.socialAccountIds
    .map((id) => {
      const acc = accountsById.get(id);

      return acc !== undefined ? channelTitle(acc) : null;
    })
    .filter((name): name is string => name !== null);

  return names.length > 0 ? names.join(" · ") : `${fallbackWord} ${post.postId.slice(-6)}`;
};

/**
 * Primary display title for a post row or inspector: the post's `firstLine`
 * when present and non-empty (matching Calendar), falling back to channel
 * handles otherwise.
 */
export const postPrimaryTitleOf = (
  post: PostTitleInput,
  accountsById: ReadonlyMap<string, PostChannelSummary>,
  fallbackWord: string,
): string => {
  const line = (post.firstLine ?? "").replace(/\s+/gu, " ").trim();

  return line !== "" ? line : postChannelsTitleOf(post, accountsById, fallbackWord);
};

/**
 * Matches a Posts list search query against both the post's `firstLine` text
 * and its channel handles/labels, as well as its ID, short code, and status.
 */
export const postMatchesSearch = (
  post: {
    readonly firstLine?: string | null;
    readonly postId: string;
    readonly status: string;
  },
  normalizedSearch: string,
  channelsTitle: string,
): boolean => {
  if (normalizedSearch === "") {
    return true;
  }

  const firstLine = (post.firstLine ?? "").toLowerCase();
  const channels = channelsTitle.toLowerCase();

  return (
    firstLine.includes(normalizedSearch) ||
    channels.includes(normalizedSearch) ||
    post.postId.toLowerCase().includes(normalizedSearch) ||
    shortPostCode(post.postId).toLowerCase().includes(normalizedSearch) ||
    post.status.toLowerCase().includes(normalizedSearch)
  );
};

/**
 * Header `Import from a file` action appears on the Posts list and Drafts
 * views — never on Calendar (`WorkspaceCalendar` or `layout: "calendar"`) or
 * Approvals (`WorkspaceApprovals`, `tab: "approvals"`, or
 * `status: "awaitingApproval" | "pendingApproval"`).
 */
export const showsPostsImportHeaderAction = (
  route:
    | {
        readonly _tag: "WorkspacePosts";
        readonly search?: {
          readonly layout?: string | undefined;
          readonly status?: string | undefined;
          readonly tab?: string | undefined;
        };
      }
    | { readonly _tag: "WorkspaceDrafts" }
    | { readonly _tag: string },
): boolean => {
  if (route._tag === "WorkspaceDrafts") {
    return true;
  }

  if (route._tag !== "WorkspacePosts") {
    return false;
  }

  const search = "search" in route ? route.search : undefined;

  return (
    search?.layout !== "calendar" &&
    search?.tab !== "approvals" &&
    search?.status !== "awaitingApproval" &&
    search?.status !== "pendingApproval"
  );
};
