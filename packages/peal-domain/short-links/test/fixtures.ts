import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CreateLink, LinkClaimed, LinkCreated } from "../src/Link/CreateLink.command.ts";
import { ShortCode } from "../src/Link/Link.id.ts";
import { partLinksId } from "../src/Link/PartLinks.id.ts";

// Synthetic ids only.
export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const socialAccount = SocialAccountId.make("sa-1");
export const post = PostId.make("post-1");
export const target = PostTargetId.make("target-1");

export const code1 = ShortCode.make("Abc1234");
export const code2 = ShortCode.make("Xyz9876");
export const code3 = ShortCode.make("Qrs5555");

export const destination = "https://example.com/article";
export const part0 = partLinksId(target, 0);

export const create = (
  code: ShortCode,
  over: Partial<{
    destination: string;
    part: number;
    postId: PostId;
    socialAccountId: SocialAccountId;
    workspaceId: WorkspaceId;
    targetId: PostTargetId;
  }> = {},
) =>
  CreateLink.make({
    code,
    workspaceId: over.workspaceId ?? ws,
    socialAccountId: over.socialAccountId ?? socialAccount,
    postId: over.postId ?? post,
    targetId: over.targetId ?? target,
    part: over.part ?? 0,
    destination: over.destination ?? destination,
  });

type CreatedOver = Partial<{
  destination: string;
  part: number;
  postId: PostId;
  socialAccountId: SocialAccountId;
  workspaceId: WorkspaceId;
}>;

/** What `created` makes its event of. */
export const createdFields = (over: CreatedOver = {}) => ({
  workspaceId: over.workspaceId ?? ws,
  socialAccountId: over.socialAccountId ?? socialAccount,
  postId: over.postId ?? post,
  targetId: target,
  part: over.part ?? 0,
  destination: over.destination ?? destination,
});

export const created = (over: CreatedOver = {}) => LinkCreated.make(createdFields(over));

export const claimed = (code: ShortCode, to = destination) =>
  LinkClaimed.make({ destination: to, code });
