import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import { member, person } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryNoticeIndex } from "../src/Inbox/NoticeIndex.ts";
import { NoticeAddressed, type Reader } from "../src/Notice/AddressNotice.command.ts";
import { type Audience, nobodyNamed } from "../src/Notice/Audience.ts";
import { IssueNotice, NoticeIssued } from "../src/Notice/IssueNotice.command.ts";
import type { Kind } from "../src/Notice/Kind.ts";
import { Notice } from "../src/Notice/Notice.aggregate.ts";
import { NoticeId } from "../src/Notice/Notice.id.ts";
import { Notifications, NotificationsHandlers } from "../src/Notifications.model.ts";
import { Mailer } from "../src/Systems/Mailer.external.ts";
import { Members } from "../src/Systems/Members.external.ts";
import { Readers } from "../src/Systems/Readers.external.ts";

// Synthetic ids only.

export const story = Story.make(Notifications, {
  layer: NotificationsHandlers.pipe(Layer.provide(MemoryNoticeIndex)),
  stub: [Members, Readers, Mailer],
});

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const author = UserId.make("user-author");
export const scheduler = UserId.make("user-scheduler");
export const viewer = UserId.make("user-viewer");
export const owner = UserId.make("user-owner");
export const postId = PostId.make("post-1");
export const socialAccountId = SocialAccountId.make("social-account-mastodon");

export const at = (iso: string) => DateTime.makeUnsafe(iso);

export const noticeId = NoticeId.make("publishing:settled:target-1:1");
export const notice = Notice.ref(noticeId);

export const failed: Kind = {
  _tag: "PostFailed",
  postId,
  socialAccountId,
  reason: "contentRejected",
};
export const tokenExpired: Kind = {
  _tag: "PostFailed",
  postId,
  socialAccountId,
  reason: "tokenExpired",
};
export const published: Kind = { _tag: "PostPublished", postId, socialAccountId };
export const reconnect: Kind = { _tag: "SocialAccountReconnectRequired", socialAccountId };

export const byAuthor: Audience = { ...nobodyNamed, author };

export const issue = (
  kind: Kind = failed,
  audience: Audience = byAuthor,
  id: NoticeId = noticeId,
) => IssueNotice.make({ noticeId: id, workspaceId: ws, kind, audience });

export const issued = (iso: string, kind: Kind = failed, audience: Audience = byAuthor) =>
  NoticeIssued.make({ workspaceId: ws, kind, audience, issuedAt: at(iso) });

export const addressed = (...readers: ReadonlyArray<Reader>) => NoticeAddressed.make({ readers });

/** The members' directory's answer: each member with the permissions asked about that they hold. */
export const holding = (...members: ReadonlyArray<readonly [UserId, ReadonlyArray<string>]>) => ({
  members: members.map(([userId, permissions]) => ({ userId, permissions })),
});

/** A person in their own session, in no workspace. */
export const as = (userId: UserId, via?: Credential) =>
  Story.provide(CurrentActor, via === undefined ? person(userId) : person(userId, via));

/** An API key's member. */
export const asKey = (userId: UserId) =>
  Story.provide(
    CurrentActor,
    member(ws, ["post:read"], userId, { _tag: "ApiKey", keyId: "key-1" }),
  );
