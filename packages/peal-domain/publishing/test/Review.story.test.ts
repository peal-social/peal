import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { AllowanceClaim } from "../src/Allowance/Claim.context.ts";
import { ApprovalChanged } from "../src/Approval/ApprovalChanged.rejection.ts";
import { PostApproved } from "../src/Approval/ApprovePost.command.ts";
import { PostRejected } from "../src/Approval/RejectPost.command.ts";
import { RequestId } from "../src/Approval/Request.id.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { PostCancelled } from "../src/Post/CancelPost.command.ts";
import { PostDeleted } from "../src/Post/DeletePost.command.ts";
import { ApprovalRequested } from "../src/Post/SchedulePost.command.ts";
import {
  AddComment,
  CommentAdded,
  CommentRejected,
  ThreadNotFound,
  ThreadStarted,
} from "../src/Review/AddComment.command.ts";
import { AddVisitorComment } from "../src/Review/AddVisitorComment.command.ts";
import { DecideThroughLink } from "../src/Review/DecideThroughLink.command.ts";
import { LinkExpired } from "../src/Review/ExpireLink.command.ts";
import { DecidedThroughLink, Link } from "../src/Review/Link.aggregate.ts";
import { linkIdOf } from "../src/Review/Link.id.ts";
import { LinkAccessDenied } from "../src/Review/LinkAccessDenied.rejection.ts";
import { LinkClosed } from "../src/Review/LinkClosed.rejection.ts";
import { LinkNotFound } from "../src/Review/LinkNotFound.rejection.ts";
import { LinkPage } from "../src/Review/LinkPage.view.ts";
import {
  ApprovalNeedsPerson,
  LinkCounted,
  LinkExists,
  LinkMade,
  MakeLink,
  PostNotReviewable,
  TooManyLinks,
} from "../src/Review/MakeLink.command.ts";
import { LinkUncounted, PostLinks } from "../src/Review/PostLinks.aggregate.ts";
import {
  ResolveThread,
  ThreadReopened,
  ThreadResolved,
} from "../src/Review/ResolveThread.command.ts";
import { ReviewThreads } from "../src/Review/ReviewThreads.view.ts";
import { LinkRevoked, RevokeLink } from "../src/Review/RevokeLink.command.ts";
import { Thread } from "../src/Review/Thread.aggregate.ts";
import { ThreadId } from "../src/Review/Thread.id.ts";
import { Visitor } from "../src/Review/Visitor.context.ts";
import { VisitorRefused } from "../src/Review/VisitorRefused.rejection.ts";
import { VisitorWindow, WindowKey, WriteCounted } from "../src/Review/VisitorWindow.aggregate.ts";
import { WorkspaceOverPlan } from "../src/Review/WorkspaceOverPlan.rejection.ts";
import {
  as,
  at,
  author,
  contributor,
  created,
  hello,
  mastodon,
  november,
  post,
  postId,
  reviewer,
  scheduleAt,
  scheduler,
  story,
  ws,
} from "./fixtures.ts";

// Synthetic ids, tokens and text only. Tokens are made up here as the
// server would make them; only their digests reach the model.

const linkId = linkIdOf("token-synthetic-1");
const link = Link.ref(linkId);
const links = PostLinks.ref(postId);
const threadId = ThreadId.make("thread-1");
const thread = Thread.ref(threadId);
const maker = UserId.make("user-of-ws-1");
const nine = "2026-11-30T09:00:00Z";
const ten = "2026-11-30T10:00:00Z";
const request1 = RequestId.make("post-1/approval/1");
const subject = "synthetic-subject-hash";
const digest = "address-digest-synthetic";
const addressWindow = VisitorWindow.ref(WindowKey.make(`address:${digest}@2026-11-30T09:00`));
const linkHour = VisitorWindow.ref(WindowKey.make(`link:${linkId}@2026-11-30T09`));
const fingerprints = Fingerprints.ref(mastodon);
const fourteenDays = DateTime.makeUnsafe("2026-12-14T09:00:00Z");

const requested = ApprovalRequested.make({
  requestId: request1,
  subjectHash: subject,
  requestedBy: author,
  asker: "person",
  schedule: scheduleAt(ten),
  revision: 1,
  slot: null,
  month: november,
  freed: { slot: null, month: null },
});

