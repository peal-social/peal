import { ChannelId } from "peal-domain-shared/Channel.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-shortlinks/ShortLink/ShortLink.id";
import { IssueShortLink, LinkClaimed, ShortLinkIssued } from "peal-domain-shortlinks/ShortLink/IssueShortLink.command";
import { partLinksId } from "peal-domain-shortlinks/ShortLink/PartLinks.id";

// Synthetic ids only.
export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const channel = ChannelId.make("ch-1");
export const post = PostId.make("post-1");
export const target = PostTargetId.make("target-1");

export const code1 = ShortCode.make("Abc1234");
export const code2 = ShortCode.make("Xyz9876");
export const code3 = ShortCode.make("Qrs5555");

export const destination = "https://example.com/article";
export const part0 = partLinksId(target, 0);

export const issue = (
  code: ShortCode,
  over: Partial<{ destination: string; part: number; postId: PostId; channelId: ChannelId; workspaceId: WorkspaceId; targetId: PostTargetId }> = {},
) =>
  new IssueShortLink({
    code,
    workspaceId: over.workspaceId ?? ws,
    channelId: over.channelId ?? channel,
    postId: over.postId ?? post,
    targetId: over.targetId ?? target,
    part: over.part ?? 0,
    destination: over.destination ?? destination,
  });

export const issued = (over: Partial<{ destination: string; part: number; postId: PostId; channelId: ChannelId; workspaceId: WorkspaceId }> = {}) =>
  new ShortLinkIssued({
    workspaceId: over.workspaceId ?? ws,
    channelId: over.channelId ?? channel,
    postId: over.postId ?? post,
    targetId: target,
    part: over.part ?? 0,
    destination: over.destination ?? destination,
  });

export const claimed = (code: ShortCode, to = destination) => new LinkClaimed({ destination: to, code });
