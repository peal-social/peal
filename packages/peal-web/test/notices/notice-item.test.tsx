import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { NoticeItemView } from "#components/notices/notice-list.tsx";

import { ignore, render } from "../two-step/render.tsx";

const workspaceId = WorkspaceId.make("ws_nord");

const names = {
  accounts: new Map(),
  workspaces: new Map([[workspaceId, "Studio Nord"]]),
};

const notice = (read: boolean) => ({
  issuedAt: DateTime.makeUnsafe("2026-11-30T09:00:00Z"),
  kind: {
    _tag: "PostCommented" as const,
    by: "member" as const,
    postId: PostId.make("post_1"),
  },
  noticeId: NoticeId.make("publishing:PostCommented:post_1:3"),
  read,
  workspaceId,
});

const link = ({
  href,
  open,
}: {
  readonly href: string;
  readonly open: string;
}) => <a href={href}>{open}</a>;

describe(NoticeItemView, () => {
  it("writes an unread notice with its link and Mark as read", async () => {
    const html = await render(
      "en",
      <NoticeItemView
        notice={notice(false)}
        names={names}
        marking={false}
        link={link}
        onMarkRead={ignore}
      />
    );

    expect(html).toContain("A member commented on a post of Studio Nord.");
    expect(html).toContain('<a href="/ws_nord/posts/post_1">Open the post</a>');
    expect(html).toContain("Unread");
    expect(html).toContain("Mark as read");
  });

  it("offers nothing to mark on a notice read", async () => {
    const html = await render(
      "fr",
      <NoticeItemView
        notice={notice(true)}
        names={names}
        marking={false}
        link={link}
        onMarkRead={ignore}
      />
    );

    expect(html).not.toContain("Marquer comme lu");
    expect(html).toContain("Studio Nord");
  });
});