const made = (access: "view" | "comment" | "approve" = "approve", expiresAt = fourteenDays) =>
  LinkMade.make({ workspaceId: ws, postId, access, madeBy: maker, expiresAt });

const make = (
  access: "view" | "comment" | "approve" = "approve",
  lifetimeHours: number | null = null,
  id = linkId,
) => MakeLink.make({ linkId: id, postId, access, lifetimeHours });

const asVisitor = Story.provide(Visitor, { addressDigest: digest });
const grantedNow = Story.provide(AllowanceClaim, { _tag: "Granted", month: november });

const visitorComment = (
  over: Partial<{ name: string; text: string; window: string; addressDigest: string }> = {},
) =>
  AddVisitorComment.make({
    linkId,
    postId,
    addressDigest: over.addressDigest ?? digest,
    window: over.window ?? "2026-11-30T09:00",
    name: over.name ?? "Sam Visitor",
    threadId,
    anchor: null,
    text: over.text ?? "Looks good to me",
  });

const decide = (decision: DecideThroughLink["decision"], subjectHash = subject) =>
  DecideThroughLink.make({
    linkId,
    postId,
    addressDigest: digest,
    window: "2026-11-30T09:00",
    name: "Sam Visitor",
    requestId: request1,
    subjectHash,
    decision,
  });

const visitor = { _tag: "Visitor" as const, linkId, name: "Sam Visitor" };
const counted = [
  Story.then(addressWindow, WriteCounted.make()),
  Story.then(linkHour, WriteCounted.make()),
] as const;

describe("making a link", () => {
  it.effect(
    "a member who may approve makes one, counted among the post's links, for 14 days unless asked",
    () =>
      story(
        Story.clock(nine),
        Story.given(post, created(), requested),
        as(reviewer),
        Story.when(make()),
        Story.then(link, made()),
        Story.then(links, LinkCounted.make({ linkId, expiresAt: fourteenDays })),
        Story.replied({ expiresAt: fourteenDays }),
        Story.view(LinkPage, link, {
          _tag: "Open",
          workspaceId: ws,
          postId,
          access: "approve",
          madeBy: maker,
          expiresAt: fourteenDays,
        }),
      ),
  );

  it.effect("its time runs out on its own deadline: no scan, and it counts no more", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      as(reviewer),
      Story.when(make("view", 1)),
      Story.then(link, made("view", at("2026-11-30T10:00:00Z"))),
      Story.then(links, LinkCounted.make({ linkId, expiresAt: at("2026-11-30T10:00:00Z") })),
      Story.advance("1 hour"),
      Story.then(link, LinkExpired.make()),
      Story.then(links, LinkUncounted.make({ linkId })),
    ),
  );

  it.effect("a lifetime is kept between an hour and 90 days", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      as(reviewer),
      Story.when(make("view", 90 * 24)),
      Story.then(link, made("view", at("2027-02-28T09:00:00Z"))),
      Story.then(links, LinkCounted.make({ linkId, expiresAt: at("2027-02-28T09:00:00Z") })),
    ),
  );

  it.effect("an application makes no link that approves; staff acting as a member make none", () =>
    story(
      Story.given(post, created(), requested),
      as(reviewer, "user-of-ws-1", { _tag: "ApiKey", keyId: "key-synthetic" }),
      Story.when(make()),
      Story.rejected(ApprovalNeedsPerson.make({ postId })),
      as(reviewer, "user-of-ws-1", {
        _tag: "Session",
        secondFactor: false,
        impersonatedBy: UserId.make("staff-1"),
      }),
      Story.when(make("view")),
      Story.rejected(MissingPermission.make({ permission: "post:approve" })),
      as(scheduler),
      Story.when(make("view")),
      Story.rejected(MissingPermission.make({ permission: "post:approve" })),
      Story.then(link),
    ),
  );

  it.effect("a post that went out or was cancelled takes no link", () =>
    story(
      Story.given(post, created(), PostCancelled.make({ freed: { slot: null, month: null } })),
      as(reviewer),
      Story.when(make()),
      Story.rejected(PostNotReviewable.make({ postId, status: "Cancelled" })),
    ),
  );

  it.effect("a token already used makes no second link", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(link, made()),
      as(reviewer),
      Story.when(make("view")),
      Story.rejected(LinkExists.make()),
    ),
  );

  it.effect("a post has 20 working links at once; one past its time counts no more", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(
        links,
        ...Array.from({ length: 20 }, (_, n) =>
          LinkCounted.make({
            linkId: linkIdOf(`token-old-${n}`),
            expiresAt: n === 0 ? at("2026-11-30T08:00:00Z") : fourteenDays,
          }),
        ),
      ),
      as(reviewer),
      Story.when(make()),
      Story.then(link, made()),
      Story.then(links, LinkCounted.make({ linkId, expiresAt: fourteenDays })),
      Story.when(make("view", null, linkIdOf("token-synthetic-2"))),
      Story.rejected(TooManyLinks.make({ maximum: 20 })),
    ),
  );

  it.effect("a member who may approve revokes a link; it then opens no more", () =>
    story(
      Story.clock(nine),
      Story.given(link, made()),
      Story.given(links, LinkCounted.make({ linkId, expiresAt: fourteenDays })),
      as(reviewer),
      Story.when(RevokeLink.make({ linkId })),
      Story.then(link, LinkRevoked.make()),
      Story.then(links, LinkUncounted.make({ linkId })),
      Story.when(RevokeLink.make({ linkId })),
      Story.then(link),
      Story.when(RevokeLink.make({ linkId: linkIdOf("token-unknown") })),
      Story.rejected(LinkNotFound.make()),
    ),
  );
});

describe("members' comments", () => {
  it.effect("a member who may write posts starts a thread on some words, kept as plain text", () =>
    story(
      Story.given(post, created(), requested),
      as(contributor),
      Story.when(
        AddComment.make({
          threadId,
          postId,
          anchor: { socialAccountId: mastodon, selection: { quote: "Hello", start: 0 } },
          text: "  Say hi‮ instead?  ",
        }),
      ),
      Story.then(
        thread,
        ThreadStarted.make({
          workspaceId: ws,
          postId,
          anchor: { socialAccountId: mastodon, selection: { quote: "Hello", start: 0 } },
          author: { _tag: "Member", userId: maker },
          text: "Say hi instead?",
        }),
      ),
      Story.replied({ comments: 1 }),
    ),
  );

  it.effect(
    "an answer is about nothing else; an empty text, or a social account the post does not go to, is refused",
    () =>
      story(
        Story.given(post, created(), requested),
        Story.given(
          thread,
          ThreadStarted.make({
            workspaceId: ws,
            postId,
            anchor: null,
            author: { _tag: "Member", userId: maker },
            text: "First",
          }),
        ),
        as(contributor),
        Story.when(AddComment.make({ threadId, postId, anchor: null, text: "Agreed" })),
        Story.then(
          thread,
          CommentAdded.make({ author: { _tag: "Member", userId: maker }, text: "Agreed" }),
        ),
        Story.view(ReviewThreads, postId, { workspaceId: ws, threads: [threadId] }),
        Story.when(
          AddComment.make({
            threadId,
            postId,
            anchor: { socialAccountId: mastodon, selection: null },
            text: "Here",
          }),
        ),
        Story.rejected(CommentRejected.make({ problem: "anchor" })),
        Story.when(AddComment.make({ threadId, postId, anchor: null, text: " \u0007 " })),
        Story.rejected(CommentRejected.make({ problem: "text" })),
        Story.when(
          AddComment.make({
            threadId: ThreadId.make("thread-2"),
            postId,
            anchor: {
              socialAccountId: SocialAccountId.make("social-account-elsewhere"),
              selection: null,
            },
            text: "There",
          }),
        ),
        Story.rejected(CommentRejected.make({ problem: "anchor" })),
      ),
  );

  it.effect("a viewer, or staff acting as a member, does not comment", () =>
    story(
      Story.given(post, created(), requested),
      as(["post:read"]),
      Story.when(AddComment.make({ threadId, postId, anchor: null, text: "Hi" })),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
      as(contributor, "user-of-ws-1", {
        _tag: "Session",
        secondFactor: false,
        impersonatedBy: UserId.make("staff-1"),
      }),
      Story.when(AddComment.make({ threadId, postId, anchor: null, text: "Hi" })),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );

  it.effect(
    "a thread is resolved and reopened as a whole; another post's thread is not found",
    () =>
      story(
        Story.given(post, created(), requested),
        Story.given(
          thread,
          ThreadStarted.make({
            workspaceId: ws,
            postId,
            anchor: null,
            author: { _tag: "Member", userId: maker },
            text: "First",
          }),
        ),
        as(contributor),
        Story.when(ResolveThread.make({ threadId, resolved: true })),
        Story.then(thread, ThreadResolved.make({ by: { _tag: "Member", userId: maker } })),
        Story.replied({ resolved: true }),
        Story.when(ResolveThread.make({ threadId, resolved: true })),
        Story.then(thread),
        Story.when(ResolveThread.make({ threadId, resolved: false })),
        Story.then(thread, ThreadReopened.make({ by: { _tag: "Member", userId: maker } })),
        Story.when(ResolveThread.make({ threadId: ThreadId.make("thread-none"), resolved: true })),
        Story.rejected(ThreadNotFound.make({ threadId: ThreadId.make("thread-none") })),
      ),
  );
});

describe("a visitor through a link", () => {
  it.effect("comments under the name they give, counted against their address and the link", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(link, made("comment")),
      asVisitor,
      Story.when(visitorComment({ name: "  Sam \n Visitor " })),
      Story.then(
        thread,
        ThreadStarted.make({
          workspaceId: ws,
          postId,
          anchor: null,
          author: visitor,
          text: "Looks good to me",
        }),
      ),
      ...counted,
      Story.replied({ comments: 1 }),
    ),
  );

  it.effect("a link to view only takes no comment; a name that says nothing is refused", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(link, made("view")),
      asVisitor,
      Story.when(visitorComment()),
      Story.rejected(LinkAccessDenied.make({ needed: "comment" })),
      Story.given(Link.ref(linkIdOf("token-synthetic-2")), made("comment")),
      Story.when(
        AddVisitorComment.make({
          ...visitorComment(),
          linkId: linkIdOf("token-synthetic-2"),
          name: " ​ ",
        }),
      ),
      Story.rejected(CommentRejected.make({ problem: "name" })),
    ),
  );

  it.effect("a link revoked, past its time, or whose post went, says why it closed", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(link, made("comment"), LinkRevoked.make()),
      asVisitor,
      Story.when(visitorComment()),
      Story.rejected(LinkClosed.make({ reason: "revoked" })),
      Story.given(Link.ref(linkIdOf("token-old")), made("comment", at("2026-11-30T08:00:00Z"))),
      Story.when(AddVisitorComment.make({ ...visitorComment(), linkId: linkIdOf("token-old") })),
      Story.rejected(LinkClosed.make({ reason: "expired" })),
      Story.given(Link.ref(linkIdOf("token-synthetic-3")), made("comment")),
      Story.given(post, PostDeleted.make()),
      Story.when(
        AddVisitorComment.make({ ...visitorComment(), linkId: linkIdOf("token-synthetic-3") }),
      ),
      Story.rejected(LinkClosed.make({ reason: "deleted" })),
      Story.when(
        AddVisitorComment.make({ ...visitorComment(), linkId: linkIdOf("token-never-made") }),
      ),
      Story.rejected(LinkNotFound.make()),
    ),
  );

  it.effect("an address writes 20 times in ten minutes; a link takes 60 writes an hour", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(link, made("comment")),
      Story.given(addressWindow, ...Array.from({ length: 20 }, () => WriteCounted.make())),
      asVisitor,
      Story.when(visitorComment()),
      Story.rejected(VisitorRefused.make({ reason: "tooManyRequests" })),
      Story.given(linkHour, ...Array.from({ length: 60 }, () => WriteCounted.make())),
      Story.provide(Visitor, { addressDigest: "another-address-digest" }),
      Story.when(visitorComment({ addressDigest: "another-address-digest" })),
      Story.rejected(VisitorRefused.make({ reason: "tooManyRequests" })),
    ),
  );

  it.effect(
    "a request that names another address, or another window, than the server saw is refused",
    () =>
      story(
        Story.clock(nine),
        Story.given(post, created(), requested),
        Story.given(link, made("comment")),
        asVisitor,
        Story.when(visitorComment({ addressDigest: "forged-digest" })),
        Story.rejected(VisitorRefused.make({ reason: "unverified" })),
        Story.when(visitorComment({ window: "2026-11-30T08:50" })),
        Story.rejected(VisitorRefused.make({ reason: "unverified" })),
      ),
  );

  it.effect(
    "approves through a link that approves: the post is released, named after the link's maker",
    () =>
      story(
        Story.clock(nine),
        Story.given(post, created(), requested),
        Story.given(link, made()),
        asVisitor,
        grantedNow,
        Story.when(decide({ _tag: "Approve" })),
        Story.then(
          post,
          PostApproved.make({
            requestId: request1,
            subjectHash: subject,
            by: maker,
            late: false,
            revision: 2,
            freed: { slot: null, month: null },
          }),
        ),
        Story.then(
          link,
          DecidedThroughLink.make({
            requestId: request1,
            decision: "approved",
            name: "Sam Visitor",
          }),
        ),
        ...counted,
        Story.replied({ status: "Scheduled" }),
        Story.then(
          fingerprints,
          FingerprintKept.make({ postId, digest: digestOf(hello), at: at(ten) }),
        ),
      ),
  );

  it.effect(
    "in a workspace that went over its plan while the post waited, the approval is refused and the post waits on",
    () =>
      story(
        Story.clock(nine),
        Story.given(post, created(), requested),
        Story.given(link, made()),
        asVisitor,
        Story.provide(AllowanceClaim, { _tag: "Refused", month: november, reason: "overPlan" }),
        Story.when(decide({ _tag: "Approve" })),
        Story.rejected(WorkspaceOverPlan.make()),
        Story.then(post),
        Story.then(link),
      ),
  );

  it.effect("an approval past the post's time sends it back to draft, still approved", () =>
    story(
      Story.clock("2026-11-30T10:05:00Z"),
      Story.given(post, created(), requested),
      Story.given(link, made()),
      asVisitor,
      grantedNow,
      Story.when(
        DecideThroughLink.make({ ...decide({ _tag: "Approve" }), window: "2026-11-30T10:00" }),
      ),
      Story.then(
        post,
        PostApproved.make({
          requestId: request1,
          subjectHash: subject,
          by: maker,
          late: true,
          revision: 2,
          freed: { slot: null, month: november },
        }),
      ),
      Story.then(
        link,
        DecidedThroughLink.make({ requestId: request1, decision: "approved", name: "Sam Visitor" }),
      ),
      Story.then(
        VisitorWindow.ref(WindowKey.make(`address:${digest}@2026-11-30T10:00`)),
        WriteCounted.make(),
      ),
      Story.then(
        VisitorWindow.ref(WindowKey.make(`link:${linkId}@2026-11-30T10`)),
        WriteCounted.make(),
      ),
      Story.replied({ status: "Draft" }),
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
    ),
  );

  it.effect("asks for changes with a comment: the post goes back to draft", () =>
    story(
      Story.clock(nine),
      Story.given(post, created(), requested),
      Story.given(link, made()),
      asVisitor,
      grantedNow,
      Story.when(decide({ _tag: "RequestChanges", threadId, text: "Please shorten it" })),
      Story.then(
        post,
        PostRejected.make({
          requestId: request1,
          by: maker,
          revision: 2,
          freed: { slot: null, month: november },
        }),
      ),
      Story.then(
        link,
        DecidedThroughLink.make({
          requestId: request1,
          decision: "changesRequested",
          name: "Sam Visitor",
        }),
      ),
      Story.then(
        thread,
        ThreadStarted.make({
          workspaceId: ws,
          postId,
          anchor: null,
          author: visitor,
          text: "Please shorten it",
        }),
      ),
      ...counted,
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
    ),
  );

  it.effect(
    "a decision for another subject than shown, or through a link that only comments, is refused",
    () =>
      story(
        Story.clock(nine),
        Story.given(post, created(), requested),
        Story.given(link, made()),
        asVisitor,
        grantedNow,
        Story.when(decide({ _tag: "Approve" }, "another-subject")),
        Story.rejected(ApprovalChanged.make()),
        Story.given(Link.ref(linkIdOf("token-synthetic-2")), made("comment")),
        Story.when(
          DecideThroughLink.make({
            ...decide({ _tag: "Approve" }),
            linkId: linkIdOf("token-synthetic-2"),
          }),
        ),
        Story.rejected(LinkAccessDenied.make({ needed: "approve" })),
        Story.then(post),
      ),
  );
});
